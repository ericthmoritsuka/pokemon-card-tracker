# Printable Checklist (v156)

Eric, 2026-12-09: "is there a way to print out the list of missing/existing pokemon in one or more
lists/binders/wishlists?" He wants to pick one or more sources, pick missing or owned, and get a
dense, well designed list (two to four columns) to print, to paste, or to keep in the tracker as a
list he checks off. He buys singles in bulk at stores that file cards by type or by set, so the
list must sort that way.

Nothing like it exists today. The nearest are Print placeholders (binders only: real-size paper
cards, 3 x 3 to a sheet, `js/placeholder-print.js`) and Export CSV (every copy, no missing cards).
Lists and goals already show owned and missing on screen; the new part is a list made from several
of them at once, sorted for a store, that leaves the app.

Status, 2026-12-09: v156 built (the screen, Print, Copy as text); v158 built on branch `checklist-save`
(Save as a list, section 5). Plan settled (section 7).

## 1. Decisions (made by Eric, 2026-12-09)

1. **A row is as specific as its source's slot** (Eric, 2026-12-09). A set, a set or artist goal,
   the wishlist, or a collection gives card rows (`☐ 015 Fuecoco ex · SIR`). A Pokémon list (region,
   every Pokémon, custom) or a Pokémon goal gives Pokémon rows (`☐ #909 Fuecoco`). A binder gives
   one row per pocket: a card row where the pocket names a specific card (set and number), a
   Pokémon row where it names only a Pokémon, as in a region binder or any binder built from a
   Pokémon list, so one binder can give both.
1. **Several sources in one list.** Johto and Unova together give one list of the Pokémon missing
   from either, each Pokémon once. A card that two sources share is one row.
1. **Sort by different values, set and type above all,** because the stores file cards that way.
1. **"By set" on Pokémon rows expands them to cards.** Each missing Pokémon becomes its cards,
   under set headings, in the sets Eric picks, so the list reads like the store's bins:
   `30th Celebration: ☐ 015 Fuecoco ex, ☐ 147 Fuecoco ex`.
1. **Three outputs:** print (or save as PDF from the print dialog), copy as text, and save as a
   list in the tracker.
1. **Dense layout:** two to four columns so it fits the page; an empty box for missing, a filled
   one for owned.

## 2. The Screen

**Checklist**, a screen of its own (route `checklist`), opened from:

- the Lists tab, a **Print a checklist** button beside New list, with no source picked;
- a set page, a binder, a list or goal, and the wishlist: **Print checklist** in its menu, with
  that source already picked, so one source is one tap and more are a tap each.

From top to bottom:

1. **Sources:** chips for the picked sources, each with a remove x, and **Add a source**, a sheet
   with tabs for Sets, Binders, Lists (checklists and goals), Wishlist, and Collections, each with
   search, ticked as many as wanted.
1. **Show:** Missing | Owned | Both (default Missing).
1. **Sort:** Number | Name | Type | Set (default Number, which is set order for card rows and
   Pokédex order for Pokémon rows). Type and Set group the rows under headings.
1. **In sets** (only when Sort is Set and a Pokémon source is picked): the sets the Pokémon rows
   expand into, picked by series with each set tickable. Default: the newest series (section 7,
   question 1).
1. **Columns:** Auto | 2 | 3 | 4.
1. **Preview:** the list as it prints, on a white sheet the width of A4.
1. **Print**, **Copy as text**, **Save as a list**, sticky at the bottom.

The choices are kept on the phone (`cardTracker.checklistPrint`), so a list printed every month
is one tap.

## 3. What Each Source Gives

Owned and missing follow each source's own rules, the ones its own screen uses, so the printed
list never disagrees with the app:

