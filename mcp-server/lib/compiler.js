'use strict';

const fs = require('fs');
const crypto = require('crypto');
const {
  CORE_SERVICES,
  STARTER_PLAYER_SUBSERVICES,
  BASE_PART_CLASSES,
  SCRIPT_CLASSES,
  ALL_SERVICES,
} = require('./constants');
const { escapeXml, generateReferent, generateUniqueId, indent, sanitizeXmlText } = require('./xmlUtils');
const {
  serializeProperty,
  parseCFrame,
  encodeTagsBinary,
  encodeAttributesBinary,
  extractRefTarget,
} = require('./typeSerializers');
const { buildLookupIndex, resolveObjectRef, validateProject } = require('./validator');
const { validateRobloxXml, validateRobloxXmlFile } = require('./xmlValidator');

/**
 * Builds a complete hierarchical tree structure from flat project objects,
 * resolving parent-child links regardless of file arrival order.
 */
function buildProjectTree(objects) {
  const index = buildLookupIndex(objects);
  const serviceNodes = new Map();
  const serviceOverrides = new Map();

  for (const svc of CORE_SERVICES) {
    serviceNodes.set(svc, {
      id: `service_${svc}`,
      Name: svc,
      ClassName: svc,
      isService: true,
      Parent: 'DataModel',
      Properties: {},
      Attributes: {},
      Tags: [],
      children: [],
    });
  }

  // Ensure StarterPlayer subservices exist
  const starterPlayer = serviceNodes.get('StarterPlayer');
  for (const sub of STARTER_PLAYER_SUBSERVICES) {
    const subNode = {
      id: `service_${sub}`,
      Name: sub,
      ClassName: sub,
      isService: true,
      Parent: 'StarterPlayer',
      Properties: {},
      Attributes: {},
      Tags: [],
      children: [],
    };
    serviceNodes.set(sub, subNode);
    starterPlayer.children.push(subNode);
  }

  // Map every project object to a tree node
  const nodeMap = new Map();
  for (const obj of objects) {
    if (!obj || !obj.id) continue;
    // Allow explicit service definitions (e.g. Lighting.lighting) to merge properties onto the canonical service node
    if (ALL_SERVICES.has(obj.ClassName) && serviceNodes.has(obj.ClassName)) {
      const svcNode = serviceNodes.get(obj.ClassName);
      svcNode.Properties = { ...svcNode.Properties, ...(obj.Properties || {}) };
      svcNode.Attributes = { ...svcNode.Attributes, ...(obj.Attributes || {}) };
      svcNode.Tags = Array.from(new Set([...(svcNode.Tags || []), ...(obj.Tags || [])]));
      svcNode.sourceObjectId = obj.id;
      svcNode.filename = obj.filename;
      serviceOverrides.set(obj.id, svcNode);
      nodeMap.set(obj.id, svcNode);
      continue;
    }

    nodeMap.set(obj.id, {
      ...obj,
      isService: false,
      children: [],
    });
  }

  const orphans = [];

  for (const obj of objects) {
    if (!obj || !obj.id || serviceOverrides.has(obj.id)) continue;
    const node = nodeMap.get(obj.id);
    if (!node) continue;
    const parentRes = resolveObjectRef(obj.Parent, index);

    if (!parentRes) {
      // Unresolved parent falls back to orphans list (and Workspace during XML emit)
      orphans.push(node);
      continue;
    }

    if (parentRes.kind === 'service' && serviceNodes.has(parentRes.target)) {
      serviceNodes.get(parentRes.target).children.push(node);
    } else if (parentRes.kind === 'object' && nodeMap.has(parentRes.target.id)) {
      const targetNode = nodeMap.get(parentRes.target.id);
      if (targetNode.id !== node.id) {
        targetNode.children.push(node);
      } else {
        orphans.push(node);
      }
    } else if (parentRes.kind === 'root') {
      serviceNodes.get('Workspace').children.push(node);
    } else {
      orphans.push(node);
    }
  }

  // Sort children cleanly (Folders/Models first, then alphabetically) with cycle guard
  function sortTree(node, visited) {
    if (!node || visited.has(node)) return;
    visited.add(node);
    node.children.sort((a, b) => {
      if (a.isService !== b.isService) return a.isService ? -1 : 1;
      const classCmp = String(a.ClassName).localeCompare(String(b.ClassName));
      if (classCmp !== 0 && ['Folder', 'Model'].includes(a.ClassName) !== ['Folder', 'Model'].includes(b.ClassName)) {
        return ['Folder', 'Model'].includes(a.ClassName) ? -1 : 1;
      }
      return String(a.Name).localeCompare(String(b.Name));
    });
    for (const child of node.children) {
      sortTree(child, visited);
    }
  }

  const rootServices = CORE_SERVICES.map((svc) => serviceNodes.get(svc));
  const sortVisited = new Set();
  for (const svc of rootServices) {
    sortTree(svc, sortVisited);
  }

  return {
    root: {
      id: 'DataModel',
      Name: 'DataModel',
      ClassName: 'DataModel',
      isService: true,
      children: rootServices,
    },
    services: rootServices,
    orphans,
    index,
    nodeMap,
  };
}

