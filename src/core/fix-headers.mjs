/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: src/core/fix-headers.mjs
 *	@Date: 2026-03-01T17:59:32-08:00 (1772416772)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:26:41-08:00 (1797949601)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, relative, resolve } from "node:path";
import { applyConfigOption } from "../config/load.mjs";
import { DEFAULT_HEADER_MARGIN, DEFAULT_HEADER_SPACING, resolveLayoutCount } from "../constants.mjs";
import { discoverFiles, resolveExcludeFiles } from "./file-discovery.mjs";
import { getContentSkipReason, getEnabledDetectors, getHeaderSkipReason, resolveForcedDetectors } from "../detectors/index.mjs";
import { declarationCopySkipReason, isDeclarationFile } from "../detectors/node.mjs";
import { createDeclarationSourceResolver } from "./declaration-sources.mjs";
import { detectProjectFromMarkers, resolveProjectMetadata } from "../detect/project.mjs";
import {
	checkHeaderDates,
	convertDatePayload,
	dateYear,
	normalizeDatePayload,
	repairDateEpoch,
	resolveCreatedDate
} from "../header/dates.mjs";
import { readHeaderLicense, resolveLicenseOption, validateLicenseOption } from "../header/license.mjs";
import { buildHeader } from "../header/template.mjs";
import { compareHeaderFields } from "../header/fields.mjs";
import {
	extractHeaderlessBody,
	findProjectHeader,
	getUnclosedCommentSkipReason,
	replaceOrInsertHeader,
	restoreTopLines
} from "../header/parser.mjs";
import { createUnifiedDiff } from "../utils/diff.mjs";
import { readFileDates } from "../utils/fs.mjs";
import { getGitCreationDate, getGitLastModifiedDate, readGitHeadFile } from "../utils/git.mjs";
import { assertTimeZone, toDatePayload } from "../utils/time.mjs";

/**
 * @typedef {{
 *  cwd?: string,
 *  input?: string | string[],
 *  dryRun?: boolean,
 *  check?: boolean,
 *  fixCreatedDate?: boolean,
 *  strictCreatedDate?: boolean,
 *  rewriteDeclarationCopies?: boolean,
 *  tsconfig?: string,
 *  strictHeaderBlock?: boolean,
 *  normalizeDateFormat?: boolean,
 *  timezone?: string,
 *  convertTimezone?: boolean,
 *  configFile?: string,
 *  sampleOutput?: boolean,
 *  forceAuthorUpdate?: boolean,
 *  forceLastModifiedAuthorUpdate?: boolean,
 *  useGpgSignerAuthor?: boolean,
 *  enabledDetectors?: string[],
 *  disabledDetectors?: string[],
 *  forcedDetectors?: string[],
 *  detectorSyntaxOverrides?: Record<string, { linePrefix?: string, lineSeparator?: string, blockStart?: string, blockLinePrefix?: string, blockEnd?: string }>,
 *  includeFolders?: Array<string | { path: string, recursive?: boolean }>,
 *  excludeFolders?: string[],
 *  exclude?: { files?: string[] },
 *  license?: boolean | { id?: string, file?: string },
 *  includeExtensions?: string[],
 *  gitignore?: boolean | string | string[],
 *  projectName?: string,
 *  language?: string,
 *  projectRoot?: string,
 *  marker?: string | null,
 *  authorName?: string,
 *  authorEmail?: string,
 *  company?: string | { name?: string, source?: "config" | "comment" | "comment-first" | "config-first" | "none", signers?: string[] | string },
 *  companyName?: string,
 *  copyrightStartYear?: number,
 *  spacing?: number,
 *  margin?: number
 * }} FixHeadersOptions
 */

/**
 * @typedef {import("../header/fields.mjs").HeaderFieldIssue} HeaderFieldIssue
 */

/**
 * Rewrites a header date payload (format or zone), keeping its instant.
 * @typedef {(payload: {date: string, timestamp: number}) => {date: string, timestamp: number}} DateRewrite
 */

