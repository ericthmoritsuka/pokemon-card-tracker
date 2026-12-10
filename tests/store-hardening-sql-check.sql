-- Checks supabase/store-hardening.sql (H1, H2, H3, M4, M5, and M6 of the
-- HOTARU principal engineer review) against plain Postgres. It runs every
-- store script in the order Eric ran them, shows each defect on that chain
-- (inside a transaction that is rolled back), runs the hardening file twice,
-- shows each defect gone, and then checks that an older script refuses to
-- run over it. The stand-in for Supabase's auth and storage is the one in
-- tests/store-consignment-sql-check.sql. Run by
-- tests/store-hardening-sql-check.sh. Every check raises on failure, so a
-- clean run means all passed.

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
-- Listing IDs c001 to c140, R$ 5 each.
create function t.cards(a int, b int) returns text[] language sql immutable as
	$$ select array_agg('c' || lpad(n::text, 3, '0') order by n) from generate_series(a, b) n $$;
grant execute on function t.cards(int, int) to anon, authenticated;
-- One available ETB unit, read as the test's own user.
create function t.unit() returns text language sql stable security definer as
	$$ select l.id from public.store_listings l where l.card_id = (select j ->> 'id' from t.v where k = 'etb') and l.status = 'available' order by l.id limit 1 $$;
grant execute on function t.unit() to anon, authenticated;

insert into public.groups (id, name, owner_id) values ('10000000-0000-0000-0000-000000000000', 'Fam', '00000000-0000-0000-0000-00000000000a');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.store_sync((
	select jsonb_agg(jsonb_build_object('id', 'c' || lpad(n::text, 3, '0'), 'card_id', 'x-' || n, 'catalog', 'international', 'language', 'en', 'name', 'Card ' || n, 'price_brl', 5))
	from generate_series(1, 140) n
));
insert into t.v select 'etb', public.save_product('{"name": "ETB", "price_brl": 300, "quantity": 2}');
reset role;
reset request.jwt.claim.sub;

-- ============================================== before: the defects exist

begin;

-- H1: one phone, three orders, nothing stops it.
set local role anon;
select public.place_order(t.cards(1, 20), 'x', 'x');
select public.place_order(t.cards(21, 40), 'x', 'x');
select t.ok(public.place_order(t.cards(41, 60), 'x', 'x') ? 'code', 'before H1: one phone holds 60 cards');
reset role;

-- H2: order 10000 gets HTR-1000, and a failed order uses a number.
select setval('public.store_order_number', 9999);
set local role anon;
select t.ok(public.place_order(t.cards(61, 61), 'y', 'y') ->> 'code' = 'HTR-1000', 'before H2: order 10000 is cut to HTR-1000');
select t.err($$select public.place_order('{nope}', 'y', 'y')$$, '23505', 'before H2: order 10001 collides with HTR-1000 and breaks checkout');
reset role;
select t.ok((select last_value from public.store_order_number) = 10001, 'before H2: the failed order used a number');
select setval('public.store_order_number', 100);

-- H3: a buyer reserves one ETB, then a stale form saves quantity 2.
set local role anon;
select public.place_order(array[t.unit()], 'z', 'z');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok((public.save_product((select jsonb_build_object('id', j ->> 'id', 'name', 'ETB', 'price_brl', 300, 'quantity', 2, 'description', 'typo fixed') from t.v where k = 'etb')) ->> 'available')::int = 2,
	'before H3: a stale save brings the reserved unit back as a new one');
reset role;

-- M4 and M5: a fourth receipt goes in, and a receipt does not move the deadline.
insert into t.v select 'm', public.place_order(t.cards(62, 62), 'w', 'w');
update public.store_orders set reserved_until = now() + interval '1 hour' where code = (select j ->> 'code' from t.v where k = 'm');
set local role anon;
insert into storage.objects (bucket_id, name) select 'store-receipts', (j ->> 'receipt_token') || '/r' || n || '.jpg' from t.v, generate_series(1, 4) n where k = 'm';
select public.attach_receipt((j ->> 'receipt_token')::uuid, (j ->> 'receipt_token') || '/r4.jpg') from t.v where k = 'm';
reset role;
select t.ok((select count(*) from storage.objects where name like (select j ->> 'receipt_token' from t.v where k = 'm') || '/%') = 4, 'before M5: a fourth receipt is taken');
select t.ok((select reserved_until < now() + interval '2 hours' from public.store_orders where code = (select j ->> 'code' from t.v where k = 'm')), 'before M4: a receipt leaves the deadline at one hour');

rollback;

-- ================================================ the fix, run twice

\ir ../supabase/store-hardening.sql
\ir ../supabase/store-hardening.sql

select t.ok(private.store_verify() = 'store ok', 'store_verify passes after the hardening');
select setval('public.store_order_number', 9998);

-- ============================================================ after: H1

set role anon;
set request.headers = '{"x-forwarded-for": "203.0.113.7, 10.0.0.1"}';

-- The honest path still works.
insert into t.v select 'h1', public.place_order(t.cards(1, 2), 'Ana', '(81) 9 9999-0000');
select t.ok((select j ? 'receipt_token' and j ->> 'code' = 'HTR-9999' from t.v where k = 'h1'), 'an honest order goes through, with the same return shape');

-- Per phone: the same number typed another way is the same phone.
reset request.headers;
select public.place_order(t.cards(3, 3), 'Ana', '81999990000');
select t.err($$select public.place_order(t.cards(4, 4), 'Ana', '81 99999 0000')$$, '22023', 'H1: a third pending order from one phone is refused');

-- Per client: two orders from one address, a third refused even with a new phone.
set request.headers = '{"x-forwarded-for": "198.51.100.9"}';
select public.place_order(t.cards(5, 5), 'B', '1');
select public.place_order(t.cards(6, 6), 'B', '2');
select t.err($$select public.place_order(t.cards(7, 7), 'B', '3')$$, '22023', 'H1: a third pending order from one client is refused');
reset request.headers;
reset role;
select t.ok((select count(*) = 0 from public.store_orders where client_key like '%198.51.100.9%'), 'H1: the client key is a hash, not the address');

-- Global: pending orders hold at most 100 cards (5 held now).
set role anon;
select public.place_order(t.cards(10, 29), 'C', 'c1');
select public.place_order(t.cards(30, 49), 'C', 'c2');
select public.place_order(t.cards(50, 64) || t.cards(100, 104), 'D', 'd1');
select public.place_order(t.cards(105, 124), 'D', 'd2');
select t.err($$select public.place_order(t.cards(125, 140), 'D', 'd3')$$, '22023', 'H1: an order past 100 reserved cards is refused');
select t.ok(public.place_order(t.cards(125, 139), 'D', 'd3') ? 'code', 'H1: an order up to exactly 100 cards goes through');
select t.err($$select public.place_order(t.cards(70, 70), 'E', 'e1')$$, '22023', 'H1: the 101st card is refused');

-- Eric cancels one, and orders flow again.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.cancel_order((select j ->> 'code' from t.v where k = 'h1'));
set role anon;
reset request.jwt.claim.sub;
select t.ok(public.place_order(t.cards(70, 70), 'E', 'e1') ? 'code', 'H1: a cancelled order frees room');
reset role;

-- ============================================================ after: H2

select t.ok((select count(*) from public.store_orders where code = 'HTR-10000') = 1, 'H2: order 10000 is HTR-10000');
select t.ok((select count(*) from public.store_orders where code = 'HTR-1000') = 0, 'H2: nothing is cut to HTR-1000');

-- Free the cap for the rest of the checks.
update public.store_orders set status = 'cancelled', ended_at = now() where status = 'pending';
-- With no owner document yet, the cancels above withdrew their cards
-- (QA shop 5 fails closed: every released card is missing); put them back.
update public.store_listings set status = 'available', order_id = null where status in ('reserved', 'withdrawn') and kind = 'single' and id like 'c0%';

