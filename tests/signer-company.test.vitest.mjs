/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: tests/signer-company.test.vitest.mjs
 *	@Date: 2026-12-18T19:07:16-08:00 (1797649636)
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

import { execFile } from "node:child_process";
import { chmod, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fixHeaders } from "@cldmv/fix-headers";
import { applyConfigFile } from "../src/cli.mjs";
import { loadConfigFile } from "../src/config/load.mjs";
import { detectGitIdentity, parseSignerUidComment, readPersonalCompany } from "../src/utils/git.mjs";
import { cleanupWorkspace, createWorkspace, writeWorkspaceFile } from "./helpers/workspace.mjs";

const execFileAsync = promisify(execFile);

/**
 * Builds a bash git shim that answers the listed argument patterns and delegates everything else to the real git.
 * @param {Array<{match: string, output: string | null}>} rules - `$*` substring to match and the line to print (null prints nothing).
 * @returns {string} Shim script source.
 */
function buildGitShim(rules) {
	const branches = rules
		.map(({ match, output }) => {
			const body = output === null ? "" : `  printf '%s\\n' ${JSON.stringify(output)}\n`;
			return `if [[ "$*" == *${JSON.stringify(match)}* ]]; then\n${body}  exit 0\nfi\n`;
		})
		.join("");
	return `#!/usr/bin/env bash\nset -e\n${branches}exec /usr/bin/git "$@"\n`;
}

/**
 * Creates a committed git workspace and puts a git shim first on PATH.
 * @param {string} name - Workspace name suffix.
 * @param {Array<{match: string, output: string | null}>} rules - Shim rules passed to {@link buildGitShim}.
 * @returns {Promise<{workspace: string, restore: () => Promise<void>}>} Workspace path and a restore callback.
 */
async function createShimmedWorkspace(name, rules) {
	const workspace = await createWorkspace(name);
	const previousPath = process.env.PATH;
	await writeWorkspaceFile(join(workspace, "package.json"), JSON.stringify({ name }, null, 2));
	await writeWorkspaceFile(join(workspace, "src", "main.mjs"), "export const x = true;\n");
	await execFileAsync("git", ["init"], { cwd: workspace });
	await execFileAsync("git", ["config", "user.name", "Configured Name"], { cwd: workspace });
	await execFileAsync("git", ["config", "user.email", "configured@example.com"], { cwd: workspace });
	await execFileAsync("git", ["add", "."], { cwd: workspace });
	await execFileAsync("git", ["-c", "commit.gpgsign=false", "commit", "-m", "init"], { cwd: workspace });

	const shimPath = join(workspace, "git");
	await writeFile(shimPath, buildGitShim(rules));
	await chmod(shimPath, 0o755);
	process.env.PATH = `${workspace}:${previousPath}`;

	return {
		workspace,
		restore: async () => {
			process.env.PATH = previousPath;
			await cleanupWorkspace(workspace);
		}
	};
}

/**
 * Writes an executable stand-in for gpg into the workspace (which is first on PATH) that
 * prints a fixed `--with-colons` listing, or exits 2 with no output when listing is null.
 * @param {string} workspace - Workspace path.
 * @param {string} name - Executable name (e.g. "gpg").
 * @param {string[] | null} lines - Listing lines.
 * @returns {Promise<void>} Completion promise.
 */
async function writeGpgShim(workspace, name, lines) {
	const body = lines === null ? "exit 2\n" : `cat <<'LISTING'\n${lines.join("\n")}\nLISTING\n`;
	const shimPath = join(workspace, name);
	await writeFile(shimPath, `#!/usr/bin/env bash\n${body}`);
	await chmod(shimPath, 0o755);
}

const SIGNING_KEY_RULES = [
	{ match: "config --get gpg.format", output: null },
	{ match: "config --get user.signingkey", output: "B9C512AC985D8BFE" },
	{ match: "config --get gpg.openpgp.program", output: null },
	{ match: "config --get gpg.program", output: null }
];

/**
 * Builds a `--with-colons` listing for a key with one user ID.
 * @param {string} uid - The user ID text.
 * @returns {string[]} Listing lines.
 */
function keyListing(uid) {
	return ["pub:u:255:22:B9C512AC985D8BFE:1770767349:::u:::scESC:::::ed25519:::0:", `uid:u::::1770767349::HASH1::${uid}::::::::::0:`];
}

