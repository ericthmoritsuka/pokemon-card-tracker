-- Checks that a delivered order's address is deleted by itself 30 days
-- after delivery, and an expired or cancelled order's right away; that a
-- retried checkout gets its order back after its bairro is switched off;
-- and that the owner's order lists say each fee (store-hardening.sql version 8,
-- plans/hotaru-delivery-plan.md) against plain Postgres: every store
-- script, then version 7, then orders in each state, then version 8 over
-- it. The stand-in for Supabase's auth and storage is the one in
-- tests/store-hardening-sql-check.sql. Run by
-- tests/store-address-autodelete-sql-check.sh. Every check raises
-- "FAIL: <label>" on failure, so a clean run means all passed.

\set ON_ERROR_STOP on
\o /dev/null
set client_min_messages = warning;

create role anon nologin;
create role authenticated nologin;
create schema auth;
grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as
	$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, created_at timestamptz default now());
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant all on storage.objects to anon, authenticated;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;

insert into auth.users values ('00000000-0000-0000-0000-00000000000a', 'owner@example.test');

-- The live chain, in the order Eric ran it (git log of supabase/).
\ir ../supabase/setup.sql
\ir ../supabase/store.sql
\ir ../supabase/store-orders.sql
\ir ../supabase/store-sealed.sql
\ir ../supabase/store-withdraw.sql
\ir ../supabase/store-own-pictures.sql
\ir ../supabase/store-featured.sql
\ir ../supabase/store-blog.sql
\ir ../supabase/store-bundles.sql
\ir ../supabase/store-consignment.sql
\ir ../supabase/store-order-stages.sql
\ir ../supabase/store-consignment-delete.sql

create schema t;
grant usage on schema t to anon, authenticated;
create function t.ok(cond boolean, label text) returns void language plpgsql as $$
begin
	if cond is not true then raise exception 'FAIL: %', label; end if;
end $$;
create function t.err(stmt text, code text, label text) returns void language plpgsql as $$
begin
	execute stmt;
	raise exception 'FAIL (no error): %', label;
exception when others then
	if sqlstate = code then null;
	elsif sqlerrm like 'FAIL%' then raise;
	else raise exception 'FAIL: % got % %', label, sqlstate, sqlerrm; end if;
end $$;
grant execute on all functions in schema t to anon, authenticated;
create table t.v (k text primary key, j jsonb);
grant all on t.v to anon, authenticated;
-- Listing IDs c001 to c080, R$ 5 each.
create function t.cards(a int, b int) returns text[] language sql immutable as
	$$ select array_agg('c' || lpad(n::text, 3, '0') order by n) from generate_series(a, b) n $$;
grant execute on function t.cards(int, int) to anon, authenticated;
-- One available ETB unit, read as the test's own user.
create function t.unit() returns text language sql stable security definer as
	$$ select l.id from public.store_listings l where l.card_id = (select j ->> 'id' from t.v where k = 'etb') and l.status = 'available' order by l.id limit 1 $$;
grant execute on function t.unit() to anon, authenticated;


insert into public.groups (id, name, owner_id) values ('10000000-0000-0000-0000-000000000000', 'Fam', '00000000-0000-0000-0000-00000000000a');
insert into auth.users values ('00000000-0000-0000-0000-00000000000b', 'other@example.test');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.store_sync((
	select jsonb_agg(jsonb_build_object('id', 'c' || lpad(n::text, 3, '0'), 'card_id', 'x-' || n, 'catalog', 'international', 'language', 'en', 'name', 'Card ' || n, 'price_brl', 5))
	from generate_series(1, 80) n
));
reset role;

-- ============================================== version 7, orders in each state

\ir ../supabase/store-hardening-v7.sql
select t.ok(private.store_hardening_version() = 7, 'UPGRADE: version 7 is in place first');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.save_delivery_zone('{"bairro": "Boa Vista", "zone": "Zona 1", "fee_cents": 800}');
reset role;
reset request.jwt.claim.sub;

