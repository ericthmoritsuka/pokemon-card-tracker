#!/usr/bin/env bash
# Runs every store script, then supabase/store-hardening.sql (version 7,
# local delivery by bairro), against a throwaway Postgres container, and
# checks the delivery rules (tests/store-delivery-sql-check.sql): anon reads
# only active zones and never an address, the fee comes from the server,
# unknown and inactive bairros are refused, free delivery applies, old calls
# still work, zone writes are owner-only, and Delete address nulls the
# lines. Then it takes the fee and the free-delivery rule out of the script
# and checks that the checks fail. Needs Docker or Podman. Nothing touches
# the real Supabase project.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

engine="$(command -v docker || command -v podman)"

# run_check <hardening file>: one throwaway container, every store script,
# then the checks. Prints psql's output; fails when a check fails.
run_check() {
	local hardening="$1"
	local name="card-tracker-delivery-check-$$-${RANDOM}"

	"${engine}" run --detach --cpus=2 --env POSTGRES_PASSWORD=check --name "${name}" --rm postgres:17-alpine >/dev/null

	until "${engine}" exec "${name}" pg_isready --username=postgres >/dev/null 2>&1
	do
		sleep 1
	done

	"${engine}" exec "${name}" mkdir -p /check/supabase/oneoff /check/tests
	"${engine}" cp supabase/oneoff/delivery-zones-suggested.sql "${name}:/check/supabase/oneoff/delivery-zones-suggested.sql"

	for file in setup store store-orders store-sealed store-withdraw store-own-pictures store-featured store-blog store-bundles store-consignment store-order-stages store-consignment-delete
	do
		"${engine}" cp "supabase/${file}.sql" "${name}:/check/supabase/${file}.sql"
	done

	"${engine}" cp "${hardening}" "${name}:/check/supabase/store-hardening.sql"
	"${engine}" cp tests/store-delivery-sql-check.sql "${name}:/check/tests/store-delivery-sql-check.sql"

	local status=0

	"${engine}" exec "${name}" psql --quiet --tuples-only --username=postgres --file=/check/tests/store-delivery-sql-check.sql || status=$?
	"${engine}" stop "${name}" >/dev/null

	return "${status}"
}

run_check supabase/store-hardening.sql

mutant="$(mktemp)"
trap 'rm -f "${mutant}"' EXIT

# mutation_check <label> <sed expression>: with the rule taken out, the
# checks must fail on that label's line.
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
		echo "mutation check ${label}: the checks passed without the rule" >&2
		exit 1
	fi

	if ! grep --quiet --extended-regexp "FAIL( \(no error\))?: ${label}" <<<"${output}"
	then
		echo "mutation check ${label}: failed, but not on ${label}:" >&2
		echo "${output}" | tail -n 5 >&2
		exit 1
	fi

	echo "store-delivery: the mutation check failed on ${label}, as it should"
}

# The fee left out of the total.
mutation_check FEE 's|sum_brl := sum_brl + fee_cents / 100.0;|sum_brl := sum_brl;|'

# Free delivery never applies.
mutation_check FREE 's|round(sum_brl \* 100) >= free_above then 0|false then 0|'

# An inactive bairro accepted.
mutation_check BAIRRO 's|where z.active and private.bairro_key(z.bairro) = private.bairro_key(delivery|where private.bairro_key(z.bairro) = private.bairro_key(delivery|'
