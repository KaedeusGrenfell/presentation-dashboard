/*
 * External-link allow-list. Only these exact https URLs may be handed to
 * shell.openExternal. Anything else (other hosts, http:, file:, javascript:,
 * malformed input, near-miss hosts) is rejected.
 */
'use strict';
const REPO_URL = 'https://github.com/KaedeusGrenfell/presentation-dashboard';
const README_URL = 'https://github.com/KaedeusGrenfell/presentation-dashboard#readme';
const ISSUES_URL = 'https://github.com/KaedeusGrenfell/presentation-dashboard/issues';
const ALLOWED_EXTERNAL_URLS = Object.freeze([REPO_URL, README_URL, ISSUES_URL]);
function isAllowedExternalUrl(url) {
  return typeof url === 'string' && ALLOWED_EXTERNAL_URLS.includes(url);
}
// Opens an allow-listed URL via the supplied shell. Returns true if opened.
function openAllowedExternal(shell, url) {
  if (!isAllowedExternalUrl(url)) return false;
  Promise.resolve(shell.openExternal(url)).catch(() => {});
  return true;
}
module.exports = { REPO_URL, README_URL, ISSUES_URL, ALLOWED_EXTERNAL_URLS, isAllowedExternalUrl, openAllowedExternal };