select setval('public.store_order_number', 10010);
set role anon;
select public.place_order('{nope}', 'y', 'y');
select public.place_order(t.cards(2, 2), 'y', 'y1');
select public.place_order(array['c002', 'c003'], 'y', 'y2');
reset role;
select t.ok((select last_value from public.store_order_number) = 10011, 'H2: failed orders (unknown ID, card taken) use no number');

-- A code taken another way is skipped, not collided with.
insert into public.store_orders (code, name, phone, total, reserved_until, status) values ('HTR-10012', 'old', 'old', 1, now(), 'cancelled');
set role anon;
select t.ok(public.place_order(t.cards(4, 4), 'y', 'y3') ->> 'code' = 'HTR-10013', 'H2: an existing code is skipped');
reset role;

-- ============================================================ after: H3

set role anon;
select public.place_order(array[t.unit()], 'z', 'z');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok((public.save_product((select jsonb_build_object('id', j ->> 'id', 'name', 'ETB', 'price_brl', 300, 'quantity', 2, 'expected_available', 2, 'description', 'typo fixed') from t.v where k = 'etb')) ->> 'available')::int = 1,
	'H3: a stale form that left the quantity alone keeps the 1 unit left');
select t.ok((public.save_product((select jsonb_build_object('id', j ->> 'id', 'name', 'ETB', 'price_brl', 300, 'quantity', 3, 'expected_available', 2) from t.v where k = 'etb')) ->> 'available')::int = 2,
	'H3: a stale form that adds one adds one to what is left');
select t.ok((public.save_product((select jsonb_build_object('id', j ->> 'id', 'name', 'ETB', 'price_brl', 300, 'quantity', 0, 'expected_available', 5) from t.v where k = 'etb')) ->> 'available')::int = 0,
	'H3: never below zero');
select t.ok((public.save_product((select jsonb_build_object('id', j ->> 'id', 'name', 'ETB', 'price_brl', 300, 'quantity', 2) from t.v where k = 'etb')) ->> 'available')::int = 2,
	'H3: the old admin call (no expected_available) still sets the count');
select t.ok((public.save_product((select jsonb_build_object('id', j ->> 'id', 'name', 'ETB', 'price_brl', 300, 'quantity', 2, 'expected_available', 2, 'active', false) from t.v where k = 'etb')) ->> 'available')::int = 0,
	'H3: inactive still offers no unit');
select t.ok((public.save_product('{"name": "New box", "price_brl": 10, "quantity": 3}') ->> 'available')::int = 3, 'H3: a new product gets its quantity');
reset role;
reset request.jwt.claim.sub;

-- ====================================================== after: M4 and M5

set role anon;
insert into t.v select 'm', public.place_order(t.cards(40, 40), 'w', 'w');
reset role;
update public.store_orders set reserved_until = now() + interval '1 hour' where code = (select j ->> 'code' from t.v where k = 'm');
set role anon;
insert into storage.objects (bucket_id, name) select 'store-receipts', (j ->> 'receipt_token') || '/r' || n || '.jpg' from t.v, generate_series(1, 3) n where k = 'm';
select t.err(format($$insert into storage.objects (bucket_id, name) values ('store-receipts', '%s/r4.jpg')$$, (select j ->> 'receipt_token' from t.v where k = 'm')), '42501', 'M5: a fourth receipt is refused');
select t.ok(public.attach_receipt((j ->> 'receipt_token')::uuid, (j ->> 'receipt_token') || '/r3.jpg') ? 'receipt_at', 'M5: the last allowed file can still be attached') from t.v where k = 'm';
select t.err($$select public.attach_receipt(gen_random_uuid(), 'x/r.jpg')$$, '22023', 'M5: attach_receipt still refuses a bad path');
reset role;
select t.ok((select reserved_until > now() + interval '47 hours' from public.store_orders where code = (select j ->> 'code' from t.v where k = 'm')), 'M4: a receipt moves the deadline to 48 hours from now');

-- ============================================ after: the listing invariant

-- The owner's document (supabase/setup.sql). Keys are card + language +
-- finish; each copy below is named for the rule it exercises.
insert into public.documents (user_id, doc) values ('00000000-0000-0000-0000-00000000000a', $doc${
	"cards": [
		{"id": "pair-1", "card_id": "sv01-001", "catalog": "international", "language": "en", "variant_id": "holo"},
		{"id": "pair-2", "card_id": "sv01-001", "catalog": "international", "language": "en", "variant_id": "holo"},
		{"id": "lone-rh", "card_id": "sv01-002", "language": "en", "finish_raw": "Reverse Holo"},
		{"id": "lone-rh-normal", "card_id": "sv01-002", "language": "en", "variant_id": "normal"},
		{"id": "unset", "card_id": "sv01-003", "language": "en"},
		{"id": "unset-normal", "card_id": "sv01-003", "language": "en", "variant_id": "normal"},
		{"id": "marked", "card_id": "sv01-004", "language": "en", "variant_id": "holo", "for_sale": true},
		{"id": "marked-held", "card_id": "sv01-005", "language": "en", "for_sale": true},
		{"id": "pocket", "card_id": "sv01-006", "language": "en"},
		{"id": "pocket-loose", "card_id": "sv01-006", "language": "en"},
		{"id": "gone", "card_id": "sv01-007", "language": "en", "deleted_at": "2026-11-26T10:00:00Z"},
		{"id": "gone-twin", "card_id": "sv01-007", "language": "en"},
		{"id": "old-binder", "card_id": "sv01-008", "language": "en"},
		{"id": "old-binder-2", "card_id": "sv01-008", "language": "en"},
		{"id": "pt", "card_id": "sv01-009", "language": "pt"},
		{"id": "pt-en", "card_id": "sv01-009", "language": "en"},
		{"id": "flip-a", "card_id": "sv01-010", "language": "en", "variant_id": "normal"},
		{"id": "flip-b", "card_id": "sv01-010", "language": "en", "variant_id": "normal"},
		{"id": "flip-c", "card_id": "sv01-010", "language": "en", "variant_id": "normal"}
	],
	"binders": [
		{"id": "b1", "name": "Hand", "rows": 3, "cols": 3, "page_count": 2, "slots": [
			{"page": 1, "position": 1, "entry_id": "pocket"},
			{"page": 1, "position": 2, "entry_id": "marked-held"}
		]},
		{"id": "b2", "name": "Gone", "rows": 3, "cols": 3, "page_count": 1, "deleted_at": "2026-11-20T10:00:00Z", "slots": [
			{"page": 1, "position": 1, "entry_id": "old-binder"}
		]}
	]
}$doc$);

create function t.row(id text) returns jsonb language sql immutable as
	$$ select jsonb_build_object('id', id, 'card_id', 'x', 'catalog', 'international', 'language', 'en', 'name', id, 'price_brl', 5) $$;
create function t.sync(ids text[], relist boolean default true) returns jsonb language sql as
	$$ select public.store_sync((select coalesce(jsonb_agg(t.row(i) order by o), '[]') from unnest(ids) with ordinality u(i, o)), relist) $$;
create function t.reason(answer jsonb, id text) returns text language sql immutable as
	$$ select s ->> 'reason' from jsonb_array_elements(coalesce(answer -> '_skipped', '[]')) s where s ->> 'id' = id $$;
create function t.verify_error() returns text language plpgsql as $$
begin
	perform private.store_verify();
	return '';
exception when others then
	return sqlerrm;
end $$;
grant execute on all functions in schema t to anon, authenticated;

select count(*) as items into temp kit_items from public.store_bundle_items;
grant select on kit_items to authenticated;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

insert into t.v select 'inv', t.sync(array['pair-1', 'pair-2', 'lone-rh', 'unset', 'marked', 'marked-held', 'pocket', 'pocket-loose', 'gone', 'nope', 'old-binder', 'pt', 'c040', (select l.id from public.store_listings l where l.kind = 'sealed' and l.status = 'available' limit 1)]);