/**
 * Runs a dry-run restamp of one file and returns its new header.
 * @param {string} workspace - Workspace path.
 * @param {object} options - Extra fixHeaders options.
 * @returns {Promise<string>} The header the tool would write.
 */
async function stampedHeader(workspace, options) {
	const result = await fixHeaders({ cwd: workspace, input: "src/main.mjs", sampleOutput: true, dryRun: true, ...options });
	return result.changes[0]?.sample?.newValue ?? "";
}

/**
 * Returns the `@Author` line of a header.
 * @param {string} header - Header text.
 * @returns {string | undefined} The line without leading whitespace.
 */
function authorLine(header) {
	return header
		.split("\n")
		.map((line) => line.replace(/^[\s*/]+/, ""))
		.find((line) => line.startsWith("@Author:"));
}

const WITH_COMMENT = "Jane Doe (Example Corp) <jane@example.com>";
const NO_COMMENT = "Jane Doe <jane@example.com>";

/**
 * Builds a workspace whose git answers like a machine with (or without) an OpenPGP signing key, runs a
 * dry-run restamp and returns the `@Author` line. The global git config is an empty file in the workspace.
 * @param {string} name - Workspace name suffix.
 * @param {object} setup - Scenario.
 * @param {string | null} [setup.keyUid] - User ID of the signing key, or null for no signing key.
 * @param {string | null} [setup.gs] - What `git log -1 --format=%GS` prints.
 * @param {Array<{match: string, output: string | null}>} [setup.rules] - Extra git shim rules.
 * @param {string} [setup.repoConfig] - Value for `fixheaders.company` in the repository config.
 * @param {string} [setup.globalConfig] - Value for `fixheaders.company` in the global config.
 * @param {string} [setup.env] - Value for the FIX_HEADERS_COMPANY environment variable.
 * @param {object} [setup.options] - fixHeaders options.
 * @returns {Promise<string | undefined>} The `@Author` line.
 */
async function authorFor(name, { keyUid = null, gs = null, rules = [], repoConfig, globalConfig, env, options = {} }) {
	const shim = [
		...rules,
		...(keyUid === null ? [{ match: "config --get user.signingkey", output: null }] : SIGNING_KEY_RULES),
		{ match: "log -1 --format=%GS", output: gs }
	];
	const { workspace, restore } = await createShimmedWorkspace(name, shim);
	const previousGlobal = process.env.GIT_CONFIG_GLOBAL;
	const previousEnv = process.env.FIX_HEADERS_COMPANY;
	try {
		if (env === undefined) {
			delete process.env.FIX_HEADERS_COMPANY;
		} else {
			process.env.FIX_HEADERS_COMPANY = env;
		}
		const globalPath = join(workspace, "global.gitconfig");
		await writeFile(globalPath, "");
		process.env.GIT_CONFIG_GLOBAL = globalPath;
		if (keyUid !== null) {
			await writeGpgShim(workspace, "gpg", keyListing(keyUid));
		}
		if (repoConfig !== undefined) {
			await execFileAsync("git", ["config", "fixheaders.company", repoConfig], { cwd: workspace });
		}
		if (globalConfig !== undefined) {
			await execFileAsync("git", ["config", "--file", globalPath, "fixheaders.company", globalConfig]);
		}
		return authorLine(await stampedHeader(workspace, { useGpgSignerAuthor: true, ...options }));
	} finally {
		if (previousGlobal === undefined) {
			delete process.env.GIT_CONFIG_GLOBAL;
		} else {
			process.env.GIT_CONFIG_GLOBAL = previousGlobal;
		}
		if (previousEnv === undefined) {
			delete process.env.FIX_HEADERS_COMPANY;
		} else {
			process.env.FIX_HEADERS_COMPANY = previousEnv;
		}
		await restore();
	}
}

