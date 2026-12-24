'use strict';

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

let MongoClient = null;
let GridFSBucket = null;
try {
  const mongodb = require('mongodb');
  MongoClient = mongodb.MongoClient;
  GridFSBucket = mongodb.GridFSBucket;
} catch {
  // mongodb package optional fallback
}

const state = {
  configured: false,
  connected: false,
  client: null,
  db: null,
  bucket: null,
  dbName: null,
  maskedHost: null,
  lastError: null,
};

function getMongoUri() {
  const raw = process.env.DB;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('mongodb://username:password@host')) return null;
  if (!trimmed.startsWith('mongodb://') && !trimmed.startsWith('mongodb+srv://')) return null;
  return trimmed;
}

function maskMongoUri(uri) {
  try {
    const parsed = new URL(uri);
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? ':' + parsed.port : ''}${parsed.pathname || ''}`;
  } catch {
    return 'configured-mongodb-cluster';
  }
}

function inferDbName(uri) {
  try {
    const parsed = new URL(uri);
    const pathname = (parsed.pathname || '').replace(/^\/+/, '').trim();
    if (pathname) return pathname;
  } catch {
    // ignore parse failure
  }
  return process.env.DB_NAME || 'rbxlx_maker';
}

function isEnabled() {
  return Boolean(getMongoUri());
}

function getStatus() {
  const uri = getMongoUri();
  return {
    backend: uri && state.connected ? 'mongodb' : 'filesystem',
    configured: Boolean(uri),
    connected: state.connected,
    dbName: state.connected ? state.dbName : null,
    host: uri ? maskMongoUri(uri) : null,
    lastError: state.lastError,
  };
}

async function connect() {
  const uri = getMongoUri();
  if (!uri) {
    state.configured = false;
    state.connected = false;
    return null;
  }
  state.configured = true;
  state.maskedHost = maskMongoUri(uri);

  if (state.connected && state.db) {
    return state.db;
  }

  if (!MongoClient) {
    state.lastError = 'mongodb driver package is not installed.';
    return null;
  }

  try {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 6000,
    });
    await client.connect();
    const dbName = inferDbName(uri);
    const db = client.db(dbName);
    const bucket = new GridFSBucket(db, { bucketName: 'rbxlx_builds' });

    // Create indexes for fast isolated per-project queries
    await Promise.all([
      db.collection('objects').createIndex({ projectId: 1 }),
      db.collection('assets').createIndex({ projectId: 1 }),
      db.collection('builds_meta').createIndex({ projectId: 1 }),
    ]);

    state.client = client;
    state.db = db;
    state.bucket = bucket;
    state.dbName = dbName;
    state.connected = true;
    state.lastError = null;
    console.log(`MongoDB connected (${state.maskedHost}, db=${dbName})`);
    return db;
  } catch (err) {
    state.connected = false;
    state.lastError = err && err.message ? err.message : 'MongoDB connection failed.';
    console.warn(`MongoDB unavailable, continuing with local filesystem storage: ${state.lastError}`);
    return null;
  }
}

async function withDb(fn) {
  if (!isEnabled()) return null;
  const db = await connect();
  if (!db) return null;
  try {
    return await fn(db, state.bucket);
  } catch (err) {
    state.lastError = err && err.message ? err.message : String(err);
    console.warn(`MongoDB sync warning: ${state.lastError}`);
    return null;
  }
}

// --- Safe string-coerced CRUD helpers ---

async function saveProjectMeta(meta) {
  const pid = String(meta.id);
  return withDb((db) =>
    db.collection('projects').replaceOne(
      { _id: pid },
      { ...meta, _id: pid },
      { upsert: true }
    )
  );
}

async function deleteProjectAll(projectId) {
  const pid = String(projectId);
  return withDb(async (db, bucket) => {
    await db.collection('projects').deleteOne({ _id: pid });
    await db.collection('objects').deleteMany({ projectId: pid });
    await db.collection('assets').deleteMany({ projectId: pid });
    const buildFiles = await bucket.find({ 'metadata.projectId': pid }).toArray();
    for (const file of buildFiles) {
      await bucket.delete(file._id);
    }
    await db.collection('builds_meta').deleteMany({ projectId: pid });
  });
}

async function deleteAllProjects() {
  return withDb(async (db, bucket) => {
    await db.collection('projects').deleteMany({});
    await db.collection('objects').deleteMany({});
    await db.collection('assets').deleteMany({});
    await db.collection('builds_meta').deleteMany({});
    const files = await bucket.find({}).toArray();
    for (const file of files) {
      await bucket.delete(file._id);
    }
  });
}

async function saveObject(projectId, record) {
  const pid = String(projectId);
  const oid = String(record.id);
  return withDb((db) =>
    db.collection('objects').replaceOne(
      { _id: `${pid}::${oid}` },
      { _id: `${pid}::${oid}`, projectId: pid, data: record },
      { upsert: true }
    )
  );
}

async function saveObjectsBulk(projectId, records, batchSize = 500) {
  if (!Array.isArray(records) || records.length === 0) return null;
  const pid = String(projectId);
  return withDb(async (db) => {
    const col = db.collection('objects');
    for (let i = 0; i < records.length; i += batchSize) {
      const slice = records.slice(i, i + batchSize);
      const ops = slice.map((rec) => {
        const oid = String(rec.id);
        return {
          replaceOne: {
            filter: { _id: `${pid}::${oid}` },
            replacement: { _id: `${pid}::${oid}`, projectId: pid, data: rec },
            upsert: true,
          },
        };
      });
      await col.bulkWrite(ops, { ordered: false });
    }
  });
}

async function deleteObject(projectId, objectId) {
  const pid = String(projectId);
  const oid = String(objectId);
  return withDb((db) =>
    db.collection('objects').deleteOne({ _id: `${pid}::${oid}` })
  );
}

async function clearProjectObjects(projectId) {
  const pid = String(projectId);
  return withDb((db) => db.collection('objects').deleteMany({ projectId: pid }));
}

async function saveAssets(projectId, assets) {
  const pid = String(projectId);
  return withDb(async (db) => {
    await db.collection('assets').deleteMany({ projectId: pid });
    if (Array.isArray(assets) && assets.length > 0) {
      const docs = assets.map((a) => ({
        _id: `${pid}::${String(a.id)}`,
        projectId: pid,
        data: a,
      }));
      await db.collection('assets').insertMany(docs);
    }
  });
}

async function saveBuildFile(projectId, filename, xmlContent, meta) {
  const pid = String(projectId);
  const fname = String(filename);
  return withDb(async (db, bucket) => {
    // Delete previous version if overwriting same build filename
    const existing = await bucket
      .find({ 'metadata.projectId': pid, filename: fname })
      .toArray();
    for (const f of existing) {
      await bucket.delete(f._id);
    }

    await new Promise((resolve, reject) => {
      const upload = bucket.openUploadStream(fname, {
        contentType: 'application/xml',
        metadata: { projectId: pid, filename: fname, ...(meta || {}) },
      });
      Readable.from([Buffer.from(xmlContent, 'utf8')])
        .pipe(upload)
        .on('finish', resolve)
        .on('error', reject);
    });

    await db.collection('builds_meta').replaceOne(
      { _id: `${pid}::${fname}` },
      { _id: `${pid}::${fname}`, projectId: pid, filename: fname, ...(meta || {}) },
      { upsert: true }
    );
  });
}

async function saveBuildFileFromPath(projectId, filename, filePath, meta) {
  const pid = String(projectId);
  const fname = String(filename);
  return withDb(async (db, bucket) => {
    const existing = await bucket
      .find({ 'metadata.projectId': pid, filename: fname })
      .toArray();
    for (const f of existing) {
      await bucket.delete(f._id);
    }

    await new Promise((resolve, reject) => {
      const upload = bucket.openUploadStream(fname, {
        contentType: 'application/xml',
        metadata: { projectId: pid, filename: fname, ...(meta || {}) },
      });
      fs.createReadStream(filePath)
        .on('error', reject)
        .pipe(upload)
        .on('finish', resolve)
        .on('error', reject);
    });

    await db.collection('builds_meta').replaceOne(
      { _id: `${pid}::${fname}` },
      { _id: `${pid}::${fname}`, projectId: pid, filename: fname, ...(meta || {}) },
      { upsert: true }
    );
  });
}

async function deleteBuildFile(projectId, filename) {
  const pid = String(projectId);
  const fname = String(filename);
  return withDb(async (db, bucket) => {
    const existing = await bucket
      .find({ 'metadata.projectId': pid, filename: fname })
      .toArray();
    for (const f of existing) {
      await bucket.delete(f._id);
    }
    await db.collection('builds_meta').deleteOne({ _id: `${pid}::${fname}` });
  });
}

/**
 * Hydrates local isolated filesystem storage from MongoDB on startup so all
 * projects, objects, assets, and compiled .rbxlx downloads persist across restarts.
 */
async function hydrateFromMongo(storageModule) {
  if (!isEnabled()) return { hydrated: false, projectCount: 0 };
  const db = await connect();
  if (!db) return { hydrated: false, projectCount: 0 };

  const baseDir = storageModule.getBaseDir();
  const projects = await db.collection('projects').find({}).toArray();

  let projectCount = 0;
  for (const doc of projects) {
    const meta = { ...doc };
    delete meta._id;
    const safeId = storageModule.sanitizeProjectId(meta.id);
    const projDir = storageModule.resolveSafePath(baseDir, safeId);
    const objDir = storageModule.resolveSafePath(projDir, 'objects');
    const buildDir = storageModule.resolveSafePath(projDir, 'builds');

    fs.mkdirSync(objDir, { recursive: true });
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(
      storageModule.resolveSafePath(projDir, 'project.json'),
      JSON.stringify(meta, null, 2),
      'utf8'
    );

    const objDocs = await db.collection('objects').find({ projectId: safeId }).toArray();
    for (const oDoc of objDocs) {
      const rec = oDoc.data;
      if (!rec || !rec.id) continue;
      const key = rec.storageKey || require('./parser').makeStorageKey(rec.id);
      fs.writeFileSync(
        storageModule.resolveSafePath(objDir, `${key}.json`),
        JSON.stringify({ ...rec, storageKey: key }, null, 2),
        'utf8'
      );
    }

    const assetDocs = await db.collection('assets').find({ projectId: safeId }).toArray();
    const assets = assetDocs.map((a) => a.data).filter(Boolean);
    fs.writeFileSync(
      storageModule.resolveSafePath(projDir, 'assets.json'),
      JSON.stringify(assets, null, 2),
      'utf8'
    );

    const buildFiles = await state.bucket.find({ 'metadata.projectId': safeId }).toArray();
    for (const bf of buildFiles) {
      const safeFile = path.basename(bf.filename || '');
      if (!safeFile.toLowerCase().endsWith('.rbxlx')) continue;
      const dest = storageModule.resolveSafePath(buildDir, safeFile);
      if (!fs.existsSync(dest)) {
        await new Promise((resolve, reject) => {
          state.bucket
            .openDownloadStream(bf._id)
            .pipe(fs.createWriteStream(dest))
            .on('finish', resolve)
            .on('error', reject);
        });
      }
    }
    projectCount++;
  }

  return { hydrated: true, projectCount };
}

/**
 * Push all current local projects into MongoDB (useful when DB env is newly added).
 */
async function syncAllLocalToMongo(storageModule) {
  if (!isEnabled()) return { synced: false, reason: 'DB env var not set' };
  const db = await connect();
  if (!db) return { synced: false, reason: state.lastError || 'Failed to connect to MongoDB' };

  const projects = storageModule.listProjects();
  let count = 0;
  for (const p of projects) {
    const rawMeta = storageModule.getRawProjectMeta(p.id);
    if (rawMeta) await saveProjectMeta(rawMeta);
    const objects = storageModule.listObjects(p.id);
    for (const obj of objects) {
      await saveObject(p.id, obj);
    }
    const assets = storageModule.listAssets(p.id);
    await saveAssets(p.id, assets);
    for (const b of (rawMeta && rawMeta.builds) || []) {
      try {
        const verified = storageModule.getBuildFilePath(p.id, b.filename);
        const xml = fs.readFileSync(verified.filePath, 'utf8');
        await saveBuildFile(p.id, b.filename, xml, b);
      } catch {
        // skip missing build file
      }
    }
    count++;
  }
  return { synced: true, projectCount: count };
}

module.exports = {
  isEnabled,
  getStatus,
  connect,
  saveProjectMeta,
  deleteProjectAll,
  deleteAllProjects,
  saveObject,
  saveObjectsBulk,
  deleteObject,
  clearProjectObjects,
  saveAssets,
  saveBuildFile,
  saveBuildFileFromPath,
  deleteBuildFile,
  hydrateFromMongo,
  syncAllLocalToMongo,
};
