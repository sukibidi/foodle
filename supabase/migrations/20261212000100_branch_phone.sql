-- Branch phone number, shown on table cards and receipts.
-- It is optional, because branches created before this migration have none.
begin;

alter table public.branch add column if not exists phone text;

commit;
