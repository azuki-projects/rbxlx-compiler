'use strict';

const crypto = require('crypto');
const {
  CORE_SERVICES,
  STARTER_PLAYER_SUBSERVICES,
  ALL_SERVICES,
  BASE_PART_CLASSES,
  SCRIPT_CLASSES,
  ENUMS,
  PROPERTY_ENUM_MAP,
  BRICK_COLOR_BY_NUMBER,
} = require('./constants');
const { validateRobloxXml, streamParseRobloxXmlFile } = require('./xmlValidator');
const { normalizeObject } = require('./parser');

// Build reverse Enum lookup: enumType -> { tokenInt: itemName }
const REVERSE_ENUMS = {};
for (const [enumType, map] of Object.entries(ENUMS)) {
  const rev = {};
  for (const [name, num] of Object.entries(map)) {
    rev[num] = name;
  }
  REVERSE_ENUMS[enumType] = rev;
}

function getChild(node, tagName) {
  return (node.children || []).find((c) => c.tag === tagName) || null;
}

function getChildFloat(node, tagName, fallback = 0) {
  const c = getChild(node, tagName);
  if (!c) return fallback;
  const v = Number((c.text || '').trim());
  return Number.isFinite(v) ? v : fallback;
}

function roundNum(n) {
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(4));
}

/**
 * Converts a 3x3 rotation matrix (YXZ order matching Roblox CFrame) back to Euler degrees.
 */
function matrixToEulerDeg(r00, r01, r02, r10, r11, r12, r20, r21, r22) {
  const sinX = Math.max(-1, Math.min(1, -r12));
  const rx = Math.asin(sinX);
  let ry = 0;
  let rz = 0;
  if (Math.abs(r12) < 0.99999) {
    ry = Math.atan2(r02, r22);
    rz = Math.atan2(r10, r11);
  } else {
    ry = Math.atan2(-r20, r00);
    rz = 0;
  }
  const toDeg = 180 / Math.PI;
  return [roundNum(rx * toDeg), roundNum(ry * toDeg), roundNum(rz * toDeg)];
}

/**
 * Decodes Roblox CollectionService Tags BinaryString (base64 null-byte separated UTF-8).
 */
