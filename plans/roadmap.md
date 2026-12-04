# Roadmap and Handoff

Written 2026-10-01 at the end of a long build day and updated 2026-10-02 after versions 15 to 21 and the whole-app audit,
so the next session can continue without the old conversation. Read this first, then `CHANGELOG.md` (what is live and when) and `DESIGN.md`
(requirements and decisions, with their reasons). `plans/design-review.md` is the approved UI
spec; `plans/product-plan.md` and `plans/ux-plan.md` are the earlier plans.

## State Right Now (2026-11-19)

- **Live:** v82 (master `cf50c4f`). `CHANGELOG.md` lists every release with its commit and is the
  record of what is live; this file no longer repeats it.
- **Ready, not published:** v83 on branch `scan-local-lookups` (`60743f6`): Stats, Share a card or
  a binder page as a picture, Print placeholders, forgiving search, and binder page numbers read
  from each card cut to its edges, plus three fixes from a review of those. It waits on Eric's
  phone check of the binder page scan's memory (the 7680-pixel copy holds about 106 MB on his
  photos), then the merge to master and a `CHANGELOG.md` entry with the master commit.
- **The sections below are history.** Everything they list as built on a branch or still to check
  on the phone has shipped (`scan-trade`, `holder-retry`, `design-polish`, `eric-decisions`), and
  so have the Backlog's trades and sales log (`js/moves-view.js`), the offer to delete photos once
  the catalog has an image (`js/photo-cleanup.js`), and card search in the Sets tab
  (`js/card-search.js`). Import "Match this file" was dropped (Eric, 2026-11-19): Start over with
  this file (`DESIGN.md` section 7) covers the same full rescan.
- **Left open on purpose:** the tombstone purge, about 12 hand-rolled `localStorage` readers, and
  `sync.js` `stampMs` (all left in v75); finding 6 of the v82 review (a catalog that cannot be
  reached offers "not listed" finishes), because Japanese cards without variants look the same.
- **Known scanner gaps:** TCGdex has no pictures for McDonald's Collection 2021 (0 of 25, checked
  2026-11-19), so its cards cannot join the picture index; a photo of one's own (photo prints) is
  the way in. On Eric's page photos its Charmander (9/25) was read, sure, as Burning Shadows
  `sm3-18`: the right name, the wrong print.
- **Suites:** each file under its own `timeout 900`. With the Playwright under How We Work (1.63),
  `scan-frames-browser`'s "a card held too far away" fails on that Chromium even on v82; it passes
  on Playwright 1.55.1.
- **A family member's name-and-password account:** confirmed working on 2026-10-06: the
  dashboard accepted the `.invalid` address, a password reset with `supabase/reset-password.sql`
  worked, and the member signed in on v30.
- **Supabase is fully set up:** `setup.sql`, `realtime.sql`, and `photos.sql` have all been run
  (checked: realtime ready, photo bucket and its four policies present). Sign-ups are closed,
  Google sign-in works, Eric is the owner, and two family members are invited.
- **History, scanner v17 (2026-10-02):** (`b7a6145` for v15, `c2e76d2` for v17): parallel reads of name, HP,
  attack, number, total, label, and copyright; a name route; an artwork tiebreak; slant
  correction; edges that must close at the card's bottom corners (so screen UI and headings stay
  out); auto capture when the card fills the guide's height; nothing preselected unless sure or
  a lead, with the search prefilled otherwise. Benchmark: 195 of 240 right card first (81%; v15
  measured the same way was 192, and its quoted 74% came from a run before it was finished). The
  benchmark scripts are not in the repo: they were in `/tmp/scan-bench` (`run.mjs`, `bench.js`,
  `summarize.py`, run as `REPO=<tree> node run.mjs --noold`) and are lost if `/tmp` is cleared (still there on 2026-10-02).
  The Weedle photo (`/home/me/Downloads/20261001_152008.jpg`, never copy it into the repo) is a
  sure `me04-001` at both framings; capture to result at 4x CPU throttling is 1.1 to 2.3 s warm
  and up to 2.6 s for the first auto capture, near the 2 s target, and throttling does not fully
  reach the OCR workers, so a real phone may be slower. Ideas from the v15 author: measure on the real phone
  (the scanner logs per-read timings); smaller crops or matching as soon as the number reads;
  name lists for translated Pokémon names (Portuguese Paradox Pokémon, French, German, trainers);
  a "read a photo from the gallery" option, since that is how Eric tested.

## Next Steps, in Order

Steps 1 to 4 of the 2026-10-01 list are done: the scanner (v15, fixed in v17), binder spreads
(v18), every card of a Pokémon (v19), and international twins (v20). Loose ends they left, for
the audit below to confirm or drop:

- **Scanner:** Eric's real-card test, then the ideas above. Known gaps: a card filling 100% of the
  guide's height at a strong slant cut at the weakness row (done 2026-11-05 on branch `slant-cut`,
  DESIGN.md section 6); perfectly regular vertical
  stripes still pass the presence check. Worth committing the benchmark into `lab/` (it uses
  TCGdex images only) so it survives `/tmp` being cleared.
- **Binders (v18):** the binder screen's action buttons no longer stick (they covered the
  spread); new binders default to 40 pages; old `binders/<id>/<page>` links open the spread
  holding that page; another phone keeps a deleted binder's cover in its local cache. Done in
  v22 (checked 2026-11-06): the empty-binder hint says "Tap a page, then a pocket" upright and
  "Tap a pocket" sideways (`0731f45`, tests/shell.test.mjs), and held sideways the spread is
  sized to stay clear of the raised Scan button (`97f9def`; at 740 x 360, 780 x 360, 844 x 390,
  and 915 x 412 the book ends 3 to 4 px above the disc).
- **Every card of a Pokémon (v19):** a list with no `languages` field shows "All" and counts any
  language. Done (checked 2026-11-06): Edit offers "Any language", which removes the field
  (v22, `ba990c6`, tests/checklists.test.mjs), and ticking every box saves the same way
  (`3bec825`, js/languages.js `listLanguagesToSave`). On an "All" list the first visit to a
  Pokémon makes four Asian catalog requests plus one per Japanese or Korean set with that
  Pokémon, cached afterwards. Owned rows no longer expand inline; the row links to the Pokémon's
  screen instead.
- **Twins (v20):** Ver na Liga on a Japanese Trainer now builds its link from the twin's English
  name; check against Liga's Japanese pages that this is right. Set detail tiles do not use twins.
  No test opens a family member's cards with Japanese entries. Twins and the Pokémon screen each
  fetch and cache their own TCGdex set list (twins also asks for card counts): one shared list
  would do. Japanese `M6` (Storm Emerald) has
  no English counterpart yet, so most of Eric's Korean cards stay unmatched until it appears; the
  weekly recheck fills them in later.