select t.ok(j -> 'pair-1' ->> 'status' = 'available' and t.reason(j, 'pair-1') is null, 'invariant: the first of two loose copies is listed') from t.v where k = 'inv';
select t.ok(t.reason(j, 'pair-2') = 'last' and not j ? 'pair-2', 'invariant: a batch of two loose copies keeps the second home') from t.v where k = 'inv';
select t.ok(t.reason(j, 'lone-rh') = 'last', 'invariant: a lone reverse holo is the last of its finish') from t.v where k = 'inv';
select t.ok(t.reason(j, 'unset') = 'last', 'invariant: an unset finish never pairs with Normal') from t.v where k = 'inv';
select t.ok(j -> 'marked' ->> 'status' = 'available', 'invariant: a last copy marked For sale is listed') from t.v where k = 'inv';
select t.ok(j -> 'marked-held' ->> 'status' = 'available', 'invariant: a copy in a pocket marked For sale is listed') from t.v where k = 'inv';
select t.ok(t.reason(j, 'pocket') = 'held', 'invariant: a copy in a hand binder pocket is held') from t.v where k = 'inv';
select t.ok(j -> 'pocket-loose' ->> 'status' = 'available', 'invariant: its loose twin is listed (the pocket copy stays home)') from t.v where k = 'inv';
select t.ok(t.reason(j, 'gone') = 'missing', 'invariant: a deleted copy is missing') from t.v where k = 'inv';
select t.ok(t.reason(j, 'nope') = 'missing', 'invariant: an unknown copy is missing') from t.v where k = 'inv';
select t.ok(j -> 'old-binder' ->> 'status' = 'available', 'invariant: a deleted binder holds nothing') from t.v where k = 'inv';
select t.ok(t.reason(j, 'pt') = 'last', 'invariant: another language is another key') from t.v where k = 'inv';
select t.ok(j -> 'c040' ->> 'status' = 'reserved' and t.reason(j, 'c040') is null, 'invariant: a reserved row passes through untouched') from t.v where k = 'inv';
select t.ok(jsonb_array_length(j -> '_skipped') = 7, 'invariant: seven rows skipped, nothing else') from t.v where k = 'inv';
select t.ok((select count(*) from public.store_listings where id in ('pair-2', 'lone-rh', 'unset', 'pocket', 'gone', 'nope', 'pt')) = 0, 'invariant: no skipped row reached the catalog');
select t.ok((select count(*) from public.store_listings where kind = 'sealed' and status = 'available') > 0, 'invariant: sealed units untouched');
select t.ok((select count(*) from public.store_bundle_items) = (select items from kit_items), 'invariant: kit items untouched');

-- A copy listed earlier that breaks the rule now is withdrawn (fail closed),
-- and a clean call keeps the answer's old shape.
select t.ok(t.reason(t.sync(array['pair-2', 'pair-1']), 'pair-1') = 'last', 'invariant: order decides which copy stays home');
select t.ok((select status from public.store_listings where id = 'pair-1') = 'withdrawn', 'invariant: a skipped copy listed before is withdrawn');
select t.ok(not (t.sync(array['pair-1']) ? '_skipped'), 'invariant: no _skipped key when nothing is skipped');

-- v128 review H1: three copies of one finish, B reserved by an open order
-- and not named in the call. Listing A and C would leave none at home.
reset role;
insert into public.store_listings (id, kind, card_id, catalog, language, name, price_brl, status)
values ('flip-b', 'single', 'sv01-010', 'international', 'en', 'flip-b', 5, 'reserved');
set role authenticated;
insert into t.v select 'flip', t.sync(array['pair-1', 'flip-a', 'flip-c']);
select t.ok(j -> 'flip-a' ->> 'status' = 'available', 'H1: one loose copy beside a reserved one is listed') from t.v where k = 'flip';
select t.ok(t.reason(j, 'flip-c') = 'last', 'H1: a reserved copy counts as leaving, so the last loose copy stays home') from t.v where k = 'flip';
reset role;
update public.store_listings set status = 'sold' where id = 'flip-b';
set role authenticated;
select t.ok(t.reason(t.sync(array['pair-1', 'flip-c', 'flip-a']), 'flip-a') = 'last', 'H1: a sold copy still in the document counts as leaving too');

-- v128 review H2: a withdrawn listing comes back only when asked.
select t.ok((select status from public.store_listings where id = 'flip-a') = 'withdrawn', 'H2: flip-a was withdrawn by the call before');
select t.ok(t.sync(array['pair-1', 'flip-a'], false) -> 'flip-a' ->> 'status' = 'withdrawn', 'H2: relist false never revives a withdrawn listing');
select t.ok((select status from public.store_listings where id = 'pair-1') = 'available', 'H2: relist false still keeps a live listing live');
select t.ok(t.sync(array['pair-1', 'flip-a'], true) -> 'flip-a' ->> 'status' = 'available', 'H2: relist true (Publish changes) revives it');
reset role;
select t.ok(to_regprocedure('public.store_sync(jsonb)') is null, 'H2: the one-argument store_sync is gone, so a v127 client fails closed');
select t.ok(private.store_hardening_version() = 10, 'M6: the guard is at version 10');

-- QA shop 5: a card an expired or cancelled order puts back passes the
-- invariant first. flip-a is on sale; flip-b comes back from an order.
insert into public.store_orders (id, code, name, phone, total, reserved_until, status)
values ('20000000-0000-0000-0000-000000000001', 'HTR-9001', 'Buyer A', '000', 5, now() - interval '1 hour', 'pending');
update public.store_listings set status = 'reserved', order_id = '20000000-0000-0000-0000-000000000001' where id = 'flip-b';
update public.store_listings set status = 'available' where id = 'flip-a';
delete from public.store_listings where id = 'flip-c';
select private.release_expired();
select t.ok((select status from public.store_listings where id = 'flip-b') = 'available', 'QA5: a released card that keeps one copy home goes back on sale');

insert into public.store_orders (id, code, name, phone, total, reserved_until, status)
values ('20000000-0000-0000-0000-000000000002', 'HTR-9002', 'Buyer A', '000', 5, now() - interval '1 hour', 'pending');
update public.store_listings set status = 'reserved', order_id = '20000000-0000-0000-0000-000000000002' where id = 'flip-b';
insert into public.store_listings (id, kind, card_id, catalog, language, name, price_brl, status)
values ('flip-c', 'single', 'sv01-010', 'international', 'en', 'flip-c', 5, 'available');
select private.release_expired();
select t.ok((select status from public.store_listings where id = 'flip-b') = 'withdrawn', 'QA5: an expired order never puts back the last copy at home');

insert into public.store_orders (id, code, name, phone, total, reserved_until, status)
values ('20000000-0000-0000-0000-000000000003', 'HTR-9003', 'Buyer A', '000', 5, now() + interval '1 hour', 'pending');
update public.store_listings set status = 'reserved', order_id = '20000000-0000-0000-0000-000000000003' where id = 'flip-b';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.cancel_order('HTR-9003');
reset role;
select t.ok((select status from public.store_listings where id = 'flip-b') = 'withdrawn', 'QA5: a cancelled order never puts back the last copy at home');
update public.store_listings set status = 'reserved', order_id = '20000000-0000-0000-0000-000000000003' where id = 'pocket';
update public.store_orders set status = 'pending' where code = 'HTR-9003';
set role authenticated;
select public.cancel_order('HTR-9003');
reset role;
select t.ok(coalesce((select status from public.store_listings where id = 'pocket'), 'withdrawn') <> 'available', 'QA5: a cancelled order never puts a card in a pocket back on sale');
set role authenticated;