describe("parseSignerUidComment", () => {
	it("returns the UID comment", () => {
		expect(parseSignerUidComment("Jane Doe (Example Corp) <jane@example.com>")).toBe("Example Corp");
		expect(parseSignerUidComment("Jane Doe (Example Corp)")).toBe("Example Corp");
	});

	it("returns null without a comment, with an empty one, or when the UID is only a comment", () => {
		expect(parseSignerUidComment("Jane Doe <jane@example.com>")).toBeNull();
		expect(parseSignerUidComment("Jane Doe () <jane@example.com>")).toBeNull();
		expect(parseSignerUidComment("(Laptop) <jane@example.com>")).toBeNull();
		expect(parseSignerUidComment("")).toBeNull();
	});

	it("takes only the last trailing comment and keeps nested parentheses", () => {
		expect(parseSignerUidComment("Jane Doe (A) (B) <jane@example.com>")).toBe("B");
		expect(parseSignerUidComment("Jane Doe (Example (EU) Corp) <jane@example.com>")).toBe("Example (EU) Corp");
	});
});

describe("detectGitIdentity", () => {
	it("reports the signing key's comment and email, and that the name came from the key", async () => {
		const { workspace, restore } = await createShimmedWorkspace("identity-key", SIGNING_KEY_RULES);
		try {
			await writeGpgShim(workspace, "gpg", keyListing(WITH_COMMENT));
			expect(await detectGitIdentity(workspace, { useGpgSignerAuthor: true })).toMatchObject({
				authorName: "Jane Doe",
				fromSigningKey: true,
				signerCompany: "Example Corp",
				signerEmail: "jane@example.com"
			});
			expect(await detectGitIdentity(workspace, {})).toMatchObject({
				authorName: "Configured Name",
				fromSigningKey: false,
				signerCompany: null
			});
		} finally {
			await restore();
		}
	});

	it("does not mark a %GS name as coming from the key", async () => {
		const { workspace, restore } = await createShimmedWorkspace("identity-gs", [
			{ match: "config --get user.signingkey", output: null },
			{ match: "log -1 --format=%GS", output: WITH_COMMENT }
		]);
		try {
			expect(await detectGitIdentity(workspace, { useGpgSignerAuthor: true })).toMatchObject({
				authorName: "Jane Doe",
				fromSigningKey: false,
				signerCompany: null,
				signerEmail: null
			});
		} finally {
			await restore();
		}
	});
});

