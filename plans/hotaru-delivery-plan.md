# Local Delivery by Bairro on HOTARU (store-hardening.sql version 7)

Eric, 2026-12-03: today every HOTARU order is handed over in person at work, free. He wants to also
deliver to a buyer's address in Recife, priced by bairro: each bairro belongs to a zone, and each
zone has a fee. The product decisions are made (section 1); section 9 lists what is still his to
choose before turning delivery on.

Status, 2026-12-03: built on branches, not released. Tracker branch `hotaru-delivery` (SQL, the
Shop's Orders, this plan); HOTARU branch `entrega-bairros` (checkout, Meus pedidos, admin's Entrega
tab), draft pull request. Nothing changes for buyers until the SQL has run **and** Eric turns on at
least one bairro.

Builds on: `place_order` as `store-hardening.sql` version 6 defines it (`request_id`, the H1
limits, kits); `store_settings` (`store-consignment.sql`, one row); `order_status`
(`store-bundles.sql`); the Shop's Orders tab and its stages (v119, v122); HOTARU's checkout in
`assets/catalogo.js` (`order`, `placeOrder`, `ORDER_ERRORS`).

## 1. Decisions (made)

1. **Zones, owner-editable.** One row per bairro: the bairro (unique, ignoring case, accents, and
   extra spaces), a zone label such as "Zona 1", a fee in centavos (0 or more), on or off, and a
   sort order. Visitors read only the bairro, zone, and fee of the rows that are on. Only the owner
   writes, through owner calls, as with every other store table.
1. **Delivery settings, owner-editable,** on the existing `store_settings` row: a note for the
   delivery days and times ("Entregas às terças e quintas, depois das 18h"), and an optional
   free-delivery amount in centavos (null: never free).
1. **Checkout.** A choice between "Retirar em mãos no trabalho (grátis)", the default and today's
   behaviour, and "Entrega no meu endereço". The address option shows **only when at least one zone
   is on**. The address form: bairro (a list of the zones that are on, each with its fee), rua,
   número, complemento (optional), ponto de referência (optional). The page shows the fee, the
   note, and the new total before the order is placed, the line "Seu bairro não está na lista?
   Ainda não entregamos aí.", and one line saying the Pix comes before the delivery.
