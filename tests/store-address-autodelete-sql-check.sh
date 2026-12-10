#!/usr/bin/env bash
# Checks that a delivered order's address is deleted by itself 30 days after
# delivery, and an expired or cancelled order's at once, (store-hardening.sql version 8, plans/hotaru-delivery-plan.md):
# every store script, then version 7 of store-hardening.sql (from git), then
# orders delivered 31 and 29 days ago, paid, and pending, then version 8 over
# it (tests/store-address-autodelete-sql-check.sql). Then it moves the 30-day
# boundary both ways and checks that the checks fail. Needs Docker or Podman
# and git. Nothing touches the real Supabase project.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

v7="$(mktemp)"
mutant="$(mktemp)"
trap 'rm -f "${v7}" "${mutant}"' EXIT

# Version 7 as Eric ran it (7a886de), to upgrade from.
git show 7a886de:supabase/store-hardening.sql >"${v7}"

engine="$(command -v docker || command -v podman)"

# run_check <hardening file>: one throwaway container, every store script,
# then the checks. Prints psql's output; fails when a check fails.
run_check() {
	local hardening="$1"
	local name="card-tracker-autodelete-check-$$-${RANDOM}"

	"${engine}" run --detach --cpus=2 --env POSTGRES_PASSWORD=check --name "${name}" --rm postgres:17-alpine >/dev/null

	until "${engine}" exec "${name}" pg_isready --username=postgres >/dev/null 2>&1
	do
		sleep 1
	done

	"${engine}" exec "${name}" mkdir -p /check/supabase /check/tests
	"${engine}" cp "${v7}" "${name}:/check/supabase/store-hardening-v7.sql"

	for file in setup store store-orders store-sealed store-withdraw store-own-pictures store-featured store-blog store-bundles store-consignment store-order-stages store-consignment-delete
	do
		"${engine}" cp "supabase/${file}.sql" "${name}:/check/supabase/${file}.sql"
	done

	"${engine}" cp "${hardening}" "${name}:/check/supabase/store-hardening.sql"
	"${engine}" cp tests/store-address-autodelete-sql-check.sql "${name}:/check/tests/store-address-autodelete-sql-check.sql"

	local status=0

	"${engine}" exec "${name}" psql --quiet --tuples-only --username=postgres --file=/check/tests/store-address-autodelete-sql-check.sql || status=$?
	"${engine}" stop "${name}" >/dev/null

	return "${status}"
}

run_check supabase/store-hardening.sql

# mutation_check <label> <sed expression>: with the boundary moved, the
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
		echo "mutation check ${label}: the checks passed with the boundary moved" >&2
		exit 1
	fi

	if ! grep --quiet --extended-regexp "FAIL( \\(no error\\))?: ${label}" <<<"${output}"
	then
		echo "mutation check ${label}: failed, but not on ${label}:" >&2
		echo "${output}" | tail -n 5 >&2
		exit 1
	fi

	echo "store-address-autodelete: the mutation check failed on ${label}, as it should"
}

# 28 days: the order delivered 29 days ago loses its address too early.
mutation_check KEEP "s|o.delivered_at < now() - interval '30 days'|o.delivered_at < now() - interval '28 days'|"

# 32 days: the order delivered 31 days ago keeps its address too long.
mutation_check WIPE "s|o.delivered_at < now() - interval '30 days'|o.delivered_at < now() - interval '32 days'|"

# Without the ended orders: an expired or cancelled order keeps its address.
mutation_check ENDED "s|or o.status in ('expired', 'cancelled'));|or (o.status in ('expired', 'cancelled') and false));|"
