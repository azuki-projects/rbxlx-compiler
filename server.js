'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config();

const mcp = require('./mcp-server/index.js');
const { storage, mongoSync, tools, docs, mcpProtocol, seed, constants } = mcp;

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