function preparePreparedTree(projectMeta, objects, options = {}) {
  const strict = options.strict !== false;
  const validation = validateProject(objects);

  // Check for fatal circular parent errors or strict mode errors
  const fatalErrors = validation.issues.filter(
    (i) => i.severity === 'error' && (i.category === 'circular_parent' || i.category === 'duplicate_id')
  );
  if (fatalErrors.length > 0 || (strict && !validation.valid)) {
    const err = new Error(
      `Compilation blocked by ${strict ? validation.errorCount : fatalErrors.length} error(s). Run project_validate for details.`
    );
    err.validation = {
      ...validation,
      issues: validation.issues.slice(0, 100),
    };
    err.statusCode = 422;
    throw err;
  }

  const tree = buildProjectTree(objects);

  // Place any orphaned objects safely under Workspace so no object is lost
  const workspaceNode = tree.services.find((s) => s.ClassName === 'Workspace');
  if (workspaceNode && tree.orphans.length > 0) {
    for (const orphan of tree.orphans) {
      workspaceNode.children.push(orphan);
    }
  }

  // Ensure Workspace contains a default Camera if user did not supply one
  if (workspaceNode && !workspaceNode.children.some((c) => c.ClassName === 'Camera')) {
    const camNode = {
      id: 'default_workspace_camera',
      Name: 'Camera',
      ClassName: 'Camera',
      isService: false,
      Parent: 'Workspace',
      Properties: {
        CFrame: [0, 18, 36, -22, 0, 0],
        Focus: [0, 4, 0],
        FieldOfView: 70,
        CameraType: 'Fixed',
      },
      Attributes: {},
      Tags: [],
      children: [],
    };
    workspaceNode.children.unshift(camNode);
    workspaceNode.Properties = {
      ...workspaceNode.Properties,
      CurrentCamera: { $ref: camNode.id },
    };
  }

  // Assign unique referents to every node in the tree (iterative DFS with cycle guard)
  const referentMap = new Map();
  const refVisited = new Set();
  let totalItems = 0;

  for (let s = 0; s < tree.services.length; s++) {
    const stack = [tree.services[s]];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || refVisited.has(node)) continue;
      refVisited.add(node);
      totalItems++;
      const ref = generateReferent(`${projectMeta.id}:${node.id}`);
      referentMap.set(node.id, ref);
      if (node.sourceObjectId) {
        referentMap.set(node.sourceObjectId, ref);
      }
      const children = node.children || [];
      for (let c = children.length - 1; c >= 0; c--) {
        stack.push(children[c]);
      }
    }
  }

  const refResolver = (target) => {
    if (!target) return null;
    if (referentMap.has(target)) return referentMap.get(target);
    const res = resolveObjectRef(target, tree.index);
    if (!res) return null;
    if (res.kind === 'object') return referentMap.get(res.target.id) || null;
    if (res.kind === 'service') return referentMap.get(`service_${res.target}`) || null;
    return null;
  };

  return { tree, validation, referentMap, refResolver, totalItems };
}

