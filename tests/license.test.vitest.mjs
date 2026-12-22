/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: tests/license.test.vitest.mjs
 *	@Date: 2026-12-20T00:00:00-08:00 (1797753600)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:27:28-08:00 (1797949648)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArgs, runCli } from "../src/cli.mjs";
import { fixHeaders } from "../src/core/fix-headers.mjs";
import { resolveLicenseOption } from "../src/header/license.mjs";
import { cleanupWorkspace, createWorkspace, writeWorkspaceFile } from "./helpers/workspace.mjs";

/**
 * @fileoverview The `license` option writes an `@License: <id> (see <file>)` header line (#262).
 */

const IDENTITY = { authorName: "License Tester", authorEmail: "license@example.com", companyName: "Catalyzed Motivation Inc." };

/**
 * Creates a workspace holding a package.json, a LICENSE file and a header-less source file.
 * @param {string} name - Workspace name.
 * @param {{ manifest?: Record<string, unknown>, files?: string[] }} [parts] - Extra package.json fields and the license files to create.
 * @returns {Promise<string>} Workspace path.
 */
async function createLicenseWorkspace(name, { manifest = {}, files = ["LICENSE"] } = {}) {
	const workspace = await createWorkspace(name);
	await writeWorkspaceFile(join(workspace, "package.json"), JSON.stringify({ name: "license-line", ...manifest }, null, 2));
	for (const file of files) {
		await writeWorkspaceFile(join(workspace, file), "license text\n");
	}
	await writeWorkspaceFile(join(workspace, "src", "a.mjs"), "export const a = 1;\n");
	return workspace;
}

/**
 * Runs fixHeaders in a workspace with a fixed identity.
 * @param {string} workspace - Workspace path.
 * @param {Record<string, unknown>} [options] - Extra options.
 * @returns {Promise<Awaited<ReturnType<typeof fixHeaders>>>} The report.
 */
function run(workspace, options = {}) {
	return fixHeaders({ cwd: workspace, ...IDENTITY, gitignore: false, ...options });
}

/**
 * Runs a callback in a fresh workspace and removes it afterwards.
 * @param {string} name - Workspace name.
 * @param {Parameters<typeof createLicenseWorkspace>[1]} parts - Workspace parts.
 * @param {(workspace: string, read: (file?: string) => Promise<string>) => Promise<void>} body - Test body.
 * @returns {Promise<void>} Completion promise.
 */
async function inWorkspace(name, parts, body) {
	const workspace = await createLicenseWorkspace(name, parts);
	try {
		await body(workspace, (file = "src/a.mjs") => readFile(join(workspace, file), "utf8"));
	} finally {
		await cleanupWorkspace(workspace);
	}
}

/**
 * Returns the `@License:` lines of a file.
 * @param {string} content - File content.
 * @returns {string[]} The values after each `@License:`.
 */
function licenseLines(content) {
	return [...content.matchAll(/@License: (.*)$/gm)].map((match) => match[1].replace(/\r$/, ""));
}

describe("license option: the @License line", () => {
	it("writes the line right after @Copyright, in the header", async () => {
		await inWorkspace("license-line", {}, async (workspace, read) => {
			const report = await run(workspace, { license: { id: "Apache-2.0" } });
			expect(report.filesUpdated).toBe(1);
			expect(report.licenseWarnings).toBeUndefined();
			const content = await read();
			expect(content).toMatch(/\n \*\t@Copyright: [^\n]*\n \*\t@License: Apache-2\.0 \(see LICENSE\)\n \*\n \*\/\n/);
		});
	});

	it("takes the id from package.json with license: true", async () => {
		await inWorkspace("license-true", { manifest: { license: "MIT" } }, async (workspace, read) => {
			await run(workspace, { license: true });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
		});
	});

	it("takes the id from package.json when only a file is given", async () => {
		await inWorkspace("license-file-only", { manifest: { license: "MIT" }, files: ["docs/LICENSE.txt"] }, async (workspace, read) => {
			await run(workspace, { license: { file: "docs/LICENSE.txt" } });
			expect(licenseLines(await read())).toEqual(["MIT (see docs/LICENSE.txt)"]);
		});
	});

	it("writes a license id as given, an expression included", async () => {
		await inWorkspace("license-expression", {}, async (workspace, read) => {
			await run(workspace, { license: { id: "(MIT OR Apache-2.0)" } });
			expect(licenseLines(await read())).toEqual(["(MIT OR Apache-2.0) (see LICENSE)"]);
		});
	});

	it("writes UNLICENSED with no file", async () => {
		await inWorkspace("license-unlicensed", { files: [] }, async (workspace, read) => {
			const report = await run(workspace, { license: { id: "UNLICENSED" } });
			expect(licenseLines(await read())).toEqual(["UNLICENSED (all rights reserved)"]);
			expect(report.licenseWarnings).toBeUndefined();
		});
	});

	it("writes `SEE LICENSE IN <file>` as `see <file>`", async () => {
		await inWorkspace(
			"license-see",
			{ manifest: { license: "SEE LICENSE IN legal/TERMS.md" }, files: ["legal/TERMS.md"] },
			async (workspace, read) => {
				const report = await run(workspace, { license: true });
				expect(licenseLines(await read())).toEqual(["see legal/TERMS.md"]);
				expect(report.licenseWarnings).toBeUndefined();
			}
		);
	});

	it("uses the file's own comment style and line ending", async () => {
		await inWorkspace("license-styles", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "ci.yml"), "name: ci\n");
			await writeWorkspaceFile(join(workspace, "src", "a.mjs"), "export const a = 1;\r\nexport const b = 2;\r\n");
			await run(workspace, { license: { id: "MIT" } });
			expect(await read("ci.yml")).toMatch(/\n#\t@Copyright: [^\n]*\n#\t@License: MIT \(see LICENSE\)\n#\n/);
			const crlf = await read();
			expect(crlf).toContain("\r\n *\t@License: MIT (see LICENSE)\r\n");
			expect(crlf.replace(/\r\n/g, "")).not.toContain("\n");
		});
	});

	it("writes no line for file types that cannot hold a header", async () => {
		await inWorkspace("license-skipped", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "data.json"), '{"a":1}\n');
			const report = await run(workspace, { license: { id: "MIT" }, input: "data.json" });
			expect(report.filesSkipped).toBe(1);
			expect(await read("data.json")).toBe('{"a":1}\n');
		});
	});

	it("keeps text moved out of the header and an extra @Copyright next to the line", async () => {
		await inWorkspace("license-with-text", {}, async (workspace, read) => {
			await writeWorkspaceFile(
				join(workspace, "src", "a.mjs"),
				"/**\n *\t@Project: license-line\n *\t@Filename: src/a.mjs\n *\t@Copyright: Copyright (c) 2013 Catalyzed Motivation Inc. All rights reserved.\n *\t@Copyright: Copyright (c) 2013 Other Corp. All rights reserved.\n *\n *\tA description line.\n */\n\nexport const a = 1;\n"
			);
			await run(workspace, { license: { id: "MIT" } });
			const content = await read();
			expect(licenseLines(content)).toEqual(["MIT (see LICENSE)"]);
			expect(content).toContain("A description line.");
			expect(content).toContain("Other Corp.");
			expect(content.indexOf("@License")).toBeLessThan(content.indexOf("A description line."));
		});
	});
});