-- v9: a released copy comes back only if the Shop would list it now. A
-- copy set Not for sale, or a copy of a starred card, is withdrawn; a plain
-- spare with a twin at home comes back. Rolled back.
begin;
reset role;
update public.documents set doc = jsonb_set(doc, '{cards}', (doc -> 'cards') || $cards$[
	{"id": "nfs-a", "card_id": "sv01-011", "language": "en", "variant_id": "holo"},
	{"id": "nfs-b", "card_id": "sv01-011", "language": "en", "variant_id": "holo", "for_sale": false},
	{"id": "fav-a", "card_id": "sv01-012", "language": "en", "variant_id": "holo", "is_favorite": true},
	{"id": "fav-b", "card_id": "sv01-012", "language": "en", "variant_id": "holo"},
	{"id": "ok-a", "card_id": "sv01-013", "language": "en", "variant_id": "holo"},
	{"id": "ok-b", "card_id": "sv01-013", "language": "en", "variant_id": "holo"}
]$cards$::jsonb);
insert into public.store_orders (id, code, name, phone, total, reserved_until, status)
values ('20000000-0000-0000-0000-000000000004', 'HTR-9004', 'Buyer B', '000', 15, now() - interval '1 hour', 'pending');
insert into public.store_listings (id, kind, card_id, catalog, language, name, price_brl, status, order_id)
select x, 'single', 'x', 'international', 'en', x, 5, 'reserved', '20000000-0000-0000-0000-000000000004'
from unnest(array['nfs-b', 'fav-b', 'ok-b']) x;
select private.release_expired();
select t.ok((select status from public.store_listings where id = 'nfs-b') = 'withdrawn', 'RELEASE: a released copy set Not for sale is withdrawn');
select t.ok((select status from public.store_listings where id = 'fav-b') = 'withdrawn', 'RELEASE: a released copy of a starred card is withdrawn');
select t.ok((select status from public.store_listings where id = 'ok-b') = 'available', 'RELEASE: a released spare with a twin at home still comes back');
rollback;

-- No document at all: every single is skipped.
reset role;
delete from t.v where k = 'doc';
insert into t.v select 'doc', to_jsonb(d) from public.documents d;
delete from public.documents;
set role authenticated;
select t.ok(t.reason(t.sync(array['pair-1']), 'pair-1') = 'missing', 'invariant: without a document every copy is missing');
reset role;
insert into public.documents (user_id, doc) select (j ->> 'user_id')::uuid, j -> 'doc' from t.v where k = 'doc';
reset request.jwt.claim.sub;

-- =================================================== M3 (developer review)

-- A checkout retried after a lost response. Rolled back, from a shop with
-- no pending orders, so the H1 counts above do not interfere.
begin;
update public.store_listings set status = 'available', order_id = null where status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
create function t.reserved() returns bigint language sql stable security definer as
	$$ select count(*) from public.store_listings where status = 'reserved' $$;
grant execute on function t.reserved() to anon;
create function t.pending() returns bigint language sql stable security definer as
	$$ select count(*) from public.store_orders where status = 'pending' $$;
grant execute on function t.pending() to anon;
-- Four cards back on sale (the checks above withdrew some), c071 to c074.
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(71, 74));
create function t.m3(i int) returns text language sql immutable as
	$$ select 'c0' || (70 + i)::text $$;
grant execute on function t.m3(int) to anon;
set local role anon;
set local request.headers = '{"x-forwarded-for": "198.51.100.3"}';
delete from t.v where k like 'm3%';

insert into t.v select 'm3a', public.place_order(array[t.m3(1), t.m3(2)], 'Rita', 'r1', null, '{}', 'a3a3a3a3-0000-4000-8000-000000000001');
select t.ok((select j ? 'code' and j ? 'receipt_token' from t.v where k = 'm3a') and t.reserved() = 2, 'M3: an order with a request_id goes through');

-- The response was lost: the same attempt again gets the same order.
insert into t.v select 'm3b', public.place_order(array[t.m3(1), t.m3(2)], 'Rita', 'r1', null, '{}', 'a3a3a3a3-0000-4000-8000-000000000001');
select t.ok((select a.j = b.j from t.v a, t.v b where a.k = 'm3a' and b.k = 'm3b'), 'M3: a repeat call returns the same code, token, hold, and total');
select t.ok(t.reserved() = 2, 'M3: a repeat call reserves nothing more');
select t.ok(t.pending() = 1, 'M3: a repeat call makes no second order');

-- Another attempt for the same cards is someone else: taken.
insert into t.v select 'm3c', public.place_order(array[t.m3(1), t.m3(2)], 'Rui', 'r2', null, '{}', 'a3a3a3a3-0000-4000-8000-000000000002');
select t.ok((select not (j ? 'code') and j -> 'unavailable' ?& array[t.m3(1), t.m3(2)] from t.v where k = 'm3c'), 'M3: a different request_id with the same cards gets taken');

reset request.headers;
-- No request_id: as before, the same cards are taken and new ones order.
insert into t.v select 'm3d', public.place_order(array[t.m3(1)], 'Rui', 'r2');
select t.ok((select j -> 'unavailable' ? t.m3(1) from t.v where k = 'm3d'), 'M3: without a request_id, a taken card is still taken');
insert into t.v select 'm3e', public.place_order(array[t.m3(3)], 'Rui', 'r2');
insert into t.v select 'm3f', public.place_order(array[t.m3(4)], 'Rui', 'r3');
select t.ok((select count(distinct j ->> 'code') = 2 from t.v where k in ('m3e', 'm3f')) and t.reserved() = 4, 'M3: without a request_id, every call is a new order');
rollback;

-- ============================================= STALE (v8 stale request)

-- A buyer whose response was lost comes back after the hold ran out: the
-- expired order gives up its request_id and a new order is placed under it.
-- A pending order's request_id still returns that order. Rolled back.
begin;
update public.store_listings set status = 'available', order_id = null where status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(71, 74));
create function t.pending() returns bigint language sql stable security definer as
	$$ select count(*) from public.store_orders where status = 'pending' $$;
grant execute on function t.pending() to anon;
create function t.m3(i int) returns text language sql immutable as
	$$ select 'c0' || (70 + i)::text $$;
grant execute on function t.m3(int) to anon;
create function t.by_code(c text) returns jsonb language sql stable security definer as
	$$ select jsonb_build_object('status', o.status, 'request_id', o.request_id) from public.store_orders o where o.code = c $$;
grant execute on function t.by_code(text) to anon;
create function t.with_rid(r uuid) returns bigint language sql stable security definer as
	$$ select count(*) from public.store_orders where request_id = r $$;
grant execute on function t.with_rid(uuid) to anon;
set local role anon;
set local request.headers = '{"x-forwarded-for": "198.51.100.4"}';
delete from t.v where k like 'st%';

insert into t.v select 'st1', public.place_order(array[t.m3(1)], 'Rita', 'r1', null, '{}', 'b4b4b4b4-0000-4000-8000-000000000001');
-- The hold runs out (release_expired, at the next call, marks it expired).
-- The retry asks for another card: the released one may be withdrawn by
-- the listing invariant, which is not what this checks.
reset role;
update public.store_orders set reserved_until = now() - interval '1 minute' where code = (select j ->> 'code' from t.v where k = 'st1');
set local role anon;
insert into t.v select 'st2', public.place_order(array[t.m3(2)], 'Rita', 'r1', null, '{}', 'b4b4b4b4-0000-4000-8000-000000000001');
select t.ok((select b.j ? 'code' and a.j ->> 'code' <> b.j ->> 'code' and (b.j ->> 'reserved_until')::timestamptz > now() from t.v a, t.v b where a.k = 'st1' and b.k = 'st2'), 'STALE: an expired order''s request_id replayed places a new order with a new code');
select t.ok((select t.by_code(j ->> 'code') = '{"status": "expired", "request_id": null}'::jsonb from t.v where k = 'st1'), 'STALE: the expired order stays expired and gives up its request_id');
select t.ok(t.with_rid('b4b4b4b4-0000-4000-8000-000000000001') = 1 and (select t.by_code(j ->> 'code') ->> 'status' = 'pending' from t.v where k = 'st2'), 'STALE: the new order holds the request_id');

