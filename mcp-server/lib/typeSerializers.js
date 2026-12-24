'use strict';

const {
  BASE_PART_CLASSES,
  GUI_OBJECT_CLASSES,
  ENUMS,
  PROPERTY_ENUM_MAP,
  BRICK_COLORS,
  BRICK_COLOR_BY_NUMBER,
} = require('./constants');
const { escapeXml, wrapCData, indent, sanitizeXmlText } = require('./xmlUtils');

function clamp01(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function num(n, fallback = 0) {
  const v = Number(n);
  return Number.isFinite(v) ? v : fallback;
}

function formatFloat(n) {
  const v = num(n, 0);
  if (Object.is(v, -0)) return '0';
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(6)));
}

/**
 * Normalizes Color3 inputs:
 * - [r, g, b] in 0..1 OR 0..255 (auto-detects if any channel > 1)
 * - { r, g, b } or { R, G, B }
 * - "#RRGGBB" hex string
 * - { type: 'Color3', value: ... }
 */
function parseColor3(raw) {
  if (raw && typeof raw === 'object' && raw.type === 'Color3' && raw.value !== undefined) {
    return parseColor3(raw.value);
  }
  if (typeof raw === 'string') {
    const hex = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16) / 255,
        g: parseInt(hex.slice(2, 4), 16) / 255,
        b: parseInt(hex.slice(4, 6), 16) / 255,
      };
    }
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return {
        r: parseInt(hex[0] + hex[0], 16) / 255,
        g: parseInt(hex[1] + hex[1], 16) / 255,
        b: parseInt(hex[2] + hex[2], 16) / 255,
      };
    }
    if (BRICK_COLORS[raw.trim()]) {
      const [r, g, b] = BRICK_COLORS[raw.trim()].rgb;
      return { r, g, b };
    }
    return null;
  }
  if (Array.isArray(raw) && raw.length >= 3) {
    const vals = raw.slice(0, 3).map(Number);
    if (vals.some((v) => !Number.isFinite(v))) return null;
    const is255 = vals.some((v) => v > 1);
    return {
      r: clamp01(is255 ? vals[0] / 255 : vals[0]),
      g: clamp01(is255 ? vals[1] / 255 : vals[1]),
      b: clamp01(is255 ? vals[2] / 255 : vals[2]),
    };
  }
  if (raw && typeof raw === 'object') {
    const r = raw.r ?? raw.R;
    const g = raw.g ?? raw.G;
    const b = raw.b ?? raw.B;
    if (r !== undefined && g !== undefined && b !== undefined) {
      const vals = [Number(r), Number(g), Number(b)];
      if (vals.some((v) => !Number.isFinite(v))) return null;
      const is255 = vals.some((v) => v > 1);
      return {
        r: clamp01(is255 ? vals[0] / 255 : vals[0]),
        g: clamp01(is255 ? vals[1] / 255 : vals[1]),
        b: clamp01(is255 ? vals[2] / 255 : vals[2]),
      };
    }
  }
  return null;
}

function color3ToUint8(c) {
  const r = Math.round(clamp01(c.r) * 255);
  const g = Math.round(clamp01(c.g) * 255);
  const b = Math.round(clamp01(c.b) * 255);
  return ((0xff << 24) | (r << 16) | (g << 8) | b) >>> 0;
}

function parseVector3(raw) {
  if (raw && typeof raw === 'object' && raw.type === 'Vector3' && raw.value !== undefined) {
    return parseVector3(raw.value);
  }
  if (Array.isArray(raw) && raw.length >= 3) {
    const [x, y, z] = raw.map(Number);
    if ([x, y, z].every(Number.isFinite)) return { x, y, z };
  }
  if (raw && typeof raw === 'object') {
    const x = raw.x ?? raw.X;
    const y = raw.y ?? raw.Y;
    const z = raw.z ?? raw.Z;
    if (x !== undefined && y !== undefined && z !== undefined) {
      const vals = [Number(x), Number(y), Number(z)];
      if (vals.every(Number.isFinite)) return { x: vals[0], y: vals[1], z: vals[2] };
    }
  }
  return null;
}

function parseVector2(raw) {
  if (raw && typeof raw === 'object' && raw.type === 'Vector2' && raw.value !== undefined) {
    return parseVector2(raw.value);
  }
  if (Array.isArray(raw) && raw.length >= 2) {
    const [x, y] = raw.map(Number);
    if ([x, y].every(Number.isFinite)) return { x, y };
  }
  if (raw && typeof raw === 'object') {
    const x = raw.x ?? raw.X;
    const y = raw.y ?? raw.Y;
    if (x !== undefined && y !== undefined) {
      const vals = [Number(x), Number(y)];
      if (vals.every(Number.isFinite)) return { x: vals[0], y: vals[1] };
    }
  }
  return null;
}

function parseUDim(raw) {
  if (raw && typeof raw === 'object' && raw.type === 'UDim' && raw.value !== undefined) {
    return parseUDim(raw.value);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { scale: 0, offset: Math.round(raw) };
  }
  if (Array.isArray(raw) && raw.length >= 2) {
    return { scale: num(raw[0]), offset: Math.round(num(raw[1])) };
  }
  if (raw && typeof raw === 'object') {
    const scale = raw.scale ?? raw.Scale ?? raw.S ?? 0;
    const offset = raw.offset ?? raw.Offset ?? raw.O ?? 0;
    return { scale: num(scale), offset: Math.round(num(offset)) };
  }
  return null;
}

