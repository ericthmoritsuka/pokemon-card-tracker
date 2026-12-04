// What a new copy starts with (Eric, 2026-12-04): "most of my cards are
// Near Mint and Brazilian Portuguese", so every way of making a copy starts
// it in Near Mint and in Portuguese ('pt', the app's code for Brazilian
// Portuguese, js/languages.js), and a card bought elsewhere in another
// condition or language is the exception changed by hand.
//
// A card whose catalog offers no Portuguese print (a Japanese or Korean
// record) keeps the language it would have started in before; a value a
// copy already carries (an import row's own condition or language, the
// scanner's read of the label) is never replaced. Pure, so node can test it
// (tests/copy-defaults.test.mjs).

import {copyLanguageCodes} from './languages.js';

export const DEFAULT_CONDITION = 'Near Mint';
export const DEFAULT_LANGUAGE = 'pt';

// The language a new copy of a card in `catalog` starts in: Portuguese when
// the catalog offers it, else `fallback` (what the path picked before).
export const startLanguage = (catalog, fallback = null) => (copyLanguageCodes(catalog).includes(DEFAULT_LANGUAGE) ? DEFAULT_LANGUAGE : fallback);

// A new copy's fields with the defaults filled in where a value is missing
// (undefined, null, or empty): condition always, language where the
// catalog offers Portuguese. Returns a new object.
export function withCopyDefaults(fields) {
	const out = {...fields};

	if (!out.condition) {
		out.condition = DEFAULT_CONDITION;
	}

	if (!out.language) {
		const language = startLanguage(out.catalog || 'international', null);

		if (language) {
			out.language = language;
		}
	}

	return out;
}