describe("license option: license file", () => {
	it.each([
		[["LICENSE.md"], "LICENSE.md"],
		[["LICENSE.txt"], "LICENSE.txt"],
		[["COPYING"], "COPYING"],
		[["COPYING.md"], "COPYING.md"],
		[["COPYING", "LICENSE.txt"], "LICENSE.txt"],
		[["LICENSE.md", "LICENSE"], "LICENSE"]
	])("finds %j and points at %s", async (files, expected) => {
		await inWorkspace("license-detect", { files }, async (workspace, read) => {
			const report = await run(workspace, { license: { id: "MIT" } });
			expect(licenseLines(await read())).toEqual([`MIT (see ${expected})`]);
			expect(report.licenseWarnings).toBeUndefined();
		});
	});

	it("writes LICENSE and warns when no license file exists", async () => {
		await inWorkspace("license-detect-none", { files: [] }, async (workspace, read) => {
			const report = await run(workspace, { license: { id: "MIT" } });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
			expect(report.licenseWarnings).toHaveLength(1);
			expect(report.licenseWarnings[0]).toMatch(/no license file/);
		});
	});

	it("uses license.file as given and warns when it does not exist", async () => {
		await inWorkspace("license-explicit-file", {}, async (workspace, read) => {
			const report = await run(workspace, { license: { id: "MIT", file: "legal/NOTICE" } });
			expect(licenseLines(await read())).toEqual(["MIT (see legal/NOTICE)"]);
			expect(report.licenseWarnings).toHaveLength(1);
			expect(report.licenseWarnings[0]).toContain("legal/NOTICE");
		});
	});

	it("prints the warning on the command line without failing the run", async () => {
		await inWorkspace("license-warning-cli", { files: [] }, async (workspace) => {
			const lines = [];
			const code = await runCli(["--cwd", workspace, "--license", "MIT", "--author-name", "T", "--author-email", "t@example.com"], {
				stdout: (message) => lines.push(message),
				stderr: () => {}
			});
			expect(code).toBe(0);
			expect(lines.some((line) => line.startsWith("warning: license: no license file"))).toBe(true);
		});
	});
});

describe("license option: reruns", () => {
	it("changes nothing when the option is unchanged", async () => {
		await inWorkspace("license-idempotent", {}, async (workspace, read) => {
			await run(workspace, { license: { id: "Apache-2.0" } });
			const first = await read();
			const report = await run(workspace, { license: { id: "Apache-2.0" } });
			expect(report.filesUpdated).toBe(0);
			expect(await read()).toBe(first);
		});
	});

	it("rewrites the line in place when the id or the file changes", async () => {
		await inWorkspace("license-replace", { files: ["LICENSE", "LICENSE.md"] }, async (workspace, read) => {
			await run(workspace, { license: { id: "Apache-2.0" } });
			expect((await run(workspace, { license: { id: "MIT" } })).filesUpdated).toBe(1);
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
			expect((await run(workspace, { license: { id: "MIT", file: "LICENSE.md" } })).filesUpdated).toBe(1);
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE.md)"]);
		});
	});

	it("drops a repeated @License line", async () => {
		await inWorkspace("license-duplicate", {}, async (workspace, read) => {
			await run(workspace, { license: { id: "MIT" } });
			const once = await read();
			await writeFile(
				join(workspace, "src", "a.mjs"),
				once.replace(" *\t@License: MIT (see LICENSE)\n", " *\t@License: MIT (see LICENSE)\n *\t@License: MIT (see LICENSE)\n"),
				"utf8"
			);
			await run(workspace, { license: { id: "MIT" } });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
		});
	});

	it("keeps an existing @License line as it is when the option is omitted or false", async () => {
		await inWorkspace("license-kept", {}, async (workspace, read) => {
			await run(workspace, { license: { id: "MIT" } });
			const withLine = await read();
			expect((await run(workspace)).filesUpdated).toBe(0);
			expect((await run(workspace, { license: false })).filesUpdated).toBe(0);
			expect(await read()).toBe(withLine);
			// A header rewrite for another reason still carries the line over unchanged.
			await writeFile(join(workspace, "src", "a.mjs"), withLine.replace("@Project: license-line", "@Project: stale"), "utf8");
			await run(workspace);
			const regenerated = await read();
			expect(regenerated).toContain("@Project: license-line");
			expect(licenseLines(regenerated)).toEqual(["MIT (see LICENSE)"]);
		});
	});

	it("keeps an empty @License: line as it is when the option is omitted or false", async () => {
		await inWorkspace("license-empty-kept", {}, async (workspace, read) => {
			await run(workspace);
			const path = join(workspace, "src", "a.mjs");
			await writeFile(path, (await read()).replace(/( \*\t@Copyright: [^\n]*\n)/, "$1 *\t@License:\n"), "utf8");
			const before = await read();
			expect((await run(workspace)).filesUpdated).toBe(0);
			expect(await read()).toBe(before);
			expect(before).toMatch(/\n \*\t@License:\n/);
			// Another header rewrite carries the bare line over.
			await writeFile(path, before.replace("@Project: license-line", "@Project: stale"), "utf8");
			await run(workspace);
			expect(await read()).toMatch(/@Project: license-line[\s\S]*\n \*\t@License:\n/);
		});
	});

	it("writes no line when the option is omitted or false", async () => {
		await inWorkspace("license-default", {}, async (workspace, read) => {
			await run(workspace);
			await run(workspace, { license: false });
			expect(await read()).not.toContain("@License");
		});
	});
});

