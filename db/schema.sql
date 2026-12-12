-- Foodle prototype schema
-- Money is stored as integer sen (1 RM = 100 sen). Never floats.
-- Works unchanged on Postgres 14+ (local PGlite) and hosted Supabase.

create table if not exists tenant (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  slug                text not null unique,
  is_active           boolean not null default true,
  service_charge_bp   integer not null default 1000,   -- basis points: 1000 = 10%
  tax_bp              integer not null default 600,    -- 600 = 6%
  tax_base            text    not null default 'subtotal_plus_service'
                        check (tax_base in ('subtotal', 'subtotal_plus_service')),
  rounding_sen        integer not null default 5,      -- round total to nearest 5 sen
  created_at          timestamptz not null default now(),
  check (service_charge_bp between 0 and 10000),
  check (tax_bp between 0 and 10000),
  check (rounding_sen between 1 and 100)
);

create table if not exists branch (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenant(id) on delete cascade,
  name        text not null,
  address     text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (tenant_id, name)
);

-- role: staff | admin | platform_owner
create table if not exists app_user (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid references tenant(id) on delete cascade,
  email          text not null unique,
  password_hash  text not null,
  display_name   text not null,
  role           text not null check (role in ('staff', 'admin', 'platform_owner')),
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  check (role = 'platform_owner' or tenant_id is not null)
);

-- staff and admins are scoped to branches; platform owners have none
create table if not exists user_branch (
  user_id    uuid not null references app_user(id) on delete cascade,
  branch_id  uuid not null references branch(id) on delete cascade,
  primary key (user_id, branch_id)
);