function buildItemOpenAndPropertiesXml(node, depth, referentMap, refResolver) {
  const pad = indent(depth);
  const propPad = indent(depth + 1);
  const className = node.ClassName || 'Folder';
  const referent = referentMap.get(node.id) || generateReferent(node.id);
  const uniqueId = generateUniqueId(node.id);

  const lines = [];
  lines.push(`${pad}<Item class="${escapeXml(className)}" referent="${escapeXml(referent)}">`);
  lines.push(`${propPad}<Properties>`);

  // Standard Name property
  lines.push(`${propPad}\t<string name="Name">${escapeXml(sanitizeXmlText(node.Name))}</string>`);

  const props = { ...(node.Properties || {}) };

  // Merge explicit ObjectReferences into serialized properties
  if (node.ObjectReferences && typeof node.ObjectReferences === 'object') {
    for (const [k, v] of Object.entries(node.ObjectReferences)) {
      if (props[k] === undefined) {
        props[k] = { $ref: extractRefTarget(v) };
      }
    }
  }

  // BasePart: Roblox Studio stores world placement inside <CoordinateFrame name="CFrame">
  if (BASE_PART_CLASSES.has(className)) {
    if (props.CFrame === undefined && (props.Position !== undefined || props.Orientation !== undefined || props.Rotation !== undefined)) {
      const pos = props.Position || [0, 0, 0];
      const orient = props.Orientation || props.Rotation || [0, 0, 0];
      props.CFrame = {
        position: pos,
        orientation: typeof orient === 'number' ? [0, orient, 0] : orient,
      };
      delete props.Position;
      delete props.Orientation;
      delete props.Rotation;
    } else if (props.CFrame !== undefined) {
      delete props.Position;
      delete props.Orientation;
      delete props.Rotation;
    } else {
      props.CFrame = parseCFrame([0, 0, 0]);
    }

    if (props.Size === undefined) props.Size = [4, 1, 2];
    if (props.Anchored === undefined && className === 'SpawnLocation') props.Anchored = true;
    if (props.TopSurface === undefined) props.TopSurface = 'Smooth';
    if (props.BottomSurface === undefined) props.BottomSurface = 'Smooth';
  }

  // Script Source code (never executed on server; preserved verbatim inside ProtectedString CDATA)
  if (SCRIPT_CLASSES.has(className)) {
    const src = node.Source !== undefined ? node.Source : props.Source || '';
    delete props.Source;
    lines.push(serializeProperty('Source', src, className, depth + 2, refResolver));
  }

  // Serialize remaining properties deterministically
  const propNames = Object.keys(props).sort();
  for (const propName of propNames) {
    if (propName === 'Name') continue;
    try {
      const serialized = serializeProperty(propName, props[propName], className, depth + 2, refResolver);
      if (serialized) {
        lines.push(serialized);
      }
    } catch (propErr) {
      throw new Error(
        `Failed to serialize property "${propName}" on ${className} "${node.Name}" (${node.id}): ${propErr.message}`
      );
    }
  }

  // Serialize Attributes (genuine AttributesSerialize binary format)
  try {
    const attrBase64 = encodeAttributesBinary(node.Attributes);
    if (attrBase64) {
      lines.push(`${propPad}\t<BinaryString name="AttributesSerialize">${attrBase64}</BinaryString>`);
    }
  } catch (attrErr) {
    throw new Error(
      `Failed to serialize Attributes on ${className} "${node.Name}" (${node.id}): ${attrErr.message}`
    );
  }

  // Serialize CollectionService Tags (null-byte separated BinaryString)
  const tagsBase64 = encodeTagsBinary(node.Tags);
  if (tagsBase64) {
    lines.push(`${propPad}\t<BinaryString name="Tags">${tagsBase64}</BinaryString>`);
  }

  // Stable UniqueId metadata
  lines.push(`${propPad}\t<UniqueId name="UniqueId">${uniqueId}</UniqueId>`);
  lines.push(`${propPad}</Properties>`);

  return lines.join('\n') + '\n';
}