| Source | Rows | Owned means | Read with |
| --- | --- | --- | --- |
| Set | Its cards, as the set page lists them | A copy in the set's language, or any language when Sets says Any language (DESIGN.md section 3) | `setDetail`, `ownedBySet` |
| Binder | One row per pocket: a card row for a pocket that names a specific card, a Pokémon row for a pocket that names only a Pokémon | The pocket is filled | `js/placeholder-print.js` `printablePockets`, and how `js/placeholder-print-view.js` tells the two kinds of pocket apart |
| Pokémon list | Its Pokémon | A card of it in the list's languages | `checklistDex`, `listByDex` |
| Set or artist goal | Its cards at the goal's level | As the goal counts | `js/goals.js` |
| Pokémon goal | Its Pokémon | As the goal counts | `js/goals.js`, `js/pokemon-cards.js` |
| Wishlist | Its items | Got it | `js/wishlist.js` |
| Collection | Its cards | Always owned (a collection holds copies) | `js/collections.js` |

A hand-made card (`custom`) in a source is a card row with its typed name, set, and number.

**The wishlist fills in Pokémon rows** (Eric, 2026-12-09). When a Pokémon row is missing, whether it
came from a binder, a list, or a goal, and the wishlist has a wanted item (not Got it) whose card
is that Pokémon (its `dexId` includes the number), the row names the wished card or cards after the
Pokémon: `☐ #909 Fuecoco → 30th Celebration 147 Fuecoco ex`, in Copy as text too. This holds
whether or not the wishlist is a picked source. When it is also a source, that card does not print
a second time as its own row. Under Sort Set, a Pokémon row with a wished card files under the
wished card's set instead of expanding to every print, since the wish is the specific choice;
Pokémon rows without one expand as in section 4.

## 4. Sorting and the Card Expansion

| Sort | Card rows | Pokémon rows |
| --- | --- | --- |
| Number | Set, then the card's number | Pokédex number |
| Name | English name first (`mainName`), as on tiles | English species name |
| Type | Under energy headings (Grass, Fire, Water, Lightning, Psychic, Fighting, Darkness, Metal, Dragon, Colorless), then Trainer, then Energy; by number within | Under the energy of the Pokémon's newest card |
| Set | Under set headings, newest set first; by number within | Expanded to cards in the In sets choice, then as card rows |

**Where the type comes from.** Card records already hold `types` once the details pass has read
the card's set (`js/catalog.js` `DETAIL_FIELDS`). For every Western card at once, the bulk dex map
query (`{ cards { id dexId } }`, `js/checklists.js` `internationalDexMap`) can ask for `types` too:
measured 2026-12-09, 752 KB becomes 1.2 MB (141 KB compressed), 23,919 cards. It is kept on the
phone like the dex map, so Type works offline and a Pokémon's type is its newest card's (Fuecoco:
Fire). A card the map lacks goes under **Type not known** at the end, never dropped.

**The expansion.** For each Pokémon row the dex map gives every Western print whose `dexId`
includes it (TAG TEAM cards too, as `js/pokemon-cards.js` already does); the In sets choice keeps
those in the picked sets. With Show Missing, a Pokémon owned in any card counts as owned and
disappears, as on its list; with Both, its cards show owned or not one by one. A Pokémon with no
card in the picked sets is listed at the end under **Not in these sets**, so the list never hides
it. Japanese and Chinese prints are not expanded in v156 (section 6).

## 5. Layout and Outputs

**The sheet.** A header with the list's name (the sources joined, such as "Johto + Unova:
missing"), the date, and the counts ("212 missing of 351"). Rows in columns, each row on one line,
never split across a page or a column: the box, the number in tabular figures, the name, then a
small tag (rarity for card rows, such as SIR or IR; nothing for Pokémon rows). Headings stay with
their first row. Auto picks the most columns where the longest row still fits: four for "☐ #909
Fuecoco", two for long card names with set codes. Print stylesheet like
`css/placeholder-print.css`: only the sheet prints, A4 or Letter, black on white, a 10 pt body.

**Copy as text.** The same rows as plain lines, headings in capitals, ready for WhatsApp or notes:

```
JOHTO + UNOVA: MISSING (212 of 351)
FIRE
☐ #155 Cyndaquil
☐ #156 Quilava
```

**Save as a list** (built, v158). A third button beside Print and Copy as text opens a sheet that
says what it will make from the rows shown, and makes it on Save:

- Pokémon rows: a new custom Pokémon list (`createChecklist` with `custom_pokemon` and
  `dex_list`), named after the sources, ticked by itself as cards arrive.