function parseUDim2(raw) {
  if (raw && typeof raw === 'object' && raw.type === 'UDim2' && raw.value !== undefined) {
    return parseUDim2(raw.value);
  }
  if (Array.isArray(raw) && raw.length >= 4) {
    return {
      xs: num(raw[0]),
      xo: Math.round(num(raw[1])),
      ys: num(raw[2]),
      yo: Math.round(num(raw[3])),
    };
  }
  if (raw && typeof raw === 'object') {
    if (raw.X !== undefined && raw.Y !== undefined) {
      const ux = parseUDim(raw.X) || { scale: 0, offset: 0 };
      const uy = parseUDim(raw.Y) || { scale: 0, offset: 0 };
      return { xs: ux.scale, xo: ux.offset, ys: uy.scale, yo: uy.offset };
    }
    if (
      raw.xScale !== undefined ||
      raw.xs !== undefined ||
      raw.xOffset !== undefined ||
      raw.xo !== undefined
    ) {
      return {
        xs: num(raw.xScale ?? raw.xs ?? 0),
        xo: Math.round(num(raw.xOffset ?? raw.xo ?? 0)),
        ys: num(raw.yScale ?? raw.ys ?? 0),
        yo: Math.round(num(raw.yOffset ?? raw.yo ?? 0)),
      };
    }
  }
  return null;
}

/**
 * Computes a 3x3 rotation matrix from Euler angles (degrees by default, matching Roblox Orientation).
 * Order: YXZ (matching Roblox CFrame.fromOrientation).
 */
function eulerToMatrix(rxDeg, ryDeg, rzDeg) {
  const rx = (num(rxDeg) * Math.PI) / 180;
  const ry = (num(ryDeg) * Math.PI) / 180;
  const rz = (num(rzDeg) * Math.PI) / 180;

  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // R = Ry * Rx * Rz
  return [
    cy * cz + sy * sx * sz,
    -cy * sz + sy * sx * cz,
    sy * cx,
    cx * sz,
    cx * cz,
    -sx,
    -sy * cz + cy * sx * sz,
    sy * sz + cy * sx * cz,
    cy * cx,
  ];
}

function lookAtMatrix(pos, target) {
  let zx = pos.x - target.x;
  let zy = pos.y - target.y;
  let zz = pos.z - target.z;
  const zLen = Math.hypot(zx, zy, zz) || 1;
  zx /= zLen; zy /= zLen; zz /= zLen;

  // World up
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(zy) > 0.999) {
    ux = 0; uy = 0; uz = -1;
  }

  // right = up x z
  let xx = uy * zz - uz * zy;
  let xy = uz * zx - ux * zz;
  let xz = ux * zy - uy * zx;
  const xLen = Math.hypot(xx, xy, xz) || 1;
  xx /= xLen; xy /= xLen; xz /= xLen;

  // true up = z x right
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return [xx, yx, zx, xy, yy, zy, xz, yz, zz];
}

/**
 * Parses CFrame from:
 * - [x, y, z]
 * - [x, y, z, rx, ry, rz] (degrees)
 * - [x, y, z, r00, r01, r02, r10, r11, r12, r20, r21, r22]
 * - { position, rotation/orientation }
 * - { position, lookAt }
 * - { x, y, z, r00..r22 }
 */
function parseCFrame(raw, fallbackOrientation) {
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (raw && typeof raw === 'object' && raw.type === 'CFrame' && raw.value !== undefined) {
    return parseCFrame(raw.value, fallbackOrientation);
  }
  if (Array.isArray(raw)) {
    if (raw.length === 12) {
      return {
        x: num(raw[0]),
        y: num(raw[1]),
        z: num(raw[2]),
        m: raw.slice(3, 12).map((v) => num(v)),
      };
    }
    if (raw.length === 6) {
      return {
        x: num(raw[0]),
        y: num(raw[1]),
        z: num(raw[2]),
        m: eulerToMatrix(raw[3], raw[4], raw[5]),
      };
    }
    if (raw.length >= 3) {
      const orient = parseVector3(fallbackOrientation);
      return {
        x: num(raw[0]),
        y: num(raw[1]),
        z: num(raw[2]),
        m: orient ? eulerToMatrix(orient.x, orient.y, orient.z) : identity,
      };
    }
  }
  if (raw && typeof raw === 'object') {
    const pos =
      parseVector3(raw.position ?? raw.Position ?? raw.pos) ||
      (raw.x !== undefined || raw.X !== undefined
        ? { x: num(raw.x ?? raw.X), y: num(raw.y ?? raw.Y), z: num(raw.z ?? raw.Z) }
        : { x: 0, y: 0, z: 0 });
    if (raw.lookAt) {
      const target = parseVector3(raw.lookAt);
      if (target) return { ...pos, m: lookAtMatrix(pos, target) };
    }
    if (Array.isArray(raw.matrix) && raw.matrix.length === 9) {
      return { ...pos, m: raw.matrix.map((v) => num(v)) };
    }
    if (raw.r00 !== undefined || raw.R00 !== undefined) {
      return {
        ...pos,
        m: [
          num(raw.r00 ?? raw.R00, 1), num(raw.r01 ?? raw.R01, 0), num(raw.r02 ?? raw.R02, 0),
          num(raw.r10 ?? raw.R10, 0), num(raw.r11 ?? raw.R11, 1), num(raw.r12 ?? raw.R12, 0),
          num(raw.r20 ?? raw.R20, 0), num(raw.r21 ?? raw.R21, 0), num(raw.r22 ?? raw.R22, 1),
        ],
      };
    }
    const rot = parseVector3(raw.rotation ?? raw.Rotation ?? raw.orientation ?? raw.Orientation ?? fallbackOrientation);
    return {
      ...pos,
      m: rot ? eulerToMatrix(rot.x, rot.y, rot.z) : identity,
    };
  }
  return null;
}

