'use strict';

const crypto = require('crypto');

/**
 * Escapes special XML characters for safe text and attribute values.
 */
function escapeXml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Wraps Lua source code or binary-safe text in CDATA while safely splitting
 * any literal "]]>" sequence so the XML document stays strictly valid.
 */
function wrapCData(text) {
  const safe = String(text === null || text === undefined ? '' : text).replace(
    /]]>/g,
    ']]]]><![CDATA[>'
  );
  return `<![CDATA[${safe}]]>`;
}

/**
 * Generates a deterministic or random Roblox referent ID (e.g. RBX1A2B3C...).
 */
function generateReferent(seed) {
  if (seed) {
    const hash = crypto
      .createHash('sha1')
      .update(String(seed))
      .digest('hex')
      .slice(0, 32)
      .toUpperCase();
    return `RBX${hash}`;
  }
  return `RBX${crypto.randomBytes(16).toString('hex').toUpperCase()}`;
}

/**
 * Generates a UUID-style UniqueId string formatted for Roblox XML.
 */
function generateUniqueId(seed) {
  const hex = seed
    ? crypto.createHash('sha256').update(String(seed)).digest('hex').slice(0, 32)
    : crypto.randomBytes(16).toString('hex');
  return hex.toLowerCase();
}

function indent(depth) {
  return '\t'.repeat(Math.max(0, depth));
}

/**
 * Strip control characters illegal in XML 1.0 (preserving tab, LF, CR).
 */
function sanitizeXmlText(text) {
  if (text === null || text === undefined) return '';
  // eslint-disable-next-line no-control-regex
  return String(text).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

module.exports = {
  escapeXml,
  wrapCData,
  generateReferent,
  generateUniqueId,
  indent,
  sanitizeXmlText,
};