-- d31 and d40: delivered 31 and 40 days ago. d29: 29 days ago. paid: paid
-- 60 days ago, never delivered. pend: pending, placed 60 days ago (its hold
-- still open). hand: a hand-off delivered 40 days ago.
set role anon;
insert into t.v select 'd31', public.place_order(t.cards(1, 1), 'Ana', 'p31', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua 31", "number": "31", "complement": "c", "reference": "r"}');
insert into t.v select 'd40', public.place_order(t.cards(2, 2), 'Ana', 'p40', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua 40", "number": "40"}');
insert into t.v select 'd29', public.place_order(t.cards(3, 3), 'Ana', 'p29', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua 29", "number": "29"}');
insert into t.v select 'paid', public.place_order(t.cards(4, 4), 'Ana', 'ppaid', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua P", "number": "1"}');
insert into t.v select 'pend', public.place_order(t.cards(5, 5), 'Ana', 'ppend', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua Q", "number": "2"}');
insert into t.v select 'hand', public.place_order(t.cards(6, 6), 'Ana', 'phand');
reset role;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.mark_paid(j ->> 'code') from t.v where k in ('d31', 'd40', 'd29', 'paid', 'hand');
select public.mark_delivered(j ->> 'code') from t.v where k in ('d31', 'd40', 'd29', 'hand');
reset role;
reset request.jwt.claim.sub;

create function t.code(key text) returns text language sql stable as $$ select j ->> 'code' from t.v where k = key $$;
create function t.o(key text) returns public.store_orders language sql stable as $$ select o from public.store_orders o where o.code = t.code(key) $$;
grant execute on function t.code(text), t.o(text) to anon, authenticated;

update public.store_orders set delivered_at = now() - interval '31 days' where code = t.code('d31');
update public.store_orders set delivered_at = now() - interval '40 days' where code in (t.code('d40'), t.code('hand'));
update public.store_orders set delivered_at = now() - interval '29 days' where code = t.code('d29');
update public.store_orders set created_at = now() - interval '60 days', paid_at = now() - interval '60 days' where code = t.code('paid');
update public.store_orders set created_at = now() - interval '60 days' where code = t.code('pend');

-- exp7 and canc7: an address order that expired, and one the owner
-- cancelled, under version 7, which kept their addresses.
set role anon;
insert into t.v select 'exp7', public.place_order(t.cards(7, 7), 'Ana', 'pexp7', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua E7", "number": "7", "complement": "c", "reference": "r"}');
insert into t.v select 'canc7', public.place_order(t.cards(8, 8), 'Ana', 'pcanc7', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua C7", "number": "8"}');
reset role;
update public.store_orders set reserved_until = now() - interval '1 minute' where code = t.code('exp7');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.cancel_order(t.code('canc7'));
reset role;
reset request.jwt.claim.sub;
select private.release_expired();
select t.ok((select o.status = 'expired' and o.delivery_street = 'Rua E7' from t.o('exp7') o), 'UPGRADE: version 7 expires an order and keeps its address');
select t.ok((select o.status = 'cancelled' and o.delivery_street = 'Rua C7' from t.o('canc7') o), 'UPGRADE: version 7 cancels an order and keeps its address');

-- ============================================== version 8 over version 7

\ir ../supabase/store-hardening.sql
select t.ok(private.store_hardening_version() = 10, 'UPGRADE: the hardening is version 10');
select t.ok(private.store_verify() = 'store ok', 'VERIFY: store_verify passes with version 8');

-- The small copies of own and sealed photos (js/shop.js lowPicturePath).
select t.ok(private.is_store_path('own/abc_1.low.webp'), 'PATHS: an own small copy');
select t.ok(private.is_store_path('own/abc_1.jpg') and private.is_store_path('own/abc_1.webp'), 'PATHS: own photos kept');
select t.ok(private.is_store_path('sealed/box1.low.webp'), 'PATHS: a flat sealed small copy');
select t.ok(private.is_store_path('sealed/0b5c6f2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f/a1b2.low.webp'), 'PATHS: a sealed product small copy');
select t.ok(private.is_store_path('sealed/0b5c6f2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f/a1b2.png'), 'PATHS: sealed photos kept');
select t.ok(private.is_store_path('tcgdex/en/sv/sv03.5/006.low.webp'), 'PATHS: a TCGdex small copy');
select t.ok(not private.is_store_path('own/abc.low.jpg'), 'PATHS: a small copy is WebP-named only');
select t.ok(not private.is_store_path('own/a.b.low.webp'), 'PATHS: no other dot in an own name');
select t.ok(not private.is_store_path('own/.low.webp'), 'PATHS: no empty own name');
select t.ok(not private.is_store_path('sealed/x/y.low.webp'), 'PATHS: a sealed folder is a product id');
select t.ok(not private.is_store_path('consigned/cons-0b5c6f2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f.low.webp'), 'PATHS: no consigned small copy');
select t.ok((t.o('d31')).delivery_street = 'Rua 31', 'UPGRADE: running the script deletes nothing by itself');

-- A visitor's call (place_order runs release_expired) deletes it.
set role anon;
select public.place_order(t.cards(10, 10), 'Bia', 'next');
reset role;

select t.ok((select o.delivery_street is null and o.delivery_number is null and o.delivery_complement is null and o.delivery_reference is null
	and o.delivery_address_deleted_at is not null and o.delivery_address_deleted_auto from t.o('d31') o), 'WIPE: delivered 31 days ago, the next call deletes the address');
select t.ok((select o.delivery_bairro = 'Boa Vista' and o.delivery_zone = 'Zona 1' and o.delivery_fee_cents = 800 and o.total = 13 and o.delivered_at is not null from t.o('d31') o), 'WIPE: the bairro, zone, fee, and total stay');
select t.ok((t.o('d40')).delivery_street is null, 'WIPE: delivered 40 days ago, deleted too');
select t.ok((select o.delivery_street = 'Rua 29' and o.delivery_address_deleted_at is null from t.o('d29') o), 'KEEP: delivered 29 days ago, the address stays');
select t.ok((select o.delivery_street = 'Rua P' and o.delivery_address_deleted_at is null from t.o('paid') o), 'KEEP: paid 60 days ago, not delivered, the address stays');
select t.ok((select o.delivery_street = 'Rua Q' and o.delivery_address_deleted_at is null and o.status = 'pending' from t.o('pend') o), 'KEEP: pending, placed 60 days ago, the address stays');
select t.ok((t.o('hand')).delivery_address_deleted_at is null, 'KEEP: a hand-off order is not touched');
select t.ok((select o.delivery_street is null and o.delivery_number is null and o.delivery_complement is null and o.delivery_reference is null
	and o.delivery_address_deleted_at is not null and o.delivery_address_deleted_auto and o.delivery_fee_cents = 800 from t.o('exp7') o), 'ENDED: an order expired under version 7 loses its address on the next call');
select t.ok((select o.delivery_street is null and o.delivery_address_deleted_auto from t.o('canc7') o), 'ENDED: an order cancelled under version 7 loses its address on the next call');

-- Under version 8, release_expired deletes the address of the order it
-- expires, at once.
set role anon;
insert into t.v select 'exp8', public.place_order(t.cards(11, 11), 'Ana', 'pexp8', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua E8", "number": "11"}');
reset role;
update public.store_orders set reserved_until = now() - interval '1 minute' where code = t.code('exp8');
select private.release_expired();
select t.ok((select o.status = 'expired' and o.delivery_street is null and o.delivery_number is null and o.delivery_address_deleted_auto from t.o('exp8') o), 'ENDED: release_expired deletes the address of the order it expires');

-- cancel_order deletes the address of the order it cancels, with no other
-- call after it.
set role anon;
insert into t.v select 'canc8', public.place_order(t.cards(12, 12), 'Ana', 'pcanc8', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua C8", "number": "12", "reference": "r"}');
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.cancel_order(t.code('canc8'));
reset role;
reset request.jwt.claim.sub;
select t.ok((select o.status = 'cancelled' and o.delivery_street is null and o.delivery_reference is null and o.delivery_address_deleted_at is not null and o.delivery_address_deleted_auto from t.o('canc8') o), 'ENDED: cancel_order deletes the address of the order it cancels');

-- A checkout retried after its bairro is switched off gets its order back
-- instead of "We do not deliver to this bairro yet."
set role anon;
insert into t.v select 'req1', public.place_order(t.cards(13, 13), 'Ana', 'preq', request_id => '20000000-0000-0000-0000-000000000001', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua R", "number": "13"}');
reset role;
update public.store_delivery_zones set active = false where bairro = 'Boa Vista';
set role anon;
insert into t.v select 'req2', public.place_order(t.cards(13, 13), 'Ana', 'preq', request_id => '20000000-0000-0000-0000-000000000001', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua R", "number": "13"}');
select t.err($$select public.place_order(t.cards(14, 14), 'Ana', 'preq2', request_id => '20000000-0000-0000-0000-000000000002', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua R", "number": "14"}')$$, '22023', 'RETRY: a new checkout to a switched-off bairro is still refused');
reset role;
update public.store_delivery_zones set active = true where bairro = 'Boa Vista';
select t.ok((select a.j ->> 'code' = b.j ->> 'code' and (b.j ->> 'delivery_fee')::numeric = 8 from t.v a, t.v b where a.k = 'req1' and b.k = 'req2'), 'RETRY: a retry after the bairro is switched off returns the order already placed');
select t.ok((select count(*) = 1 from public.store_orders o where o.request_id = '20000000-0000-0000-0000-000000000001'), 'RETRY: still one order');

-- The owner's order lists say each order's delivery fee.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into t.v select 'open', public.store_orders_open();
insert into t.v select 'delivered', public.store_orders_delivered(30);
reset role;
reset request.jwt.claim.sub;
select t.ok((select (e ->> 'delivery_fee_cents')::int = 800 from t.v, jsonb_array_elements(j) e where k = 'open' and e ->> 'code' = t.code('req1')), 'FEE: store_orders_open says an address order''s delivery_fee_cents');
select t.ok((select bool_and(e ? 'delivery_fee_cents') from t.v, jsonb_array_elements(j) e where k = 'open'), 'FEE: store_orders_open says delivery_fee_cents on every order');
select t.ok((select (e ->> 'delivery_fee_cents')::int = 800 from t.v, jsonb_array_elements(j) e where k = 'delivered' and e ->> 'code' = t.code('d29')), 'FEE: store_orders_delivered says an address order''s delivery_fee_cents');

-- Idempotent: a second pass changes nothing.
insert into t.v select 'at31', to_jsonb((t.o('d31')).delivery_address_deleted_at);
select t.ok(private.forget_delivered_addresses() = 0, 'IDEMPOTENT: a second pass deletes nothing more');
select t.ok((select to_jsonb((t.o('d31')).delivery_address_deleted_at) = j from t.v where k = 'at31'), 'IDEMPOTENT: the deletion time stays');

-- The owner's Orders tab read deletes it as well, and says it was automatic.
update public.store_orders set delivered_at = now() - interval '31 days' where code = t.code('d29');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into t.v select 'read', public.store_order_deliveries(array[t.code('d29'), t.code('paid')]);
select t.ok((select (j -> t.code('d29') ->> 'street') is null and (j -> t.code('d29') ->> 'address_deleted_auto')::boolean from t.v where k = 'read'), 'WIPE: the owner''s delivery read deletes it first and says it was automatic');
select t.ok((select j -> t.code('paid') ->> 'street' = 'Rua P' and not (j -> t.code('paid') ->> 'address_deleted_auto')::boolean from t.v where k = 'read'), 'KEEP: the owner''s delivery read keeps an undelivered address');

-- A manual Delete address is not marked automatic.
select public.mark_delivered(t.code('paid'));
select public.forget_order_address(t.code('paid'));
select t.ok((select o.delivery_address_deleted_at is not null and o.delivery_address_deleted_auto is not true from t.o('paid') o), 'MANUAL: Delete address is not marked automatic');
reset role;
reset request.jwt.claim.sub;

-- A visitor cannot call it.
set role anon;
select t.err($$select private.forget_delivered_addresses()$$, '42501', 'PRIVACY: a visitor cannot run the deletion');
reset role;

-- Running version 8 again is safe.
\ir ../supabase/store-hardening.sql
select t.ok(private.store_verify() = 'store ok', 'VERIFY: version 8 runs again cleanly');

-- store-order-stages.sql run again (the M6 marker does not refuse it)
-- drops delivery_fee_cents from store_orders_delivered, and is named.
\ir ../supabase/store-order-stages.sql
select t.err($$select private.store_verify()$$, 'P0001', 'VERIFY: store_verify names a store_orders_delivered without the fee');
\ir ../supabase/store-hardening.sql
select t.ok(private.store_verify() = 'store ok', 'VERIFY: version 8 puts the fee back');

-- store-consignment.sql run again on purpose puts back the narrower path
-- rule, and is named.
set store.allow_rerun = on;
\ir ../supabase/store-consignment.sql
reset store.allow_rerun;
select t.err($$select private.store_verify()$$, 'P0001', 'VERIFY: store_verify names an is_store_path without the small copies');
\ir ../supabase/store-hardening.sql
select t.ok(private.store_verify() = 'store ok', 'VERIFY: version 8 puts the small copies back');

-- An older store-orders.sql run on purpose drops the lazy call, and is named.
set store.allow_rerun = on;
\ir ../supabase/store-orders.sql
reset store.allow_rerun;
select t.err($$select private.store_verify()$$, 'P0001', 'VERIFY: store_verify names a release_expired without the deletion');

\o
select 'store-address-autodelete: all checks passed';