describe("license option: reporting", () => {
	it("treats a changed @License line like any regenerated field: counted, never written on dry run or check", async () => {
		await inWorkspace("license-dry", {}, async (workspace, read) => {
			await run(workspace);
			const before = await read();
			for (const mode of [{ dryRun: true }, { check: true }]) {
				const report = await run(workspace, { license: { id: "MIT" }, ...mode });
				expect(report.filesUpdated).toBe(1);
				expect(report.changes[0].changed).toBe(true);
			}
			expect(await read()).toBe(before);
		});
	});

	it("does not fail --check by itself: the exit code follows date drift only", async () => {
		await inWorkspace("license-check-exit", {}, async (workspace) => {
			await run(workspace);
			const code = await runCli(
				["--cwd", workspace, "--check", "--license", "MIT", "--author-name", "T", "--author-email", "t@example.com"],
				{
					stdout: () => {},
					stderr: () => {}
				}
			);
			expect(code).toBe(0);
		});
	});

	it("lists the field in the sample issues and the diff", async () => {
		await inWorkspace("license-sample", {}, async (workspace) => {
			await run(workspace, { license: { id: "Apache-2.0" } });
			const report = await run(workspace, { license: { id: "MIT" }, dryRun: true, sampleOutput: true });
			const sample = report.changes[0].sample;
			expect(sample.issues).toContainEqual({ field: "license", previous: "Apache-2.0 (see LICENSE)", detected: "MIT (see LICENSE)" });
			expect(sample.diff).toContain("-");
			expect(sample.diff).toContain("+ *\t@License: MIT (see LICENSE)");
		});
	});

	it("lists no license issue when the line is unchanged", async () => {
		await inWorkspace("license-sample-same", {}, async (workspace) => {
			await run(workspace, { license: { id: "MIT" } });
			const report = await run(workspace, {
				license: { id: "MIT" },
				dryRun: true,
				sampleOutput: true,
				forceAuthorUpdate: true,
				spacing: 2
			});
			expect(report.changes[0].sample.issues.map((issue) => issue.field)).not.toContain("license");
		});
	});

	it("restamps @Last modified time when only the line changed, as any header rewrite does", async () => {
		await inWorkspace("license-restamp", {}, async (workspace, read) => {
			await run(workspace);
			const path = join(workspace, "src", "a.mjs");
			await writeFile(
				path,
				(await read()).replace(/@Last modified time: .*/, "@Last modified time: 2026-01-01 00:00:00 -08:00 (1767254400)"),
				"utf8"
			);
			await run(workspace, { license: { id: "MIT" } });
			expect(await read()).not.toContain("(1767254400)");
		});
	});
});

