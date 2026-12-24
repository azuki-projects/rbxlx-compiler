'use strict';

const {
  ALL_SERVICES,
  SCRIPT_CLASSES,
  GUI_OBJECT_CLASSES,
  UI_LAYOUT_CLASSES,
  LIGHTING_EFFECT_CLASSES,
  KNOWN_PROPERTY_TYPES,
  ENUMS,
  PROPERTY_ENUM_MAP,
  BRICK_COLORS,
} = require('./constants');
const {
  parseColor3,
  parseVector3,
  parseVector2,
  parseUDim,
  parseUDim2,
  parseCFrame,
  parseNumberSequence,
  parseColorSequence,
  parseRect,
  parseNumberRange,
  parsePhysicalProperties,
  isObjectRefWrapper,
  extractRefTarget,
} = require('./typeSerializers');

/**
 * Resolves a parent reference (by id, filename, exact Name, or dot path) against the project objects and Roblox services.
 */
function buildLookupIndex(objects) {
  const byId = new Map();
  const byFilename = new Map();
  const byName = new Map();

  for (const obj of objects) {
    byId.set(obj.id, obj);
    if (obj.filename) {
      byFilename.set(obj.filename.toLowerCase(), obj);
    }
    const nameKey = obj.Name.toLowerCase();
    if (!byName.has(nameKey)) {
      byName.set(nameKey, []);
    }
    byName.get(nameKey).push(obj);
  }

  return { byId, byFilename, byName };
}

function resolveObjectRef(refStr, index) {
  if (!refStr || typeof refStr !== 'string') return null;
  const trimmed = refStr.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'nil') {
    return { kind: 'null', target: null };
  }
  if (trimmed === 'DataModel' || trimmed === 'game') {
    return { kind: 'root', target: 'DataModel' };
  }
  if (index.byId.has(trimmed)) {
    return { kind: 'object', target: index.byId.get(trimmed) };
  }
  if (index.byFilename.has(trimmed.toLowerCase())) {
    return { kind: 'object', target: index.byFilename.get(trimmed.toLowerCase()) };
  }

  // Handle dot/slash hierarchical path (e.g. "Workspace.House.Door" or "StarterGui/HUD/ScoreLabel")
  if (trimmed.includes('.') || trimmed.includes('/')) {
    const parts = trimmed.split(/[./]/).filter(Boolean);
    const leaf = parts[parts.length - 1];
    const candidates = index.byName.get(leaf.toLowerCase()) || [];
    if (candidates.length === 1) {
      return { kind: 'object', target: candidates[0] };
    }
    if (candidates.length > 1) {
      const parentHint = parts[parts.length - 2].toLowerCase();
      const matched = candidates.find(
        (c) =>
          c.Parent &&
          (c.Parent.toLowerCase() === parentHint ||
            c.Parent.toLowerCase().endsWith('.' + parentHint) ||
            c.Parent.toLowerCase().endsWith('/' + parentHint))
      );
      if (matched) return { kind: 'object', target: matched };
      return { kind: 'object', target: candidates[0], ambiguous: true };
    }
  }

  if (ALL_SERVICES.has(trimmed)) {
    return { kind: 'service', target: trimmed };
  }

  const byNameMatches = index.byName.get(trimmed.toLowerCase()) || [];
  if (byNameMatches.length === 1) {
    return { kind: 'object', target: byNameMatches[0] };
  }
  if (byNameMatches.length > 1) {
    return { kind: 'object', target: byNameMatches[0], ambiguous: true };
  }

  return null;
}

