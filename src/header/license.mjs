/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: src/header/license.mjs
 *	@Date: 2026-12-20T00:00:00-08:00 (1797753600)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:27:00-08:00 (1797949620)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { access, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { posix, resolve, win32 } from "node:path";
import parseSpdx from "spdx-expression-parse";
import { readHeaderField } from "./parser.mjs";

const require = createRequire(import.meta.url);
/** @type {string[]} */
const deprecatedIds = require("spdx-license-ids/deprecated.json");
/** @type {string[]} */
const licenseIds = require("spdx-license-ids/index.json");

/**
 * @fileoverview The `license` option: validation of the license id and resolution of the
 * `@License:` header line.
 *
 * The line reads `@License: <id> (see <file>)`, for example `@License: Apache-2.0 (see LICENSE)`.
 * The id is what npm accepts for package.json `license`: an SPDX expression, `UNLICENSED`, or
 * `SEE LICENSE IN <file>`. `UNLICENSED` is written as `UNLICENSED (all rights reserved)` and
 * `SEE LICENSE IN <file>` as `see <file>`. npm's British spellings `UNLICENCED` and `SEE LICENCE IN <file>` are accepted too.
 * @module fix-headers/header/license
 */

/** The keys a `license` object may carry. */
const LICENSE_KEYS = ["id", "file"];

/** License files looked for in the project root, in order, when `license.file` is not set. */
export const LICENSE_FILE_CANDIDATES = Object.freeze(["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING", "COPYING.md"]);

/** Spellings that map to one current id with certainty. */
const KNOWN_SPELLINGS = Object.freeze({
	gplv3: "GPL-3.0-only",
	gplv2: "GPL-2.0-only",
	unlicensed: "UNLICENSED",
	"apache 2.0": "Apache-2.0",
	"apache-2": "Apache-2.0",
	apache2: "Apache-2.0",
	"apache2.0": "Apache-2.0",
	"apache license 2.0": "Apache-2.0"
});

/**
 * Result of resolving the option.
 * @typedef {{ value: string | null, id: string, warnings: string[] }} ResolvedLicense
 */

/**
 * Suggests the id a rejected value most likely meant, only where the mapping is certain: a known
 * spelling (`GPLv3`) or an SPDX id written in the wrong letter case.
 * @param {string} raw - The rejected value.
 * @returns {string} ` (did you mean "...")?` or an empty string.
 */
function suggestion(raw) {
	const key = raw.trim().toLowerCase();
	const known = Object.hasOwn(KNOWN_SPELLINGS, key) ? KNOWN_SPELLINGS[key] : licenseIds.find((id) => id.toLowerCase() === key);
	return known === undefined ? "" : ` (did you mean "${known}"?)`;
}

/**
 * The current id for a deprecated one, and the sentence that says so.
 * @param {string} id - A deprecated SPDX id.
 * @param {boolean} plus - Whether it was written with a trailing `+`.
 * @returns {string} The warning text after the leading `license: `.
 */
function deprecatedWarning(id, plus) {
	const family = /^((?:A|L)?GPL-\d\.\d)$/.exec(id);
	if (family === null) {
		return `"${id}" is a deprecated SPDX license id; check the SPDX list for its replacement`;
	}
	const current = plus ? `${id}-or-later` : `${id}-only`;
	return `"${id}${plus ? "+" : ""}" is a deprecated SPDX license id; use "${plus ? current : `${id}-only" or "${id}-or-later`}" instead`;
}

/**
 * Collects the deprecated ids an SPDX expression uses.
 * @param {{license?: string, plus?: boolean, left?: unknown, right?: unknown}} node - Parsed expression.
 * @param {Array<{id: string, plus: boolean}>} found - Collected ids (appended to).
 * @returns {Array<{id: string, plus: boolean}>} The same list.
 */
function collectDeprecated(node, found) {
	if (typeof node.license === "string") {
		if (deprecatedIds.includes(node.license)) {
			found.push({ id: node.license, plus: node.plus === true });
		}
		return found;
	}
	collectDeprecated(/** @type {typeof node} */ (node.left), found);
	collectDeprecated(/** @type {typeof node} */ (node.right), found);
	return found;
}

/**
 * Reads package.json's `license` value.
 * @param {string} projectRoot - Project root.
 * @param {string} manifestPath - How error messages name the file (`package.json`, `packages/x/package.json`).
 * @returns {Promise<string>} The trimmed value, empty when there is none.
 */
async function readManifestLicense(projectRoot, manifestPath) {
	let text;
	try {
		text = await readFile(resolve(projectRoot, "package.json"), "utf8");
	} catch (error) {
		if (error.code === "ENOENT") {
			throw new TypeError(`license: the project has no license: there is no ${manifestPath}; give license.id`, {
				cause: error
			});
		}
		throw new Error(`license: ${manifestPath} could not be read: ${error.message}`, { cause: error });
	}
	let manifest;
	try {
		manifest = JSON.parse(text);
	} catch (error) {
		throw new Error(`license: ${manifestPath} could not be parsed: ${error.message}`, { cause: error });
	}
	const field = manifest?.license;
	return typeof field === "string" ? field.trim() : typeof field?.type === "string" ? field.type.trim() : "";
}

/**
 * Whether a project-relative file exists.
 * @param {string} projectRoot - Project root.
 * @param {string} file - Path relative to it.
 * @returns {Promise<boolean>} Whether it exists.
 */
async function exists(projectRoot, file) {
	return access(resolve(projectRoot, file)).then(
		() => true,
		() => false
	);
}

/**
 * Whether a path is relative and stays inside the project root.
 * @param {string} file - Path as written.
 * @returns {boolean} Whether it is a relative path inside the root.
 */
function isInsideRoot(file) {
	if (posix.isAbsolute(file) || win32.isAbsolute(file)) {
		return false;
	}
	const normal = posix.normalize(file.replace(/\\/g, "/"));
	return normal !== ".." && !normal.startsWith("../");
}

/**
 * Rejects a license file name that would close the header's comment or end its line.
 * @param {string} file - The file name as written.
 * @param {string} what - What the name belongs to, for the message.
 * @returns {void}
 * @throws {TypeError} When the name contains a line break, `*\/`, `-->` or `--!>`.
 */
function assertNoCommentCloser(file, what) {
	if (/\*\/|-->|--!>|[\r\n]/.test(file)) {
		throw new TypeError(
			`license: ${what}, which contains a line break, "*/", "-->" or "--!>" and would close the header's comment or end its line; rename the file`
		);
	}
}

/**
 * Reads and validates a license id (package.json's or `license.id`).
 * @param {string} raw - The trimmed id.
 * @param {string} source - Where it came from, for error messages.
 * @returns {{kind: "unlicensed"} | {kind: "see", file: string} | {kind: "spdx", warnings: string[]}} What the id is.
 * @throws {TypeError} When it is empty or not a valid SPDX expression, `UNLICENSED` or `SEE LICENSE IN <file>`.
 */
function parseId(raw, source) {
	if (raw === "") {
		throw new TypeError(
			source === "license.id"
				? "license: license.id is empty"
				: `license: the project has no license: ${source} is missing; set it or give license.id`
		);
	}
	if (raw === "UNLICENSED" || raw === "UNLICENCED") {
		return { kind: "unlicensed" };
	}
	const see = /^SEE LICEN[CS]E IN\s+(\S[\s\S]*)$/.exec(raw);
	if (see !== null) {
		const file = see[1].trim();
		assertNoCommentCloser(file, `${source} names the license file ${JSON.stringify(file)}`);
		return { kind: "see", file };
	}
	let tree;
	try {
		tree = parseSpdx(raw);
	} catch {
		throw new TypeError(`license: ${source} is ${JSON.stringify(raw)}, which is not a valid SPDX license expression${suggestion(raw)}`);
	}
	return { kind: "spdx", warnings: collectDeprecated(tree, []).map(({ id, plus }) => `license: ${deprecatedWarning(id, plus)}`) };
}

/**
 * Validates the shape of the `license` option and an explicit `license.id`, without reading anything.
 * Called once per run, before any file is read or written.
 * @param {unknown} license - The option: `true`, `false`/unset, or `{ id?, file? }`.
 * @returns {{ id?: string, file?: string } | null} The option as an object, or null when it is off.
 * @throws {TypeError} When the option is malformed, `license.file` is absolute or leaves the project root, or `license.id` is not valid.
 */
export function validateLicenseOption(license) {
	if (license === undefined || license === null || license === false) {
		return null;
	}
	if (license !== true && (typeof license !== "object" || Array.isArray(license))) {
		throw new TypeError(
			`Invalid license option: ${JSON.stringify(license)} (expected true, false or an object such as { id: "Apache-2.0" })`
		);
	}
	const options = license === true ? {} : /** @type {{id?: unknown, file?: unknown}} */ (license);
	const unknown = Object.keys(options).filter((key) => !LICENSE_KEYS.includes(key));
	if (unknown.length > 0) {
		throw new TypeError(`Invalid license option: unknown key "${unknown[0]}" (supported keys: ${LICENSE_KEYS.join(", ")})`);
	}
	if (options.id !== undefined && typeof options.id !== "string") {
		throw new TypeError(`Invalid license.id: ${JSON.stringify(options.id)} (expected a string)`);
	}
	if (
		options.file !== undefined &&
		(typeof options.file !== "string" || options.file.trim() === "" || !isInsideRoot(options.file.trim()))
	) {
		throw new TypeError(`Invalid license.file: ${JSON.stringify(options.file)} (expected a path relative to the project root, inside it)`);
	}
	if (typeof options.file === "string") {
		assertNoCommentCloser(options.file.trim(), `license.file is ${JSON.stringify(options.file)}`);
	}
	const id = typeof options.id === "string" ? options.id.trim() : undefined;
	if (id !== undefined) {
		parseId(id, "license.id");
	}
	return { ...(id === undefined ? {} : { id }), ...(typeof options.file === "string" ? { file: options.file.trim() } : {}) };
}

/**
 * Resolves the `license` option for one project root to the text after `@License:`, reading that
 * root's package.json (when the id is not given) and checking for its license file. The id comes
 * from `license.id` for every root, or from each root's own package.json `license`; the license file is
 * `license.file` or the first of {@link LICENSE_FILE_CANDIDATES} that exists in that root.
 * @param {unknown} license - The option: `true`, `false`/unset, or `{ id?, file? }`.
 * @param {string} projectRoot - The project root package.json and the license file resolve from.
 * @param {string} [rootLabel=""] - The root relative to the scan root, to name its package.json in messages (`packages/x`).
 * @returns {Promise<ResolvedLicense | null>} The value to write (null for no line, with a warning saying why) and any
 * warnings, or null when the option is off.
 * @throws {TypeError} When the option is malformed, the project has no license, or the id is not valid.
 * @throws {Error} When package.json cannot be read or parsed.
 */
export async function resolveLicenseOption(license, projectRoot, rootLabel = "") {
	const options = validateLicenseOption(license);
	if (options === null) {
		return null;
	}
	const fromOption = options.id !== undefined;
	const manifestPath = rootLabel === "" || rootLabel === "." ? "package.json" : `${rootLabel}/package.json`;
	const source = fromOption ? "license.id" : `${manifestPath} "license"`;
	const raw = fromOption ? /** @type {string} */ (options.id) : await readManifestLicense(projectRoot, manifestPath);
	const parsed = parseId(raw, source);

	/** @type {string[]} */
	const warnings = [];
	if (parsed.kind === "unlicensed") {
		if (options.file !== undefined) {
			warnings.push(`license: license.file ${options.file} is ignored for UNLICENSED`);
		}
		return { value: "UNLICENSED (all rights reserved)", id: raw, warnings };
	}
	if (parsed.kind === "spdx") {
		warnings.push(...parsed.warnings);
	}

	let file = options.file ?? (parsed.kind === "see" ? parsed.file : null);
	if (file !== null && !isInsideRoot(file)) {
		warnings.push(
			`license: ${source} names the license file ${file}, which is outside the project root; no @License line is written for it (an existing line is kept)`
		);
		return { value: null, id: raw, warnings };
	}
	if (file === null) {
		for (const candidate of LICENSE_FILE_CANDIDATES) {
			if (await exists(projectRoot, candidate)) {
				file = candidate;
				break;
			}
		}
		if (file === null) {
			file = "LICENSE";
			warnings.push(
				`license: no license file found in the project root (looked for ${LICENSE_FILE_CANDIDATES.join(", ")}); writing "see LICENSE"`
			);
		}
	} else if (!(await exists(projectRoot, file))) {
		warnings.push(`license: the license file ${file} does not exist in the project root`);
	}
	return { value: parsed.kind === "see" ? `see ${file}` : `${raw} (see ${file})`, id: raw, warnings };
}

/**
 * Reads the value of an existing `@License:` field in a header, as written.
 * @param {string} headerText - Header text.
 * @param {string} [filePath=""] - File path used for syntax selection.
 * @param {Parameters<typeof readHeaderField>[3]} [syntaxOptions={}] - Syntax resolution options.
 * @returns {string | null} The value (an empty string for an empty `@License:` line, which is kept as it is), or null when the header has no such field.
 */
export function readHeaderLicense(headerText, filePath = "", syntaxOptions = {}) {
	return readHeaderField(headerText, "License", filePath, syntaxOptions);
}