describe("license option: validation", () => {
	it.each([
		["a simple id", "MIT"],
		["an expression", "(MIT OR Apache-2.0)"],
		["an expression with an exception", "GPL-3.0-only WITH Classpath-exception-2.0"],
		["an or-later id", "Apache-2.0+"],
		["a LicenseRef", "LicenseRef-Internal"]
	])("accepts %s", async (_label, id) => {
		const resolved = await resolveLicenseOption({ id, file: "LICENSE" }, "/nonexistent");
		expect(resolved.value).toBe(`${id} (see LICENSE)`);
	});

	it("accepts UNLICENSED and SEE LICENSE IN <file>", async () => {
		expect((await resolveLicenseOption({ id: "UNLICENSED" }, "/nonexistent")).value).toBe("UNLICENSED (all rights reserved)");
		expect((await resolveLicenseOption({ id: "SEE LICENSE IN TERMS.md" }, "/nonexistent")).value).toBe("see TERMS.md");
	});

	it("returns null when the option is off", async () => {
		expect(await resolveLicenseOption(undefined, "/nonexistent")).toBeNull();
		expect(await resolveLicenseOption(null, "/nonexistent")).toBeNull();
		expect(await resolveLicenseOption(false, "/nonexistent")).toBeNull();
	});

	it.each([
		["GPLv3", 'license: license.id is "GPLv3", which is not a valid SPDX license expression (did you mean "GPL-3.0-only"?)'],
		["GPLv2", 'license: license.id is "GPLv2", which is not a valid SPDX license expression (did you mean "GPL-2.0-only"?)'],
		["Apache 2.0", 'license: license.id is "Apache 2.0", which is not a valid SPDX license expression (did you mean "Apache-2.0"?)'],
		["Apache2", 'license: license.id is "Apache2", which is not a valid SPDX license expression (did you mean "Apache-2.0"?)'],
		["mit", 'license: license.id is "mit", which is not a valid SPDX license expression (did you mean "MIT"?)'],
		["unlicensed", 'license: license.id is "unlicensed", which is not a valid SPDX license expression (did you mean "UNLICENSED"?)'],
		["BSD", 'license: license.id is "BSD", which is not a valid SPDX license expression'],
		["Copyright 2018", 'license: license.id is "Copyright 2018", which is not a valid SPDX license expression'],
		["MIT OR", 'license: license.id is "MIT OR", which is not a valid SPDX license expression']
	])("rejects the id %j", async (id, message) => {
		await expect(resolveLicenseOption({ id }, "/nonexistent")).rejects.toThrow(TypeError);
		await expect(resolveLicenseOption({ id }, "/nonexistent")).rejects.toThrow(
			new RegExp(`^${message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)
		);
	});

	it("names package.json as the source of an invalid value from license: true", async () => {
		await inWorkspace("license-invalid-package", { manifest: { license: "GPLv3" } }, async (workspace, read) => {
			await expect(run(workspace, { license: true })).rejects.toThrow(
				'license: package.json "license" is "GPLv3", which is not a valid SPDX license expression (did you mean "GPL-3.0-only"?)'
			);
			expect(await read()).toBe("export const a = 1;\n");
		});
	});

	it("rejects an invalid id before touching any file", async () => {
		await inWorkspace("license-before-touch", {}, async (workspace, read) => {
			await expect(run(workspace, { license: { id: "Copyright 2018" } })).rejects.toThrow(TypeError);
			expect(await read()).toBe("export const a = 1;\n");
		});
	});

	it("rejects a missing license: no package.json field, or an empty id", async () => {
		await inWorkspace("license-missing", {}, async (workspace, read) => {
			await expect(run(workspace, { license: true })).rejects.toThrow(TypeError);
			await expect(run(workspace, { license: true })).rejects.toThrow(/no license/);
			await expect(run(workspace, { license: {} })).rejects.toThrow(/no license/);
			await expect(run(workspace, { license: { id: "  " } })).rejects.toThrow(/empty/);
			expect(await read()).toBe("export const a = 1;\n");
		});
	});

	it("rejects a package.json license that is only an empty string", async () => {
		await inWorkspace("license-empty-package", { manifest: { license: "" } }, async (workspace) => {
			await expect(run(workspace, { license: true })).rejects.toThrow(/no license/);
		});
	});

	it.each([
		["a string", "MIT", /license option/],
		["a number", 3, /license option/],
		["an array", ["MIT"], /license option/],
		["an unknown key", { id: "MIT", text: "x" }, /unknown key "text"/],
		["a non-string id", { id: 5 }, /license\.id/],
		["a non-string file", { id: "MIT", file: 4 }, /license\.file/],
		["an empty file", { id: "MIT", file: " " }, /license\.file/]
	])("rejects %s with a TypeError", async (_label, license, pattern) => {
		await inWorkspace("license-shape", {}, async (workspace) => {
			await expect(run(workspace, { license })).rejects.toThrow(TypeError);
			await expect(run(workspace, { license })).rejects.toThrow(pattern);
		});
	});

	it("accepts a deprecated id with a warning naming the current ids", async () => {
		const gpl = await resolveLicenseOption({ id: "GPL-3.0", file: "LICENSE" }, "/nonexistent");
		expect(gpl.value).toBe("GPL-3.0 (see LICENSE)");
		expect(gpl.warnings).toEqual(
			expect.arrayContaining(['license: "GPL-3.0" is a deprecated SPDX license id; use "GPL-3.0-only" or "GPL-3.0-or-later" instead'])
		);
		const plus = await resolveLicenseOption({ id: "GPL-3.0+", file: "LICENSE" }, "/nonexistent");
		expect(plus.warnings).toEqual(
			expect.arrayContaining(['license: "GPL-3.0+" is a deprecated SPDX license id; use "GPL-3.0-or-later" instead'])
		);
		const fine = await resolveLicenseOption({ id: "GPL-3.0-only", file: "LICENSE" }, "/nonexistent");
		expect(fine.warnings).toEqual(["license: the license file LICENSE does not exist in the project root"]);
	});

	it("reports a deprecated package.json id in the run's warnings and still writes the line", async () => {
		await inWorkspace("license-deprecated", { manifest: { license: "GPL-3.0" } }, async (workspace, read) => {
			const report = await run(workspace, { license: true });
			expect(licenseLines(await read())).toEqual(["GPL-3.0 (see LICENSE)"]);
			expect(report.licenseWarnings).toEqual([
				'license: "GPL-3.0" is a deprecated SPDX license id; use "GPL-3.0-only" or "GPL-3.0-or-later" instead'
			]);
		});
	});
});

describe("license option: CLI and config", () => {
	it("parses --license <id>", () => {
		expect(parseCliArgs(["--license", "MIT"]).options.license).toEqual({ id: "MIT" });
	});

	it("parses --license package as license: true", () => {
		expect(parseCliArgs(["--license", "package"]).options.license).toBe(true);
	});

	it("parses --license-file with and without an id", () => {
		expect(parseCliArgs(["--license", "MIT", "--license-file", "docs/LICENSE.md"]).options.license).toEqual({
			id: "MIT",
			file: "docs/LICENSE.md"
		});
		expect(parseCliArgs(["--license-file", "docs/LICENSE.md", "--license", "MIT"]).options.license).toEqual({
			id: "MIT",
			file: "docs/LICENSE.md"
		});
		expect(parseCliArgs(["--license-file", "docs/LICENSE.md"]).options.license).toEqual({ file: "docs/LICENSE.md" });
		expect(parseCliArgs(["--license", "package", "--license-file", "docs/LICENSE.md"]).options.license).toEqual({
			file: "docs/LICENSE.md"
		});
	});

	it("parses --no-license as license: false and rejects it with --license", () => {
		expect(parseCliArgs(["--no-license"]).options.license).toBe(false);
		expect(() => parseCliArgs(["--no-license", "--license", "MIT"])).toThrow(/--no-license/);
		expect(() => parseCliArgs(["--license-file", "x", "--no-license"])).toThrow(/--no-license/);
	});

	it("requires a value for --license and --license-file", () => {
		expect(() => parseCliArgs(["--license"])).toThrow(/--license/);
		expect(() => parseCliArgs(["--license", "MIT", "--license-file"])).toThrow(/--license-file/);
	});

	it("lists the flags in --help", async () => {
		const lines = [];
		await runCli(["--help"], { stdout: (message) => lines.push(message), stderr: () => {} });
		const help = lines.join("\n");
		expect(help).toContain("--license <id|package>");
		expect(help).toContain("--license-file <path>");
		expect(help).toContain("--no-license");
	});

	it("writes the line from the command line, and --no-license overrides a config's license", async () => {
		await inWorkspace("license-cli", {}, async (workspace, read) => {
			const identity = ["--author-name", "T", "--author-email", "t@example.com"];
			const code = await runCli(["--cwd", workspace, "--license", "MIT", ...identity], { stdout: () => {}, stderr: () => {} });
			expect(code).toBe(0);
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
			await writeWorkspaceFile(join(workspace, "fh.json"), JSON.stringify({ license: { id: "Apache-2.0" } }));
			await runCli(["--cwd", workspace, "--config", "fh.json", "--no-license", ...identity], { stdout: () => {}, stderr: () => {} });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
		});
	});

	it("reads license from a config file and merges it through extends", async () => {
		await inWorkspace("license-config", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "base.json"), JSON.stringify({ license: { id: "Apache-2.0", file: "LICENSE" } }));
			await writeWorkspaceFile(join(workspace, "own.json"), JSON.stringify({ extends: "./base.json", license: { id: "MIT" } }));
			await run(workspace, { configFile: "own.json" });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
		});
	});
});

describe("license option: monorepos and file paths", () => {
	/**
	 * Adds a package with its own package.json (and license files) under packages/x, with a source file.
	 * @param {string} workspace - Workspace path.
	 * @param {Record<string, unknown>} manifest - The package's package.json fields.
	 * @param {string[]} files - License files to create in the package.
	 * @returns {Promise<void>} Completion promise.
	 */
	async function addPackage(workspace, manifest, files) {
		await writeWorkspaceFile(join(workspace, "packages", "x", "package.json"), JSON.stringify({ name: "pkg-x", ...manifest }));
		for (const file of files) {
			await writeWorkspaceFile(join(workspace, "packages", "x", file), "license text\n");
		}
		await writeWorkspaceFile(join(workspace, "packages", "x", "src", "b.mjs"), "export const b = 1;\n");
	}

	it("resolves license: true per project root: the package's own id and license file", async () => {
		await inWorkspace("license-mono", { manifest: { license: "MIT" } }, async (workspace, read) => {
			await addPackage(workspace, { license: "ISC" }, ["LICENSE.md"]);
			const report = await run(workspace, { license: true });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
			expect(licenseLines(await read("packages/x/src/b.mjs"))).toEqual(["ISC (see LICENSE.md)"]);
			expect(report.licenseWarnings).toBeUndefined();
		});
	});

	it("looks the license file up in each root with an explicit id", async () => {
		await inWorkspace("license-mono-id", { manifest: { license: "MIT" } }, async (workspace, read) => {
			await addPackage(workspace, { license: "ISC" }, ["COPYING"]);
			await run(workspace, { license: { id: "Apache-2.0" } });
			expect(licenseLines(await read())).toEqual(["Apache-2.0 (see LICENSE)"]);
			expect(licenseLines(await read("packages/x/src/b.mjs"))).toEqual(["Apache-2.0 (see COPYING)"]);
		});
	});

	it("labels a warning from a package with its folder", async () => {
		await inWorkspace("license-mono-warning", { manifest: { license: "MIT" } }, async (workspace) => {
			await addPackage(workspace, { license: "ISC" }, []);
			const report = await run(workspace, { license: true });
			expect(report.licenseWarnings).toHaveLength(1);
			expect(report.licenseWarnings[0]).toMatch(/^license \(packages\/x\): no license file/);
		});
	});

	it("stops with nothing written when any root's license is invalid", async () => {
		await inWorkspace("license-mono-invalid", { manifest: { license: "MIT" } }, async (workspace, read) => {
			await addPackage(workspace, { license: "GPLv3" }, ["LICENSE"]);
			await expect(run(workspace, { license: true })).rejects.toThrow(
				'license: packages/x/package.json "license" is "GPLv3", which is not a valid SPDX license expression (did you mean "GPL-3.0-only"?)'
			);
			expect(await read()).toBe("export const a = 1;\n");
			expect(await read("packages/x/src/b.mjs")).toBe("export const b = 1;\n");
		});
	});

	it("names the package's package.json when it has no license", async () => {
		await inWorkspace("license-mono-missing", { manifest: { license: "MIT" } }, async (workspace, read) => {
			await addPackage(workspace, {}, ["LICENSE"]);
			await expect(run(workspace, { license: true })).rejects.toThrow(
				'license: the project has no license: packages/x/package.json "license" is missing; set it or give license.id'
			);
			expect(await read()).toBe("export const a = 1;\n");
		});
	});

	it("gives a headerless declaration the header its headerless source was just given, as without license", async () => {
		await inWorkspace("license-declaration-recovery", {}, async (workspace, read) => {
			await rm(join(workspace, "src", "a.mjs"));
			await writeWorkspaceFile(join(workspace, "tsconfig.json"), JSON.stringify({ compilerOptions: { rootDir: ".", outDir: "types" } }));
			await writeWorkspaceFile(join(workspace, "types", "src", "x.d.mts"), 'export function x(): number;\nimport { y } from "./y.mjs";\n');
			// The source is created later than the declaration, so the two files' own creation times differ.
			await new Promise((done) => setTimeout(done, 1200));
			await writeWorkspaceFile(join(workspace, "src", "x.mjs"), 'import { y } from "./y.mjs";\nexport function x() { return y; }\n');
			await run(workspace);
			const source = await read("src/x.mjs");
			const declaration = await read("types/src/x.d.mts");
			expect(declaration).toMatch(/@Date: /);
			expect(declaration.match(/@Date: (.*)/)[1]).toBe(source.match(/@Date: (.*)/)[1]);
			expect(declaration).toContain("@Filename: types/src/x.d.mts");
			expect((await run(workspace)).filesUpdated).toBe(0);
		});
	});

	it("rejects an absolute license.file and one that leaves the project root", async () => {
		await inWorkspace("license-file-outside", {}, async (workspace, read) => {
			for (const file of ["/etc/LICENSE", "../LICENSE", "docs/../../LICENSE", "C:\\LICENSE"]) {
				await expect(run(workspace, { license: { id: "MIT", file } })).rejects.toThrow(TypeError);
				await expect(run(workspace, { license: { id: "MIT", file } })).rejects.toThrow(/license\.file/);
			}
			expect(await read()).toBe("export const a = 1;\n");
		});
	});

	it("warns and writes no line for `SEE LICENSE IN` a file outside the root", async () => {
		await inWorkspace("license-see-outside", { manifest: { license: "SEE LICENSE IN ../TERMS" } }, async (workspace, read) => {
			const report = await run(workspace, { license: true });
			expect(await read()).not.toContain("@License");
			expect(report.licenseWarnings).toHaveLength(1);
			expect(report.licenseWarnings[0]).toContain("../TERMS");
			expect(report.licenseWarnings[0]).toContain("(an existing line is kept)");
		});
	});

	it("keeps an existing @License line when the file is outside the root", async () => {
		await inWorkspace("license-see-outside-keep", {}, async (workspace, read) => {
			await run(workspace, { license: { id: "MIT" } });
			await writeWorkspaceFile(
				join(workspace, "package.json"),
				JSON.stringify({ name: "license-line", license: "SEE LICENSE IN ../TERMS" })
			);
			await run(workspace, { license: true });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
		});
	});

	it("rejects license: true with no package.json as a project with no license", async () => {
		await inWorkspace("license-no-manifest", {}, async (workspace) => {
			await rm(join(workspace, "package.json"));
			await expect(resolveLicenseOption(true, workspace)).rejects.toThrow(TypeError);
			await expect(resolveLicenseOption(true, workspace)).rejects.toThrow(/the project has no license/);
		});
	});

	it("keeps a plain Error for a package.json that does not parse", async () => {
		await inWorkspace("license-bad-manifest", {}, async (workspace) => {
			await writeFile(join(workspace, "package.json"), "{ not json", "utf8");
			const error = await resolveLicenseOption(true, workspace).catch((caught) => caught);
			expect(error).toBeInstanceOf(Error);
			expect(error).not.toBeInstanceOf(TypeError);
			expect(error.message).toMatch(/could not be parsed/);
		});
	});

	it("warns that license.file is ignored for UNLICENSED", async () => {
		const resolved = await resolveLicenseOption({ id: "UNLICENSED", file: "LICENSE" }, "/nonexistent");
		expect(resolved.value).toBe("UNLICENSED (all rights reserved)");
		expect(resolved.warnings).toEqual(["license: license.file LICENSE is ignored for UNLICENSED"]);
	});

	it("treats a wrapped @License continuation line like any wrapped field: text moved below the header", async () => {
		await inWorkspace("license-wrapped", {}, async (workspace, read) => {
			await writeWorkspaceFile(
				join(workspace, "src", "a.mjs"),
				"/**\n *\t@Project: license-line\n *\t@Filename: src/a.mjs\n *\t@License: MIT (see\n *\tLICENSE)\n */\n\nexport const a = 1;\n"
			);
			await run(workspace, { license: { id: "MIT" } });
			const content = await read();
			expect(licenseLines(content)).toEqual(["MIT (see LICENSE)"]);
			const [header, ...rest] = content.split(" */");
			expect(header.match(/LICENSE\)/g)).toHaveLength(1);
			expect(rest.join(" */")).toContain("\tLICENSE)");
		});
	});
});

describe("license option: config merging", () => {
	it("--license-file adds to the license a config sets", async () => {
		await inWorkspace("license-merge-file", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "docs", "L.md"), "x\n");
			await writeWorkspaceFile(join(workspace, "fh.json"), JSON.stringify({ license: { id: "Apache-2.0" } }));
			const identity = ["--author-name", "T", "--author-email", "t@example.com"];
			await runCli(["--cwd", workspace, "--config", "fh.json", "--license-file", "docs/L.md", ...identity], {
				stdout: () => {},
				stderr: () => {}
			});
			expect(licenseLines(await read())).toEqual(["Apache-2.0 (see docs/L.md)"]);
		});
	});

	it("--license replaces the id and keeps the file a config sets", async () => {
		await inWorkspace("license-merge-id", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "docs", "L.md"), "x\n");
			await writeWorkspaceFile(join(workspace, "fh.json"), JSON.stringify({ license: { id: "Apache-2.0", file: "docs/L.md" } }));
			const identity = ["--author-name", "T", "--author-email", "t@example.com"];
			await runCli(["--cwd", workspace, "--config", "fh.json", "--license", "MIT", ...identity], { stdout: () => {}, stderr: () => {} });
			expect(licenseLines(await read())).toEqual(["MIT (see docs/L.md)"]);
		});
	});

	it("merges an object passed to the API over the config's", async () => {
		await inWorkspace("license-merge-api", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "fh.json"), JSON.stringify({ license: { id: "Apache-2.0", file: "LICENSE" } }));
			await run(workspace, { configFile: "fh.json", license: { id: "ISC" } });
			expect(licenseLines(await read())).toEqual(["ISC (see LICENSE)"]);
		});
	});

	it("--license package clears the config's id and keeps its file", async () => {
		await inWorkspace("license-merge-package", { manifest: { license: "MIT" } }, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "docs", "L.md"), "x\n");
			await writeWorkspaceFile(join(workspace, "fh.json"), JSON.stringify({ license: { id: "Apache-2.0", file: "docs/L.md" } }));
			const identity = ["--author-name", "T", "--author-email", "t@example.com"];
			await runCli(["--cwd", workspace, "--config", "fh.json", "--license", "package", ...identity], {
				stdout: () => {},
				stderr: () => {}
			});
			expect(licenseLines(await read())).toEqual(["MIT (see docs/L.md)"]);
		});
	});

	it("--license package with --license-file clears the config's id and sets the file", async () => {
		await inWorkspace("license-merge-package-file", { manifest: { license: "MIT" } }, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "docs", "L.md"), "x\n");
			await writeWorkspaceFile(join(workspace, "fh.json"), JSON.stringify({ license: { id: "Apache-2.0", file: "LICENSE" } }));
			const identity = ["--author-name", "T", "--author-email", "t@example.com"];
			await runCli(["--cwd", workspace, "--config", "fh.json", "--license", "package", "--license-file", "docs/L.md", ...identity], {
				stdout: () => {},
				stderr: () => {}
			});
			expect(licenseLines(await read())).toEqual(["MIT (see docs/L.md)"]);
		});
	});

	it("--license-file alone keeps the config's id", async () => {
		await inWorkspace("license-merge-file-keeps-id", { manifest: { license: "MIT" } }, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "docs", "L.md"), "x\n");
			await writeWorkspaceFile(join(workspace, "fh.json"), JSON.stringify({ license: { id: "Apache-2.0" } }));
			const identity = ["--author-name", "T", "--author-email", "t@example.com"];
			await runCli(["--cwd", workspace, "--config", "fh.json", "--license-file", "docs/L.md", ...identity], {
				stdout: () => {},
				stderr: () => {}
			});
			expect(licenseLines(await read())).toEqual(["Apache-2.0 (see docs/L.md)"]);
		});
	});
});

describe("license option: @License only counts as a field at the start of a line", () => {
	/**
	 * Masks the fields a run stamps with the time.
	 * @param {string} content - File content.
	 * @returns {string} Content without those values.
	 */
	const masked = (content) => content.replace(/(@Date|@Last modified time):.*$/gm, "$1:");

	const FIELDS =
		" *\t@Project: license-line\n *\t@Filename: src/a.mjs\n *\t@Date: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t@Author: License Tester <license@example.com>\n *\t-----\n *\t@Last modified by: License Tester <license@example.com> (license@example.com)\n *\t@Last modified time: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t-----\n *\t@Copyright: Copyright (c) 2026 Catalyzed Motivation Inc. All rights reserved.\n";
	const SOURCES = [
		[
			"a description that mentions the tag",
			`/**\n${FIELDS} *\tThis file is under the @License: noted in README\n */\nexport const a = 1;\n`
		],
		[
			"a tag after another field's value",
			`/**\n${FIELDS.replace("@Project: license-line", "@Project: license-line — @License: none")} */\nexport const a = 1;\n`
		],
		["a tag in a header with no fields", "/**\n *\tThis file is under the @License: noted in README\n */\nexport const a = 1;\n"],
		["a tag after the text of a line comment", "// header: see @License: none\nexport const a = 1;\n"]
	];

	it.each(SOURCES)("does not read %s as a field without the option", async (_label, source) => {
		await inWorkspace("license-free-text", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "src/a.mjs"), source);
			await run(workspace);
			const after = await read();
			// Same output as with the tag spelled so that nothing could read it as a field.
			await writeWorkspaceFile(join(workspace, "src/a.mjs"), source.replaceAll("@License:", "@Licence:"));
			await run(workspace);
			expect(masked(after)).toBe(masked((await read()).replaceAll("@Licence:", "@License:")));
			expect(after).not.toMatch(/^[ \t]*(?:\*[ \t]*)?@License:/m);
		});
	});

	it("does not list a license issue for free text containing the tag", async () => {
		await inWorkspace("license-free-text-issues", {}, async (workspace) => {
			await writeWorkspaceFile(join(workspace, "src/a.mjs"), SOURCES[0][1]);
			const report = await run(workspace, { dryRun: true, sampleOutput: true });
			const issues = report.changes.flatMap((change) => change.sample?.issues ?? []);
			expect(issues.length).toBeGreaterThan(0);
			expect(issues.map((issue) => issue.field)).not.toContain("license");
		});
	});

	it("still reads a real @License line after a free-text mention", async () => {
		await inWorkspace("license-free-text-real", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "src/a.mjs"), "export const a = 1;\n");
			await run(workspace, { license: { id: "MIT" } });
			await run(workspace);
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
		});
	});
});

describe("license option: npm's British spellings", () => {
	it("accepts UNLICENCED like UNLICENSED", async () => {
		expect((await resolveLicenseOption({ id: "UNLICENCED" }, "/nonexistent")).value).toBe("UNLICENSED (all rights reserved)");
	});

	it("accepts SEE LICENCE IN <file> like SEE LICENSE IN <file>", async () => {
		expect((await resolveLicenseOption({ id: "SEE LICENCE IN TERMS.md" }, "/nonexistent")).value).toBe("see TERMS.md");
	});

	it("reads the British spellings from package.json", async () => {
		await inWorkspace(
			"license-british",
			{ manifest: { license: "SEE LICENCE IN legal/TERMS.md" }, files: ["legal/TERMS.md"] },
			async (workspace, read) => {
				await run(workspace, { license: true });
				expect(licenseLines(await read())).toEqual(["see legal/TERMS.md"]);
			}
		);
		await inWorkspace("license-british-un", { manifest: { license: "UNLICENCED" }, files: [] }, async (workspace, read) => {
			await run(workspace, { license: true });
			expect(licenseLines(await read())).toEqual(["UNLICENSED (all rights reserved)"]);
		});
	});
});

describe("license option: the line is read the way the header's own lines are", () => {
	/**
	 * Masks the fields a run stamps with the time.
	 * @param {string} content - File content.
	 * @returns {string} Content without those values.
	 */
	const masked = (content) => content.replace(/(@Date|@Last modified time)(:| \().*$/gm, "$1");

	it.each([
		["a star line of a .md header", "docs/a.md", "<!--\n@Project: x\n* @License: MIT\n-->\n\n# a\n"],
		["a star line of an HTML header", "docs/a.html", "<!--\n@Project: x\n* @License: MIT\n-->\n<p>a</p>\n"]
	])("leaves %s alone, as without the tag", async (_label, file, source) => {
		await inWorkspace("license-read-syntax", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, file), source);
			await run(workspace);
			const after = await read(file);
			await writeWorkspaceFile(join(workspace, file), source.replace("@License:", "@Licence:"));
			await run(workspace);
			expect(masked(after)).toBe(masked((await read(file)).replace("@Licence:", "@License:")));
			expect(licenseLines(after).length).toBeLessThanOrEqual(1);
			expect(after).not.toMatch(/^[ \t]*@License: MIT \(see/m);
		});
	});

	it("reads a star line of a star-less block header as the field it is", async () => {
		await inWorkspace("license-read-starless", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "src/b.mjs"), "/*\n @Project: x\n * @License: MIT\n*/\nexport const b = 1;\n");
			await run(workspace);
			expect(licenseLines(await read("src/b.mjs"))).toEqual(["MIT"]);
		});
	});

	it("keeps a @License line written after a custom line prefix", async () => {
		await inWorkspace("license-read-prefix", {}, async (workspace, read) => {
			const options = { detectorSyntaxOverrides: { python: { linePrefix: "REM" } } };
			await writeWorkspaceFile(join(workspace, "src/a.py"), "REM @Project: x\nREM @License: MIT (see LICENSE)\n\nprint(1)\n");
			await run(workspace, options);
			expect(licenseLines(await read("src/a.py"))).toEqual(["MIT (see LICENSE)"]);
			await run(workspace, options);
			expect(licenseLines(await read("src/a.py"))).toEqual(["MIT (see LICENSE)"]);
		});
	});

	it("lists no license issue for the same line in a custom prefix", async () => {
		await inWorkspace("license-read-prefix-issues", {}, async (workspace) => {
			const options = { detectorSyntaxOverrides: { python: { linePrefix: "REM" } } };
			await writeWorkspaceFile(join(workspace, "src/a.py"), "REM @Project: x\nREM @License: MIT (see LICENSE)\n\nprint(1)\n");
			const report = await run(workspace, { ...options, dryRun: true, sampleOutput: true });
			const issues = report.changes.flatMap((change) => change.sample?.issues ?? []);
			expect(issues.map((issue) => issue.field)).not.toContain("license");
		});
	});
});

describe("license option: a second @License line with another value is kept", () => {
	const HEADER =
		" *\t@Project: license-line\n *\t@Filename: src/a.mjs\n *\t@Date: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t@Author: License Tester <license@example.com>\n *\t-----\n *\t@Last modified by: License Tester <license@example.com> (license@example.com)\n *\t@Last modified time: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t-----\n *\t@Copyright: Copyright (c) 2026 Catalyzed Motivation Inc. All rights reserved.\n";

	it("keeps both lines when the option is off", async () => {
		await inWorkspace("license-dual-off", {}, async (workspace, read) => {
			await writeWorkspaceFile(
				join(workspace, "src/a.mjs"),
				`/**\n${HEADER} *\t@License: MIT (see LICENSE)\n *\t@License: Apache-2.0 (see LICENSE)\n */\nexport const a = 1;\n`
			);
			await run(workspace);
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)", "Apache-2.0 (see LICENSE)"]);
			await run(workspace);
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)", "Apache-2.0 (see LICENSE)"]);
		});
	});

	it("drops an exact repeat", async () => {
		await inWorkspace("license-dual-repeat", {}, async (workspace, read) => {
			await writeWorkspaceFile(
				join(workspace, "src/a.mjs"),
				`/**\n${HEADER} *\t@License: MIT (see LICENSE)\n *\t@License: MIT (see LICENSE)\n */\nexport const a = 1;\n`
			);
			await run(workspace);
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)"]);
		});
	});

	it("keeps the other value under the option, and drops one equal to the written value", async () => {
		await inWorkspace("license-dual-on", {}, async (workspace, read) => {
			await writeWorkspaceFile(
				join(workspace, "src/a.mjs"),
				`/**\n${HEADER} *\t@License: GPL-3.0-only (see LICENSE)\n *\t@License: Apache-2.0 (see LICENSE)\n *\t@License: MIT (see LICENSE)\n */\nexport const a = 1;\n`
			);
			await run(workspace, { license: { id: "MIT" } });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)", "Apache-2.0 (see LICENSE)"]);
		});
	});
});

describe("license option: a license file name that would close the comment", () => {
	it.each(["a*/b", "x-->y", "dir/LICENSE*/", "x--!>y", "LICENSE\nimport os", "LICENSE\rimport os"])(
		"rejects %s as license.file",
		async (file) => {
			await expect(resolveLicenseOption({ id: "MIT", file }, "/nonexistent")).rejects.toThrow(/would close the header's comment/);
			await expect(fixHeaders({ cwd: "/nonexistent", license: { id: "MIT", file } })).rejects.toThrow(TypeError);
		}
	);

	it.each(["SEE LICENSE IN a*/b", "SEE LICENSE IN x-->y", "SEE LICENSE IN x--!>y", "SEE LICENSE IN a\nb"])(
		"rejects %s as the id",
		async (id) => {
			const error = await resolveLicenseOption({ id }, "/nonexistent").catch((caught) => caught);
			expect(error).toBeInstanceOf(TypeError);
			expect(error.message).toMatch(/license\.id names the license file/);
			expect(error.message).toMatch(/would close the header's comment/);
		}
	);

	it("rejects it from package.json too, before any file is written", async () => {
		await inWorkspace("license-closer", { manifest: { license: "SEE LICENSE IN a*/b" } }, async (workspace, read) => {
			await expect(run(workspace, { license: true })).rejects.toThrow(/package\.json "license" names the license file/);
			expect(await read()).toBe("export const a = 1;\n");
		});
	});
});

describe("license option: a line break in the file name, and the flip of two licenses", () => {
	it("rejects a line break in license.file and writes nothing to a .py file", async () => {
		await inWorkspace("license-newline", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "src/c.py"), "print(1)\n");
			for (const file of ["LICENSE\nimport os", "LICENSE\rimport os"]) {
				await expect(run(workspace, { license: { id: "MIT", file } })).rejects.toThrow(/line break/);
			}
			expect(await read("src/c.py")).toBe("print(1)\n");
		});
	});

	it("keeps two licenses in order when an extra copyright line mentions the tag", async () => {
		await inWorkspace("license-flip", {}, async (workspace, read) => {
			const fields =
				" *\t@Project: license-line\n *\t@Filename: src/a.mjs\n *\t@Date: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t@Author: License Tester <license@example.com>\n *\t-----\n *\t@Last modified by: License Tester <license@example.com> (license@example.com)\n *\t@Last modified time: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t-----\n *\t@Copyright: Copyright (c) 2026 Catalyzed Motivation Inc. All rights reserved.\n";
			await writeWorkspaceFile(
				join(workspace, "src/a.mjs"),
				`/**\n${fields} *\t@Copyright: Copyright (c) 2020 Other Corp. @License: weird\n *\t@License: MIT (see LICENSE)\n *\t@License: Apache-2.0 (see LICENSE)\n */\nexport const a = 1;\n`
			);
			for (const options of [{}, { license: { id: "MIT" } }]) {
				await run(workspace, options);
				const first = await read();
				await run(workspace, options);
				expect((await read()).replace(/(@Last modified time):.*$/gm, "$1")).toBe(first.replace(/(@Last modified time):.*$/gm, "$1"));
				expect(licenseLines(first).filter((value) => value.includes("(see"))).toEqual(["MIT (see LICENSE)", "Apache-2.0 (see LICENSE)"]);
			}
		});
	});

	it("counts a later bare id of the written value as a repeat only with the option on", async () => {
		await inWorkspace("license-bare-id", {}, async (workspace, read) => {
			const fields =
				" *\t@Project: license-line\n *\t@Filename: src/a.mjs\n *\t@Date: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t@Author: License Tester <license@example.com>\n *\t-----\n *\t@Last modified by: License Tester <license@example.com> (license@example.com)\n *\t@Last modified time: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t-----\n *\t@Copyright: Copyright (c) 2026 Catalyzed Motivation Inc. All rights reserved.\n";
			const source = `/**\n${fields} *\t@License: Apache-2.0 (see LICENSE)\n *\t@License: Apache-2.0\n */\nexport const a = 1;\n`;
			await writeWorkspaceFile(join(workspace, "src/a.mjs"), source);
			await run(workspace);
			expect(licenseLines(await read())).toEqual(["Apache-2.0 (see LICENSE)", "Apache-2.0"]);
			await run(workspace, { license: { id: "Apache-2.0" } });
			expect(licenseLines(await read())).toEqual(["Apache-2.0 (see LICENSE)"]);
		});
	});
});

describe("license option: the id a line was made from, and a block of only @License lines below the header", () => {
	const FIELDS =
		" *\t@Project: license-line\n *\t@Filename: src/a.mjs\n *\t@Date: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t@Author: License Tester <license@example.com>\n *\t-----\n *\t@Last modified by: License Tester <license@example.com> (license@example.com)\n *\t@Last modified time: 2026-01-01T00:00:00-08:00 (1767254400)\n *\t-----\n *\t@Copyright: Copyright (c) 2026 Catalyzed Motivation Inc. All rights reserved.\n";

	it.each([
		["UNLICENSED", { id: "UNLICENSED" }, [], "UNLICENSED", ["UNLICENSED (all rights reserved)"]],
		["UNLICENCED", { id: "UNLICENCED" }, [], "UNLICENSED", ["UNLICENSED (all rights reserved)"]],
		["SEE LICENSE IN", { id: "SEE LICENSE IN LICENSE.md" }, ["LICENSE.md"], "SEE LICENSE IN LICENSE.md", ["see LICENSE.md"]],
		["a file name with a bracket", { id: "MIT", file: "LICENSE (1).txt" }, ["LICENSE (1).txt"], "MIT", ["MIT (see LICENSE (1).txt)"]]
	])("drops a later line holding only the id (%s) with the option on", async (_label, option, files, later, expected) => {
		await inWorkspace("license-id-repeat", { files }, async (workspace, read) => {
			await writeWorkspaceFile(
				join(workspace, "src/a.mjs"),
				`/**\n${FIELDS} *\t@License: ${expected[0]}\n *\t@License: ${later}\n */\nexport const a = 1;\n`
			);
			await run(workspace);
			expect(licenseLines(await read())).toEqual([expected[0], later]);
			await run(workspace, { license: option });
			expect(licenseLines(await read())).toEqual(expected);
		});
	});

	const BELOW = (lines) => `/**\n${FIELDS} */\n\n/**\n${lines}\n */\nexport const a = 1;\n`;

	it("absorbs a block of only @License lines below the header with the option on", async () => {
		await inWorkspace("license-block-on", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "src/a.mjs"), BELOW(" * @License: MIT\n * @License: Apache-2.0"));
			await run(workspace, { license: { id: "MIT" } });
			const after = await read();
			expect(licenseLines(after)).toEqual(["MIT (see LICENSE)", "Apache-2.0"]);
			expect(after).toMatch(/\*\/\n\n+export const a = 1;\n$/);
			expect(after.match(/\/\*\*/g)).toHaveLength(1);
			await run(workspace, { license: { id: "MIT" } });
			expect(licenseLines(await read())).toEqual(["MIT (see LICENSE)", "Apache-2.0"]);
		});
	});

	it("keeps that block with the option off", async () => {
		await inWorkspace("license-block-off", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "src/a.mjs"), BELOW(" * @License: MIT"));
			await run(workspace);
			const after = await read();
			expect(after.match(/@License: MIT/g)).toHaveLength(1);
			expect(after.match(/\/\*\*/g)).toHaveLength(2);
		});
	});

	it("leaves a block with any other text alone, with the option on", async () => {
		await inWorkspace("license-block-text", {}, async (workspace, read) => {
			await writeWorkspaceFile(join(workspace, "src/a.mjs"), BELOW(" * @License: MIT\n * Some other text"));
			await run(workspace, { license: { id: "MIT" } });
			const after = await read();
			expect(after).toContain(" * Some other text");
			expect(after.match(/\/\*\*/g)).toHaveLength(2);
			expect(licenseLines(after)).toEqual(["MIT (see LICENSE)", "MIT"]);
		});
	});
});

describe("license option: a comment prefix that holds an @", () => {
	it.each([
		[
			"an @REM line prefix",
			"python",
			"src/a.py",
			"@REM",
			"@REM\t@Project: x\n@REM\t@License: MIT (see LICENSE)\n@REM\t@License: Apache-2.0\n\nprint(1)\n"
		],
		[
			"a //@ line prefix",
			"python",
			"src/b.py",
			"//@",
			"//@\t@Project: x\n//@\t@License: MIT (see LICENSE)\n//@\t@License: Apache-2.0\n\nprint(1)\n"
		]
	])("keeps both license lines with %s, option off and on, stable on a rerun", async (_label, detector, file, linePrefix, source) => {
		const masked = (content) => content.replace(/(@Date|@Last modified time)(:| \().*$/gm, "$1");
		for (const options of [{}, { license: { id: "MIT" } }]) {
			await inWorkspace("license-at-prefix", {}, async (workspace, read) => {
				const base = { ...options, detectorSyntaxOverrides: { [detector]: { linePrefix } } };
				await writeWorkspaceFile(join(workspace, file), source);
				await run(workspace, base);
				const first = await read(file);
				expect(licenseLines(first)).toEqual(["MIT (see LICENSE)", "Apache-2.0"]);
				await run(workspace, base);
				expect(masked(await read(file))).toBe(masked(first));
			});
		}
	});
});