/**
 * Result of a run. With `sampleOutput: true`, each changed entry carries a `sample`:
 * - `previousValue` / `newValue` - the header block before (null when the file had none) and after.
 * - `diff` - a unified diff of the header block (`--- a/<file>` / `+++ b/<file>`, `/dev/null`
 *   when there was no previous header), with hunk line numbers relative to the file.
 * - `issues` - one `{ field, previous, detected }` entry per header field whose written value
 *   differs from the existing header. Values are the field text as written in the header
 *   (dates keep their `date (timestamp)` form; `previous` is null when the field was missing).
 *   Fields fix-headers preserves - the original `@Author`/`@Email` (unless `forceAuthorUpdate`)
 *   and the `@Last modified by` identity (unless the file's content was edited, or
 *   `forceLastModifiedAuthorUpdate` is set) - are compared against what is actually written, so
 *   they only appear when they really change. Because an updated file gets a fresh
 *   `@Last modified time`, `lastModifiedAt` is listed for every changed file that already had a header.
 * - `detectedValues` - the metadata resolved for the file. `projectNameSource` says where
 *   `projectName` came from: `{ from: "manifest", driver, manifest, dir }`,
 *   `{ from: "folder", dir }` or `{ from: "option" }`. `companyName` is the `@Copyright` holder
 *   (null when nothing provides one, and the line then carries none), and `companyNameSource`
 *   says where it came from: `{ from: "manifest", driver, manifest, dir }`, `{ from: "option" }`
 *   or `{ from: "none" }`. `copyrightStartYear` is the start year written for the file, and
 *   `copyrightStartYearSource` says where it came from: `"option"` (`copyrightStartYear`) or
 *   `"created-date"` (the year of the file's `@Date`).
 *
 * `metadata.copyrightStartYear` is the `copyrightStartYear` option, or null when it is not set.
 *
 * Files whose format cannot carry the header comment are not processed: each is listed in
 * `skipped` as `{ file, reason }` and counted in `filesSkipped`, not in `filesScanned` or
 * `changes`. That covers strict `.json`, files with no extension or an extension no enabled
 * detector handles (for example one added through `includeExtensions`), Markdown unless
 * `forcedDetectors` includes `"markdown"`, and a `.php` file that does not open with `<?php`.
 *
 * `licenseWarnings` is present (a list of messages) only when the `license` option raised any: no
 * license file found, a missing `license.file`, or a deprecated SPDX id. It never changes the exit code.
 *
 * `copyrightWarnings` lists, as `{ file, copyright }`, every additional `@Copyright` a header
 * keeps: a `@Copyright` line after the header's own (in the header or a stacked copy of it)
 * that names another holder. The same values are on the file's entry in `changes` as
 * `extraCopyrights`. A warning is reported on every run that finds it and changes nothing on
 * its own.
 * @typedef {{
 *  metadata: {
 *   projectName: string,
 *   projectNameSource: import("../detect/project.mjs").ProjectNameSource,
 *   language: string,
 *   projectRoot: string,
 *   marker: string | null,
 *   authorName: string,
 *   authorEmail: string,
 *   companyName: string | null,
 *   companyNameSource: import("../detect/project.mjs").CompanyNameSource,
 *   copyrightStartYear: number | null
 *  },
 *  detectedProjects: string[],
 *  filesScanned: number,
 *  filesUpdated: number,
 *  filesSkipped: number,
 *  skipped: Array<{file: string, reason: string}>,
 *  dryRun: boolean,
 *  check: boolean,
 *  filesWithDateDrift?: number,
 *  dateAdvisories?: number,
 *  copyrightWarnings: Array<{file: string, copyright: string}>,
 *  licenseWarnings?: string[],
 *  changes: Array<{file: string, changed: boolean, extraCopyrights?: string[], dateIssues?: import("../header/dates.mjs").DateCheckIssue[], sample?: { previousValue: string | null, newValue: string, diff: string, issues: HeaderFieldIssue[], detectedValues?: {
 *   projectName: string,
 *   projectNameSource: import("../detect/project.mjs").ProjectNameSource,
 *   language: string,
 *   projectRoot: string,
 *   marker: string | null,
 *   authorName: string,
 *   authorEmail: string,
 *   companyName: string | null,
 *   companyNameSource: import("../detect/project.mjs").CompanyNameSource,
 *   copyrightStartYear: number,
 *   copyrightStartYearSource: "option" | "created-date",
 *   createdAtSource: string,
 *   lastModifiedAtSource: string,
 *   createdAt: {date: string, timestamp: number},
 *   lastModifiedAt: {date: string, timestamp: number}
 *  } }}>
 * }} FixHeadersResult
 */

/**
 * Resolves runtime options including optional JSON config file loading (with `extends`).
 * Options passed directly win over everything from the config file.
 * @param {FixHeadersOptions} options - Runtime options.
 * @returns {Promise<FixHeadersOptions>} Effective runtime options.
 */
