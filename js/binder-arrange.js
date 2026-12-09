// Arrange mode (Eric, 2026-12-09: "I should be able to add a pocket wherever
// I wanted in the binder... after Pyroar, the binder goes to Flabébé, but I
// wanted an extra pocket for a female Pyroar. But I can't add it there."):
// the pure rules for where its + and − go. js/binder-spread.js draws them on
// each pocket and js/binders-view.js does the saving, through the inserts
// and closes the pocket sheets already use (DESIGN.md section 11, Binders,
// Arrange mode). No DOM here, so tests/binder-arrange.test.mjs runs in Node.

// The pocket an empty pocket inserted `where` pocket `index` (from 0) takes:
// its own place, for before, and the next pocket's, for after.
export const boundaryOf = (index, where) => (where === 'before' ? index : index + 1);

// A hand-made binder: an insert moves the pockets in use from the boundary
// on (js/binders.js insertPocket), so a + past the last one in use would
// change nothing and is not offered. last: lastInUse, -1 for none.
export const canInsertHand = (last, index, where) => boundaryOf(index, where) <= last;

// A binder from a list: an insert is a blank edit anchored on the next
// pocket of the list (js/binders-view.js anchorFrom), so a + with none after
// it would only add an empty pocket to the empty ones that end the binder.
// keys: the binder's layout, '' for an empty pocket.
export const canInsertList = (keys, index, where) => keys.slice(boundaryOf(index, where)).some(Boolean);

// Remove this empty pocket moves the pockets after it back one
// (js/binders.js closePocket), so with none in use after it nothing would
// move and no − is offered.
export const canCloseHand = (last, index) => index < last;

// What a screen reader hears for a +: the pocket it adds, as page and
// pocket, and the end of a page for the last pocket of one.
export function addLabel({page, per, position, where}) {
	if (where === 'before') {
		return `Add an empty pocket before page ${page}, pocket ${position}`;
	}

	return position < per
		? `Add an empty pocket after page ${page}, pocket ${position}`
		: `Add an empty pocket at the end of page ${page}`;
}

export const removeLabel = ({page, position}) => `Remove the empty pocket, page ${page}, pocket ${position}`;
