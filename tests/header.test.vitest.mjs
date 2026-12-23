/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: tests/header.test.vitest.mjs
 *	@Date: 2026-03-01T17:59:32-08:00 (1772416772)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:27:24-08:00 (1797949644)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { describe, expect, it } from "vitest";
import { buildHeader } from "../src/header/template.mjs";
import { findProjectHeader, replaceOrInsertHeader } from "../src/header/parser.mjs";

describe("header/template + parser", () => {
	it("builds canonical header", () => {
		const header = buildHeader({
			absoluteFilePath: "/repo/src/a.mjs",
			projectRoot: "/repo",
			projectName: "my-project",
			authorName: "Test Author",
			authorEmail: "test@example.com",
			createdAt: { date: "2026-01-01 00:00:00 +00:00", timestamp: 1767225600 },
			lastModifiedAt: { date: "2026-01-02 00:00:00 +00:00", timestamp: 1767312000 },
			copyrightStartYear: 2013,
			companyName: "Catalyzed Motivation Inc.",
			currentYear: 2026
		});

		expect(header).toContain("@Project: my-project");
		expect(header).toContain("@Filename: src/a.mjs");
		expect(header).toContain("Copyright (c) 2013-2026");
		expect(header).toContain("Catalyzed Motivation Inc. All rights reserved.");
		expect(header).not.toContain("Inc.. All rights reserved.");
	});

	it("finds project header when present", () => {
		const content = `/**\n *\t@Project: x\n */\n\nexport const value = 1;\n`;
		const found = findProjectHeader(content);
		expect(found).toEqual({ start: 0, end: 24 });
	});

	it("returns null when no header or no project tag", () => {
		expect(findProjectHeader("export const value = 1;\n")).toBeNull();
		expect(findProjectHeader("/**\n * generic doc\n */\nconst value = 1;\n")).toBeNull();
	});

	it("inserts header when absent", () => {
		const content = "\n\nexport const value = 1;\n";
		const replacement = replaceOrInsertHeader(content, "/**\\n *\\t@Project: x\\n */");
		expect(replacement.changed).toBe(true);
		expect(replacement.nextContent.startsWith("/**")).toBe(true);
	});

	it("inserts header after shebang when absent", () => {
		const content = "#!/usr/bin/env node\n\nconsole.log('hi');\n";
		const replacement = replaceOrInsertHeader(content, "/**\\n *\\t@Project: x\\n */", "/repo/src/cli.mjs");
		expect(replacement.changed).toBe(true);
		expect(replacement.nextContent.startsWith("#!/usr/bin/env node\n/**")).toBe(true);
	});

	it("replaces header when present", () => {
		const content = `/**\n *\t@Project: old\n */\n\nexport const value = 1;\n`;
		const replacement = replaceOrInsertHeader(content, "/**\\n *\\t@Project: new\\n */");
		expect(replacement.changed).toBe(true);
		expect(replacement.nextContent).toContain("@Project: new");
		expect(replacement.nextContent).not.toContain("@Project: old");
	});

	it("finds and replaces header after shebang", () => {
		const content = "#!/usr/bin/env node\n/**\n *\t@Project: old\n */\n\nconsole.log('x');\n";
		const found = findProjectHeader(content, "/repo/src/cli.mjs");
		expect(found).not.toBeNull();

		const replacement = replaceOrInsertHeader(content, "/**\\n *\\t@Project: new\\n */", "/repo/src/cli.mjs");
		expect(replacement.nextContent.startsWith("#!/usr/bin/env node\n/**")).toBe(true);
		expect(replacement.nextContent).toContain("@Project: new");
		expect(replacement.nextContent).not.toContain("@Project: old");
	});

	it("replaces stacked duplicate project headers with a single header", () => {
		const content = "/**\n *\t@Project: first\n */\n\n/**\n *\t@Project: second\n */\n\nexport const value = 1;\n";
		const replacement = replaceOrInsertHeader(content, "/**\\n *\\t@Project: canonical\\n */", "/repo/src/file.mjs");

		expect(replacement.nextContent).toContain("@Project: canonical");
		expect(replacement.nextContent).not.toContain("@Project: first");
		expect(replacement.nextContent).not.toContain("@Project: second");
	});

	describe("block-comment header matching (regression: styled-token over-match data loss)", () => {
		const NEW = "/**\n *\t@Project: new\n */";

		it("preserves the body when an existing `**/` header precedes a `*/` inside a // comment", () => {
			const content = [
				"/**",
				" *\t@Project: old",
				" **/",
				"",
				"{",
				'\t"compilerOptions": { "x": true } // see /** @internal */ note',
				"}",
				""
			].join("\n");
			const { nextContent } = replaceOrInsertHeader(content, NEW, "/repo/tsconfig.jsonc");
			expect(nextContent).toContain("@Project: new");
			expect(nextContent).not.toContain("@Project: old");
			expect(nextContent).toContain('"compilerOptions"');
			expect(nextContent).toContain("see /** @internal */ note");
		});

		it("recognizes and replaces a `/*` single-asterisk opener without duplicating", () => {
			const content = ["/*", " *\t@Project: old", " */", "", "export const value = 1;"].join("\n");
			const { nextContent } = replaceOrInsertHeader(content, NEW, "/repo/src/a.js");
			expect(nextContent).toContain("@Project: new");
			expect(nextContent).not.toContain("@Project: old");
			expect(nextContent).toContain("export const value = 1;");
		});

		it("recognizes a tab-indented `\\t*/` closer as the header end", () => {
			const content = ["/**", " *\t@Project: old", "\t*/", "", "export const value = 1; // later */ token"].join("\n");
			const { nextContent } = replaceOrInsertHeader(content, NEW, "/repo/src/a.js");
			expect(nextContent).toContain("@Project: new");
			expect(nextContent).not.toContain("@Project: old");
			expect(nextContent).toContain("export const value = 1; // later */ token");
		});

		it("recognizes a `*/` closer at column 0", () => {
			const content = ["/**", " *\t@Project: old", "*/", "", "export const value = 1;"].join("\n");
			expect(findProjectHeader(content, "/repo/src/a.js")).not.toBeNull();
			const { nextContent } = replaceOrInsertHeader(content, NEW, "/repo/src/a.js");
			expect(nextContent).not.toContain("@Project: old");
			expect(nextContent).toContain("export const value = 1;");
		});

		it("leaves a // line comment containing /** */ intact below the header", () => {
			const content = ["/**", " *\t@Project: old", " */", "", "// foo /** bar */ baz", "code();"].join("\n");
			const { nextContent } = replaceOrInsertHeader(content, NEW, "/repo/src/a.js");
			expect(nextContent).toContain("// foo /** bar */ baz");
			expect(nextContent).toContain("code();");
		});

		it("does not corrupt a string literal containing */ below a `**/` header", () => {
			const content = ["/**", " *\t@Project: old", " **/", "", 'const s = "a*/b";'].join("\n");
			const { nextContent } = replaceOrInsertHeader(content, NEW, "/repo/src/a.js");
			expect(nextContent).not.toContain("@Project: old");
			expect(nextContent).toContain('const s = "a*/b";');
		});
	});

	it("replaces a header block longer than the old 40-line scan cap without duplicating it", () => {
		const oldFields = Array.from({ length: 45 }, (_, i) => ` *\t@Field${i}: value${i}`).join("\n");
		const content = `/**\n *\t@Project: old\n${oldFields}\n */\n\nexport const value = 1;\n`;
		const { nextContent } = replaceOrInsertHeader(content, "/**\\n *\\t@Project: new\\n */", "/repo/src/a.mjs");

		expect(nextContent.match(/@Project:/g)).toHaveLength(1);
		expect(nextContent).toContain("@Project: new");
		expect(nextContent).not.toContain("@Project: old");
		expect(nextContent).toContain("export const value = 1;");
	});

	it("inserts header after python shebang via detector", () => {
		const content = "#!/usr/bin/env python3\n\nprint('x')\n";
		const replacement = replaceOrInsertHeader(content, "#\t@Project: x", "/repo/src/app.py");
		expect(replacement.changed).toBe(true);
		expect(replacement.nextContent.startsWith("#!/usr/bin/env python3\n#\t@Project:")).toBe(true);
	});

	it("does not apply shebang preservation globally for unknown detector", () => {
		const content = "#!/usr/bin/env custom\n\nvalue\n";
		const replacement = replaceOrInsertHeader(content, "/**\\n *\\t@Project: x\\n */", "/repo/src/file.unknown");
		expect(replacement.changed).toBe(true);
		expect(replacement.nextContent.startsWith("/**")).toBe(true);
	});

	it("builds html comment headers for html files", () => {
		const header = buildHeader({
			absoluteFilePath: "/repo/src/page.html",
			projectRoot: "/repo",
			projectName: "my-project",
			authorName: "Test Author",
			authorEmail: "test@example.com",
			createdAt: { date: "2026-01-01 00:00:00 +00:00", timestamp: 1767225600 },
			lastModifiedAt: { date: "2026-01-02 00:00:00 +00:00", timestamp: 1767312000 },
			copyrightStartYear: 2013,
			companyName: "Catalyzed Motivation Inc.",
			currentYear: 2026
		});

		expect(header.startsWith("<!--")).toBe(true);
		expect(header).toContain("@Filename: src/page.html");
		const replacement = replaceOrInsertHeader("<html></html>\n", header, "/repo/src/page.html");
		expect(replacement.nextContent.startsWith("<!--")).toBe(true);
	});

	it("builds hash comment headers for python files", () => {
		const header = buildHeader({
			absoluteFilePath: "/repo/src/app.py",
			projectRoot: "/repo",
			projectName: "my-project",
			authorName: "Test Author",
			authorEmail: "test@example.com",
			createdAt: { date: "2026-01-01 00:00:00 +00:00", timestamp: 1767225600 },
			lastModifiedAt: { date: "2026-01-02 00:00:00 +00:00", timestamp: 1767312000 },
			copyrightStartYear: 2013,
			companyName: "Catalyzed Motivation Inc.",
			currentYear: 2026
		});

		expect(header.startsWith("#\n#\t@Project:")).toBe(true);
		const found = findProjectHeader(`${header}\n\nprint('x')\n`, "/repo/src/app.py");
		expect(found).not.toBeNull();
	});

	it("builds hash comment headers for yaml files", () => {
		const header = buildHeader({
			absoluteFilePath: "/repo/config/app.yaml",
			projectRoot: "/repo",
			projectName: "my-project",
			authorName: "Test Author",
			authorEmail: "test@example.com",
			createdAt: { date: "2026-01-01 00:00:00 +00:00", timestamp: 1767225600 },
			lastModifiedAt: { date: "2026-01-02 00:00:00 +00:00", timestamp: 1767312000 },
			copyrightStartYear: 2013,
			companyName: "Catalyzed Motivation Inc.",
			currentYear: 2026
		});

		expect(header.startsWith("#\n#\t@Project:")).toBe(true);
		expect(findProjectHeader(`${header}\n\nservice:\n  name: app\n`, "/repo/config/app.yaml")).not.toBeNull();
	});

	it("applies detector block syntax overrides for node files", () => {
		const syntaxOptions = {
			detectorSyntaxOverrides: {
				node: {
					blockStart: "/*",
					blockLinePrefix: " * ",
					blockEnd: " */"
				}
			}
		};

		const header = buildHeader({
			absoluteFilePath: "/repo/src/a.mjs",
			syntaxOptions,
			projectRoot: "/repo",
			projectName: "my-project",
			authorName: "Test Author",
			authorEmail: "test@example.com",
			createdAt: { date: "2026-01-01 00:00:00 +00:00", timestamp: 1767225600 },
			lastModifiedAt: { date: "2026-01-02 00:00:00 +00:00", timestamp: 1767312000 },
			copyrightStartYear: 2013,
			companyName: "Catalyzed Motivation Inc.",
			currentYear: 2026
		});

		expect(header.startsWith("/*\n")).toBe(true);
		const replacement = replaceOrInsertHeader("export const value = 1;\n", header, "/repo/src/a.mjs", syntaxOptions);
		expect(replacement.changed).toBe(true);
		expect(replacement.nextContent.startsWith("/*")).toBe(true);
	});

	it("applies detector line syntax overrides for python files", () => {
		const syntaxOptions = {
			detectorSyntaxOverrides: {
				python: {
					linePrefix: ";;",
					lineSeparator: " "
				}
			}
		};

		const header = buildHeader({
			absoluteFilePath: "/repo/src/app.py",
			syntaxOptions,
			projectRoot: "/repo",
			projectName: "my-project",
			authorName: "Test Author",
			authorEmail: "test@example.com",
			createdAt: { date: "2026-01-01 00:00:00 +00:00", timestamp: 1767225600 },
			lastModifiedAt: { date: "2026-01-02 00:00:00 +00:00", timestamp: 1767312000 },
			copyrightStartYear: 2013,
			companyName: "Catalyzed Motivation Inc.",
			currentYear: 2026
		});

		expect(header.startsWith(";;\n;; @Project:")).toBe(true);
		expect(findProjectHeader(`${header}\n\nprint('x')\n`, "/repo/src/app.py", syntaxOptions)).not.toBeNull();
	});

	it("supports empty line separator override for line-comment detectors", () => {
		const syntaxOptions = {
			detectorSyntaxOverrides: {
				python: {
					lineSeparator: ""
				}
			}
		};

		const header = buildHeader({
			absoluteFilePath: "/repo/src/app.py",
			syntaxOptions,
			projectRoot: "/repo",
			projectName: "my-project",
			authorName: "Test Author",
			authorEmail: "test@example.com",
			createdAt: { date: "2026-01-01 00:00:00 +00:00", timestamp: 1767225600 },
			lastModifiedAt: { date: "2026-01-02 00:00:00 +00:00", timestamp: 1767312000 },
			copyrightStartYear: 2013,
			companyName: "Catalyzed Motivation Inc.",
			currentYear: 2026
		});

		expect(header.startsWith("#\n#@Project:")).toBe(true);
		expect(findProjectHeader(`${header}\n\nprint('x')\n`, "/repo/src/app.py", syntaxOptions)).not.toBeNull();
	});
});
