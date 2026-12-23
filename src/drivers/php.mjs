/**
 *
 *	@Project: @cldmv/fix-headers
 *	@Filename: src/drivers/php.mjs
 *	@Date: 2026-09-28T19:20:00-07:00 (1790648400)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-22T06:26:54-08:00 (1797949614)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { cleanName, detectManifests, parseJsonManifest } from "./shared.mjs";

/**
 * @fileoverview PHP manifest driver: `composer.json`. The name is `name`; the copyright holder
 * is `authors[0].name`.
 * @module fix-headers/drivers/php
 */

const manifests = ["composer.json"];

/** @type {import("./index.mjs").ManifestDriver} */
export const driver = {
	id: "php",
	languages: ["php"],
	manifests,
	detect(dirPath) {
		return detectManifests(dirPath, manifests);
	},
	read(detection) {
		const manifest = parseJsonManifest(detection.files[0].content);
		const authors = manifest?.authors;
		return { name: cleanName(manifest?.name), company: Array.isArray(authors) ? cleanName(authors[0]?.name) : undefined };
	}
};
