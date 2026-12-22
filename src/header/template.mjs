/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: src/header/template.mjs
 *	@Date: 2026-03-01T17:59:32-08:00 (1772416772)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:27:01-08:00 (1797949621)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { relative } from "node:path";
import { getHeaderSyntaxForFile, renderHeaderLines } from "./syntax.mjs";

/**
 * @fileoverview Header template builder used to generate normalized file headers.
 * @module fix-headers/header/template
 */

/**
 * Builds a normalized header block for a source file.
 * @param {{
 *  absoluteFilePath: string,
 *  language?: string,
 *  syntaxOptions?: { language?: string, enabledDetectors?: string[], disabledDetectors?: string[], forcedDetectors?: string[], detectorSyntaxOverrides?: Record<string, { linePrefix?: string, lineSeparator?: string, blockStart?: string, blockLinePrefix?: string, blockEnd?: string }>, spacing?: number, margin?: number },
 *  projectRoot: string,
 *  createdByName?: string,
 *  createdByEmail?: string,
 *  lastModifiedByName?: string,
 *  lastModifiedByEmail?: string,
 *  projectName: string,
 *  authorName: string,
 *  authorEmail: string,
 *  createdAt: {date: string, timestamp: number},
 *  lastModifiedAt: {date: string, timestamp: number},
 *  copyrightStartYear: number,
 *  companyName?: string | null,
 *  license?: string | null,
 *  currentYear: number
 * }} data - Header data. Without a `companyName` (null, undefined or blank), the `@Copyright`
 * line carries no holder: `Copyright (c) 2019-2026 All rights reserved.` A `license` string is written
 * as an `@License:` line right after `@Copyright`.
 * @returns {string} Header block text.
 */
export function buildHeader(data) {
	const relativePath = relative(data.projectRoot, data.absoluteFilePath).replace(/\\/g, "/");
	const syntax = getHeaderSyntaxForFile(data.absoluteFilePath, data.syntaxOptions || { language: data.language });
	const createdByName = data.createdByName || data.authorName;
	const createdByEmail = data.createdByEmail || data.authorEmail;
	const lastModifiedByName = data.lastModifiedByName || data.authorName;
	const lastModifiedByEmail = data.lastModifiedByEmail || data.authorEmail;
	const companyName = typeof data.companyName === "string" ? data.companyName.trim() : "";
	const holder = companyName.length > 0 ? `${companyName} ` : "";
	const headerLines = [
		`@Project: ${data.projectName}`,
		`@Filename: ${relativePath}`,
		`@Date: ${data.createdAt.date} (${data.createdAt.timestamp})`,
		`@Author: ${createdByName}`,
		`@Email: <${createdByEmail}>`,
		"-----",
		`@Last modified by: ${lastModifiedByName} (${lastModifiedByEmail})`,
		`@Last modified time: ${data.lastModifiedAt.date} (${data.lastModifiedAt.timestamp})`,
		"-----",
		`@Copyright: Copyright (c) ${data.copyrightStartYear}-${data.currentYear} ${holder}All rights reserved.`
	];

	// A `license` string is written as the `@License:` line; an empty one (a bare `@License:` line kept from the file) stays bare.
	if (typeof data.license === "string") {
		const license = data.license.trim();
		headerLines.push(license.length > 0 ? `@License: ${license}` : "@License:");
	}

	return renderHeaderLines(syntax, headerLines);
}
