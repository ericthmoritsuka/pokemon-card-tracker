# Edit one copy: notes for the engineer

One sheet, `openEditSheet` (js/copy-sheet.js), stays the only editor. Save on close stays.

## What changes
- **Row** (js/catalog-views.js `editableRow`): the "›" chevron becomes the word **Edit** (link color, underlined). The whole row stays the button. Keep the `aria-label` starting with the row's words, and add "Edit" to it.
- **Which copy**: replaces the Change control (This copy / All N) and the `copy-which` select. One radio list: pocketed copies first (row order), then loose ones newest first, then **All N copies**. Opens on the pocket the row names (QA, 2026-11-20); with no pocket, on the newest. Extend `thisCopyChoices`; `targets()`, Remove, and Trade or sale read it as now.
  - Line 1: `Hoenn, page 4, pocket 2` or `Not in a binder`. Line 2: `Added 21 Dec` (year if not this one), `, the newest`.
  - Loose copies added the same day and otherwise equal are one line, `One of 3 not in a binder`. Over 5 lines: show 5, then `Show all N`.
- **Condition** then **Language**, right after Which copy. Condition sits above so the result panel never moves it.
  - Condition: 5 segments NM, LP, MP, HP, DMG; label reads `Condition: Near Mint`; full word as each `aria-label`. A copy with none set shows `Condition: Not set` and no segment picked. Clearing a condition stays in Select on My Cards.
  - Language: all 10 as chips, flag and `languageChip`, 5 per row, in js/languages.js order. Full name in the label and `aria-label`.
- **Sheet head** is sticky, so Close is always reachable. After a language tap, scroll the result panel into view.
- **Pocket sheet** (js/binders-view.js `openSheet`, and the list binder sheet near line 2742): first button **Edit this copy**, primary, opens `openEditSheet` with that one entry; closing returns to the binder. It needs `finishes`, `forSale`, `priceCopies`: move what the card page builds into a shared helper. js/spare-check-view.js already opens the sheet this way for one copy.
- **My Cards**: no change.

## Language result (new language not in `copyLanguageCodes(catalog)`)
Custom cards take any language, and Japanese to Korean stays on one record: no panel for either.
| State | When | Text and actions |
| :--- | :--- | :--- |
| Looking | at once; keep 92 px so little moves | `Looking for the Korean print…` |
| Found | `sure` | `Moves to <name>`, set, number, `Not this card` |
| Not sure | one card, not `sure` | `Is this your card?` one radio, `Not this card` |
| Several | up to 6 | `Which one is yours?` radios, `None of these` |
| None | none, or the lookup failed (then say `Could not look it up`) | `No Korean print found`, `Search`, `Add it by hand` |
| Offline | no signal | `No connection`; other fields still save |
| In an order | `listingStatus` is `reserved` | `In an unpaid HOTARU order`, `See the order` (Eric to confirm) |
- Western to Asian: `asianPrint(card, language)`. It is only ever `sure` for Japanese records, so Chinese always asks. It reads an English record: pass `{id, lang: 'en'}`.
- Asian to Western: `ensureTwin` / `twinState` (js/twins.js): `twin` is Found, `candidates` is Several. It misses `me06`, which has no Pokédex numbers; those go to Search.
- First check `print_of` and cards he owns that are already linked (`linkedPrint`).
- Search: js/card-search.js in the new language's catalog. By hand: `openCustomCardSheet` prefilled with name, set, language, `printOf`; it needs a new mode that patches this copy instead of adding one.
- Closed while Looking: other fields save now. A `sure` answer then moves the copy and shows the toast; else `Still Portuguese: no Korean card was picked.` Drop the answer if the copy changed meanwhile.
- Closed with nothing picked: same `Still Portuguese` toast, plus `The condition was saved.` if it was.

## The move (one save)
- Same entry id, so pocket, tray, collections, and trades follow. Start from `linkPatches` and `moveCardInfo`, the hand-made card link. Patch `card_id`, `catalog`, `language`, `language_source: 'manual'`, `fallback`; clear `name_local`, `set_name_local`, `number_local`, `set_code`, `print_of`, `price_manual`, `sale_price`, `for_sale`.
- Finish: reload the select for the new record; keep the same-named finish, else No finish set, and say so in the panel.
- Photos and notes belong to card and language. Call `moveCardInfo` pairs only when no other live copy is left on the old card in the old language. Do the same for a plain Portuguese to English change; today they stay behind.
- Star: if he already owns the target card, take its star state; else keep the copy's own.
- **Undo** must restore the old fields and the two `card_info` records. `moveCardInfo` cannot be undone today: have it return snapshots.
- List and automatic binders re-sort themselves; test a hand pick whose copy no longer fits its pocket.

## HOTARU
- Listed: `On HOTARU at R$ 12,00`, `It comes off HOTARU when you close this. The price was for the Portuguese card.` Hide the For sale fields while a move is pending. Call `withdrawListings`, name kits with `kitNamesFor`; offline, the listing guard queue sends it. Undo restores the price but not the listing: say `Publish changes in the Shop to list it again.`
- Trap: `store_sync` keeps the old picture when none is sent (`coalesce(excluded.image_path, l.image_path)`), and shop-view's `bare()` then counts it as having one. A moved copy relisted could show the old card's picture. Send or clear it.

## Toasts and sizes
- `Copy moved to <name> <number>, Korean. Still in Hoenn, page 4, pocket 2.` + link `Open card` + `Undo`, 8 s. HOTARU line added when it applies. No move: `Copy saved.` as now.
- Chips, segments, radio lines, buttons: 48 px. Small text buttons and Close: 44 px. `Open card` is a link inside the toast text, as existing toast links are. Chips fit at 360 px (about 61 px wide).
- Radio groups take arrow keys; the panel is `role="status"`; selected is fill plus the underline mark, never color alone.