function resolveRuntimeOptions(options) {
	return applyConfigOption(options, "configFile");
}

/**
 * Normalizes the `input` option to a list of paths. A string is one path, an array is several
 * (CLI `--input` is repeatable); blank entries are dropped, so an empty list means no input.
 * @param {unknown} input - Option value.
 * @returns {string[]} Non-blank input paths, possibly empty.
 */
function resolveInputs(input) {
	if (input === undefined || input === null) {
		return [];
	}
	const list = Array.isArray(input) ? input : [input];
	if (list.some((entry) => typeof entry !== "string")) {
		throw new Error(`input must be a path or an array of paths, got ${JSON.stringify(input)}`);
	}
	return list.filter((entry) => entry.trim().length > 0);
}

/**
 * Extracts original author identity from an existing header block.
 * @param {string} headerText - Existing header content.
 * @returns {{ authorName?: string, authorEmail?: string }} Parsed identity values.
 */
function extractHeaderAuthorIdentity(headerText) {
	const authorMatch = headerText.match(/@Author:\s*(.+)$/m);
	const emailMatch = headerText.match(/@Email:\s*<([^>\n]+)>/m);

	return {
		authorName: authorMatch?.[1]?.trim(),
		authorEmail: emailMatch?.[1]?.trim()
	};
}

/**
 * Extracts original last-modified-by identity from an existing header block.
 * @param {string} headerText - Existing header content.
 * @returns {{ authorName?: string, authorEmail?: string }} Parsed identity values.
 */
function extractHeaderLastModifiedIdentity(headerText) {
	const match = headerText.match(/@Last modified by:\s*(.+?)\s*\(([^)\n]+)\)\s*$/m);

	return {
		authorName: match?.[1]?.trim(),
		authorEmail: match?.[2]?.trim()
	};
}

/**
 * Extracts original created-at payload from an existing header block.
 * @param {string} headerText - Existing header content.
 * @returns {{date: string, timestamp: number} | null} Parsed created-at value.
 */
function extractHeaderCreatedAt(headerText) {
	const dateMatch = headerText.match(/@Date:\s*(.+?)\s*\((\d+)\)$/m);
	if (!dateMatch || !dateMatch[1] || !dateMatch[2]) {
		return null;
	}

	const timestamp = Number.parseInt(dateMatch[2], 10);
	if (Number.isNaN(timestamp)) {
		return null;
	}

	return {
		date: dateMatch[1].trim(),
		timestamp
	};
}

/**
 * Extracts original last-modified payload from an existing header block.
 * @param {string} headerText - Existing header content.
 * @returns {{date: string, timestamp: number} | null} Parsed last-modified value.
 */
function extractHeaderLastModifiedAt(headerText) {
	const modifiedMatch = headerText.match(/@Last modified time:\s*(.+?)\s*\((\d+)\)$/m);
	if (!modifiedMatch || !modifiedMatch[1] || !modifiedMatch[2]) {
		return null;
	}

	const timestamp = Number.parseInt(modifiedMatch[2], 10);
	if (Number.isNaN(timestamp)) {
		return null;
	}

	return {
		date: modifiedMatch[1].trim(),
		timestamp
	};
}

/**
 * Reads the project header of a declaration's source file.
 * @param {string | null} sourcePath - Absolute source path, or null when none was found.
 * @param {Parameters<typeof findProjectHeader>[2]} syntaxOptions - Header syntax options.
 * @returns {Promise<string>} The header text, or an empty string when there is no source or it has no header.
 */
async function readSourceHeader(sourcePath, syntaxOptions) {
	if (sourcePath === null) {
		return "";
	}
	const content = await readFile(sourcePath, "utf8");
	const header = findProjectHeader(content, sourcePath, syntaxOptions);
	return header ? content.slice(header.start, header.end) : "";
}

/**
 * Decides whether a file's content (everything outside its header) was edited, by comparing
 * it with the file at git `HEAD`. The header is taken out of both sides first, so a run that
 * only rewrites the header (dates, framing, spacing, margin, other fields, or adding one) does
 * not count as an edit.
 * - `tracked`: edited when the body differs from the body at `HEAD`.
 * - `untracked`: a file `HEAD` does not have (new, ignored, or no commits yet) counts as edited.
 * - `no-git`: outside a git work tree there is nothing to compare with, so it is not an edit
 *   and the recorded `@Last modified by` is kept.
 * @param {string} content - Current file content.
 * @param {string} filePath - Absolute file path.
 * @param {Parameters<typeof extractHeaderlessBody>[2]} syntaxOptions - Syntax resolution options.
 * @returns {Promise<{edited: boolean, state: "tracked" | "untracked" | "no-git"}>} Edit verdict and git state.
 */
