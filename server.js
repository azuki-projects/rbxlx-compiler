'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config();

const mcp = require('./mcp-server/index.js');
const { storage, tools, docs, mcpProtocol, seed, constants } = mcp;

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

async function startServer() {
  const defaultBaseUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? process.env.APP_URL.replace(/\/+$/, '')
      : `http://localhost:${PORT}`;

  // Seed one realistic starter Roblox project on first empty boot
  await seed.ensureSeedProject({ baseUrl: defaultBaseUrl });

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16mb' }));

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

  // --- MCP Streamable HTTP Transport (JSON-RPC 2.0) ---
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

  // --- MCP SSE Transport (legacy MCP client compatibility) ---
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

  // --- Studio REST API ---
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
    });
  });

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
          strict: Boolean(req.body && req.body.strict),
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
      res.json({
        filename: verified.filename,
        sizeBytes: Buffer.byteLength(xml, 'utf8'),
        xml: xml.length > 250000 ? xml.slice(0, 250000) + '\n<!-- Preview truncated -->' : xml,
        truncated: xml.length > 250000,
      });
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
    console.log(`RBXLX Maker MCP Server (CommonJS) listening on http://localhost:${PORT}`);
    console.log(`MCP endpoint: http://localhost:${PORT}/mcp | Docs: http://localhost:${PORT}/mcp-docs`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RBXLX Maker MCP Server:', err);
  process.exit(1);
});

module.exports = { startServer };
