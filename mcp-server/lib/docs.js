'use strict';

const {
  CORE_SERVICES,
  EXTENSION_CLASS_MAP,
  ENUMS,
  BRICK_COLORS,
  ASSET_TYPES,
} = require('./constants');
const { TOOL_DEFINITIONS } = require('./tools');
const { escapeXml } = require('./xmlUtils');

/**
 * Generates the exhaustive, machine-readable MCP documentation JSON
 * served at /mcp-docs.json and via the mcp_docs_get tool / mcp://docs resource.
 */
function getDocsJson(baseUrl = 'http://localhost:3000') {
  const cleanBase = String(baseUrl).replace(/\/+$/, '');

  return {
    title: 'RBXLX Maker MCP Server Documentation',
    version: '1.0.0',
    important_instruction_for_ai:
      'READ THIS ENTIRE SPECIFICATION BEFORE CREATING ANY PROJECT. Always construct the complete Roblox hierarchy (services, folders, models, parts, tools, GUIs, lighting, scripts) using object_create before calling project_compile. Never send fake JSON as an .rbxlx file; this server compiles genuine Roblox Studio XML v4 (.rbxlx) files. Do not expect the server to execute Lua code.',
    endpoints: {
      mcp_streamable_http: `${cleanBase}/mcp`,
      mcp_sse_stream: `${cleanBase}/mcp/sse`,
      mcp_docs_html: `${cleanBase}/mcp-docs`,
      mcp_docs_json: `${cleanBase}/mcp-docs.json`,
      mcp_docs_markdown: `${cleanBase}/mcp-docs.md`,
      validate_xml: `${cleanBase}/api/validate-xml`,
      import_xml_new_project: `${cleanBase}/api/projects/import-xml`,
      import_xml_merge_project: `${cleanBase}/api/projects/{project_id}/import-xml`,
      storage_status: `${cleanBase}/api/storage-status`,
      downloads_pattern: `${cleanBase}/downloads/{project_id}/{filename}.rbxlx`,
      stdio_command: 'node mcp-server/stdio.js',
    },
    workflow: [
      {
        step: 1,
        name: 'Read MCP Documentation',
        action: 'Call mcp_docs_get or read resource mcp://docs before calling project_create.',
      },
      {
        step: 2,
        name: 'Create Project',
        action: 'Call project_create with project_name (and optional project_id and description).',
      },
      {
        step: 3,
        name: 'Create Objects & Scripts',
        action:
          'Call object_create for every Roblox object (Baseplate.part, SpawnLocation.spawnlocation, Models, Tools with Handle, GUIs, Lighting, RemoteEvents, Scripts, LocalScripts, ModuleScripts). Objects may arrive in ANY order; the compiler resolves all parent-child and object reference links.',
      },
      {
        step: 4,
        name: 'Register Assets (Optional)',
        action: 'Call asset_add to record rbxassetid:// references for meshes, audio, decals, images, or animations.',
      },
      {
        step: 5,
        name: 'Inspect & Validate',
        action:
          'Call project_tree to confirm hierarchy, then call project_validate. Use object_update or object_delete to fix any reported errors or warnings.',
      },
      {
        step: 6,
        name: 'Compile to .rbxlx',
        action:
          'Call project_compile with project_id and optional output_filename (e.g. "MyGame.rbxlx"). The compiler validates, builds the XML v4 DataModel, saves it safely, and returns downloadUrl.',
      },
      {
        step: 7,
        name: 'Deliver Download Link',
        action:
          'Call project_download if needed to re-verify the link, then give the user the exact downloadUrl directly in chat: "Your Roblox project is ready! Download: <downloadUrl>".',
      },
    ],
    sections: {
      tools: TOOL_DEFINITIONS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
      naming_conventions: {
        rule: 'Every object filename uses "<ObjectName>.<classExtension>" (e.g. "Baseplate.part", "Sword.tool", "GameManager.script"). The extension dynamically maps to a Roblox ClassName.',
        dynamic_extension_support:
          'Common extensions map explicitly (e.g. ".part" -> "Part", ".localscript" -> "LocalScript", ".spawn" -> "SpawnLocation"). Any unrecognized extension is converted dynamically to PascalCase (e.g. ".mycustominstance" -> "Mycustominstance"). Passing ClassName explicitly inside object_data always takes precedence.',
        examples: [
          { filename: 'Baseplate.part', className: 'Part', defaultRole: 'Ground platform' },
          { filename: 'SpawnLocation.spawnlocation', className: 'SpawnLocation', defaultRole: 'Player spawn point' },
          { filename: 'House.model', className: 'Model', defaultRole: 'Grouped 3D structure' },
          { filename: 'Door.part', className: 'Part', defaultRole: 'Child part with Parent: "House"' },
          { filename: 'Sword.tool', className: 'Tool', defaultRole: 'Equipable player tool' },
          { filename: 'Handle.part', className: 'Part', defaultRole: 'Required Tool child with Parent: "Sword"' },
          { filename: 'GameManager.script', className: 'Script', defaultRole: 'Server Luau script under ServerScriptService' },
          { filename: 'HudController.localscript', className: 'LocalScript', defaultRole: 'Client Luau script under StarterGui or StarterPlayerScripts' },
          { filename: 'GameConfig.modulescript', className: 'ModuleScript', defaultRole: 'Shared Luau module under ReplicatedStorage' },
          { filename: 'MainHUD.screengui', className: 'ScreenGui', defaultRole: 'Screen UI container under StarterGui' },
          { filename: 'Leaderboard.folder', className: 'Folder', defaultRole: 'Organizational container' },
          { filename: 'Lighting.lighting', className: 'Lighting', defaultRole: 'Merges properties onto the Lighting service' },
        ],
        core_services: CORE_SERVICES,
        starter_player_subservices: ['StarterPlayerScripts', 'StarterCharacterScripts'],
        extension_class_map: EXTENSION_CLASS_MAP,
      },
      object_schema: {
        description: 'Complete structured object_data JSON format accepted by object_create.',
        template: {
          id: 'optional_unique_id (auto-derived from filename if omitted)',
          Name: 'Baseplate',
          ClassName: 'Part',
          Parent: 'Workspace',
          Properties: {
            Anchored: true,
            CanCollide: true,
            Size: [512, 1, 512],
            Position: [0, -0.5, 0],
            Color: [0.35, 0.35, 0.35],
            Material: 'Concrete',
            Transparency: 0,
          },
          Attributes: {
            Zone: 'Lobby',
            IsSafe: true,
            MaxPlayers: 20,
          },
          Tags: ['Environment', 'Static'],
          ObjectReferences: {
            PrimaryPart: 'Handle',
          },
          Source: '(Optional, only for Script / LocalScript / ModuleScript)',
          Children: [
            '(Optional nested inline children — automatically flattened into individual objects linked by Parent ID)',
          ],
        },
        notes: [
          'Name, ClassName, and Parent are strongly recommended on every object.',
          'Properties on BasePart accept Position + Orientation (Euler degrees) and automatically synthesize an authentic Roblox CoordinateFrame (<CoordinateFrame name="CFrame">).',
          'BasePart Size serializes as <Vector3 name="size"> and Color serializes as <Color3uint8 name="Color3uint8"> for exact Roblox Studio compatibility.',
          'Attributes encode to native Roblox <BinaryString name="AttributesSerialize"> format.',
          'Tags encode to native Roblox CollectionService <BinaryString name="Tags"> format.',
          'Scripts preserve complete Luau source code verbatim inside <ProtectedString name="Source"><![CDATA[...]]></ProtectedString>.',
        ],
      },
      data_types: [
        { type: 'String', xmlTag: '<string>', example: '"Hello Roblox"', notes: 'Plain UTF-8 text only (Name, Text, ToolTip, etc.). Automatically XML-escaped. Never use <string> for Enum properties.' },
        { type: 'Boolean', xmlTag: '<bool>', example: true, notes: 'Must be JSON true or false.' },
        { type: 'Number', xmlTag: '<float> / <int> / <double> / <int64>', example: 16.5, notes: 'IntValue uses int64, NumberValue uses double, LayoutOrder/ZIndex/BorderSizePixel use int.' },
        { type: 'Vector3', xmlTag: '<Vector3>', example: [0, 10, 0], alt: { x: 0, y: 10, z: 0 } },
        { type: 'Vector2', xmlTag: '<Vector2>', example: [0.5, 0.5], alt: { x: 0.5, y: 0.5 } },
        { type: 'Color3', xmlTag: '<Color3> / <Color3uint8>', example: [0.22, 0.55, 0.95], alt: '#388DF2', notes: 'Supports 0..1 floats, 0..255 integers (auto-detected if any channel > 1), hex strings, or BrickColor names.' },
        { type: 'CFrame', xmlTag: '<CoordinateFrame>', example: [0, 5, 0, 0, 45, 0], alt: { position: [0, 5, 0], orientation: [0, 90, 0] }, notes: 'Accepts [x,y,z], [x,y,z,rx,ry,rz] degrees, 12-number matrix, {position, orientation}, or {position, lookAt}.' },
        { type: 'UDim', xmlTag: '<UDim>', example: [0, 12], alt: { scale: 0, offset: 12 } },
        { type: 'UDim2', xmlTag: '<UDim2>', example: [0.5, -100, 0, 50], alt: { xScale: 0.5, xOffset: -100, yScale: 0, yOffset: 50 } },
        { type: 'Enum', xmlTag: '<token>', example: 'Concrete', alt: 'Enum.Material.Concrete', notes: `Always serializes as <token name="...">integer</token> (never <string> or text names). Supported enum tables: ${Object.keys(ENUMS).join(', ')}.` },
        { type: 'BrickColor', xmlTag: '<int>', example: 'Bright blue', alt: 23, notes: `${Object.keys(BRICK_COLORS).length} named BrickColors built in.` },
        { type: 'NumberSequence', xmlTag: '<NumberSequence>', example: [[0, 1, 0], [1, 0, 0]], alt: [1, 0] },
        { type: 'ColorSequence', xmlTag: '<ColorSequence>', example: [{ time: 0, color: '#FF5500' }, { time: 1, color: '#FFFF00' }] },
        { type: 'Rect', xmlTag: '<Rect2D>', example: [0, 0, 128, 128] },
        { type: 'NumberRange', xmlTag: '<NumberRange>', example: [1, 5], alt: 3 },
        { type: 'PhysicalProperties', xmlTag: '<PhysicalProperties>', example: [0.7, 0.3, 0.5, 1, 1], alt: { density: 0.7, friction: 0.3, elasticity: 0.5, frictionWeight: 1, elasticityWeight: 1 } },
        { type: 'Object Reference', xmlTag: '<Ref>', example: { $ref: 'ArchTopBeam' }, notes: 'Resolved to target referent RBX... ID regardless of arrival order. Used for PrimaryPart, Part0, Part1, Attachment0, Attachment1, Adornee, CurrentCamera, ObjectValue.Value.' },
        { type: 'Content (Asset)', xmlTag: '<Content>', example: 'rbxassetid://138081509', notes: 'Used for MeshId, TextureID, Image, SoundId, AnimationId, Skybox faces.' },
      ],
      asset_types: ASSET_TYPES,
      hierarchy_rules: [
        'Parents may reference a Roblox service ("Workspace", "Lighting", "ReplicatedStorage", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayerScripts", "StarterCharacterScripts", "SoundService", "Teams", "TextChatService").',
        'Parents may reference another object by unique id, filename ("House.model"), exact Name ("House"), or dot/slash path ("Workspace.Village.House").',
        'Arrival order does NOT matter. You may upload Door.part (Parent: "House") before House.model.',
        'If two objects share the same Name, reference the parent using its unique "id" or a dotted path to prevent ambiguity warnings.',
        'Circular parent chains (A -> B -> A) are fatal validation errors and block compilation.',
        'To configure a core service like Lighting or Workspace, create an object whose ClassName matches the service name (e.g. Lighting.lighting). Its Properties, Attributes, and Tags merge cleanly onto the canonical service node.',
        'Server Scripts belong in ServerScriptService or Workspace. LocalScripts belong in StarterPlayerScripts, StarterCharacterScripts, StarterGui, or inside a Tool.',
        'Tools should have a child Part named "Handle" unless RequiresHandle is false.',
        'WeldConstraint and Motor6D objects should set Part0 and Part1 using ObjectReferences or $ref.',
      ],
      recipes: {
        part: {
          filename: 'Platform.part',
          object_data: {
            Name: 'Platform',
            ClassName: 'Part',
            Parent: 'Workspace',
            Properties: {
              Anchored: true,
              Size: [12, 1, 12],
              Position: [0, 4, -20],
              Color: '#3B82F6',
              Material: 'SmoothPlastic',
              CanCollide: true,
            },
          },
        },
        model_with_door: [
          {
            filename: 'House.model',
            object_data: {
              Name: 'House',
              ClassName: 'Model',
              Parent: 'Workspace',
              ObjectReferences: { PrimaryPart: 'HouseFloor' },
            },
          },
          {
            filename: 'HouseFloor.part',
            object_data: {
              Name: 'HouseFloor',
              ClassName: 'Part',
              Parent: 'House',
              Properties: { Anchored: true, Size: [24, 1, 20], Position: [0, 0.5, 25], Material: 'WoodPlanks', Color: '#7C5A3C' },
            },
          },
          {
            filename: 'Door.part',
            object_data: {
              Name: 'Door',
              ClassName: 'Part',
              Parent: 'House',
              Properties: { Anchored: true, Size: [4, 7, 0.6], Position: [0, 4, 15.3], Material: 'Wood', Color: '#5C3A21' },
            },
          },
        ],
        tool_with_weld: [
          {
            filename: 'Sword.tool',
            object_data: {
              Name: 'Sword',
              ClassName: 'Tool',
              Parent: 'StarterPack',
              Properties: { RequiresHandle: true, CanBeDropped: true, ToolTip: 'Starter Blade' },
            },
          },
          {
            filename: 'Handle.part',
            object_data: {
              Name: 'Handle',
              ClassName: 'Part',
              Parent: 'Sword',
              Properties: { Anchored: false, CanCollide: false, Size: [0.6, 0.6, 3.5], Color: '#94A3B8', Material: 'Metal' },
            },
          },
          {
            filename: 'Blade.part',
            object_data: {
              Name: 'Blade',
              ClassName: 'Part',
              Parent: 'Sword',
              Properties: { Anchored: false, CanCollide: false, Size: [0.2, 0.7, 3], Position: [0, 0, -2.5], Color: '#38BDF8', Material: 'Neon' },
            },
          },
          {
            filename: 'BladeWeld.weldconstraint',
            object_data: {
              Name: 'BladeWeld',
              ClassName: 'WeldConstraint',
              Parent: 'Handle',
              ObjectReferences: { Part0: 'Handle', Part1: 'Blade' },
            },
          },
        ],
        gui: [
          {
            filename: 'ShopGui.screengui',
            object_data: {
              Name: 'ShopGui',
              ClassName: 'ScreenGui',
              Parent: 'StarterGui',
              Properties: { ResetOnSpawn: false, ZIndexBehavior: 'Sibling' },
            },
          },
          {
            filename: 'Panel.frame',
            object_data: {
              Name: 'Panel',
              ClassName: 'Frame',
              Parent: 'ShopGui',
              Properties: { Size: [0, 260, 0, 140], Position: [0.5, -130, 0, 24], BackgroundColor3: '#0F172A', BorderSizePixel: 0 },
            },
          },
          {
            filename: 'Layout.uilistlayout',
            object_data: {
              Name: 'Layout',
              ClassName: 'UIListLayout',
              Parent: 'Panel',
              Properties: { FillDirection: 'Vertical', Padding: [0, 8], HorizontalAlignment: 'Center', VerticalAlignment: 'Center' },
            },
          },
          {
            filename: 'BuyButton.textbutton',
            object_data: {
              Name: 'BuyButton',
              ClassName: 'TextButton',
              Parent: 'Panel',
              Properties: { Size: [0.85, 0, 0, 40], BackgroundColor3: '#2563EB', Text: 'Buy Boost', TextColor3: '#FFFFFF', Font: 'GothamBold', TextSize: 16 },
            },
          },
        ],
        script: {
          filename: 'GameManager.script',
          object_data: {
            Name: 'GameManager',
            ClassName: 'Script',
            Parent: 'ServerScriptService',
            Source: 'print("Game started!")\n',
          },
        },
      },
      examples: {
        complete_game_sequence: [
          { tool: 'project_create', arguments: { project_name: 'Coin Collector Arena', project_id: 'coin-arena' } },
          { tool: 'object_create', arguments: { project_id: 'coin-arena', filename: 'Baseplate.part', object_data: { Name: 'Baseplate', ClassName: 'Part', Parent: 'Workspace', Properties: { Anchored: true, Size: [256, 1, 256], Position: [0, -0.5, 0], Color: [0.25, 0.28, 0.34], Material: 'Concrete' } } } },
          { tool: 'object_create', arguments: { project_id: 'coin-arena', filename: 'Spawn.spawnlocation', object_data: { Name: 'SpawnLocation', ClassName: 'SpawnLocation', Parent: 'Workspace', Properties: { Anchored: true, Size: [8, 1, 8], Position: [0, 0.5, 0], Neutral: true, Color: '#2563EB' } } } },
          { tool: 'object_create', arguments: { project_id: 'coin-arena', filename: 'Coin1.part', object_data: { Name: 'Coin1', ClassName: 'Part', Parent: 'Workspace', Properties: { Anchored: true, CanCollide: false, Shape: 'Cylinder', Size: [0.5, 2, 2], Position: [0, 3, -15], Orientation: [0, 0, 90], Color: '#FACC15', Material: 'Neon' }, Tags: ['Coin'] } } },
          { tool: 'object_create', arguments: { project_id: 'coin-arena', filename: 'CoinManager.script', object_data: { Name: 'CoinManager', ClassName: 'Script', Parent: 'ServerScriptService', Source: 'local CollectionService = game:GetService("CollectionService")\nfor _, coin in ipairs(CollectionService:GetTagged("Coin")) do\n\tcoin.Touched:Connect(function(hit)\n\t\tif hit.Parent and hit.Parent:FindFirstChild("Humanoid") then\n\t\t\tcoin:Destroy()\n\t\tend\n\tend)\nend\n' } } },
          { tool: 'project_validate', arguments: { project_id: 'coin-arena' } },
          { tool: 'project_compile', arguments: { project_id: 'coin-arena', output_filename: 'CoinArena.rbxlx' } },
          { tool: 'project_download', arguments: { project_id: 'coin-arena' } },
        ],
      },
      errors: [
        { code: 'missing_parent', cause: 'Parent references a non-existent object or misspelled service.', fix: 'Create the parent object or fix Parent via object_update.' },
        { code: 'circular_parent', cause: 'Two or more objects form a parent cycle (A -> B -> A).', fix: 'Reparent one object under a Roblox service such as Workspace.' },
        { code: 'duplicate_id', cause: 'Two objects share the exact same id.', fix: 'Provide unique id or filename values.' },
        { code: 'broken_reference', cause: 'PrimaryPart, Part0, Part1, Adornee, or $ref target does not exist.', fix: 'Create the referenced object or update the reference property.' },
        { code: 'invalid_property_type', cause: 'Value shape does not match expected Roblox data type (e.g. string for Anchored, 2-element array for Vector3).', fix: 'Match the format shown in the data_types table.' },
        { code: 'not_compiled', cause: 'project_download called before project_compile.', fix: 'Call project_compile first.' },
      ],
      checklist_before_compile: [
        'All objects, models, tools, GUIs, lighting effects, and scripts have been created.',
        'Every object has a valid Name, ClassName, and existing Parent.',
        'Tools include a Handle Part (or RequiresHandle is false).',
        'LocalScripts are in StarterGui, StarterPlayerScripts, StarterCharacterScripts, or Tools (not ServerScriptService).',
        'project_validate reports errorCount === 0.',
        'Use a clean output_filename ending in .rbxlx when calling project_compile.',
      ],
    },
  };
}

