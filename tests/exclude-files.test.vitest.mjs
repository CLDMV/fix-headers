/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: tests/exclude-files.test.vitest.mjs
 *	@Date: 2026-12-20T00:00:00-08:00 (1797753600)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:27:16-08:00 (1797949636)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parseCliArgs, runCli } from "../src/cli.mjs";
import { fixHeaders } from "../src/core/fix-headers.mjs";
import { cleanupWorkspace, createWorkspace, writeWorkspaceFile } from "./helpers/workspace.mjs";

/**
 * @fileoverview `exclude.files` / `--exclude-file` skip single files by path or glob (#258).
 */

const IDENTITY = { authorName: "Exclude Tester", authorEmail: "exclude@example.com", companyName: "Catalyzed Motivation Inc." };

/**
 * Creates a workspace with header-less files in the root and nested folders.
 * @param {string} name - Workspace name.
 * @returns {Promise<string>} Workspace path.
 */
async function createExcludeWorkspace(name) {
	const workspace = await createWorkspace(name);
	await writeWorkspaceFile(join(workspace, "package.json"), JSON.stringify({ name: "exclude-files" }, null, 2));
	await writeWorkspaceFile(join(workspace, "a.mjs"), "export const a = 1;\n");
	await writeWorkspaceFile(join(workspace, "b.mjs"), "export const b = 2;\n");
	await writeWorkspaceFile(join(workspace, "src", "keep.mjs"), "export const keep = 1;\n");
	await writeWorkspaceFile(join(workspace, "src", "skip.mjs"), "export const skip = 1;\n");
	await writeWorkspaceFile(join(workspace, "src", "gen", "deep", "out.gen.mjs"), "export const out = 1;\n");
	await writeWorkspaceFile(join(workspace, "src", "gen", "deep", "real.mjs"), "export const real = 1;\n");
	await writeWorkspaceFile(join(workspace, "lib", "skip.mjs"), "export const libSkip = 1;\n");
	return workspace;
}

/**
 * Runs a dry run and returns the files that would be stamped, sorted, with forward slashes.
 * @param {string} workspace - Workspace path.
 * @param {Record<string, unknown>} [options] - Extra options.
 * @returns {Promise<string[]>} Project-relative files.
 */
async function stamped(workspace, options = {}) {
	const result = await fixHeaders({ cwd: workspace, ...IDENTITY, dryRun: true, gitignore: false, ...options });
	return result.changes.map((change) => change.file.split("\\").join("/")).sort();
}

const ALL = ["a.mjs", "b.mjs", "lib/skip.mjs", "src/gen/deep/out.gen.mjs", "src/gen/deep/real.mjs", "src/keep.mjs", "src/skip.mjs"];