-- The new order is pending: replaying again returns it, one order.
insert into t.v select 'st3', public.place_order(array[t.m3(2)], 'Rita', 'r1', null, '{}', 'b4b4b4b4-0000-4000-8000-000000000001');
select t.ok((select a.j = b.j from t.v a, t.v b where a.k = 'st2' and b.k = 'st3') and t.pending() = 1, 'STALE: a pending order''s request_id replayed returns the same code, one order');
rollback;

-- ======================================== CARDS (v9 cards_per_client)

-- One connection holds at most 20 cards across its pending orders. A
-- different client, the SQL Editor (no client key), and a retry of an order
-- already placed are not refused. Rolled back, from a shop with no pending
-- orders.
begin;
update public.store_listings set status = 'available', order_id = null where kind = 'single' and status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(1, 40));
create function t.msg(stmt text) returns text language plpgsql as $$
begin
	execute stmt;
	return null;
exception when others then
	return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function t.msg(text) to anon;
set local role anon;
set local request.headers = '{"x-forwarded-for": "198.51.100.20"}';
delete from t.v where k like 'cpc%';

insert into t.v select 'cpc1', public.place_order(t.cards(1, 15), 'Caio', 'p1', null, '{}', 'c5c5c5c5-0000-4000-8000-000000000001');
select t.ok((select j ? 'code' from t.v where k = 'cpc1'), 'CARDS: a client places an order of 15 cards');
select t.ok(t.msg($$select public.place_order(t.cards(16, 21), 'Caio', 'p2')$$) = '22023 This connection is holding too many cards in unpaid orders. Pay one of them first.', 'CARDS: 15 held plus 6 more is refused with the per-connection message');
insert into t.v select 'cpc2', public.place_order(t.cards(16, 20), 'Caio', 'p2');
select t.ok((select j ? 'code' from t.v where k = 'cpc2'), 'CARDS: 15 held plus 5 more goes through');
-- 20 held: a retry of the 15-card order returns it, not refused.
insert into t.v select 'cpc3', public.place_order(t.cards(1, 15), 'Caio', 'p1', null, '{}', 'c5c5c5c5-0000-4000-8000-000000000001');
select t.ok((select a.j = b.j from t.v a, t.v b where a.k = 'cpc1' and b.k = 'cpc3'), 'CARDS: a retry of an order already placed is not refused');
set local request.headers = '{"x-forwarded-for": "198.51.100.21"}';
insert into t.v select 'cpc4', public.place_order(t.cards(21, 26), 'Dora', 'p3');
select t.ok((select j ? 'code' from t.v where k = 'cpc4'), 'CARDS: a different client is not affected');
reset request.headers;
insert into t.v select 'cpc5', public.place_order(t.cards(27, 40), 'Eva', 'p4');
select t.ok((select j ? 'code' from t.v where k = 'cpc5'), 'CARDS: no client key (SQL Editor) is not limited');
rollback;

-- ================================== CFIP (client_key uses cf-connecting-ip)

-- A client can send its own X-Forwarded-For, so its first entry is forged
-- at will; Cloudflare's cf-connecting-ip is not. Two requests with
-- different forged first entries but one cf-connecting-ip are one client,
-- for orders_per_client and cards_per_client. Without cf-connecting-ip the
-- first x-forwarded-for entry is the client, as before. Rolled back.
begin;
update public.store_listings set status = 'available', order_id = null where kind = 'single' and status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(1, 40));
create function t.msg(stmt text) returns text language plpgsql as $$
begin
	execute stmt;
	return null;
exception when others then
	return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function t.msg(text) to anon;
set local role anon;
delete from t.v where k like 'cf%';

-- orders_per_client: two orders under one real address, the third refused
-- although each request forged a new first x-forwarded-for entry.
set local request.headers = '{"cf-connecting-ip": "192.0.2.50", "x-forwarded-for": "10.1.1.1, 192.0.2.50"}';
insert into t.v select 'cf1', public.place_order(t.cards(1, 1), 'Fabi', 'f1');
set local request.headers = '{"cf-connecting-ip": "192.0.2.50", "x-forwarded-for": "10.2.2.2, 192.0.2.50"}';
insert into t.v select 'cf2', public.place_order(t.cards(2, 2), 'Fabi', 'f2');
select t.ok((select count(*) = 2 from t.v where k in ('cf1', 'cf2') and j ? 'code'), 'CFIP: two orders under one cf-connecting-ip go through');
set local request.headers = '{"cf-connecting-ip": "192.0.2.50", "x-forwarded-for": "10.3.3.3, 192.0.2.50"}';
select t.ok(t.msg($$select public.place_order(t.cards(3, 3), 'Fabi', 'f3')$$) = '22023 This connection already has orders waiting for payment. Pay one of them first.', 'CFIP: a forged x-forwarded-for does not escape orders_per_client');
rollback;

begin;
update public.store_listings set status = 'available', order_id = null where kind = 'single' and status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(1, 40));
create function t.msg(stmt text) returns text language plpgsql as $$
begin
	execute stmt;
	return null;
exception when others then
	return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function t.msg(text) to anon;
set local role anon;
delete from t.v where k like 'cf%';

-- cards_per_client: 15 cards under one real address, then 6 more under a
-- new forged first entry are refused.
set local request.headers = '{"cf-connecting-ip": "192.0.2.51", "x-forwarded-for": "10.4.4.4"}';
insert into t.v select 'cf3', public.place_order(t.cards(1, 15), 'Gil', 'g1');
select t.ok((select j ? 'code' from t.v where k = 'cf3'), 'CFIP: 15 cards under one cf-connecting-ip go through');
set local request.headers = '{"cf-connecting-ip": "192.0.2.51", "x-forwarded-for": "10.5.5.5"}';
select t.ok(t.msg($$select public.place_order(t.cards(16, 21), 'Gil', 'g2')$$) = '22023 This connection is holding too many cards in unpaid orders. Pay one of them first.', 'CFIP: a forged x-forwarded-for does not escape cards_per_client');

-- No cf-connecting-ip (or an empty one): the first x-forwarded-for entry
-- is the client, as before, so a different entry is a different client
-- and the same entry is the same one.
set local request.headers = '{"x-forwarded-for": "198.51.100.30, 192.0.2.51"}';
insert into t.v select 'cf4', public.place_order(t.cards(22, 22), 'Hugo', 'h1');
set local request.headers = '{"cf-connecting-ip": "", "x-forwarded-for": "198.51.100.30"}';
insert into t.v select 'cf5', public.place_order(t.cards(23, 23), 'Hugo', 'h2');
select t.ok((select count(*) = 2 from t.v where k in ('cf4', 'cf5') and j ? 'code'), 'CFIP: without cf-connecting-ip, x-forwarded-for still names the client');
select t.ok(t.msg($$select public.place_order(t.cards(24, 24), 'Hugo', 'h3')$$) = '22023 This connection already has orders waiting for payment. Pay one of them first.', 'CFIP: without cf-connecting-ip, orders_per_client counts by x-forwarded-for as before');
rollback;

-- ======================================= PAID (a paid buyer keeps the cards)

-- v9: an order with a receipt never expires; it waits for Eric. One
-- without a receipt still expires. mark_paid revives an expired order whose
-- cards are all still available, and refuses one whose card was resold.
-- Rolled back, from a shop with no pending orders.
begin;
update public.store_listings set status = 'available', order_id = null where kind = 'single' and status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(50, 60));
create function t.msg(stmt text) returns text language plpgsql as $$
begin
	execute stmt;
	return null;
exception when others then
	return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function t.msg(text) to anon, authenticated;
create function t.st(c text) returns text language sql stable security definer as
	$$ select o.status from public.store_orders o where o.code = c $$;
grant execute on function t.st(text) to anon, authenticated;
create function t.lst(a int, b int) returns text[] language sql stable security definer as
	$$ select array_agg(distinct l.status) from public.store_listings l where l.id = any (t.cards(a, b)) $$;