/**
 * Emits a single <Item> XML block and recursively serializes its children (in-memory).
 */
function serializeItemNode(node, depth, referentMap, refResolver, visited = new Set()) {
  if (!node || visited.has(node)) return '';
  visited.add(node);
  const pad = indent(depth);
  const parts = [buildItemOpenAndPropertiesXml(node, depth, referentMap, refResolver)];
  for (const child of node.children || []) {
    const childXml = serializeItemNode(child, depth + 1, referentMap, refResolver, visited);
    if (childXml) parts.push(childXml);
  }
  parts.push(`${pad}</Item>\n`);
  return parts.join('');
}

/**
 * Generates an XML snippet preview for a single object (used by the Explorer XML Inspector).
 */
function previewObjectXml(obj, allObjects = []) {
  const index = buildLookupIndex(allObjects.length ? allObjects : [obj]);
  const referentMap = new Map();
  for (const item of allObjects.length ? allObjects : [obj]) {
    referentMap.set(item.id, generateReferent(item.id));
  }
  const refResolver = (target) => {
    const res = resolveObjectRef(target, index);
    if (!res) return null;
    if (res.kind === 'object') return referentMap.get(res.target.id) || null;
    if (res.kind === 'service') return generateReferent(`service_${res.target}`);
    return null;
  };
  return serializeItemNode({ ...obj, children: [] }, 0, referentMap, refResolver).trimEnd();
}

/**
 * Compiles all project objects into a complete, genuine Roblox Studio .rbxlx XML v4 string.
 * (Best for small/medium projects and direct API callers.)
 */
function compileProjectToRbxlx(projectMeta, objects, options = {}) {
  const strict = options.strict !== false;
  const { tree, validation, referentMap, refResolver, totalItems } = preparePreparedTree(
    projectMeta,
    objects,
    options
  );

  const lines = [];
  lines.push('<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">');
  lines.push('\t<External>null</External>');
  lines.push('\t<External>nil</External>');
  lines.push('\t<Meta name="ExplicitAutoJoints">true</Meta>');

  const visited = new Set();
  for (const svc of tree.services) {
    lines.push(serializeItemNode(svc, 1, referentMap, refResolver, visited));
  }

  lines.push('\t<SharedStrings></SharedStrings>');
  lines.push('</roblox>\n');

  const xml = lines.join('\n');

  // Strict self-check on generated .rbxlx XML (ensures valid tags and <token> integers)
  const xmlCheck = validateRobloxXml(xml);
  if (strict && !xmlCheck.valid) {
    const err = new Error(
      `Compiled XML failed strict verification: ${xmlCheck.errors[0] ? xmlCheck.errors[0].message : 'Invalid XML output.'}`
    );
    err.validation = xmlCheck;
    err.statusCode = 422;
    throw err;
  }

  return {
    xml,
    totalItems,
    objectCount: objects.length,
    orphanCount: tree.orphans.length,
    validation,
    xmlValidation: {
      valid: xmlCheck.valid,
      errorCount: xmlCheck.errorCount,
      warningCount: xmlCheck.warningCount,
      errors: xmlCheck.errors,
      warnings: xmlCheck.warnings,
    },
  };
}

/**
 * Constant-memory streaming compiler for large Roblox projects (16k–100k+ objects, 50MB–500MB+).
 * Writes XML straight to outputPath, hashes SHA-256 on the fly, and runs the streaming
 * validateRobloxXmlFile self-check without ever holding the full XML string or AST in RAM.
 */