function resolveEnumToken(propName, value) {
  if (value && typeof value === 'object' && (value.type === 'Enum' || value.type === 'token')) {
    const enumType = value.enumType || PROPERTY_ENUM_MAP[propName];
    const table = enumType ? ENUMS[enumType] : null;
    if (typeof value.value === 'number' && Number.isFinite(value.value)) return Math.round(value.value);
    if (table && table[value.value] !== undefined) return table[value.value];
    return resolveEnumToken(propName, value.value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    // Handle "Enum.Material.Concrete" syntax
    const match = trimmed.match(/^Enum\.([^.]+)\.(.+)$/);
    if (match) {
      const [, enumType, enumItem] = match;
      const table = ENUMS[enumType];
      if (table && table[enumItem] !== undefined) return table[enumItem];
    }
    const enumType = PROPERTY_ENUM_MAP[propName];
    if (enumType && ENUMS[enumType]) {
      const table = ENUMS[enumType];
      if (table[trimmed] !== undefined) return table[trimmed];
      // Case-insensitive match
      const found = Object.keys(table).find((k) => k.toLowerCase() === trimmed.toLowerCase());
      if (found) return table[found];
    }
  }
  return null;
}

function resolveBrickColorNumber(value) {
  if (value && typeof value === 'object' && value.type === 'BrickColor') {
    return resolveBrickColorNumber(value.value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (BRICK_COLORS[trimmed]) return BRICK_COLORS[trimmed].number;
    const found = Object.keys(BRICK_COLORS).find(
      (k) => k.toLowerCase() === trimmed.toLowerCase()
    );
    if (found) return BRICK_COLORS[found].number;
  }
  return 194; // Medium stone grey fallback
}

function parseNumberSequence(raw) {
  if (raw && typeof raw === 'object' && raw.type === 'NumberSequence' && raw.value !== undefined) {
    return parseNumberSequence(raw.value);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return [
      { time: 0, value: raw, envelope: 0 },
      { time: 1, value: raw, envelope: 0 },
    ];
  }
  if (typeof raw === 'string') {
    // Already serialized format "0 1 0 1 0 0 "
    const parts = raw.trim().split(/\s+/).map(Number);
    if (parts.length >= 6 && parts.every(Number.isFinite)) {
      const kps = [];
      for (let i = 0; i + 2 < parts.length; i += 3) {
        kps.push({ time: parts[i], value: parts[i + 1], envelope: parts[i + 2] });
      }
      return kps;
    }
  }
  if (Array.isArray(raw)) {
    if (raw.length === 2 && typeof raw[0] === 'number' && typeof raw[1] === 'number') {
      return [
        { time: 0, value: raw[0], envelope: 0 },
        { time: 1, value: raw[1], envelope: 0 },
      ];
    }
    return raw.map((kp, idx) => {
      if (Array.isArray(kp)) {
        return {
          time: num(kp[0], idx / Math.max(1, raw.length - 1)),
          value: num(kp[1], 0),
          envelope: num(kp[2], 0),
        };
      }
      if (!kp || typeof kp !== 'object') {
        const val = num(kp, 0);
        return {
          time: idx / Math.max(1, raw.length - 1),
          value: val,
          envelope: 0,
        };
      }
      return {
        time: num(kp.time ?? kp.Time, idx / Math.max(1, raw.length - 1)),
        value: num(kp.value ?? kp.Value, 0),
        envelope: num(kp.envelope ?? kp.Envelope, 0),
      };
    });
  }
  if (raw && typeof raw === 'object' && Array.isArray(raw.keypoints)) {
    return parseNumberSequence(raw.keypoints);
  }
  return null;
}

function parseColorSequence(raw) {
  if (raw && typeof raw === 'object' && raw.type === 'ColorSequence' && raw.value !== undefined) {
    return parseColorSequence(raw.value);
  }
  const singleColor = parseColor3(raw);
  if (singleColor) {
    return [
      { time: 0, color: singleColor },
      { time: 1, color: singleColor },
    ];
  }
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    return raw.map((kp, idx) => {
      const tDefault = raw.length === 1 ? 0 : idx / (raw.length - 1);
      if (kp && typeof kp === 'object' && !Array.isArray(kp) && (kp.color !== undefined || kp.value !== undefined)) {
        const c = parseColor3(kp.color ?? kp.Color ?? kp.value) || { r: 1, g: 1, b: 1 };
        return { time: num(kp.time ?? kp.Time, tDefault), color: c };
      }
      const c = parseColor3(kp) || { r: 1, g: 1, b: 1 };
      return { time: tDefault, color: c };
    });
  }
  if (raw && typeof raw === 'object' && Array.isArray(raw.keypoints)) {
    return parseColorSequence(raw.keypoints);
  }
  return null;
}

function parseRect(raw) {
  if (raw && typeof raw === 'object' && raw.type === 'Rect' && raw.value !== undefined) {
    return parseRect(raw.value);
  }
  if (Array.isArray(raw) && raw.length >= 4) {
    return {
      minX: num(raw[0]),
      minY: num(raw[1]),
      maxX: num(raw[2]),
      maxY: num(raw[3]),
    };
  }
  if (raw && typeof raw === 'object') {
    const min = parseVector2(raw.min ?? raw.Min) || { x: num(raw.minX), y: num(raw.minY) };
    const max = parseVector2(raw.max ?? raw.Max) || { x: num(raw.maxX), y: num(raw.maxY) };
    return { minX: min.x, minY: min.y, maxX: max.x, maxY: max.y };
  }
  return null;
}

function parseNumberRange(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { min: raw, max: raw };
  }
  if (Array.isArray(raw) && raw.length >= 2) {
    return { min: num(raw[0]), max: num(raw[1]) };
  }
  if (raw && typeof raw === 'object') {
    return { min: num(raw.min ?? raw.Min, 0), max: num(raw.max ?? raw.Max, 0) };
  }
  return null;
}

