/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: src/utils/text.mjs
 *	@Date: 2026-10-31T16:30:00-07:00 (1793489400)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:27:05-08:00 (1797949625)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

/**
 * @fileoverview String checks written as index scans instead of regular expressions, so they
 * run in linear time on any input (the regex forms backtrack polynomially on long runs of
 * `<` or `/`).
 * @module fix-headers/utils/text
 */

/**
 * Tells whether text contains a `<…>` tag with at least one character inside, the same test
 * as `/<[^>]+>/`.
 * @param {string} text - Text to check.
 * @returns {boolean} Whether a non-empty `<…>` tag is present.
 */
export function hasAngleTag(text) {
	let open = text.indexOf("<");
	while (open !== -1) {
		const close = text.indexOf(">", open + 1);
		if (close === -1) {
			return false;
		}
		if (close > open + 1) {
			return true;
		}
		open = text.indexOf("<", close + 1);
	}
	return false;
}

/**
 * Removes every trailing `/`, the same as `.replace(/\/+$/, "")`.
 * @param {string} text - Text to trim.
 * @returns {string} The text without trailing slashes.
 */
export function trimTrailingSlashes(text) {
	let end = text.length;
	while (end > 0 && text[end - 1] === "/") {
		end -= 1;
	}
	return text.slice(0, end);
}
