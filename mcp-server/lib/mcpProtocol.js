'use strict';

const { TOOL_DEFINITIONS, executeTool } = require('./tools');
const { getDocsJson, getDocsMarkdown } = require('./docs');
const storage = require('./storage');

const SERVER_INFO = {
  name: 'rbxlx-maker-mcp-server',
  version: '1.0.0',
};

const PROTOCOL_VERSION = '2025-03-26';

/**
 * Handles a single JSON-RPC 2.0 MCP message over stdio or HTTP.
 */
async function handleMcpMessage(message, context = {}) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id: message && message.id !== undefined ? message.id : null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' },
    };
  }

  const { id, method, params = {} } = message;

  // Notifications require no response payload
  if (method && method.startsWith('notifications/')) {
    return null;
  }

  try {
    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: SERVER_INFO,
            instructions:
              'Before creating a Roblox project, read the MCP documentation resource (mcp://docs) or call mcp_docs_get. Workflow: project_create -> object_create (for every part, model, tool, GUI, lighting, and script) -> project_validate -> project_compile -> share the returned downloadUrl.',
          },
        };

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: { tools: TOOL_DEFINITIONS },
        };

      case 'tools/call': {
        const toolName = params.name;
        const toolArgs = params.arguments || {};
        if (!toolName) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Missing tool name in tools/call.' },
          };
        }
        try {
          const data = await executeTool(toolName, toolArgs, context);
          const compact = JSON.stringify(data);
          const text = compact.length > 65536 ? compact : JSON.stringify(data, null, 2);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text,
                },
              ],
              structuredContent: data,
              isError: false,
            },
          };
        } catch (toolErr) {
          const errPayload = {
            error: (toolErr && toolErr.message) || 'Internal tool error.',
            validation:
              toolErr && toolErr.validation
                ? {
                    ...toolErr.validation,
                    issues: Array.isArray(toolErr.validation.issues)
                      ? toolErr.validation.issues.slice(0, 100)
                      : undefined,
                    errors: Array.isArray(toolErr.validation.errors)
                      ? toolErr.validation.errors.slice(0, 50)
                      : undefined,
                    warnings: Array.isArray(toolErr.validation.warnings)
                      ? toolErr.validation.warnings.slice(0, 50)
                      : undefined,
                  }
                : undefined,
          };
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(errPayload, null, 2),
                },
              ],
              isError: true,
            },
          };
        }
      }

      case 'resources/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: 'mcp://docs',
                name: 'RBXLX Maker MCP Documentation (JSON)',
                description: 'Read FIRST. Full machine-readable specification of tools, classes, data types, and examples.',
                mimeType: 'application/json',
              },
              {
                uri: 'mcp://docs.md',
                name: 'RBXLX Maker MCP Documentation (Markdown)',
                description: 'Complete human- and AI-readable Markdown reference for building Roblox Studio .rbxlx projects.',
                mimeType: 'text/markdown',
              },
              {
                uri: 'mcp://projects',
                name: 'Active RBXLX Projects',
                description: 'Summary list of isolated Roblox projects stored on this server.',
                mimeType: 'application/json',
              },
            ],
          },
        };

      case 'resources/read': {
        const uri = params.uri;
        const baseUrl = context.baseUrl || process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
        if (uri === 'mcp://docs') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(getDocsJson(baseUrl), null, 2),
                },
              ],
            },
          };
        }
        if (uri === 'mcp://docs.md') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'text/markdown',
                  text: getDocsMarkdown(baseUrl),
                },
              ],
            },
          };
        }
        if (uri === 'mcp://projects') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(storage.listProjects(), null, 2),
                },
              ],
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        };
      }

      case 'prompts/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            prompts: [
              {
                name: 'build_roblox_game',
                description: 'Step-by-step instructions for an AI model to design, assemble, validate, and compile a complete Roblox game into .rbxlx.',
                arguments: [
                  { name: 'game_idea', description: 'What kind of Roblox game to build.', required: true },
                ],
              },
            ],
          },
        };

      case 'prompts/get': {
        if (params.name !== 'build_roblox_game') {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Unknown prompt: ${params.name}` },
          };
        }
        const idea = (params.arguments && params.arguments.game_idea) || 'an obstacle course game';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: 'Workflow prompt for building a Roblox game via RBXLX Maker MCP Server',
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: [
                    `Build a complete Roblox Studio game for: ${idea}.`,
                    'Follow these steps strictly:',
                    '1. Call mcp_docs_get first to verify supported classes, property data types, and naming conventions.',
                    '2. Call project_create to create an isolated project.',
                    '3. Use object_create for every object (Baseplate.part, SpawnLocation.spawnlocation, Models, Tools with Handle, GUIs, Lighting, Scripts, LocalScripts, ModuleScripts).',
                    '4. Call project_validate and fix any reported errors or warnings with object_update.',
                    '5. Call project_compile once the full hierarchy is ready.',
                    '6. Present the returned downloadUrl directly to the user.',
                  ].join('\n'),
                },
              },
            ],
          },
        };
      }

      default:
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        };
    }
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err.message || 'Internal MCP server error.' },
    };
  }
}

module.exports = {
  SERVER_INFO,
  PROTOCOL_VERSION,
  handleMcpMessage,
};
