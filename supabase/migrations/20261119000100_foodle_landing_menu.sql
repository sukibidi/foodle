begin;

-- Standalone public preview catalog. No customer, payment or tenant data.
create table public.foodle_landing_menu (
  slug text primary key,
  name text not null,
  category text not null,
  description text not null,
  price_sen integer not null check (price_sen >= 0),
  sort_order integer not null default 0,
  published boolean not null default false
);

alter table public.foodle_landing_menu enable row level security;
revoke all on table public.foodle_landing_menu from public, anon, authenticated;
grant select on table public.foodle_landing_menu to anon, authenticated;
create policy foodle_landing_published on public.foodle_landing_menu
  for select to anon, authenticated using (published);

insert into public.foodle_landing_menu (slug,name,category,description,price_sen,sort_order,published) values
  ('cafe-latte','Cafe Latte','Coffee','Double shot with steamed milk',900,10,true),
  ('nasi-lemak-ayam','Nasi Lemak Ayam','Kitchen','Coconut rice, fried chicken and sambal',1250,20,true),
  ('teh-tarik','Teh Tarik','Tea and local','Malaysian pulled milk tea',450,30,true),
  ('pandan-cake','Pandan Cake Slice','Dessert','Soft pandan sponge',700,40,true);

commit;
