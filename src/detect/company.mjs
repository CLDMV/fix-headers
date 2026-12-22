/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: src/detect/company.mjs
 *	@Date: 2026-03-01T13:32:57-08:00 (1772400777)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:26:43-08:00 (1797949603)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { readPersonalCompany } from "../utils/git.mjs";

/**
 * @fileoverview Decides the company tag on `@Author` (`Name <Company>`).
 * @module fix-headers/detect/company
 */

/**
 * Company modes: where the `@Author` company comes from for a name resolved from the OpenPGP signing key.
 * @typedef {"config" | "comment" | "comment-first" | "config-first" | "none"} CompanySource
 */

/**
 * The `company` option in its object form. A plain string means `{ name: <string>, source: "config" }`.
 * @typedef {{ name?: string, source?: CompanySource, signers?: string[] | string }} CompanyOption
 */

/** The accepted `source` values. */
const COMPANY_SOURCES = ["config", "comment", "comment-first", "config-first", "none"];

/**
 * Cleans a company value from any source: control characters and angle brackets are removed (they would
 * break the `Name <Company>` tag), whitespace runs collapse to one space, and the ends are trimmed.
 * @param {unknown} value - Raw value.
 * @returns {string | null} Clean value, or null when nothing is left.
 */
export function cleanCompany(value) {
	if (typeof value !== "string") {
		return null;
	}
	const cleaned = value
		.replace(/[\p{Cc}<>]/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	return cleaned.length > 0 ? cleaned : null;
}

/**
 * Validates the `company` option (string or object) and returns its object form. Throws on a shape or
 * value that cannot be used, so a typo in a config fails loudly instead of silently tagging nobody.
 * @param {unknown} company - The option value.
 * @param {string} [label="company"] - Where the value came from, for error messages.
 * @returns {{ name?: string, source?: CompanySource, signers?: string[] } | undefined} Object form, undefined when unset.
 */
export function validateCompanyOption(company, label = "company") {
	if (company === undefined || company === null) {
		return undefined;
	}
	if (typeof company === "string") {
		return { name: company };
	}
	if (typeof company !== "object" || Array.isArray(company)) {
		throw new Error(`${label} must be a string or an object { name, source, signers }`);
	}
	const value = /** @type {Record<string, unknown>} */ (company);
	/** @type {{ name?: string, source?: CompanySource, signers?: string[] }} */
	const output = {};
	if (value.name !== undefined) {
		if (typeof value.name !== "string") {
			throw new Error(`${label}.name must be a string`);
		}
		output.name = value.name;
	}
	if (value.source !== undefined) {
		if (typeof value.source !== "string" || !COMPANY_SOURCES.includes(value.source)) {
			throw new Error(`${label}.source must be one of ${COMPANY_SOURCES.join(", ")}`);
		}
		output.source = /** @type {CompanySource} */ (value.source);
	}
	if (value.signers !== undefined) {
		const list = typeof value.signers === "string" ? [value.signers] : value.signers;
		if (!Array.isArray(list) || !list.every((glob) => typeof glob === "string")) {
			throw new Error(`${label}.signers must be a string or an array of strings (email globs)`);
		}
		output.signers = list;
	}
	return output;
}

/**
 * Tests an email against a list of globs (`*` any run of characters, `?` one character), ignoring case.
 * @param {string | null} email - Email to test.
 * @param {string[]} globs - Email globs.
 * @returns {boolean} True when one glob matches.
 */
function matchesEmailGlob(email, globs) {
	if (!email) {
		return false;
	}
	return globs.some((glob) => {
		const pattern = glob
			.split("")
			.map((character) => (character === "*" ? ".*" : character === "?" ? "." : character.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
			.join("");
		return new RegExp(`^${pattern}$`, "i").test(email);
	});
}

/**
 * Picks the company for a source mode.
 * @param {CompanySource} source - Mode.
 * @param {string | null} name - Configured company name.
 * @param {string | null} comment - Signer UID comment.
 * @returns {string | null} Company, or null for none.
 */
function pickCompany(source, name, comment) {
	switch (source) {
		case "comment":
			return comment;
		case "comment-first":
			return comment || name;
		case "config-first":
			return name || comment;
		case "none":
			return null;
		default:
			return name;
	}
}

/**
 * Reads the personal setting: the `FIX_HEADERS_COMPANY` environment variable, else the `fixheaders.company`
 * git setting. Blank values count as unset. The git lookup is cached per project folder in `cache`.
 * @param {string} cwd - Project directory.
 * @param {Map<string, Promise<string | null>> | undefined} cache - Per-run cache.
 * @returns {Promise<string | null>} The setting, or null.
 */
async function readPersonal(cwd, cache) {
	const fromEnv = (process.env.FIX_HEADERS_COMPANY ?? "").trim();
	if (fromEnv.length > 0) {
		return fromEnv;
	}
	let lookup = cache?.get(cwd);
	if (!lookup) {
		lookup = readPersonalCompany(cwd);
		cache?.set(cwd, lookup);
	}
	return ((await lookup) ?? "").trim() || null;
}

/**
 * Decides the company tag on `@Author` (`Name <Company>`).
 *
 * The personal setting wins for the detected author's own name: the `FIX_HEADERS_COMPANY` environment
 * variable, else the `fixheaders.company` git setting, whose value is a literal company, `none`, or
 * `comment` (the signing key's UID comment). It is not applied to a name that may be someone else's (the
 * last commit's signer or author) or to an explicit `authorName`. Otherwise the `company` option applies.
 * With `useGpgSignerAuthor` it applies only to a name resolved from the OpenPGP signing key (limited to
 * `signers` when set, and shaped by `source`); fallback names get none. With it off, or with an explicit
 * `authorName`, no signing key is read: the configured name applies, except for the `comment` and `none`
 * sources, which then give none. Every value is cleaned with {@link cleanCompany}.
 * @param {string} cwd - Project directory.
 * @param {{ useGpgSignerAuthor?: boolean, authorName?: string, company?: string | CompanyOption, cache?: Map<string, Promise<string | null>> }} options - Resolve options.
 * @param {{ fromSigningKey: boolean, nameSource: string, signerCompany: string | null, signerEmail: string | null }} identity - Detected identity.
 * @returns {Promise<string | undefined>} Company, or undefined for none.
 */
export async function resolveAuthorCompany(cwd, options, identity) {
	const normalized = validateCompanyOption(options.company) ?? {};
	const explicitName = Boolean(options.authorName);
	const own = options.useGpgSignerAuthor !== true || identity.fromSigningKey || identity.nameSource === "user-name";
	if (!explicitName && own) {
		const personal = await readPersonal(cwd, options.cache);
		if (personal !== null) {
			if (personal.toLowerCase() === "none") {
				return undefined;
			}
			if (personal.toLowerCase() === "comment") {
				return (identity.fromSigningKey ? cleanCompany(identity.signerCompany) : null) ?? undefined;
			}
			return cleanCompany(personal) ?? undefined;
		}
	}

	const name = cleanCompany(normalized.name);
	const source = normalized.source ?? "config";
	const signers = normalized.signers ?? [];
	if (options.useGpgSignerAuthor !== true || explicitName) {
		return (source === "comment" || source === "none" ? null : name) ?? undefined;
	}
	if (!identity.fromSigningKey) {
		return undefined;
	}
	if (signers.length > 0 && !matchesEmailGlob(identity.signerEmail, signers)) {
		return undefined;
	}
	return pickCompany(source, name, cleanCompany(identity.signerCompany)) ?? undefined;
}