grant execute on function t.lst(int, int) to anon, authenticated;
delete from t.v where k like 'pd%';

set local role anon;
insert into t.v select 'pd1', public.place_order(t.cards(50, 51), 'Ines', 'i1');
insert into t.v select 'pd2', public.place_order(t.cards(52, 52), 'Joao', 'j1');
reset role;
insert into storage.objects (bucket_id, name) select 'store-receipts', (j ->> 'receipt_token') || '/r1.jpg' from t.v where k = 'pd1';
set local role anon;
select public.attach_receipt((j ->> 'receipt_token')::uuid, (j ->> 'receipt_token') || '/r1.jpg') from t.v where k = 'pd1';
reset role;
-- Both holds run out; the receipt came three days ago.
update public.store_orders set reserved_until = now() - interval '1 day', receipt_at = now() - interval '3 days'
where code = (select j ->> 'code' from t.v where k = 'pd1');
update public.store_orders set reserved_until = now() - interval '1 minute'
where code = (select j ->> 'code' from t.v where k = 'pd2');

set local role anon;
insert into t.v select 'pd1s', public.order_status(array[(select (j ->> 'receipt_token')::uuid from t.v where k = 'pd1')]);
select t.ok((select j -> 0 ->> 'status' = 'pending' from t.v where k = 'pd1s'), 'PAID: order_status says pending for a receipted order past its deadline');
select t.ok(t.st((select j ->> 'code' from t.v where k = 'pd1')) = 'pending' and t.lst(50, 51) = '{reserved}', 'PAID: release_expired leaves a receipted order pending, its cards reserved');
select t.ok(public.receipt_upload_open((select j ->> 'receipt_token' from t.v where k = 'pd1') || '/r2.jpg'), 'PAID: a receipted order past its deadline still takes a receipt');
select t.ok(t.st((select j ->> 'code' from t.v where k = 'pd2')) = 'expired', 'PAID: an order without a receipt still expires');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(t.msg(format('select public.mark_paid(%L)', (select j ->> 'code' from t.v where k = 'pd1'))) is null, 'PAID: a receipted order past its deadline can be marked paid');
select t.ok(t.lst(50, 51) = '{sold}', 'PAID: its cards end sold');
reset role;

-- Revival: the expired order's card is still on sale (the listing
-- invariant may have withdrawn it with no document here, so put it back).
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(52, 52));
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(t.msg(format('select public.mark_paid(%L)', (select j ->> 'code' from t.v where k = 'pd2'))) is null, 'PAID: an expired order whose cards are still available can be marked paid');
select t.ok(t.st((select j ->> 'code' from t.v where k = 'pd2')) = 'paid' and t.lst(52, 52) = '{sold}', 'PAID: the revived order is paid and its cards end sold');
reset role;

-- An expired order whose card was resold is refused, and nothing changes.
set local role anon;
insert into t.v select 'pd3', public.place_order(t.cards(53, 54), 'Lia', 'l1');
reset role;
update public.store_orders set reserved_until = now() - interval '1 minute' where code = (select j ->> 'code' from t.v where k = 'pd3');
set local role anon;
select public.order_status(array[(select (j ->> 'receipt_token')::uuid from t.v where k = 'pd3')]);
reset role;
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(53, 54));
set local role anon;
insert into t.v select 'pd4', public.place_order(t.cards(54, 54), 'Mia', 'm1');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(t.msg(format('select public.mark_paid(%L)', (select j ->> 'code' from t.v where k = 'pd3'))) like '22023 Order % expired, and some of its cards were sold or withdrawn meanwhile, so it cannot be marked paid.', 'PAID: an expired order whose card was resold is refused, naming why');
select t.ok(t.st((select j ->> 'code' from t.v where k = 'pd3')) = 'expired' and t.lst(53, 53) = '{available}' and t.lst(54, 54) = '{reserved}', 'PAID: the refused revival changes nothing');
reset role;
rollback;

-- ================================== HOLD7 (v10: a receipt holds 7 days)

-- Eric, 2026-12-10: a pending order with a receipt waits at most
-- receipt_hold_days (7) from its first receipt, then expires; past that it
-- takes no more files; a second file does not restart the clock; and
-- mark_paid's revival still takes a real payment. Rolled back.
begin;
update public.store_listings set status = 'available', order_id = null where kind = 'single' and status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(50, 60));
create function t.msg(stmt text) returns text language plpgsql as $$
begin
	execute stmt;
	return null;
exception when others then
	return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function t.msg(text) to anon, authenticated;
create function t.st(c text) returns text language sql stable security definer as
	$$ select o.status from public.store_orders o where o.code = c $$;
grant execute on function t.st(text) to anon, authenticated;
create function t.lst(a int, b int) returns text[] language sql stable security definer as
	$$ select array_agg(distinct l.status) from public.store_listings l where l.id = any (t.cards(a, b)) $$;
grant execute on function t.lst(int, int) to anon, authenticated;
delete from t.v where k like 'h7%';

set local role anon;
insert into t.v select 'h7a', public.place_order(t.cards(50, 50), 'Ana', 'a7');
insert into t.v select 'h7b', public.place_order(t.cards(51, 51), 'Bia', 'b7');
reset role;
insert into storage.objects (bucket_id, name) select 'store-receipts', (j ->> 'receipt_token') || '/r1.jpg' from t.v where k in ('h7a', 'h7b');
insert into storage.objects (bucket_id, name) select 'store-receipts', (j ->> 'receipt_token') || '/r2.jpg' from t.v where k = 'h7b';
set local role anon;
select public.attach_receipt((j ->> 'receipt_token')::uuid, (j ->> 'receipt_token') || '/r1.jpg') from t.v where k in ('h7a', 'h7b');
reset role;
-- h7b's first receipt came six days ago; a second file now keeps that time.
update public.store_orders set receipt_at = now() - interval '6 days' where code = (select j ->> 'code' from t.v where k = 'h7b');
set local role anon;
select public.attach_receipt((j ->> 'receipt_token')::uuid, (j ->> 'receipt_token') || '/r2.jpg') from t.v where k = 'h7b';
reset role;
select t.ok((select receipt_at < now() - interval '5 days' from public.store_orders where code = (select j ->> 'code' from t.v where k = 'h7b')), 'HOLD7: a second receipt keeps the first receipt''s time');

-- h7a's receipt waited eight days: no more files, and it expires.
update public.store_orders set reserved_until = now() - interval '6 days', receipt_at = now() - interval '8 days'
where code = (select j ->> 'code' from t.v where k = 'h7a');
set local role anon;
select t.ok(not public.receipt_upload_open((select j ->> 'receipt_token' from t.v where k = 'h7a') || '/r2.jpg'), 'HOLD7: a receipt order past 7 days takes no more files');
select public.order_status(array[(select (j ->> 'receipt_token')::uuid from t.v where k = 'h7a')]);
select t.ok(t.st((select j ->> 'code' from t.v where k = 'h7a')) = 'expired', 'HOLD7: a receipt order past 7 days expires');
select t.ok(t.st((select j ->> 'code' from t.v where k = 'h7b')) = 'pending', 'HOLD7: a receipt order under 7 days stays pending');
reset role;

-- The Pix did arrive: Eric can still mark it paid while the card is on sale.
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(50, 50));
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(t.msg(format('select public.mark_paid(%L)', (select j ->> 'code' from t.v where k = 'h7a'))) is null, 'HOLD7: mark_paid still revives the expired receipt order');
reset role;
rollback;

-- ======================================== UNDO (v10: undo_payment)

-- A paid order not delivered goes back: cancelled with paid_at kept, its
-- unpaid payout deleted, its single withdrawn, its consigned card and
-- sealed unit available. Refused for anon, a delivered order, a pending
-- one, and one whose consignor was paid. Rolled back.
begin;
update public.store_listings set status = 'available', order_id = null where kind = 'single' and status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(56, 60));
create function t.msg(stmt text) returns text language plpgsql as $$
begin
	execute stmt;
	return null;