1. **The server decides the fee.** `place_order` takes the delivery choice, checks the bairro
   against the zones that are on, works out the fee (free at or above the free-delivery amount, on
   the items' subtotal), stores the method, bairro, zone, fee, and address on the order, and adds
   the fee to the total the Pix charges. A fee sent by the page is ignored. A call without the
   delivery argument (every page cached before this) is a free hand-off, as before.
1. **Privacy (LGPD).** Only the owner reads an address: never a visitor, never a public page, and
   not the buyer's Meus pedidos, which shows neither name nor phone today and so shows no address
   either (it shows the method and the fee). The browser does not keep the address after the order
   closes. The Shop has **Delete address** on an order that is over, and the server deletes a
   delivered order's address by itself 30 days after delivery, and an expired or cancelled order's
   right away (decision 1a). No delivery origin is stored
   anywhere: the route link lets Maps start from the phone's own location, and Eric's home address
   appears nowhere in code, SQL, plans, tests, or commits.
1. **1a. Automatic deletion (Eric, 2026-12-04; store-hardening.sql version 8).** 30 days after an
   order is Delivered, `private.forget_delivered_addresses()` nulls exactly what Delete address
   nulls (street, number, complement, reference), sets `delivery_address_deleted_at`, and sets
   `delivery_address_deleted_auto = true`. Bairro, zone, and fee stay. The clock is
   `store_orders.delivered_at`, which `mark_delivered` sets once and nothing clears. An order that
   expires or is cancelled will never be delivered, so its address goes at once, the same way (Eric,
   2026-12-04, review of version 8). Pending and paid-but-undelivered orders keep theirs. No
   pg_cron: it runs lazily, like expiry, from `private.release_expired()` (every public call:
   `place_order`, `order_status`, and the others that already call it; it also covers the orders it
   expires), from `cancel_order`, and from `store_order_deliveries` (the Shop's Orders tab), over a
   partial index of the addresses still kept. The Shop reads "Address kept until <date>" under a delivered address and "Address deleted
   automatically 30 days after delivery" once the server has deleted it ("Address deleted" after
   a manual delete). An expired or cancelled order is on neither of the Shop's lists, so that label
   is never shown for one.
1. **Where zones are edited: HOTARU's `admin.html`, a new Entrega tab.** That is where Eric already
   manages what the store shows (sealed products, featured, blog); the tracker's Shop handles cards,
   kits, consignment, and orders. The Shop reads deliveries but does not edit zones.
1. **The Shop's Orders** show "Delivery · Boa Vista (Zona 1) · R$ 8,00", the address lines, and
   Open route; hand-off orders look as today; totals include the fee, and so do the new-order
   alerts, which already read the order's total.

## 2. Data Model (store-hardening.sql, version 7 section)

| Object | What |
| --- | --- |
| `private.bairro_key(text)` | Trim, fold spaces, lowercase, drop accents (`translate`, so no `unaccent` extension is needed). Immutable, for the unique index |
| `public.store_delivery_zones` | `id`, `bairro` (1 to 60), `zone` (1 to 30), `fee_cents` (0 to 100000), `active`, `sort_order`, `updated_at`; unique index on `bairro_key(bairro)`; RLS on, owner reads, no writes but through the calls |
| `store_settings` | `+ delivery_note` (up to 300), `+ delivery_free_above_cents` (null, or 1 to 10000000) |
| `store_orders` | `+ delivery_method` (`handoff` default, or `address`), `delivery_bairro`, `delivery_zone`, `delivery_fee_cents` (default 0), `delivery_street`, `delivery_number`, `delivery_complement`, `delivery_reference`, `delivery_address_deleted_at` |

The bairro, zone, and fee are copied onto the order at checkout, so editing or deleting a zone
never changes a past order. `store_orders` keeps its owner-only RLS, so the address columns are
owner-only with it.

## 3. Calls

| Call | Who | What |
| --- | --- | --- |
| `store_delivery()` | anyone | `{zones: [{bairro, zone, fee_cents}], note, free_above_cents}`, zones that are on only, in order |
| `store_delivery_admin()` | owner | Every zone with `id`, `active`, `sort_order`, and the settings |
| `save_delivery_zone(zone jsonb)` | owner | Adds (no `id`, goes last) or changes a zone; refuses a repeated bairro, an empty bairro or zone, a fee out of range |
| `delete_delivery_zone(zone_id uuid)` | owner | Deletes it; past orders keep their copy |
| `reorder_delivery_zones(ids uuid[])` | owner | The named zones first, in that order |
| `save_delivery_settings(settings jsonb)` | owner | `{note, free_above_cents}` |
| `store_order_deliveries(codes text[])` | owner | `{code: {method, bairro, zone, fee_cents, street, number, complement, reference, address_deleted_at}}` for the address orders named. Its own call rather than fields on `store_orders_open` and `store_orders_delivered`, which older scripts write again (the reason `store-order-stages.sql` gives) |
| `forget_order_address(order_code text)` | owner | Delete address: nulls street, number, complement, and reference, keeps bairro, zone, and fee; refused while the order is open (pending, or paid and not delivered) |
| `store_orders_open()`, `store_orders_delivered(days)` | owner | Replaced in version 8 to add `delivery_fee_cents` per order, so the logged sale leaves the fee out even when `store_order_deliveries` fails; older clients ignore it |
| `order_status(tokens uuid[])` | anyone with a token | Replaced to add `delivery_method` and `delivery_fee`; no address |

### place_order

`place_order(items, buyer_name, buyer_phone, buyer_note, bundles, request_id, delivery jsonb
default null)`. The six-argument function is dropped, so PostgREST finds this one for a call that
sends no `delivery`. `delivery` is `{method: 'handoff' | 'address', bairro, street, number,
complement, reference}`.

- Null, or `handoff`: the hand-off, fee 0, no address stored.
- `address`: the bairro must match a zone that is on (by `bairro_key`); street (1 to 120) and
  number (1 to 20) are required; complement up to 80, reference up to 120. All checked before
  anything is reserved.
- The fee is the zone's `fee_cents`, or 0 when the items' subtotal reaches
  `delivery_free_above_cents`. The order's `total` is items plus fee, which is what the Pix
  charges and what the Shop shows. The return gains `delivery_fee`; a `request_id` retry returns
  the stored total and fee.
- New errors, all 22023, each mapped to Portuguese in HOTARU's `ORDER_ERRORS`: `We do not deliver
  to this bairro yet.`, `Type the street of up to 120 characters.`, `Type the house number of up
  to 20 characters.`, `The complement holds up to 80 characters.`, `The reference point holds up
  to 120 characters.`, `Choose hand-off or delivery.`

`store_verify()` now checks the seven-argument `place_order` (and that the six-argument one is
gone) and that `order_status` says the fee. `store_hardening_version()` is 7.

## 4. Screens

**HOTARU, `pedido.html`.** Under the observation field, a fieldset "Entrega" with the two choices,
hidden until `store_delivery` lists a zone (and on any error, so the page works before the SQL).
Choosing the address shows the note, "Entrega grátis em pedidos a partir de R$ X em itens." when
set, the bairro list ("Boa Vista · Zona 1 · R$ 8,00"), the out-of-area line, the address fields,
and the Pix line. The total reads "Itens: R$ 30,00 (1 carta) · Entrega: R$ 8,00 · Total: R$ 38,00"
(or "Entrega: grátis"). Missing bairro, street, or number is said before anything is sent. A
hand-off sends no `delivery` at all, exactly as before, so it works against a database without
version 7. The checkout attempt key includes the bairro, so a retry after changing it is a new
attempt. The confirmation and Meus pedidos add "Entrega no seu endereço: R$ 8,00, já no total.".
The privacy line now names the address too.

**HOTARU, `admin.html`, Entrega tab.** The zones with zone, fee, and state; Novo bairro, Editar,
Ligar/Desligar, ↑/↓, Excluir (asks first); and a form for the note and the free-delivery amount.
"Nenhum bairro ligado: o carrinho não oferece entrega" when none is on.

**Tracker, Shop Orders** (`js/order-delivery.js`, pure; `js/shop-delivery.js`, the block; hooks
in `js/shop-view.js`; `withDeliveries` and `forgetAddress` in `js/store-orders.js`). An address
order shows the delivery line, the address lines, and Open route
(`https://www.google.com/maps/dir/?api=1&destination=<"rua, número, bairro, Recife - PE",
URL-encoded>`, no origin). A delivered address order also has Delete address, asked once more
inline; afterwards it reads "Address deleted" and the route is gone. Without the SQL, the call
fails quietly and orders look as today. The Shop's English labels ("Delivery", "Open route",
"Delete address") follow the tracker's English UI.

**Payment received and the sale in Trades.** The total asked about includes the fee. The sale
logged in Trades is the cards' price, without the fee (`saleFields` in `js/shop.js`), because the
fee is not what the cards sold for.

## 5. Rollout Order

1. Merge the tracker branch's SQL; Eric runs `supabase/store-hardening.sql` (whole file, SQL
   Editor). It ends with "store ok"; `select private.store_hardening_version();` says 7. Safe with
   the live HOTARU: old pages send no `delivery` and get the hand-off.
1. Optional: Eric runs `supabase/oneoff/delivery-zones-suggested.sql` once, which adds the
   suggested bairros **off**.
1. Release the tracker (Shop Orders). The release commit adds `js/order-delivery.js` and
   `js/shop-delivery.js` to `sw.js`'s precache.
1. Merge the HOTARU pull request. Still nothing visible to buyers: no zone is on.
1. Eric edits the zones and the note in admin's Entrega tab and turns on the bairros he wants.
   From that moment the cart offers delivery.

## 6. Tests

- SQL, `tests/store-delivery-sql-check.sh` (Postgres 17 container): every store script, the
  hardening twice; anon reads only active zones and only bairro, zone, fee; anon and non-owners
  cannot read the zones table, addresses, or the owner calls, and cannot write zones; a repeated
  bairro (accents, case, spaces) is refused; the old five- and six-argument calls still work as a
  free hand-off; the fee comes from the server whatever the page sends; inactive and unknown
  bairros are refused and reserve nothing; free delivery applies at the amount; a retry returns the
  same fee; `order_status` carries no address; Delete address nulls the lines and keeps the fee,
  refused while open; an older script is caught by `store_verify` and the recovery brings it back;
  the suggested seed goes in off. Mutation checks: fee left out of the total, free delivery never
  applied, inactive bairro accepted; each makes the checks fail.
- `tests/store-hardening-sql-check.sh` updated for version 7 and the seven-argument `place_order`.
- Tracker: `tests/order-delivery.test.mjs` (line, address lines, route encoding, hand-off, sale
  without the fee); `tests/shop-orders-browser.test.mjs` (address order block, total with fee,
  Payment received with fee, alert total with fee, hand-off unchanged, no SQL yet, Delete address).
- HOTARU: `tests/delivery-check.mjs` (hidden with no `store_delivery` and with zero zones; shown
  with zones; fee and total; free amount; out-of-area line; validation; payload without a fee;
  confirmation and Meus pedidos; errors in Portuguese) and `tests/admin-delivery-check.mjs` (the
  Entrega tab).

## 7. What This Does Not Do

- No distance or map lookup: the fee is the bairro's zone, nothing more.
- No delivery scheduling: the note tells buyers the days and times, and Eric arranges the rest by
  phone, as today.

## 8. Files

Tracker: `supabase/store-hardening.sql`, `supabase/oneoff/delivery-zones-suggested.sql`,
`js/order-delivery.js`, `js/shop-delivery.js`, `js/store-orders.js`, `js/shop-view.js`,
`js/shop.js`, `css/shop.css`, the tests above. HOTARU: `assets/catalogo.js`, `assets/admin.js`,
`assets/style.css`, `build.py` and the pages it writes, `README.md`, the tests above.

## 9. Eric Decisions Still Open

**1. Which bairros, zones, and fees.** A SUGGESTION to start from, for Eric to edit, grouped by
rough road distance from the Paço Alfândega in Bairro do Recife (a public landmark). The fees are
placeholders. `supabase/oneoff/delivery-zones-suggested.sql` inserts exactly this list, every row
**off**, so nothing shows until he turns rows on in the Entrega tab.

| Zone (suggested) | Distance (rough) | Fee (placeholder) | Bairros |
| --- | --- | --- | --- |
| Zona 1 | up to about 3 km | R$ 8,00 | Recife, Santo Antônio, São José, Boa Vista, Santo Amaro, Soledade, Coelhos, Cabanga, Ilha do Leite, Paissandu |
| Zona 2 | about 3 to 6 km | R$ 12,00 | Derby, Graças, Espinheiro, Aflitos, Madalena, Torre, Ilha do Retiro, Encruzilhada, Rosarinho, Campo Grande, Afogados, Pina |
| Zona 3 | about 6 to 9 km | R$ 18,00 | Boa Viagem, Imbiribeira, Jaqueira, Parnamirim, Tamarineira, Casa Forte, Casa Amarela, Poço, Arruda, Cordeiro, Zumbi |

**2. The delivery days text.** Shown to buyers who pick delivery. Example: "Entregas às terças e
quintas, depois das 18h". Empty shows nothing.

**3. Free delivery from what amount?** On the items' subtotal, fee excluded. Example: R$ 100,00.
Empty means never free.

**4. Address retention.** Decided 2026-12-04: deleted automatically 30 days after Delivered, and
at once when the order expires or is cancelled (decision 1a, version 8). Tested by `tests/store-address-autodelete-sql-check.sh`, which also
upgrades a version 7 database.

**Steps for Eric:** run `store-hardening.sql`; optionally run the suggested seed; edit the zones,
note, and free amount in admin's Entrega tab; turn on the bairros he delivers to.