1. **Whole-app audit**, report only: a staff software engineer (bugs, sync and merge, offline and
   the service worker, Supabase RLS and storage policies, unsafe HTML, performance with 1,600+
   cards, duplication between parallel-built modules, dead code, test gaps) writing
   `plans/audit-engineering.md`, and a senior QA tester who collects cards (every flow end to
   end at phone sizes, offline, family, prices, themes, scanner with the Weedle photo, attempts
   to break things, accessibility) writing `plans/audit-qa.md`. Merge into one prioritized list
   for Eric, then fix in blocks. **Report delivered 2026-10-02; Eric chose to fix the whole list. v22 shipped blocks A, B
   (the v22 half of the sync plan), D, E, and G; the rest is listed under "Status" in
   `plans/audit.md`.**
   The prioritized list with severity, effort, and fix blocks A to J is `plans/audit.md`; the two
   audits are `plans/audit-engineering.md` and `plans/audit-qa.md`, `plans/audit-verify.md`
   re-checks the engineering findings, and `plans/sync-merge-plan.md` designs the sync block.
   Screenshots stay outside the repo in `~/dev/projects/card-tracker-audit-2026-10-02/`.
2. **Remaining pieces for a complete first version:** Add to wishlist on card detail (the export
   `addToWishlist` exists); a Trade view (spares per card and language; none exists yet, and the
   stats bar should go on it); removing or trading away a copy; CSV re-import (strip the `="..."`
   wrapper the export writes around numbers); condition at scan; adding Eric's 16 unmatched cards
   by hand (5 Asian with no catalog records, 7 `MEE` cards numbered past 8, 4 letter-numbered
   energies); design-review polish (counts on All, Owned, Missing; family mode still shows your
   own rings and "Your copies"; truncated selects on My Cards; `css/binders.css` and
   `css/wishlist.css` onto the design tokens; the unused `.wl-badge-on`); README still describes
   the old Menu.
3. **Later, not scheduled:** image-first recognition is done (v24). Kept by Eric on 2026-10-09:
   where each card is stored (a storage field per copy, from "purchase details"), and Korean and
   Japanese script detection for the scanner (vendor `jpn` and `kor` models).
   - **Deprioritized (Eric, 2026-10-09):** Michi art in binders, pack openings, price paid, and
     graded cards (below).
   - **Done in v30:** the big Liga value box (`statsBar` in js/price-view.js: Total, Average,
     Highest, Lowest) still sits inline on a checklist (js/checklists-view.js), a set page
     (js/catalog-views.js), and a binder (js/binders-view.js). Eric dislikes the big box
     (2026-10-06). Swap it for the small Value button and sheet My Cards uses
     (js/value-sheet.js); check it in Chrome at phone width first.
   - **Backlog, not soon:** graded cards (grader, grade, certificate, hand-entered value). Eric
     sees no near demand (2026-10-05); the fields stay reserved in DESIGN.md section 4.
4. **Binder from a list (Eric, 2026-10-05; replaces "a checklist lays out a binder"):** done in v34 (`js/binder-rules.js`, DESIGN.md Binders). pick
   the cards (a checklist, a collection, or a filter such as region, set, type, language), an
   order (Pokédex number, set and number, name, release), and a pocket size; the app makes the
   binder and works out the pages. Each pocket stands for a Pokémon (or card), not one copy:
   it shows a default (the most valuable or rarest copy), carries a count mark when there are
   more, and tapping it opens a sheet of every owned copy as pictures to pick from. A Pokémon
   not owned shows a faded placeholder with Add to wishlist. Choices stick: Refresh fills new
   pockets and updates only defaults never picked by hand. A generated binder is a view, so a
   card can also sit in another binder. Medium: binders, spreads, the filter bar, checklists,
   and collections already exist.
