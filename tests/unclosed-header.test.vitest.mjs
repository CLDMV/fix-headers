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

	it("closes an unclosed header above code, keeping the code and the next comment's one opener", () => {
		const content = `${UNCLOSED}\nconst a = 1;\nfunction f() {}\n\n/** doc */\nf();\n`;
		const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\nconst a = 1;\nfunction f() {}\n\n/** doc */\nf();\n`);
		expect(replaceOrInsertHeader(nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
	});

	it("closes an unclosed header whose next comment follows with no blank line", () => {
		for (const next of ["/* c */\ncode();\n", "/** doc\n * more\n */\ncode();\n"]) {
			const { nextContent } = replaceOrInsertHeader(`${UNCLOSED.replace(/ \*\n$/, "")}${next}`, NEXT, "/r/a.mjs");
			expect(nextContent).toBe(`${NEXT}\n\n\n${next}`);
			expect(replaceOrInsertHeader(nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
		}
	});

	it("never writes a second opener and never drops code, in CRLF files either", () => {
		const shapes = [
			`${UNCLOSED}\nconst a = 1;\n\n/** doc */\nf();\n`,
			`${UNCLOSED}/** doc */\nf();\n`,
			`${UNCLOSED}\n// line comment\nconst b = 2;\n/* c */\nf();\n`
		];
		for (const shape of shapes) {
			for (const content of [shape, shape.replace(/\n/g, "\r\n")]) {
				const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
				expect(nextContent).not.toMatch(/\/\*\*\r?\n\/\*/);
				expect(nextContent.match(/\/\*/g).length).toBe(content.match(/\/\*/g).length);
				expect(nextContent.match(/\*\//g).length).toBe(nextContent.match(/\/\*/g).length);
				for (const code of ["f();", "const a = 1;", "const b = 2;", "// line comment"]) {
					expect(nextContent.includes(code)).toBe(content.includes(code));
				}
			}
		}
	});

	it("keeps the text an unclosed header holds, below the closed header", () => {
		const content = "/**\n * @Project: x\n * Hello world\n *\n\n/* c */\ncode();\n";
		const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
		expect(nextContent).toContain("Hello world");
		expect(nextContent).toContain("/* c */\ncode();");
		expect(nextContent).not.toMatch(/\/\*\*\r?\n\/\*/);
		expect(nextContent.match(/\*\//g).length).toBe(nextContent.match(/\/\*/g).length);
	});

	it("keeps column-0 * lines in CSS as code", () => {
		const css = "/*\n *\t@Project: x\n\n* { margin: 0 }\n/* c */\na{color:red}\n";
		const { nextContent } = replaceOrInsertHeader(css, "/*\n *\t@Project: y\n */", "/r/a.css");
		expect(nextContent).toBe("/*\n *\t@Project: y\n */\n\n\n* { margin: 0 }\n/* c */\na{color:red}\n");
	});

	it("keeps code with a /* or */ inside it, and never writes a second opener", () => {
		const bodies = ["f(); /* c */\ng();\n", "const s = '*/';\nh();\n", "// see */ here\nh();\n", "x = 1; /* a\n b */\ny();\n"];
		for (const body of bodies) {
			const content = `${UNCLOSED}\n${body}`;
			const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
			expect(nextContent).toBe(`${NEXT}\n\n\n${body}`);
			expect(replaceOrInsertHeader(nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
		}
	});

	it("still reads a closed header holding unstarred text as closed", () => {
		const content = "/**\n *\t@Project: x\nsome prose\n */\ncode();\n";
		expect(findProjectHeader(content, "/r/a.mjs")).toEqual({ start: 0, end: content.indexOf("code();") });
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

	it("reads a bare /* line inside a header as the next comment, never writing a second opener", () => {
		const content = "/**\n *\t@Project: x\n/* weird\n *\t@Copyright: c\n */\ncode();\n";
		const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
		expect(nextContent).toBe(`${NEXT}\n\n\n/* weird\n *\t@Copyright: c\n */\ncode();\n`);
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