async function compileProjectToRbxlxFile(projectMeta, objects, outputPath, options = {}) {
  const strict = options.strict !== false;
  const { tree, validation, referentMap, refResolver, totalItems } = preparePreparedTree(
    projectMeta,
    objects,
    options
  );

  const tmpPath = `${outputPath}.compiling.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const ws = fs.createWriteStream(tmpPath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
  const hash = crypto.createHash('sha256');
  let sizeBytes = 0;
  let chunkBuffer = [];
  let chunkBytes = 0;
  let itemsWritten = 0;

  async function flushChunk() {
    if (chunkBuffer.length === 0) return;
    const str = chunkBuffer.join('');
    chunkBuffer = [];
    chunkBytes = 0;
    const buf = Buffer.from(str, 'utf8');
    hash.update(buf);
    sizeBytes += buf.length;
    if (!ws.write(buf)) {
      await new Promise((resolve, reject) => {
        ws.once('drain', resolve);
        ws.once('error', reject);
      });
    }
  }

  async function push(str) {
    chunkBuffer.push(str);
    chunkBytes += str.length;
    if (chunkBytes >= 512 * 1024) {
      await flushChunk();
    }
  }

  try {
    await push(
      '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">\n' +
        '\t<External>null</External>\n' +
        '\t<External>nil</External>\n' +
        '\t<Meta name="ExplicitAutoJoints">true</Meta>\n'
    );

    // Iterative DFS stack so even 10,000-deep trees never hit JS call stack overflow
    const visited = new Set();
    for (let s = 0; s < tree.services.length; s++) {
      const stack = [{ node: tree.services[s], depth: 1, phase: 0 }];
      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        if (frame.phase === 0) {
          if (!frame.node || visited.has(frame.node)) {
            stack.pop();
            continue;
          }
          visited.add(frame.node);
          await push(buildItemOpenAndPropertiesXml(frame.node, frame.depth, referentMap, refResolver));
          frame.phase = 1;
          itemsWritten++;
          if (itemsWritten % 500 === 0) {
            await new Promise((resolve) => setImmediate(resolve));
          }
          const children = frame.node.children || [];
          for (let c = children.length - 1; c >= 0; c--) {
            stack.push({ node: children[c], depth: frame.depth + 1, phase: 0 });
          }
        } else {
          await push(`${indent(frame.depth)}</Item>\n`);
          stack.pop();
        }
      }
    }

    await push('\t<SharedStrings></SharedStrings>\n</roblox>\n');
    await flushChunk();

    await new Promise((resolve, reject) => {
      ws.on('finish', resolve);
      ws.on('error', reject);
      ws.end();
    });

    // Strict streaming self-check (constant memory — no DOM AST allocation!)
    const xmlCheck = await validateRobloxXmlFile(tmpPath);
    if (strict && !xmlCheck.valid) {
      try { fs.unlinkSync(tmpPath); } catch {}
      const err = new Error(
        `Compiled XML failed strict verification: ${xmlCheck.errors[0] ? xmlCheck.errors[0].message : 'Invalid XML output.'}`
      );
      err.validation = xmlCheck;
      err.statusCode = 422;
      throw err;
    }

    fs.renameSync(tmpPath, outputPath);

    return {
      filePath: outputPath,
      sizeBytes,
      sha256: hash.digest('hex'),
      totalItems,
      objectCount: objects.length,
      orphanCount: tree.orphans.length,
      validation,
      xmlValidation: {
        valid: xmlCheck.valid,
        errorCount: xmlCheck.errorCount,
        warningCount: xmlCheck.warningCount,
        errors: xmlCheck.errors,
        warnings: xmlCheck.warnings,
      },
    };
  } catch (err) {
    try { ws.destroy(); } catch {}
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

module.exports = {
  buildProjectTree,
  previewObjectXml,
  compileProjectToRbxlx,
  compileProjectToRbxlxFile,
};