5. **Liga link rules (from Eric's 76-card Liga lookup, 2026-10-05):** done in v30, and the
   manual price's finish and language in v31. Fixed in js/liga.js and
   DESIGN.md "Liga's query pattern", with tests:
   - Generations Radiant Collection uses the main set's total: `Swirlix (RC19/83)`, not
     `RC19/RC32`, so the GG/TG rule does not extend to RC.
   - SVP promos use the infinity sign: `Dondozo (012/∞)`. XY promos keep the promo number
     alone (`Celebi (XY111)`), and SWSH050 still works.
   - McDonald's 2023 pads both sides: `Cetitan (005/015)`, though TCGdex gives 5 and 15.
   - When the card number is zero-padded, pad the total to the same width:
     `Dachsbun (039/091)`, not `/91`.
   - A name-only search lists every print with its number form, a fallback when the exact
     query misses.
   - To weigh: a manual Liga price should say its finish and language (Liga averages are per
     finish, and PT and EN share one page with different prices); Reverse and Shattered Holo
     are separate prints; show "no PT listing", never zero.
6. **Reorder and undo on Lists and Binders (Eric, 2026-10-06):** reorder and delete Undo done in v33 (`js/reorder.js`, DESIGN.md "Order and Undo on Lists and Binders"). drag and drop to reorder
   checklists, goals, collections, and binders (with a keyboard and screen-reader way too, such
   as Move up and Move down). Today a new list always lands at the bottom, so Eric had to delete
   and recreate every region list to fix one. Also Undo on a toast for list changes, as copies
   already have. The tap was the "missing" mark on a checklist row, which ticks a Pokémon by
   hand. Eric finds the hand tick odd ("trust me, I have it" with no card to show): drop it, or
   at least make a missing row open the Pokémon's cards like an owned row and move "Mark as
   owned without a card" behind a labeled action with Undo. Eric chose to drop it
   (2026-10-06), in v30: a missing row opens the Pokémon's cards, no new hand ticks, and old
   hand ticks stop counting but stay in the document for older clients' sync.
7. **Remove a card from a rule collection (Eric, 2026-10-06):** done in v33. an automatic collection (a rule
   such as the Star preset) should let a card be taken out by hand. Store the exclusions with
   the collection (copy ids it leaves out, merged like `card_ids`); the rule keeps adding new
   matches. Untick it in the card's Add to collection sheet, and show "N left out" on the
   collection with a way to put them back. Today the sheet lists a rule collection as read only.
8. **What's new, with the version (Eric, 2026-10-06):** done in v31 (js/whats-new.js). After Reload brings a new version, a
   short sheet "What's new in vN" shows once, with three or four plain bullets. Profile ends with
   "Card Tracker vN · What's new", which lists recent versions. The text lives in a small module
   shipped with the app (works offline), written in friendly words at each release, not
   CHANGELOG.md. The version comes from the active service worker's cache name
   (`card-tracker-shell-<VERSION>`); when a newer worker waits, say "vN+1 ready" with Reload.
   Small; ride along with the next release.
9. **Family view (Eric, 2026-10-05):** both done in v30.
10. **Block H, shared modules (`plans/audit.md`):** wave 1 is in v31: one TCGdex module
    (`js/tcgdex.js`, E-29), one IndexedDB helper (`js/idb.js`, E-30), `js/format.js` (part of
    E-34), design tokens for binders, wishlist, and corner handles (E-35), dead exports and the
    `lab/js/ocr.js` precache gone (E-36), TCGdex fixtures for the tests (E-38), and the camera,
    pipeline, match, and rectify code moved to `js/vision/` (E-33). Also in v31: Q-19 (no-card
    frames dropped, Move closer), Q-20 (no repeat add for 10 s), Q-30, Q-38, and the clock warning.
    **Wave 2, done in v38:** the single language table (E-31, which also fixes E-05
    and E-12, and unblocks the list-languages decision; a Portuguese UI is not wanted, Eric 2026-10-09). Checked
    against the code on 2026-11-18 and finished in v75 (`plans/audit.md` Status has the list):
    the shared helpers, the TCGdex fetches, the tests' exchange rates, and the `lab/README.md`
    paths. Left on purpose: purging old tombstones, and the hand-rolled localStorage readers.
   - **Want on a member's card:** a member's card page hides Want with every other edit
     button (`wishControl` returns null when `readOnly`), yet it writes only to the viewer's
     own wishlist. Show it there, default the language to the member's copy, and say "N has
     2 spare" when they hold extras.
   - **Optional: their wishlist one tap closer.** The lens already follows Cards, Binders, and
     Lists, so a member's wishlist is Lists, then Wishlist. A Wishlist link in the heading of
     their Cards page, like the Spares link on yours, would save the step.

## Scanner Feedback (Eric, 2026-10-09): built in v35, to check on the real phone

v35 was never tried on the phone (Eric's second session ran v34). v36 rebuilt holder scanning against Eric's two videos and 96 logged crops (`lab/holder/README.md`). Next: Eric's session on v36 with Record on, then `lab/holder/replay-log.mjs` on that log. Unmeasured: speed on his phone (the full-resolution grab is still on the main thread).

- **Review flow for cards that need a look:** today Review opens one card, then Done, then Review
  again. After Done on one, the next card needing a look should open by itself, until none are
  left, with a clear way to stop part way (the rest stay marked in the tray).
- **Phone holder (a 3D-printed stand from TCG Box; cards are dropped under a fixed phone):** auto
  capture sometimes waited too long (the shutter was needed) and sometimes fired too early, taking
  part of a falling card. Ideas: a holder mode that knows the phone is still, waits for the drop's
  motion to stop for a short settle time, requires the card's four edges inside the frame, and
  treats a new card landing on the last one as a new capture. Eric is recording a scan log with
  the holder to measure it.

## Next (from Eric's v38 phone log, 2026-10-15): built in v40, to check on the phone

- **"New card" means "new picture" (Eric, 2026-10-16), both modes:** after a disturbance (motion
  burst) settles, compare the card region's fingerprint with the last card's instead of judging by
  the outline or the coarse grey difference (60 of 90 different consecutive cards differ by 20 or
  less there). Different art = new card, even on the same spot. An identical print after a real
  disturbance asks "Same card as the last one: Add a copy / Mistake" instead of being skipped.
  Hand-held: the hand removing the top card of a pile is a disturbance that re-arms auto capture,
  so Eric's pile method (scan the top card, take it off, scan the next) works.
- **Automatic holder mode, careful (Eric, 2026-10-16, option 2 of 3):** switch to holder mode after
  about 2 s of the phone still (DeviceMotion: no hand tremor) and a steady picture; back to hand-held
  on a deliberate movement (picking the phone up). Never switch during a capture or read; a card
  falling into the box is a drop, not a pickup. A small label shows "Holder (auto)"; the Holder
  switch overrides it. The scan log records each switch.
- A real drop was skipped as "moved" (js/scan/drop.js MOVED_PART), leaving the scanner idle for
  75 s; keep before and after views for skipped drops (view.js logSkipped) and tune the rule on them.
- Log whether each picture ran in the worker, and give worker jobs a timeout that falls back to the
  main thread (identify.js), so a dead worker cannot hang a read.
- Cap or delay background label checks while text reads are queued (OCR waits stacked to 17 s).
- Embedding experiment (lab/embedding/RESULTS.md): not adopted. Widen the hash's shifts and scales
  first, re-measure; MobileCLIP2-S0 (45.6 MB, Apple licence to check) only as a second lookup when
  the hash is unsure, if still needed.
- Tombstone purge: designed in DESIGN.md section 8, not built (card tombstones must stay for
  re-imports; a cut-over would ask every phone to update).

## Photos (Eric, 2026-10-16)

- **Done in v46: Shared family photos:** when a card has no official image, no twin, and no photo of your own,
  show a family member's photo of the same card (same language first), with "Photo by <name>".
  Storage already lets the group read each other's photos (supabase/photos.sql "read own and
  group"); no new SQL. Each document keeps a small list of which cards have photos, so phones fetch
  only that list from the family. Small to medium.
- **Done in v41: smarter corners when adding a photo:** js/photos/detect.js still uses the older finder; point it
  at the scanner's card finder (findCard, rectify, the pile and tilt handling) and keep the corner
  editor (Eric: "the corner edit function is marvelous"). Small. Test case: a silver-bordered card
  on a silver or grey background, where the outer edge barely shows; use the 63:88 shape and the
  inner edges (art box, border's inner line) to place the corners. Tip to show: a contrasting surface.
  **Snapping (Eric, 2026-10-16):** while a corner handle is dragged in the editor (js/corners.js),
  it snaps to a detected corner point (strong edge meeting, near the 63:88 shape) within a short
  radius, with a light buzz; dragging further releases it; arrow keys never snap.

## Next small builds (Eric, 2026-10-16)

- **Done in v42: rotate in the binder cover editor** (js/binder-cover.js), like the photo editor's Rotate button
  (js/photos/editor.js, geometry.js rotateCorners). Tiny.
- **Done in v42: snap on/off:** a "Snap" toggle in the corner editor (js/corners.js), remembered locally; also
  only snap to points that look like real card corners. Eric: it sometimes snaps to the wrong place.
- **Done in v42: fill a binder from a box or a list:** in Add cards to the tray, a "From" choice listing Stored in
  places (Eric keeps cards in boxes by region or type) and lists (checklists, collections, goals);
  only that source's cards show, pick them, add to the tray. Small.
- **Done in v45 (released in v46): search focus in the pocket's card chooser (the + in a binder):** on a computer (pointer: fine)
  focus "Search your cards" at once; on a phone keep the keyboard closed with the search at the top,
  optionally focusing it when the last pick was made by typing. Tiny.
- **Done in v46: Drag between pockets** (asked 2026-10-16; optional item in the v42 agent): long press, move to an
  empty pocket or swap, Undo, "Move to pocket..." for keyboards.
- **Done in v46: Bigger binder on computers and tablets (Eric, 2026-10-16: "looks small compared to the whole
  screen"):** first look at it in Chrome at desktop and tablet sizes; then let the spread scale to
  the available width and height on wide screens (keeping its proportions), with zoom buttons (and
  pinch on tablets) remembered locally. Phones unchanged.
- **Done in v46: One tile per card in the pickers (Eric, 2026-10-16):** the pocket's card chooser, Add cards to
  the tray, and other pick-a-card lists group identical copies (same card, language, finish) into one
  tile with a xN badge; a tap places one unplaced copy, again for the next; the tray picker can take
  a number. Copies differing in language or finish stay separate. Small.
- **Done in v43: binder pickers search like My Cards (Eric, 2026-10-16):** js/binders-view.js tray and owned
  pickers match only the printed name, set, number, and id (`matches`), so "aerodactyl" misses a
  Japanese Aerodactyl; reuse My Cards' search text (English name, original, reading, localizations;
  cards-view.js searchOf / filter-bar.js searchTextOf). Do it with the one-tile change. Tiny.
- **Done in v46: Filters in the binder pickers (Eric, 2026-10-16):** a Filters button in Add cards to the tray and
  the pocket chooser opening the same sheet as My Cards (js/filter-bar.js: region, Pokedex range,
  type, set, language, rarity, price), plus a new Artist filter; combines with From (box or list)
  and search; active chips with clear. Not nested dropdowns (fiddly on phones). Do with the other
  picker items. Small to medium.
  Also "Clear all" (js/filter-bar.js shows it only with 2+ active filters): show it whenever any
  filter, search, or From is active, and make it clear the search and From too, everywhere filters
  appear (Eric, 2026-10-16).
- **Built 2026-11-06 on branch `picker-sort`: Sort in the binder pickers (Eric, 2026-11-06: "My binders are
  all region-related"):** the pocket's card chooser and Add cards to the tray sort by Pokédex number
  (the first time), Set (oldest set first, then the number), or Name; the last one picked is kept on
  the phone for both. DESIGN.md section 11, Filters and Sorting. Small.
- **Built 2026-11-06 on branch `picker-sort`: a binder's worth under its name (Eric, 2026-11-06):** a line
  in the link color with a chevron, "~R$ 4.952 in value" (", partly priced" when some copies have
  none; "Value" when none is priced), that opens the Value sheet; no boxed button. The sheet's own
  sum, updated as pockets and prices change. DESIGN.md section 10. Sets and checklists keep their
  button. Small.
- **Built 2026-11-06 on branch `binder-view-layout`: a card out of its pocket (Eric, 2026-11-06: "as if I
  was taking it out of the slot and looking at it in real life"):** a tap on a filled pocket lifts the
  card out, large over the dimmed binder, with the inspection viewer's zoom, and Details (the old
  sheet), To the tray, Move, and Card page; a tap outside, a swipe down, Escape, or Back put it back.
  Placing from the tray or a card in hand is unchanged. `js/pocket-viewer.js`, DESIGN.md section 11.
  Small to medium.
- **Built 2026-11-06 on branch `binder-view-layout`: Lay out from a list (Eric, 2026-11-06: "if I put the
  Johto list and select a binder for it, it should imagine I'm adding the Pokémon from Johto in
  order"):** a hand-made binder takes a checklist's Pokémon as placeholders in its empty pockets after
  the last one in use (or from page 1), skipping Pokémon it has, with a preview, pages offered for
  what does not fit, owned copies filled in, and Undo. A Pokémon's placeholder is a `want` with no
  card and a `dex`, which v47 to v61 keep. `js/binder-layout.js`, DESIGN.md section 11. Medium. To
  check with Eric: an older phone's Open card on such a pocket opens an empty card page.
- **Built 2026-11-06 on branch `binder-shift`: Remove from this binder and Move to... in every binder (Eric,
  2026-11-06: "I should be able to remove cards in binders (even automatic ones) and the app should give
  me the choice to keep it as it is or shift the cards"; his Unova binder from a list starts with
  Victini):** from a filled pocket (the card out of its pocket and the pocket sheet), Remove from this
  binder then Leave the pocket empty or Shift the rest back, and Move to... the End of the binder or a
  page and pocket, the cards between shifting; Undo on each toast. A hand-made binder moves pocket
  contents in one save (a removed card goes to Not in a binder; To the tray stays its own action). A
  binder from a list stores each as an exception on the binder (`list_edits`), applied after the list's
  order on every refresh, with Put back for what is left out. Older phones keep the field but save the
  list's own order; this version shows its layout and does not save it back on opening (`editsOnly`,
  as `languageOnly`). `js/binders.js`, `js/binder-rules.js`, DESIGN.md section 11, "Remove and move".
  Medium. To check with Eric: until a save here, the Binders count and a family member's view show
  the older phone's layout; and an older phone that merges a shift first can leave a shifted card Not in
  a binder (DESIGN.md, known limit).
- **Built 2026-11-06 on branch `binder-polish`: placeholders take the most valuable copy (Eric,
  2026-11-06; it was the oldest):** Fill placeholders, the fill after adding copies, Add cards to the
  tray, and Lay out from a list put in the copy a binder from a list would show (price, else
  rarity, else newest added, a tie to the lowest id; `js/binder-rules.js` `copyOrder`). Start over
  and the trades log still take the oldest, having no prices inside their one save. DESIGN.md
  section 11, "Placeholders fill themselves". Small.
- **Done in v46: Add to binder from a card's page (Eric, 2026-10-16):** beside Add to wishlist and Add to
  collection; a sheet lists hand-made binders (cover, fill); the chosen binder opens with the card in
  hand (a bar at the bottom); turn pages and tap an empty pocket to place it, with Undo; Next free
  pocket and Keep in tray as shortcuts; a placeholder waiting for that card is pointed out. Reuses
  the tray's pick-then-pocket logic (js/binders-view.js). Small.
- **Done in v46: Import straight from monprice's share sheet:** a Web Share Target in the manifest so the
  installed app (Android) appears when monprice shares its export; the service worker receives the
  file and Import opens with it. Own CSV too. Small to medium.

## Backlog (Eric, 2026-10-22)

- **Done in v54: own photos and the main image everywhere (Eric, 2026-10-31):**
  only the card page, the hand-made card page, and screens built on `cardsScreen` (My Cards, Trade,
  a collection) show his own photos and his "Use as main image" pin; every other place draws the
  catalog image only, so a card with no catalog image (most Korean prints) shows a card back there.
  Surveyed on master `49f7469`:
  - Catalog only: binders (pockets via `entryInfo` js/binders-view.js:205 and `wantInfo` :324,
    rule/list pockets :1580, list-pocket picker :1861, card in hand :2116, tray :2374, Add cards to
    the tray :2674, owned picker :3296, Not in a binder :3541; the spread's page-turn preview copies
    pocket images, js/binder-spread.js:646); Sets set detail (js/catalog-views.js:792, catalog plus
    twin) and the v49 card search results (:568); every card of a Pokemon
    (js/pokemon-cards-view.js:544); checklist, artist and goal cells (js/goals-view.js:505); the
    wishlist rows, own and family (js/wishlist-view.js:76, :151); collections' left-out sheet
    (js/collections-view.js:583, which shows a blank span, not even the card back).
  - Bugs: a family member's Trade view (js/trade-view.js:106-128) and collection screen
    (js/collections-view.js:909-916) pass no `loadRecords`, so `tileSrc` (js/photos/index.js:502)
    falls back to `cardInfoList()` and shows the VIEWER's own photos and pin on the member's cards.
    The copy sheet still reads legacy `entry.photos` (js/copy-sheet.js:122, used at :145 and :279),
    so its photo count is about 0 since v48.
  - Fix: route every card image through the My Cards choice, `tileSrc` and `withMainPhoto`
    (js/photos/index.js:502, :518; `mainImage` js/photos/model.js:218; `recordsForCopies` and
    `shownRecords` js/card-info.js:431, :413): official image, then a confident twin
    (`twinSlides`, js/twins.js:1262), then own photos with the pin winning, then the card back. For
    cards with no copies (wishlist, placeholders, missing cards) look records up by card and
    language. Family screens pass the member's `card_info` and `family: false`. Binder tiles use
    `tileArt`/`cardArt` directly, so either give them the `.art-wrap > .art` that `withMainPhoto`
    swaps or one card-image helper in js/tile.js that every caller feeds with entries and records.
    Keep catalog-only where it is by design: scanner candidates and search results, wishlist and
    placeholder catalog searches, photo cleanup's official image, the twin picker. Medium-small;
    one review round before publishing.
  - Done in v54 (branch `own-photos-everywhere`): every site above goes through `tileSrc`,
    `withMainPhoto`, or `mainArt` (js/photos/index.js), deciding with `mainImageOf`
    (js/card-info.js); both family bugs are fixed, and a read-only screen never falls back to the
    viewer's records; the copy sheet counts photos from the card's record. DESIGN.md "Image
    carousel per card" has the rule.
- **Done on branch `fix-async-waits` (test-only, no version): tests that may check nothing (Eric, 2026-11-03):**
  Playwright's `page.waitForFunction` treats an async check's returned promise as truthy, so a
  check written as `waitForFunction(async () => ...)` passed at once and never waited for or
  checked its condition. All 15 sites on master `c0da77c` now poll their async check from Node with
  `untilInPage` (tests/poll.mjs), which fails after a deadline naming what it waited for:
  tests/binders.test.mjs:1284, tests/checklists.test.mjs:456 and :858,
  tests/collections-browser.test.mjs:545, tests/my-cards-browser.test.mjs:1062, :1071 and :1073,
  tests/pokemon-cards-browser.test.mjs:490, tests/scan-log-browser.test.mjs:514 and :531,
  tests/shell.test.mjs:793 and :803, tests/whats-new.test.mjs:194 and :257,
  tests/wishlist-browser.test.mjs:494. No other spelling (an async function passed by name, or
  `async function`) was in tests/. Each site was broken once (a wrong value expected) and its test
  failed with the timeout message, then restored. All 15 checks pass for real, so they found no
  app bug. tests/test-hygiene.test.mjs now fails, with file:line, when an async check (inline or
  by name) reaches `waitForFunction` anywhere in tests/ again.
- **Trades and sales log (Eric, 2026-10-31; next after his Start over):** record each sale,
  purchase, trade, or gift with its date, who, and one price; cards out leave the collection and
  cards in are added, linked to the move, so each card shows how it came and went, and a History
  screen lists the moves. Prices only, no profit per copy (Eric's choice). Spec: DESIGN.md
  "Trades and Sales". Medium. Review it like Start over before publishing.
  - Done in v55 (branch `trades-log`): `js/moves.js` (the plans, pure, `tests/moves.test.mjs`) and
    `js/moves-view.js` (History at `trades`, Log a move at `trades/new`, `tests/moves-browser.test.mjs`),
    reached from Trades beside Spares, Profile, and Sell or trade on a copy sheet and a card's page.
    It shares Start over's removal and Undo steps (js/start-over.js `planSwap` and `undoSwap`). Eric
    added Log a past sale on 2026-11-04: the cards out picker also offers copies removed by hand in
    the last 30 days, linked without changing their deletion. Not reviewed in rounds yet.
- **Import "Match this file" (Eric, 2026-10-22; first in line):** Eric will scan his whole collection
  into a new monprice list to get exact counts. Today an import adds missing copies by import_key
  (monprice id, language, finish, copy index: js/monprice.js importKey) but never removes extras,
  and copies scanned or added in the app have no import_key, so they would be duplicated; deleting
  copies deletes their photos (bucket files after 14 days, js/photos/model.js). Eric's model (he
  does not care which copy survives, only that nothing he added is lost): the file is the truth for
  how many copies of each card, language and finish exist (app-added copies included). Photos and
  notes move to the card (one record per card and language, shown on every copy, kept at a count of
  0 and shown again when the card returns), never deleted by a recount; notes joined photos on
  2026-10-30. Per-copy details (condition, Stored in, favorite) carry over onto the new copies of the
  same card as far as the new count allows. A binder pocket that held a copy gets a new copy of that
  card, or becomes that card's placeholder when none is left. Preview ("+12 copies, -5 copies, 3
  photos kept, 2 pockets became placeholders") and Undo. Medium; card-level photos also fix photos
  being lost when one copy is deleted. Specified in DESIGN.md, "Photos and notes belong to the card,
  not the copy" and "Import "Match this file"". Photos and notes per card are built in v48 (branch
  `card-photos-notes`, Part 1): deleting copies no longer drops photos or notes. Before deleting
  cards to start over, reload every phone onto v48 and run `supabase/card-photos-keep.sql`; the
  import still skips the deleted copies' `import_key`s until Match this file (Part 2) ships.
  **Shelved (Eric, 2026-11-09):** Eric ran Start over (live since v51) instead, so Match this file
  (`match-this-file-v49`, `b140035`) and the Start over edge-case fixes (`start-over-v52`,
  `dd90869`: an old phone reviving a run, Undo after refilling a placeholder, a preview stuck on a
  dead network) stay unpublished and unreviewed. Revive them only if Eric imports from monprice
  again; each needs a rebase across about 150 commits (Match this file conflicts with v51's
  `importEntries`), a fresh review, and the full suite.
- **Offer to delete photos once the catalog has an image (Eric, 2026-10-22):** the official image
  already becomes a card's main picture when TCGdex adds one (gallerySlides order), unless the photo
  was pinned as the main image. Add a notice when the catalog refresh finds cards that gained an
  official image and still carry photos: "5 cards now have official images. You can delete your 7
  photos of them to save space." with Review and Not now; Review lists each card with official image
  and photo side by side, ticked (pinned photos unticked), Delete N photos with Undo. Includes photos
  shared with the family (photo_index). Checked with the existing catalog refresh. Small.
- **Done in v47 (card page only; tiles left out, no room at 360 px): show a Pokemon's generation and region:** on the card page (and where space allows, the tile
  details), add the generation number and region after the Pokemon, e.g. "Bulbasaur (Kanto I)", so
  Eric knows which region binder a card goes in. The region per Pokedex number already exists (the
  My Cards region filter, checklist regions); Trainers and Energy show none; regional forms (Alolan,
  Galarian, Hisuian, Paldean) could show their form's region. Small.
- **Done in v47: page slider in binders (Eric, 2026-10-22):** beside or instead of the "Pages N and M" picker at
  the bottom, a slider (scrubber) to drag through the pages; while dragging, a bubble shows the page
  numbers and a small preview of that spread (its pockets' thumbnails), and letting go opens it.
  Accessible as a range input (arrow keys, screen reader values "Pages 7 and 8 of 40"). Small.
- **Search cards in the Sets tab, not only sets (Eric, 2026-10-22):** the Sets search box also finds
  cards across the whole catalog: a Pokemon or Trainer by name in English or Portuguese (and the
  Asian prints through the English name, js/names.js), a number ("025", "025/165"), a set code with a
  number ("MEW 025"), and kinds such as ex, GX, V, VMAX, VSTAR, promo, SIR, full art. Results as card
  tiles grouped by print, with language flags and an Owned mark, opening the card page; sets still
  match as today, shown first. Online it uses TCGdex's card search; offline it searches the sets
  already saved on the phone. Medium.
- **Export a binder or a list as a PDF (Eric, 2026-11-24; backlog, not soon):** a PDF of a binder
  (page by page, pockets in place) or of a list or collection, to share or print. The layout of
  the cards on the page needs a designer before any build. Two shapes, Eric's preference first:
  - Interactive: tapping a card opens more about it. PDF link annotations do this without
    scripting: each card's area links to a detail page inside the same PDF (set, number in the
    set, year, rarity, finish, language, copies) or to the card's page in the app. Most viewers
    follow links (browsers, Acrobat, Preview, the iOS and Android viewers). Avoid PDF JavaScript
    and pop-up annotations, which phone viewers mostly ignore.
  - Static: the card images in a grid, with the set, the card's number in that set, and the year
    under each card.
  Generated on the phone from cached images (the design never hot-links them). A card with no
  catalog image uses his own photo, as v54 does elsewhere. Large.
- **Checklists could offer one pocket per form (gender, regional) as an option (Eric, 2026-11-24):**
  a checklist binder gives one pocket per Pokédex number, so a Pokémon whose male and female cards
  differ gets one pocket for both. The cases that prompted it: Meowstic (#678) and Pyroar (#668),
  where Eric wants the female and the male side by side. Until then, Insert a pocket after (built
  in r3b, a blank list edit) and Add a card here give the second form its own pocket by hand. A
  later build would read the form from the card (TCGdex names it, or the Pokémon's form list from
  PokeAPI) and add a "One pocket per form" switch to the binder's rule. **Built on branch
  `pocket-per-form` (2026-12-04)**, not released: the switch, forms from the card's names (♂/♀
  and the four regional forms) plus an artwork table for Meowstic and Pyroar, whose TCGdex names
  carry no gender (DESIGN.md, "One pocket per form").
- **The order checklist's ticks on every device (Eric, 2026-11-26): live in v123.** The ticks are on the server (`store_order_items.checked_at`, through
  `store_order_checks` and `set_order_check` in `supabase/store-order-stages.sql`, its own script
  because `store_orders_open` is written again by `store-sealed.sql` and `store-bundles.sql`).
  The device keeps what it last knew and a queue of ticks not sent yet (offline, or before the
  script is run), and v119's ticks join the queue once. The ticks also decide the Orders filter:
  Unpaid, Separating (paid, a card not ticked), Ready (paid, every card ticked), and Delivered
  (`store_orders_delivered`, the last 30 days); All is gone (Eric, 2026-11-26).
- **Delivered asks about unticked cards (Eric, 2026-11-26; backlog for now):** v119's Delivered
  closes the order whether or not every card was ticked. With some unticked, it would ask first,
  as Cancel does ("2 cards are not checked. Deliver anyway?"), and an order with every card
  ticked closes at once as today. Small.

## Backlog: preventing wrong listings (Eric, 2026-11-26)

On the night of 2026-11-26, three faults put cards on HOTARU that should not have been there:
v118 to v121 counted a lone reverse holo as a spare and listed it (two sold); opening the Shop
re-listed 56 withdrawn cards at 20:08; and two list binders showing the same copy left that
binder copy counted free and listed (Illumise 30th, Cherrim). These tickets keep it from
happening again.

- **Publish is explicit, not on Shop open:** a "Publish changes" button with a summary ("12 new,
  3 withdrawn") instead of syncing whenever the Shop opens (today opening the screen publishes,
  `js/shop-view.js`). Why: opening the Shop re-listed 56 withdrawn cards at 20:08.
- **Publish diff guard:** if a publish would list more than N new copies, or any copy that is the
  only one of its finish or is held in a binder, show the list and ask before syncing. Why: the
  lone reverse holos and the binder copies of Illumise 30th and Cherrim went live with nothing
  asking first, and the 56 re-listed cards went out in one sync.
- **One invariant, checked in `store_sync` before the upsert and in tests:** never list a held
  copy (binder pocket, pick, or shown) or the last copy of a card, language, and finish. Fail
  closed: skip the copy and report it. Why: both wrong-listing faults broke this rule (a lone
  reverse holo, and a binder copy two list binders showed), and nothing on the server stopped
  them.
- **Real-collection fixture:** an anonymized snapshot of the shape of Eric's document
  (multi-finish cards, monprice-imported duplicates, cards in two list binders, trays), used by
  the spare, held, and listing tests. Why: tonight's faults came from these shapes, a lone
  reverse holo beside normals and one copy shown by two list binders.
- **One source of truth for held and free:** Trade, Check spares, the ×N|M badge, binders, and
  the Shop all call the same function, with a test that the five agree on the fixture. Why: the
  binders showed Illumise 30th and Cherrim as held while the Shop counted the same copy free and
  listed it.
- **Shop audit screen (read-only):** lists the live HOTARU listings that break the invariant, so
  Eric can check after any release. Why: the wrong listings from v118 to v121 stayed live until
  two had sold.
- **Monprice import check:** list the copies imported with more than one per finish (for
  example Phantump and Metang CRI, all added 2026-10-31 10:22) for Eric to verify physically.
  Why: since v122 a second copy in the same finish is a spare, so a duplicate the import made
  by mistake would be listed as a card Eric can sell.
- **Copies with no finish set:** a screen to set them in bulk. Why: an unset finish never pairs
  with Normal (Eric's 2026-11-26 decision), so real duplicates with no finish stay home and
  never reach the spares.

## Scan a trade or a sale (Eric, 2026-11-06): built on branch `scan-trade`, to check on the phone

Eric: "Maybe I could use the scanner to register the trades/sales too instead of registering them
just manually." Built: Scan's Add or Trade or sale switch (remembered per phone, Add the default),
a trade tray of its own with Going out and Coming in, cards going out matched to his copies (loose
copies first, in the language and finish read, alike ones taken by themselves with spares first;
Pick the copy when the choice matters, every such card on one sheet from Log it; a card not owned
is not logged; no copy twice), and Log it into the trades log's form, filled in (the
kind from the sides, today), saved by the trades log as always. DESIGN.md section 11, "Scan a
trade or a sale". Tests: `tests/scan-trade.test.mjs`, `tests/scan-trade-browser.test.mjs`.

To check on the phone and with Eric:

- Settled 2026-11-06 on v63 (branch `trade-autopick`): which copy goes by itself. Eric: "the app
  is asking me about every card I'm scanning in the trade to select which copy goes out". Loose
  copies first, then the finish read; alike ones (same finish and condition) go by themselves, a
  spare first, then the newest; it asks only when the loose copies differ or a copy would come out
  of a binder. On the phone: is a copy with no condition set, beside a Near Mint one, asked about
  too often?
- Settled 2026-11-06 on v63 (branch `trade-autopick`): Log it shows every card to pick on one
  sheet, and the last pick opens the form. Eric: "I have to click Log it and another card shows
  up... it's upsetting."
- The system Back from the scanner keeps the trade tray instead of asking (Close asks).
- The mode switch leads the tray head under the camera (one button naming the mode); at 360 px with
  Set for all showing, the tray's count beside it hides, as the running count over the camera says
  the same. Landscape was already short of room before this mode (the controls fell below the
  screen); done in the design polish below: held sideways the controls are a column beside the
  camera.

## Holder retry and Scan the cards (Eric, 2026-11-06): built on branch `holder-retry`, to check on the phone

Eric's phone log of 2026-11-06: in holder mode, 4 of 27 cards were taken blurred while his hand
brought the next card near the lens, and 4 were the same card taken twice about a second apart. His
rule: never lose a card. Built (version 64 to be): the capture loop of version 63 unchanged; a
capture that reads out of focus waits up to 1.5 s for a sharper still look of its spot and is added
from it, or logged as a repeat (the repeat bar asks after a drop-like disturbance) or as nothing left,
or, with no sharper look, added anyway, marked "Check this one" only when its match is not sure. A
card dropped on a waiting one is its own card, added after it. Never lose a card and never add one
silently: a blurred capture added because another card landed, Log it, or leaving is always marked,
a hand over the card before is a repeat, and a drop on the card before's place whose picture names
the same card asks with the repeat bar. The wait-and-hold build of branch
`holder-settle` was dropped: two reviews found ways it lost cards. Also: **Scan the cards** on Trades
and sales opens Scan in Trade or sale, the trade tray as it was. DESIGN.md section 6, "Holder mode
retries a blurred capture", and section 11, "Scan a trade or a sale". Tests:
`tests/scan-retry-browser.test.mjs`, `tests/scan-drop.test.mjs`, `tests/scan-trade-browser.test.mjs`.

To check on the phone and with Eric:

- How often a clean card is held back: the next phone log's `retry` numbers say how many waited and
  how each wait ended.
- Basic Energies read soft by the focus measure, so each waits 1.5 s before it is added; it is marked
  only when its match is not sure.
- Never losing a card can add one too many, always marked: the next card in a hand taken blurred
  over a card that is not the one before, then dropped on the spot. A hand held over a card that
  just landed leaves one card; the card under a hand is not added again when it leaves.

## Design polish (design review, 2026-11-06): built on branch `design-polish`, to check on the phone

Eight polish items from a principal design review of v65 and the v66 candidate, on top of `9787c35`.
Built: the trade tray's column heads 48 px, the live one filled and the other saying "Tap to scan
here", empty columns "Cards you give" and "Cards you get"; one name, "trade or sale", for the scanner
mode and the log (the copy sheet's and card page's "Sell or trade", "Log a move", the log's
messages), and the scanner's "Log it" now "Log 3 cards"; the pocket viewer's Details now **Edit
pocket** (its sheet edits the pocket, not the copy) over a 94 percent backdrop; Lay out from a list
with a one-sentence intro, a bordered 48 px "Add N pages" row, and a sticky footer; both binder
pickers with Sort and Filters on one row, the tray's set menu on its own row and Select all beside
the count, and the tab "Not in a binder"; the binder's value line "About R$ 4.952 in value"; the
scanner held sideways with its controls in a column beside the camera, and the binder spread's
sideways slider with a 24 px thumb 4 px above the tab bar; the light tip's x a 44 px target and the
scanner sheets' Close an outlined button. DESIGN.md notes marked "design polish, 2026-11-06".
Tests: `tests/scan-trade-browser.test.mjs` (heads, labels, sideways at 780 x 360 in both modes),
`tests/binder-layout-browser.test.mjs`, `tests/binders.test.mjs` (the slider), and the label
updates in the moves, binder, and prices tests.

To check on the phone and with Eric:

- The sideways scanner on the real phone: the camera is narrower (about 420 px of 780), so the
  guide is smaller; does auto capture still fire at the usual distance?
- "Edit pocket" rather than the reviewer's "Edit copy": the pocket's sheet changes what the pocket
  holds and how many copies like it you have, but not the copy's condition or notes.
- The Darkness theme's Scan disc is green and the trade marker teal, about 40 apart in CIELAB and
  never on one screen, so the marker was left as it is.

## Kept Open Items (Eric, 2026-10-09)

Eric went through every open item and kept these; Michi art, pack openings, price paid, and
graded cards are deprioritized, and a Portuguese UI is not wanted.

- **Features:** done in v34: binder from a list (4). Done in v33: reorder Lists and Binders with Undo (6),
  remove a card from a rule collection (7), where each card is stored (3, "Stored in").
  **Done in v39 (Eric, 2026-10-15): a default finish setting for the scanner** (Normal, Holo, or
  Reverse holo), applied to each scanned card that has that finish, as MonPrice's "scan priority"
  does, so the finish is not picked card by card; the card sheet still changes it, and a card
  without that finish keeps today's choice. Small. Detecting the finish from the picture (holo
  reflectivity, perhaps with the holder's torch) stays a later experiment: no app does it reliably.
  Also later, after Eric's v38 scan log: test a small neural-network fingerprint beside the hashes
  on his 96 logged crops and two videos before adding any download (15 to 45 MB).
- **Prices (Eric, 2026-10-09):** done in v33: the card page leads with TCGplayer and Cardmarket in
  reais, borrows another finish's price when the copy's is not listed, and drops the Liga editor;
  Ver na Liga stays. Eric chose this over a faster Liga form or a list of cards missing a Liga price.
- **Clean-up and speed:** the single language table (10, wave 2), the rest of the clean-up (10),
  block J's speed and data items in `plans/audit.md`. Done in v57: Portuguese and French images
  offline (E-20): learned image by image, an opaque cache at a tenth of the quota, and the English
  image, marked, offline when one is missing.
- **Scanner:** full-art number reads (the Ampharos SIR's outlined digits), translated name lists,
  Japanese and Korean text (done in v56: the name strip is read with Tesseract's Japanese or Korean
  model, DESIGN.md section 6), and the strong-slant cut at the bottom (done 2026-11-05 on branch
  `slant-cut`, DESIGN.md section 6: a bottom out of the capture is placed from the found top and
  the width, and the whole-frame search no longer cuts the capture round the art box of a card
  running off the frame; held low, right card first 11 to 27 of 40 on the guide's capture, and
  slanted in the whole frame 21 to 36).
- **Small gaps:** done in v37 (tile meta clamp, Add cards to the tray, twins on set tiles); the
  Japanese promo Liga rule was already done (edecc19). The long Japanese set name in My Cards'
  Filters set select (Q-05 selects part) has shown in full since `ed886c8` (2026-10-15; checked
  2026-11-18).
- **v71 review follow-ups (2026-11-18):** done in v74: the CSV's empty language, a member's Korean
  copies wished in Korean, All/Owned/Missing stacking when its counts do not fit, and the card
  back clear of the Official label. No change needed: the wish editor widening a Korean wish on a
  Japanese card happens only on a phone still on v70 (today's editor offers Korean there), and Ver
  na Liga below the first screen at 324 x 720 is a known limit (360 x 740 holds).

## Open Decisions for Eric

- **To review, made overnight on 2026-11-24 while Eric slept (branch `list-all-languages`), each
  the safer choice:**
  - **Pokémon goals keep a Portuguese setting.** Only the checklists (region, every Pokémon,
    custom) lose an untouched `['pt']`, because only they started with it silently; a Pokémon
    goal's languages are ticked on its sheet, and its Any language reads only the Western prints.
    Say so if Pokémon goals should count every language too.
  - **Hand-made cards count on checklists and binders made from them, not on Pokémon goals.** A
    Pokémon goal lists catalog prints; a hand-made card is none, so showing it there needs a tile
    of its own.
  - **No number from a name's ending.** 19 Traditional Chinese cards whose form comes before the
    species with no space (衝浪皮卡丘V) stay uncounted rather than risk a wrong species.
  - **A phone that is never signed in** takes the old default off at its next start
    (`js/sync.js` `repairLocal`), the same change a sync makes.

- **Decided and built, 2026-11-05 (branch `eric-decisions`):**
  - **Do a list's languages decide its ticks?** Yes (Eric, 2026-11-05). A list that names
    languages counts only copies in them, in its ticks, counts, ring, Value, the
    every-card-of-a-Pokémon screen, and a binder made from it; a list without a `languages` field
    keeps counting any language, and Any language on the list's languages Edit removes the field
    again. The ticks, the Pokémon screen, and Any language were already in v38 (2026-10-15); this
    branch adds binders made from a list and the flags of the languages a missing Pokémon is owned
    in on its row. DESIGN.md section 11, "Every card of a Pokémon".
  - **Edit a logged move** (Eric, 2026-11-05): the trade cash question stays "I paid it / I got
    it", and History's move sheet gets Edit for the date, who, price, and note, never the cards.
    DESIGN.md section 11, "Trades and Sales".
  - **The family switcher's place:** Eric keeps the "Mine" chip in the header (2026-11-05).
- **Scanner:** after the improvement lands, Eric tests on 20 to 30 real cards (Portuguese and
  Korean included), ideally through `/lab/` too, and sends the CSV export.

## How We Work (keep doing this)

- **Parallel agents own files.** Give each agent explicit file boundaries; self-contained blocks
  create new files and export route tables or components, and report exact integration lines.
  Shared files (`app.js`, `index.html`, `style.css`, `sw.js`) are edited by one integrator at a
  time.
- **Every module the app loads must be in `SHELL` in `sw.js`**, or the app fails to open offline.
  A test checks that every file in `js/` is listed. Bump `VERSION` on every release; tests read it
  from `sw.js`.
- **Stage exact files**, never `git add -A`, so another agent's in-progress work is not committed.
- **Test the exact commit on a clean worktree before pushing:** `git worktree add --detach
  <tmp>/vNN HEAD`, run every suite there, push only if green, then remove the worktree. A session
  isolated in its own worktree cannot add another, so there use `git archive -o <tmp>/vNN.tar
  <sha>` and unpack it instead (the project needs no install). Browser suites can time out when
  other agents run browsers at the same time (`app`'s 1,600-entry sign-in test did once); re-run
  the suite alone before believing a failure.
- **Suites:** `PLAYWRIGHT=/home/me/dev/projects/pages-workspace/playwright/node_modules/playwright
  node --test --test-timeout=300000 tests/<name>.test.mjs` for `merge`, `names`, `liga`, `themes`,
  `wishlist`, `binders`, `checklists`, `app`, `live-sync`, `themes-app`, `wishlist-browser`,
  `shell`, `scan`, `scan-browser`, `photos`, `photos-browser`, `photos-viewer`,
  `photos-viewer-browser`, `photos-save`, `photos-save-browser`, `tcgdex-image-function`, `prices`, `prices-browser`, `prices-app`, `binder-spread`,
  `binder-spread-browser`, `pokemon-cards`, `pokemon-cards-browser`, `twins`, `twins-browser`, `card-search`, `sets-card-search-browser`,
  `account-password`, `import`, `sheets-browser`, `copies-browser`, `filter-bar`,
  `my-cards-browser`, `family-browser`, `scan-guide-browser`, `trade-browser`, `favorites-browser`, `custom-cards`, `custom-cards-browser`, `collections`, `collections-browser`, `goals`, `goals-browser`, `scan-placeholder-browser`, `tcgdex`, `whats-new`, `clock-browser`, `scan-frames-browser`, `scan-log-browser`, `storage`, `storage-browser`, `reorder`, `binder-rules`, `scan-find`, `scan-holder-browser`, `scan-review-browser`, `scan-drop`; `scan-holder-browser` runs in real time and failed under the full run's load once while passing alone twice (2026-10-10);
  `photos-sql` needs Docker. `scan-browser` can fail under load (a tile checked before its set record arrives shows its id, such as `swsh3-102`, instead of its name); it passed three runs alone on 2026-10-09. Tests fake Supabase (`tests/fake-supabase.mjs`); never call the real
  one, never create accounts, never request ligapokemon.com.br.
- **Rules:** no paid services, ever; no em dashes anywhere; the repo is public, so no personal
  data (never commit the owner's export `/home/me/Downloads/Todas_*` or his photos; tests use
  invented data and neutral names such as "Member A"); commit messages say what changed and why,
  ending with the `Co-Authored-By` trailer; update `CHANGELOG.md` with a dated Live entry and its
  commit after each release; record decisions in `DESIGN.md` with who decided and when.
- **Supabase project:** `https://ehdkbxrjxsypegbtrxbw.supabase.co`, publishable key
  `sb_publishable_Ycfz9bobfuvHWdDKjaoQQA_LDYmm0vJ` (public by design). Never ask for or use the
  secret key or the database password; Eric runs any new SQL in the SQL Editor.
- **Budget:** Eric runs this on spare weekly quota (the week resets Saturday 2:59am Recife time;
  check `/usage`). Delegate builds to fresh agents rather than doing them inside a long session.
