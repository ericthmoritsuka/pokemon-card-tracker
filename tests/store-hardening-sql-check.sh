#!/usr/bin/env bash
# Runs every store script in the order Eric ran them, then
# supabase/store-hardening.sql twice, against a throwaway Postgres container,
# and checks each review fix (H1, H2, H3, M4, M5, M6, the developer review M3, and the v8 stale request, the v9 card limit, the cf-connecting-ip client key, receipted orders that never expire, and released copies Not for sale or starred; v10: the 7-day receipt hold, undo_payment, and old buyer data) failing before and
# passing after (tests/store-hardening-sql-check.sql). Needs Docker or
# Podman. Nothing touches the real Supabase project. The errors it prints
# from store-orders.sql ("store-hardening.sql has run") are the refusal it
# checks for; a failed check stops the run before the closing line.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

engine="$(command -v docker || command -v podman)"

# run_check <hardening file>: one throwaway container, every store script,
# then the checks. Prints psql's output; fails when a check fails.
run_check() {
	local hardening="$1"
	local name="card-tracker-hardening-check-$$-${RANDOM}"

	"${engine}" run --detach --cpus=2 --env POSTGRES_PASSWORD=check --name "${name}" --rm postgres:17-alpine >/dev/null

	until "${engine}" exec "${name}" pg_isready --username=postgres >/dev/null 2>&1
	do
		sleep 1
	done

	"${engine}" exec "${name}" mkdir -p /check/supabase /check/tests

	for file in setup store store-orders store-sealed store-withdraw store-own-pictures store-featured store-blog store-bundles store-consignment store-order-stages store-consignment-delete
	do
		"${engine}" cp "supabase/${file}.sql" "${name}:/check/supabase/${file}.sql"
	done

	"${engine}" cp "${hardening}" "${name}:/check/supabase/store-hardening.sql"
	"${engine}" cp tests/store-hardening-sql-check.sql "${name}:/check/tests/store-hardening-sql-check.sql"

	local status=0

	"${engine}" exec "${name}" psql --quiet --tuples-only --username=postgres --file=/check/tests/store-hardening-sql-check.sql || status=$?
	"${engine}" stop "${name}" >/dev/null

	return "${status}"
}

run_check supabase/store-hardening.sql

mutant="$(mktemp)"
trap 'rm -f "${mutant}"' EXIT

# mutation_check <label> <sed expression>: with the fix taken out, the
# checks must fail on that label's line, so they do test the fix.
mutation_check() {
	local label="$1"
	local output

	sed "$2" supabase/store-hardening.sql >"${mutant}"

	if cmp --silent supabase/store-hardening.sql "${mutant}"
	then
		echo "mutation check ${label}: the line to mutate was not found" >&2
		exit 1
	fi

	if output="$(run_check "${mutant}" 2>&1)"
	then
		echo "mutation check ${label}: the checks passed without the fix" >&2
		exit 1
	fi

	if ! grep --quiet "FAIL: ${label}" <<<"${output}"
	then
		echo "mutation check ${label}: failed, but not on ${label}:" >&2
		echo "${output}" | tail -n 5 >&2
		exit 1
	fi

	echo "store-hardening: the mutation check failed on ${label}, as it should"
}

# v128 review H1: reserved and sold copies no longer counted as leaving.
mutation_check H1 's/and live ? l\.id;/and false;/'

# Developer review M3: a repeat request_id no longer finds its order.
mutation_check M3 's/where o\.request_id = place_order\.request_id;/where false;/'

# v8 stale request: an expired order's request_id returns the dead order again.
mutation_check STALE 's/if found and order_row\.status in/if false and order_row.status in/'

# v9 cards per client: the per-connection card count no longer refuses.
mutation_check CARDS "s/> private.store_limit('cards_per_client') then/> private.store_limit('cards_per_client') + 1000 then/"

# Real client address: client_key ignores cf-connecting-ip again, so a
# forged x-forwarded-for escapes the per-client limits.
mutation_check CFIP "s/headers->>'cf-connecting-ip'/headers->>'cf-ignored'/"

# A paid buyer keeps the cards: release_expired expires a receipted order again.
mutation_check PAID 's/o\.reserved_until < now() and o\.receipt_at is null/o.reserved_until < now() and (o.receipt_at is null or true)/'

# Revival: mark_paid no longer revives an expired order.
mutation_check PAID "s/if o.status = 'expired' then/if false then/"

# Released copies: recheck_released puts back a copy set Not for sale, or one of a starred card.
mutation_check RELEASE "s/if entry -> 'for_sale' = 'false'::jsonb/if false and entry -> 'for_sale' = 'false'::jsonb/"
mutation_check RELEASE "s/= any (favorites))/= any ('{}'::text[]))/"

# Kits with sealed units (Eric, 2026-11-30): save_bundle refuses sealed units again.
mutation_check SEALED "s/or (l.kind = 'sealed' and (l.status = 'available'/or (false and (l.status = 'available'/"

# Kit descriptions (Eric, 2026-11-30): save_bundle and the table check go back to 500.
mutation_check DESC 's/char_length(clean_description) > 2000/char_length(clean_description) > 500/'
mutation_check DESC 's/char_length(description) <= 2000)/char_length(description) <= 500)/'

# v10 receipt hold (Eric, 2026-12-10): release_expired keeps a receipted order past 7 days again.
mutation_check HOLD7 "s/or o.receipt_at < now() - make_interval(/or o.receipt_at < now() - interval '1000 days' - make_interval(/"

# v10 undo_payment: the order's payouts are left behind.
mutation_check UNDO 's/delete from public.store_payouts p where p.order_id = o.id;/perform 1;/'

# v10 old buyer data: forget_old_buyers blanks an order whose receipt file is still there.
mutation_check BUYERS 's/and not exists (/and true or not exists (/'