function parsePhysicalProperties(raw) {
  if (raw === null || raw === false) return { custom: false };
  if (raw && typeof raw === 'object' && raw.type === 'PhysicalProperties' && raw.value !== undefined) {
    return parsePhysicalProperties(raw.value);
  }
  if (Array.isArray(raw) && raw.length >= 3) {
    return {
      custom: true,
      density: num(raw[0], 0.7),
      friction: num(raw[1], 0.3),
      elasticity: num(raw[2], 0.5),
      frictionWeight: num(raw[3], 1),
      elasticityWeight: num(raw[4], 1),
    };
  }
  if (raw && typeof raw === 'object') {
    return {
      custom: true,
      density: num(raw.density ?? raw.Density, 0.7),
      friction: num(raw.friction ?? raw.Friction, 0.3),
      elasticity: num(raw.elasticity ?? raw.Elasticity, 0.5),
      frictionWeight: num(raw.frictionWeight ?? raw.FrictionWeight, 1),
      elasticityWeight: num(raw.elasticityWeight ?? raw.ElasticityWeight, 1),
    };
  }
  return null;
}

/**
 * Encodes Roblox CollectionService Tags into BinaryString (null-byte separated UTF-8).
 */
function encodeTagsBinary(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return null;
  const cleaned = tags.map((t) => String(t).trim()).filter(Boolean);
  if (cleaned.length === 0) return null;
  return Buffer.from(cleaned.join('\0'), 'utf8').toString('base64');
}

/**
 * Encodes Roblox Instance Attributes into authentic AttributesSerialize binary format.
 * Format: uint32LE(count), then sorted entries:
 *   uint32LE(nameLen) + utf8(name) + uint8(typeId) + valueBytes
 */