- Missing card rows: wishlist items, skipping cards already on it; each moves to
  Got it when a copy is added.
- Owned card rows: a new hand-picked collection (`js/collections.js`) of those copies.

How it was built (`js/checklist-save.js` is the pure part, `tests/checklist-save.test.mjs` its tests):

- **The rows are the ones shown.** Show and the sources decide them. Sort and the card expansion do
  not: the underlying Pokémon and card rows are saved, never the expanded cards. A Pokémon row
  with a form (a binder pocket's Galarian Meowth) counts as its Pokémon; a custom list holds
  numbers.
- **Each part shows its count with a checkbox, all ticked:** "A Pokémon list of 212", "34 cards to
  your wishlist (5 already there)", "A collection of 18 cards", with a name field for the list and
  the collection. A part with nothing to save is not shown. With none, the button is off and a
  line above the bar says why.
- **Names.** The list defaults to the sources joined ("Johto + Unova"), the collection to the same
  with ": owned", so the two do not read alike on their screens. Each holds 60 characters, the
  Collections screen's limit (the Lists screen sets none, so the list takes the same).
- **The wishlist skips a card that is on it already, wanted or Got it,** by card and catalog, not
  by language or finish. A Got it item is never made wanted again from here (`addToWishlist` would
  do that). A wished card attached to a Pokémon row is not a card row, so it is never added again.
  A hand-made card cannot be on the wishlist and is left out, counted in the line. Deviation: it
  is written with `addCardsToWishlist`, one read and one save for the lot, because `addToWishlist`
  once per card writes the document once per card (hundreds of cards from a set); the rule it
  applies is `addToWishlist`'s, and it adds an item only where the card is not there.
- **Owned cards: every live copy of each card in the row's catalog,** whatever its language or
  finish, because a row says the card is owned and not which copy. A card row owned but with no
  copy on the phone (a Got it item whose copy was sold) gives nothing.
- **Save makes the writes in order** (list, wishlist items, collection), all or nothing: a failure
  takes away what was made before it. A toast names what was made with a link to each (the new list,
  the wishlist, the new collection) and an Undo, for 8 seconds, that removes exactly those, by the
  delete paths the screens use (`deleteChecklist`, the wishlist's soft delete in one save as
  `removeWishes`, `removeCollection`). Nothing it did not make is touched.
- **A family member's lens has no Save as a list.** The route drops the lens already (it keeps only
  your own cards), so the button is left out in case a route ever keeps one.

## 6. Not in v156

- Japanese, Korean, and Chinese prints in the card expansion (their catalogs need a request per
  Pokémon and per set, `js/pokemon-cards.js`); their sets and lists work as sources.
- Prices on the list, a column per language, and lists made from a family member's cards.
- A list that keeps itself up to date from its sources: Save as a list makes a copy as it is that
  day.

## 7. Settled With Eric (2026-12-09)

1. **Default In sets for the expansion: the newest series,** Mega Evolution and Scarlet & Violet.
   Eric can tick any series or set, and the choice is kept. "Newest" means started last (the
   series releaseDate), so a catch-all series with a recent set, such as McDonald's Collection,
   never takes a place (`defaultSetIds` in `js/checklist-print.js`, 2026-12-09).
1. **Two releases.** v156: the screen, every source, Show, the four sorts, the expansion, Print,
   and Copy as text. v158: Save as a list (v157 shipped a binder change in between).

## 8. Tests

- Node: row building per source, dedupe across sources, each sort, the expansion with Not in these
  sets, the type of a Pokémon, Copy as text.
- Browser at 390 x 844: picking two lists, Missing then Both, Sort Type and Set with headings,
  Columns Auto choosing four for Pokémon rows, the print stylesheet hiding the app, and the copy.
- Save as a list (Node `tests/checklist-save.test.mjs`; browser in
  `tests/checklist-print-browser.test.mjs`): the bar on one row at 390 x 844 and 360 x 740, the
  sheet's counts, a card already on the wishlist (wanted and Got it) skipped, Save making the list,
  the wishlist items, and the collection (read back through the modules), Undo removing exactly
  those, a part unticked, and the button off with its reason.
- The existing dex map tests, with `types` added to the fake GraphQL answers.
