'use strict';

/**
 * Standalone stdio MCP server entry point for Claude Desktop, Cursor, Windsurf,
 * and other standard MCP clients.
 *
 * Run with: node mcp-server/stdio.js
 */

const readline = require('readline');
const { handleMcpMessage } = require('./lib/mcpProtocol');
const { ensureSeedProject } = require('./lib/seed');
const storage = require('./lib/storage');
const mongoSync = require('./lib/mongoSync');

async function start() {
  if (mongoSync.isEnabled()) {
    await mongoSync.hydrateFromMongo(storage);
  }
  await ensureSeedProject();

  const rl = readline.createInterface({
    input: process.stdin,
    terminal: false,
  });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: invalid JSON.' },
        }) + '\n'
      );
      return;
    }

    const response = await handleMcpMessage(msg, {
      baseUrl: process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`,
    });

    if (response !== null && response !== undefined) {
      process.stdout.write(JSON.stringify(response) + '\n');
    }
  });
}

start().catch((err) => {
  process.stderr.write(`RBXLX Maker MCP stdio error: ${err.message}\n`);
  process.exit(1);
});
