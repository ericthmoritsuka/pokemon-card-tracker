// A search box that answers as the person types, a moment after the last
// key, beside its Search button (Eric, 2026-12-24: every search box works
// without a tap on Search).

export const TYPING_MS = 350;

// run() after a pause of two letters or more; clear() once the box is empty.
export function searchAsTyped(input, run, clear = () => {}) {
	let waiting = null;

	input.addEventListener('input', () => {
		clearTimeout(waiting);

		const length = input.value.trim().length;

		if (length >= 2) {
			waiting = setTimeout(run, TYPING_MS);
		}
		else if (!length) {
			clear();
		}
	});

	// Search tapped, or Enter: the pending run is not needed.
	return () => clearTimeout(waiting);
}