exception when others then
	return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function t.msg(text) to anon, authenticated;
create function t.ls(id text) returns text language sql stable security definer as
	$$ select l.status || coalesce(':' || l.order_id::text, '') from public.store_listings l where l.id = ls.id $$;
grant execute on function t.ls(text) to anon, authenticated;
delete from t.v where k like 'u%';
insert into public.store_listings (id, kind, card_id, language, name, price_brl, status) values ('k001', 'consigned', 'kx', 'en', 'Consigned', 40, 'available'), ('k002', 'consigned', 'ky', 'en', 'Consigned 2', 40, 'available');
insert into public.store_consignors (id, name) values ('20000000-0000-0000-0000-000000000000', 'Caio');
insert into public.store_consignments (listing_id, consignor_id, commission_pct, min_commission_brl) values ('k001', '20000000-0000-0000-0000-000000000000', 20, 5), ('k002', '20000000-0000-0000-0000-000000000000', 20, 5);
insert into public.store_listings (id, kind, card_id, language, name, price_brl, status) values ('s001', 'sealed', 'sx', 'pt', 'Booster', 30, 'available');

set local role anon;
insert into t.v select 'u1', public.place_order(array['c056', 'k001', 's001'], 'Rui', 'r1');
insert into t.v select 'u2', public.place_order(array['c057', 'k002'], 'Sol', 's1');
select t.ok(t.msg(format('select public.undo_payment(%L)', (select j ->> 'code' from t.v where k = 'u1'))) like '42501 %', 'UNDO: anon is refused');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(t.msg(format('select public.undo_payment(%L)', (select j ->> 'code' from t.v where k = 'u1'))) like '22023 Order % is not paid.', 'UNDO: a pending order is refused');
select public.mark_paid(j ->> 'code') from t.v where k in ('u1', 'u2');
reset role;
select t.ok((select count(*) from public.store_payouts where order_id = (select id from public.store_orders where code = (select j ->> 'code' from t.v where k = 'u1'))) = 1, 'UNDO: the paid order has its payout');
-- u2's consignor was paid already.
update public.store_payouts set paid_at = now() where listing_id = 'k002';

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into t.v select 'u1r', public.undo_payment((select j ->> 'code' from t.v where k = 'u1'));
select t.ok(t.msg(format('select public.undo_payment(%L)', (select j ->> 'code' from t.v where k = 'u2'))) like '22023 Order % has a consignor already paid%', 'UNDO: an order whose consignor was paid is refused');
reset role;
select t.ok((select j ->> 'status' = 'cancelled' and (j ->> 'withdrawn')::int = 1 from t.v where k = 'u1r'), 'UNDO: it returns cancelled and one single withdrawn');
select t.ok((select status = 'cancelled' and paid_at is not null and ended_at is not null from public.store_orders where code = (select j ->> 'code' from t.v where k = 'u1')), 'UNDO: the order is cancelled and keeps paid_at');
select t.ok(not exists (select 1 from public.store_payouts where listing_id = 'k001'), 'UNDO: its unpaid payout is deleted');
select t.ok(t.ls('c056') = 'withdrawn' and t.ls('k001') = 'available' and t.ls('s001') = 'available', 'UNDO: single withdrawn, consigned and sealed available, no order ');
select t.ok(t.ls('c057') like 'sold:%' and exists (select 1 from public.store_payouts where listing_id = 'k002'), 'UNDO: the refused order is unchanged');

-- A delivered order cannot be undone.
update public.store_orders set delivered_at = now() where code = (select j ->> 'code' from t.v where k = 'u2');
update public.store_payouts set paid_at = null where listing_id = 'k002';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(t.msg(format('select public.undo_payment(%L)', (select j ->> 'code' from t.v where k = 'u2'))) like '22023 Order % is delivered; it cannot be undone.', 'UNDO: a delivered order is refused');
-- The consigned card sells again, and its payout is created (no leftover row).
reset role;
set local role anon;
insert into t.v select 'u3', public.place_order(array['k001'], 'Teo', 't1');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select public.mark_paid(j ->> 'code') from t.v where k = 'u3';
reset role;
select t.ok((select order_id = (select id from public.store_orders where code = (select j ->> 'code' from t.v where k = 'u3')) from public.store_payouts where listing_id = 'k001'), 'UNDO: the resale gets its own payout');
rollback;

-- ===================================== BUYERS (v10: old buyer data goes)

-- Orders over for more than 180 days lose the buyer's name, phone, note,
-- keys, and receipt link; an order with a receipt file still in Storage
-- waits. A recent or open order keeps everything. Rolled back.
begin;
update public.store_listings set status = 'available', order_id = null where kind = 'single' and status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(56, 60));
delete from t.v where k like 'b%';
create function t.msg(stmt text) returns text language plpgsql as $$
begin
	execute stmt;
	return null;
exception when others then
	return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function t.msg(text) to anon, authenticated;
set local role anon;
insert into t.v select 'b1', public.place_order(t.cards(56, 56), 'Old Paid', 'o1', 'a note');
insert into t.v select 'b2', public.place_order(t.cards(57, 57), 'Old Expired', 'o2');
reset role;
set local role anon;
insert into t.v select 'b3', public.place_order(t.cards(58, 58), 'Old Receipt', 'o3');
insert into t.v select 'b4', public.place_order(t.cards(59, 59), 'Recent', 'o4');
reset role;
insert into storage.objects (bucket_id, name) select 'store-receipts', (j ->> 'receipt_token') || '/r1.jpg' from t.v where k in ('b1', 'b3');
update public.store_orders set receipt_path = (select (j ->> 'receipt_token') || '/r1.jpg' from t.v where k = 'b1') where code = (select j ->> 'code' from t.v where k = 'b1');
update public.store_orders set status = 'paid', paid_at = now() - interval '200 days', delivered_at = now() - interval '190 days', ended_at = now() - interval '200 days'
where code = (select j ->> 'code' from t.v where k = 'b1');
update public.store_orders set status = 'expired', ended_at = now() - interval '181 days' where code in (select j ->> 'code' from t.v where k in ('b2', 'b3'));
update public.store_orders set status = 'cancelled', ended_at = now() - interval '10 days' where code = (select j ->> 'code' from t.v where k = 'b4');

set local role anon;
select t.ok(t.msg('select public.store_old_receipts()') like '42501 %' and t.msg('select public.forget_old_buyers()') like '42501 %', 'BUYERS: anon is refused');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into t.v select 'brec', to_jsonb(public.store_old_receipts());
select t.ok((select jsonb_array_length(j) = 2 from t.v where k = 'brec'), 'BUYERS: store_old_receipts names both old receipt files');
-- The Shop removed only b1's file (b3's removal failed).
reset role;
delete from storage.objects where name = (select (j ->> 'receipt_token') || '/r1.jpg' from t.v where k = 'b1');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(public.forget_old_buyers() = 2, 'BUYERS: forget_old_buyers blanks the two orders whose files are gone');
select t.ok(public.forget_old_buyers() = 0, 'BUYERS: a second run changes nothing');
reset role;
select t.ok((select name = 'Removed' and phone = 'Removed' and note is null and phone_key is null and client_key is null and receipt_path is null and buyer_data_deleted_at is not null and total > 0
	from public.store_orders where code = (select j ->> 'code' from t.v where k = 'b1')), 'BUYERS: the old paid order keeps its total, not its buyer');
select t.ok((select count(*) = 1 from public.store_order_items where order_id = (select id from public.store_orders where code = (select j ->> 'code' from t.v where k = 'b1'))), 'BUYERS: its items stay');
select t.ok((select name = 'Old Receipt' and buyer_data_deleted_at is null from public.store_orders where code = (select j ->> 'code' from t.v where k = 'b3')), 'BUYERS: an order whose file is still there waits');
select t.ok((select name = 'Recent' from public.store_orders where code = (select j ->> 'code' from t.v where k = 'b4')), 'BUYERS: a recent order keeps its buyer');
rollback;

