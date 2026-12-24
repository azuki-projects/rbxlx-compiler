'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config();

const mcp = require('./mcp-server/index.js');
const { storage, mongoSync, tools, docs, mcpProtocol, seed, constants, decompiler, xmlValidator, validator } = mcp;

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.resolve(__dirname, 'public');

function getRequestBaseUrl(req) {
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    typeof protoHeader === 'string'
      ? protoHeader.split(',')[0].trim()
      : req.protocol || 'http';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const host =
    typeof hostHeader === 'string'
      ? hostHeader.split(',')[0].trim()
      : `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function sendError(res, err) {
  const status = (err && err.statusCode) || 400;
  res.status(status).json({
    error: (err && err.message) || 'Unexpected server error.',
    validation: err && err.validation ? err.validation : undefined,
  });
}

function extractXmlBody(req) {
  if (typeof req.body === 'string') return req.body;
  if (req.body && typeof req.body === 'object') {
    return req.body.xml_content ?? req.body.xml ?? '';
  }
  return '';
}

async function startServer() {
  const defaultBaseUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? process.env.APP_URL.replace(/\/+$/, '')
      : `http://localhost:${PORT}`;

  // Hydrate projects, objects, assets, and GridFS .rbxlx builds from MongoDB (if env DB is set)
  if (mongoSync.isEnabled()) {
    const hydration = await mongoSync.hydrateFromMongo(storage);
    if (hydration.hydrated) {
      console.log(`Hydrated ${hydration.projectCount} project(s) from MongoDB.`);
    }
  }

  // Seed one starter Roblox project only if storage is completely empty
  await seed.ensureSeedProject({ baseUrl: defaultBaseUrl });

  const app = express();
  app.set('trust proxy', 1);

  // High payload limits so large .rbxlx / .xml uploads and bulk calls work without restriction
  app.use(express.json({ limit: '500mb' }));
  app.use(express.text({ type: ['application/xml', 'text/xml', 'text/plain'], limit: '500mb' }));

  const sseSessions = new Map();

  // --- Documentation Endpoints ---
  app.get('/mcp-docs', (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(docs.getDocsHtml(getRequestBaseUrl(req)));
  });

  app.get('/mcp-docs.json', (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json(docs.getDocsJson(getRequestBaseUrl(req)));
  });

  app.get('/mcp-docs.md', (req, res) => {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.send(docs.getDocsMarkdown(getRequestBaseUrl(req)));
  });

  // --- MCP Streamable HTTP Transport (JSON-RPC 2.0, unlimited calls/batches) ---
  app.post('/mcp', async (req, res) => {
    const context = { baseUrl: getRequestBaseUrl(req) };
    try {
      if (Array.isArray(req.body)) {
        const responses = [];
        for (const msg of req.body) {
          const reply = await mcpProtocol.handleMcpMessage(msg, context);
          if (reply !== null) responses.push(reply);
        }
        return res.json(responses);
      }
      const reply = await mcpProtocol.handleMcpMessage(req.body, context);
      if (reply === null) {
        return res.status(204).end();
      }
      return res.json(reply);
    } catch (err) {
      return res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: (err && err.message) || 'Internal MCP error' },
      });
    }
  });

  // --- MCP SSE Transport ---
  app.get('/mcp/sse', (req, res) => {
    const sessionId = crypto.randomBytes(12).toString('hex');
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseSessions.set(sessionId, res);
    res.write(`event: endpoint\ndata: /mcp/messages?sessionId=${sessionId}\n\n`);

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseSessions.delete(sessionId);
    });
  });

  app.post('/mcp/messages', async (req, res) => {
    const sessionId = String(req.query.sessionId || '');
    const stream = sseSessions.get(sessionId);
    const context = { baseUrl: getRequestBaseUrl(req) };

    const reply = await mcpProtocol.handleMcpMessage(req.body, context);
    if (stream && !stream.writableEnded && reply !== null) {
      stream.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
      return res.status(202).json({ accepted: true });
    }
    return res.json(reply || { ok: true });
  });

  // --- Safe Isolated .rbxlx Download Endpoint ---
  app.get('/downloads/:projectId/:filename', (req, res) => {
    try {
      const { projectId, filename } = req.params;
      const verified = storage.getBuildFilePath(projectId, filename);
      const stat = fs.statSync(verified.filePath);

      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${verified.filename.replace(/["\\\r\n]/g, '_')}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const stream = fs.createReadStream(verified.filePath);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to stream build file.' });
        }
      });
      stream.pipe(res);
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Metadata & Storage Status ---
  app.get('/api/meta', (req, res) => {
    res.json({
      serverInfo: mcpProtocol.SERVER_INFO,
      protocolVersion: mcpProtocol.PROTOCOL_VERSION,
      baseUrl: getRequestBaseUrl(req),
      toolCount: tools.TOOL_DEFINITIONS.length,
      tools: tools.TOOL_DEFINITIONS,
      services: constants.CORE_SERVICES,
      starterPlayerSubservices: constants.STARTER_PLAYER_SUBSERVICES,
      assetTypes: constants.ASSET_TYPES,
      extensionMap: constants.EXTENSION_CLASS_MAP,
      storage: mongoSync.getStatus(),
    });
  });

  app.get('/api/storage-status', (_req, res) => {
    res.json(mongoSync.getStatus());
  });

  app.post('/api/storage/sync-to-mongo', async (_req, res) => {
    try {
      const result = await mongoSync.syncAllLocalToMongo(storage);
      res.json({ ...result, status: mongoSync.getStatus() });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- XML Validation & Uncompile / Import Endpoints ---
  app.post('/api/validate-xml', async (req, res) => {
    try {
      const xml = extractXmlBody(req);
      const result = await tools.executeTool(
        'project_validate_xml',
        { xml_content: xml },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/fix-xml-tokens', async (req, res) => {
    try {
      const xml = extractXmlBody(req);
      const result = await tools.executeTool(
        'project_fix_xml_tokens',
        { xml_content: xml },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/import-xml', async (req, res) => {
    try {
      const xml = extractXmlBody(req);
      const meta = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await tools.executeTool(
        'project_import_xml',
        {
          xml_content: xml,
          project_name: meta.project_name || meta.name || req.query.project_name,
          project_id: meta.project_id || meta.id || req.query.project_id,
          description: meta.description || req.query.description,
          source_filename: meta.source_filename || meta.filename || req.query.filename,
          auto_fix_tokens: Boolean(meta.auto_fix_tokens || req.query.auto_fix_tokens === 'true'),
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:id/import-xml', async (req, res) => {
    try {
      const xml = extractXmlBody(req);
      const meta = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await tools.executeTool(
        'project_import_xml',
        {
          xml_content: xml,
          merge_into_project_id: req.params.id,
          source_filename: meta.source_filename || meta.filename || req.query.filename,
          auto_fix_tokens: Boolean(meta.auto_fix_tokens || req.query.auto_fix_tokens === 'true'),
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Chunked Streaming Upload Manager (handles 51MB–500MB+ without proxy 502/32MB limits) ---
  const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MiB chunks (safely under Cloud Run 32 MiB limit)
  const UPLOAD_TTL_MS = 30 * 60 * 1000;
  const uploadDir = path.join(storage.getBaseDir(), '_uploads');
  const uploadSessions = new Map();

  function ensureUploadDir() {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  function cleanupUploadFiles(session) {
    if (!session) return;
    for (const p of [session.filePath, session.fixedPath]) {
      if (p) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // ignore cleanup failure
        }
      }
    }
    session.fixedPath = null;
  }

  function sweepExpiredUploads() {
    const now = Date.now();
    for (const [id, session] of uploadSessions.entries()) {
      if (now - session.updatedAt > UPLOAD_TTL_MS && session.status !== 'processing') {
        cleanupUploadFiles(session);
        uploadSessions.delete(id);
      }
    }
  }
  const sweepTimer = setInterval(sweepExpiredUploads, 5 * 60 * 1000);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

  function serializeUploadSession(s) {
    return {
      uploadId: s.uploadId,
      filename: s.filename,
      status: s.status,
      phase: s.phase,
      percent: s.percent,
      bytesRead: s.bytesRead,
      totalBytes: s.totalBytes,
      receivedBytes: s.receivedBytes,
      itemCount: s.itemCount,
      objectCount: s.objectCount,
      savedCount: s.savedCount,
      savedTotal: s.savedTotal,
      error: s.error,
      validation: s.validation,
      result: s.result,
    };
  }

  async function processUploadSession(session, opts) {
    try {
      session.status = 'processing';
      session.error = null;
      session.validation = null;
      session.result = null;
      session.updatedAt = Date.now();

      let targetXmlPath = session.filePath;
      const autoFixTokens = Boolean(opts.auto_fix_tokens);

      if (autoFixTokens) {
        session.phase = 'fixing_tokens';
        session.percent = 0;
        const fixedPath = path.join(uploadDir, `${session.uploadId}.fixed.rbxlx`);
        session.fixedPath = fixedPath;
        await xmlValidator.fixEnumTagsToTokensFile(session.filePath, fixedPath, (p) => {
          session.bytesRead = p.bytesRead;
          session.totalBytes = p.totalBytes || session.totalBytes;
          session.percent = session.totalBytes > 0 ? Math.min(99, Math.round((p.bytesRead / session.totalBytes) * 100)) : 0;
          session.updatedAt = Date.now();
        });
        targetXmlPath = fixedPath;
      }

      session.phase = 'validating_uncompiling';
      session.bytesRead = 0;
      session.percent = 0;
      session.itemCount = 0;
      session.objectCount = 0;
      session.updatedAt = Date.now();

      const decompiled = await decompiler.decompileRbxlxFileToObjects(targetXmlPath, {
        onProgress(p) {
          session.bytesRead = p.bytesRead;
          session.totalBytes = p.totalBytes || session.totalBytes;
          session.itemCount = p.itemCount || 0;
          session.objectCount = p.objectCount || 0;
          session.percent = session.totalBytes > 0 ? Math.min(99, Math.round((p.bytesRead / session.totalBytes) * 100)) : 0;
          session.updatedAt = Date.now();
        },
      });

      session.phase = 'saving';
      session.percent = 0;
      session.savedCount = 0;
      session.savedTotal = decompiled.objects.length;
      session.objectCount = decompiled.objects.length;
      session.updatedAt = Date.now();

      const mergeProjectId = opts.merge_into_project_id || session.merge_into_project_id;
      let targetProject;
      if (mergeProjectId) {
        targetProject = storage.getProject(mergeProjectId);
      } else {
        const fallbackName = session.filename
          ? String(session.filename).replace(/\.(rbxlx|xml)$/i, '')
          : 'Imported Roblox Place';
        const name = String(opts.project_name || session.project_name || fallbackName).trim() || 'Imported Roblox Place';
        targetProject = storage.createProject(
          name,
          opts.project_id || session.project_id,
          opts.description || session.description || `Uncompiled from ${session.filename || '.rbxlx upload'}`
        );
      }

      const existingObjects = mergeProjectId ? storage.listObjects(targetProject.id) : [];
      await storage.saveObjectsBulk(targetProject.id, decompiled.objects, (p) => {
        session.savedCount = p.saved;
        session.savedTotal = p.total;
        session.percent = p.total > 0 ? Math.min(99, Math.round((p.saved / p.total) * 100)) : 100;
        session.updatedAt = Date.now();
      });
      storage.addAssetsBulk(targetProject.id, decompiled.assets);

      const allObjects = mergeProjectId ? [...existingObjects, ...decompiled.objects] : decompiled.objects;
      const projectValidation = validator.validateProject(allObjects);
      storage.updateProjectMetadata(targetProject.id, {
        lastValidation: {
          valid: projectValidation.valid,
          errorCount: projectValidation.errorCount,
          warningCount: projectValidation.warningCount,
          infoCount: projectValidation.infoCount,
          validatedAt: projectValidation.validatedAt,
          summary: projectValidation.summary,
        },
      });

      const finalProject = storage.getProject(targetProject.id);
      session.status = 'completed';
      session.phase = 'completed';
      session.percent = 100;
      session.updatedAt = Date.now();
      session.result = {
        success: true,
        project: finalProject,
        importedObjectCount: decompiled.objectCount,
        extractedAssetCount: decompiled.assets.length,
        xmlValidation: decompiled.validation,
        projectValidation: {
          ...projectValidation,
          issues: projectValidation.issues.slice(0, 100),
        },
        merged: Boolean(mergeProjectId),
      };

      // Release large temp files immediately after successful import
      cleanupUploadFiles(session);
      setTimeout(() => uploadSessions.delete(session.uploadId), 5 * 60 * 1000).unref?.();
    } catch (err) {
      session.updatedAt = Date.now();
      if (err && err.statusCode === 422 && err.validation) {
        session.status = 'validation_failed';
        session.phase = 'validation_failed';
        session.error = err.message;
        session.validation = err.validation;
        // Keep session.filePath alive briefly so "Convert string → token & Uncompile" works without re-uploading
        if (session.fixedPath) {
          try {
            if (fs.existsSync(session.fixedPath)) fs.unlinkSync(session.fixedPath);
          } catch {}
          session.fixedPath = null;
        }
      } else {
        session.status = 'failed';
        session.phase = 'failed';
        session.error = (err && err.message) || 'Failed to validate or uncompile uploaded file.';
        cleanupUploadFiles(session);
      }
    }
  }

  app.post('/api/uploads/init', (req, res) => {
    try {
      ensureUploadDir();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const uploadId = crypto.randomBytes(12).toString('hex');
      const filename = String(body.filename || 'upload.rbxlx').replace(/[/\\]/g, '_');
      const totalBytes = Math.max(0, Number(body.totalBytes) || 0);
      const filePath = path.join(uploadDir, `${uploadId}.rbxlx`);
      fs.writeFileSync(filePath, '');

      const session = {
        uploadId,
        filename,
        filePath,
        fixedPath: null,
        totalBytes,
        receivedBytes: 0,
        bytesRead: 0,
        status: 'uploading',
        phase: 'uploading',
        percent: 0,
        itemCount: 0,
        objectCount: 0,
        savedCount: 0,
        savedTotal: 0,
        error: null,
        validation: null,
        result: null,
        project_name: body.project_name || null,
        project_id: body.project_id || null,
        merge_into_project_id: body.merge_into_project_id || null,
        description: body.description || null,
        updatedAt: Date.now(),
      };
      uploadSessions.set(uploadId, session);
      res.status(201).json({ uploadId, chunkSize: CHUNK_SIZE_BYTES });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(
    '/api/uploads/:uploadId/chunk',
    express.raw({ type: ['application/octet-stream', 'application/xml', 'text/xml'], limit: '16mb' }),
    async (req, res) => {
      try {
        const session = uploadSessions.get(req.params.uploadId);
        if (!session) {
          return res.status(404).json({ error: 'Upload session not found or expired.' });
        }
        if (session.status !== 'uploading') {
          return res.status(409).json({ error: 'Upload session is no longer accepting chunks.' });
        }
        const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const offsetParam = req.query.offset;
        const fh = await fs.promises.open(session.filePath, 'r+');
        try {
          const writePos = offsetParam !== undefined ? Math.max(0, Number(offsetParam) || 0) : session.receivedBytes;
          await fh.write(chunk, 0, chunk.length, writePos);
          const nextEnd = writePos + chunk.length;
          if (nextEnd > session.receivedBytes) session.receivedBytes = nextEnd;
        } finally {
          await fh.close();
        }
        session.updatedAt = Date.now();
        res.json({ ok: true, receivedBytes: session.receivedBytes, totalBytes: session.totalBytes });
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  app.post('/api/uploads/:uploadId/complete', (req, res) => {
    const session = uploadSessions.get(req.params.uploadId);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found or expired.' });
    }
    if (session.status === 'processing') {
      return res.status(202).json(serializeUploadSession(session));
    }
    if (!fs.existsSync(session.filePath)) {
      return res.status(410).json({ error: 'Uploaded file is no longer available. Please upload again.' });
    }
    const opts = req.body && typeof req.body === 'object' ? req.body : {};
    if (opts.project_name !== undefined) session.project_name = opts.project_name;
    if (opts.project_id !== undefined) session.project_id = opts.project_id;
    if (opts.merge_into_project_id !== undefined) session.merge_into_project_id = opts.merge_into_project_id;

    // Update totalBytes from actual file on disk
    try {
      session.totalBytes = fs.statSync(session.filePath).size;
    } catch {}

    session.status = 'processing';
    session.phase = opts.auto_fix_tokens ? 'fixing_tokens' : 'validating_uncompiling';
    session.percent = 0;
    session.updatedAt = Date.now();

    void processUploadSession(session, opts);
    return res.status(202).json(serializeUploadSession(session));
  });

  app.get('/api/uploads/:uploadId/status', (req, res) => {
    const session = uploadSessions.get(req.params.uploadId);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found or expired.' });
    }
    return res.json(serializeUploadSession(session));
  });

  app.delete('/api/uploads/:uploadId', (req, res) => {
    const session = uploadSessions.get(req.params.uploadId);
    if (!session) {
      return res.json({ deleted: true });
    }
    cleanupUploadFiles(session);
    uploadSessions.delete(req.params.uploadId);
    return res.json({ deleted: true });
  });

  // --- Studio REST API: Projects ---
  app.get('/api/projects', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'project_list',
        {},
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'project_create',
        {
          project_name: req.body.project_name || req.body.name,
          project_id: req.body.project_id || req.body.id,
          description: req.body.description,
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/projects', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'projects_delete_all',
        { confirm: req.body && req.body.confirm === true || req.query.confirm === 'true' },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:id', async (req, res) => {
    try {
      const status = await tools.executeTool(
        'project_status',
        { project_id: req.params.id },
        { baseUrl: getRequestBaseUrl(req) }
      );
      const project = storage.getProject(req.params.id);
      const baseUrl = getRequestBaseUrl(req);
      res.json({
        ...status,
        builds: (project.builds || []).map((b) => ({
          ...b,
          downloadUrl: tools.buildDownloadUrl(req.params.id, String(b.filename), { baseUrl }),
        })),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/projects/:id', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'project_update',
        {
          project_id: req.params.id,
          project_name: req.body.project_name || req.body.name,
          description: req.body.description,
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:id/duplicate', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'project_duplicate',
        {
          project_id: req.params.id,
          new_name: req.body && (req.body.new_name || req.body.name),
          new_id: req.body && (req.body.new_id || req.body.id),
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/projects/:id', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'project_delete',
        { project_id: req.params.id },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Studio REST API: Objects ---
  app.get('/api/projects/:id/objects', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'object_list',
        {
          project_id: req.params.id,
          class_filter: req.query.class_filter,
          parent_filter: req.query.parent_filter,
          search: req.query.search,
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:id/objects', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'object_create',
        {
          project_id: req.params.id,
          filename: req.body.filename,
          object_data: req.body.object_data || req.body,
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/projects/:id/objects', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'objects_clear',
        { project_id: req.params.id },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:id/objects/:objId', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'object_get',
        {
          project_id: req.params.id,
          object_id: req.params.objId,
          include_xml: true,
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/projects/:id/objects/:objId', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'object_update',
        {
          project_id: req.params.id,
          object_id: req.params.objId,
          updates: req.body.updates || req.body,
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/projects/:id/objects/:objId', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'object_delete',
        {
          project_id: req.params.id,
          object_id: req.params.objId,
          cascade: req.query.cascade === 'true',
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:id/tree', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'project_tree',
        { project_id: req.params.id },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Studio REST API: Assets ---
  app.get('/api/projects/:id/assets', (req, res) => {
    try {
      res.json({ project_id: req.params.id, assets: storage.listAssets(req.params.id) });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:id/assets', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'asset_add',
        { project_id: req.params.id, ...req.body },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/projects/:id/assets/:assetId', (req, res) => {
    try {
      res.json(storage.deleteAsset(req.params.id, req.params.assetId));
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Studio REST API: Validate, Compile, Builds ---
  app.post('/api/projects/:id/validate', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'project_validate',
        { project_id: req.params.id },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:id/compile', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'project_compile',
        {
          project_id: req.params.id,
          output_filename: req.body && req.body.output_filename,
          strict: !(req.body && req.body.strict === false),
        },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:id/builds/:filename/preview', (req, res) => {
    try {
      const verified = storage.getBuildFilePath(req.params.id, req.params.filename);
      const xml = fs.readFileSync(verified.filePath, 'utf8');
      const full = req.query.full === 'true';
      const maxPreview = 1024 * 1024;
      res.json({
        filename: verified.filename,
        sizeBytes: Buffer.byteLength(xml, 'utf8'),
        xml: !full && xml.length > maxPreview ? xml.slice(0, maxPreview) + '\n<!-- Preview truncated -->' : xml,
        truncated: !full && xml.length > maxPreview,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/projects/:id/builds/:filename', async (req, res) => {
    try {
      const result = await tools.executeTool(
        'build_delete',
        { project_id: req.params.id, filename: req.params.filename },
        { baseUrl: getRequestBaseUrl(req) }
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Static Pure HTML/CSS/JS Studio Web Interface ---
  app.use(express.static(PUBLIC_DIR));

  app.get('*', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  app.listen(PORT, '0.0.0.0', () => {
    const st = mongoSync.getStatus();
    console.log(`RBXLX Maker MCP Server (CommonJS) listening on http://localhost:${PORT}`);
    console.log(`Storage backend: ${st.backend}${st.host ? ` (${st.host})` : ''}`);
    console.log(`MCP endpoint: http://localhost:${PORT}/mcp | Docs: http://localhost:${PORT}/mcp-docs`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RBXLX Maker MCP Server:', err);
  process.exit(1);
});

module.exports = { startServer };
