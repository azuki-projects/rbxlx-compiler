'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { makeStorageKey } = require('./parser');
const mongoSync = require('./mongoSync');

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data', 'projects');

function getBaseDir() {
  const dir = process.env.RBXLX_DATA_DIR
    ? path.resolve(process.env.RBXLX_DATA_DIR)
    : DEFAULT_DATA_DIR;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/**
 * Validates and sanitizes identifiers to prevent path traversal attacks.
 */
function sanitizeProjectId(rawId) {
  const cleaned = String(rawId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleaned) {
    throw new Error('Invalid project_id: must contain alphanumeric characters.');
  }
  return cleaned;
}

function sanitizeFilename(rawName, requiredExt) {
  const base = path.basename(String(rawName || '').trim());
  let safe = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  if (!safe || safe === '.' || safe === '..') {
    safe = `place_${Date.now()}`;
  }
  if (requiredExt && !safe.toLowerCase().endsWith(requiredExt.toLowerCase())) {
    safe += requiredExt;
  }
  return safe;
}

/**
 * Confines any derived filesystem path strictly inside baseDir.
 */
function resolveSafePath(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('Access denied: resolved path escapes isolated storage directory.');
  }
  return resolved;
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function getProjectDir(projectId) {
  const safeId = sanitizeProjectId(projectId);
  const base = getBaseDir();
  return { safeId, dir: resolveSafePath(base, safeId) };
}

function ensureProjectStructure(projectId) {
  const { safeId, dir } = getProjectDir(projectId);
  const metaPath = resolveSafePath(dir, 'project.json');
  if (!fs.existsSync(metaPath)) {
    const err = new Error(`Project "${safeId}" not found.`);
    err.statusCode = 404;
    throw err;
  }
  const objectsDir = resolveSafePath(dir, 'objects');
  const buildsDir = resolveSafePath(dir, 'builds');
  const assetsPath = resolveSafePath(dir, 'assets.json');
  if (!fs.existsSync(objectsDir)) fs.mkdirSync(objectsDir, { recursive: true });
  if (!fs.existsSync(buildsDir)) fs.mkdirSync(buildsDir, { recursive: true });
  if (!fs.existsSync(assetsPath)) atomicWriteJson(assetsPath, []);
  return { safeId, dir, metaPath, objectsDir, buildsDir, assetsPath };
}

function createProject(projectName, optionalId, description) {
  const name = String(projectName || '').trim();
  if (!name) {
    throw new Error('project_name is required.');
  }
  const idSource = optionalId || `${name}-${crypto.randomBytes(3).toString('hex')}`;
  const safeId = sanitizeProjectId(idSource);
  const base = getBaseDir();
  const dir = resolveSafePath(base, safeId);
  const metaPath = resolveSafePath(dir, 'project.json');

  if (fs.existsSync(metaPath)) {
    const err = new Error(`Project with id "${safeId}" already exists.`);
    err.statusCode = 409;
    throw err;
  }

  fs.mkdirSync(resolveSafePath(dir, 'objects'), { recursive: true });
  fs.mkdirSync(resolveSafePath(dir, 'builds'), { recursive: true });
  atomicWriteJson(resolveSafePath(dir, 'assets.json'), []);

  const now = new Date().toISOString();
  const metadata = {
    id: safeId,
    name,
    description: String(description || '').trim(),
    createdAt: now,
    updatedAt: now,
    lastCompiledAt: null,
    lastCompileStatus: 'not_compiled',
    latestBuild: null,
    builds: [],
    lastValidation: null,
  };
  atomicWriteJson(metaPath, metadata);
  void mongoSync.saveProjectMeta(metadata);
  return metadata;
}

function getRawProjectMeta(projectId) {
  const { metaPath } = ensureProjectStructure(projectId);
  return readJsonSafe(metaPath);
}

function getProject(projectId) {
  const { metaPath } = ensureProjectStructure(projectId);
  const meta = readJsonSafe(metaPath);
  const objects = listObjects(projectId);
  const assets = listAssets(projectId);
  return {
    ...meta,
    objectCount: objects.length,
    scriptCount: objects.filter((o) =>
      ['Script', 'LocalScript', 'ModuleScript'].includes(o.ClassName)
    ).length,
    assetCount: assets.length,
  };
}

function updateProjectMetadata(projectId, patch) {
  const { metaPath } = ensureProjectStructure(projectId);
  const meta = readJsonSafe(metaPath);
  const updated = {
    ...meta,
    ...patch,
    id: meta.id, // never allow changing ID
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(metaPath, updated);
  void mongoSync.saveProjectMeta(updated);
  return updated;
}

function listProjects() {
  const base = getBaseDir();
  const entries = fs.readdirSync(base, { withFileTypes: true });
  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const metaPath = path.join(base, entry.name, 'project.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      projects.push(getProject(entry.name));
    } catch {
      // Skip malformed project directories cleanly
    }
  }
  return projects.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function deleteProject(projectId) {
  const { safeId, dir } = getProjectDir(projectId);
  if (!fs.existsSync(dir)) {
    const err = new Error(`Project "${safeId}" not found.`);
    err.statusCode = 404;
    throw err;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  void mongoSync.deleteProjectAll(safeId);
  return { deleted: true, project_id: safeId };
}

function deleteAllProjects() {
  const projects = listProjects();
  const ids = [];
  for (const p of projects) {
    const { dir } = getProjectDir(p.id);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      ids.push(p.id);
    }
  }
  void mongoSync.deleteAllProjects();
  return { deleted: true, deletedCount: ids.length, deletedIds: ids };
}

function duplicateProject(sourceId, newName, optionalNewId) {
  const sourceMeta = getRawProjectMeta(sourceId);
  const name = String(newName || `${sourceMeta.name} Copy`).trim();
  const created = createProject(name, optionalNewId, sourceMeta.description);

  const objects = listObjects(sourceId);
  for (const obj of objects) {
    saveObject(created.id, { ...obj, updatedAt: new Date().toISOString() });
  }
  const assets = listAssets(sourceId);
  for (const a of assets) {
    addAsset(created.id, a);
  }
  return getProject(created.id);
}

function listObjects(projectId) {
  const { objectsDir } = ensureProjectStructure(projectId);
  const files = fs.readdirSync(objectsDir).filter((f) => f.endsWith('.json'));
  const objects = [];
  for (const file of files) {
    try {
      const obj = readJsonSafe(resolveSafePath(objectsDir, file));
      if (obj) objects.push(obj);
    } catch {
      // Ignore unreadable record
    }
  }
  return objects.sort((a, b) => String(a.Name).localeCompare(String(b.Name)));
}

function findObjectFile(projectId, identifier) {
  const { objectsDir } = ensureProjectStructure(projectId);
  const target = String(identifier || '').trim();
  if (!target) return null;

  const directKeyPath = resolveSafePath(objectsDir, `${makeStorageKey(target)}.json`);
  if (fs.existsSync(directKeyPath)) {
    return { filePath: directKeyPath, record: readJsonSafe(directKeyPath) };
  }

  const files = fs.readdirSync(objectsDir).filter((f) => f.endsWith('.json'));
  const lower = target.toLowerCase();

  let filenameMatch = null;
  let nameMatch = null;

  for (const file of files) {
    const fp = resolveSafePath(objectsDir, file);
    const rec = readJsonSafe(fp);
    if (!rec) continue;
    if (rec.id === target) {
      return { filePath: fp, record: rec };
    }
    if (!filenameMatch && rec.filename && rec.filename.toLowerCase() === lower) {
      filenameMatch = { filePath: fp, record: rec };
    }
    if (!nameMatch && rec.Name && rec.Name.toLowerCase() === lower) {
      nameMatch = { filePath: fp, record: rec };
    }
  }

  return filenameMatch || nameMatch || null;
}

function getObject(projectId, identifier) {
  const found = findObjectFile(projectId, identifier);
  return found ? found.record : null;
}

function saveObject(projectId, record) {
  const { objectsDir, safeId } = ensureProjectStructure(projectId);
  const key = makeStorageKey(record.id);
  const filePath = resolveSafePath(objectsDir, `${key}.json`);
  const stored = { ...record, storageKey: key };
  atomicWriteJson(filePath, stored);
  void mongoSync.saveObject(safeId, stored);
  updateProjectMetadata(safeId, {});
  return stored;
}

async function saveObjectsBulk(projectId, records, onProgress) {
  const { objectsDir, safeId } = ensureProjectStructure(projectId);
  if (!Array.isArray(records) || records.length === 0) return [];
  const storedList = new Array(records.length);
  const batchSize = 64;

  for (let i = 0; i < records.length; i += batchSize) {
    const end = Math.min(i + batchSize, records.length);
    const writes = [];
    for (let j = i; j < end; j++) {
      const rec = records[j];
      const key = makeStorageKey(rec.id);
      const filePath = resolveSafePath(objectsDir, `${key}.json`);
      const stored = { ...rec, storageKey: key };
      storedList[j] = stored;
      writes.push(fs.promises.writeFile(filePath, JSON.stringify(stored), 'utf8'));
    }
    await Promise.all(writes);
    if (onProgress) onProgress({ saved: end, total: records.length });
    await new Promise((resolve) => setImmediate(resolve));
  }

  // Single batched MongoDB sync + single metadata update
  void mongoSync.saveObjectsBulk(safeId, storedList);
  updateProjectMetadata(safeId, {});
  return storedList;
}

function deleteObject(projectId, identifier, cascade = false) {
  const { objectsDir, safeId } = ensureProjectStructure(projectId);
  const found = findObjectFile(safeId, identifier);
  if (!found) {
    return { deleted: false, reason: 'Object not found' };
  }

  const deletedIds = [found.record.id];
  fs.unlinkSync(found.filePath);
  void mongoSync.deleteObject(safeId, found.record.id);

  if (cascade) {
    const all = listObjects(safeId);
    const queue = [found.record.id];
    const removedSet = new Set(queue);
    while (queue.length > 0) {
      const parentId = queue.shift();
      const children = all.filter((o) => {
        if (removedSet.has(o.id)) return false;
        return o.Parent === parentId;
      });
      for (const child of children) {
        const cf = resolveSafePath(objectsDir, `${makeStorageKey(child.id)}.json`);
        if (fs.existsSync(cf)) fs.unlinkSync(cf);
        void mongoSync.deleteObject(safeId, child.id);
        removedSet.add(child.id);
        deletedIds.push(child.id);
        queue.push(child.id);
      }
    }
  }

  updateProjectMetadata(safeId, {});
  return { deleted: true, deletedIds, deletedCount: deletedIds.length };
}

function clearProjectObjects(projectId) {
  const { objectsDir, safeId } = ensureProjectStructure(projectId);
  const files = fs.readdirSync(objectsDir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    fs.unlinkSync(resolveSafePath(objectsDir, f));
  }
  void mongoSync.clearProjectObjects(safeId);
  updateProjectMetadata(safeId, { lastValidation: null });
  return { cleared: true, deletedCount: files.length };
}

function listAssets(projectId) {
  const { assetsPath } = ensureProjectStructure(projectId);
  return readJsonSafe(assetsPath, []);
}

function addAsset(projectId, asset) {
  const { assetsPath, safeId } = ensureProjectStructure(projectId);
  const assets = readJsonSafe(assetsPath, []);
  const id = asset.id || `asset_${crypto.randomBytes(4).toString('hex')}`;
  const entry = {
    id,
    name: String(asset.name || id).trim(),
    asset_type: String(asset.asset_type || 'other').toLowerCase(),
    asset_id: String(asset.asset_id || '').trim(),
    url: String(asset.url || '').trim(),
    description: String(asset.description || '').trim(),
    metadata: asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {},
    createdAt: new Date().toISOString(),
  };

  if (entry.asset_id && /^\d+$/.test(entry.asset_id) && !entry.url) {
    entry.url = `rbxassetid://${entry.asset_id}`;
  } else if (!entry.url && entry.asset_id) {
    entry.url = entry.asset_id;
  }

  const idx = assets.findIndex((a) => a.id === entry.id);
  if (idx >= 0) {
    assets[idx] = entry;
  } else {
    assets.push(entry);
  }
  atomicWriteJson(assetsPath, assets);
  void mongoSync.saveAssets(safeId, assets);
  updateProjectMetadata(safeId, {});
  return entry;
}

function addAssetsBulk(projectId, incomingAssets) {
  if (!Array.isArray(incomingAssets) || incomingAssets.length === 0) return [];
  const { assetsPath, safeId } = ensureProjectStructure(projectId);
  const assets = readJsonSafe(assetsPath, []);
  const byId = new Map(assets.map((a, idx) => [a.id, idx]));
  const added = [];
  const now = new Date().toISOString();

  for (const asset of incomingAssets) {
    const id = asset.id || `asset_${crypto.randomBytes(4).toString('hex')}`;
    const entry = {
      id,
      name: String(asset.name || id).trim(),
      asset_type: String(asset.asset_type || 'other').toLowerCase(),
      asset_id: String(asset.asset_id || '').trim(),
      url: String(asset.url || '').trim(),
      description: String(asset.description || '').trim(),
      metadata: asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {},
      createdAt: now,
    };
    if (entry.asset_id && /^\d+$/.test(entry.asset_id) && !entry.url) {
      entry.url = `rbxassetid://${entry.asset_id}`;
    } else if (!entry.url && entry.asset_id) {
      entry.url = entry.asset_id;
    }
    if (byId.has(entry.id)) {
      assets[byId.get(entry.id)] = entry;
    } else {
      byId.set(entry.id, assets.length);
      assets.push(entry);
    }
    added.push(entry);
  }

  atomicWriteJson(assetsPath, assets);
  void mongoSync.saveAssets(safeId, assets);
  updateProjectMetadata(safeId, {});
  return added;
}

function deleteAsset(projectId, assetId) {
  const { assetsPath, safeId } = ensureProjectStructure(projectId);
  const assets = readJsonSafe(assetsPath, []);
  const next = assets.filter((a) => a.id !== assetId);
  if (next.length === assets.length) {
    return { deleted: false };
  }
  atomicWriteJson(assetsPath, next);
  void mongoSync.saveAssets(safeId, next);
  updateProjectMetadata(safeId, {});
  return { deleted: true, id: assetId };
}

function saveBuildFile(projectId, outputFilename, xmlContent) {
  const { buildsDir, safeId } = ensureProjectStructure(projectId);
  const safeName = sanitizeFilename(outputFilename || `${safeId}.rbxlx`, '.rbxlx');
  const filePath = resolveSafePath(buildsDir, safeName);
  fs.writeFileSync(filePath, xmlContent, 'utf8');
  const buffer = Buffer.from(xmlContent, 'utf8');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const meta = {
    filename: safeName,
    filePath,
    sizeBytes: buffer.length,
    sha256,
    createdAt: new Date().toISOString(),
  };
  void mongoSync.saveBuildFile(safeId, safeName, xmlContent, {
    sizeBytes: meta.sizeBytes,
    sha256: meta.sha256,
    createdAt: meta.createdAt,
  });
  return meta;
}

function prepareBuildFileTarget(projectId, outputFilename) {
  const { buildsDir, safeId } = ensureProjectStructure(projectId);
  const safeName = sanitizeFilename(outputFilename || `${safeId}.rbxlx`, '.rbxlx');
  const filePath = resolveSafePath(buildsDir, safeName);
  return { projectId: safeId, filename: safeName, filePath };
}

function registerBuildFileFromPath(projectId, filename, filePath, sizeBytes, sha256) {
  const meta = {
    filename,
    filePath,
    sizeBytes,
    sha256,
    createdAt: new Date().toISOString(),
  };
  void mongoSync.saveBuildFileFromPath(projectId, filename, filePath, {
    sizeBytes: meta.sizeBytes,
    sha256: meta.sha256,
    createdAt: meta.createdAt,
  });
  return meta;
}

function getBuildFilePath(projectId, filename) {
  const { buildsDir, safeId } = ensureProjectStructure(projectId);
  const baseName = path.basename(String(filename || ''));
  if (!baseName || baseName !== filename || !baseName.toLowerCase().endsWith('.rbxlx')) {
    const err = new Error('Invalid build filename.');
    err.statusCode = 400;
    throw err;
  }
  const filePath = resolveSafePath(buildsDir, baseName);
  if (!fs.existsSync(filePath)) {
    const err = new Error(`Build file "${baseName}" not found in project "${safeId}".`);
    err.statusCode = 404;
    throw err;
  }
  return { filePath, filename: baseName, projectId: safeId };
}

function deleteBuildFile(projectId, filename) {
  const verified = getBuildFilePath(projectId, filename);
  fs.unlinkSync(verified.filePath);
  void mongoSync.deleteBuildFile(verified.projectId, verified.filename);

  const meta = getRawProjectMeta(verified.projectId);
  const nextBuilds = (meta.builds || []).filter((b) => b.filename !== verified.filename);
  const nextLatest = nextBuilds[0] || null;
  updateProjectMetadata(verified.projectId, {
    builds: nextBuilds,
    latestBuild: nextLatest,
    lastCompileStatus: nextLatest ? meta.lastCompileStatus : 'not_compiled',
  });
  return { deleted: true, project_id: verified.projectId, filename: verified.filename };
}

module.exports = {
  getBaseDir,
  sanitizeProjectId,
  sanitizeFilename,
  resolveSafePath,
  createProject,
  getRawProjectMeta,
  getProject,
  updateProjectMetadata,
  listProjects,
  deleteProject,
  deleteAllProjects,
  duplicateProject,
  listObjects,
  getObject,
  saveObject,
  saveObjectsBulk,
  deleteObject,
  clearProjectObjects,
  listAssets,
  addAsset,
  addAssetsBulk,
  deleteAsset,
  saveBuildFile,
  prepareBuildFileTarget,
  registerBuildFileFromPath,
  getBuildFilePath,
  deleteBuildFile,
  mongoSync,
};