describe("company source modes for a name resolved from the signing key", () => {
	const name = "Example Org";
	// [source, expected with a UID comment, expected without one]
	const rows = [
		["config", "Example Org", "Example Org"],
		["comment", "Example Corp", null],
		["comment-first", "Example Corp", "Example Org"],
		["config-first", "Example Org", "Example Org"],
		["none", null, null]
	];

	it.each(rows)("source %s", async (source, withComment, withoutComment) => {
		const tag = (company) => (company === null ? "@Author: Jane Doe" : `@Author: Jane Doe <${company}>`);
		expect(await authorFor(`mode-${source}-c`, { keyUid: WITH_COMMENT, options: { company: { name, source } } })).toBe(tag(withComment));
		expect(await authorFor(`mode-${source}-n`, { keyUid: NO_COMMENT, options: { company: { name, source } } })).toBe(tag(withoutComment));
	});

	it("defaults the source to config", async () => {
		expect(await authorFor("mode-default", { keyUid: WITH_COMMENT, options: { company: { name } } })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
	});

	it("without a name, config gives none while comment-first and config-first fall back to the comment", async () => {
		expect(await authorFor("noname-config", { keyUid: WITH_COMMENT, options: { company: { source: "config" } } })).toBe(
			"@Author: Jane Doe"
		);
		expect(await authorFor("noname-cf", { keyUid: WITH_COMMENT, options: { company: { source: "comment-first" } } })).toBe(
			"@Author: Jane Doe <Example Corp>"
		);
		expect(await authorFor("noname-fc", { keyUid: WITH_COMMENT, options: { company: { source: "config-first" } } })).toBe(
			"@Author: Jane Doe <Example Corp>"
		);
	});

	it("keeps a plain string working as { name, source: config }, and ignores a UID comment for it", async () => {
		expect(await authorFor("string-c", { keyUid: WITH_COMMENT, options: { company: "Example Org" } })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
		expect(await authorFor("string-n", { keyUid: NO_COMMENT, options: { company: "Example Org" } })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
	});

	it("rejects an unknown source, a bad signers type and a bad company type with a clear error", async () => {
		await expect(authorFor("bad-source", { keyUid: WITH_COMMENT, options: { company: { name, source: "bogus" } } })).rejects.toThrow(
			/company\.source must be one of/
		);
		await expect(authorFor("bad-signers", { keyUid: WITH_COMMENT, options: { company: { name, signers: 5 } } })).rejects.toThrow(
			/company\.signers must be a string or an array of strings/
		);
		await expect(authorFor("bad-name", { keyUid: WITH_COMMENT, options: { company: { name: 5 } } })).rejects.toThrow(
			/company\.name must be a string/
		);
		await expect(authorFor("bad-type", { keyUid: WITH_COMMENT, options: { company: 5 } })).rejects.toThrow(
			/company must be a string or an object/
		);
	});

	it("accepts a single string as one signers glob", async () => {
		expect(await authorFor("signers-string", { keyUid: NO_COMMENT, options: { company: { name, signers: "*@example.com" } } })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
		expect(await authorFor("signers-string-miss", { keyUid: NO_COMMENT, options: { company: { name, signers: "*@example.org" } } })).toBe(
			"@Author: Jane Doe"
		);
	});
});

describe("signers", () => {
	it("applies the configured company to a key whose UID email matches a glob", async () => {
		const company = { name: "Example Org", signers: ["*@example.org", "*@EXAMPLE.com"] };
		expect(await authorFor("signers-match", { keyUid: NO_COMMENT, options: { company } })).toBe("@Author: Jane Doe <Example Org>");
	});

	it("treats a key whose UID email matches no glob like everyone else: no company", async () => {
		const company = { name: "Example Org", signers: ["*@example.org", "?ane@example.net"] };
		expect(await authorFor("signers-miss", { keyUid: WITH_COMMENT, options: { company } })).toBe("@Author: Jane Doe");
	});

	it("does not treat regex characters in a glob as patterns", async () => {
		const company = { name: "Example Org", signers: ["jane@example.com+"] };
		expect(await authorFor("signers-literal", { keyUid: NO_COMMENT, options: { company } })).toBe("@Author: Jane Doe");
	});

	it("limits the comment sources to matching signers too", async () => {
		const company = { name: "Example Org", source: "comment-first", signers: ["*@example.org"] };
		expect(await authorFor("signers-comment", { keyUid: WITH_COMMENT, options: { company } })).toBe("@Author: Jane Doe");
	});

	it("lets a non-matching signer still use the personal setting", async () => {
		const company = { name: "Example Org", signers: ["*@example.org"] };
		expect(await authorFor("signers-personal", { keyUid: WITH_COMMENT, repoConfig: "Acme", options: { company } })).toBe(
			"@Author: Jane Doe <Acme>"
		);
	});
});

describe("fallback names never get a company from the config", () => {
	const company = { name: "Example Org", source: "config-first" };

	it("%GS, even with a UID comment", async () => {
		expect(await authorFor("fb-gs", { gs: WITH_COMMENT, options: { company } })).toBe("@Author: Jane Doe");
	});

	it("git user.name", async () => {
		expect(await authorFor("fb-user-name", { options: { company } })).toBe("@Author: Configured Name");
	});

	it("the last commit's author", async () => {
		const rules = [
			{ match: "config --get user.name", output: null },
			{ match: "config --get user.email", output: null },
			{ match: "log -1 --format=%an|%ae", output: "Log Author|log@example.com" }
		];
		expect(await authorFor("fb-last-author", { rules, options: { company: "Example Org" } })).toBe("@Author: Log Author");
	});

	it.each(["ssh", "x509"])("a %s signing format, even with a key configured", async (format) => {
		const rules = [{ match: "config --get gpg.format", output: format }];
		expect(await authorFor(`fb-format-${format}`, { keyUid: NO_COMMENT, rules, options: { company } })).toBe("@Author: Configured Name");
	});

	it("a key lookup that fails because gpg is unavailable", async () => {
		const rules = [{ match: "config --get gpg.openpgp.program", output: "gpg-does-not-exist" }];
		const author = await authorFor("fb-gpg-missing", {
			keyUid: null,
			rules: [{ match: "config --get user.signingkey", output: "B9C512AC985D8BFE" }, ...rules],
			options: { company }
		});
		expect(author).toBe("@Author: Configured Name");
	});
});

describe("personal setting fixheaders.company", () => {
	const company = { name: "Example Org" };

	it("a literal value wins over the repo config for a signer", async () => {
		expect(await authorFor("pers-literal-key", { keyUid: WITH_COMMENT, repoConfig: "Acme", options: { company } })).toBe(
			"@Author: Jane Doe <Acme>"
		);
	});

	it("a literal value tags a user.name fallback too", async () => {
		expect(await authorFor("pers-literal-fallback", { repoConfig: "Acme", options: { company } })).toBe("@Author: Configured Name <Acme>");
	});

	it("never applies to a %GS or last-commit-author fallback name, which may be someone else", async () => {
		expect(await authorFor("pers-literal-gs", { gs: NO_COMMENT, repoConfig: "Acme", options: { company } })).toBe("@Author: Jane Doe");
		expect(await authorFor("pers-env-gs", { gs: NO_COMMENT, env: "Acme", options: { company } })).toBe("@Author: Jane Doe");
		const rules = [
			{ match: "config --get user.name", output: null },
			{ match: "config --get user.email", output: null },
			{ match: "log -1 --format=%an|%ae", output: "Log Author|log@example.com" }
		];
		expect(await authorFor("pers-last-author", { rules, repoConfig: "Acme", options: { company } })).toBe("@Author: Log Author");
		expect(await authorFor("pers-last-author-off", { rules, repoConfig: "Acme", options: { company, useGpgSignerAuthor: false } })).toBe(
			"@Author: Log Author <Acme>"
		);
	});

	it("none removes the company", async () => {
		expect(await authorFor("pers-none", { keyUid: NO_COMMENT, repoConfig: "none", options: { company } })).toBe("@Author: Jane Doe");
		expect(await authorFor("pers-none-case", { keyUid: NO_COMMENT, repoConfig: "None", options: { company } })).toBe("@Author: Jane Doe");
	});

	it("comment uses the signing key's UID comment, and gives none without one or without a key", async () => {
		expect(await authorFor("pers-comment-c", { keyUid: WITH_COMMENT, repoConfig: "comment", options: { company } })).toBe(
			"@Author: Jane Doe <Example Corp>"
		);
		expect(await authorFor("pers-comment-n", { keyUid: NO_COMMENT, repoConfig: "comment", options: { company } })).toBe(
			"@Author: Jane Doe"
		);
		expect(await authorFor("pers-comment-gs", { gs: WITH_COMMENT, repoConfig: "comment", options: { company } })).toBe("@Author: Jane Doe");
	});

	it("is read from the global git config", async () => {
		expect(await authorFor("pers-global", { keyUid: NO_COMMENT, globalConfig: "Acme", options: { company } })).toBe(
			"@Author: Jane Doe <Acme>"
		);
		expect(await authorFor("pers-global-fb", { globalConfig: "Acme" })).toBe("@Author: Configured Name <Acme>");
	});

	it("the repo config beats the global config", async () => {
		expect(
			await authorFor("pers-precedence", { keyUid: NO_COMMENT, repoConfig: "Repo Co", globalConfig: "Global Co", options: { company } })
		).toBe("@Author: Jane Doe <Repo Co>");
	});

	it("FIX_HEADERS_COMPANY wins over the git config, repo and global", async () => {
		const setup = { keyUid: NO_COMMENT, repoConfig: "Repo Co", globalConfig: "Global Co", options: { company } };
		expect(await authorFor("env-literal", { ...setup, env: "Env Co" })).toBe("@Author: Jane Doe <Env Co>");
		expect(await authorFor("env-none", { ...setup, env: "none" })).toBe("@Author: Jane Doe");
		expect(await authorFor("env-comment", { ...setup, keyUid: WITH_COMMENT, env: "comment" })).toBe("@Author: Jane Doe <Example Corp>");
		expect(await authorFor("env-fallback", { repoConfig: "Repo Co", env: "Env Co", options: { company } })).toBe(
			"@Author: Configured Name <Env Co>"
		);
	});

	it("FIX_HEADERS_COMPANY applies with useGpgSignerAuthor off, and not to an explicit authorName", async () => {
		const off = { keyUid: WITH_COMMENT, env: "Env Co", options: { company, useGpgSignerAuthor: false } };
		expect(await authorFor("env-off", off)).toBe("@Author: Configured Name <Env Co>");
		expect(await authorFor("env-explicit", { ...off, options: { company, authorName: "Jane Doe" } })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
	});

	it("an empty or blank FIX_HEADERS_COMPANY is ignored", async () => {
		const setup = { keyUid: NO_COMMENT, repoConfig: "Repo Co", options: { company } };
		expect(await authorFor("env-empty", { ...setup, env: "" })).toBe("@Author: Jane Doe <Repo Co>");
		expect(await authorFor("env-blank", { ...setup, env: "   " })).toBe("@Author: Jane Doe <Repo Co>");
		expect(await authorFor("env-empty-config", { keyUid: NO_COMMENT, env: "", options: { company } })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
	});

	it("readPersonalCompany returns null when unset", async () => {
		const { workspace, restore } = await createShimmedWorkspace("pers-unset", []);
		const previousGlobal = process.env.GIT_CONFIG_GLOBAL;
		try {
			process.env.GIT_CONFIG_GLOBAL = join(workspace, "missing.gitconfig");
			expect(await readPersonalCompany(workspace)).toBeNull();
		} finally {
			if (previousGlobal === undefined) {
				delete process.env.GIT_CONFIG_GLOBAL;
			} else {
				process.env.GIT_CONFIG_GLOBAL = previousGlobal;
			}
			await restore();
		}
	});
});

describe("useGpgSignerAuthor off and an explicit authorName", () => {
	/**
	 * Restamps with useGpgSignerAuthor off.
	 * @param {string} name - Workspace name suffix.
	 * @param {object} options - fixHeaders options.
	 * @param {string} [repoConfig] - fixheaders.company in the repo config.
	 * @returns {Promise<string | undefined>} The `@Author` line.
	 */
	async function authorOff(name, options, repoConfig) {
		return authorFor(name, { keyUid: WITH_COMMENT, repoConfig, options: { useGpgSignerAuthor: false, ...options } });
	}

	it("appends the configured company to the git identity and never reads the key", async () => {
		expect(await authorOff("off-string", { company: "Example Org" })).toBe("@Author: Configured Name <Example Org>");
		expect(await authorOff("off-config", { company: { name: "Example Org", source: "config-first", signers: ["*@example.org"] } })).toBe(
			"@Author: Configured Name <Example Org>"
		);
	});

	it("gives none for the comment and none sources, which need the key", async () => {
		expect(await authorOff("off-comment", { company: { name: "Example Org", source: "comment" } })).toBe("@Author: Configured Name");
		expect(await authorOff("off-none", { company: { name: "Example Org", source: "none" } })).toBe("@Author: Configured Name");
	});

	it("applies the personal setting", async () => {
		expect(await authorOff("off-personal", { company: "Example Org" }, "Acme")).toBe("@Author: Configured Name <Acme>");
		expect(await authorOff("off-personal-none", { company: "Example Org" }, "none")).toBe("@Author: Configured Name");
	});

	it("keeps the configured company on an explicit authorName, and ignores the personal setting for it", async () => {
		const options = { company: "Example Org", authorName: "Jane Doe" };
		expect(await authorFor("explicit", { keyUid: WITH_COMMENT, options })).toBe("@Author: Jane Doe <Example Org>");
		expect(await authorFor("explicit-personal", { keyUid: WITH_COMMENT, repoConfig: "Acme", options })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
		expect(await authorFor("explicit-off", { keyUid: WITH_COMMENT, options: { ...options, useGpgSignerAuthor: false } })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
	});
});

describe("company values are cleaned", () => {
	it("unescapes parentheses in a UID comment", async () => {
		expect(parseSignerUidComment(String.raw`Jane Doe (Example \(EU\) Corp) <jane@example.com>`)).toBe("Example (EU) Corp");
		const uid = String.raw`Jane Doe (Example \(EU\) Corp) <jane@example.com>`;
		expect(await authorFor("clean-parens", { keyUid: uid, options: { company: { source: "comment" } } })).toBe(
			"@Author: Jane Doe <Example (EU) Corp>"
		);
	});

	it("removes angle brackets and control characters, and collapses whitespace, in every source", async () => {
		const uid = "Jane Doe (Example <Corp>\t  EU) <jane@example.com>";
		expect(await authorFor("clean-comment", { keyUid: uid, options: { company: { source: "comment" } } })).toBe(
			"@Author: Jane Doe <Example Corp EU>"
		);
		expect(await authorFor("clean-config", { keyUid: NO_COMMENT, options: { company: "  Example\u0007   <Org>\n" } })).toBe(
			"@Author: Jane Doe <Example Org>"
		);
		expect(await authorFor("clean-env", { keyUid: NO_COMMENT, env: "Env <Co>\u0007 Ltd" })).toBe("@Author: Jane Doe <Env Co Ltd>");
		expect(await authorFor("clean-git", { keyUid: NO_COMMENT, repoConfig: "Git   Co>" })).toBe("@Author: Jane Doe <Git Co>");
	});

	it("gives no company when nothing is left after cleaning", async () => {
		expect(await authorFor("clean-empty", { keyUid: NO_COMMENT, options: { company: "<>" } })).toBe("@Author: Jane Doe");
	});
});

describe("company in config files", () => {
	/**
	 * Writes config files into a fresh workspace and returns its path and the cleanup.
	 * @param {string} name - Workspace name suffix.
	 * @param {Record<string, unknown>} files - File name to JSON content.
	 * @returns {Promise<{ workspace: string, cleanup: () => Promise<void> }>} Workspace.
	 */
	async function configWorkspace(name, files) {
		const workspace = await createWorkspace(name);
		for (const [file, content] of Object.entries(files)) {
			await writeWorkspaceFile(join(workspace, file), JSON.stringify(content));
		}
		return { workspace, cleanup: () => cleanupWorkspace(workspace) };
	}

	it("keeps the name from an extended string company when the extending config adds signers", async () => {
		const { workspace, cleanup } = await configWorkspace("cfg-extends", {
			"base.json": { company: "Example Org" },
			"own.json": { extends: "./base.json", company: { signers: ["*@example.com"] } }
		});
		try {
			const loaded = await loadConfigFile("own.json", workspace);
			expect(loaded.company).toEqual({ name: "Example Org", signers: ["*@example.com"] });
			expect(await authorFor("cfg-extends-match", { keyUid: NO_COMMENT, options: { company: loaded.company } })).toBe(
				"@Author: Jane Doe <Example Org>"
			);
			expect(await authorFor("cfg-extends-miss", { keyUid: "Jane Doe <jane@example.net>", options: { company: loaded.company } })).toBe(
				"@Author: Jane Doe"
			);
		} finally {
			await cleanup();
		}
	});

	it("lets a string company in the extending config replace only the name", async () => {
		const { workspace, cleanup } = await configWorkspace("cfg-string-over-object", {
			"base.json": { company: { name: "Base Co", source: "comment-first", signers: ["*@example.com"] } },
			"own.json": { extends: "./base.json", company: "Own Co" }
		});
		try {
			expect((await loadConfigFile("own.json", workspace)).company).toEqual({
				name: "Own Co",
				source: "comment-first",
				signers: ["*@example.com"]
			});
		} finally {
			await cleanup();
		}
	});

	it("CLI --company sets only the name and keeps source and signers from the config object", async () => {
		const { workspace, cleanup } = await configWorkspace("cfg-cli", {
			"own.json": { company: { name: "Config Co", source: "config-first", signers: ["*@example.com"] } }
		});
		try {
			const options = await applyConfigFile({ config: join(workspace, "own.json"), company: "Cli Co" });
			expect(options.company).toEqual({ name: "Cli Co", source: "config-first", signers: ["*@example.com"] });
			expect((await applyConfigFile({ config: join(workspace, "own.json") })).company).toEqual({
				name: "Config Co",
				source: "config-first",
				signers: ["*@example.com"]
			});
			expect((await applyConfigFile({ config: join(workspace, "own.json"), company: { name: "Api Co" } })).company).toEqual({
				name: "Api Co"
			});
		} finally {
			await cleanup();
		}
	});

	it("rejects an invalid company with the config's location in the message", async () => {
		const { workspace, cleanup } = await configWorkspace("cfg-invalid", {
			"source.json": { company: { name: "Example Org", source: "bogus" } },
			"signers.json": { company: { signers: 5 } },
			"type.json": { company: ["Example Org"] }
		});
		try {
			await expect(loadConfigFile("source.json", workspace)).rejects.toThrow(/"company" in .*source\.json\.source must be one of/);
			await expect(loadConfigFile("signers.json", workspace)).rejects.toThrow(/signers must be a string or an array of strings/);
			await expect(loadConfigFile("type.json", workspace)).rejects.toThrow(/must be a string or an object/);
		} finally {
			await cleanup();
		}
	});
});
