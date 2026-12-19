/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: tests/unclosed-header.test.vitest.mjs
 *	@Date: 2026-12-19T12:00:00-08:00 (1797710400)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-19T12:00:00-08:00 (1797710400)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

import { describe, expect, it } from "vitest";
import { findProjectHeader, replaceOrInsertHeader } from "../src/header/parser.mjs";

/**
 * @fileoverview A file header that never closes, followed by a comment block of its own, gets
 * its missing close and nothing else: the next block keeps its one opener (#249).
 */

const NEXT = "/**\n *\t@Project: y\n *\t@Copyright: c\n */";
const UNCLOSED = "/**\n *\n *\t@Project: x\n *\t-----\n *\t@Copyright: c\n *\n";
const BLOCK = "/**\n * @fileoverview A.\n * @module a\n */\n\ncode();\n";

describe("a header with no closing */ (#249)", () => {
	it("ends the header before the next comment block", () => {
		const content = `${UNCLOSED}\n${BLOCK}`;
		expect(findProjectHeader(content, "/r/a.mjs")).toEqual({ start: 0, end: content.indexOf("/**\n * @fileoverview") });
	});

	it("adds the close once and keeps the next block's single opener", () => {
		const { nextContent } = replaceOrInsertHeader(`${UNCLOSED}\n${BLOCK}`, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${BLOCK}`);
		expect(nextContent.split("/**").length - 1).toBe(2);
	});

	it("is a no-op on a second run", () => {
		const first = replaceOrInsertHeader(`${UNCLOSED}\n${BLOCK}`, NEXT, "/r/a.mjs");
		expect(replaceOrInsertHeader(first.nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
	});

	it("handles a CRLF file", () => {
		const content = `${UNCLOSED}\n${BLOCK}`.replace(/\n/g, "\r\n");
		const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n${BLOCK}`.replace(/\n/g, "\r\n"));
	});

	it("handles an unclosed header followed by a /* block", () => {
		const plain = replaceOrInsertHeader(`${UNCLOSED}\n/* note */\ncode();\n`, NEXT, "/r/a.mjs").nextContent;
		expect(plain).toBe(`${NEXT}\n\n\n/* note */\ncode();\n`);
	});

	it("handles a tab-indented opener", () => {
		const out = replaceOrInsertHeader(`${UNCLOSED}\n\t/* note */\ncode();\n`, NEXT, "/r/a.mjs").nextContent;
		expect(out).toBe(`${NEXT}\n\n\n\t/* note */\ncode();\n`);
	});

	it("keeps code between an unclosed header and the next comment (that shape is not repaired)", () => {
		const content = `${UNCLOSED}\nconst a = 1;\nfunction f() {}\n\n/** doc */\nf();\n`;
		const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
		expect(nextContent).toContain("const a = 1;\nfunction f() {}");
		expect(nextContent).toContain("f();");
	});

	it("works for CSS and PHP block headers", () => {
		const css = replaceOrInsertHeader(
			"/*\n *\t@Project: x\n *\n\n/* c */\na{color:red}\n",
			"/*\n *\t@Project: y\n */",
			"/r/a.css"
		).nextContent;
		expect(css).toContain("/* c */\na{color:red}");
		expect(css.split("/*").length - 1).toBe(2);
	});

	it("ends a header at a blank line followed by a /* line, and keeps the rest of that comment intact", () => {
		const content = "/**\n *\t@Project: x\n\n/* weird\n *\t@Copyright: c\n */\ncode();\n";
		const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n/* weird\n *\t@Copyright: c\n */\ncode();\n`);
		expect(replaceOrInsertHeader(nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
	});

	it("keeps a closed header holding a bare /* line whole", () => {
		const content = "/**\n *\t@Project: x\n/* weird\n *\t@Copyright: c\n */\ncode();\n";
		expect(findProjectHeader(content, "/r/a.mjs")).toEqual({ start: 0, end: content.indexOf("code();") });
	});

	it("still leaves an unclosed comment with no later opener alone", () => {
		const content = "/**\n *\t@Project: x\n\ncode();\n";
		expect(findProjectHeader(content, "/r/a.mjs")).toBeNull();
	});

	it("does not treat a /* inside a closed header as an unclosed one", () => {
		const content = "/**\n *\t@Project: x\n *\t@Copyright: c\n */\n\n/* note */\ncode();\n";
		expect(findProjectHeader(content, "/r/a.mjs")).toEqual({ start: 0, end: content.indexOf("/* note */") });
	});
});