function getDocsMarkdown(baseUrl = 'http://localhost:3000') {
  const docs = getDocsJson(baseUrl);
  const lines = [];
  lines.push(`# ${docs.title}`);
  lines.push('');
  lines.push(`> **IMPORTANT:** ${docs.important_instruction_for_ai}`);
  lines.push('');
  lines.push('## Endpoints');
  for (const [k, v] of Object.entries(docs.endpoints)) {
    lines.push(`- **${k}**: \`${v}\``);
  }
  lines.push('');
  lines.push('## Required AI Workflow');
  for (const s of docs.workflow) {
    lines.push(`${s.step}. **${s.name}**: ${s.action}`);
  }
  lines.push('');
  lines.push('## MCP Tools');
  for (const tool of docs.sections.tools) {
    lines.push(`### \`${tool.name}\``);
    lines.push(tool.description);
    lines.push('```json');
    lines.push(JSON.stringify(tool.inputSchema, null, 2));
    lines.push('```');
    lines.push('');
  }
  lines.push('## Object File Naming Conventions');
  lines.push(docs.sections.naming_conventions.rule);
  lines.push('');
  lines.push(docs.sections.naming_conventions.dynamic_extension_support);
  lines.push('');
  lines.push('| Filename | ClassName | Role |');
  lines.push('| --- | --- | --- |');
  for (const ex of docs.sections.naming_conventions.examples) {
    lines.push(`| \`${ex.filename}\` | \`${ex.className}\` | ${ex.defaultRole} |`);
  }
  lines.push('');
  lines.push('## Complete Object JSON Format');
  lines.push('```json');
  lines.push(JSON.stringify(docs.sections.object_schema.template, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## Property Data Types');
  lines.push('| Type | XML Element | Example | Notes |');
  lines.push('| --- | --- | --- | --- |');
  for (const dt of docs.sections.data_types) {
    lines.push(`| ${dt.type} | \`${dt.xmlTag}\` | \`${JSON.stringify(dt.example)}\` | ${dt.notes || ''} |`);
  }
  lines.push('');
  lines.push('## Hierarchy Rules');
  for (const r of docs.sections.hierarchy_rules) {
    lines.push(`- ${r}`);
  }
  lines.push('');
  lines.push('## Complete Game Example (Coin Collector Arena)');
  lines.push('```json');
  lines.push(JSON.stringify(docs.sections.examples.complete_game_sequence, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## Error Handling & Troubleshooting');
  for (const e of docs.sections.errors) {
    lines.push(`- **${e.code}**: ${e.cause} *Fix:* ${e.fix}`);
  }
  lines.push('');
  lines.push('## Pre-Compilation Checklist');
  for (const c of docs.sections.checklist_before_compile) {
    lines.push(`- [ ] ${c}`);
  }
  return lines.join('\n');
}

function getDocsHtml(baseUrl = 'http://localhost:3000') {
  const docs = getDocsJson(baseUrl);

  const toolsHtml = docs.sections.tools
    .map(
      (t) => `
      <section class="card" id="tool-${escapeXml(t.name)}">
        <h3><code>${escapeXml(t.name)}</code></h3>
        <p>${escapeXml(t.description)}</p>
        <pre><code>${escapeXml(JSON.stringify(t.inputSchema, null, 2))}</code></pre>
      </section>`
    )
    .join('\n');

  const dtRows = docs.sections.data_types
    .map(
      (dt) => `
      <tr>
        <td><strong>${escapeXml(dt.type)}</strong></td>
        <td><code>${escapeXml(dt.xmlTag)}</code></td>
        <td><code>${escapeXml(JSON.stringify(dt.example))}</code></td>
        <td>${escapeXml(dt.notes || '')}</td>
      </tr>`
    )
    .join('\n');

  const namingRows = docs.sections.naming_conventions.examples
    .map(
      (ex) => `
      <tr>
        <td><code>${escapeXml(ex.filename)}</code></td>
        <td><code>${escapeXml(ex.className)}</code></td>
        <td>${escapeXml(ex.defaultRole)}</td>
      </tr>`
    )
    .join('\n');

  const workflowHtml = docs.workflow
    .map((s) => `<li><strong>${escapeXml(s.name)}:</strong> ${escapeXml(s.action)}</li>`)
    .join('\n');

  const rulesHtml = docs.sections.hierarchy_rules
    .map((r) => `<li>${escapeXml(r)}</li>`)
    .join('\n');

  const errorRows = docs.sections.errors
    .map(
      (e) => `
      <tr>
        <td><code>${escapeXml(e.code)}</code></td>
        <td>${escapeXml(e.cause)}</td>
        <td>${escapeXml(e.fix)}</td>
      </tr>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeXml(docs.title)}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "DM Sans", system-ui, -apple-system, sans-serif; background: #0b0e14; color: #e8edf5; line-height: 1.6; }
    header { padding: 28px 32px; border-bottom: 1px solid #1f2736; background: #111620; }
    header h1 { margin: 0 0 8px; font-size: 24px; }
    header p { margin: 0; color: #98a4b8; max-width: 820px; }
    .links { margin-top: 14px; display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; }
    .links a { color: #60a5fa; text-decoration: none; }
    .links a:hover { text-decoration: underline; }
    main { max-width: 1080px; margin: 0 auto; padding: 32px; }
    h2 { margin: 40px 0 14px; font-size: 18px; border-bottom: 1px solid #1f2736; padding-bottom: 8px; }
    h3 { margin: 0 0 8px; font-size: 15px; }
    .notice { background: #161c28; border: 1px solid #2d374b; border-radius: 8px; padding: 14px 16px; font-size: 14px; color: #dbeafe; }
    .card { background: #111620; border: 1px solid #1f2736; border-radius: 8px; padding: 16px 18px; margin-bottom: 14px; }
    pre { background: #0b0e14; border: 1px solid #1f2736; border-radius: 6px; padding: 12px; overflow-x: auto; font-size: 12px; margin: 10px 0 0; }
    code { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 0.9em; color: #93c5fd; }
    pre code { color: #e2e8f0; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; background: #111620; border: 1px solid #1f2736; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #1f2736; vertical-align: top; }
    th { color: #98a4b8; font-weight: 600; background: #161c28; }
    ol, ul { padding-left: 20px; }
    li { margin-bottom: 6px; color: #cbd5e1; }
  </style>
</head>
<body>
  <header>
    <h1>${escapeXml(docs.title)}</h1>
    <p>Machine-readable and human-readable specification for constructing, validating, and compiling genuine Roblox Studio <code>.rbxlx</code> place files through MCP tools.</p>
    <div class="links">
      <a href="/">Open Studio Interface</a>
      <a href="/mcp-docs.json">JSON Specification (/mcp-docs.json)</a>
      <a href="/mcp-docs.md">Markdown Specification (/mcp-docs.md)</a>
    </div>
  </header>
  <main>
    <div class="notice"><strong>Read First:</strong> ${escapeXml(docs.important_instruction_for_ai)}</div>

    <h2>Endpoints</h2>
    <table>
      <tr><th>Endpoint</th><th>URL / Command</th></tr>
      ${Object.entries(docs.endpoints)
        .map(([k, v]) => `<tr><td><code>${escapeXml(k)}</code></td><td><code>${escapeXml(v)}</code></td></tr>`)
        .join('')}
    </table>

    <h2>Required AI Workflow</h2>
    <ol>${workflowHtml}</ol>

    <h2>MCP Tools Reference</h2>
    ${toolsHtml}

    <h2>Object File Naming Conventions</h2>
    <p>${escapeXml(docs.sections.naming_conventions.rule)} ${escapeXml(docs.sections.naming_conventions.dynamic_extension_support)}</p>
    <table>
      <tr><th>Filename</th><th>ClassName</th><th>Role</th></tr>
      ${namingRows}
    </table>

    <h2>Complete Object JSON Format</h2>
    <pre><code>${escapeXml(JSON.stringify(docs.sections.object_schema.template, null, 2))}</code></pre>

    <h2>Property Data Types</h2>
    <table>
      <tr><th>Type</th><th>XML Tag</th><th>Example</th><th>Notes</th></tr>
      ${dtRows}
    </table>

    <h2>Parent, Child &amp; Hierarchy Rules</h2>
    <ul>${rulesHtml}</ul>

    <h2>Complete Game Example</h2>
    <pre><code>${escapeXml(JSON.stringify(docs.sections.examples.complete_game_sequence, null, 2))}</code></pre>

    <h2>Error Handling &amp; Troubleshooting</h2>
    <table>
      <tr><th>Code</th><th>Cause</th><th>Fix</th></tr>
      ${errorRows}
    </table>
  </main>
</body>
</html>`;
}

module.exports = {
  getDocsJson,
  getDocsMarkdown,
  getDocsHtml,
};
