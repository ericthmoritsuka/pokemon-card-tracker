-- Card Tracker: hardening for the HOTARU shop (principal engineer review of
-- HOTARU at 042d50f, findings H1, H2, H3, M4, M5, and M6; and the HOTARU
-- developer review's M3, an idempotent checkout).
--
-- What it does: bounds what an anonymous visitor can reserve (H1), makes
-- order codes that never truncate or collide and stops failed orders from
-- using up numbers (H2), lets the sealed admin form send the quantity it
-- loaded so a stale save cannot bring back sold or reserved units (H3), keeps
-- an order with a receipt from expiring under the buyer (M4), caps receipt
-- uploads per order (M5), lets a checkout retried after a lost response get
-- its own order back instead of a second one or "taken" (M3), adds local
-- delivery by bairro with the fee worked out here (version 7), refuses to let an older store script run over
-- these fixes without saying so (M6), and makes store_sync skip a copy that
-- breaks the listing invariant (missing, in a binder, or the last of its
-- finish) instead of publishing it.
--
-- Run it LAST, after every other store script (store.sql, store-orders.sql,
-- store-sealed.sql, store-withdraw.sql, store-own-pictures.sql,
-- store-featured.sql, store-blog.sql, store-bundles.sql,
-- store-consignment.sql, store-order-stages.sql, and
-- store-consignment-delete.sql). Where: Supabase dashboard, SQL Editor, New
-- query. Paste this whole file and click Run. Running it again is safe.
--
-- To check it worked: the run ends with one row, "store ok". Later, at any
-- time, `select private.store_verify();` gives the same row, or an error
-- naming what an older script undid.
--
-- Each function below starts from its live definition (the file named in
-- its comment) and keeps everything that one does: kits (with sealed
-- products since version 5), consigned cards,
-- image paths, and the 48-hour hold HOTARU's pages promise.

-- ----------------------------------------------------------- prerequisite

do $$
begin
	if (to_regprocedure('public.place_order(text[],text,text,text,uuid[])') is null
			and to_regprocedure('public.place_order(text[],text,text,text,uuid[],uuid)') is null
			and to_regprocedure('public.place_order(text[],text,text,text,uuid[],uuid,jsonb)') is null)
		or to_regclass('public.store_payouts') is null
		or not exists (select 1 from pg_proc where proname = 'store_order_checks')
	then
		raise exception 'Run every other store script first (store-bundles.sql, store-consignment.sql, and store-order-stages.sql at least): this script replaces their functions.';
	end if;
end;
$$;

-- ------------------------------------------------------------------- M6

-- M6: "whichever script ran last wins". This marker tells every older
-- store script that redefines a function this file replaces (store.sql,
-- store-orders.sql, store-sealed.sql, store-own-pictures.sql, and
-- store-bundles.sql) to refuse to run, unless Eric types
-- `set store.allow_rerun = on;` above it on purpose. Bump the number when
-- this file changes what it replaces. Version 2 adds store_sync (store.sql),
-- which now checks the listing invariant. Version 3 (v128 review H1, H2)
-- counts copies in open orders as leaving and replaces store_sync(jsonb)
-- with store_sync(jsonb, boolean), which revives a withdrawn listing only
-- when asked; release_expired and cancel_order (store-orders.sql) check a
-- released card against the invariant before it goes back on sale.
-- Version 4 (HOTARU developer review M3) replaces place_order(text[], text,
-- text, text, uuid[]) with place_order(..., request_id uuid default null).
-- Version 5 (Eric, 2026-11-30: kits may hold sealed products) replaces
-- save_bundle and private.bundle_row (store-bundles.sql).
-- Version 6 (Eric, 2026-11-30: a pasted sealed product description was cut)
-- lets a kit description hold 2000 characters, as HOTARU's admin does: the
-- store_bundles check and save_bundle (store-bundles.sql).
-- Version 7 (Eric, 2026-12-03: local delivery by bairro) adds the delivery
-- zones, replaces place_order(..., request_id uuid) with place_order(...,
-- request_id uuid, delivery jsonb default null), and replaces order_status
-- (store-bundles.sql) to say each order's delivery fee.
-- Version 8 (Eric, 2026-12-04: LGPD) deletes a delivered order's address
-- by itself 30 days after delivery, and an expired or cancelled order's
-- right away (private.forget_delivered_addresses), called from
-- release_expired, cancel_order, and store_order_deliveries; makes
-- place_order look up a retried request_id before the delivery checks; and
-- replaces store_orders_open (store-bundles.sql) and store_orders_delivered
-- (store-order-stages.sql) to say each order's delivery_fee_cents. It also
-- lets a retried request_id whose order expired or was cancelled place a new
-- order (the old one gives up the id) instead of returning the dead order,
-- and order_status names each item's listing_id, so the shop page can take
-- exactly a recovered order's cards out of the cart. It also
-- replaces private.is_store_path (store-consignment.sql) to allow the small
-- copies of own and sealed photos, <name>.low.webp (js/shop.js
-- lowPicturePath), which HOTARU's grids show.
-- Version 9 (Eric, 2026-12-04) adds the cards_per_client limit: one
-- client's pending orders hold at most 20 cards together (place_order), so
-- fake unpaid orders from a few connections cannot fill reserved_cards.
-- It also keys a client by cf-connecting-ip, which Cloudflare sets and a
-- client cannot forge, before the first x-forwarded-for entry (client_key).
-- And a paid buyer never loses the cards: release_expired no longer expires
-- a pending order that has a receipt (it waits for Eric to mark it paid or
-- cancel it), receipt_order_open keeps such an order's receipt link open,
-- and mark_paid (redefined here from store-consignment.sql) revives an
-- expired order whose cards are all still available, refusing one whose
-- cards were sold or withdrawn meanwhile.
-- Version 10 (Eric, 2026-12-10: sales-flow audit) caps the receipt hold:
-- release_expired expires a pending order whose first receipt waited more
-- than receipt_hold_days (7) without Eric marking it paid, receipt_order_open
-- and attach_receipt stop taking files for it, and attach_receipt keeps the
-- first receipt's time, so a second file does not restart the 7 days.
-- mark_paid's v9 revival still lets Eric accept a real payment later if the
-- cards are still available. It adds undo_payment (a paid order not yet
-- delivered goes back: cancelled, its payouts deleted, its cards back), and
-- deletes old buyer data after buyer_data_days (180): store_old_receipts
-- names the receipt files the Shop removes from Storage, and
-- forget_old_buyers then blanks the name, phone, note, and receipt link of
-- each order over that long (buyer_data_deleted_at).
create or replace function private.store_hardening_version()
returns int
language sql
immutable
set search_path = ''
as $$
	select 10;
$$;

revoke all on function private.store_hardening_version() from public, anon, authenticated;

-- ---------------------------------------------------------------- limits

-- H1, M5: every limit in one place, so Eric can change a number by editing
-- this function and running the file again.
--   orders_per_phone    pending orders one phone (digits and letters only,
--                       lowercased) may hold
--   orders_per_client   pending orders one client (a salted hash of the
--                       cf-connecting-ip address, else the first
--                       x-forwarded-for address) may hold
--   cards_per_client    cards one client's pending orders together may
--                       hold (v9), so a few connections cannot fill
--                       reserved_cards with unpaid orders
--   reserved_cards      cards all pending orders together may hold
--   receipts_per_order  files the receipts bucket takes under one order
--   receipt_hold_days   days a receipt holds a pending order (v10), counted
--                       from the first receipt; then release_expired
--                       expires it
--   buyer_data_days     days after an order is over (delivered, expired, or
--                       cancelled) that its buyer's name, phone, note, and
--                       receipt are deleted (v10, forget_old_buyers)
create or replace function private.store_limit(name text)
returns int
language sql
immutable
set search_path = ''
as $$
	select case name
		when 'orders_per_phone' then 2
		when 'orders_per_client' then 2
		when 'cards_per_client' then 20
		when 'reserved_cards' then 100
		when 'receipts_per_order' then 3
		when 'receipt_hold_days' then 7
		when 'buyer_data_days' then 180
	end;
$$;

revoke all on function private.store_limit(text) from public, anon, authenticated;

-- H1: a random salt made once, so a client key cannot be turned back into
-- an IP address by hashing every address.
create table if not exists private.store_secret (
	one boolean primary key default true check (one),
	salt text not null default gen_random_uuid()::text
);

insert into private.store_secret (one) values (true) on conflict (one) do nothing;

revoke all on private.store_secret from public, anon, authenticated;

-- H1: who is ordering, without storing who it is. The phone key strips
-- everything but letters and digits ("(81) 9 9999-0000" and "81999990000"
-- are one buyer; HOTARU also takes a ramal, so letters stay). The client
-- key hashes cf-connecting-ip, which Cloudflare sets to the real address
-- and a client cannot forge, and falls back to the first x-forwarded-for
-- entry (which a client can forge) only when that header is absent. It is
-- null when PostgREST passes no address, as in the SQL Editor.
alter table public.store_orders add column if not exists phone_key text;
alter table public.store_orders add column if not exists client_key text;

update public.store_orders
set phone_key = lower(regexp_replace(phone, '[^0-9A-Za-z]', '', 'g'))
where phone_key is null;

create index if not exists store_orders_pending_phone on public.store_orders (phone_key) where status = 'pending';
create index if not exists store_orders_pending_client on public.store_orders (client_key) where status = 'pending';

-- M3 (developer review): the checkout attempt that made the order. HOTARU
-- makes one per attempt and sends it again on a retry, so a retry after a
-- lost response finds this order. Null for orders from before, from the old
-- page, and from the SQL Editor; unique otherwise.
alter table public.store_orders add column if not exists request_id uuid;

create unique index if not exists store_orders_request_id on public.store_orders (request_id) where request_id is not null;

create or replace function private.client_key()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
	headers jsonb;
	address text;
begin
	begin
		headers := nullif(current_setting('request.headers', true), '')::jsonb;
	exception
		when others then
			headers := null;
	end;

	-- Cloudflare sets cf-connecting-ip to the real address and overwrites any
	-- value the client sends; the first x-forwarded-for entry is the
	-- client's to forge (supabase discussion 34647), so it is used only when
	-- cf-connecting-ip is absent or empty.
	address := coalesce(
		nullif(btrim(coalesce(headers->>'cf-connecting-ip', '')), ''),
		nullif(btrim(split_part(coalesce(headers->>'x-forwarded-for', ''), ',', 1)), ''));

	if address is null then
		return null;
	end if;

	return encode(sha256(convert_to((select s.salt from private.store_secret s) || '/' || address, 'UTF8')), 'hex');
end;
$$;

revoke all on function private.client_key() from public, anon, authenticated;

-- H2: HTR-0001 to HTR-9999 as before, then HTR-10000 and up. lpad cut a
-- longer number down to four digits, so 10000 to 10009 all became HTR-1000.
-- Existing codes keep their numbers; the loop skips any code already taken
-- (a sequence moved by hand), so a code never collides.
create or replace function private.next_order_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
	n bigint;
	new_code text;
begin
	loop
		n := nextval('public.store_order_number');
		new_code := 'HTR-' || lpad(n::text, greatest(4, char_length(n::text)), '0');
		exit when not exists (select 1 from public.store_orders o where o.code = new_code);
	end loop;

	return new_code;
end;
$$;

revoke all on function private.next_order_code() from public, anon, authenticated;

-- ---------------------------------------------- delivery by bairro (v7)

-- Version 7 (Eric, 2026-12-03: local delivery by bairro;
-- plans/hotaru-delivery-plan.md). The zones Eric delivers to, each bairro
-- with its zone and fee; the delivery note and the free-delivery amount on
-- store_settings; the delivery a buyer chose, and the address, on the
-- order. Only the owner reads an address. No delivery origin is stored:
-- the Shop's route link lets Maps start from the phone's own location.

-- A bairro as the unique key compares it: trimmed, inner spaces folded,
-- lowercased, accents dropped ("Boa  Vista" and "boa vista" are one,
-- "São José" and "Sao Jose" too). translate rather than unaccent, which
-- Supabase keeps in another schema and plain Postgres may not have.
create or replace function private.bairro_key(name text)
returns text
language sql
immutable
set search_path = ''
as $$
	select lower(translate(btrim(regexp_replace(coalesce(name, ''), '\s+', ' ', 'g')),
		'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
		'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'));
$$;

revoke all on function private.bairro_key(text) from public, anon, authenticated;

create table if not exists public.store_delivery_zones (
	id uuid primary key default gen_random_uuid(),
	bairro text not null check (char_length(btrim(bairro)) between 1 and 60),
	zone text not null check (char_length(btrim(zone)) between 1 and 30),
	fee_cents integer not null check (fee_cents between 0 and 100000),
	active boolean not null default true,
	sort_order integer not null default 0,
	updated_at timestamptz not null default now()
);

create unique index if not exists store_delivery_zones_bairro on public.store_delivery_zones (private.bairro_key(bairro));

alter table public.store_delivery_zones enable row level security;

revoke all on public.store_delivery_zones from anon;
revoke insert, update, delete on public.store_delivery_zones from authenticated;

drop policy if exists "store_delivery_zones: owner reads" on public.store_delivery_zones;

create policy "store_delivery_zones: owner reads" on public.store_delivery_zones
	for select to authenticated
	using (private.is_store_owner());

-- The days and times HOTARU shows under the delivery choice, and the items
-- subtotal from which delivery is free (null: never free).
alter table public.store_settings add column if not exists delivery_note text check (delivery_note is null or char_length(delivery_note) <= 300);
alter table public.store_settings add column if not exists delivery_free_above_cents integer check (delivery_free_above_cents is null or delivery_free_above_cents between 1 and 10000000);

-- What the buyer chose. handoff (in person at work, free) is what every
-- order before this was, and what an old page still sends by saying
-- nothing. The bairro, zone, and fee are copied from the zone at checkout,
-- so a later edit of the zone does not change the order. The address
-- lines are nulled by forget_order_address once the order is over.
alter table public.store_orders add column if not exists delivery_method text not null default 'handoff' check (delivery_method in ('handoff', 'address'));
alter table public.store_orders add column if not exists delivery_bairro text;
alter table public.store_orders add column if not exists delivery_zone text;
alter table public.store_orders add column if not exists delivery_fee_cents integer not null default 0 check (delivery_fee_cents >= 0);
alter table public.store_orders add column if not exists delivery_street text;
alter table public.store_orders add column if not exists delivery_number text;
alter table public.store_orders add column if not exists delivery_complement text;
alter table public.store_orders add column if not exists delivery_reference text;
alter table public.store_orders add column if not exists delivery_address_deleted_at timestamptz;
-- v8: true when forget_delivered_addresses deleted it (30 days after
-- delivery, or as soon as the order expired or was cancelled), false or
-- null when the owner clicked Delete address.
alter table public.store_orders add column if not exists delivery_address_deleted_auto boolean;
-- v10: when forget_old_buyers blanked the buyer's name, phone, note, and
-- receipt link, buyer_data_days after the order was over.
alter table public.store_orders add column if not exists buyer_data_deleted_at timestamptz;

-- v8: the orders whose address can still be deleted, so the lazy check on
-- every call reads only those.
create index if not exists store_orders_address_kept on public.store_orders (delivered_at)
	where delivery_method = 'address' and delivery_address_deleted_at is null;

-- v8 (LGPD): nulls the address lines of every order delivered more than 30
-- days ago, and of every order that expired or was cancelled (it will
-- never be delivered, so the address has no use left), exactly what
-- forget_order_address nulls, and marks it automatic. The bairro, zone, and fee stay. delivered_at is set once, by
-- mark_delivered (store-orders.sql), and never cleared, so it is the day
-- of delivery. No cron on this project: release_expired (every public
-- call) and store_order_deliveries (the Shop's Orders tab) run it, and
-- cancel_order runs it for the order it cancels.
create or replace function private.forget_delivered_addresses()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
	n integer;
begin
	update public.store_orders o
	set delivery_street = null, delivery_number = null, delivery_complement = null, delivery_reference = null,
		delivery_address_deleted_at = now(), delivery_address_deleted_auto = true
	where o.delivery_method = 'address' and o.delivery_address_deleted_at is null
		and ((o.status = 'paid' and o.delivered_at < now() - interval '30 days')
			or o.status in ('expired', 'cancelled'));

	get diagnostics n = row_count;
	return n;
end;
$$;

revoke all on function private.forget_delivered_addresses() from public, anon, authenticated;

-- Public: the active zones (bairro, zone, fee only), the note, and the
-- free-delivery amount. HOTARU offers delivery only when a zone is listed.
create or replace function public.store_delivery()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
	select jsonb_build_object(
		'zones', coalesce((
			select jsonb_agg(jsonb_build_object('bairro', z.bairro, 'zone', z.zone, 'fee_cents', z.fee_cents) order by z.sort_order, z.bairro)
			from public.store_delivery_zones z
			where z.active
		), '[]'),
		'note', (select s.delivery_note from public.store_settings s where s.id),
		'free_above_cents', (select s.delivery_free_above_cents from public.store_settings s where s.id)
	);
$$;

-- The owner's view: every zone, on or off, and the settings.
create or replace function public.store_delivery_admin()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	return jsonb_build_object(
		'zones', coalesce((
			select jsonb_agg(jsonb_build_object('id', z.id, 'bairro', z.bairro, 'zone', z.zone, 'fee_cents', z.fee_cents, 'active', z.active, 'sort_order', z.sort_order) order by z.sort_order, z.bairro)
			from public.store_delivery_zones z
		), '[]'),
		'note', (select s.delivery_note from public.store_settings s where s.id),
		'free_above_cents', (select s.delivery_free_above_cents from public.store_settings s where s.id)
	);
end;
$$;

-- Adds a zone (no id) or changes one (its id). A new zone goes last.
create or replace function public.save_delivery_zone(zone jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	clean_bairro text := btrim(regexp_replace(coalesce(zone ->> 'bairro', ''), '\s+', ' ', 'g'));
	clean_zone text := btrim(coalesce(zone ->> 'zone', ''));
	fee integer;
	row_id uuid := nullif(zone ->> 'id', '')::uuid;
	saved public.store_delivery_zones%rowtype;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	if char_length(clean_bairro) not between 1 and 60 then
		raise exception 'Type a bairro of up to 60 characters.' using errcode = '22023';
	end if;

	if char_length(clean_zone) not between 1 and 30 then
		raise exception 'Type a zone of up to 30 characters.' using errcode = '22023';
	end if;

	begin
		fee := (zone ->> 'fee_cents')::integer;
	exception
		when others then
			fee := null;
	end;

	if fee is null or fee not between 0 and 100000 then
		raise exception 'The fee is from R$ 0,00 to R$ 1.000,00.' using errcode = '22023';
	end if;

	if exists (select 1 from public.store_delivery_zones z where private.bairro_key(z.bairro) = private.bairro_key(clean_bairro) and z.id is distinct from row_id) then
		raise exception 'That bairro is already on the list.' using errcode = '22023';
	end if;

	if row_id is null then
		insert into public.store_delivery_zones (bairro, zone, fee_cents, active, sort_order)
		values (clean_bairro, clean_zone, fee, coalesce((zone ->> 'active')::boolean, true), coalesce((select max(z.sort_order) + 1 from public.store_delivery_zones z), 1))
		returning * into saved;
	else
		update public.store_delivery_zones z
		set bairro = clean_bairro, zone = clean_zone, fee_cents = fee, active = coalesce((save_delivery_zone.zone ->> 'active')::boolean, z.active), updated_at = now()
		where z.id = row_id
		returning * into saved;

		if not found then
			raise exception 'No such zone.' using errcode = 'P0002';
		end if;
	end if;

	return jsonb_build_object('id', saved.id, 'bairro', saved.bairro, 'zone', saved.zone, 'fee_cents', saved.fee_cents, 'active', saved.active, 'sort_order', saved.sort_order);
end;
$$;

create or replace function public.delete_delivery_zone(zone_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	-- Past orders keep their copy of the bairro, zone, and fee.
	delete from public.store_delivery_zones where id = zone_id;
end;
$$;

-- The zones in this order; a zone left out keeps its place after them.
create or replace function public.reorder_delivery_zones(ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	update public.store_delivery_zones z
	set sort_order = o.n, updated_at = now()
	from unnest(coalesce(ids, '{}')) with ordinality as o(id, n)
	where z.id = o.id;

	update public.store_delivery_zones z
	set sort_order = cardinality(coalesce(ids, '{}')) + z.sort_order
	where not (z.id = any (coalesce(ids, '{}')));
end;
$$;

-- The delivery note and the free-delivery amount, both optional.
create or replace function public.save_delivery_settings(settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	clean_note text := nullif(btrim(coalesce(settings ->> 'note', '')), '');
	free_above integer;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	if clean_note is not null and char_length(clean_note) > 300 then
		raise exception 'The delivery note holds up to 300 characters.' using errcode = '22023';
	end if;

	begin
		free_above := nullif(settings ->> 'free_above_cents', '')::integer;
	exception
		when others then
			raise exception 'Free delivery starts at an amount from R$ 0,01 to R$ 100.000,00, or none.' using errcode = '22023';
	end;

	if free_above is not null and free_above not between 1 and 10000000 then
		raise exception 'Free delivery starts at an amount from R$ 0,01 to R$ 100.000,00, or none.' using errcode = '22023';
	end if;

	insert into public.store_settings (id) values (true) on conflict (id) do nothing;

	update public.store_settings s
	set delivery_note = clean_note, delivery_free_above_cents = free_above, updated_at = now()
	where s.id;

	return jsonb_build_object('note', clean_note, 'free_above_cents', free_above);
end;
$$;

-- The delivery and address of the orders named, for the Shop's Orders tab:
-- {code: {method, bairro, zone, fee_cents, street, number, complement,
-- reference, address_deleted_at, address_deleted_auto}}. v8: first deletes
-- the addresses forget_delivered_addresses no longer keeps. Hand-off orders are left out. Its own
-- call rather than fields on store_orders_open and store_orders_delivered,
-- which older scripts write again (as store-order-stages.sql explains).
create or replace function public.store_order_deliveries(codes text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	if codes is null or cardinality(codes) > 500 then
		raise exception 'Ask about 1 to 500 orders.' using errcode = '22023';
	end if;

	perform private.forget_delivered_addresses();

	return coalesce((
		select jsonb_object_agg(o.code, jsonb_build_object(
			'method', o.delivery_method,
			'bairro', o.delivery_bairro,
			'zone', o.delivery_zone,
			'fee_cents', o.delivery_fee_cents,
			'street', o.delivery_street,
			'number', o.delivery_number,
			'complement', o.delivery_complement,
			'reference', o.delivery_reference,
			'address_deleted_at', o.delivery_address_deleted_at,
			'address_deleted_auto', coalesce(o.delivery_address_deleted_auto, false)
		))
		from public.store_orders o
		where o.code = any (codes) and o.delivery_method = 'address'
	), '{}');
end;
$$;

-- v8: the owner's order lists, from store-bundles.sql (store_orders_open)
-- and store-order-stages.sql (store_orders_delivered), with each order's
-- delivery_fee_cents. The Shop logs a sale at the order's total less this
-- fee; it used to read the fee only from store_order_deliveries, and when
-- that call failed it logged the fee as part of the sale. A client older
-- than this ignores the new field. store-order-stages.sql is not refused by
-- the M6 marker, so running it again drops the field: store_verify names it.
create or replace function public.store_orders_open()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	result jsonb;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	perform private.release_expired();

	select coalesce(jsonb_agg(jsonb_build_object(
		'code', o.code,
		'created_at', o.created_at,
		'delivery_fee_cents', o.delivery_fee_cents,
		'id', o.id,
		'items', (
			select coalesce(jsonb_agg(jsonb_build_object(
				'bundle_id', i.bundle_id,
				'bundle_name', i.bundle_name,
				'card_id', l.card_id,
				'condition', l.condition,
				'finish', l.finish,
				'kind', l.kind,
				'language', l.language,
				'listing_id', i.listing_id,
				'name', l.name,
				'number', l.number,
				'price_brl', i.price_brl,
				'set_name', l.set_name
			) order by i.bundle_name nulls first, l.set_name, l.number, l.name), '[]')
			from public.store_order_items i
			join public.store_listings l on l.id = i.listing_id
			where i.order_id = o.id
		),
		'name', o.name,
		'note', o.note,
		'paid_at', o.paid_at,
		'phone', o.phone,
		'receipt_at', o.receipt_at,
		'receipt_path', o.receipt_path,
		'reserved_until', o.reserved_until,
		'status', o.status,
		'total', o.total
	) order by o.created_at), '[]')
	into result
	from public.store_orders o
	where o.status = 'pending' or (o.status = 'paid' and o.delivered_at is null);

	return result;
end;
$$;

create or replace function public.store_orders_delivered(days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	result jsonb;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	if days is null or days < 1 or days > 366 then
		raise exception 'Days must be from 1 to 366.' using errcode = '22023';
	end if;

	select coalesce(jsonb_agg(jsonb_build_object(
		'code', o.code,
		'created_at', o.created_at,
		'delivery_fee_cents', o.delivery_fee_cents,
		'delivered_at', o.delivered_at,
		'id', o.id,
		'items', (
			select coalesce(jsonb_agg(jsonb_build_object(
				'bundle_id', i.bundle_id,
				'bundle_name', i.bundle_name,
				'card_id', l.card_id,
				'condition', l.condition,
				'finish', l.finish,
				'kind', l.kind,
				'language', l.language,
				'listing_id', i.listing_id,
				'name', l.name,
				'number', l.number,
				'price_brl', i.price_brl,
				'set_name', l.set_name
			) order by i.bundle_name nulls first, l.set_name, l.number, l.name), '[]')
			from public.store_order_items i
			join public.store_listings l on l.id = i.listing_id
			where i.order_id = o.id
		),
		'name', o.name,
		'note', o.note,
		'paid_at', o.paid_at,
		'phone', o.phone,
		'receipt_at', o.receipt_at,
		'receipt_path', o.receipt_path,
		'status', o.status,
		'total', o.total
	) order by o.delivered_at desc), '[]')
	into result
	from public.store_orders o
	where o.status = 'paid' and o.delivered_at >= now() - make_interval(days => days);

	return result;
end;
$$;

revoke all on function public.store_orders_open() from public, anon;
revoke all on function public.store_orders_delivered(integer) from public, anon;
grant execute on function public.store_orders_open() to authenticated;
grant execute on function public.store_orders_delivered(integer) to authenticated;

-- "Delete address" (LGPD): nulls the address lines of an order that is
-- over (delivered, cancelled, or expired). The bairro, zone, and fee stay,
-- so the order's total still reads right. Refused while the order is open.
create or replace function public.forget_order_address(order_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	o public.store_orders%rowtype;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	select * into o from public.store_orders where code = order_code for update;

	if not found then
		raise exception 'No order %.', order_code using errcode = 'P0002';
	end if;

	if o.status = 'pending' or (o.status = 'paid' and o.delivered_at is null) then
		raise exception 'Order % is still open: deliver it first.', order_code using errcode = '22023';
	end if;

	update public.store_orders
	set delivery_street = null, delivery_number = null, delivery_complement = null, delivery_reference = null,
		delivery_address_deleted_at = coalesce(delivery_address_deleted_at, now())
	where id = o.id;

	return jsonb_build_object('code', o.code, 'address_deleted_at', coalesce(o.delivery_address_deleted_at, now()));
end;
$$;

-- Supabase grants new functions to anon by default, so each grant is
-- spelled out.
revoke all on function public.store_delivery() from public;
revoke all on function public.store_delivery_admin() from public, anon;
revoke all on function public.save_delivery_zone(jsonb) from public, anon;
revoke all on function public.delete_delivery_zone(uuid) from public, anon;
revoke all on function public.reorder_delivery_zones(uuid[]) from public, anon;
revoke all on function public.save_delivery_settings(jsonb) from public, anon;
revoke all on function public.store_order_deliveries(text[]) from public, anon;
revoke all on function public.forget_order_address(text) from public, anon;

grant execute on function public.store_delivery() to anon, authenticated;
grant execute on function public.store_delivery_admin() to authenticated;
grant execute on function public.save_delivery_zone(jsonb) to authenticated;
grant execute on function public.delete_delivery_zone(uuid) to authenticated;
grant execute on function public.reorder_delivery_zones(uuid[]) to authenticated;
grant execute on function public.save_delivery_settings(jsonb) to authenticated;
grant execute on function public.store_order_deliveries(text[]) to authenticated;
grant execute on function public.forget_order_address(text) to authenticated;

-- From supabase/store-bundles.sql (the live one), same arguments. v7: each
-- order also says how it is delivered and its fee (delivery_method,
-- delivery_fee), so Meus pedidos can show the fee inside the total. Never
-- the address: like the name and phone, the buyer's page does not show it.
create or replace function public.order_status(tokens uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	result jsonb;
begin
	if tokens is null or cardinality(tokens) > 50 then
		raise exception 'Ask about 1 to 50 orders.' using errcode = '22023';
	end if;

	perform private.release_expired();

	select coalesce(jsonb_agg(jsonb_build_object(
		'code', o.code,
		'created_at', o.created_at,
		'delivered_at', o.delivered_at,
		'delivery_fee', round(o.delivery_fee_cents / 100.0, 2),
		'delivery_method', o.delivery_method,
		'items', (
			select coalesce(jsonb_agg(jsonb_build_object(
				'bundle_id', i.bundle_id,
				'bundle_name', i.bundle_name,
				'card_id', l.card_id,
				'condition', l.condition,
				'finish', l.finish,
				'image_path', l.image_path,
				'kind', l.kind,
				'language', l.language,
				'listing_id', i.listing_id,
				'name', l.name,
				'number', l.number,
				'price_brl', i.price_brl,
				'set_name', l.set_name
			) order by i.bundle_name nulls first, l.set_name, l.number, l.name), '[]')
			from public.store_order_items i
			join public.store_listings l on l.id = i.listing_id
			where i.order_id = o.id
		),
		'paid_at', o.paid_at,
		'receipt_at', o.receipt_at,
		'reserved_until', o.reserved_until,
		'status', o.status,
		'token', o.receipt_token,
		'total', o.total
	) order by o.created_at desc), '[]')
	into result
	from public.store_orders o
	where o.receipt_token = any (tokens);

	return result;
end;
$$;

revoke all on function public.order_status(uuid[]) from public;
grant execute on function public.order_status(uuid[]) to anon, authenticated;

-- ------------------------------------------------------------ place_order

-- From supabase/store-bundles.sql (the live one), same signature, same
-- arguments, same return shape. Three changes:
--   H1: before reserving, it takes a lock so concurrent orders count one at
--       a time, then refuses (22023) when the phone or the client already
--       holds orders_per_phone / orders_per_client pending orders, or when
--       pending orders would hold more than reserved_cards cards (v9: or
--       the client's would hold more than cards_per_client). HOTARU
--       shows the message as it shows "An order holds 1 to 20 cards.".
--   H2: the order's ID is made first and the cards are reserved under it
--       (store_listings.order_id has no foreign key). The order row, and so
--       its number, is made only after every card was won, so an order that
--       fails (a card taken, an ID that does not exist) uses no number.
--   H2: the code comes from private.next_order_code().
--   M3 (developer review): an optional last argument, request_id. A call
--       whose request_id already made an order returns that order's code,
--       receipt token, hold, and total, and reserves nothing. Without it, a
--       call behaves as before. PostgREST picks a function by the names of
--       the arguments sent, and request_id has a default, so the old page
--       (which never sends it) still finds this one. The five-argument
--       function is dropped so a call without request_id is not ambiguous.
--   v7 (local delivery): an optional last argument, delivery, a jsonb
--       {method: 'handoff' | 'address', bairro, street, number, complement,
--       reference}. Null or handoff is the hand-off at work, free, as every
--       order before. address needs a bairro listed and active in
--       store_delivery_zones; the fee is that zone's, or nothing when the
--       items come to store_settings.delivery_free_above_cents or more. A
--       fee the page sends is ignored. The total, which the Pix charges,
--       is the items plus the fee. The six-argument function is dropped, so
--       a page that sends no delivery (every page cached before this) finds
--       this one and gets the hand-off.
drop function if exists public.place_order(text[], text, text, text, uuid[]);
drop function if exists public.place_order(text[], text, text, text, uuid[], uuid);

create or replace function public.place_order(items text[], buyer_name text, buyer_phone text, buyer_note text default null, bundles uuid[] default '{}', request_id uuid default null, delivery jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	clean_name text := btrim(coalesce(buyer_name, ''));
	clean_phone text := btrim(coalesce(buyer_phone, ''));
	clean_note text := nullif(btrim(coalesce(buyer_note, '')), '');
	key_phone text;
	key_client text;
	new_id uuid := gen_random_uuid();
	singles text[];
	kits uuid[];
	kit_cards text[];
	wanted text[];
	got text[];
	order_row public.store_orders%rowtype;
	sum_brl numeric(10, 2);
	held int;
	taken text[];
	taken_kits uuid[];
	d_method text := coalesce(nullif(btrim(coalesce(delivery ->> 'method', '')), ''), 'handoff');
	d_zone public.store_delivery_zones%rowtype;
	d_street text := nullif(btrim(coalesce(delivery ->> 'street', '')), '');
	d_number text := nullif(btrim(coalesce(delivery ->> 'number', '')), '');
	d_complement text := nullif(btrim(coalesce(delivery ->> 'complement', '')), '');
	d_reference text := nullif(btrim(coalesce(delivery ->> 'reference', '')), '');
	fee_cents integer := 0;
	free_above integer;
begin
	select coalesce(array_agg(distinct x), '{}') into singles from unnest(coalesce(items, '{}')) as x where x is not null;
	select coalesce(array_agg(distinct x), '{}') into kits from unnest(coalesce(bundles, '{}')) as x where x is not null;

	if cardinality(kits) > 10 then
		raise exception 'An order holds up to 10 kits.' using errcode = '22023';
	end if;

	select coalesce(array_agg(i.listing_id), '{}') into kit_cards
	from public.store_bundle_items i
	where i.bundle_id = any (kits);

	-- A card ordered both alone and in a kit, or in two kits, would be
	-- charged twice for one copy.
	if (select count(distinct x) from unnest(kit_cards) as x) <> cardinality(kit_cards) or singles && kit_cards then
		raise exception 'A card is in the order twice.' using errcode = '22023';
	end if;

	wanted := singles || kit_cards;

	if cardinality(wanted) = 0 or cardinality(wanted) > 20 then
		raise exception 'An order holds 1 to 20 cards.' using errcode = '22023';
	end if;

	if char_length(clean_name) not between 1 and 80 then
		raise exception 'Type a name of up to 80 characters.' using errcode = '22023';
	end if;

	if char_length(clean_phone) not between 1 and 40 then
		raise exception 'Type a phone number of up to 40 characters.' using errcode = '22023';
	end if;

	if clean_note is not null and char_length(clean_note) > 500 then
		raise exception 'The note holds up to 500 characters.' using errcode = '22023';
	end if;

	perform private.release_expired();

	-- H1: one order at a time from here to commit, so two calls cannot both
	-- pass the counts below. A shop this size closes a few orders a day.
	perform pg_advisory_xact_lock(hashtext('store:place_order'));

	-- M3: a retry of an attempt that already made an order gets that order
	-- back, before any limit counts it against itself. v8: and before the
	-- delivery checks, so a bairro switched off (or a zone edited) between
	-- the attempt and its retry does not refuse an order that exists. Under the lock, so a
	-- second call racing the first waits and then finds its order.
	if place_order.request_id is not null then
		select * into order_row from public.store_orders o where o.request_id = place_order.request_id;

		-- v8 (stale request): an attempt whose order has expired or been
		-- cancelled is a buyer coming back after the hold ran out (their
		-- response was lost). Release the id from the dead order and place a
		-- new one under it, so the page never shows a dead order as placed.
		-- release_expired ran above, so a lapsed pending order is already
		-- 'expired' here. Pending and paid orders are returned as before.
		if found and order_row.status in ('expired', 'cancelled') then
			update public.store_orders o set request_id = null where o.id = order_row.id;
		elsif found then
			return jsonb_build_object('code', order_row.code, 'receipt_token', order_row.receipt_token, 'reserved_until', order_row.reserved_until, 'total', order_row.total, 'delivery_fee', round(order_row.delivery_fee_cents / 100.0, 2));
		end if;
	end if;

	-- v7: the delivery. Checked before anything is reserved; the fee is
	-- settled once the items' subtotal is known.
	if delivery is not null and jsonb_typeof(delivery) <> 'object' then
		raise exception 'Choose hand-off or delivery.' using errcode = '22023';
	end if;

	if d_method = 'address' then
		select * into d_zone
		from public.store_delivery_zones z
		where z.active and private.bairro_key(z.bairro) = private.bairro_key(delivery ->> 'bairro');

		if not found then
			raise exception 'We do not deliver to this bairro yet.' using errcode = '22023';
		end if;

		if d_street is null or char_length(d_street) > 120 then
			raise exception 'Type the street of up to 120 characters.' using errcode = '22023';
		end if;

		if d_number is null or char_length(d_number) > 20 then
			raise exception 'Type the house number of up to 20 characters.' using errcode = '22023';
		end if;

		if d_complement is not null and char_length(d_complement) > 80 then
			raise exception 'The complement holds up to 80 characters.' using errcode = '22023';
		end if;

		if d_reference is not null and char_length(d_reference) > 120 then
			raise exception 'The reference point holds up to 120 characters.' using errcode = '22023';
		end if;
	elsif d_method = 'handoff' then
		d_street := null;
		d_number := null;
		d_complement := null;
		d_reference := null;
	else
		raise exception 'Choose hand-off or delivery.' using errcode = '22023';
	end if;

	key_phone := lower(regexp_replace(clean_phone, '[^0-9A-Za-z]', '', 'g'));

	if key_phone = '' then
		raise exception 'Type a phone number of up to 40 characters.' using errcode = '22023';
	end if;

	key_client := private.client_key();

	if (select count(*) from public.store_orders o where o.status = 'pending' and o.phone_key = key_phone) >= private.store_limit('orders_per_phone') then
		raise exception 'This phone already has orders waiting for payment. Pay one of them first.' using errcode = '22023';
	end if;

	if key_client is not null and (select count(*) from public.store_orders o where o.status = 'pending' and o.client_key = key_client) >= private.store_limit('orders_per_client') then
		raise exception 'This connection already has orders waiting for payment. Pay one of them first.' using errcode = '22023';
	end if;

	-- v9: the cards one client's pending orders hold, counted like the
	-- shop-wide total below (kit cards are in wanted), so a few connections
	-- cannot fill reserved_cards with unpaid orders. A retried request_id
	-- returned above, so it is never refused here.
	if key_client is not null and (
		select count(*)
		from public.store_listings l
		join public.store_orders o on o.id = l.order_id
		where l.status = 'reserved' and o.status = 'pending' and o.client_key = key_client
	) + cardinality(wanted) > private.store_limit('cards_per_client') then
		raise exception 'This connection is holding too many cards in unpaid orders. Pay one of them first.' using errcode = '22023';
	end if;

	select count(*) into held
	from public.store_listings l
	join public.store_orders o on o.id = l.order_id
	where l.status = 'reserved' and o.status = 'pending';

	if held + cardinality(wanted) > private.store_limit('reserved_cards') then
		raise exception 'The shop is holding too many unpaid orders right now. Try again later.' using errcode = '22023';
	end if;

	-- A kit that is off or no longer exists is not for sale.
	select coalesce(array_agg(k), '{}') into taken_kits
	from unnest(kits) as k
	where not exists (select 1 from public.store_bundles b where b.id = k and b.active);

	if cardinality(taken_kits) > 0 then
		return jsonb_build_object('unavailable', '[]'::jsonb, 'unavailable_kits', to_jsonb(taken_kits));
	end if;

	begin
		-- The race is settled here: each row is locked as it is changed, and
		-- a second order waiting on it sees it reserved and skips it. The
		-- order row does not exist yet (H2).
		with won as (
			update public.store_listings l
			set status = 'reserved', order_id = new_id, updated_at = now()
			where l.id = any (wanted) and l.status = 'available'
			returning l.id
		)
		select coalesce(array_agg(id), '{}') into got from won;

		if cardinality(got) < cardinality(wanted) then
			select coalesce(array_agg(x), '{}') into taken from unnest(wanted) as x where not (x = any (got));
			select coalesce(array_agg(distinct i.bundle_id), '{}') into taken_kits from public.store_bundle_items i where i.bundle_id = any (kits) and i.listing_id = any (taken);
			raise exception using errcode = 'P0001', message = 'store:taken';
		end if;

		-- Every card won: only now is a number taken (H2).
		insert into public.store_orders (id, code, name, phone, note, total, reserved_until, phone_key, client_key, request_id,
			delivery_method, delivery_bairro, delivery_zone, delivery_street, delivery_number, delivery_complement, delivery_reference)
		values (new_id, private.next_order_code(), clean_name, clean_phone, clean_note, 0.01, now() + private.store_hold(), key_phone, key_client, place_order.request_id,
			d_method, d_zone.bairro, d_zone.zone, d_street, d_number, d_complement, d_reference)
		returning * into order_row;

		-- Singles at their own price; a kit's price split over its cards in
		-- proportion to theirs, rounded down, with what is left over on the
		-- dearest card.
		insert into public.store_order_items (order_id, listing_id, price_brl, bundle_id, bundle_name)
		select order_row.id, l.id, l.price_brl, null, null
		from public.store_listings l
		where l.id = any (singles)
		union all
		select order_row.id, s.listing_id, s.share + case when s.rank = 1 then s.kit_price - sum(s.share) over (partition by s.bundle_id) else 0 end, s.bundle_id, s.bundle_name
		from (
			select p.*, greatest(floor(p.price_brl * p.kit_price / p.sum_brl * 100) / 100, 0.01) as share, row_number() over (partition by p.bundle_id order by p.price_brl desc, p.position) as rank
			from (
				select i.bundle_id, b.name as bundle_name, i.listing_id, i.position, l.price_brl, sum(l.price_brl) over (partition by i.bundle_id) as sum_brl,
					private.bundle_price(b.price_mode, b.price_brl, b.discount_pct, sum(l.price_brl) over (partition by i.bundle_id)) as kit_price
				from public.store_bundle_items i
				join public.store_bundles b on b.id = i.bundle_id
				join public.store_listings l on l.id = i.listing_id
				where i.bundle_id = any (kits)
			) p
		) s;

		select sum(i.price_brl) into sum_brl from public.store_order_items i where i.order_id = order_row.id;

		-- v7: the zone's fee, unless the items reach the free-delivery
		-- amount. Never a fee from the page.
		if d_method = 'address' then
			select s.delivery_free_above_cents into free_above from public.store_settings s where s.id;
			fee_cents := case when free_above is not null and round(sum_brl * 100) >= free_above then 0 else d_zone.fee_cents end;
		end if;

		sum_brl := sum_brl + fee_cents / 100.0;

		update public.store_orders set total = sum_brl, delivery_fee_cents = fee_cents where id = order_row.id;
	exception
		when raise_exception then
			if sqlerrm = 'store:taken' then
				-- Everything inside the block is undone: no order, nothing
				-- reserved, no number used.
				return jsonb_build_object('unavailable', to_jsonb(taken), 'unavailable_kits', to_jsonb(taken_kits));
			end if;

			raise;
	end;

	return jsonb_build_object('code', order_row.code, 'receipt_token', order_row.receipt_token, 'reserved_until', order_row.reserved_until, 'total', sum_brl, 'delivery_fee', round(fee_cents / 100.0, 2));
end;
$$;

revoke all on function public.place_order(text[], text, text, text, uuid[], uuid, jsonb) from public;
grant execute on function public.place_order(text[], text, text, text, uuid[], uuid, jsonb) to anon, authenticated;

-- --------------------------------------------------------------- receipts

-- M5: whether an order still takes a receipt, by its token. Split out of
-- receipt_upload_open so attach_receipt can record the file that was the
-- last one allowed. v9: a pending order with a receipt stays open past
-- reserved_until, since release_expired no longer expires it; the
-- receipts_per_order cap still bounds its files. v10: only for
-- receipt_hold_days after its first receipt, the same rule release_expired
-- applies, so a receipt order past it takes no more files even before
-- release_expired has marked it expired.
create or replace function private.receipt_order_open(token uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
	select exists (
		select 1
		from public.store_orders o
		where o.receipt_token = token and o.status = 'pending'
			and ((o.receipt_at is null and o.reserved_until > now())
				or (o.receipt_at is not null and o.receipt_at >= now() - make_interval(days => private.store_limit('receipt_hold_days'))))
	);
$$;

revoke all on function private.receipt_order_open(uuid) from public, anon, authenticated;

-- From supabase/store-orders.sql (the live one). M5: also refuses once
-- receipts_per_order files sit under the token. The bucket's own
-- file_size_limit (5 MB, store-orders.sql) bounds each file, so one order
-- holds at most 15 MB. A Storage policy sees the object's name and bucket
-- only, not its size, so the size cap stays on the bucket. The insert
-- policy calls this before the new row exists, so the count is of the files
-- already there.
create or replace function public.receipt_upload_open(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
	token text := split_part(object_name, '/', 1);
begin
	if object_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{1,64}\.(jpg|png|webp|heic|pdf)$' then
		return false;
	end if;

	if not private.receipt_order_open(token::uuid) then
		return false;
	end if;

	return (
		select count(*)
		from storage.objects s
		where s.bucket_id = 'store-receipts' and s.name like token || '/%'
	) < private.store_limit('receipts_per_order');
end;
$$;

revoke all on function public.receipt_upload_open(text) from public;
grant execute on function public.receipt_upload_open(text) to anon, authenticated;

-- From supabase/store-orders.sql (the live one). Two changes:
--   M5: checks the order with receipt_order_open rather than
--       receipt_upload_open, which says no once the last allowed file is in.
--   M4: a receipt moves the order's deadline to at least 48 hours from now,
--       so a buyer who pays at hour 47 is not expired before Eric looks.
--       It never shortens a deadline.
--   v10: receipt_at keeps the first receipt's time, since the
--       receipt_hold_days clock counts from it; a second or third file
--       (receipts_per_order) does not restart it.
create or replace function public.attach_receipt(token uuid, path text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	o public.store_orders%rowtype;
begin
	if path is null or split_part(path, '/', 1) <> token::text
		or path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{1,64}\.(jpg|png|webp|heic|pdf)$'
		or not private.receipt_order_open(token)
	then
		raise exception 'This receipt cannot be attached.' using errcode = '22023';
	end if;

	if not exists (select 1 from storage.objects where bucket_id = 'store-receipts' and name = path) then
		raise exception 'The file has not arrived.' using errcode = 'P0002';
	end if;

	update public.store_orders
	set receipt_path = path, receipt_at = coalesce(receipt_at, now()), reserved_until = greatest(reserved_until, now() + private.store_hold())
	where receipt_token = token
	returning * into o;

	return jsonb_build_object('code', o.code, 'receipt_at', o.receipt_at);
end;
$$;

revoke all on function public.attach_receipt(uuid, text) from public;
grant execute on function public.attach_receipt(uuid, text) to anon, authenticated;

-- ------------------------------------------------------------ save_product

-- From supabase/store-sealed.sql (the live one). H3: the admin form loaded
-- product.available when it opened; a buyer may reserve a unit before Eric
-- saves. The form now also sends expected_available, the count it loaded,
-- and the save applies the difference he typed to the units available now:
-- a description edit (quantity = expected_available) leaves the units
-- alone, and "2 to 3" adds one even if one sold meanwhile. Without
-- expected_available (the admin.js before this change) it behaves as
-- before, so either can ship first. Inactive still offers no unit.
create or replace function public.save_product(product jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	pid uuid := coalesce(nullif(product->>'id', '')::uuid, gen_random_uuid());
	clean_name text := btrim(coalesce(product->>'name', ''));
	clean_category text := nullif(btrim(coalesce(product->>'category', '')), '');
	clean_language text := nullif(btrim(coalesce(product->>'language', '')), '');
	clean_description text := nullif(btrim(coalesce(product->>'description', '')), '');
	price numeric(10, 2) := (product->>'price_brl')::numeric(10, 2);
	wanted int := coalesce((product->>'quantity')::int, 0);
	expected int := nullif(product->>'expected_available', '')::int;
	is_active boolean := coalesce((product->>'active')::boolean, true);
	pics text[];
	have int;
	target int;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	if char_length(clean_name) not between 1 and 120 then
		raise exception 'Type a name of up to 120 characters.' using errcode = '22023';
	end if;

	if price is null or price <= 0 then
		raise exception 'Type a price above zero.' using errcode = '22023';
	end if;

	if wanted not between 0 and 99 then
		raise exception 'The quantity is 0 to 99.' using errcode = '22023';
	end if;

	if expected is not null and expected not between 0 and 99 then
		raise exception 'The loaded quantity is 0 to 99.' using errcode = '22023';
	end if;

	select coalesce(array_agg(x order by n), '{}') into pics
	from jsonb_array_elements_text(coalesce(product->'photos', '[]')) with ordinality as e(x, n);

	if cardinality(pics) > 8 then
		raise exception 'At most 8 photos.' using errcode = '22023';
	end if;

	if exists (select 1 from unnest(pics) x where not private.is_store_path(x) or x not like 'sealed/' || pid::text || '/%') then
		raise exception 'A photo is not in this product''s folder.' using errcode = '22023';
	end if;

	insert into public.store_products as p (id, name, category, language, description, price_brl, photos, active)
	values (pid, clean_name, clean_category, clean_language, clean_description, price, pics, is_active)
	on conflict (id) do update
	set name = excluded.name, category = excluded.category, language = excluded.language, description = excluded.description,
		price_brl = excluded.price_brl, photos = excluded.photos, active = excluded.active, updated_at = now();

	-- Lock the product's available units so a buyer's order waits for this
	-- save rather than slipping between the count and the change.
	perform 1 from public.store_listings l where l.kind = 'sealed' and l.card_id = pid::text and l.status = 'available' for update;

	select count(*) into have from public.store_listings l where l.kind = 'sealed' and l.card_id = pid::text and l.status = 'available';

	target := case
		when not is_active then 0
		when expected is null then wanted
		else least(greatest(have + wanted - expected, 0), 99)
	end;

	if have < target then
		insert into public.store_listings (id, kind, card_id, catalog, language, name, set_name, description, image_path, price_brl, status)
		select 'sealed-' || gen_random_uuid()::text, 'sealed', pid::text, 'sealed', clean_language, clean_name, clean_category, clean_description, pics[1], price, 'available'
		from generate_series(1, target - have);
	elsif have > target then
		update public.store_listings
		set status = 'withdrawn', updated_at = now()
		where id in (
			select l.id from public.store_listings l
			where l.kind = 'sealed' and l.card_id = pid::text and l.status = 'available'
			order by l.published_at desc
			limit have - target
		);
	end if;

	-- The units for sale say what the product says now. A reserved or sold
	-- unit keeps what its order was closed with.
	update public.store_listings l
	set name = clean_name, set_name = clean_category, language = clean_language, description = clean_description,
		image_path = pics[1], price_brl = price, updated_at = now()
	where l.kind = 'sealed' and l.card_id = pid::text and l.status = 'available';

	return private.product_row(pid);
end;
$$;

revoke all on function public.save_product(jsonb) from public, anon;
grant execute on function public.save_product(jsonb) to authenticated;

-- ------------------------------------------------------------- store_sync

-- The listing invariant, server half (plans/roadmap.md, "Backlog:
-- preventing wrong listings"; js/listing-invariant.js listingProblems is
-- the client half, Eric 2026-11-26). The client checks before it calls;
-- this repeats the check before the upsert, so a client bug (a lone
-- reverse holo, a copy in a binder) cannot put a card on HOTARU.
--
-- The owner's collection is the caller's row in public.documents
-- (setup.sql; patch_document in patch-document.sql writes the same row):
-- doc -> 'cards' is the copies, doc -> 'binders' the binders. store_sync
-- reads it as saved; the Shop publishes only once the phone has synced.
--
-- A single row is skipped, not upserted, when its copy:
--   missing  is not a live copy in the document (no entry with that id, or
--            the entry has deleted_at), or there is no document at all
--   held     sits in a pocket of a live binder: any entry_id in its slots.
--            Only pockets. A binder made from a list keeps its slots empty
--            and holds copies by claims the app computes (js/binders.js
--            copyClaims: refresh snapshots, picks, allocation order), too
--            much to repeat here, so those are the client's check alone.
--            Every live binder's slots count, even a list binder's stale
--            ones and pockets off the grid, which the app ignores: stricter.
--   last     is the last live copy of its card + language + finish left at
--            home once the earlier rows of this same call leave, the
--            client's batch rule: copies whose listing is reserved or sold
--            (an open order, or a sale whose copy is still in the document)
--            leave first, whether or not this call names them (v128 review
--            H1); then copies marked For sale; then the others in the order
--            sent, and each row passes only while at least one other copy of
--            its key stays home.
-- A copy with for_sale true is exempt from held and last, never from
-- missing, as in the client.
--
-- The key, as js/listing-invariant.js lastKey: catalog (empty is
-- 'international'), card_id, language (empty is ''), and finish:
-- 'v:' || variant_id, else 'raw:' || finish_raw, else '' (unset, its own
-- key, never paired with Normal). Two things the client merges stay apart
-- here: js/wishlist.js copyFinishKey also reads a card's only printing from
-- the phone's catalog, and js/shop.js catalogTwins counts a hand-made copy
-- as the catalog card it matches. The server has neither catalog, so it
-- counts such copies under their own key. Splitting a key only lowers its
-- count, and every key this file keeps home one copy of sits inside a
-- client key, so the server can skip a copy the client would list (a
-- false skip, which Eric sees and fixes) but never lists one the client
-- would not (a false listing). False skips are acceptable; false listings
-- are not.
--
-- Fail closed: a skipped copy is not upserted and, being absent from the
-- call, its available listing is withdrawn, so a kit holding it leaves the
-- catalog too. Rows store_sync never changed are not judged: an id whose
-- listing is reserved, sold, or not a single (sealed, consigned) passes
-- through untouched, as before, though a copy among them still counts as
-- leaving. Kit, sealed, and consignment tables are not touched. A
-- repeated id keeps its first row.
--
-- The answer keeps its shape ({<id>: {status, image_path}}), and gains one
-- key, "_skipped": [{id, reason}], only when a row was skipped
-- (js/store-publish.js syncListings, js/shop-view.js).
--
-- relist (v128 review H2): only true revives a withdrawn listing. With
-- false, a withdrawn row named in the call stays withdrawn, so an automatic
-- sync (opening the Shop, saving a price) can never put a card back on
-- HOTARU; the app sends true only from Publish changes. It has no default
-- on purpose, and the one-argument store_sync(jsonb) is dropped: PostgREST
-- matches a call by its argument names, so a default would let a v127
-- client's call ({listings} alone) reach this function. Without one, a v127
-- client gets PGRST202 and its Shop says "Publishing is not set up for
-- this version yet" (v127's text: "Publishing is not set up yet: run
-- supabase/store.sql") and changes nothing, which fails closed.
create or replace function private.listing_invariant_key(entry jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
	select jsonb_build_array(
		coalesce(nullif(entry ->> 'catalog', ''), 'international'),
		entry ->> 'card_id',
		coalesce(entry ->> 'language', ''),
		case
			when coalesce(entry ->> 'variant_id', '') <> '' then 'v:' || (entry ->> 'variant_id')
			when coalesce(entry ->> 'finish_raw', '') <> '' then 'raw:' || (entry ->> 'finish_raw')
			else ''
		end
	)::text;
$$;

revoke all on function private.listing_invariant_key(jsonb) from public, anon, authenticated;

-- A copy or binder is live while deleted_at is missing, null, or empty
-- (the client's !entry.deleted_at; anything else counts as deleted).
create or replace function private.listing_invariant_live(entry jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
	select jsonb_typeof(entry) = 'object' and coalesce(entry ->> 'deleted_at', '') in ('', 'false');
$$;

revoke all on function private.listing_invariant_live(jsonb) from public, anon, authenticated;

-- From store.sql's store_sync; the upsert, withdraw, and answer are its own.
drop function if exists public.store_sync(jsonb);

create or replace function public.store_sync(listings jsonb, relist boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	ids text[] := '{}';
	result jsonb;
	doc jsonb;
	cards jsonb;
	live jsonb;
	counts jsonb;
	held text[];
	leaving jsonb := '{}';
	accepted jsonb := '[]';
	skipped jsonb := '[]';
	seen text[] := '{}';
	item jsonb;
	entry jsonb;
	listing_id text;
	k text;
	away text[];
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can publish.' using errcode = '42501';
	end if;

	if jsonb_typeof(listings) is distinct from 'array' then
		raise exception 'listings must be a JSON array.' using errcode = '22023';
	end if;

	if jsonb_array_length(listings) > 2000 then
		raise exception 'At most 2,000 listings at once.' using errcode = '22023';
	end if;

	-- listing_invariant: the owner's document, its live copies by id, how
	-- many live copies each key has, and the copies in binder pockets.
	select d.doc into doc from public.documents d where d.user_id = (select auth.uid());
	cards := case when jsonb_typeof(doc -> 'cards') = 'array' then doc -> 'cards' else '[]' end;

	select coalesce(jsonb_object_agg(c.value ->> 'id', c.value), '{}')
	into live
	from jsonb_array_elements(cards) c
	where private.listing_invariant_live(c.value) and coalesce(c.value ->> 'id', '') <> '';

	select coalesce(jsonb_object_agg(x.k, x.n), '{}')
	into counts
	from (
		select private.listing_invariant_key(c.value) as k, count(*) as n
		from jsonb_array_elements(cards) c
		where private.listing_invariant_live(c.value) and coalesce(c.value ->> 'id', '') <> ''
		group by 1
	) x;

	select coalesce(array_agg(distinct s.value ->> 'entry_id'), '{}')
	into held
	from jsonb_array_elements(case when jsonb_typeof(doc -> 'binders') = 'array' then doc -> 'binders' else '[]' end) b
	cross join lateral jsonb_array_elements(case when jsonb_typeof(b.value -> 'slots') = 'array' then b.value -> 'slots' else '[]' end) s
	where private.listing_invariant_live(b.value) and coalesce(s.value ->> 'entry_id', '') <> '';

	-- Copies in an open order, or sold and still in the document, leave
	-- first, named in this call or not (v128 review H1).
	select coalesce(array_agg(l.id), '{}')
	into away
	from public.store_listings l
	where l.kind = 'single' and l.status in ('reserved', 'sold') and live ? l.id;

	foreach listing_id in array away loop
		k := private.listing_invariant_key(live -> listing_id);
		leaving := jsonb_set(leaving, array[k], to_jsonb(coalesce((leaving ->> k)::int, 0) + 1));
	end loop;

	-- Then copies marked For sale (Eric's consent).
	for item in select e.value from jsonb_array_elements(listings) e loop
		listing_id := item ->> 'id';

		if listing_id is null or listing_id = any (seen) then
			continue;
		end if;

		seen := seen || listing_id;
		entry := live -> listing_id;

		if entry is not null and entry -> 'for_sale' = 'true'::jsonb and not (listing_id = any (away)) then
			k := private.listing_invariant_key(entry);
			leaving := jsonb_set(leaving, array[k], to_jsonb(coalesce((leaving ->> k)::int, 0) + 1));
		end if;
	end loop;

	seen := '{}';

	for item in select e.value from jsonb_array_elements(listings) e loop
		listing_id := item ->> 'id';

		if listing_id is null then
			skipped := skipped || jsonb_build_object('id', null, 'reason', 'missing');

			continue;
		end if;

		if listing_id = any (seen) then
			continue;
		end if;

		seen := seen || listing_id;
		entry := live -> listing_id;

		-- A row store_sync never changes passes through untouched.
		if exists (
			select 1 from public.store_listings l
			where l.id = listing_id and (l.kind <> 'single' or l.status not in ('available', 'withdrawn'))
		) then
			if entry is not null and entry -> 'for_sale' is distinct from 'true'::jsonb and not (listing_id = any (away)) then
				k := private.listing_invariant_key(entry);
				leaving := jsonb_set(leaving, array[k], to_jsonb(coalesce((leaving ->> k)::int, 0) + 1));
			end if;

			accepted := accepted || item;

			continue;
		end if;

		if entry is null then
			skipped := skipped || jsonb_build_object('id', listing_id, 'reason', 'missing');

			continue;
		end if;

		if entry -> 'for_sale' = 'true'::jsonb then
			accepted := accepted || item;

			continue;
		end if;

		if listing_id = any (held) then
			skipped := skipped || jsonb_build_object('id', listing_id, 'reason', 'held');

			continue;
		end if;

		k := private.listing_invariant_key(entry);

		if coalesce((leaving ->> k)::int, 0) + 1 >= coalesce((counts ->> k)::int, 0) then
			skipped := skipped || jsonb_build_object('id', listing_id, 'reason', 'last');

			continue;
		end if;

		leaving := jsonb_set(leaving, array[k], to_jsonb(coalesce((leaving ->> k)::int, 0) + 1));
		accepted := accepted || item;
	end loop;

	select coalesce(array_agg(e.value ->> 'id'), '{}') into ids from jsonb_array_elements(accepted) as e(value);

	insert into public.store_listings as l (id, kind, card_id, catalog, language, finish, condition, name, set_name, number, rarity, image_path, price_brl, status, published_at, updated_at)
	select
		e.value->>'id',
		'single',
		e.value->>'card_id',
		e.value->>'catalog',
		e.value->>'language',
		e.value->>'finish',
		e.value->>'condition',
		e.value->>'name',
		e.value->>'set_name',
		e.value->>'number',
		e.value->>'rarity',
		e.value->>'image_path',
		(e.value->>'price_brl')::numeric(10, 2),
		'available',
		now(),
		now()
	from jsonb_array_elements(accepted) as e(value)
	on conflict (id) do update
	set
		card_id = excluded.card_id,
		catalog = excluded.catalog,
		language = excluded.language,
		finish = excluded.finish,
		condition = excluded.condition,
		name = excluded.name,
		set_name = excluded.set_name,
		number = excluded.number,
		rarity = excluded.rarity,
		image_path = coalesce(excluded.image_path, l.image_path),
		price_brl = excluded.price_brl,
		status = 'available',
		published_at = case when l.status = 'withdrawn' then now() else l.published_at end,
		updated_at = now()
	where l.kind = 'single' and (l.status = 'available' or (l.status = 'withdrawn' and relist is true));

	update public.store_listings l
	set status = 'withdrawn', updated_at = now()
	where l.kind = 'single' and l.status = 'available' and not (l.id = any (ids));

	select coalesce(jsonb_object_agg(l.id, jsonb_build_object('image_path', l.image_path, 'status', l.status)), '{}')
	into result
	from public.store_listings l
	where l.id = any (ids);

	if jsonb_array_length(skipped) > 0 then
		result := result || jsonb_build_object('_skipped', skipped);
	end if;

	return result;
end;
$$;

revoke all on function public.store_sync(jsonb, boolean) from public, anon;
grant execute on function public.store_sync(jsonb, boolean) to authenticated;

-- ------------------------------------------- released cards (QA shop 5)

-- An order that expires or is cancelled puts its cards back on sale. Before,
-- they went back with no check, so a copy since put in a pocket, deleted, or
-- left as the last of its finish (the keeper changed while the order was
-- open) was on HOTARU again. Each released single now passes the listing
-- invariant first, read from the store owner's document (the one group's
-- owner, setup.sql), with every other copy on sale, reserved, or sold
-- counted as leaving; one that fails is withdrawn instead. Same rules and
-- key as store_sync above. Returns how many were withdrawn.
-- v9: it also applies the client's listed rule (js/shop.js: listed =
-- spares whose for_sale is not false, plus copies marked true; a spare is
-- never a favorite, js/wishlist.js favoriteCards), which store_sync leaves
-- to the client because the client sends only what it lists. A released
-- copy Eric set Not for sale (for_sale false), or a copy of a starred card
-- (any live copy with is_favorite true under the same catalog and card_id)
-- not itself marked For sale, is withdrawn rather than put back on sale,
-- so a copy comes back only if the Shop would list it now. Strict only:
-- it can withdraw, never list.
create or replace function private.recheck_released(released text[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
	doc jsonb;
	cards jsonb;
	live jsonb;
	counts jsonb;
	held text[];
	favorites text[];
	leaving jsonb := '{}';
	pulled text[] := '{}';
	listing_id text;
	entry jsonb;
	k text;
begin
	if released is null or cardinality(released) = 0 then
		return 0;
	end if;

	select d.doc into doc
	from public.documents d
	where d.user_id = (select g.owner_id from public.groups g order by g.id limit 1);
	cards := case when jsonb_typeof(doc -> 'cards') = 'array' then doc -> 'cards' else '[]' end;

	select coalesce(jsonb_object_agg(c.value ->> 'id', c.value), '{}')
	into live
	from jsonb_array_elements(cards) c
	where private.listing_invariant_live(c.value) and coalesce(c.value ->> 'id', '') <> '';

	select coalesce(jsonb_object_agg(x.k, x.n), '{}')
	into counts
	from (
		select private.listing_invariant_key(c.value) as k, count(*) as n
		from jsonb_array_elements(cards) c
		where private.listing_invariant_live(c.value) and coalesce(c.value ->> 'id', '') <> ''
		group by 1
	) x;

	select coalesce(array_agg(distinct s.value ->> 'entry_id'), '{}')
	into held
	from jsonb_array_elements(case when jsonb_typeof(doc -> 'binders') = 'array' then doc -> 'binders' else '[]' end) b
	cross join lateral jsonb_array_elements(case when jsonb_typeof(b.value -> 'slots') = 'array' then b.value -> 'slots' else '[]' end) s
	where private.listing_invariant_live(b.value) and coalesce(s.value ->> 'entry_id', '') <> '';

	-- v9: the starred cards, as js/wishlist.js favoriteKey (catalog, empty
	-- is 'international', and card_id).
	select coalesce(array_agg(distinct coalesce(nullif(c.value ->> 'catalog', ''), 'international') || '|' || (c.value ->> 'card_id')), '{}')
	into favorites
	from jsonb_array_elements(cards) c
	where private.listing_invariant_live(c.value) and c.value -> 'is_favorite' = 'true'::jsonb;

	-- Every other copy out of the house: on sale, in an order, or sold.
	for listing_id in
		select l.id from public.store_listings l
		where l.kind = 'single' and l.status in ('available', 'reserved', 'sold') and not (l.id = any (released)) and live ? l.id
	loop
		k := private.listing_invariant_key(live -> listing_id);
		leaving := jsonb_set(leaving, array[k], to_jsonb(coalesce((leaving ->> k)::int, 0) + 1));
	end loop;

	foreach listing_id in array released loop
		entry := live -> listing_id;

		if entry is null then
			pulled := pulled || listing_id;

			continue;
		end if;

		-- v9: taken off sale, or a favorite not marked For sale.
		if entry -> 'for_sale' = 'false'::jsonb
			or (entry -> 'for_sale' is distinct from 'true'::jsonb
				and (coalesce(nullif(entry ->> 'catalog', ''), 'international') || '|' || (entry ->> 'card_id')) = any (favorites))
		then
			pulled := pulled || listing_id;

			continue;
		end if;

		k := private.listing_invariant_key(entry);

		if entry -> 'for_sale' is distinct from 'true'::jsonb
			and (listing_id = any (held) or coalesce((leaving ->> k)::int, 0) + 1 >= coalesce((counts ->> k)::int, 0))
		then
			pulled := pulled || listing_id;

			continue;
		end if;

		leaving := jsonb_set(leaving, array[k], to_jsonb(coalesce((leaving ->> k)::int, 0) + 1));
	end loop;

	update public.store_listings l
	set status = 'withdrawn', updated_at = now()
	where l.id = any (pulled) and l.kind = 'single' and l.status = 'available';

	return cardinality(pulled);
end;
$$;

revoke all on function private.recheck_released(text[]) from public, anon, authenticated;

-- From store-orders.sql; the released cards are checked again. v8: also
-- deletes the addresses of the orders it expires and of those delivered
-- more than 30 days ago. v9: a pending order with a receipt is never
-- expired here: the buyer has paid, so it keeps its cards until Eric marks
-- it paid or cancels it. v10 (Eric, 2026-12-10): it waits at most
-- receipt_hold_days (7) from its first receipt, then expires like any other,
-- so a receipt Eric never confirms does not hold the cards forever. If the
-- Pix did arrive, mark_paid's v9 revival still takes the payment while the
-- cards are available.
create or replace function private.release_expired()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
	released text[];
begin
	with gone as (
		update public.store_orders o
		set status = 'expired', ended_at = now()
		where o.status = 'pending'
			and ((o.reserved_until < now() and o.receipt_at is null)
				or o.receipt_at < now() - make_interval(days => private.store_limit('receipt_hold_days')))
		returning o.id
	), back as (
		update public.store_listings l
		set status = 'available', order_id = null, updated_at = now()
		from gone
		where l.order_id = gone.id and l.status = 'reserved'
		returning l.id, l.kind
	)
	select coalesce(array_agg(back.id) filter (where back.kind = 'single'), '{}') into released from back;

	perform private.recheck_released(released);

	perform private.forget_delivered_addresses();
end;
$$;

revoke all on function private.release_expired() from public, anon;
grant execute on function private.release_expired() to authenticated;

-- From store-consignment.sql (the live one), body unchanged, plus v9: an
-- order that expired before Eric marked it paid (a buyer who paid without
-- attaching a receipt) is revived when every listing it held, singles and
-- kit rows alike, is still available and in no order. store_order_items
-- keeps each order's listing IDs after release_expired clears
-- store_listings.order_id, so the order's cards are known exactly. The
-- cards are reserved under the order again, it goes back to pending, and it
-- is marked paid as usual. If any listing was sold, reserved, or withdrawn
-- meanwhile, nothing changes and the call is refused. The address lines of
-- a delivery order were deleted when it expired (forget_delivered_addresses)
-- and do not come back; the bairro, zone, and fee stay.
create or replace function public.mark_paid(order_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	o public.store_orders%rowtype;
	wanted int;
	revived int;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	perform private.release_expired();

	select * into o from public.store_orders where code = order_code for update;

	if not found then
		raise exception 'No order %.', order_code using errcode = 'P0002';
	end if;

	-- v9: revive an expired order whose cards are all still on sale.
	if o.status = 'expired' then
		select count(*) into wanted from public.store_order_items i where i.order_id = o.id;

		update public.store_listings l
		set status = 'reserved', order_id = o.id, updated_at = now()
		from public.store_order_items i
		where i.order_id = o.id and l.id = i.listing_id and l.status = 'available' and l.order_id is null;

		get diagnostics revived = row_count;

		if wanted = 0 or revived < wanted then
			raise exception 'Order % expired, and some of its cards were sold or withdrawn meanwhile, so it cannot be marked paid.', order_code using errcode = '22023';
		end if;

		update public.store_orders set status = 'pending', ended_at = null where id = o.id returning * into o;
	end if;

	if o.status <> 'pending' then
		raise exception 'Order % is %, not waiting for payment.', order_code, o.status using errcode = '22023';
	end if;

	update public.store_orders set status = 'paid', paid_at = now(), ended_at = now() where id = o.id;
	update public.store_listings set status = 'sold', updated_at = now() where order_id = o.id and status = 'reserved';

	insert into public.store_payouts (listing_id, order_id, consignor_id, sale_brl, commission_brl, payout_brl)
	select
		i.listing_id,
		o.id,
		c.consignor_id,
		i.price_brl,
		private.commission(i.price_brl, c.commission_pct, c.min_commission_brl),
		i.price_brl - private.commission(i.price_brl, c.commission_pct, c.min_commission_brl)
	from public.store_order_items i
	join public.store_listings l on l.id = i.listing_id
	join public.store_consignments c on c.listing_id = i.listing_id
	where i.order_id = o.id and l.kind = 'consigned'
	on conflict (listing_id) do nothing;

	return jsonb_build_object('code', o.code, 'status', 'paid');
end;
$$;

revoke all on function public.mark_paid(text) from public, anon;
grant execute on function public.mark_paid(text) to authenticated;

-- From store-orders.sql; the released cards are checked again. v8: also
-- deletes the cancelled order's address, which it no longer needs.
create or replace function public.cancel_order(order_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	o public.store_orders%rowtype;
	released text[];
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	select * into o from public.store_orders where code = order_code for update;

	if not found or o.status <> 'pending' then
		raise exception 'Order % is not pending.', order_code using errcode = '22023';
	end if;

	update public.store_orders set status = 'cancelled', ended_at = now() where id = o.id;

	with back as (
		update public.store_listings set status = 'available', order_id = null, updated_at = now()
		where order_id = o.id and status = 'reserved'
		returning id, kind
	)
	select coalesce(array_agg(back.id) filter (where back.kind = 'single'), '{}') into released from back;

	perform private.recheck_released(released);

	perform private.forget_delivered_addresses();

	return jsonb_build_object('code', o.code, 'status', 'cancelled');
end;
$$;

revoke all on function public.cancel_order(text) from public, anon;
grant execute on function public.cancel_order(text) to authenticated;

-- ----------------------------------------------------------- undo_payment

-- v10 (Eric, 2026-12-10: sales-flow audit): Payment received tapped by
-- mistake, or a buyer who wants the money back before the hand-over. Only
-- a paid order not delivered yet; Eric refunds the Pix himself. Modelled
-- on cancel_order:
--   - the order becomes cancelled and ended_at now; paid_at stays, as
--     history of what happened.
--   - its consignment payouts go, unless a consignor was already paid
--     (refused: Eric settles that by hand first). Deleting them matters:
--     store_payouts.listing_id is unique and mark_paid inserts with
--     on conflict (listing_id) do nothing, so a leftover row would silently
--     drop the payout of the card's next sale.
--   - its sold singles become withdrawn, not available: the Shop's Publish
--     changes relists a withdrawn single only when Eric asks (store_sync
--     with relist true, js/store-publish.js), after the Trades sale is
--     undone and the copies are back in his collection. Consigned cards and
--     sealed units go straight back on sale (store_sync never handles them;
--     a sealed product's available count is its available unit rows,
--     store-sealed.sql). A kit is for sale again once all its listings are
--     available (store_bundles), so a kit with a single waits for Publish
--     changes too.
--   - the address lines go, as for any cancelled order
--     (forget_delivered_addresses).
-- Returns {code, status: 'cancelled', withdrawn: <singles withdrawn>}.
create or replace function public.undo_payment(order_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	o public.store_orders%rowtype;
	withdrawn int;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	select * into o from public.store_orders where code = order_code for update;

	if not found then
		raise exception 'No order %.', order_code using errcode = 'P0002';
	end if;

	if o.status = 'paid' and o.delivered_at is not null then
		raise exception 'Order % is delivered; it cannot be undone.', order_code using errcode = '22023';
	end if;

	if o.status <> 'paid' then
		raise exception 'Order % is not paid.', order_code using errcode = '22023';
	end if;

	if exists (select 1 from public.store_payouts p where p.order_id = o.id and p.paid_at is not null) then
		raise exception 'Order % has a consignor already paid for a card in it; settle that by hand before undoing the payment.', order_code using errcode = '22023';
	end if;

	delete from public.store_payouts p where p.order_id = o.id;

	update public.store_orders set status = 'cancelled', ended_at = now() where id = o.id;

	update public.store_listings l
	set status = 'withdrawn', order_id = null, updated_at = now()
	where l.order_id = o.id and l.status = 'sold' and l.kind = 'single';

	get diagnostics withdrawn = row_count;

	update public.store_listings l
	set status = 'available', order_id = null, updated_at = now()
	where l.order_id = o.id and l.status = 'sold' and l.kind in ('consigned', 'sealed');

	perform private.forget_delivered_addresses();

	return jsonb_build_object('code', o.code, 'status', 'cancelled', 'withdrawn', withdrawn);
end;
$$;

revoke all on function public.undo_payment(text) from public, anon;
grant execute on function public.undo_payment(text) to authenticated;

-- ------------------------------------------------------ old buyer data

-- v10 (Eric, 2026-12-10: LGPD, sales-flow audit): an order over for more
-- than buyer_data_days (180) keeps its code, totals, items, and cards, but
-- not who bought it. Over: paid and delivered that long ago, or expired or
-- cancelled that long ago. A paid order not delivered is never over.
create or replace function private.buyer_data_due(o public.store_orders)
returns boolean
language sql
stable
set search_path = ''
as $$
	select o.buyer_data_deleted_at is null
		and ((o.status = 'paid' and o.delivered_at < now() - make_interval(days => private.store_limit('buyer_data_days')))
			or (o.status in ('expired', 'cancelled') and o.ended_at < now() - make_interval(days => private.store_limit('buyer_data_days'))));
$$;

revoke all on function private.buyer_data_due(public.store_orders) from public, anon, authenticated;

-- The receipt files of those orders, by name (<receipt_token>/<file> in
-- store-receipts), at most 200 a call. SQL cannot delete a Storage file
-- (deleting the storage.objects row leaves the object, and newer projects
-- refuse it), so the Shop's Orders tab removes these with the Storage
-- client (the bucket's owner delete policy), then calls forget_old_buyers.
create or replace function public.store_old_receipts()
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	return coalesce((
		select array_agg(f.name order by f.name)
		from (
			select s.name
			from public.store_orders o
			join storage.objects s on s.bucket_id = 'store-receipts' and s.name like o.receipt_token::text || '/%'
			where private.buyer_data_due(o)
			order by s.name
			limit 200
		) f
	), '{}');
end;
$$;

revoke all on function public.store_old_receipts() from public, anon;
grant execute on function public.store_old_receipts() to authenticated;

-- Blanks the buyer of every order over for buyer_data_days: name and
-- phone become 'Removed' (both are not null, 1 to 80 and 1 to 40
-- characters), the note, phone_key, client_key, and receipt link go, and
-- buyer_data_deleted_at says when. An order with a receipt file still in
-- Storage is skipped, whatever the Shop's removal did, so the link is never
-- lost while the file stays; the next day's run takes it. Returns how many
-- orders it blanked.
create or replace function public.forget_old_buyers()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
	n integer;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	update public.store_orders o
	set name = 'Removed', phone = 'Removed', note = null, phone_key = null, client_key = null,
		receipt_path = null, buyer_data_deleted_at = now()
	where private.buyer_data_due(o)
		and not exists (
			select 1 from storage.objects s
			where s.bucket_id = 'store-receipts' and s.name like o.receipt_token::text || '/%'
		);

	get diagnostics n = row_count;
	return n;
end;
$$;

revoke all on function public.forget_old_buyers() from public, anon;
grant execute on function public.forget_old_buyers() to authenticated;

-- ------------------------------------------------- kits with sealed units

-- Eric, 2026-11-30: a kit may mix cards and sealed products in any
-- proportion, 2 to 20 items, and may hold sealed products alone. A sealed
-- product is sold as one store_listings row per unit (kind 'sealed', the
-- product's ID as card_id, store-sealed.sql), so a kit names exact units as
-- it names exact copies. When a unit is sold alone or reserved, the Shop's
-- refill puts another available unit of the same product in its place, as
-- it does for cards; with none left, the kit is off sale until restocked.
-- place_order, store_catalog's in_kit, and store_bundles work by listing ID
-- and status, so they take sealed units as they are.

-- From supabase/store-bundles.sql. Each item now also says its kind
-- ('single' or 'sealed'), so the Shop and HOTARU tell a sealed product (its
-- card_id is the product's ID, its image_path the product's first photo)
-- from a card.
create or replace function private.bundle_row(kit_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
	select jsonb_build_object(
		'active', b.active,
		'available', b.active and bool_and(l.status = 'available'),
		'created_at', b.created_at,
		'description', b.description,
		'discount_pct', b.discount_pct,
		'id', b.id,
		'items', jsonb_agg(jsonb_build_object(
			'card_id', l.card_id,
			'condition', l.condition,
			'finish', l.finish,
			'image_path', l.image_path,
			'kind', l.kind,
			'language', l.language,
			'listing_id', l.id,
			'name', l.name,
			'number', l.number,
			'price_brl', l.price_brl,
			'set_name', l.set_name,
			'status', l.status
		) order by i.position),
		'name', b.name,
		'price', private.bundle_price(b.price_mode, b.price_brl, b.discount_pct, sum(l.price_brl)),
		'price_brl', b.price_brl,
		'price_mode', b.price_mode,
		'sum', sum(l.price_brl)
	)
	from public.store_bundles b
	join public.store_bundle_items i on i.bundle_id = b.id
	join public.store_listings l on l.id = i.listing_id
	where b.id = kit_id
	group by b.id;
$$;

revoke all on function private.bundle_row(uuid) from public, anon, authenticated;

-- Version 6: a kit description holds up to 2000 characters (store-bundles.sql
-- made the check 500). Dropped and added again, so running this again is safe.
alter table public.store_bundles drop constraint if exists store_bundles_description_check;
alter table public.store_bundles add constraint store_bundles_description_check check (description is null or char_length(description) <= 2000);

-- From supabase/store-bundles.sql, the same rules for cards. The items are
-- 2 to 20 different listings, each a single or a sealed unit. A single may
-- be in any status, as before. A sealed unit must be available, or already
-- one of this kit's units (reserved, sold, or withdrawn since), so a kit is
-- never made from a unit that is gone while editing or turning off a kit
-- whose unit sold still saves.
create or replace function public.save_bundle(kit jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	kit_id uuid;
	clean_name text := btrim(coalesce(kit ->> 'name', ''));
	clean_description text := nullif(btrim(coalesce(kit ->> 'description', '')), '');
	mode text := kit ->> 'price_mode';
	fixed numeric;
	percent numeric;
	ids text[];
	known int;
begin
	if not private.is_store_owner() then
		raise exception 'Only the shop owner can do this.' using errcode = '42501';
	end if;

	if char_length(clean_name) not between 1 and 80 then
		raise exception 'Type a kit name of up to 80 characters.' using errcode = '22023';
	end if;

	if clean_description is not null and char_length(clean_description) > 2000 then
		raise exception 'The description holds up to 2000 characters.' using errcode = '22023';
	end if;

	if mode = 'fixed' then
		fixed := round((kit ->> 'price_brl')::numeric, 2);

		if fixed is null or fixed <= 0 or fixed > 99999999 then
			raise exception 'Type the kit''s price.' using errcode = '22023';
		end if;
	elsif mode = 'percent' then
		percent := round((kit ->> 'discount_pct')::numeric, 1);

		if percent is null or percent not between 1 and 90 then
			raise exception 'Type a discount from 1%% to 90%%.' using errcode = '22023';
		end if;
	else
		raise exception 'A kit is priced as fixed or percent.' using errcode = '22023';
	end if;

	if jsonb_typeof(kit -> 'items') is distinct from 'array' then
		raise exception 'A kit holds 2 to 20 items.' using errcode = '22023';
	end if;

	select array_agg(x order by n) into ids
	from jsonb_array_elements_text(kit -> 'items') with ordinality as t(x, n);

	if cardinality(ids) not between 2 and 20 or (select count(distinct x) from unnest(ids) as x) <> cardinality(ids) then
		raise exception 'A kit holds 2 to 20 different items.' using errcode = '22023';
	end if;

	kit_id := nullif(kit ->> 'id', '')::uuid;

	select count(*) into known
	from public.store_listings l
	where l.id = any (ids)
		and (l.kind = 'single'
			or (l.kind = 'sealed' and (l.status = 'available'
				or exists (select 1 from public.store_bundle_items i where i.bundle_id = kit_id and i.listing_id = l.id))));

	if known <> cardinality(ids) then
		raise exception 'A kit holds only cards listed on HOTARU and sealed units for sale.' using errcode = '22023';
	end if;

	if kit_id is not null and exists (select 1 from public.store_bundles b where b.id = kit_id) then
		update public.store_bundles
		set name = clean_name, description = clean_description, price_mode = mode, price_brl = fixed, discount_pct = percent, active = coalesce((kit ->> 'active')::boolean, active), updated_at = now()
		where id = kit_id;

		delete from public.store_bundle_items where bundle_id = kit_id;
	else
		insert into public.store_bundles (id, name, description, price_mode, price_brl, discount_pct, active)
		values (coalesce(kit_id, gen_random_uuid()), clean_name, clean_description, mode, fixed, percent, coalesce((kit ->> 'active')::boolean, true))
		returning id into kit_id;
	end if;

	insert into public.store_bundle_items (bundle_id, listing_id, position)
	select kit_id, x, n
	from unnest(ids) with ordinality as t(x, n);

	return private.bundle_row(kit_id);
end;
$$;

revoke all on function public.save_bundle(jsonb) from public, anon;
grant execute on function public.save_bundle(jsonb) to authenticated;

-- -------------------------------------------------------------- pictures

-- v8: the store bucket's path rule, from store-consignment.sql, widened to
-- the small copy beside an own or sealed photo: own/<photo id>.low.webp,
-- sealed/<id>.low.webp, and sealed/<product id>/<name>.low.webp (js/shop.js
-- lowPicturePath; the card tracker and HOTARU's admin make them, about 360
-- px wide). A name before .low has no dot, so a small copy never takes
-- another photo's name. TCGdex's small copies (<number>.low.webp) already
-- fit the tcgdex/ rule. The bucket's policies (store.sql) call this
-- function, so they need no change; save_product still takes only the
-- full photos, since a low path is never in a product's photos.
create or replace function private.is_store_path(object_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
	select object_name ~ '^tcgdex/[a-z]{2}(-[a-z]{2})?/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+\.(webp|png)$'
		or object_name ~ '^sealed/[A-Za-z0-9_-]{1,64}(\.(webp|jpg)|\.low\.webp)$'
		or object_name ~ '^sealed/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{1,64}(\.(webp|jpg|png)|\.low\.webp)$'
		or object_name ~ '^own/[A-Za-z0-9_-]{1,64}(\.(webp|jpg)|\.low\.webp)$'
		or object_name ~ '^consigned/cons-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$';
$$;

revoke all on function private.is_store_path(text) from public, anon;
grant execute on function private.is_store_path(text) to authenticated;

-- ------------------------------------------------------------- M6 verify

-- M6: says whether the live functions are the ones the store needs, or
-- names each one an older script put back. The check is by what each body
-- does (a word only the newest version uses), since an older script keeps
-- the same names. Run `select private.store_verify();` any time.
create or replace function private.store_verify()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
	missing text[] := '{}';
	body text;
begin
	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.place_order(text[],text,text,text,uuid[],uuid,jsonb)'));
	if body is null or body not like '%store_limit%' or body not like '%next_order_code%' or body not like '%request_id%' or body not like '%delivery_fee_cents%'
		or position('if place_order.request_id is not null then' in body) = 0
		or position('if place_order.request_id is not null then' in body) > position('We do not deliver to this bairro yet.' in body)
		or body not like '%order_row.status in (''expired'', ''cancelled'')%' or body not like '%set request_id = null%'
		or position('perform private.release_expired();' in body) > position('if place_order.request_id is not null then' in body)
		or body not like '%cards_per_client%' or private.store_limit('cards_per_client') is distinct from 20
		or position('if place_order.request_id is not null then' in body) > position('cards_per_client' in body)
		or to_regprocedure('public.place_order(text[],text,text,text,uuid[],uuid)') is not null
		or to_regprocedure('public.place_order(text[],text,text,text,uuid[])') is not null
		or to_regprocedure('public.place_order(text[],text,text,text)') is not null
	then
		missing := array_append(missing, 'place_order (store-bundles.sql, then store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('private.client_key()'));
	if body is null or body not like '%cf-connecting-ip%' then
		missing := array_append(missing, 'client_key (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.store_catalog()'));
	if body is null or body not like '%in_kit%' then
		missing := array_append(missing, 'store_catalog (store-bundles.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.save_bundle(jsonb)'));
	if body is null or body not like '%sealed units for sale%' or body not like '%up to 2000 characters%' then
		missing := array_append(missing, 'save_bundle (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('private.bundle_row(uuid)'));
	if body is null or body not like '%''kind'', l.kind%' then
		missing := array_append(missing, 'bundle_row (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.mark_paid(text)'));
	if body is null or body not like '%store_payouts%' or body not like '%sold or withdrawn meanwhile%' then
		missing := array_append(missing, 'mark_paid (store-consignment.sql, then store-hardening.sql)');
	end if;

	if to_regprocedure('private.is_store_path(text)') is null
		or not private.is_store_path('own/x.jpg')
		or not private.is_store_path('consigned/cons-00000000-0000-0000-0000-000000000000.jpg')
		or not private.is_store_path('own/x.low.webp')
		or not private.is_store_path('sealed/00000000-0000-0000-0000-000000000000/x.low.webp')
	then
		missing := array_append(missing, 'is_store_path (store-consignment.sql, then store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.save_product(jsonb)'));
	if body is null or body not like '%expected_available%' then
		missing := array_append(missing, 'save_product (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.receipt_upload_open(text)'));
	if body is null or body not like '%receipts_per_order%' then
		missing := array_append(missing, 'receipt_upload_open (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('private.receipt_order_open(uuid)'));
	if body is null or body not like '%o.receipt_at is not null%' or body not like '%receipt_hold_days%' then
		missing := array_append(missing, 'receipt_order_open (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.attach_receipt(uuid,text)'));
	if body is null or body not like '%store_hold%' or body not like '%coalesce(receipt_at, now())%' then
		missing := array_append(missing, 'attach_receipt (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.order_status(uuid[])'));
	if body is null or body not like '%bundle_name%' or body not like '%delivery_fee%' or body not like '%''listing_id'', i.listing_id%' then
		missing := array_append(missing, 'order_status (store-bundles.sql, then store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.store_sync(jsonb,boolean)'));
	if body is null or body not like '%listing_invariant%' or body not like '%relist is true%'
		or to_regprocedure('public.store_sync(jsonb)') is not null
	then
		missing := array_append(missing, 'store_sync (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('private.recheck_released(text[])'));
	if body is null or body not like '%''for_sale'' = ''false''::jsonb%' or body not like '%is_favorite%' then
		missing := array_append(missing, 'recheck_released (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('private.release_expired()'));
	if body is null or body not like '%recheck_released%' or body not like '%forget_delivered_addresses%' or body not like '%o.receipt_at is null%' or body not like '%receipt_hold_days%' then
		missing := array_append(missing, 'release_expired (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.store_order_deliveries(text[])'));
	if body is null or body not like '%forget_delivered_addresses%' or to_regprocedure('private.forget_delivered_addresses()') is null then
		missing := array_append(missing, 'store_order_deliveries (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.cancel_order(text)'));
	if body is null or body not like '%recheck_released%' or body not like '%forget_delivered_addresses%' then
		missing := array_append(missing, 'cancel_order (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('private.forget_delivered_addresses()'));
	if body is null or body not like '%''expired'', ''cancelled''%' then
		missing := array_append(missing, 'forget_delivered_addresses (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.store_orders_open()'));
	if body is null or body not like '%delivery_fee_cents%' or body not like '%bundle_name%' then
		missing := array_append(missing, 'store_orders_open (store-bundles.sql, then store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.store_orders_delivered(integer)'));
	if body is null or body not like '%delivery_fee_cents%' then
		missing := array_append(missing, 'store_orders_delivered (store-order-stages.sql, then store-hardening.sql)');
	end if;

	-- v10: the receipt hold, undo_payment, and the old buyer data.
	if private.store_hardening_version() is distinct from 10
		or private.store_limit('receipt_hold_days') is distinct from 7
		or private.store_limit('buyer_data_days') is distinct from 180
	then
		missing := array_append(missing, 'store_hardening_version or store_limit (store-hardening.sql)');
	end if;

	body := (select pg_get_functiondef(p.oid) from pg_proc p where p.oid = to_regprocedure('public.undo_payment(text)'));
	if body is null or body not like '%store_payouts%' or body not like '%forget_delivered_addresses%' then
		missing := array_append(missing, 'undo_payment (store-hardening.sql)');
	end if;

	if to_regprocedure('public.store_old_receipts()') is null or to_regprocedure('public.forget_old_buyers()') is null
		or to_regprocedure('private.buyer_data_due(public.store_orders)') is null
	then
		missing := array_append(missing, 'store_old_receipts or forget_old_buyers (store-hardening.sql)');
	end if;

	if cardinality(missing) > 0 then
		raise exception 'An older store script replaced: %. Run the named scripts again, in the order in DESIGN.md, then store-hardening.sql.', array_to_string(missing, '; ');
	end if;

	return 'store ok';
end;
$$;

revoke all on function private.store_verify() from public, anon, authenticated;

select private.store_verify();