-- ================================================ kits with sealed units

-- Eric, 2026-11-30: a kit mixes cards and sealed units in any proportion,
-- or holds sealed units alone. Rolled back, from a shop with no pending
-- orders.
begin;
update public.store_listings set status = 'available', order_id = null where kind = 'single' and status = 'reserved';
update public.store_orders set status = 'cancelled' where status = 'pending';
update public.store_listings set status = 'available', order_id = null where id = any (t.cards(75, 76));
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
delete from t.v where k like 'kit%';
insert into t.v select 'kitbox', public.save_product('{"name": "Booster Box", "price_brl": 100, "quantity": 4}');
reset role;
create function t.box(n int) returns text language sql stable security definer as
	$$ select l.id from public.store_listings l where l.card_id = (select j ->> 'id' from t.v where k = 'kitbox') order by l.id offset n - 1 limit 1 $$;
grant execute on function t.box(int) to anon, authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

do $$
begin
	insert into t.v select 'kitmix', public.save_bundle(jsonb_build_object('name', 'Mix', 'price_mode', 'percent', 'discount_pct', 10, 'items', jsonb_build_array('c075', 'c076', t.box(1))));
exception when sqlstate '22023' then
	raise exception 'FAIL: SEALED: a mixed kit saves (%)', sqlerrm;
end $$;
select t.ok((select jsonb_array_length(j -> 'items') = 3 and (j ->> 'available')::boolean and (j ->> 'sum')::numeric = 110 from t.v where k = 'kitmix'), 'SEALED: a mixed kit saves');
select t.ok((select j -> 'items' -> 2 ->> 'kind' = 'sealed' and j -> 'items' -> 0 ->> 'kind' = 'single' from t.v where k = 'kitmix'), 'SEALED: a kit''s items say their kind');

insert into t.v select 'kitonly', public.save_bundle(jsonb_build_object('name', 'Boxes', 'price_mode', 'fixed', 'price_brl', 180, 'items', jsonb_build_array(t.box(2), t.box(3))));
select t.ok((select jsonb_array_length(j -> 'items') = 2 and (j ->> 'price')::numeric = 180 from t.v where k = 'kitonly'), 'SEALED: a sealed-only kit saves');

-- Eric, 2026-11-30: a kit description holds 2000 characters, as HOTARU's
-- admin does, so a pasted sealed product description is not cut.
do $$
begin
	insert into t.v select 'kitlong', public.save_bundle(jsonb_build_object('name', 'Long', 'description', repeat('Booster', 214) || 'xx', 'price_mode', 'percent', 'discount_pct', 5, 'items', jsonb_build_array('c077', 'c078')));
exception when others then
	raise exception 'FAIL: DESC: a 1500-character description saves (%)', sqlerrm;
end $$;
select t.ok((select char_length(j ->> 'description') = 1500 from t.v where k = 'kitlong'), 'DESC: a 1500-character description saves');
select t.err($$select public.save_bundle(jsonb_build_object('name', 'Too long', 'description', repeat('x', 2001), 'price_mode', 'percent', 'discount_pct', 5, 'items', jsonb_build_array('c077', 'c078')))$$, '22023', 'DESC: a 2001-character description is refused');

reset role;
update public.store_listings set status = 'withdrawn' where id = t.box(4);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.err($$select public.save_bundle(jsonb_build_object('name', 'Gone', 'price_mode', 'percent', 'discount_pct', 5, 'items', jsonb_build_array('c075', t.box(4))))$$, '22023', 'SEALED: a kit with a withdrawn sealed unit is refused');
select t.err($$select public.save_bundle(jsonb_build_object('name', 'Nope', 'price_mode', 'percent', 'discount_pct', 5, 'items', jsonb_build_array('c075', 'sealed-nope')))$$, '22023', 'SEALED: a unit that does not exist is refused');

-- An order on the mixed kit reserves every unit, and its prices add up.
set local role anon;
insert into t.v select 'kitorder', public.place_order('{}', 'Lia', 'kit1', null, array[(select (j ->> 'id')::uuid from t.v where k = 'kitmix')]);
reset role;
select t.ok((select j ? 'code' and (j ->> 'total')::numeric = 99 from t.v where k = 'kitorder'), 'SEALED: place_order on a mixed kit makes the order at the kit''s price');
select t.ok((select count(*) = 3 from public.store_listings where id = any (array['c075', 'c076', t.box(1)]) and status = 'reserved' and order_id = (select o.id from public.store_orders o where o.code = (select j ->> 'code' from t.v where k = 'kitorder'))), 'SEALED: place_order on a mixed kit reserves every unit');

-- Its unit now reserved, the kit still saves as it is (turned off), and
-- the Shop's refill can swap in another available unit.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(not (public.save_bundle((select jsonb_build_object('id', j ->> 'id', 'name', 'Mix', 'price_mode', 'percent', 'discount_pct', 10, 'active', false, 'items', jsonb_build_array('c075', 'c076', t.box(1))) from t.v where k = 'kitmix')) ->> 'available')::boolean, 'SEALED: a kit keeps its own reserved unit when saved');
reset role;
update public.store_listings set status = 'available' where id = t.box(4);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t.ok(public.save_bundle((select jsonb_build_object('id', j ->> 'id', 'name', 'Boxes', 'price_mode', 'fixed', 'price_brl', 180, 'items', jsonb_build_array(t.box(4), t.box(3))) from t.v where k = 'kitonly')) -> 'items' -> 0 ->> 'listing_id' = t.box(4), 'SEALED: a refill swaps in another available unit');
reset role;
rollback;

-- =================================================================== M6

-- An older script refuses to run over the hardening, and nothing changes.
\set ON_ERROR_STOP off
\o /tmp/hardening-refused.txt
begin;
\ir ../supabase/store-orders.sql
rollback;
\o /dev/null
\set ON_ERROR_STOP on
select t.ok(to_regprocedure('public.place_order(text[],text,text,text,uuid[],uuid,jsonb)') is not null and private.store_verify() = 'store ok', 'M6: store-orders.sql refused, the hardening stands');

-- So does store-consignment.sql, whose is_store_path lacks the small copies.
\set ON_ERROR_STOP off
\o /tmp/hardening-refused.txt
begin;
\ir ../supabase/store-consignment.sql
commit;
\o /dev/null
\set ON_ERROR_STOP on
select t.ok(private.store_verify() = 'store ok', 'M6: store-consignment.sql refused, the small copies stand');

-- On purpose, it runs, and store_verify says loudly what it undid.
set store.allow_rerun = on;
\ir ../supabase/store-orders.sql
\ir ../supabase/store-sealed.sql
reset store.allow_rerun;
select t.err($$select private.store_verify()$$, 'P0001', 'M6: store_verify fails after an older script ran');

-- The documented recovery: the later scripts, then the hardening.
set store.allow_rerun = on;
\ir ../supabase/store-bundles.sql
\ir ../supabase/store-consignment.sql
reset store.allow_rerun;
\ir ../supabase/store-hardening.sql
select t.ok(private.store_verify() = 'store ok', 'M6: the recovery brings everything back');

-- store.sql run again puts back the store_sync that skips nothing.
set store.allow_rerun = on;
\ir ../supabase/store.sql
reset store.allow_rerun;
select t.ok(position('store_sync' in t.verify_error()) > 0, 'M6: store_verify names store_sync after store.sql ran');
set store.allow_rerun = on;
\ir ../supabase/store-bundles.sql
\ir ../supabase/store-consignment.sql
reset store.allow_rerun;
\ir ../supabase/store-hardening.sql
select t.ok(private.store_verify() = 'store ok', 'M6: the hardening brings store_sync back');

\o
select 'store-hardening: all checks passed';
