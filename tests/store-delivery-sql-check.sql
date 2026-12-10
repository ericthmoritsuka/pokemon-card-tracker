-- Checks local delivery by bairro (store-hardening.sql version 7,
-- plans/hotaru-delivery-plan.md) against plain Postgres: every store script
-- in the order Eric ran them, then store-hardening.sql twice, then the
-- delivery rules as the owner, another signed-in user, and a visitor. The
-- stand-in for Supabase's auth and storage is the one in
-- tests/store-hardening-sql-check.sql. Run by
-- tests/store-delivery-sql-check.sh. Every check raises "FAIL: <label>" on
-- failure, so a clean run means all passed.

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
reset request.jwt.claim.sub;

\ir ../supabase/store-hardening.sql
\ir ../supabase/store-hardening.sql

select t.ok(private.store_verify() = 'store ok', 'VERIFY: store_verify passes with version 10');
select t.ok(private.store_hardening_version() = 10, 'VERIFY: the hardening is version 10');
select t.ok(to_regprocedure('public.place_order(text[],text,text,text,uuid[],uuid)') is null, 'VERIFY: the six-argument place_order is gone');

-- ============================================== no zones: nothing changes

set role anon;
select t.ok((public.store_delivery() -> 'zones') = '[]'::jsonb, 'ZONES: no zones, the public list is empty');

-- OLD: the call a cached page makes, with no delivery at all.
insert into t.v select 'old', public.place_order(t.cards(1, 2), 'Ana', 'old1');
insert into t.v select 'old6', public.place_order(t.cards(3, 3), 'Ana', 'old2', null, '{}', 'aaaaaaaa-0000-4000-8000-000000000001');
reset role;
select t.ok((select (j ->> 'total')::numeric = 10 and (j ->> 'delivery_fee')::numeric = 0 from t.v where k = 'old'), 'OLD: a call without delivery totals the items alone');
select t.ok((select o.delivery_method = 'handoff' and o.delivery_fee_cents = 0 and o.delivery_bairro is null from public.store_orders o where o.code = (select j ->> 'code' from t.v where k = 'old')), 'OLD: a call without delivery is a free hand-off');
select t.ok((select (j ->> 'total')::numeric = 5 from t.v where k = 'old6'), 'OLD: the six-argument call (with request_id) still works');