function encodeAttributesBinary(attrs) {
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return null;
  const keys = Object.keys(attrs).sort();
  if (keys.length === 0) return null;

  const chunks = [];
  const countBuf = Buffer.alloc(4);
  let validCount = 0;

  for (const key of keys) {
    const val = attrs[key];
    if (val === undefined || val === null) continue;

    const keyBuf = Buffer.from(key, 'utf8');
    const keyLenBuf = Buffer.alloc(4);
    keyLenBuf.writeUInt32LE(keyBuf.length, 0);

    let typeByte = null;
    let valBuf = null;

    if (typeof val === 'string') {
      typeByte = 0x02;
      const strBuf = Buffer.from(val, 'utf8');
      valBuf = Buffer.alloc(4 + strBuf.length);
      valBuf.writeUInt32LE(strBuf.length, 0);
      strBuf.copy(valBuf, 4);
    } else if (typeof val === 'boolean') {
      typeByte = 0x03;
      valBuf = Buffer.from([val ? 1 : 0]);
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      typeByte = 0x06; // double
      valBuf = Buffer.alloc(8);
      valBuf.writeDoubleLE(val, 0);
    } else if (val && typeof val === 'object') {
      if (val.type === 'Color3') {
        const c = parseColor3(val.value);
        if (c) {
          typeByte = 0x0c;
          valBuf = Buffer.alloc(12);
          valBuf.writeFloatLE(c.r, 0);
          valBuf.writeFloatLE(c.g, 4);
          valBuf.writeFloatLE(c.b, 8);
        }
      } else if (val.type === 'Vector3') {
        const v = parseVector3(val.value);
        if (v) {
          typeByte = 0x0e;
          valBuf = Buffer.alloc(12);
          valBuf.writeFloatLE(v.x, 0);
          valBuf.writeFloatLE(v.y, 4);
          valBuf.writeFloatLE(v.z, 8);
        }
      } else if (val.type === 'Vector2') {
        const v = parseVector2(val.value);
        if (v) {
          typeByte = 0x0d;
          valBuf = Buffer.alloc(8);
          valBuf.writeFloatLE(v.x, 0);
          valBuf.writeFloatLE(v.y, 4);
        }
      } else if (val.type === 'UDim') {
        const u = parseUDim(val.value);
        if (u) {
          typeByte = 0x09;
          valBuf = Buffer.alloc(8);
          valBuf.writeFloatLE(u.scale, 0);
          valBuf.writeInt32LE(u.offset, 4);
        }
      } else if (val.type === 'UDim2') {
        const u = parseUDim2(val.value);
        if (u) {
          typeByte = 0x0a;
          valBuf = Buffer.alloc(16);
          valBuf.writeFloatLE(u.xs, 0);
          valBuf.writeInt32LE(u.xo, 4);
          valBuf.writeFloatLE(u.ys, 8);
          valBuf.writeInt32LE(u.yo, 12);
        }
      } else if (val.type === 'BrickColor') {
        const n = resolveBrickColorNumber(val.value);
        typeByte = 0x0b;
        valBuf = Buffer.alloc(4);
        valBuf.writeUInt32LE(n, 0);
      } else if (val.type === 'NumberRange') {
        const nr = parseNumberRange(val.value);
        if (nr) {
          typeByte = 0x15;
          valBuf = Buffer.alloc(8);
          valBuf.writeFloatLE(nr.min, 0);
          valBuf.writeFloatLE(nr.max, 4);
        }
      } else {
        // Fallback: store JSON-encoded string attribute
        typeByte = 0x02;
        const strBuf = Buffer.from(JSON.stringify(val), 'utf8');
        valBuf = Buffer.alloc(4 + strBuf.length);
        valBuf.writeUInt32LE(strBuf.length, 0);
        strBuf.copy(valBuf, 4);
      }
    }

    if (typeByte !== null && valBuf !== null) {
      chunks.push(keyLenBuf, keyBuf, Buffer.from([typeByte]), valBuf);
      validCount++;
    }
  }

  if (validCount === 0) return null;
  countBuf.writeUInt32LE(validCount, 0);
  return Buffer.concat([countBuf, ...chunks]).toString('base64');
}

function isObjectRefWrapper(val) {
  return (
    val &&
    typeof val === 'object' &&
    !Array.isArray(val) &&
    (val.$ref !== undefined || val.type === 'Ref' || val.type === 'ObjectRef')
  );
}

function extractRefTarget(val) {
  if (typeof val === 'string') return val;
  if (isObjectRefWrapper(val)) return val.$ref ?? val.value ?? null;
  return null;
}

/**
 * Serializes a single Roblox property into its authentic .rbxlx XML element line.
 */
