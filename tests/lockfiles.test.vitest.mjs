/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: tests/lockfiles.test.vitest.mjs
 *	@Date: 2026-12-09T04:34:00+00:00 (1796790840)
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

/**
 * @fileoverview Package-manager lockfiles are generated, so a repo-wide run leaves them alone (#232).
 */

import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { fixHeaders } from "../src/core/fix-headers.mjs";
import { getHeaderSkipReason } from "../src/detectors/index.mjs";
import { cleanupWorkspace, createWorkspace, writeWorkspaceFile } from "./helpers/workspace.mjs";

const IDENTITY = {
	authorName: "Lock Tester",
	authorEmail: "lock@example.com",
	companyName: "Catalyzed Motivation Inc."
};

const LOCKFILES = {
	"pnpm-lock.yaml": "lockfileVersion: '9.0'\n\nimporters:\n  .: {}\n",
	"package-lock.json": '{\n  "lockfileVersion": 3\n}\n',
	"npm-shrinkwrap.json": '{\n  "lockfileVersion": 3\n}\n',
	"yarn.lock": '# yarn lockfile v1\n\nleft-pad@^1.0.0:\n  version "1.3.0"\n',
	"bun.lock": '{\n  "lockfileVersion": 1\n}\n',
	"bun.lockb": "bun-binary-placeholder\n"
};

describe("lockfiles are skipped by default", () => {
	it("leaves every lockfile byte-identical in a repo-wide run, at any depth, and still stamps source", async () => {
		const workspace = await createWorkspace("lockfiles");
		try {
			await writeWorkspaceFile(join(workspace, "package.json"), `${JSON.stringify({ name: "lockfiles", version: "1.0.0" }, null, 2)}\n`);
			await writeWorkspaceFile(join(workspace, "src", "index.mjs"), "export const a = 1;\n");
			for (const [name, content] of Object.entries(LOCKFILES)) {
				await writeWorkspaceFile(join(workspace, name), content);
				await writeWorkspaceFile(join(workspace, "packages", "app", name), content);
			}

			const result = await fixHeaders({
				cwd: workspace,
				includeFolders: ["."],
				includeExtensions: [".mjs", ".yaml", ".yml", ".json", ".lock", ".lockb"],
				...IDENTITY
			});

			expect(result.changes.map((change) => change.file)).toContain(join("src", "index.mjs"));
			expect(await readFile(join(workspace, "src", "index.mjs"), "utf8")).toContain("@Filename: src/index.mjs");
			for (const [name, content] of Object.entries(LOCKFILES)) {
				expect(await readFile(join(workspace, name), "utf8")).toBe(content);
				expect(await readFile(join(workspace, "packages", "app", name), "utf8")).toBe(content);
				expect(result.changes.map((change) => change.file)).not.toContain(name);
			}
		} finally {
			await cleanupWorkspace(workspace);
		}
	});

	it("reports a lockfile reason, matched by basename", () => {
		for (const name of Object.keys(LOCKFILES)) {
			expect(getHeaderSkipReason(join("/repo", "deep", name))).toMatch(/lockfile/);
		}
		expect(getHeaderSkipReason("/repo/my-pnpm-lock.yaml")).toBeNull();
	});
});