set role anon;
select t.err($$select public.place_order(t.cards(4, 4), 'Ana', 'z0', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "Rua X", "number": "1"}')$$, '22023', 'ZONES: delivery with no zone listed is refused');
select t.ok((public.place_order(t.cards(4, 4), 'Ana', 'z1', delivery => '{"method": "handoff"}') ->> 'delivery_fee')::numeric = 0, 'ZONES: an explicit hand-off is free');
select t.err($$select public.place_order(t.cards(5, 5), 'Ana', 'z2', delivery => '{"method": "drone"}')$$, '22023', 'ZONES: an unknown method is refused');
reset role;

-- ============================================== owner-only zone writes

set role anon;
select t.err($$select public.save_delivery_zone('{"bairro": "Recife", "zone": "Zona 1", "fee_cents": 800}')$$, '42501', 'WRITES: a visitor cannot add a zone');
select t.err($$select public.save_delivery_settings('{"note": "x"}')$$, '42501', 'WRITES: a visitor cannot change the settings');
select t.err($$select public.store_delivery_admin()$$, '42501', 'WRITES: a visitor cannot read the admin view');
select t.err($$select * from public.store_delivery_zones$$, '42501', 'WRITES: a visitor cannot read the zones table');
select t.err($$insert into public.store_delivery_zones (bairro, zone, fee_cents) values ('Pina', 'Z', 1)$$, '42501', 'WRITES: a visitor cannot insert into the zones table');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select t.err($$select public.save_delivery_zone('{"bairro": "Recife", "zone": "Zona 1", "fee_cents": 800}')$$, '42501', 'WRITES: a signed-in non-owner cannot add a zone');
select t.err($$insert into public.store_delivery_zones (bairro, zone, fee_cents) values ('Pina', 'Z', 1)$$, '42501', 'WRITES: a signed-in user cannot insert into the zones table directly');
select t.ok((select count(*) = 0 from public.store_delivery_zones), 'WRITES: a non-owner reads no zone rows');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into t.v select 'z1', public.save_delivery_zone('{"bairro": "Boa Vista", "zone": "Zona 1", "fee_cents": 800}');
insert into t.v select 'z2', public.save_delivery_zone('{"bairro": "São José", "zone": "Zona 1", "fee_cents": 800}');
insert into t.v select 'z3', public.save_delivery_zone('{"bairro": "Casa Forte", "zone": "Zona 3", "fee_cents": 1800}');
insert into t.v select 'z4', public.save_delivery_zone('{"bairro": "Pina", "zone": "Zona 2", "fee_cents": 1200, "active": false}');
select t.err($$select public.save_delivery_zone('{"bairro": "sao  jose", "zone": "Zona 2", "fee_cents": 100}')$$, '22023', 'WRITES: a bairro repeated without accents or case is refused');
select t.err($$select public.save_delivery_zone('{"bairro": "Derby", "zone": "Zona 1", "fee_cents": -1}')$$, '22023', 'WRITES: a negative fee is refused');
select t.err($$select public.save_delivery_zone('{"bairro": "", "zone": "Zona 1", "fee_cents": 1}')$$, '22023', 'WRITES: an empty bairro is refused');
select t.ok((public.save_delivery_zone((select jsonb_build_object('id', j ->> 'id', 'bairro', 'Casa Forte', 'zone', 'Zona 3', 'fee_cents', 1500) from t.v where k = 'z3')) ->> 'fee_cents')::int = 1500, 'WRITES: the owner edits a fee');
select public.reorder_delivery_zones(array[(select (j ->> 'id')::uuid from t.v where k = 'z3'), (select (j ->> 'id')::uuid from t.v where k = 'z1')]);
select t.ok((select array_agg(z ->> 'bairro') from jsonb_array_elements(public.store_delivery_admin() -> 'zones') z) = array['Casa Forte', 'Boa Vista', 'São José', 'Pina'], 'WRITES: reorder puts the named zones first');
select public.save_delivery_settings('{"note": "Entregas às terças e quintas, depois das 18h", "free_above_cents": 10000}');
select t.err($$select public.save_delivery_settings('{"free_above_cents": 0}')$$, '22023', 'WRITES: a free-delivery amount of zero is refused');
reset role;
reset request.jwt.claim.sub;

-- ============================================== the public read

set role anon;
select t.ok((select array_agg(z ->> 'bairro') from jsonb_array_elements(public.store_delivery() -> 'zones') z) = array['Casa Forte', 'Boa Vista', 'São José'], 'PUBLIC: a visitor sees the active zones only, in order');
select t.ok((select bool_and((select array_agg(k order by k) from jsonb_object_keys(z) k) = array['bairro', 'fee_cents', 'zone']) from jsonb_array_elements(public.store_delivery() -> 'zones') z), 'PUBLIC: each zone shows bairro, zone, and fee only');
select t.ok(public.store_delivery() ->> 'note' = 'Entregas às terças e quintas, depois das 18h' and (public.store_delivery() ->> 'free_above_cents')::int = 10000, 'PUBLIC: the note and free-delivery amount are public');
reset role;

-- ============================================== place_order with delivery

set role anon;
-- FEE: the client says the fee is zero; the server charges the zone's.
insert into t.v select 'd1', public.place_order(t.cards(10, 11), 'Bia', 'd1', null, '{}', null,
	'{"method": "address", "bairro": "boa vista", "street": "Rua da Aurora", "number": "100", "complement": "apto 2", "reference": "perto da ponte", "fee_cents": 0, "fee": 0}');
reset role;
select t.ok((select (j ->> 'total')::numeric = 18 and (j ->> 'delivery_fee')::numeric = 8 from t.v where k = 'd1'), 'FEE: the total is the items plus the zone''s fee, whatever the page sent');
select t.ok((select o.total = 18 and o.delivery_fee_cents = 800 and o.delivery_method = 'address' and o.delivery_bairro = 'Boa Vista' and o.delivery_zone = 'Zona 1'
	and o.delivery_street = 'Rua da Aurora' and o.delivery_number = '100' and o.delivery_complement = 'apto 2' and o.delivery_reference = 'perto da ponte'
	from public.store_orders o where o.code = (select j ->> 'code' from t.v where k = 'd1')), 'FEE: the order keeps the method, bairro, zone, fee, and address');

set role anon;
select t.err($$select public.place_order(t.cards(12, 12), 'Bia', 'd2', delivery => '{"method": "address", "bairro": "Pina", "street": "R", "number": "1"}')$$, '22023', 'BAIRRO: an inactive bairro is refused');
select t.err($$select public.place_order(t.cards(12, 12), 'Bia', 'd2', delivery => '{"method": "address", "bairro": "Olinda", "street": "R", "number": "1"}')$$, '22023', 'BAIRRO: an unknown bairro is refused');
select t.err($$select public.place_order(t.cards(12, 12), 'Bia', 'd2', delivery => '{"method": "address", "bairro": "Boa Vista", "number": "1"}')$$, '22023', 'BAIRRO: an address without a street is refused');
select t.err($$select public.place_order(t.cards(12, 12), 'Bia', 'd2', delivery => '{"method": "address", "bairro": "Boa Vista", "street": "R"}')$$, '22023', 'BAIRRO: an address without a number is refused');
reset role;
select t.ok((select status = 'available' from public.store_listings where id = 'c012'), 'BAIRRO: a refused delivery reserves nothing');

-- FREE: 20 cards at R$ 5 = R$ 100, which reaches free_above (R$ 100).
set role anon;
insert into t.v select 'free', public.place_order(t.cards(20, 39), 'Caio', 'f1', delivery => '{"method": "address", "bairro": "Casa Forte", "street": "Rua A", "number": "5"}');
insert into t.v select 'nofree', public.place_order(t.cards(40, 58), 'Duda', 'f2', delivery => '{"method": "address", "bairro": "Casa Forte", "street": "Rua B", "number": "6"}');
reset role;
select t.ok((select (j ->> 'total')::numeric = 100 and (j ->> 'delivery_fee')::numeric = 0 from t.v where k = 'free'), 'FREE: items at the free-delivery amount pay no fee');
select t.ok((select (j ->> 'total')::numeric = 110 and (j ->> 'delivery_fee')::numeric = 15 from t.v where k = 'nofree'), 'FREE: items below the free-delivery amount pay the fee');

-- A retry with the same request_id returns the same total, fee included.
set role anon;
insert into t.v select 'r1', public.place_order(t.cards(60, 60), 'Eva', 'r1', null, '{}', 'bbbbbbbb-0000-4000-8000-000000000002', '{"method": "address", "bairro": "São José", "street": "Rua C", "number": "7"}');
select t.ok(public.place_order(t.cards(60, 60), 'Eva', 'r1', null, '{}', 'bbbbbbbb-0000-4000-8000-000000000002', '{"method": "address", "bairro": "São José", "street": "Rua C", "number": "7"}') = (select j from t.v where k = 'r1'), 'FEE: a retry returns the same order and fee');
reset role;

-- ============================================== privacy

set role anon;
select t.err($$select delivery_street from public.store_orders$$, '42501', 'PRIVACY: a visitor cannot read addresses');
select t.err($$select public.store_order_deliveries(array['HTR-0001'])$$, '42501', 'PRIVACY: a visitor cannot call the owner''s delivery read');
select t.ok((select bool_and(not (o::text ~* 'aurora|street|reference|complement|perto da ponte')) from jsonb_array_elements(public.order_status(array[(select (j ->> 'receipt_token')::uuid from t.v where k = 'd1')])) o), 'PRIVACY: the buyer''s order page carries no address');
select t.ok((select (o ->> 'delivery_fee')::numeric = 8 and o ->> 'delivery_method' = 'address' from jsonb_array_elements(public.order_status(array[(select (j ->> 'receipt_token')::uuid from t.v where k = 'd1')])) o), 'PRIVACY: the buyer''s order page says the method and fee');
select t.ok((select bool_and(i ->> 'listing_id' is not null) and count(*) > 0 from jsonb_array_elements(public.order_status(array[(select (j ->> 'receipt_token')::uuid from t.v where k = 'd1')])) o, jsonb_array_elements(o -> 'items') i), 'STATUS: the buyer''s order page names each item''s listing_id');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select t.err($$select public.store_order_deliveries(array['HTR-0001'])$$, '42501', 'PRIVACY: a non-owner cannot read deliveries');
select t.err($$select public.forget_order_address('HTR-0001')$$, '42501', 'PRIVACY: a non-owner cannot delete an address');
select t.ok((select count(*) = 0 from public.store_orders), 'PRIVACY: a non-owner reads no orders');

-- The owner reads it, deletes it once delivered.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok((select public.store_order_deliveries(array[j ->> 'code', (select j ->> 'code' from t.v where k = 'old')]) -> (j ->> 'code') ->> 'street' = 'Rua da Aurora' from t.v where k = 'd1'), 'PRIVACY: the owner reads the address');
select t.ok((select not (public.store_order_deliveries(array[j ->> 'code']) ? (j ->> 'code')) from t.v where k = 'old'), 'PRIVACY: a hand-off order has no delivery entry');
select t.err($$select public.forget_order_address((select j ->> 'code' from t.v where k = 'd1'))$$, '22023', 'FORGET: an open order keeps its address');
select public.mark_paid((select j ->> 'code' from t.v where k = 'd1'));
select public.mark_delivered((select j ->> 'code' from t.v where k = 'd1'));
select public.forget_order_address((select j ->> 'code' from t.v where k = 'd1'));
select t.ok((select o.delivery_street is null and o.delivery_number is null and o.delivery_complement is null and o.delivery_reference is null
	and o.delivery_address_deleted_at is not null and o.delivery_bairro = 'Boa Vista' and o.delivery_fee_cents = 800 and o.total = 18
	from public.store_orders o where o.code = (select j ->> 'code' from t.v where k = 'd1')), 'FORGET: Delete address nulls the address lines and keeps the fee');
reset role;
reset request.jwt.claim.sub;

-- An older script that redefines order_status, run on purpose, is named.
set store.allow_rerun = on;
\ir ../supabase/store-bundles.sql
reset store.allow_rerun;
select t.err($$select private.store_verify()$$, 'P0001', 'VERIFY: store_verify names what an older script undid');
set store.allow_rerun = on;
\ir ../supabase/store-consignment.sql
reset store.allow_rerun;
\ir ../supabase/store-hardening.sql
select t.ok(private.store_verify() = 'store ok', 'VERIFY: the recovery brings delivery back');

-- The optional suggested list goes in off and leaves listed bairros alone.
\ir ../supabase/oneoff/delivery-zones-suggested.sql
select t.ok((select count(*) = 3 from public.store_delivery_zones where active), 'SEED: the suggested zones go in off');
select t.ok((select fee_cents = 800 and active from public.store_delivery_zones where bairro = 'Boa Vista'), 'SEED: a bairro already listed is left as it is');
select t.ok((select count(*) >= 30 from public.store_delivery_zones), 'SEED: the suggested zones are added');

\o
select 'store-delivery: all checks passed';