function serializeProperty(propName, rawValue, className, depth, refResolver) {
  const pad = indent(depth);
  const isBasePart = BASE_PART_CLASSES.has(className);
  const isGui = GUI_OBJECT_CLASSES.has(className);

  // Script Source -> ProtectedString CDATA
  if (propName === 'Source') {
    return `${pad}<ProtectedString name="Source">${wrapCData(sanitizeXmlText(rawValue))}</ProtectedString>`;
  }

  // Object reference properties (PrimaryPart, Part0, Part1, Adornee, CurrentCamera, ObjectValue.Value, explicit $ref)
  const refPropNames = new Set([
    'PrimaryPart',
    'Part0',
    'Part1',
    'Attachment0',
    'Attachment1',
    'Adornee',
    'CurrentCamera',
    'CameraSubject',
    'Part',
    'Target',
    'Subject',
  ]);
  if (
    isObjectRefWrapper(rawValue) ||
    refPropNames.has(propName) ||
    (className === 'ObjectValue' && propName === 'Value')
  ) {
    const target = extractRefTarget(rawValue);
    const resolved = target && refResolver ? refResolver(target) : null;
    return `${pad}<Ref name="${escapeXml(propName)}">${resolved || 'null'}</Ref>`;
  }

  // Explicit typed wrapper objects
  if (rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue) && rawValue.type) {
    const t = rawValue.type;
    const v = rawValue.value;
    if (t === 'Content') {
      const url = String(v || '').trim();
      return url
        ? `${pad}<Content name="${escapeXml(propName)}"><url>${escapeXml(url)}</url></Content>`
        : `${pad}<Content name="${escapeXml(propName)}"><null></null></Content>`;
    }
    if (t === 'String') {
      return `${pad}<string name="${escapeXml(propName)}">${escapeXml(sanitizeXmlText(v))}</string>`;
    }
    if (t === 'Boolean') {
      return `${pad}<bool name="${escapeXml(propName)}">${Boolean(v)}</bool>`;
    }
    if (t === 'Int' || t === 'Integer') {
      return `${pad}<int name="${escapeXml(propName)}">${Math.round(num(v))}</int>`;
    }
    if (t === 'Number' || t === 'Float') {
      return `${pad}<float name="${escapeXml(propName)}">${formatFloat(v)}</float>`;
    }
    if (t === 'Double') {
      return `${pad}<double name="${escapeXml(propName)}">${formatFloat(v)}</double>`;
    }
    if (t === 'NumberRange') {
      const nr = parseNumberRange(v);
      if (nr) {
        return `${pad}<NumberRange name="${escapeXml(propName)}">${formatFloat(nr.min)} ${formatFloat(nr.max)} </NumberRange>`;
      }
    }
    if (t === 'Enum' || t === 'token') {
      const token = resolveEnumToken(propName, rawValue);
      if (token !== null) {
        return `${pad}<token name="${escapeXml(propName)}">${token}</token>`;
      }
      return null;
    }
  }

  // Content URL properties (asset references)
  const contentProps = new Set([
    'MeshId',
    'TextureID',
    'TextureId',
    'Texture',
    'Image',
    'SoundId',
    'AnimationId',
    'Video',
    'SkyboxBk',
    'SkyboxDn',
    'SkyboxFt',
    'SkyboxLf',
    'SkyboxRt',
    'SkyboxUp',
    'MoonTextureId',
    'SunTextureId',
    'ColorMap',
    'NormalMap',
    'MetalnessMap',
    'RoughnessMap',
    'LinkedSource',
  ]);
  if (contentProps.has(propName)) {
    const url = rawValue ? String(rawValue).trim() : '';
    return url
      ? `${pad}<Content name="${escapeXml(propName)}"><url>${escapeXml(url)}</url></Content>`
      : `${pad}<Content name="${escapeXml(propName)}"><null></null></Content>`;
  }

  // BasePart special serialized names
  if (isBasePart && propName === 'Size') {
    const v = parseVector3(rawValue);
    if (v) {
      return [
        `${pad}<Vector3 name="size">`,
        `${pad}\t<X>${formatFloat(v.x)}</X>`,
        `${pad}\t<Y>${formatFloat(v.y)}</Y>`,
        `${pad}\t<Z>${formatFloat(v.z)}</Z>`,
        `${pad}</Vector3>`,
      ].join('\n');
    }
  }

  if (isBasePart && propName === 'Color') {
    const c = parseColor3(rawValue);
    if (c) {
      return `${pad}<Color3uint8 name="Color3uint8">${color3ToUint8(c)}</Color3uint8>`;
    }
  }

  if (isBasePart && propName === 'Shape') {
    const token = resolveEnumToken('Shape', rawValue);
    if (token !== null) {
      return `${pad}<token name="shape">${token}</token>`;
    }
  }

  // Color3 properties
  const colorProps = new Set([
    'Color',
    'Color3',
    'BackgroundColor3',
    'BorderColor3',
    'TextColor3',
    'TextStrokeColor3',
    'PlaceholderColor3',
    'ImageColor3',
    'ScrollBarImageColor3',
    'Ambient',
    'OutdoorAmbient',
    'ColorShift_Top',
    'ColorShift_Bottom',
    'FogColor',
    'Decay',
    'TintColor',
    'FillColor',
    'OutlineColor',
  ]);
  if (colorProps.has(propName) || (className === 'Color3Value' && propName === 'Value')) {
    const c = parseColor3(rawValue);
    if (c) {
      return [
        `${pad}<Color3 name="${escapeXml(propName)}">`,
        `${pad}\t<R>${formatFloat(c.r)}</R>`,
        `${pad}\t<G>${formatFloat(c.g)}</G>`,
        `${pad}\t<B>${formatFloat(c.b)}</B>`,
        `${pad}</Color3>`,
      ].join('\n');
    }
  }

  // BrickColor
  if (propName === 'BrickColor' || propName === 'TeamColor' || (className === 'BrickColorValue' && propName === 'Value')) {
    return `${pad}<int name="${escapeXml(propName)}">${resolveBrickColorNumber(rawValue)}</int>`;
  }

  // Enum tokens (never fall through to <string> or <float>, which causes Roblox Studio publishing errors)
  if (PROPERTY_ENUM_MAP[propName]) {
    const token = resolveEnumToken(propName, rawValue);
    if (token !== null) {
      return `${pad}<token name="${escapeXml(propName)}">${token}</token>`;
    }
    return null;
  }

  // CFrame / CoordinateFrame
  if (
    propName === 'CFrame' ||
    propName === 'CoordinateFrame' ||
    propName === 'Grip' ||
    propName === 'C0' ||
    propName === 'C1' ||
    propName === 'Focus' ||
    (className === 'CFrameValue' && propName === 'Value')
  ) {
    const cf = parseCFrame(rawValue);
    if (cf) {
      return [
        `${pad}<CoordinateFrame name="${escapeXml(propName)}">`,
        `${pad}\t<X>${formatFloat(cf.x)}</X>`,
        `${pad}\t<Y>${formatFloat(cf.y)}</Y>`,
        `${pad}\t<Z>${formatFloat(cf.z)}</Z>`,
        `${pad}\t<R00>${formatFloat(cf.m[0])}</R00>`,
        `${pad}\t<R01>${formatFloat(cf.m[1])}</R01>`,
        `${pad}\t<R02>${formatFloat(cf.m[2])}</R02>`,
        `${pad}\t<R10>${formatFloat(cf.m[3])}</R10>`,
        `${pad}\t<R11>${formatFloat(cf.m[4])}</R11>`,
        `${pad}\t<R12>${formatFloat(cf.m[5])}</R12>`,
        `${pad}\t<R20>${formatFloat(cf.m[6])}</R20>`,
        `${pad}\t<R21>${formatFloat(cf.m[7])}</R21>`,
        `${pad}\t<R22>${formatFloat(cf.m[8])}</R22>`,
        `${pad}</CoordinateFrame>`,
      ].join('\n');
    }
  }

  // UDim2
  if (
    propName === 'CanvasSize' ||
    propName === 'CellSize' ||
    propName === 'CellPadding' ||
    (isGui && (propName === 'Size' || propName === 'Position'))
  ) {
    const u2 = parseUDim2(rawValue);
    if (u2) {
      return [
        `${pad}<UDim2 name="${escapeXml(propName)}">`,
        `${pad}\t<XS>${formatFloat(u2.xs)}</XS>`,
        `${pad}\t<XO>${u2.xo}</XO>`,
        `${pad}\t<YS>${formatFloat(u2.ys)}</YS>`,
        `${pad}\t<YO>${u2.yo}</YO>`,
        `${pad}</UDim2>`,
      ].join('\n');
    }
  }

  // UDim
  if (
    propName === 'Padding' ||
    propName === 'PaddingTop' ||
    propName === 'PaddingBottom' ||
    propName === 'PaddingLeft' ||
    propName === 'PaddingRight' ||
    propName === 'CornerRadius'
  ) {
    const u = parseUDim(rawValue);
    if (u) {
      return [
        `${pad}<UDim name="${escapeXml(propName)}">`,
        `${pad}\t<S>${formatFloat(u.scale)}</S>`,
        `${pad}\t<O>${u.offset}</O>`,
        `${pad}</UDim>`,
      ].join('\n');
    }
  }

  // Rect
  if (propName === 'SliceCenter' || (rawValue && typeof rawValue === 'object' && rawValue.type === 'Rect')) {
    const r = parseRect(rawValue);
    if (r) {
      return [
        `${pad}<Rect2D name="${escapeXml(propName)}">`,
        `${pad}\t<min>`,
        `${pad}\t\t<X>${formatFloat(r.minX)}</X>`,
        `${pad}\t\t<Y>${formatFloat(r.minY)}</Y>`,
        `${pad}\t</min>`,
        `${pad}\t<max>`,
        `${pad}\t\t<X>${formatFloat(r.maxX)}</X>`,
        `${pad}\t\t<Y>${formatFloat(r.maxY)}</Y>`,
        `${pad}\t</max>`,
        `${pad}</Rect2D>`,
      ].join('\n');
    }
  }

  // PhysicalProperties
  if (propName === 'CustomPhysicalProperties' || propName === 'PhysicalProperties') {
    const pp = parsePhysicalProperties(rawValue);
    if (pp) {
      if (!pp.custom) {
        return `${pad}<PhysicalProperties name="CustomPhysicalProperties"><CustomPhysics>false</CustomPhysics></PhysicalProperties>`;
      }
      return [
        `${pad}<PhysicalProperties name="CustomPhysicalProperties">`,
        `${pad}\t<CustomPhysics>true</CustomPhysics>`,
        `${pad}\t<Density>${formatFloat(pp.density)}</Density>`,
        `${pad}\t<Friction>${formatFloat(pp.friction)}</Friction>`,
        `${pad}\t<Elasticity>${formatFloat(pp.elasticity)}</Elasticity>`,
        `${pad}\t<FrictionWeight>${formatFloat(pp.frictionWeight)}</FrictionWeight>`,
        `${pad}\t<ElasticityWeight>${formatFloat(pp.elasticityWeight)}</ElasticityWeight>`,
        `${pad}</PhysicalProperties>`,
      ].join('\n');
    }
  }

  // NumberSequence
  if (
    (rawValue && typeof rawValue === 'object' && rawValue.type === 'NumberSequence') ||
    (className === 'ParticleEmitter' && (propName === 'Size' || propName === 'Transparency' || propName === 'Squash')) ||
    ((className === 'Beam' || className === 'Trail') && propName === 'Transparency')
  ) {
    const ns = parseNumberSequence(rawValue);
    if (ns) {
      const encoded = ns.map((kp) => `${formatFloat(kp.time)} ${formatFloat(kp.value)} ${formatFloat(kp.envelope)}`).join(' ') + ' ';
      return `${pad}<NumberSequence name="${escapeXml(propName)}">${encoded}</NumberSequence>`;
    }
  }

  // ColorSequence
  if (
    (rawValue && typeof rawValue === 'object' && rawValue.type === 'ColorSequence') ||
    ((className === 'ParticleEmitter' || className === 'Beam' || className === 'Trail' || className === 'UIGradient') && propName === 'Color')
  ) {
    const cs = parseColorSequence(rawValue);
    if (cs) {
      const encoded = cs
        .map((kp) => `${formatFloat(kp.time)} ${formatFloat(kp.color.r)} ${formatFloat(kp.color.g)} ${formatFloat(kp.color.b)} 0`)
        .join(' ') + ' ';
      return `${pad}<ColorSequence name="${escapeXml(propName)}">${encoded}</ColorSequence>`;
    }
  }

  // NumberRange
  if (propName === 'Speed' || propName === 'Lifetime' || propName === 'RotSpeed' || propName === 'Rotation' && className === 'ParticleEmitter') {
    const nr = parseNumberRange(rawValue);
    if (nr) {
      return `${pad}<NumberRange name="${escapeXml(propName)}">${formatFloat(nr.min)} ${formatFloat(nr.max)} </NumberRange>`;
    }
  }

  // Vector2
  if (
    propName === 'AnchorPoint' ||
    propName === 'ImageRectOffset' ||
    propName === 'ImageRectSize' ||
    propName === 'SpreadAngle' ||
    propName === 'CanvasSize' ||
    (rawValue && typeof rawValue === 'object' && rawValue.type === 'Vector2')
  ) {
    const v2 = parseVector2(rawValue);
    if (v2) {
      return [
        `${pad}<Vector2 name="${escapeXml(propName)}">`,
        `${pad}\t<X>${formatFloat(v2.x)}</X>`,
        `${pad}\t<Y>${formatFloat(v2.y)}</Y>`,
        `${pad}</Vector2>`,
      ].join('\n');
    }
  }

  // Vector3 (explicit or 3-element array fallback)
  if (
    (rawValue && typeof rawValue === 'object' && rawValue.type === 'Vector3') ||
    propName === 'Scale' ||
    propName === 'Offset' && className === 'SpecialMesh' ||
    propName === 'GripPos' ||
    propName === 'StudsOffset' ||
    propName === 'ExtentsOffset' ||
    (className === 'Vector3Value' && propName === 'Value') ||
    (Array.isArray(rawValue) && rawValue.length === 3 && rawValue.every((x) => typeof x === 'number'))
  ) {
    const v3 = parseVector3(rawValue);
    if (v3) {
      return [
        `${pad}<Vector3 name="${escapeXml(propName)}">`,
        `${pad}\t<X>${formatFloat(v3.x)}</X>`,
        `${pad}\t<Y>${formatFloat(v3.y)}</Y>`,
        `${pad}\t<Z>${formatFloat(v3.z)}</Z>`,
        `${pad}</Vector3>`,
      ].join('\n');
    }
  }

  // 4-element numeric array fallback -> UDim2
  if (Array.isArray(rawValue) && rawValue.length === 4 && rawValue.every((x) => typeof x === 'number')) {
    const u2 = parseUDim2(rawValue);
    if (u2) {
      return [
        `${pad}<UDim2 name="${escapeXml(propName)}">`,
        `${pad}\t<XS>${formatFloat(u2.xs)}</XS>`,
        `${pad}\t<XO>${u2.xo}</XO>`,
        `${pad}\t<YS>${formatFloat(u2.ys)}</YS>`,
        `${pad}\t<YO>${u2.yo}</YO>`,
        `${pad}</UDim2>`,
      ].join('\n');
    }
  }

  // Primitive types
  if (typeof rawValue === 'boolean') {
    return `${pad}<bool name="${escapeXml(propName)}">${rawValue}</bool>`;
  }

  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const intProps = new Set([
      'BorderSizePixel',
      'LayoutOrder',
      'ZIndex',
      'DisplayOrder',
      'MaxVisibleGraphemes',
      'ScrollBarThickness',
      'Priority',
      'TeamColor',
    ]);
    if (className === 'IntValue' && propName === 'Value') {
      return `${pad}<int64 name="Value">${Math.round(rawValue)}</int64>`;
    }
    if (className === 'NumberValue' && propName === 'Value') {
      return `${pad}<double name="Value">${formatFloat(rawValue)}</double>`;
    }
    if (intProps.has(propName)) {
      return `${pad}<int name="${escapeXml(propName)}">${Math.round(rawValue)}</int>`;
    }
    return `${pad}<float name="${escapeXml(propName)}">${formatFloat(rawValue)}</float>`;
  }

  if (typeof rawValue === 'string') {
    return `${pad}<string name="${escapeXml(propName)}">${escapeXml(sanitizeXmlText(rawValue))}</string>`;
  }

  if (rawValue === null || rawValue === undefined) {
    return null;
  }

  // Fallback for unrecognized structured objects -> JSON string
  let jsonText = '';
  try {
    jsonText = JSON.stringify(rawValue);
  } catch {
    jsonText = String(rawValue);
  }
  return `${pad}<string name="${escapeXml(propName)}">${escapeXml(sanitizeXmlText(jsonText))}</string>`;
}

module.exports = {
  parseColor3,
  color3ToUint8,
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
  resolveEnumToken,
  resolveBrickColorNumber,
  encodeTagsBinary,
  encodeAttributesBinary,
  isObjectRefWrapper,
  extractRefTarget,
  serializeProperty,
  formatFloat,
  eulerToMatrix,
};