function validatePropertyValue(propName, val, className) {
  const expected = KNOWN_PROPERTY_TYPES[propName];
  if (!expected || expected === 'any') return null;

  if (isObjectRefWrapper(val)) {
    return expected === 'Ref' ? null : null; // Valid explicit ref wrapper
  }

  switch (expected) {
    case 'boolean':
      if (typeof val !== 'boolean') {
        return `Expected boolean for "${propName}", got ${typeof val}.`;
      }
      break;
    case 'number':
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        return `Expected finite number for "${propName}", got ${typeof val}.`;
      }
      if ((propName === 'Transparency' || propName === 'Reflectance') && (val < 0 || val > 1)) {
        return `Property "${propName}" is ${val}; Roblox expects a value between 0 and 1.`;
      }
      break;
    case 'string':
      if (typeof val !== 'string') {
        return `Expected string for "${propName}", got ${typeof val}.`;
      }
      break;
    case 'Vector3':
      if (!parseVector3(val)) {
        return `Expected Vector3 ([x, y, z] or {x, y, z}) for "${propName}".`;
      }
      break;
    case 'Vector2':
      if (!parseVector2(val)) {
        return `Expected Vector2 ([x, y] or {x, y}) for "${propName}".`;
      }
      break;
    case 'Vector3_or_UDim2':
      if (GUI_OBJECT_CLASSES.has(className)) {
        if (!parseUDim2(val)) {
          return `Expected UDim2 ([xScale, xOffset, yScale, yOffset]) for GUI "${propName}".`;
        }
      } else if (!parseVector3(val)) {
        return `Expected Vector3 ([x, y, z]) for "${propName}".`;
      }
      break;
    case 'Vector3_or_number':
      if (typeof val !== 'number' && !parseVector3(val)) {
        return `Expected Vector3 or number for "${propName}".`;
      }
      break;
    case 'Color3':
      if (!parseColor3(val)) {
        return `Expected Color3 ([r, g, b], hex "#RRGGBB", or {r, g, b}) for "${propName}".`;
      }
      break;
    case 'CFrame':
      if (!parseCFrame(val)) {
        return `Expected CFrame ([x,y,z], [x,y,z,rx,ry,rz], 12-number array, or {position, orientation/lookAt}) for "${propName}".`;
      }
      break;
    case 'UDim':
      if (!parseUDim(val)) {
        return `Expected UDim ([scale, offset] or {scale, offset}) for "${propName}".`;
      }
      break;
    case 'UDim2':
      if (!parseUDim2(val)) {
        return `Expected UDim2 ([xScale, xOffset, yScale, yOffset]) for "${propName}".`;
      }
      break;
    case 'Enum': {
      const enumType = PROPERTY_ENUM_MAP[propName];
      if (typeof val === 'number' && Number.isFinite(val)) break;
      if (typeof val === 'string') {
        const cleaned = val.trim().replace(/^Enum\.[^.]+\./, '');
        if (enumType && ENUMS[enumType]) {
          const exists = Object.keys(ENUMS[enumType]).some(
            (k) => k.toLowerCase() === cleaned.toLowerCase()
          );
          if (!exists) {
            return `Unknown Enum.${enumType} item "${val}" for "${propName}".`;
          }
        }
        break;
      }
      if (val && typeof val === 'object' && (val.type === 'Enum' || val.type === 'token')) {
        if (val.value !== undefined && typeof val.value === 'number' && !Number.isFinite(val.value)) {
          return `Invalid non-finite token number for "${propName}".`;
        }
        break;
      }
      return `Expected Enum string or token number for "${propName}".`;
    }
    case 'BrickColor':
      if (typeof val === 'number' && Number.isFinite(val)) break;
      if (typeof val === 'string') {
        const exists = Object.keys(BRICK_COLORS).some(
          (k) => k.toLowerCase() === val.trim().toLowerCase()
        );
        if (!exists) {
          return `Unrecognized BrickColor name "${val}" for "${propName}" (will default to Medium stone grey).`;
        }
        break;
      }
      return `Expected BrickColor name or number for "${propName}".`;
    case 'NumberSequence':
      if (!parseNumberSequence(val)) {
        return `Expected NumberSequence for "${propName}".`;
      }
      break;
    case 'ColorSequence':
      if (!parseColorSequence(val)) {
        return `Expected ColorSequence for "${propName}".`;
      }
      break;
    case 'Rect':
      if (!parseRect(val)) {
        return `Expected Rect ([minX, minY, maxX, maxY]) for "${propName}".`;
      }
      break;
    case 'NumberRange':
      if (!parseNumberRange(val)) {
        return `Expected NumberRange ([min, max] or number) for "${propName}".`;
      }
      break;
    case 'PhysicalProperties':
      if (!parsePhysicalProperties(val)) {
        return `Expected PhysicalProperties ([density, friction, elasticity, frictionWeight, elasticityWeight] or false) for "${propName}".`;
      }
      break;
    default:
      break;
  }
  return null;
}

