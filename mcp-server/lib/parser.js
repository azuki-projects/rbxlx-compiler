'use strict';

const path = require('path');
const crypto = require('crypto');
const { resolveClassFromExtension, SCRIPT_CLASSES } = require('./constants');

/**
 * Parses an object filename like "Baseplate.part" or "UI/Hud.screengui"
 * into base name, extension, and dynamically inferred Roblox ClassName.
 */
function parseFilename(filename) {
  if (!filename || typeof filename !== 'string') {
    return { cleanFilename: null, baseName: null, ext: null, inferredClass: null, folderHint: null };
  }
  const normalized = filename.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  const base = path.posix.basename(normalized);
  const dir = path.posix.dirname(normalized);
  const folderHint = dir && dir !== '.' ? dir : null;

  const lastDot = base.lastIndexOf('.');
  if (lastDot <= 0) {
    return {
      cleanFilename: normalized,
      baseName: base,
      ext: null,
      inferredClass: null,
      folderHint,
    };
  }

  const baseName = base.slice(0, lastDot);
  const ext = base.slice(lastDot + 1);
  const inferredClass = resolveClassFromExtension(ext);

  return {
    cleanFilename: normalized,
    baseName,
    ext: ext.toLowerCase(),
    inferredClass,
    folderHint,
  };
}

/**
 * Builds a filesystem-safe unique storage key for an object ID.
 */
function makeStorageKey(id) {
  const safe = String(id || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  const hash = crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 10);
  return `${safe || 'obj'}_${hash}`;
}

/**
 * Normalizes raw object_data (and optional filename) into a canonical object record.
 * Never mutates the caller's input.
 */
function normalizeObject(filename, objectData, existingRecord = null) {
  const parsed = parseFilename(filename || (existingRecord && existingRecord.filename) || '');
  const data = objectData && typeof objectData === 'object' ? objectData : {};

  const className = String(
    data.ClassName ||
      data.className ||
      (existingRecord && existingRecord.ClassName) ||
      parsed.inferredClass ||
      'Folder'
  ).trim();

  const name = String(
    data.Name ||
      data.name ||
      (existingRecord && existingRecord.Name) ||
      parsed.baseName ||
      className
  ).trim();

  const rawId =
    data.Id ||
    data.id ||
    data.ObjectId ||
    (existingRecord && existingRecord.id) ||
    (parsed.cleanFilename
      ? `obj_${parsed.cleanFilename.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
      : `obj_${crypto.randomBytes(6).toString('hex')}`);

  const properties = {};
  const sourceProps = data.Properties || data.properties || {};
  if (sourceProps && typeof sourceProps === 'object') {
    for (const [k, v] of Object.entries(sourceProps)) {
      if (v !== undefined) properties[k] = v;
    }
  }

  // Handle top-level Source shorthand for Script / LocalScript / ModuleScript
  let source = data.Source ?? data.source ?? properties.Source ?? (existingRecord ? existingRecord.Source : undefined);
  if (SCRIPT_CLASSES.has(className)) {
    if (source === undefined || source === null) {
      source = '';
    }
    delete properties.Source;
  }

  // Support explicit parent or folder hint
  let parent = data.Parent !== undefined ? data.Parent : data.parent;
  if (parent === undefined && existingRecord) {
    parent = existingRecord.Parent;
  }
  if (parent === undefined && parsed.folderHint) {
    parent = parsed.folderHint.split('/').pop();
  }
  if (parent === undefined) {
    parent = 'Workspace';
  }

  const attributes = data.Attributes ?? data.attributes ?? (existingRecord ? existingRecord.Attributes : {});
  const tags = Array.isArray(data.Tags ?? data.tags)
    ? (data.Tags ?? data.tags).map((t) => String(t).trim()).filter(Boolean)
    : existingRecord
      ? existingRecord.Tags || []
      : [];

  const objectRefs =
    data.ObjectReferences ?? data.objectReferences ?? data.References ?? (existingRecord ? existingRecord.ObjectReferences : {});

  const now = new Date().toISOString();

  const normalized = {
    id: String(rawId).trim(),
    filename: parsed.cleanFilename || `${name}.${className.toLowerCase()}`,
    extension: parsed.ext || className.toLowerCase(),
    Name: name,
    ClassName: className,
    Parent: parent === null ? null : String(parent).trim(),
    Properties: properties,
    Attributes: attributes && typeof attributes === 'object' && !Array.isArray(attributes) ? attributes : {},
    Tags: Array.from(new Set(tags)),
    ObjectReferences: objectRefs && typeof objectRefs === 'object' && !Array.isArray(objectRefs) ? objectRefs : {},
    createdAt: (existingRecord && existingRecord.createdAt) || now,
    updatedAt: now,
  };

  if (source !== undefined) {
    normalized.Source = String(source);
  }

  // Extract inline nested Children separately so callers can flatten them into standalone object files
  const inlineChildren = Array.isArray(data.Children ?? data.children) ? (data.Children ?? data.children) : [];

  return { record: normalized, inlineChildren, parsedFilename: parsed };
}

/**
 * Recursively flattens an object definition that contains inline Children into
 * an array of independent normalized records linked by Parent IDs.
 */
function flattenObjectWithChildren(filename, objectData) {
  const results = [];

  function walk(fname, data, forcedParent) {
    const payload = forcedParent !== undefined ? { ...data, Parent: forcedParent } : data;
    const { record, inlineChildren } = normalizeObject(fname, payload);
    results.push(record);

    for (let i = 0; i < inlineChildren.length; i++) {
      const child = inlineChildren[i];
      if (!child || typeof child !== 'object') continue;
      const childClass = child.ClassName || child.className || 'Folder';
      const childName = child.Name || child.name || `${childClass}_${i + 1}`;
      const childFile =
        child.filename ||
        `${record.Name}_${childName}.${String(childClass).toLowerCase()}`;
      walk(childFile, child, record.id);
    }
  }

  walk(filename, objectData, undefined);
  return results;
}

module.exports = {
  parseFilename,
  makeStorageKey,
  normalizeObject,
  flattenObjectWithChildren,
};
