/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: src/detectors/rust.mjs
 *	@Date: 2026-03-01T17:59:32-08:00 (1772416772)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:26:47-08:00 (1797949607)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { extname } from "node:path";

/**
 * @fileoverview Rust detector implementation.
 * @module fix-headers/detectors/rust
 */

const extensions = [".rs"];

/**
 * Resolves Rust comment syntax.
 * @param {string} filePath - File path.
 * @returns {{kind: "block", blockStart: string, blockLinePrefix: string, blockEnd: string} | null} Syntax descriptor.
 */
function resolveRustCommentSyntax(filePath) {
	const extension = extname(filePath).toLowerCase();
	if (extensions.includes(extension)) {
		return {
			kind: "block",
			blockStart: "/**",
			blockLinePrefix: " *\t",
			blockEnd: " */"
		};
	}
	return null;
}

export const detector = {
	id: "rust",
	extensions,
	enabledByDefault: true,
	// Rust skips a first line starting with `#!` (a cargo script's shebang) unless it opens an
	// inner attribute (`#![...]`); anywhere else `#!` is a syntax error.
	keepsAboveHeader: (line, index) => index === 0 && line.startsWith("#!") && !/^#!\s*\[/.test(line),
	resolveCommentSyntax(filePath) {
		return resolveRustCommentSyntax(filePath);
	}
};