create table if not exists auth_session (
  token       text primary key,
  user_id     uuid not null references app_user(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);

create table if not exists dining_table (
  id         uuid primary key default gen_random_uuid(),
  branch_id  uuid not null references branch(id) on delete cascade,
  label      text not null,
  qr_token   text not null unique,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (branch_id, label)
);

create table if not exists category (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references branch(id) on delete cascade,
  name        text not null,
  sort_order  integer not null default 0,
  unique (branch_id, name)
);

create table if not exists product (
  id           uuid primary key default gen_random_uuid(),
  branch_id    uuid not null references branch(id) on delete cascade,
  category_id  uuid not null references category(id) on delete restrict,
  name         text not null,
  description  text,
  price_sen    integer not null check (price_sen >= 0),
  stock_qty    integer not null default 0,      -- 0 = unlimited, -1 = sold out
  alert_level  integer not null default 5,
  is_available boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (branch_id, name)
);

alter table product add column if not exists image_key text;
alter table product add column if not exists archived_at timestamptz;

-- shown on table cards and receipts. Optional, because older rows have none.
alter table branch add column if not exists phone text;
create table if not exists demo_migration (name text primary key);

-- modifier groups: min_select / max_select enforce required choices
create table if not exists modifier_group (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references branch(id) on delete cascade,
  name        text not null,
  min_select  integer not null default 0 check (min_select >= 0),
  max_select  integer not null default 1 check (max_select >= 1),
  unique (branch_id, name),
  check (max_select >= min_select)
);

create table if not exists modifier_option (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references modifier_group(id) on delete cascade,
  name        text not null,
  price_delta_sen integer not null default 0,
  is_available boolean not null default true,
  unique (group_id, name)
);

create table if not exists product_modifier_group (
  product_id  uuid not null references product(id) on delete cascade,
  group_id    uuid not null references modifier_group(id) on delete cascade,
  primary key (product_id, group_id)
);

-- a table session groups every order sat at that table until it is closed
create table if not exists table_session (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references branch(id) on delete cascade,
  table_id    uuid not null references dining_table(id) on delete cascade,
  status      text not null default 'open' check (status in ('open', 'closed')),
  bill_requested_at timestamptz,
  opened_at   timestamptz not null default now(),
  closed_at   timestamptz
);

-- only one open session per table at a time
create unique index if not exists one_open_session_per_table
  on table_session (table_id) where status = 'open';

create table if not exists orders (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references table_session(id) on delete cascade,
  branch_id      uuid not null references branch(id) on delete cascade,
  order_number   text not null,
  -- preparation lifecycle. payment is tracked on bill/payment, never here.
  status         text not null default 'new'
                   check (status in ('new', 'preparing', 'ready', 'served', 'cancelled')),
  kitchen_note   text check (kitchen_note is null or char_length(kitchen_note) <= 120),
  subtotal_sen   integer not null default 0,
  request_id     text not null,                    -- idempotency key from the client
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (branch_id, order_number),
  unique (request_id)
);

create table if not exists order_item (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references orders(id) on delete cascade,
  product_id     uuid not null references product(id) on delete restrict,
  product_name   text not null,                    -- snapshot
  quantity       integer not null check (quantity between 1 and 99),
  unit_price_sen integer not null,                 -- snapshot at order time
  unique (order_id, product_id)
);

create table if not exists order_item_modifier (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references order_item(id) on delete cascade,
  option_id   uuid not null references modifier_option(id) on delete restrict,
  group_name  text not null,                       -- snapshot
  option_name text not null,
  price_delta_sen integer not null,
  unique (item_id, option_id)
);

create table if not exists bill (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid not null references table_session(id) on delete cascade,
  branch_id          uuid not null references branch(id) on delete cascade,
  bill_number        text not null,
  status             text not null default 'open' check (status in ('open', 'settled', 'void')),
  subtotal_sen       integer not null,
  service_charge_sen integer not null,
  tax_sen            integer not null,
  rounding_sen       integer not null,
  total_sen          integer not null,
  requested_at       timestamptz not null default now(),
  settled_at         timestamptz,
  unique (branch_id, bill_number)
);

-- exactly which orders a bill covers. Settling a bill does not silently
-- include an order that arrived after the bill was generated.
create table if not exists bill_order (
  bill_id   uuid not null references bill(id) on delete cascade,
  order_id  uuid not null references orders(id) on delete restrict,
  primary key (bill_id, order_id)
);

-- an order may only ever be on one live bill
create unique index if not exists one_bill_per_order
  on bill_order (order_id);

create table if not exists payment (
  id              uuid primary key default gen_random_uuid(),
  bill_id         uuid not null references bill(id) on delete cascade,
  method          text not null check (method in ('cash', 'qr')),
  amount_sen      integer not null check (amount_sen > 0),
  tendered_sen    integer,
  change_sen      integer,
  confirmed_by    uuid not null references app_user(id),
  idempotency_key text not null,
  created_at      timestamptz not null default now(),
  unique (idempotency_key),
  check (method <> 'cash' or tendered_sen >= amount_sen)
);

create table if not exists shift (
  id                 uuid primary key default gen_random_uuid(),
  branch_id          uuid not null references branch(id) on delete cascade,
  user_id            uuid not null references app_user(id),
  opening_float_sen  integer not null default 0,
  counted_cash_sen   integer,
  expected_cash_sen  integer,
  variance_sen       integer,
  status             text not null default 'open' check (status in ('open', 'closed')),
  opened_at          timestamptz not null default now(),
  closed_at          timestamptz
);

create unique index if not exists one_open_shift_per_branch
  on shift (branch_id) where status = 'open';

create table if not exists cash_movement (
  id          uuid primary key default gen_random_uuid(),
  shift_id    uuid not null references shift(id) on delete cascade,
  kind        text not null check (kind in ('pay_in', 'pay_out')),
  amount_sen  integer not null check (amount_sen > 0),
  reason      text not null,
  created_by  uuid not null references app_user(id),
  created_at  timestamptz not null default now()
);

create table if not exists stock_movement (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references product(id) on delete cascade,
  branch_id   uuid not null references branch(id) on delete cascade,
  delta       integer not null,
  kind        text not null check (kind in ('sale', 'restock', 'adjust', 'waste')),
  source      text not null,
  created_by  uuid references app_user(id),
  created_at  timestamptz not null default now()
);

create table if not exists audit_event (
  id         uuid primary key default gen_random_uuid(),
  branch_id  uuid references branch(id) on delete cascade,
  actor_id   uuid references app_user(id),
  action     text not null,
  entity     text not null,
  entity_id  text,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- optional OCR extension: imported delivery-platform revenue
create table if not exists platform_revenue (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references branch(id) on delete cascade,
  platform       text not null,
  period_start   date not null,
  period_end     date not null,
  amount_sen     integer not null,
  source_ref     text not null,
  review_status  text not null default 'pending'
                   check (review_status in ('pending', 'approved', 'rejected')),
  imported_by    uuid references app_user(id),
  created_at     timestamptz not null default now()
);

create index if not exists orders_branch_status on orders (branch_id, status);
create index if not exists orders_session on orders (session_id);
create index if not exists bill_branch_status on bill (branch_id, status);
create index if not exists stock_movement_product on stock_movement (product_id, created_at desc);