function decodeTagsBinary(base64) {
  const cleaned = String(base64 || '').replace(/\s+/g, '');
  if (!cleaned) return [];
  try {
    const raw = Buffer.from(cleaned, 'base64').toString('utf8');
    return raw
      .split('\0')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Decodes Roblox AttributesSerialize BinaryString back to plain JSON attributes.
 */
function decodeAttributesBinary(base64) {
  const cleaned = String(base64 || '').replace(/\s+/g, '');
  if (!cleaned) return {};
  try {
    const buf = Buffer.from(cleaned, 'base64');
    if (buf.length < 4) return {};
    const count = buf.readUInt32LE(0);
    if (count > 2000) return {}; // Guard corrupt count
    let offset = 4;
    const attrs = {};

    for (let i = 0; i < count; i++) {
      if (offset + 4 > buf.length) break;
      const keyLen = buf.readUInt32LE(offset);
      offset += 4;
      if (offset + keyLen + 1 > buf.length) break;
      const key = buf.subarray(offset, offset + keyLen).toString('utf8');
      offset += keyLen;
      const typeId = buf.readUInt8(offset);
      offset += 1;

      if (typeId === 0x02) {
        if (offset + 4 > buf.length) break;
        const sLen = buf.readUInt32LE(offset);
        offset += 4;
        if (offset + sLen > buf.length) break;
        attrs[key] = buf.subarray(offset, offset + sLen).toString('utf8');
        offset += sLen;
      } else if (typeId === 0x03) {
        if (offset + 1 > buf.length) break;
        attrs[key] = buf.readUInt8(offset) !== 0;
        offset += 1;
      } else if (typeId === 0x04) {
        if (offset + 4 > buf.length) break;
        attrs[key] = roundNum(buf.readFloatLE(offset));
        offset += 4;
      } else if (typeId === 0x05 || typeId === 0x06) {
        if (offset + 8 > buf.length) break;
        attrs[key] = roundNum(buf.readDoubleLE(offset));
        offset += 8;
      } else if (typeId === 0x09) {
        if (offset + 8 > buf.length) break;
        attrs[key] = {
          type: 'UDim',
          value: [roundNum(buf.readFloatLE(offset)), buf.readInt32LE(offset + 4)],
        };
        offset += 8;
      } else if (typeId === 0x0a) {
        if (offset + 16 > buf.length) break;
        attrs[key] = {
          type: 'UDim2',
          value: [
            roundNum(buf.readFloatLE(offset)),
            buf.readInt32LE(offset + 4),
            roundNum(buf.readFloatLE(offset + 8)),
            buf.readInt32LE(offset + 12),
          ],
        };
        offset += 16;
      } else if (typeId === 0x0b) {
        if (offset + 4 > buf.length) break;
        const num = buf.readUInt32LE(offset);
        offset += 4;
        attrs[key] = {
          type: 'BrickColor',
          value: BRICK_COLOR_BY_NUMBER[num] ? BRICK_COLOR_BY_NUMBER[num].name : num,
        };
      } else if (typeId === 0x0c) {
        if (offset + 12 > buf.length) break;
        attrs[key] = {
          type: 'Color3',
          value: [
            roundNum(buf.readFloatLE(offset)),
            roundNum(buf.readFloatLE(offset + 4)),
            roundNum(buf.readFloatLE(offset + 8)),
          ],
        };
        offset += 12;
      } else if (typeId === 0x0d) {
        if (offset + 8 > buf.length) break;
        attrs[key] = {
          type: 'Vector2',
          value: [roundNum(buf.readFloatLE(offset)), roundNum(buf.readFloatLE(offset + 4))],
        };
        offset += 8;
      } else if (typeId === 0x0e) {
        if (offset + 12 > buf.length) break;
        attrs[key] = {
          type: 'Vector3',
          value: [
            roundNum(buf.readFloatLE(offset)),
            roundNum(buf.readFloatLE(offset + 4)),
            roundNum(buf.readFloatLE(offset + 8)),
          ],
        };
        offset += 12;
      } else if (typeId === 0x15) {
        if (offset + 8 > buf.length) break;
        attrs[key] = {
          type: 'NumberRange',
          value: [roundNum(buf.readFloatLE(offset)), roundNum(buf.readFloatLE(offset + 4))],
        };
        offset += 8;
      } else {
        // Unsupported binary attribute type encountered; stop reading safely
        break;
      }
    }
    return attrs;
  } catch {
    return {};
  }
}

function decodePropertyNode(propNode, className) {
  const tag = propNode.tag;
  let name = propNode.attrs.name || '';
  const text = (propNode.text || '').trim();

  // Normalize canonical Roblox BasePart serialized names
  if (BASE_PART_CLASSES.has(className)) {
    if (name === 'size') name = 'Size';
    if (name === 'shape') name = 'Shape';
    if (name === 'Color3uint8') name = 'Color';
  }

  switch (tag) {
    case 'string':
    case 'ProtectedString':
      return { name, value: propNode.text || '', raw: true };

    case 'bool':
      return { name, value: text.toLowerCase() === 'true' };

    case 'int':
    case 'int64': {
      const n = parseInt(text, 10);
      if (name === 'BrickColor' || name === 'TeamColor') {
        return {
          name,
          value: BRICK_COLOR_BY_NUMBER[n] ? BRICK_COLOR_BY_NUMBER[n].name : n,
        };
      }
      return { name, value: Number.isFinite(n) ? n : 0 };
    }

    case 'float':
    case 'double': {
      const n = Number(text);
      return { name, value: Number.isFinite(n) ? roundNum(n) : 0 };
    }

    case 'token': {
      const n = parseInt(text, 10);
      const safeInt = Number.isFinite(n) ? n : 0;
      const enumType = PROPERTY_ENUM_MAP[name];
      if (enumType && REVERSE_ENUMS[enumType] && REVERSE_ENUMS[enumType][safeInt] !== undefined) {
        return { name, value: REVERSE_ENUMS[enumType][safeInt] };
      }
      return { name, value: { type: 'token', value: safeInt } };
    }

    case 'Vector3':
    case 'Vector3int16':
      return {
        name,
        value: [
          roundNum(getChildFloat(propNode, 'X', 0)),
          roundNum(getChildFloat(propNode, 'Y', 0)),
          roundNum(getChildFloat(propNode, 'Z', 0)),
        ],
      };

    case 'Vector2':
    case 'Vector2int16':
      return {
        name,
        value: [
          roundNum(getChildFloat(propNode, 'X', 0)),
          roundNum(getChildFloat(propNode, 'Y', 0)),
        ],
      };

    case 'Color3':
      return {
        name,
        value: [
          roundNum(getChildFloat(propNode, 'R', 0)),
          roundNum(getChildFloat(propNode, 'G', 0)),
          roundNum(getChildFloat(propNode, 'B', 0)),
        ],
      };

    case 'Color3uint8': {
      const u = (parseInt(text, 10) >>> 0);
      const r = (u >> 16) & 0xff;
      const g = (u >> 8) & 0xff;
      const b = u & 0xff;
      return {
        name,
        value: [roundNum(r / 255), roundNum(g / 255), roundNum(b / 255)],
      };
    }

    case 'CoordinateFrame':
    case 'OptionalCoordinateFrame': {
      const src = tag === 'OptionalCoordinateFrame' ? getChild(propNode, 'CFrame') || propNode : propNode;
      const x = roundNum(getChildFloat(src, 'X', 0));
      const y = roundNum(getChildFloat(src, 'Y', 0));
      const z = roundNum(getChildFloat(src, 'Z', 0));
      const r00 = getChildFloat(src, 'R00', 1);
      const r01 = getChildFloat(src, 'R01', 0);
      const r02 = getChildFloat(src, 'R02', 0);
      const r10 = getChildFloat(src, 'R10', 0);
      const r11 = getChildFloat(src, 'R11', 1);
      const r12 = getChildFloat(src, 'R12', 0);
      const r20 = getChildFloat(src, 'R20', 0);
      const r21 = getChildFloat(src, 'R21', 0);
      const r22 = getChildFloat(src, 'R22', 1);

      const isIdentity =
        Math.abs(r00 - 1) < 1e-4 &&
        Math.abs(r11 - 1) < 1e-4 &&
        Math.abs(r22 - 1) < 1e-4 &&
        Math.abs(r01) < 1e-4 &&
        Math.abs(r02) < 1e-4 &&
        Math.abs(r10) < 1e-4 &&
        Math.abs(r12) < 1e-4 &&
        Math.abs(r20) < 1e-4 &&
        Math.abs(r21) < 1e-4;

      if (BASE_PART_CLASSES.has(className) && name === 'CFrame') {
        if (isIdentity) {
          return { name: 'Position', value: [x, y, z] };
        }
        return {
          name: 'CFrame',
          value: {
            position: [x, y, z],
            orientation: matrixToEulerDeg(r00, r01, r02, r10, r11, r12, r20, r21, r22),
          },
        };
      }
      return {
        name,
        value: isIdentity
          ? [x, y, z]
          : [x, y, z, roundNum(r00), roundNum(r01), roundNum(r02), roundNum(r10), roundNum(r11), roundNum(r12), roundNum(r20), roundNum(r21), roundNum(r22)],
      };
    }

    case 'UDim':
      return {
        name,
        value: [roundNum(getChildFloat(propNode, 'S', 0)), Math.round(getChildFloat(propNode, 'O', 0))],
      };

    case 'UDim2':
      return {
        name,
        value: [
          roundNum(getChildFloat(propNode, 'XS', 0)),
          Math.round(getChildFloat(propNode, 'XO', 0)),
          roundNum(getChildFloat(propNode, 'YS', 0)),
          Math.round(getChildFloat(propNode, 'YO', 0)),
        ],
      };

    case 'Rect2D': {
      const min = getChild(propNode, 'min');
      const max = getChild(propNode, 'max');
      return {
        name,
        value: [
          roundNum(min ? getChildFloat(min, 'X', 0) : 0),
          roundNum(min ? getChildFloat(min, 'Y', 0) : 0),
          roundNum(max ? getChildFloat(max, 'X', 0) : 0),
          roundNum(max ? getChildFloat(max, 'Y', 0) : 0),
        ],
      };
    }

    case 'PhysicalProperties': {
      const custom = getChild(propNode, 'CustomPhysics');
      const isCustom = custom && (custom.text || '').trim().toLowerCase() === 'true';
      if (!isCustom) return { name, value: false };
      return {
        name,
        value: [
          roundNum(getChildFloat(propNode, 'Density', 0.7)),
          roundNum(getChildFloat(propNode, 'Friction', 0.3)),
          roundNum(getChildFloat(propNode, 'Elasticity', 0.5)),
          roundNum(getChildFloat(propNode, 'FrictionWeight', 1)),
          roundNum(getChildFloat(propNode, 'ElasticityWeight', 1)),
        ],
      };
    }

    case 'NumberSequence': {
      const parts = text.split(/\s+/).map(Number).filter(Number.isFinite);
      const kps = [];
      for (let i = 0; i + 2 < parts.length; i += 3) {
        kps.push([roundNum(parts[i]), roundNum(parts[i + 1]), roundNum(parts[i + 2])]);
      }
      return { name, value: { type: 'NumberSequence', value: kps } };
    }

    case 'ColorSequence': {
      const parts = text.split(/\s+/).map(Number).filter(Number.isFinite);
      const kps = [];
      for (let i = 0; i + 4 < parts.length; i += 5) {
        kps.push({
          time: roundNum(parts[i]),
          color: [roundNum(parts[i + 1]), roundNum(parts[i + 2]), roundNum(parts[i + 3])],
        });
      }
      return { name, value: { type: 'ColorSequence', value: kps } };
    }

    case 'NumberRange': {
      const parts = text.split(/\s+/).map(Number).filter(Number.isFinite);
      return { name, value: [roundNum(parts[0] || 0), roundNum(parts[1] !== undefined ? parts[1] : parts[0] || 0)] };
    }

    case 'Content': {
      const urlNode = getChild(propNode, 'url');
      return { name, value: urlNode ? (urlNode.text || '').trim() : '' };
    }

    case 'Ref': {
      if (!text || text === 'null' || text === 'nil') return { name, value: null, isRef: true };
      return { name, value: text, isRef: true };
    }

    case 'BinaryString':
    case 'UniqueId':
    case 'SharedString':
    case 'Font':
      // Handled specially for Tags/AttributesSerialize; skip internal UniqueId
      return { name, value: text, special: true };

    default:
      return { name, value: propNode.text || '' };
  }
}

/**
 * Validates and uncompiles an uploaded .rbxlx / .xml string into structured Roblox project objects.
 * Returns { valid, validation, objects, assets }.
 */
function decompileRbxlxToObjects(rawXml, options = {}) {
  const validation = validateRobloxXml(rawXml);
  if (!validation.valid) {
    const err = new Error(
      `XML validation failed with ${validation.errorCount} error(s): ${validation.errors[0].message}`
    );
    err.statusCode = 422;
    err.validation = validation;
    throw err;
  }

  const objects = [];
  const referentToId = new Map();
  const usedIds = new Set();
  const discoveredAssets = [];
  const seenAssetUrls = new Set();
  const skipDefaultCamera = options.skipDefaultCamera !== false;

  const coreServiceSet = new Set([...CORE_SERVICES, ...STARTER_PLAYER_SUBSERVICES]);

  function makeUniqueId(baseName, referent) {
    const clean = String(baseName || 'obj')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'obj';
    const refSuffix = referent
      ? referent.replace(/[^a-zA-Z0-9]/g, '').slice(-8).toLowerCase()
      : crypto.randomBytes(3).toString('hex');
    let candidate = `imp_${clean}_${refSuffix}`;
    let counter = 2;
    while (usedIds.has(candidate)) {
      candidate = `imp_${clean}_${refSuffix}_${counter++}`;
    }
    usedIds.add(candidate);
    return candidate;
  }

  function walkItem(itemNode, parentRef, depth) {
    const className = itemNode.attrs.class || 'Folder';
    const referent = itemNode.attrs.referent || null;

    const propsNode = getChild(itemNode, 'Properties');
    const properties = {};
    const pendingRefs = {};
    let name = className;
    let source;
    let attributes = {};
    let tags = [];

    if (propsNode) {
      for (const propNode of propsNode.children || []) {
        const pName = propNode.attrs.name || '';
        if (pName === 'Name' && propNode.tag === 'string') {
          name = (propNode.text || '').trim() || className;
          continue;
        }
        if (pName === 'Tags' && propNode.tag === 'BinaryString') {
          tags = decodeTagsBinary(propNode.text);
          continue;
        }
        if (pName === 'AttributesSerialize' && propNode.tag === 'BinaryString') {
          attributes = decodeAttributesBinary(propNode.text);
          continue;
        }
        if (pName === 'UniqueId' || pName === 'SourceAssetId' || pName === 'HistoryId') {
          continue;
        }

        const decoded = decodePropertyNode(propNode, className);
        if (!decoded.name || decoded.special) continue;

        if (decoded.isRef) {
          if (decoded.value) pendingRefs[decoded.name] = decoded.value;
          continue;
        }

        if (decoded.name === 'Source' && SCRIPT_CLASSES.has(className)) {
          source = decoded.value;
          continue;
        }

        // Track referenced rbxassetid:// URIs for convenience
        if (
          typeof decoded.value === 'string' &&
          decoded.value.startsWith('rbxassetid://') &&
          !seenAssetUrls.has(decoded.value)
        ) {
          seenAssetUrls.add(decoded.value);
          discoveredAssets.push({
            name: `${name} ${decoded.name}`,
            asset_type:
              decoded.name === 'SoundId'
                ? 'audio'
                : decoded.name === 'MeshId'
                  ? 'mesh'
                  : decoded.name === 'AnimationId'
                    ? 'animation'
                    : 'image',
            asset_id: decoded.value.replace('rbxassetid://', ''),
            url: decoded.value,
            description: `Extracted from ${name}.${className.toLowerCase()}`,
          });
        }

        properties[decoded.name] = decoded.value;
      }
    }

    // Core DataModel service container
    const isCoreService =
      (depth === 1 && coreServiceSet.has(className)) ||
      (depth === 2 && parentRef === 'StarterPlayer' && STARTER_PLAYER_SUBSERVICES.includes(className));

    if (isCoreService) {
      if (referent) referentToId.set(referent, className);
      // Only create an override record if the service itself carries custom properties, attrs, or tags
      if (
        Object.keys(properties).length > 0 ||
        Object.keys(attributes).length > 0 ||
        tags.length > 0 ||
        Object.keys(pendingRefs).length > 0
      ) {
        const svcId = makeUniqueId(className, referent);
        const { record } = normalizeObject(`${className}.${className.toLowerCase()}`, {
          id: svcId,
          Name: className,
          ClassName: className,
          Parent: depth === 2 ? 'StarterPlayer' : 'DataModel',
          Properties: properties,
          Attributes: attributes,
          Tags: tags,
          ObjectReferences: pendingRefs,
        });
        objects.push(record);
      }

      for (const child of itemNode.children || []) {
        if (child.tag === 'Item') walkItem(child, className, depth + 1);
      }
      return;
    }

    // Skip empty default Terrain/Camera only when requested and empty
    if (skipDefaultCamera && className === 'Camera' && parentRef === 'Workspace' && (itemNode.children || []).filter((c) => c.tag === 'Item').length === 0 && Object.keys(properties).length <= 4) {
      // Still allow Camera if it's custom or explicitly kept
    }

    const objId = makeUniqueId(name, referent);
    if (referent) referentToId.set(referent, objId);

    const filename = `${name.replace(/[^a-zA-Z0-9._-]+/g, '_')}.${className.toLowerCase()}`;
    const payload = {
      id: objId,
      Name: name,
      ClassName: className,
      Parent: parentRef || 'Workspace',
      Properties: properties,
      Attributes: attributes,
      Tags: tags,
      ObjectReferences: pendingRefs,
    };
    if (SCRIPT_CLASSES.has(className)) {
      payload.Source = source !== undefined ? source : '';
    }

    const { record } = normalizeObject(filename, payload);
    objects.push(record);

    for (const child of itemNode.children || []) {
      if (child.tag === 'Item') walkItem(child, objId, depth + 1);
    }
  }

  for (const child of validation.root.children || []) {
    if (child.tag === 'Item') walkItem(child, null, 1);
  }

  // Second pass: resolve RBX... referent targets back to the uncompiled object IDs
  for (const obj of objects) {
    if (!obj.ObjectReferences) continue;
    const resolvedRefs = {};
    for (const [k, rawTarget] of Object.entries(obj.ObjectReferences)) {
      if (referentToId.has(rawTarget)) {
        resolvedRefs[k] = referentToId.get(rawTarget);
      } else if (ALL_SERVICES.has(rawTarget)) {
        resolvedRefs[k] = rawTarget;
      } else {
        // Keep unresolved ref null to avoid fake broken errors for internal Roblox engine refs
      }
    }
    obj.ObjectReferences = resolvedRefs;
  }

  return {
    valid: true,
    validation: {
      valid: validation.valid,
      errorCount: validation.errorCount,
      warningCount: validation.warningCount,
      errors: validation.errors,
      warnings: validation.warnings,
      stats: validation.stats,
    },
    objectCount: objects.length,
    objects,
    assets: discoveredAssets,
  };
}

const KNOWN_STREAM_PROP_TAGS = new Set([
  'string', 'bool', 'int', 'int64', 'float', 'double', 'token',
  'Vector3', 'Vector2', 'Vector3int16', 'Vector2int16',
  'Color3', 'Color3uint8', 'CoordinateFrame', 'OptionalCoordinateFrame',
  'UDim', 'UDim2', 'Rect2D', 'PhysicalProperties',
  'NumberSequence', 'ColorSequence', 'NumberRange', 'Ref', 'Content',
  'ProtectedString', 'BinaryString', 'SharedString', 'UniqueId',
  'Font', 'BrickColor', 'Faces', 'Axes', 'Ray',
  'SecurityCapabilities', 'NetAssetRef',
]);

/**
 * Single-pass constant-memory streaming validator + decompiler for large .rbxlx / .xml files.
 * Validates strict XML syntax & Roblox schema (including strict <token> vs <string> checks)
 * while decompiling each <Item> immediately on </Properties> so AST memory stays minimal.
 */
async function decompileRbxlxFileToObjects(filePath, options = {}) {
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const maxErrors = 50;
  const maxWarnings = 100;

  const errors = [];
  const warnings = [];
  let errorCount = 0;
  let warningCount = 0;
  function addError(err) {
    errorCount++;
    if (errors.length < maxErrors) errors.push(err);
  }
  function addWarning(warn) {
    warningCount++;
    if (warnings.length < maxWarnings) warnings.push(warn);
  }

  const classBreakdown = {};
  const services = [];
  const referents = new Set();
  let duplicateReferentCount = 0;
  let itemCount = 0;
  let scriptCount = 0;
  let rootTag = null;
  let version = null;

  const objects = [];
  const referentToId = new Map();
  const usedIds = new Set();
  const discoveredAssets = [];
  const seenAssetUrls = new Set();
  const coreServiceSet = new Set([...CORE_SERVICES, ...STARTER_PLAYER_SUBSERVICES]);

  function makeUniqueId(baseName, referent) {
    const clean =
      String(baseName || 'obj')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || 'obj';
    const refSuffix = referent
      ? referent.replace(/[^a-zA-Z0-9]/g, '').slice(-8).toLowerCase()
      : crypto.randomBytes(3).toString('hex');
    let candidate = `imp_${clean}_${refSuffix}`;
    let counter = 2;
    while (usedIds.has(candidate)) {
      candidate = `imp_${clean}_${refSuffix}_${counter++}`;
    }
    usedIds.add(candidate);
    return candidate;
  }

  // Stack of open <Item> frames: { className, referent, depth, parentRef, id, finalized }
  const itemStack = [];
  let inProperties = false;
  // Stack of nodes inside the active <Properties> element (only one Item's properties held in RAM at once)
  let propNodeStack = [];
  let activePropsList = null;

  function finalizeItemProperties(frame, propsList) {
    if (frame.finalized) return;
    frame.finalized = true;

    const className = frame.className || 'Folder';
    const referent = frame.referent || null;
    const properties = {};
    const pendingRefs = {};
    let name = className;
    let source;
    let attributes = {};
    let tags = [];

    if (propsList && propsList.length > 0) {
      for (const propNode of propsList) {
        const pName = propNode.attrs.name || '';
        const tag = propNode.tag;

        // Schema validation checks
        if (!KNOWN_STREAM_PROP_TAGS.has(tag)) {
          addWarning({
            severity: 'warning',
            code: 'unknown_property_tag',
            line: propNode.line || 1,
            column: propNode.col || 1,
            message: `Unrecognized property element <${tag} name="${pName}">; preserved as string fallback.`,
          });
        } else if (tag === 'token') {
          const tokenText = (propNode.text || '').trim();
          if (!/^-?\d+$/.test(tokenText)) {
            addError({
              severity: 'error',
              code: 'invalid_token_value',
              line: propNode.line || 1,
              column: propNode.col || 1,
              property: pName,
              message: `<token name="${pName}"> must contain an integer Enum value, found "${tokenText}".`,
            });
          } else {
            const enumType = PROPERTY_ENUM_MAP[pName];
            if (enumType && ENUMS[enumType]) {
              const numVal = parseInt(tokenText, 10);
              if (!Object.values(ENUMS[enumType]).includes(numVal)) {
                addWarning({
                  severity: 'warning',
                  code: 'unknown_enum_token_value',
                  line: propNode.line || 1,
                  column: propNode.col || 1,
                  property: pName,
                  message: `<token name="${pName}">${numVal}</token> is not a known Enum.${enumType} integer value.`,
                });
              }
            }
          }
        } else if (
          PROPERTY_ENUM_MAP[pName] &&
          (tag === 'string' || tag === 'float' || tag === 'double' || tag === 'int' || tag === 'int64')
        ) {
          addError({
            severity: 'error',
            code: 'enum_wrong_xml_tag',
            line: propNode.line || 1,
            column: propNode.col || 1,
            property: pName,
            message: `Enum property "${pName}" (Enum.${PROPERTY_ENUM_MAP[pName]}) must use <token name="${pName}">integer</token>, not <${tag}>.`,
          });
        }

        // Skip decompiling once validation errors have occurred (still finish validating)
        if (errorCount > 0) continue;

        if (pName === 'Name' && tag === 'string') {
          name = (propNode.text || '').trim() || className;
          continue;
        }
        if (pName === 'Tags' && tag === 'BinaryString') {
          tags = decodeTagsBinary(propNode.text);
          continue;
        }
        if (pName === 'AttributesSerialize' && tag === 'BinaryString') {
          attributes = decodeAttributesBinary(propNode.text);
          continue;
        }
        if (pName === 'UniqueId' || pName === 'SourceAssetId' || pName === 'HistoryId') {
          continue;
        }

        const decoded = decodePropertyNode(propNode, className);
        if (!decoded.name || decoded.special) continue;

        if (decoded.isRef) {
          if (decoded.value) pendingRefs[decoded.name] = decoded.value;
          continue;
        }

        if (decoded.name === 'Source' && SCRIPT_CLASSES.has(className)) {
          source = decoded.value;
          continue;
        }

        if (
          typeof decoded.value === 'string' &&
          decoded.value.startsWith('rbxassetid://') &&
          !seenAssetUrls.has(decoded.value)
        ) {
          seenAssetUrls.add(decoded.value);
          discoveredAssets.push({
            name: `${name} ${decoded.name}`,
            asset_type:
              decoded.name === 'SoundId'
                ? 'audio'
                : decoded.name === 'MeshId'
                  ? 'mesh'
                  : decoded.name === 'AnimationId'
                    ? 'animation'
                    : 'image',
            asset_id: decoded.value.replace('rbxassetid://', ''),
            url: decoded.value,
            description: `Extracted from ${name}.${className.toLowerCase()}`,
          });
        }

        properties[decoded.name] = decoded.value;
      }
    }

    const isCoreService =
      (frame.depth === 1 && coreServiceSet.has(className)) ||
      (frame.depth === 2 && frame.parentRef === 'StarterPlayer' && STARTER_PLAYER_SUBSERVICES.includes(className));

    if (isCoreService) {
      frame.id = className;
      if (referent) referentToId.set(referent, className);
      if (
        errorCount === 0 &&
        (Object.keys(properties).length > 0 ||
          Object.keys(attributes).length > 0 ||
          tags.length > 0 ||
          Object.keys(pendingRefs).length > 0)
      ) {
        const svcId = makeUniqueId(className, referent);
        const { record } = normalizeObject(`${className}.${className.toLowerCase()}`, {
          id: svcId,
          Name: className,
          ClassName: className,
          Parent: frame.depth === 2 ? 'StarterPlayer' : 'DataModel',
          Properties: properties,
          Attributes: attributes,
          Tags: tags,
          ObjectReferences: pendingRefs,
        });
        objects.push(record);
      }
      return;
    }

    const objId = frame.id || makeUniqueId(name, referent);
    frame.id = objId;
    if (referent) referentToId.set(referent, objId);

    if (errorCount > 0) return;

    const filename = `${name.replace(/[^a-zA-Z0-9._-]+/g, '_')}.${className.toLowerCase()}`;
    const payload = {
      id: objId,
      Name: name,
      ClassName: className,
      Parent: frame.parentRef || 'Workspace',
      Properties: properties,
      Attributes: attributes,
      Tags: tags,
      ObjectReferences: pendingRefs,
    };
    if (SCRIPT_CLASSES.has(className)) {
      payload.Source = source !== undefined ? source : '';
    }

    const { record } = normalizeObject(filename, payload);
    objects.push(record);
  }

  const parseResult = await streamParseRobloxXmlFile(
    filePath,
    {
      onOpenElement(tag, attrs, line, col, selfClosing) {
        if (!rootTag) {
          rootTag = tag;
          version = attrs.version || null;
          if (tag !== 'roblox') {
            addError({
              severity: 'error',
              code: 'invalid_root_element',
              line,
              column: col,
              message: `Root element must be <roblox>, found <${tag}>.`,
            });
          } else if (version && version !== '4') {
            addWarning({
              severity: 'warning',
              code: 'unexpected_version',
              line: 1,
              column: 1,
              message: `Expected Roblox XML version="4", found version="${version}". Will attempt to uncompile anyway.`,
            });
          }
          return;
        }

        if (inProperties) {
          const node = { tag, attrs, children: [], textParts: [], text: '', line, col };
          if (propNodeStack.length === 0) {
            activePropsList.push(node);
          } else {
            propNodeStack[propNodeStack.length - 1].children.push(node);
          }
          if (!selfClosing) {
            propNodeStack.push(node);
          }
          return;
        }

        if (tag === 'Item') {
          const parentFrame = itemStack.length > 0 ? itemStack[itemStack.length - 1] : null;
          if (parentFrame && !parentFrame.finalized) {
            // Child <Item> appeared before parent's <Properties> (rare); allocate parent ID now
            const fallbackId =
              parentFrame.depth === 1 && coreServiceSet.has(parentFrame.className)
                ? parentFrame.className
                : makeUniqueId(parentFrame.className, parentFrame.referent);
            parentFrame.id = fallbackId;
            if (parentFrame.referent) referentToId.set(parentFrame.referent, fallbackId);
          }
          const depth = itemStack.length + 1;
          const className = attrs.class;
          const referent = attrs.referent || null;
          itemCount++;

          if (!className || !/^[A-Za-z][A-Za-z0-9_]*$/.test(className)) {
            addError({
              severity: 'error',
              code: 'invalid_item_class',
              line,
              column: col,
              message: `<Item> has missing or invalid class attribute "${className || ''}".`,
            });
          } else {
            classBreakdown[className] = (classBreakdown[className] || 0) + 1;
            if (depth === 1) services.push(className);
            if (className === 'Script' || className === 'LocalScript' || className === 'ModuleScript') {
              scriptCount++;
            }
          }

          if (referent) {
            if (referents.has(referent)) {
              duplicateReferentCount++;
              addWarning({
                severity: 'warning',
                code: 'duplicate_referent',
                line,
                column: 1,
                message: `Duplicate referent "${referent}" detected; a unique ID will be generated during uncompile.`,
              });
            } else {
              referents.add(referent);
            }
          }

          itemStack.push({
            className: className || 'Folder',
            referent,
            depth,
            parentRef: parentFrame ? parentFrame.id || parentFrame.className : null,
            id: null,
            finalized: false,
          });
          return;
        }

        if (tag === 'Properties' && itemStack.length > 0 && !selfClosing) {
          inProperties = true;
          propNodeStack = [];
          activePropsList = [];
        }
      },

      onText(chunk) {
        if (inProperties && propNodeStack.length > 0) {
          propNodeStack[propNodeStack.length - 1].textParts.push(chunk);
        }
      },

      onCloseElement(tag) {
        if (inProperties) {
          if (propNodeStack.length > 0) {
            const top = propNodeStack.pop();
            top.text = top.textParts.length === 1 ? top.textParts[0] : top.textParts.join('');
            delete top.textParts;
          } else if (tag === 'Properties') {
            const frame = itemStack[itemStack.length - 1];
            if (frame) {
              finalizeItemProperties(frame, activePropsList);
            }
            inProperties = false;
            activePropsList = null;
            propNodeStack = [];
          }
          return;
        }

        if (tag === 'Item' && itemStack.length > 0) {
          const frame = itemStack.pop();
          if (!frame.finalized) {
            finalizeItemProperties(frame, null);
          }
        }
      },
    },
    (p) => {
      if (onProgress) {
        onProgress({
          bytesRead: p.bytesRead,
          totalBytes: p.totalBytes,
          itemCount,
          objectCount: objects.length,
        });
      }
    }
  );

  for (const e of parseResult.errors) {
    addError(e);
  }
  if (!parseResult.valid && errorCount === 0) {
    addError({ severity: 'error', code: 'malformed_xml', line: 1, column: 1, message: 'Malformed XML.' });
  }
  if (errorCount === 0 && itemCount === 0) {
    addError({
      severity: 'error',
      code: 'no_instances',
      line: 1,
      column: 1,
      message: 'Valid <roblox> wrapper found, but it contains zero <Item> instances.',
    });
  }

  const validation = {
    valid: errorCount === 0,
    errorCount,
    warningCount,
    errors,
    warnings,
    stats: {
      byteLength: parseResult.byteLength,
      elementCount: parseResult.elementCount,
      itemCount,
      scriptCount,
      services,
      classBreakdown,
      version,
      referentCount: referents.size,
      duplicateReferentCount,
    },
  };

  if (!validation.valid) {
    const err = new Error(
      `XML validation failed with ${validation.errorCount} error(s): ${validation.errors[0].message}`
    );
    err.statusCode = 422;
    err.validation = validation;
    throw err;
  }

  // Second pass: resolve RBX... referent targets back to uncompiled object IDs
  for (const obj of objects) {
    if (!obj.ObjectReferences) continue;
    const resolvedRefs = {};
    for (const [k, rawTarget] of Object.entries(obj.ObjectReferences)) {
      if (referentToId.has(rawTarget)) {
        resolvedRefs[k] = referentToId.get(rawTarget);
      } else if (ALL_SERVICES.has(rawTarget)) {
        resolvedRefs[k] = rawTarget;
      }
    }
    obj.ObjectReferences = resolvedRefs;
  }

  return {
    valid: true,
    validation,
    objectCount: objects.length,
    objects,
    assets: discoveredAssets,
  };
}

module.exports = {
  decompileRbxlxToObjects,
  decompileRbxlxFileToObjects,
  decodeTagsBinary,
  decodeAttributesBinary,
  matrixToEulerDeg,
};
