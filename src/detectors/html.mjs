/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: src/detectors/html.mjs
 *	@Date: 2026-03-01T17:59:32-08:00 (1772416772)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:26:44-08:00 (1797949604)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { extname } from "node:path";

/**
 * @fileoverview HTML detector implementation.
 * @module fix-headers/detectors/html
 */

const extensions = [".html", ".htm"];

/**
 * Resolves HTML comment syntax for HTML-like files.
 * @param {string} filePath - File path.
 * @returns {{kind: "html", blockStart: string, blockLinePrefix: string, blockEnd: string} | null} Syntax descriptor.
 */
function resolveHtmlCommentSyntax(filePath) {
	const extension = extname(filePath).toLowerCase();
	if (extensions.includes(extension)) {
		return {
			kind: "html",
			blockStart: "<!--",
			blockLinePrefix: "\t",
			blockEnd: "-->"
		};
	}
	return null;
}

export const detector = {
	id: "html",
	extensions,
	enabledByDefault: true,
	resolveCommentSyntax(filePath) {
		return resolveHtmlCommentSyntax(filePath);
	}
};
