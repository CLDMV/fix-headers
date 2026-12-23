/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: tests/unclosed-header.test.vitest.mjs
 *	@Date: 2026-12-19T12:00:00-08:00 (1797710400)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:27:29-08:00 (1797949649)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { fixHeaders } from "../src/core/fix-headers.mjs";
import { findProjectHeader, getUnclosedCommentSkipReason, replaceOrInsertHeader } from "../src/header/parser.mjs";
import { cleanupWorkspace, createWorkspace, writeWorkspaceFile } from "./helpers/workspace.mjs";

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
		const bodies = ["f(); /* c */\ng();\n", "const s = '*/';\nh();\n", "x = 1; /* a\n b */\ny();\n"];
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

	it("works for CSS block headers", () => {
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

	it("closes an unclosed header that has no closer and no later comment", () => {
		const content = "/**\n *\t@Project: x\n\ncode();\n";
		expect(findProjectHeader(content, "/r/a.mjs")).toEqual({ start: 0, end: content.indexOf("code();") });
		expect(replaceOrInsertHeader(content, NEXT, "/r/a.mjs").nextContent).toBe(`${NEXT}\n\n\ncode();\n`);
		expect(replaceOrInsertHeader("/**\n *\t@Project: x\n *\n", NEXT, "/r/a.mjs").nextContent).toBe(`${NEXT}\n`);
	});

	it("leaves a closed header whose closer line has code after it as closed", () => {
		for (const closerLine of ["*/ code();", "**/ code();", " license */ code();"]) {
			const content = `/**\n * @Project: z\n${closerLine}\n`;
			const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
			expect(nextContent.match(/\*\//g).length).toBe(nextContent.match(/\/\*/g).length);
			expect(nextContent).toContain("code();");
			expect(replaceOrInsertHeader(nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
		}
	});

	it("closes a second header-like comment that never closed, keeping a string holding the closer as code", () => {
		const first = "/*\n * @Project: z\ntext\n */\n";
		const closed = replaceOrInsertHeader(`${first}/*\n *\t@Filename: f\n\ncode();\n`, NEXT, "/r/a.mjs").nextContent;
		expect(closed.match(/\*\//g).length).toBe(closed.match(/\/\*/g).length);
		expect(closed).toContain("code();");
		const content = `${first}/*\n *\t@Filename: f\n\nconst s = "*/";\n`;
		const result = replaceOrInsertHeader(content, NEXT, "/r/a.mjs").nextContent;
		expect(result).toContain('const s = "*/";\n');
		expect(replaceOrInsertHeader(result, NEXT, "/r/a.mjs").changed).toBe(false);
	});

	it("leaves a closed header whose last line is text ending in the closer as closed", () => {
		for (const content of [
			"/**\n * @Project: x\nsome prose */\ncode();\n",
			"/**\n * @Project: x\n * notes\nmore notes */\ncode();\n",
			"/**\r\n * @Project: x\r\nsome prose */\r\ncode();\r\n"
		]) {
			expect(findProjectHeader(content, "/r/a.mjs")).toEqual({ start: 0, end: content.indexOf("code();") });
			const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
			expect(nextContent.match(/\*\//g).length).toBe(nextContent.match(/\/\*/g).length);
			expect(nextContent).toContain("prose */".replace("prose */", content.includes("notes") ? "more notes" : "some prose"));
		}
	});

	it("leaves a file alone when its first comment never closed and no header can be told from it", () => {
		const shapes = [
			"/**\nCopyright foo\n * @Project: x\n\nconst s = '*/';\nh();\n",
			"/*\nMIT License\n\n/**\n * @Project: x\n */\ncode();\n",
			"/* TODO\n/* @Project: x\n *\t@Copyright: c\n */\ncode();\n"
		];
		for (const content of shapes) {
			expect(getUnclosedCommentSkipReason(content, "/r/a.mjs")).toMatch(/never closes/);
			const result = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
			expect(result.changed).toBe(false);
			expect(result.nextContent).toBe(content);
			expect(findProjectHeader(content, "/r/a.mjs")).toBeNull();
		}
		expect(getUnclosedCommentSkipReason(`${UNCLOSED}\n${BLOCK}`, "/r/a.mjs")).toBeNull();
	});

	it("skips such a file in a run, reports why, and leaves the file as it was", async () => {
		const workspace = await createWorkspace("unclosed-header-skip");
		try {
			await writeWorkspaceFile(join(workspace, "package.json"), JSON.stringify({ name: "unclosed" }, null, 2));
			const content = "/*\nMIT License\n\n/**\n * @Project: x\n */\ncode();\n";
			await writeWorkspaceFile(join(workspace, "src", "a.mjs"), content);
			await writeWorkspaceFile(join(workspace, "src", "b.mjs"), `${UNCLOSED}\n${BLOCK}`);
			const result = await fixHeaders({ cwd: workspace, input: "src", authorName: "A", authorEmail: "a@example.com" });
			expect(result.skipped).toEqual([{ file: join("src", "a.mjs"), reason: expect.stringMatching(/never closes/) }]);
			expect(await readFile(join(workspace, "src", "a.mjs"), "utf8")).toBe(content);
			const fixed = await readFile(join(workspace, "src", "b.mjs"), "utf8");
			expect(fixed.split("/**").length - 1).toBe(2);
			expect(fixed.split("*/").length - 1).toBe(2);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("reports an undecidable comment in a declaration file too", async () => {
		const workspace = await createWorkspace("unclosed-header-declaration");
		try {
			await writeWorkspaceFile(join(workspace, "package.json"), JSON.stringify({ name: "unclosed" }, null, 2));
			const content = "/**\n *\t@Filename: a.mts\n/* x */ code();\n";
			await writeWorkspaceFile(join(workspace, "src", "a.d.mts"), content);
			const result = await fixHeaders({ cwd: workspace, input: "src", authorName: "A", authorEmail: "a@example.com" });
			expect(result.skipped.map((entry) => entry.reason)).toEqual([expect.stringMatching(/never closes/)]);
			expect(await readFile(join(workspace, "src", "a.d.mts"), "utf8")).toBe(content);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("leaves a file alone when a line after an unclosed header could be comment text or code", () => {
		const shapes = [
			"/*\n *\t@Project: x\n\n  * { margin: 0 }\n/* c */\na{color:red}\n",
			"/**\n *\t@Project: x\n *\n\t*\tmixed tab\n\nfoo();\n/** d */\n",
			"/**\n *\t@Project: x\ntext no star\n/** doc */\nfoo();\n",
			"/**\n *\t@Project: x\n Copyright (c) 2020 Foo\n * more\nconst a = 1;\n",
			`/**\n *\t@Project: x\n${" * line\n".repeat(250)}`
		];
		for (const content of shapes) {
			expect(getUnclosedCommentSkipReason(content, "/r/a.mjs")).toMatch(/never closes/);
			expect(replaceOrInsertHeader(content, NEXT, "/r/a.mjs").nextContent).toBe(content);
		}
	});

	it("keeps a closed comment longer than the scan window closed", () => {
		const content = `/**\n * @Project: x\n${" * line\n".repeat(250)} */\ncode();\n`;
		const { nextContent } = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
		expect(nextContent.split("*/").length - 1).toBe(nextContent.split("/*").length - 1);
		expect(nextContent.endsWith("code();\n")).toBe(true);
		expect(replaceOrInsertHeader(nextContent, NEXT, "/r/a.mjs").changed).toBe(false);
	});

	it("leaves a file alone when the comment after an unclosed header closes inside code", () => {
		for (const code of ['x = "*/";\n', "f(a */ b);\n"]) {
			const content = `${UNCLOSED}\n/* note\n${code}`;
			expect(getUnclosedCommentSkipReason(content, "/r/a.mjs")).toMatch(/never closes/);
			expect(replaceOrInsertHeader(content, NEXT, "/r/a.mjs").nextContent).toBe(content);
		}
	});

	it("leaves an unclosed header alone when blank lines, an indent or a shebang gap come before it", () => {
		for (const lead of ["\n", "\n\n", "#!/usr/bin/env node\n\n", " ", "\t"]) {
			const content = `${lead}${UNCLOSED}\n${BLOCK}`;
			expect(getUnclosedCommentSkipReason(content, "/r/a.mjs")).toMatch(/never closes/);
			expect(replaceOrInsertHeader(content, NEXT, "/r/a.mjs").nextContent).toBe(content);
		}
		const closed = `\n${NEXT}\n\ncode();\n`;
		expect(getUnclosedCommentSkipReason(closed, "/r/a.mjs")).toBeNull();
	});

	it("leaves a comment that never closes anywhere alone unless it is a header ending where code starts", () => {
		for (const content of [
			"/*\n* @Project: x\n\nconst a = 1;\n",
			"/**\nDesc here\n * @Project: x\n\nfoo();\n",
			"/*\n * MIT license\n\nconst a = 1;\n",
			"/**\n * @Project: x\nCopyright 2020 Foo; all rights reserved.\n\nfoo();\n"
		]) {
			expect(getUnclosedCommentSkipReason(content, "/r/a.mjs")).toMatch(/never closes/);
			expect(replaceOrInsertHeader(content, NEXT, "/r/a.mjs").nextContent).toBe(content);
		}
		const header = "/**\n * @Project: x\n\nfoo(); /* trailing */\n";
		expect(getUnclosedCommentSkipReason(header, "/r/a.mjs")).toBeNull();
	});

	it("does not skip a closed license comment, whatever its text holds", () => {
		for (const content of [
			"/*\n This is the project's license\n don't remove */\ncode();\n",
			'/*\nLicense "MIT"\nstop "here" */\ncode();\n',
			"/*\nLicense text\nsee a//b here */\ncode();\n",
			"/*\r\n it's\r\n it's */\r\ncode();\r\n",
			"/*\n a's\n b's */\n/*\n c's\n d's */\nx();\n",
			"/*\n license /* x\n more */\ncode();\n",
			"/*\n license\n text*/code();\n",
			"/*\nA\n*/ /* b */\ncode();\n"
		]) {
			expect(getUnclosedCommentSkipReason(content, "/r/a.mjs")).toBeNull();
		}
	});

	it("does not skip a closed header whose closer line holds quotes or a URL", () => {
		for (const content of [
			"/**\n * @Project: x\n * @Filename: a.mjs\n see http://a.b */\ncode();\n",
			"/*\n@Project: x\n@Filename: a.mjs\nit's done */\n",
			'/**\n * @Project: x\n say "hi" */\ncode();\n'
		]) {
			expect(getUnclosedCommentSkipReason(content, "/r/a.mjs")).toBeNull();
		}
	});

	it("skips and replaces agree when lines that must come first sit under the header", () => {
		const content =
			"/**\n * @Project: x\n * @Filename: a.mjs\n * @Copyright: c\n */\n#!/usr/bin/env node\n\n/**\n * @Project: x\n * @Filename: a.mjs\n/* a */\n";
		const reason = getUnclosedCommentSkipReason(content, "/r/a.mjs");
		const result = replaceOrInsertHeader(content, NEXT, "/r/a.mjs");
		expect(result.changed === false).toBe(reason !== null);
	});

	it("keeps a closed header closed when text ends with the closer and code follows, or text holds /*", () => {
		for (const [content, file] of [
			["/*\n * @Project: x\n copyright */a{color:red}\n", "/r/a.css"],
			["/**\n * @Project: x\n x */foo();\n", "/r/a.mjs"],
			["/*\n * @Project: x\nlicense text (see /* nested)\n */\nfoo();\n", "/r/a.mjs"]
		]) {
			expect(getUnclosedCommentSkipReason(content, file)).toBeNull();
			expect(findProjectHeader(content, file)?.end).toBe(content.search(/(?:a\{color|foo\(\))/));
			const { nextContent } = replaceOrInsertHeader(content, NEXT, file);
			if (!content.includes("nested")) {
				expect(nextContent.match(/\*\//g).length).toBe(nextContent.match(/\/\*/g).length);
			}
		}
	});

	it("does not skip a closed header because a later comment, with no header field, never closes", () => {
		for (const content of ["/**\n * @Project: x\n */\n/*\nfoo();\n", "/**\n * @Project: x\n */\n/* TODO fix\nfoo();\n"]) {
			expect(getUnclosedCommentSkipReason(content, "/r/a.mjs")).toBeNull();
		}
	});

	it("skips a long comment whose only closer is in code, and keeps a long comment that closes", () => {
		const long = ` * line\n`.repeat(250);
		expect(getUnclosedCommentSkipReason(`/*\n * @Project: x\n${long}foo(); /* c */\n`, "/r/a.mjs")).toMatch(/never closes/);
		expect(getUnclosedCommentSkipReason(`/*\n * @Project: x\n${long} */\nfoo();\n`, "/r/a.mjs")).toBeNull();
	});

	it("reads a closer after a balanced quote as closing, and skips a `//` line holding the closer", () => {
		for (const [content, file] of [
			['/*\n * @Project: x\nsee "MIT"*/\n.a{}\n', "/r/a.css"],
			['/**\n * @Project: x\nsee "MIT"*/\nfoo();\n', "/r/a.mjs"]
		]) {
			expect(getUnclosedCommentSkipReason(content, file)).toBeNull();
		}
		const css = "/*\n * @Project: x\n// comment */\n.a{}\n";
		expect(getUnclosedCommentSkipReason(css, "/r/a.css")).toMatch(/never closes/);
		expect(replaceOrInsertHeader(css, "/*\n *\t@Project: y\n */", "/r/a.css").nextContent).toBe(css);
	});

	it("repairs an unclosed header up to the scan window and skips one that runs past it", () => {
		const header = (lines) => `/**\n *\t@Project: x\n${" * line\n".repeat(lines)}`;
		expect(getUnclosedCommentSkipReason(header(150), "/r/a.mjs")).toBeNull();
		expect(getUnclosedCommentSkipReason(header(250), "/r/a.mjs")).toMatch(/never closes/);
	});

	it("handles BOM, shebang, PHP and JSONC prefixes", () => {
		const cases = [
			["\uFEFF", "/r/a.mjs"],
			["#!/usr/bin/env node\n", "/r/a.mjs"],
			["<?php\n", "/r/a.php"],
			["", "/r/a.jsonc"]
		];
		for (const [lead, file] of cases) {
			const content = `${lead}${UNCLOSED}\n${BLOCK}`;
			const { nextContent } = replaceOrInsertHeader(content, NEXT, file);
			expect(nextContent.startsWith(lead)).toBe(true);
			expect(nextContent).toContain(BLOCK);
			expect(nextContent.split("/**").length - 1).toBe(2);
			expect(replaceOrInsertHeader(nextContent, NEXT, file).changed).toBe(false);
		}
	});

	it("does not treat a /* inside a closed header as an unclosed one", () => {
		const content = "/**\n *\t@Project: x\n *\t@Copyright: c\n */\n\n/* note */\ncode();\n";
		expect(findProjectHeader(content, "/r/a.mjs")).toEqual({ start: 0, end: content.indexOf("/* note */") });
	});
});