/**
 * Validates an entire project's objects, hierarchy, types, and references.
 */
function validateProject(objects) {
  const issues = [];
  const index = buildLookupIndex(objects);
  const handleParents = new Set();
  for (const obj of objects) {
    if (obj.Name === 'Handle' && obj.Parent) {
      handleParents.add(obj.Parent);
    }
  }

  // 1. Duplicate IDs check
  const seenIds = new Set();
  for (const obj of objects) {
    if (!obj.id) {
      issues.push({
        severity: 'error',
        category: 'missing_field',
        objectId: obj.filename || obj.Name,
        objectName: obj.Name || '(unnamed)',
        message: 'Object is missing a unique ID.',
        suggestion: 'Ensure every object has a unique "id" or distinct filename.',
      });
    } else if (seenIds.has(obj.id)) {
      issues.push({
        severity: 'error',
        category: 'duplicate_id',
        objectId: obj.id,
        objectName: obj.Name,
        message: `Duplicate object ID "${obj.id}".`,
        suggestion: 'Assign a unique "id" or filename to each object.',
      });
    } else {
      seenIds.add(obj.id);
    }
  }

  // Track sibling names for info/warning
  const siblingMap = new Map();

  for (const obj of objects) {
    // 2. Required fields & invalid class names
    if (!obj.Name || !String(obj.Name).trim()) {
      issues.push({
        severity: 'error',
        category: 'missing_field',
        objectId: obj.id,
        objectName: obj.filename || '(unnamed)',
        message: 'Object "Name" is empty.',
        suggestion: 'Provide a non-empty Name string.',
      });
    }

    if (!obj.ClassName || !/^[A-Za-z][A-Za-z0-9]*$/.test(obj.ClassName)) {
      issues.push({
        severity: 'error',
        category: 'invalid_class',
        objectId: obj.id,
        objectName: obj.Name,
        message: `Invalid Roblox ClassName "${obj.ClassName}".`,
        suggestion: 'ClassName must start with a letter and contain only letters and digits (e.g. "Part", "Model", "Script").',
      });
    }

    // 3. Parent resolution
    let resolvedParent = null;
    if (!obj.Parent && !ALL_SERVICES.has(obj.ClassName)) {
      issues.push({
        severity: 'warning',
        category: 'missing_parent',
        objectId: obj.id,
        objectName: obj.Name,
        message: 'Object has no Parent specified (will be placed in Workspace).',
        suggestion: 'Explicitly set Parent to a valid Roblox service or parent object.',
      });
    } else if (obj.Parent && !ALL_SERVICES.has(obj.ClassName)) {
      resolvedParent = resolveObjectRef(obj.Parent, index);
      if (!resolvedParent) {
        issues.push({
          severity: 'error',
          category: 'missing_parent',
          objectId: obj.id,
          objectName: obj.Name,
          message: `Parent "${obj.Parent}" does not match any object or Roblox service.`,
          suggestion: `Create the parent "${obj.Parent}" or update Parent to an existing object ID, Name, or service.`,
        });
      } else if (resolvedParent.kind === 'object' && resolvedParent.target.id === obj.id) {
        issues.push({
          severity: 'error',
          category: 'invalid_hierarchy',
          objectId: obj.id,
          objectName: obj.Name,
          message: 'Object cannot be its own Parent.',
          suggestion: 'Change Parent to a different object or service.',
        });
      } else if (resolvedParent.ambiguous) {
        issues.push({
          severity: 'warning',
          category: 'ambiguous_parent',
          objectId: obj.id,
          objectName: obj.Name,
          message: `Multiple objects share the name "${obj.Parent}".`,
          suggestion: 'Use the parent object\'s unique "id" or a dotted path (e.g. "Workspace.House.Door").',
        });
      }
    }

    // Sibling name collision check
    const parentKey = resolvedParent
      ? resolvedParent.kind === 'object'
        ? resolvedParent.target.id
        : resolvedParent.target
      : obj.Parent || 'Workspace';
    const sibKey = `${parentKey}::${obj.Name}`;
    if (siblingMap.has(sibKey)) {
      issues.push({
        severity: 'info',
        category: 'duplicate_sibling_name',
        objectId: obj.id,
        objectName: obj.Name,
        message: `Sibling "${obj.Name}" already exists under "${parentKey}".`,
        suggestion: 'Distinct sibling names make Lua indexing (WaitForChild / FindFirstChild) unambiguous.',
      });
    } else {
      siblingMap.set(sibKey, obj.id);
    }

    // 4. Property type & value validation
    const props = obj.Properties || {};
    for (const [propName, val] of Object.entries(props)) {
      if (isObjectRefWrapper(val) || ['PrimaryPart', 'Part0', 'Part1', 'Attachment0', 'Attachment1', 'Adornee', 'CurrentCamera'].includes(propName) || (obj.ClassName === 'ObjectValue' && propName === 'Value')) {
        const refTarget = extractRefTarget(val);
        if (refTarget && refTarget !== 'null' && !resolveObjectRef(refTarget, index)) {
          issues.push({
            severity: 'error',
            category: 'broken_reference',
            objectId: obj.id,
            objectName: obj.Name,
            property: propName,
            message: `Object reference "${propName}" points to missing target "${refTarget}".`,
            suggestion: `Create "${refTarget}" or update ${propName} to a valid object ID or Name.`,
          });
        }
        continue;
      }

      const typeErr = validatePropertyValue(propName, val, obj.ClassName);
      if (typeErr) {
        const isEnumErr = KNOWN_PROPERTY_TYPES[propName] === 'Enum';
        issues.push({
          severity: isEnumErr ? 'error' : 'warning',
          category: 'invalid_property_type',
          objectId: obj.id,
          objectName: obj.Name,
          property: propName,
          message: typeErr,
          suggestion: isEnumErr
            ? `Use a valid Enum.${PROPERTY_ENUM_MAP[propName] || 'Item'} name or integer token value (Roblox XML requires <token>int</token>, not <string>).`
            : `Check /mcp-docs for the expected format of "${propName}".`,
        });
      }
    }

    // 5. Explicit ObjectReferences block
    if (obj.ObjectReferences && typeof obj.ObjectReferences === 'object') {
      for (const [propName, refTarget] of Object.entries(obj.ObjectReferences)) {
        const target = extractRefTarget(refTarget);
        if (target && target !== 'null' && !resolveObjectRef(target, index)) {
          issues.push({
            severity: 'error',
            category: 'broken_reference',
            objectId: obj.id,
            objectName: obj.Name,
            property: propName,
            message: `ObjectReference "${propName}" points to missing target "${target}".`,
            suggestion: 'Ensure the referenced target object exists in the project.',
          });
        }
      }
    }

    // 6. Hierarchy & Roblox-specific rules
    if (SCRIPT_CLASSES.has(obj.ClassName)) {
      if (!obj.Source || !String(obj.Source).trim()) {
        issues.push({
          severity: 'info',
          category: 'empty_script',
          objectId: obj.id,
          objectName: obj.Name,
          message: `${obj.ClassName} has empty Source code.`,
          suggestion: 'Add Lua code via the "Source" field if this script should execute logic.',
        });
      }
      if (obj.ClassName === 'LocalScript' && obj.Parent === 'ServerScriptService') {
        issues.push({
          severity: 'warning',
          category: 'invalid_hierarchy',
          objectId: obj.id,
          objectName: obj.Name,
          message: 'LocalScript placed directly in ServerScriptService will not run on clients.',
          suggestion: 'Move LocalScript to StarterPlayerScripts, StarterCharacterScripts, StarterGui, or a Tool.',
        });
      }
    }

    if (obj.ClassName === 'Tool') {
      const requiresHandle = props.RequiresHandle !== false;
      if (requiresHandle) {
        const hasHandle =
          handleParents.has(obj.id) ||
          handleParents.has(obj.Name) ||
          (obj.filename && handleParents.has(obj.filename));
        if (!hasHandle) {
          issues.push({
            severity: 'warning',
            category: 'invalid_hierarchy',
            objectId: obj.id,
            objectName: obj.Name,
            message: 'Tool has RequiresHandle=true but no child named "Handle".',
            suggestion: 'Add a Part named "Handle" with Parent set to this Tool, or set RequiresHandle to false.',
          });
        }
      }
    }

    if (UI_LAYOUT_CLASSES.has(obj.ClassName) && resolvedParent && resolvedParent.kind === 'object') {
      if (!GUI_OBJECT_CLASSES.has(resolvedParent.target.ClassName) && resolvedParent.target.ClassName !== 'ScreenGui' && resolvedParent.target.ClassName !== 'SurfaceGui' && resolvedParent.target.ClassName !== 'BillboardGui') {
        issues.push({
          severity: 'warning',
          category: 'invalid_hierarchy',
          objectId: obj.id,
          objectName: obj.Name,
          message: `${obj.ClassName} should be parented to a GuiObject (e.g. Frame, ScrollingFrame, TextButton).`,
          suggestion: 'Reparent this UI modifier under a valid GUI container.',
        });
      }
    }

    if (LIGHTING_EFFECT_CLASSES.has(obj.ClassName) && obj.Parent && obj.Parent !== 'Lighting') {
      issues.push({
        severity: 'warning',
        category: 'invalid_hierarchy',
        objectId: obj.id,
        objectName: obj.Name,
        message: `${obj.ClassName} is normally parented under "Lighting".`,
        suggestion: 'Set Parent to "Lighting" so Roblox renders this effect.',
      });
    }

    if (obj.ClassName === 'WeldConstraint' && (!props.Part0 || !props.Part1) && (!obj.ObjectReferences?.Part0 || !obj.ObjectReferences?.Part1)) {
      issues.push({
        severity: 'warning',
        category: 'missing_field',
        objectId: obj.id,
        objectName: obj.Name,
        message: 'WeldConstraint is missing Part0 or Part1 object reference.',
        suggestion: 'Set both Part0 and Part1 to valid BasePart references.',
      });
    }
  }

  // 7. Circular parent detection
  for (const obj of objects) {
    const visited = new Set([obj.id]);
    let current = obj;
    while (current && current.Parent && !ALL_SERVICES.has(current.ClassName)) {
      const parentRes = resolveObjectRef(current.Parent, index);
      if (!parentRes || parentRes.kind !== 'object') break;
      if (visited.has(parentRes.target.id)) {
        issues.push({
          severity: 'error',
          category: 'circular_parent',
          objectId: obj.id,
          objectName: obj.Name,
          message: `Circular parent-child cycle detected involving "${obj.Name}" and "${parentRes.target.Name}".`,
          suggestion: 'Break the cycle by setting one object\'s Parent to a Roblox service.',
        });
        break;
      }
      visited.add(parentRes.target.id);
      current = parentRes.target;
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  return {
    valid: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    totalObjects: objects.length,
    issues,
    validatedAt: new Date().toISOString(),
    summary:
      errorCount === 0
        ? warningCount === 0
          ? `All ${objects.length} object(s) passed validation with no issues.`
          : `Valid with ${warningCount} warning(s) and ${infoCount} note(s) across ${objects.length} object(s).`
        : `Found ${errorCount} error(s), ${warningCount} warning(s), and ${infoCount} note(s). Resolve errors before compiling.`,
  };
}

module.exports = {
  buildLookupIndex,
  resolveObjectRef,
  validateProject,
};