async function detectContentEdit(content, filePath, syntaxOptions) {
	const head = await readGitHeadFile(filePath);
	if (head.state !== "tracked") {
		return { edited: head.state === "untracked", state: head.state };
	}
	const edited = extractHeaderlessBody(head.content, filePath, syntaxOptions) !== extractHeaderlessBody(content, filePath, syntaxOptions);
	return { edited, state: "tracked" };
}

/**
 * @fileoverview Main header-fixing engine with auto-detection and override support.
 * @module fix-headers/core/fix-headers
 */

/**
 * Fixes headers in a project using auto-detected metadata unless overridden.
 * @param {FixHeadersOptions} [options={}] - Runtime options.
 * @returns {Promise<FixHeadersResult>} Process report.
 */
export async function fixHeaders(options = {}) {
	const effectiveOptions = await resolveRuntimeOptions(options);
	const timeZone =
		effectiveOptions.timezone === undefined || effectiveOptions.timezone === null ? null : assertTimeZone(effectiveOptions.timezone);
	const convertTimezone = effectiveOptions.convertTimezone === true;
	if (convertTimezone && !timeZone) {
		throw new Error(
			"convertTimezone requires timezone: set timezone (CLI --timezone <name>) to the IANA zone to convert header dates into"
		);
	}
	const forcedDetectors = resolveForcedDetectors(effectiveOptions.forcedDetectors);
	const scanRoot = resolve(effectiveOptions.projectRoot || effectiveOptions.cwd || process.cwd());
	// Per-run cache of the personal company git lookup, shared by every file's metadata resolution.
	const companyCache = new Map();
	const metadata = await resolveProjectMetadata({
		...effectiveOptions,
		cache: companyCache,
		cwd: scanRoot
	});
	resolveLayoutCount(effectiveOptions.spacing, "spacing", DEFAULT_HEADER_SPACING);
	resolveLayoutCount(effectiveOptions.margin, "margin", DEFAULT_HEADER_MARGIN);
	resolveExcludeFiles(effectiveOptions.exclude);
	// The option's shape and an explicit id are validated before any file is read. Each project root resolves its own
	// license (its package.json, its license file): with the id taken from package.json, every root is resolved in a pass
	// before the first file is written (see below), so an invalid license in any root stops the run with nothing written.
	// Without the option, an existing @License line is kept as it is.
	const licenseOption = validateLicenseOption(effectiveOptions.license);
	/** @type {Map<string, Promise<Awaited<ReturnType<typeof resolveLicenseOption>>>>} */
	const licenseByRoot = new Map();
	/** @type {string[]} */
	const licenseWarnings = [];
	/**
	 * Resolves the license of one project root, once.
	 * @param {string} projectRoot - Project root.
	 * @returns {Promise<Awaited<ReturnType<typeof resolveLicenseOption>>>} The resolved license.
	 */
	const licenseFor = (projectRoot) => {
		if (!licenseByRoot.has(projectRoot)) {
			licenseByRoot.set(projectRoot, resolveLicenseOption(licenseOption, projectRoot, relative(scanRoot, projectRoot).replace(/\\/g, "/")));
		}
		return /** @type {Promise<Awaited<ReturnType<typeof resolveLicenseOption>>>} */ (licenseByRoot.get(projectRoot));
	};
	const check = effectiveOptions.check === true;
	const dryRun = check || effectiveOptions.dryRun === true;
	const fixCreatedDate = effectiveOptions.fixCreatedDate === true;
	const rewriteDeclarationCopies = effectiveOptions.rewriteDeclarationCopies !== false;
	/** @type {DateRewrite} */
	const keepDate = (payload) => payload;
	/** @type {DateRewrite} */
	const formatDate = effectiveOptions.normalizeDateFormat === true ? normalizeDatePayload : keepDate;
	// Dates taken from git, the filesystem, or the clock are written in `timezone`; dates already
	// in a header are only moved into it by the `convertTimezone` sweep. Either way the instant is kept.
	/** @type {DateRewrite} */
	const toZone = timeZone ? (payload) => convertDatePayload(payload, timeZone) : keepDate;
	const toZoneIfSweeping = convertTimezone ? toZone : keepDate;

	const discoveryOptions = {
		language: metadata.language,
		enabledDetectors: effectiveOptions.enabledDetectors,
		disabledDetectors: effectiveOptions.disabledDetectors,
		forcedDetectors,
		includeFolders: effectiveOptions.includeFolders,
		excludeFolders: effectiveOptions.excludeFolders,
		exclude: effectiveOptions.exclude,
		includeExtensions: effectiveOptions.includeExtensions,
		gitignore: effectiveOptions.gitignore
	};
	const inputs = resolveInputs(effectiveOptions.input);
	const findDeclarationSource = createDeclarationSourceResolver({ scanRoot, tsconfig: effectiveOptions.tsconfig });

	/** @type {string[]} */
	let files;
	if (inputs.length > 0) {
		// Every input is processed: the union of the files named and the files discovered
		// under the folders named, each file once, in the order the inputs were given.
		const collected = new Set();
		for (const input of inputs) {
			const inputPath = resolve(scanRoot, input);
			const targetStats = await stat(inputPath).catch(() => null);
			if (!targetStats) {
				throw new Error(`Input path does not exist: ${input}`);
			}

			if (targetStats.isFile()) {
				collected.add(inputPath);
			} else if (targetStats.isDirectory()) {
				for (const file of await discoverFiles({ ...discoveryOptions, projectRoot: inputPath })) {
					collected.add(file);
				}
			} else {
				throw new Error(`Input path must be a file or directory: ${input}`);
			}
		}
		files = Array.from(collected);
	} else {
		files = await discoverFiles({ ...discoveryOptions, projectRoot: scanRoot });
	}

	// With the id taken from each project's package.json, every root a file belongs to is resolved before anything is
	// written, so an invalid or missing license in any root fails the run first. The pass keeps no file content.
	if (licenseOption !== null && licenseOption.id === undefined) {
		/** @type {Map<string, Promise<string>>} */
		const rootByFolder = new Map();
		for (const filePath of files) {
			const skipsHeader =
				getHeaderSkipReason(filePath, {
					enabledDetectors: effectiveOptions.enabledDetectors,
					disabledDetectors: effectiveOptions.disabledDetectors,
					forcedDetectors
				}) !== null;
			if (skipsHeader) {
				continue;
			}
			// Only the root is needed, so this is the root part of resolveProjectMetadata (no git or signing-key lookups),
			// found once per folder and file extension.
			const folder = dirname(filePath);
			const extension = extname(filePath).toLowerCase();
			const cacheKey = `${folder}\0${extension}`;
			if (!rootByFolder.has(cacheKey)) {
				rootByFolder.set(
					cacheKey,
					effectiveOptions.projectRoot
						? Promise.resolve(effectiveOptions.projectRoot)
						: detectProjectFromMarkers(folder, {
								detectors: getEnabledDetectors(effectiveOptions),
								preferredExtension: extension,
								scanRoot
							}).then((detected) => detected.rootDir)
				);
			}
			await licenseFor(await rootByFolder.get(cacheKey));
		}
	}

	const currentYear = new Date().getFullYear();
	/** @type {FixHeadersResult["changes"]} */
	const changes = [];
	/** @type {FixHeadersResult["skipped"]} */
	const skipped = [];
	const detectedProjects = new Set();
	let filesUpdated = 0;
	let filesWithDateDrift = 0;
	let dateAdvisories = 0;
	/** @type {FixHeadersResult["copyrightWarnings"]} */
	const copyrightWarnings = [];

	for (const filePath of files) {
		// A file whose format cannot carry the header comment (strict JSON, Markdown that is not
		// forced, an extension no enabled detector handles) is skipped, never given a JS comment.
		const skipReason = getHeaderSkipReason(filePath, {
			enabledDetectors: effectiveOptions.enabledDetectors,
			disabledDetectors: effectiveOptions.disabledDetectors,
			forcedDetectors
		});
		if (skipReason !== null) {
			skipped.push({ file: relative(scanRoot, filePath), reason: skipReason });
			continue;
		}

		const relativePath = relative(scanRoot, filePath);
		const original = await readFile(filePath, "utf8");
		// A file whose content cannot take a comment at the top (a PHP file that does not open
		// with <?php) is skipped too, read as it is once a header an earlier version wrote above
		// <?php is moved back below it.
		const detectorOptions = {
			enabledDetectors: effectiveOptions.enabledDetectors,
			disabledDetectors: effectiveOptions.disabledDetectors,
			forcedDetectors,
			detectorSyntaxOverrides: effectiveOptions.detectorSyntaxOverrides
		};
		const restoredContent = restoreTopLines(original, filePath, detectorOptions);
		// A declaration carrying tsc's copy of its source's header is restamped for the path it
		// ships at (see declarationCopySkipReason); rewriteDeclarationCopies: false skips it instead.
		const declarationCopy = rewriteDeclarationCopies && declarationCopySkipReason(restoredContent, filePath) !== null;
		const contentSkipReason =
			(declarationCopy ? null : getContentSkipReason(filePath, restoredContent, detectorOptions)) ??
			getUnclosedCommentSkipReason(original, filePath, detectorOptions);
		if (contentSkipReason !== null) {
			skipped.push({ file: relativePath, reason: contentSkipReason });
			continue;
		}

		const fileMetadata = await resolveProjectMetadata({
			...effectiveOptions,
			cache: companyCache,
			cwd: scanRoot,
			targetFilePath: filePath
		});

		detectedProjects.add(`${fileMetadata.language}:${fileMetadata.projectRoot}`);
		const syntaxOptions = {
			language: fileMetadata.language,
			enabledDetectors: effectiveOptions.enabledDetectors,
			disabledDetectors: effectiveOptions.disabledDetectors,
			forcedDetectors,
			detectorSyntaxOverrides: effectiveOptions.detectorSyntaxOverrides,
			spacing: effectiveOptions.spacing,
			margin: effectiveOptions.margin,
			strictHeaderBlock: effectiveOptions.strictHeaderBlock !== false
		};
		const existingHeader = findProjectHeader(original, filePath, syntaxOptions);
		const existingHeaderText = existingHeader ? original.slice(existingHeader.start, existingHeader.end) : "";
		// tsc drops a source's header from the declaration when imports follow it. A declaration
		// with no header then takes the header of the source it was emitted from (found through
		// the tsconfig, see declaration-sources.mjs) for its dates and author, so it is not stamped
		// as new with the build time. @Filename and @Project still name the declaration.
		const sourceHeaderText =
			rewriteDeclarationCopies && existingHeaderText.length === 0 && isDeclarationFile(filePath)
				? await readSourceHeader(await findDeclarationSource(filePath), syntaxOptions)
				: "";
		const basisHeaderText = existingHeaderText || sourceHeaderText;
		const existingIdentity = basisHeaderText.length > 0 ? extractHeaderAuthorIdentity(basisHeaderText) : {};
		const existingLastModifiedIdentity = basisHeaderText.length > 0 ? extractHeaderLastModifiedIdentity(basisHeaderText) : {};
		const existingCreatedAt = basisHeaderText.length > 0 ? extractHeaderCreatedAt(basisHeaderText) : null;
		const existingLastModifiedAt = basisHeaderText.length > 0 ? extractHeaderLastModifiedAt(basisHeaderText) : null;
		const filesystemDates = await readFileDates(filePath);

		const metadataRelativePath = relative(fileMetadata.projectRoot, filePath);
		const gitCreated = await getGitCreationDate(fileMetadata.projectRoot, metadataRelativePath);
		const gitLastUpdated = await getGitLastModifiedDate(fileMetadata.projectRoot, metadataRelativePath);

		// An epoch that disagrees with its own datetime text is recomputed from the text. @Date is
		// "oldest wins": see resolveCreatedDate.
		const filesystemCreatedAt = toDatePayload(filesystemDates.createdAt);
		const resolvedCreatedAt = resolveCreatedDate({
			existing: repairDateEpoch(existingCreatedAt),
			gitCreated,
			filesystemCreated: filesystemCreatedAt,
			fixCreatedDate
		});
		const repairedLastModifiedAt = repairDateEpoch(existingLastModifiedAt);
		const createdAtSource = resolvedCreatedAt.source;
		const comparisonLastModifiedAtSource = repairedLastModifiedAt
			? "existing-header"
			: gitLastUpdated
				? "git-last-modified"
				: "filesystem-updated";
		const createdAt = formatDate(
			createdAtSource === "existing-header" ? toZoneIfSweeping(resolvedCreatedAt.payload) : toZone(resolvedCreatedAt.payload)
		);
		// Without the copyrightStartYear option, the start year is the year of the @Date written,
		// read in the zone it is written in: `timezone` when set, else the date's own offset.
		const copyrightStartYearSource = fileMetadata.copyrightStartYear === null ? "created-date" : "option";
		const copyrightStartYear = fileMetadata.copyrightStartYear ?? dateYear(createdAt, timeZone);
		const comparisonLastModifiedAt = formatDate(
			repairedLastModifiedAt ? toZoneIfSweeping(repairedLastModifiedAt) : toZone(gitLastUpdated || toDatePayload(filesystemDates.updatedAt))
		);
		const shouldForceAuthorUpdate = effectiveOptions.forceAuthorUpdate === true;
		const shouldForceLastModifiedAuthorUpdate = effectiveOptions.forceLastModifiedAuthorUpdate === true;
		// @Last modified by names whoever last edited the file's content. It becomes the run's
		// identity only when the content outside the header was edited (see detectContentEdit);
		// a run that only rewrites header values keeps the recorded editor.
		// A generated declaration keeps the dates and editor its header carries: tsc's copy of the
		// source's header, or the header an earlier run restamped it with. It is built (usually
		// gitignored), so neither git nor the filesystem knows when its content was written, and
		// tsc regenerating it is not an edit. A declaration git does not track that already has a
		// header is taken to be generated.
		const sourceRecovered = sourceHeaderText.length > 0;
		const gitContentEdit = declarationCopy || sourceRecovered ? null : await detectContentEdit(original, filePath, syntaxOptions);
		const generatedDeclaration =
			declarationCopy ||
			sourceRecovered ||
			(rewriteDeclarationCopies && gitContentEdit?.state === "untracked" && existingHeaderText.length > 0 && isDeclarationFile(filePath));
		// gitContentEdit is only null for a generated declaration (a copy or a recovered source header).
		const contentEdit = generatedDeclaration
			? { edited: false, state: "no-git" }
			: /** @type {{edited: boolean, state: string}} */ (gitContentEdit);
		const lastModifiedByRun = shouldForceLastModifiedAuthorUpdate || contentEdit.edited;

		let licenseResolved = null;
		if (licenseOption !== null) {
			licenseResolved = await licenseFor(fileMetadata.projectRoot);
			for (const warning of licenseResolved.warnings) {
				const rootLabel = relative(scanRoot, fileMetadata.projectRoot).replace(/\\/g, "/");
				const text = rootLabel === "" ? warning : warning.replace(/^license: /, `license (${rootLabel}): `);
				if (!licenseWarnings.includes(text)) {
					licenseWarnings.push(text);
				}
			}
		}

		/**
		 * Renders this file's header with the given @Last modified time.
		 * @param {{date: string, timestamp: number}} lastModifiedAt - Last-modified payload.
		 * @returns {string} Header block.
		 */
		const renderHeader = (lastModifiedAt) =>
			buildHeader({
				absoluteFilePath: filePath,
				language: fileMetadata.language,
				syntaxOptions,
				projectRoot: fileMetadata.projectRoot,
				projectName: fileMetadata.projectName,
				createdByName: shouldForceAuthorUpdate ? fileMetadata.authorName : existingIdentity.authorName || fileMetadata.authorName,
				createdByEmail: shouldForceAuthorUpdate ? fileMetadata.authorEmail : existingIdentity.authorEmail || fileMetadata.authorEmail,
				lastModifiedByName: lastModifiedByRun
					? fileMetadata.authorName
					: existingLastModifiedIdentity.authorName || fileMetadata.authorName,
				lastModifiedByEmail: lastModifiedByRun
					? fileMetadata.authorEmail
					: existingLastModifiedIdentity.authorEmail || fileMetadata.authorEmail,
				authorName: fileMetadata.authorName,
				authorEmail: fileMetadata.authorEmail,
				createdAt,
				lastModifiedAt,
				copyrightStartYear,
				companyName: fileMetadata.companyName,
				license: licenseResolved?.value ?? readHeaderLicense(basisHeaderText, filePath, syntaxOptions),
				currentYear
			});

		const comparisonHeader = renderHeader(comparisonLastModifiedAt);
		const comparisonReplacement = replaceOrInsertHeader(original, comparisonHeader, filePath, {
			...syntaxOptions,
			licenseWritten: licenseResolved?.value != null ? licenseResolved.id : undefined
		});
		// A content edit made since the file's last commit, under a stamp older than that commit,
		// has not been stamped yet: restamp it even when the editor is already the one recorded.
		// Once stamped, the stamp is newer than the last commit, so re-running is a no-op.
		const unstampedEdit =
			contentEdit.edited &&
			repairedLastModifiedAt !== null &&
			gitLastUpdated !== null &&
			repairedLastModifiedAt.timestamp < gitLastUpdated.timestamp;
		const needsUpdate = comparisonReplacement.changed || unstampedEdit;
		const keepCopiedLastModified = generatedDeclaration && repairedLastModifiedAt !== null;
		const restamp = needsUpdate && !keepCopiedLastModified;
		const finalLastModifiedAt = restamp ? formatDate(toZone(toDatePayload(new Date()))) : comparisonLastModifiedAt;
		const lastModifiedAtSource = restamp ? "current-time-on-change" : comparisonLastModifiedAtSource;

		const header = restamp ? renderHeader(finalLastModifiedAt) : comparisonHeader;

		const replacement = needsUpdate
			? replaceOrInsertHeader(original, header, filePath, {
					...syntaxOptions,
					licenseWritten: licenseResolved?.value != null ? licenseResolved.id : undefined
				})
			: comparisonReplacement;
		/** @type {FixHeadersResult["changes"][number]} */
		const changeEntry = {
			file: relativePath,
			changed: replacement.changed
		};

		if (check) {
			const dateIssues = checkHeaderDates(
				existingHeaderText,
				{ gitCreated, gitLastModified: gitLastUpdated, filesystemCreated: filesystemCreatedAt },
				{ strictCreatedDate: effectiveOptions.strictCreatedDate === true }
			);
			const advisoryCount = dateIssues.filter((issue) => issue.advisory).length;
			changeEntry.dateIssues = dateIssues;
			dateAdvisories += advisoryCount;
			filesWithDateDrift += dateIssues.length > advisoryCount ? 1 : 0;
		}

		if (effectiveOptions.sampleOutput === true && replacement.changed) {
			const previousValue = existingHeaderText.length > 0 ? existingHeaderText.trimEnd() : null;
			const diffPath = relativePath.replace(/\\/g, "/");
			const writtenHeader = replacement.written;
			const headerLineOffset = replacement.nextContent.slice(0, replacement.nextContent.indexOf(writtenHeader)).split("\n").length - 1;
			changeEntry.sample = {
				previousValue,
				newValue: writtenHeader,
				diff: createUnifiedDiff(previousValue, writtenHeader, {
					fromFile: `a/${diffPath}`,
					toFile: `b/${diffPath}`,
					lineOffset: headerLineOffset
				}),
				issues: compareHeaderFields(previousValue, writtenHeader, filePath, syntaxOptions),
				detectedValues: {
					projectName: fileMetadata.projectName,
					projectNameSource: fileMetadata.projectNameSource,
					language: fileMetadata.language,
					projectRoot: fileMetadata.projectRoot,
					marker: fileMetadata.marker,
					authorName: fileMetadata.authorName,
					authorEmail: fileMetadata.authorEmail,
					companyName: fileMetadata.companyName,
					companyNameSource: fileMetadata.companyNameSource,
					copyrightStartYear,
					copyrightStartYearSource,
					createdAtSource,
					lastModifiedAtSource,
					createdAt,
					lastModifiedAt: finalLastModifiedAt
				}
			};
		}

		if (replacement.extraCopyrights.length > 0) {
			changeEntry.extraCopyrights = replacement.extraCopyrights;
			for (const copyright of replacement.extraCopyrights) {
				copyrightWarnings.push({ file: relativePath, copyright });
			}
		}

		changes.push(changeEntry);

		if (!replacement.changed) {
			continue;
		}

		filesUpdated += 1;
		if (!dryRun) {
			await writeFile(filePath, replacement.nextContent, "utf8");
		}
	}

	return {
		metadata,
		detectedProjects: Array.from(detectedProjects),
		filesScanned: files.length - skipped.length,
		filesUpdated,
		filesSkipped: skipped.length,
		dryRun,
		check,
		...(check ? { filesWithDateDrift, dateAdvisories } : {}),
		copyrightWarnings,
		...(licenseWarnings.length > 0 ? { licenseWarnings } : {}),
		changes,
		skipped
	};
}