describe("exclude.files", () => {
	it("stamps everything when exclude is absent, empty or has no files", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-none");
		try {
			expect(await stamped(workspace)).toEqual(ALL);
			expect(await stamped(workspace, { exclude: {} })).toEqual(ALL);
			expect(await stamped(workspace, { exclude: { files: [] } })).toEqual(ALL);
			expect(await stamped(workspace, { exclude: { files: ["", "  "] } })).toEqual(ALL);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("skips an exact relative path and still stamps its neighbours", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-exact");
		try {
			const files = await stamped(workspace, { exclude: { files: ["a.mjs"] } });
			expect(files).toEqual(ALL.filter((file) => file !== "a.mjs"));
			expect(files).toContain("b.mjs");
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("skips a file in a nested folder by its path, leaving same-named files elsewhere", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-nested");
		try {
			const files = await stamped(workspace, { exclude: { files: ["src/skip.mjs"] } });
			expect(files).toEqual(ALL.filter((file) => file !== "src/skip.mjs"));
			expect(files).toContain("lib/skip.mjs");
			expect(files).toContain("src/keep.mjs");
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("takes a bare file name at any depth, like a bare excludeFolders name", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-name");
		try {
			expect(await stamped(workspace, { exclude: { files: ["skip.mjs"] } })).toEqual(ALL.filter((file) => !file.endsWith("/skip.mjs")));
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("accepts a leading ./ or /, and Windows separators", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-spelling");
		try {
			const expected = ALL.filter((file) => file !== "src/skip.mjs");
			expect(await stamped(workspace, { exclude: { files: ["./src/skip.mjs"] } })).toEqual(expected);
			expect(await stamped(workspace, { exclude: { files: ["/src/skip.mjs"] } })).toEqual(expected);
			expect(await stamped(workspace, { exclude: { files: ["src\\skip.mjs"] } })).toEqual(expected);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("matches globs: * stays in a segment, ** crosses folders, ? is one character", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-glob");
		try {
			expect(await stamped(workspace, { exclude: { files: ["*.gen.mjs"] } })).toEqual(ALL.filter((file) => !file.endsWith("out.gen.mjs")));
			expect(await stamped(workspace, { exclude: { files: ["src/*.mjs"] } })).toEqual(ALL.filter((file) => !/^src\/[^/]+$/.test(file)));
			expect(await stamped(workspace, { exclude: { files: ["src/**/*.mjs"] } })).toEqual(ALL.filter((file) => !file.startsWith("src/")));
			expect(await stamped(workspace, { exclude: { files: ["src/gen/**"] } })).toEqual(ALL.filter((file) => !file.startsWith("src/gen/")));
			expect(await stamped(workspace, { exclude: { files: ["?.mjs"] } })).toEqual(
				ALL.filter((file) => file !== "a.mjs" && file !== "b.mjs")
			);
			// A single * does not cross folders: src/*.mjs leaves src/gen/deep files alone.
			expect(await stamped(workspace, { exclude: { files: ["src/*.mjs"] } })).toContain("src/gen/deep/real.mjs");
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("treats regex characters in an entry literally", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-literal");
		try {
			await writeWorkspaceFile(join(workspace, "weird (1).mjs"), "export const w = 1;\n");
			const files = await stamped(workspace, { exclude: { files: ["weird (1).mjs", "a+.mjs"] } });
			expect(files).not.toContain("weird (1).mjs");
			expect(files).toContain("a.mjs");
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("combines with excludeFolders", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-folders");
		try {
			const files = await stamped(workspace, { excludeFolders: ["lib"], exclude: { files: ["a.mjs"] } });
			expect(files).toEqual(ALL.filter((file) => file !== "a.mjs" && file !== "lib/skip.mjs"));
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("writes nothing to an excluded file on a real run", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-write");
		try {
			const result = await fixHeaders({ cwd: workspace, ...IDENTITY, gitignore: false, exclude: { files: ["a.mjs"] } });
			expect(result.changes.map((change) => change.file)).not.toContain("a.mjs");
			const { readFile } = await import("node:fs/promises");
			expect(await readFile(join(workspace, "a.mjs"), "utf8")).toBe("export const a = 1;\n");
			expect(await readFile(join(workspace, "b.mjs"), "utf8")).toMatch(/^\/\*\*\n/);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("rejects an exclude that is not an object, and files that is not an array of strings", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-invalid");
		try {
			await expect(stamped(workspace, { exclude: ["a.mjs"] })).rejects.toThrow(/Invalid exclude option/);
			await expect(stamped(workspace, { exclude: "a.mjs" })).rejects.toThrow(/Invalid exclude option/);
			await expect(stamped(workspace, { exclude: { files: "a.mjs" } })).rejects.toThrow(/Invalid exclude\.files/);
			await expect(stamped(workspace, { exclude: { files: ["a.mjs", 3] } })).rejects.toThrow(/Invalid exclude\.files/);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("anchors ./name and /name to the root, while a bare name matches at any depth", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-anchored");
		try {
			await writeWorkspaceFile(join(workspace, "index.mjs"), "export const root = 1;\n");
			await writeWorkspaceFile(join(workspace, "src", "index.mjs"), "export const nested = 1;\n");
			for (const entry of ["./index.mjs", "/index.mjs"]) {
				const files = await stamped(workspace, { exclude: { files: [entry] } });
				expect(files).not.toContain("index.mjs");
				expect(files).toContain("src/index.mjs");
			}
			const bare = await stamped(workspace, { exclude: { files: ["index.mjs"] } });
			expect(bare).not.toContain("index.mjs");
			expect(bare).not.toContain("src/index.mjs");
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("folds .. and // in a path entry, and drops an entry that climbs out of the root", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-fold");
		try {
			expect(await stamped(workspace, { exclude: { files: ["src/../a.mjs"] } })).toEqual(ALL.filter((file) => file !== "a.mjs"));
			expect(await stamped(workspace, { exclude: { files: ["src//skip.mjs"] } })).toEqual(ALL.filter((file) => file !== "src/skip.mjs"));
			expect(await stamped(workspace, { exclude: { files: ["src/../../a.mjs", "../a.mjs"] } })).toEqual(ALL);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("throws on a misspelled key under exclude", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-key");
		try {
			await expect(stamped(workspace, { exclude: { file: ["a.mjs"] } })).rejects.toThrow(/Invalid exclude option/);
			await expect(stamped(workspace, { exclude: { files: ["a.mjs"], folders: [] } })).rejects.toThrow(/Invalid exclude option/);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("validates exclude up front, also when every input is a file", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-upfront");
		try {
			await expect(stamped(workspace, { input: "a.mjs", exclude: "nope" })).rejects.toThrow(/Invalid exclude option/);
			await expect(stamped(workspace, { input: ["a.mjs"], exclude: { files: "a.mjs" } })).rejects.toThrow(/Invalid exclude\.files/);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("ignores an entry that points outside the root", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-outside");
		try {
			expect(await stamped(workspace, { exclude: { files: ["../a.mjs", "../../etc/passwd"] } })).toEqual(ALL);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});
});

describe("exclude.files and input", () => {
	it("still processes a file named explicitly with input, like excludeFolders does", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-input-file");
		try {
			const named = await stamped(workspace, { input: ["a.mjs", "b.mjs"], exclude: { files: ["a.mjs"] } });
			expect(named).toEqual(["a.mjs", "b.mjs"]);
			const folderNamed = await stamped(workspace, { input: ["lib/skip.mjs"], excludeFolders: ["lib"] });
			expect(folderNamed).toEqual(["lib/skip.mjs"]);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("applies to the files found under an input folder, relative to that folder", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-input-folder");
		try {
			const files = await stamped(workspace, { input: ["src"], exclude: { files: ["skip.mjs", "gen/**"] } });
			expect(files).toEqual(["src/keep.mjs"]);
			const byPath = await stamped(workspace, { input: ["src"], exclude: { files: ["gen/deep/out.gen.mjs"] } });
			expect(byPath).toEqual(["src/gen/deep/real.mjs", "src/keep.mjs", "src/skip.mjs"]);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});
});

describe("--exclude-file", () => {
	it("describes the input-folder base in the help text", async () => {
		const lines = [];
		await runCli(["--help"], { stdout: (message) => lines.push(message) });
		expect(lines.join("\n")).toMatch(/relative to the project root, or to an --input folder \(repeatable\)/);
	});

	it("maps repeated flags to exclude.files, without duplicates", () => {
		expect(parseCliArgs(["--exclude-file", "a.mjs"]).options.exclude).toEqual({ files: ["a.mjs"] });
		expect(parseCliArgs(["--exclude-file", "a.mjs", "--exclude-file", "src/*.gen.mjs", "--exclude-file", "a.mjs"]).options.exclude).toEqual(
			{
				files: ["a.mjs", "src/*.gen.mjs"]
			}
		);
		expect(() => parseCliArgs(["--exclude-file"])).toThrow(/Missing value for --exclude-file/);
		expect(() => parseCliArgs(["--exclude-file", "--dry-run"])).toThrow(/Missing value for --exclude-file/);
	});

	it("skips every file given and stamps the rest", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-cli");
		try {
			const lines = [];
			const code = await runCli(
				[
					"--cwd",
					workspace,
					"--dry-run",
					"--author-name",
					"A",
					"--author-email",
					"a@x.dev",
					"--exclude-file",
					"a.mjs",
					"--exclude-file",
					"src/**/*.gen.mjs",
					"--verbose"
				],
				{ stdout: (message) => lines.push(message) }
			);
			expect(code).toBe(0);
			const updated = lines.filter((line) => line.startsWith("updated: ")).map((line) => line.slice(9).split("\\").join("/"));
			expect(updated).not.toContain("a.mjs");
			expect(updated).not.toContain("src/gen/deep/out.gen.mjs");
			expect(updated).toContain("b.mjs");
			expect(updated).toContain("src/gen/deep/real.mjs");
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("is listed in the help text", async () => {
		const lines = [];
		await runCli(["--help"], { stdout: (message) => lines.push(message) });
		expect(lines.join("\n")).toMatch(/--exclude-file <path-or-glob>/);
	});
});

describe("exclude.files from a config file", () => {
	it("reads exclude.files from the config, and options passed directly win", async () => {
		const workspace = await createExcludeWorkspace("exclude-files-config");
		try {
			await writeFile(join(workspace, "fix-headers.json"), JSON.stringify({ exclude: { files: ["a.mjs"] } }));
			expect(await stamped(workspace, { configFile: "fix-headers.json" })).toEqual(ALL.filter((file) => file !== "a.mjs"));
			// Options passed directly win over the file, as for every other option.
			expect(await stamped(workspace, { configFile: "fix-headers.json", exclude: { files: ["b.mjs"] } })).toEqual(
				ALL.filter((file) => file !== "b.mjs")
			);
		} finally {
			await cleanupWorkspace(workspace);
		}
	});
});
