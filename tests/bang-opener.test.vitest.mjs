/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: tests/bang-opener.test.vitest.mjs
 *	@Date: 2026-12-19T12:00:00-08:00 (1797710400)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:27:06-08:00 (1797949626)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { describe, expect, it } from "vitest";
import { detector as cDetector } from "../src/detectors/c.mjs";
import { declarationCopySkipReason } from "../src/detectors/node.mjs";
import { isModeline } from "../src/detectors/top-lines.mjs";
import { findProjectHeader, replaceOrInsertHeader } from "../src/header/parser.mjs";

/**
 * @fileoverview A header opened with `/*!` is rewritten in place: the `!` belongs to the opener and
 * is not left behind as a block of its own.
 */

const NEXT = "/**\n *\t@Project: y\n *\t@Copyright: c\n */";
const BODY = "export const a = 1;\n";

describe("a header opened with /*!", () => {
	it("is found as one header", () => {
		const block = "/*!\n * @Project: x\n * @Copyright: c\n */\n";
		expect(findProjectHeader(`${block}\n${BODY}`, "/r/a.mjs")).toEqual({ start: 0, end: block.length + 1 });
	});

	it("is replaced with no block of its own left behind", () => {
		const { nextContent } = replaceOrInsertHeader(`/*!\n * @Project: x\n * @Copyright: c\n */\n\n${BODY}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${BODY}`);
	});

	it("is replaced the same way when the opener line carries text", () => {
		const { nextContent } = replaceOrInsertHeader(`/*! @Project: x\n * @Copyright: c\n */\n\n${BODY}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${BODY}`);
	});

	it("settles on the first run", () => {
		const first = replaceOrInsertHeader(`/*!\n * @Project: x\n * @Copyright: c\n */\n\n${BODY}`, NEXT, "/r/a.mjs");
		expect(replaceOrInsertHeader(first.nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
	});

	it("is replaced when the opener is /**!", () => {
		const { nextContent } = replaceOrInsertHeader(`/**!\n * @Project: x\n * @Copyright: c\n */\n\n${BODY}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${BODY}`);
	});

	it("is replaced with CRLF line endings", () => {
		const crlf = (/** @type {string} */ text) => text.replace(/\n/g, "\r\n");
		const { nextContent } = replaceOrInsertHeader(crlf(`/*!\n * @Project: x\n * @Copyright: c\n */\n\n${BODY}`), NEXT, "/r/a.mjs");
		expect(nextContent).toBe(crlf(`${NEXT}\n\n\n${BODY}`));
	});

	it("gets its missing close when it never closes, with no block of its own left behind", () => {
		const block = "/**\n * @fileoverview A.\n */\n\ncode();\n";
		const { nextContent } = replaceOrInsertHeader(`/*!\n * @Project: x\n * @Copyright: c\n\n${block}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${block}`);
	});

	it("is replaced when the unclosed header has text on the opener line", () => {
		const block = "/**\n * @fileoverview A.\n */\n\ncode();\n";
		const { nextContent } = replaceOrInsertHeader(`/*! @Project: x\n * @Copyright: c\n\n${block}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${block}`);
	});

	it("leaves a /*! banner that is not a header alone, with the header put above it", () => {
		const banner = "/*! license text */\n\n" + BODY;
		const { nextContent } = replaceOrInsertHeader(banner, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${banner}`);
	});

	it("reads /*! as the opener of a modeline comment", () => {
		expect(isModeline("/*! vim: set ts=2: */")).toBe(true);
	});

	it("leaves a multi-line /*! banner with a closer and no header field alone", () => {
		const banner = "/*!\n * license text\n * Copyright (c) someone\n */\n\n" + BODY;
		const { nextContent } = replaceOrInsertHeader(banner, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${banner}`);
	});

	it("is replaced when its first field is @Filename", () => {
		const { nextContent } = replaceOrInsertHeader(`/*!\n * @Filename: a.mjs\n * @Copyright: c\n */\n\n${BODY}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${BODY}`);
	});

	it("reads /**! as the opener of a modeline comment, and /*!vim: as not one", () => {
		expect(isModeline("/**! vim: set ts=2: */")).toBe(true);
		expect(isModeline("/*!vim: set ts=2: */")).toBe(false);
	});

	it("is the project's own C header, not third-party code, with a field on the opener line", () => {
		expect(cDetector.resolveContentSkipReason("/*! @Project: x\n * Copyright (c) someone\n */\nint a;\n")).toBeNull();
	});

	it("keeps a second ! as text, not part of the opener", () => {
		const { nextContent } = replaceOrInsertHeader(`/*!!\n * @Project: x\n * @Copyright: c\n */\n\n${BODY}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n/**\n *\t!\n */\n\n\n${BODY}`);
		expect(replaceOrInsertHeader(nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
	});

	it("reads the @Filename of a /*! declaration copy, and of one with the field on the opener line", () => {
		for (const opener of [
			"/*!\n * @Filename: /src/x.mts\n */",
			"/*! @Filename: /src/x.mts\n */",
			"/**!\n * @Filename: /src/x.mts\n */",
			"/*!@Filename: /src/x.mts\n */"
		]) {
			expect(declarationCopySkipReason(`${opener}\nexport {};\n`, "/repo/types/x.d.mts")).toMatch(/generated from x\.mts/);
		}
	});

	it("is the project's own C header when the field is on a later line of a /*! comment", () => {
		expect(cDetector.resolveContentSkipReason("/*!\n * @Project: x\n * Copyright (c) someone\n */\nint a;\n")).toBeNull();
	});

	it("is replaced in a file whose syntax opens with /* (CSS)", () => {
		const css = "/*!\n * @Project: x\n * @Copyright: c\n */\n\na { color: red; }\n";
		const next = "/*\n *\t@Project: y\n *\t@Copyright: c\n */";
		const { nextContent } = replaceOrInsertHeader(css, next, "/r/a.css");
		expect(nextContent).toBe(`${next}\n\n\na { color: red; }\n`);
	});

	it("is not read as an opener on a later line of the comment", () => {
		expect(findProjectHeader("/*\n *! @Project: x\n */\n\ncode();\n", "/r/a.mjs")).toBeNull();
	});

	it("still reads // and /// field lines of a C header", () => {
		for (const opener of ["//", "///"]) {
			expect(cDetector.resolveContentSkipReason(`${opener} @Project: x\n/* Copyright (c) someone */\nint a;\n`)).toBeNull();
		}
	});

	it("takes stars after the ! as part of the opener", () => {
		const { nextContent } = replaceOrInsertHeader(`/*!*\n * @Project: x\n * @Copyright: c\n */\n\n${BODY}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${BODY}`);
	});
});
