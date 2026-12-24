'use strict';

/**
 * Strict pure-Node.js XML parser & Roblox .rbxlx schema validator.
 * Rejects XXE / DOCTYPE / ENTITY declarations, malformed tags, unclosed CDATA,
 * mismatched open/close tags, and non-Roblox root documents before uncompiling.
 */

const { ENUMS, PROPERTY_ENUM_MAP } = require('./constants');

const MAX_NESTING_DEPTH = 512;

const KNOWN_PROP_TAGS = new Set([
  'string',
  'bool',
  'int',
  'int64',
  'float',
  'double',
  'token',
  'Vector3',
  'Vector2',
  'Vector3int16',
  'Vector2int16',
  'Color3',
  'Color3uint8',
  'CoordinateFrame',
  'OptionalCoordinateFrame',
  'UDim',
  'UDim2',
  'Rect2D',
  'PhysicalProperties',
  'NumberSequence',
  'ColorSequence',
  'NumberRange',
  'Ref',
  'Content',
  'ProtectedString',
  'BinaryString',
  'SharedString',
  'UniqueId',
  'Font',
  'BrickColor',
  'Faces',
  'Axes',
  'Ray',
  'SecurityCapabilities',
  'NetAssetRef',
]);

function decodeXmlEntities(str) {
  if (!str || str.indexOf('&') === -1) return str;
  return str.replace(/&(amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-fA-F]+));/g, (match, name, dec, hex) => {
    if (name === 'amp') return '&';
    if (name === 'lt') return '<';
    if (name === 'gt') return '>';
    if (name === 'quot') return '"';
    if (name === 'apos') return "'";
    if (dec) {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (hex) {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

function getLineCol(source, offset) {
  let line = 1;
  let col = 1;
  const limit = Math.min(offset, source.length);
  for (let i = 0; i < limit; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { line, col };
}

function parseAttributes(attrText, source, baseOffset, errors) {
  const attrs = {};
  let i = 0;
  const len = attrText.length;

  while (i < len) {
    while (i < len && /\s/.test(attrText[i])) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrText[i])) i++;
    const name = attrText.slice(nameStart, i);
    if (!name || !/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(name)) {
      const pos = getLineCol(source, baseOffset + nameStart);
      errors.push({
        severity: 'error',
        code: 'invalid_attribute',
        line: pos.line,
        column: pos.col,
        message: `Invalid XML attribute name "${name || attrText[i]}".`,
      });
      return attrs;
    }

    while (i < len && /\s/.test(attrText[i])) i++;
    if (attrText[i] !== '=') {
      const pos = getLineCol(source, baseOffset + i);
      errors.push({
        severity: 'error',
        code: 'missing_attr_equals',
        line: pos.line,
        column: pos.col,
        message: `Attribute "${name}" is missing "=".`,
      });
      return attrs;
    }
    i++;
    while (i < len && /\s/.test(attrText[i])) i++;

    const quote = attrText[i];
    if (quote !== '"' && quote !== "'") {
      const pos = getLineCol(source, baseOffset + i);
      errors.push({
        severity: 'error',
        code: 'unquoted_attribute',
        line: pos.line,
        column: pos.col,
        message: `Attribute "${name}" value must be quoted.`,
      });
      return attrs;
    }
    i++;

    const valStart = i;
    const valEnd = attrText.indexOf(quote, i);
    if (valEnd === -1) {
      const pos = getLineCol(source, baseOffset + valStart);
      errors.push({
        severity: 'error',
        code: 'unclosed_attribute_quote',
        line: pos.line,
        column: pos.col,
        message: `Unclosed quote for attribute "${name}".`,
      });
      return attrs;
    }

    attrs[name] = decodeXmlEntities(attrText.slice(valStart, valEnd));
    i = valEnd + 1;
  }

  return attrs;
}

/**
 * Parses raw XML string into a lightweight AST node tree while enforcing strict safety rules.
 */
function parseStrictXml(rawXml) {
  const errors = [];
  const warnings = [];

  if (typeof rawXml !== 'string') {
    return {
      valid: false,
      errors: [{ severity: 'error', code: 'invalid_input', line: 1, column: 1, message: 'XML content must be a UTF-8 string.' }],
      warnings,
      root: null,
    };
  }

  // Strip UTF-8 BOM if present
  const xml = rawXml.charCodeAt(0) === 0xfeff ? rawXml.slice(1) : rawXml;
  if (!xml.trim()) {
    return {
      valid: false,
      errors: [{ severity: 'error', code: 'empty_xml', line: 1, column: 1, message: 'Uploaded XML/.rbxlx file is empty.' }],
      warnings,
      root: null,
    };
  }

  // Detect binary .rbxl files uploaded with wrong extension
  if (xml.startsWith('<roblox!')) {
    return {
      valid: false,
      errors: [
        {
          severity: 'error',
          code: 'binary_rbxl_not_supported',
          line: 1,
          column: 1,
          message: 'Binary Roblox place files (.rbxl) cannot be uncompiled here. Save/export the place from Roblox Studio as XML (.rbxlx) and upload again.',
        },
      ],
      warnings,
      root: null,
    };
  }

  const stack = [];
  let root = null;
  let i = 0;
  const len = xml.length;
  let elementCount = 0;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      const trailing = xml.slice(i);
      if (stack.length > 0) {
        stack[stack.length - 1].textParts.push(decodeXmlEntities(trailing));
      } else if (trailing.trim()) {
        const pos = getLineCol(xml, i);
        errors.push({
          severity: 'error',
          code: 'unexpected_text',
          line: pos.line,
          column: pos.col,
          message: 'Unexpected text content outside root XML element.',
        });
      }
      break;
    }

    if (lt > i) {
      const textChunk = xml.slice(i, lt);
      if (stack.length > 0) {
        stack[stack.length - 1].textParts.push(decodeXmlEntities(textChunk));
      } else if (textChunk.trim()) {
        const pos = getLineCol(xml, i);
        errors.push({
          severity: 'error',
          code: 'unexpected_text_before_root',
          line: pos.line,
          column: pos.col,
          message: 'Unexpected text before the <roblox> root element.',
        });
      }
    }

    // Comment <!-- ... -->
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      if (end === -1) {
        const pos = getLineCol(xml, lt);
        errors.push({ severity: 'error', code: 'unclosed_comment', line: pos.line, column: pos.col, message: 'Unclosed XML comment.' });
        break;
      }
      i = end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      if (end === -1) {
        const pos = getLineCol(xml, lt);
        errors.push({ severity: 'error', code: 'unclosed_cdata', line: pos.line, column: pos.col, message: 'Unclosed <![CDATA[ section.' });
        break;
      }
      if (stack.length === 0) {
        const pos = getLineCol(xml, lt);
        errors.push({ severity: 'error', code: 'cdata_outside_root', line: pos.line, column: pos.col, message: 'CDATA section is not allowed outside root element.' });
        break;
      }
      // Preserve CDATA content verbatim without entity decoding!
      stack[stack.length - 1].textParts.push(xml.slice(lt + 9, end));
      i = end + 3;
      continue;
    }

    // Reject DOCTYPE / ENTITY declarations (prevents XXE & entity expansion bombs)
    if (xml.startsWith('<!DOCTYPE', lt) || xml.startsWith('<!doctype', lt) || xml.startsWith('<!ENTITY', lt) || xml.startsWith('<!entity', lt)) {
      const pos = getLineCol(xml, lt);
      errors.push({
        severity: 'error',
        code: 'forbidden_declaration',
        line: pos.line,
        column: pos.col,
        message: 'DOCTYPE and ENTITY declarations are rejected for security. Remove them before uploading.',
      });
      return { valid: false, errors, warnings, root: null };
    }

    // XML declaration / Processing instruction <?xml ... ?>
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      if (end === -1) {
        const pos = getLineCol(xml, lt);
        errors.push({ severity: 'error', code: 'unclosed_pi', line: pos.line, column: pos.col, message: 'Unclosed XML processing instruction.' });
        break;
      }
      i = end + 2;
      continue;
    }

    // Closing tag </tagName>
    if (xml.startsWith('</', lt)) {
      const gt = xml.indexOf('>', lt + 2);
      if (gt === -1) {
        const pos = getLineCol(xml, lt);
        errors.push({ severity: 'error', code: 'unclosed_end_tag', line: pos.line, column: pos.col, message: 'Unclosed closing tag.' });
        break;
      }
      const closeName = xml.slice(lt + 2, gt).trim();
      if (stack.length === 0) {
        const pos = getLineCol(xml, lt);
        errors.push({ severity: 'error', code: 'unexpected_end_tag', line: pos.line, column: pos.col, message: `Unexpected closing tag </${closeName}>.` });
        break;
      }
      const top = stack.pop();
      if (top.tag !== closeName) {
        const pos = getLineCol(xml, lt);
        errors.push({
          severity: 'error',
          code: 'mismatched_tag',
          line: pos.line,
          column: pos.col,
          message: `Mismatched XML tag: expected </${top.tag}> but found </${closeName}>.`,
        });
        break;
      }
      top.text = top.textParts.join('');
      delete top.textParts;
      i = gt + 1;
      continue;
    }

    // Opening or self-closing tag <tagName ...> or <tagName .../>
    // Find closing '>' respecting quotes
    let gt = -1;
    let inQuote = null;
    for (let j = lt + 1; j < len; j++) {
      const ch = xml[j];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }

    if (gt === -1) {
      const pos = getLineCol(xml, lt);
      errors.push({ severity: 'error', code: 'unclosed_start_tag', line: pos.line, column: pos.col, message: 'Unclosed XML start tag.' });
      break;
    }

    let inner = xml.slice(lt + 1, gt);
    const selfClosing = inner.endsWith('/');
    if (selfClosing) {
      inner = inner.slice(0, -1);
    }

    const match = inner.match(/^([A-Za-z_:][A-Za-z0-9_.:-]*)/);
    if (!match) {
      const pos = getLineCol(xml, lt);
      errors.push({ severity: 'error', code: 'invalid_tag_name', line: pos.line, column: pos.col, message: `Invalid XML tag near "${inner.slice(0, 24)}".` });
      break;
    }

    const tagName = match[1];
    const attrText = inner.slice(tagName.length);
    const attrs = attrText.trim()
      ? parseAttributes(attrText, xml, lt + 1 + tagName.length, errors)
      : {};

    if (errors.length >= 25) {
      errors.push({ severity: 'error', code: 'too_many_errors', line: 1, column: 1, message: 'Stopped parsing after 25 XML syntax errors.' });
      break;
    }

    const node = {
      tag: tagName,
      attrs,
      children: [],
      textParts: [],
      text: '',
      offset: lt,
    };

    elementCount++;

    if (stack.length > 0) {
      if (stack.length >= MAX_NESTING_DEPTH) {
        const pos = getLineCol(xml, lt);
        errors.push({
          severity: 'error',
          code: 'max_depth_exceeded',
          line: pos.line,
          column: pos.col,
          message: `XML nesting exceeds safe depth limit (${MAX_NESTING_DEPTH}).`,
        });
        break;
      }
      stack[stack.length - 1].children.push(node);
    } else if (!root) {
      root = node;
    } else {
      const pos = getLineCol(xml, lt);
      errors.push({
        severity: 'error',
        code: 'multiple_roots',
        line: pos.line,
        column: pos.col,
        message: `Multiple root elements detected (<${root.tag}> and <${tagName}>).`,
      });
      break;
    }

    if (selfClosing) {
      node.text = '';
      delete node.textParts;
    } else {
      stack.push(node);
    }

    i = gt + 1;
  }

  if (errors.length === 0 && stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    const pos = getLineCol(xml, unclosed.offset);
    errors.push({
      severity: 'error',
      code: 'unclosed_element',
      line: pos.line,
      column: pos.col,
      message: `Unclosed XML element <${unclosed.tag}>.`,
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    root,
    elementCount,
    byteLength: Buffer.byteLength(xml, 'utf8'),
  };
}

/**
 * Validates an uploaded .rbxlx / .xml document for BOTH well-formed XML syntax
 * and authentic Roblox Place XML schema structure.
 */
function validateRobloxXml(rawXml) {
  const parsed = parseStrictXml(rawXml);
  const errors = [...parsed.errors];
  const warnings = [...parsed.warnings];

  const classBreakdown = {};
  const services = [];
  const referents = new Set();
  const duplicateReferents = [];
  let itemCount = 0;
  let scriptCount = 0;

  if (!parsed.valid || !parsed.root) {
    return {
      valid: false,
      errorCount: errors.length,
      warningCount: warnings.length,
      errors,
      warnings,
      stats: {
        byteLength: parsed.byteLength || 0,
        elementCount: parsed.elementCount || 0,
        itemCount: 0,
        scriptCount: 0,
        services: [],
        classBreakdown: {},
      },
      root: null,
    };
  }

  const root = parsed.root;
  if (root.tag !== 'roblox') {
    const pos = getLineCol(rawXml, root.offset || 0);
    errors.push({
      severity: 'error',
      code: 'invalid_root_element',
      line: pos.line,
      column: pos.col,
      message: `Root element must be <roblox>, found <${root.tag}>.`,
    });
  } else {
    const version = root.attrs.version;
    if (version && version !== '4') {
      warnings.push({
        severity: 'warning',
        code: 'unexpected_version',
        line: 1,
        column: 1,
        message: `Expected Roblox XML version="4", found version="${version}". Will attempt to uncompile anyway.`,
      });
    }
  }

  function inspectItem(node, depth) {
    if (node.tag !== 'Item') return;
    itemCount++;
    const className = node.attrs.class;
    const referent = node.attrs.referent;

    if (!className || !/^[A-Za-z][A-Za-z0-9_]*$/.test(className)) {
      const pos = getLineCol(rawXml, node.offset || 0);
      errors.push({
        severity: 'error',
        code: 'invalid_item_class',
        line: pos.line,
        column: pos.col,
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
        duplicateReferents.push(referent);
        warnings.push({
          severity: 'warning',
          code: 'duplicate_referent',
          line: getLineCol(rawXml, node.offset || 0).line,
          column: 1,
          message: `Duplicate referent "${referent}" detected; a unique ID will be generated during uncompile.`,
        });
      } else {
        referents.add(referent);
      }
    }

    for (const child of node.children) {
      if (child.tag === 'Properties') {
        for (const prop of child.children) {
          const propName = prop.attrs.name || '';
          const propPos = getLineCol(rawXml, prop.offset || 0);
          if (!KNOWN_PROP_TAGS.has(prop.tag)) {
            warnings.push({
              severity: 'warning',
              code: 'unknown_property_tag',
              line: propPos.line,
              column: propPos.col,
              message: `Unrecognized property element <${prop.tag} name="${propName}">; preserved as string fallback.`,
            });
          } else if (prop.tag === 'token') {
            const tokenText = (prop.textParts ? prop.textParts.join('') : prop.text || '').trim();
            if (!/^-?\d+$/.test(tokenText)) {
              errors.push({
                severity: 'error',
                code: 'invalid_token_value',
                line: propPos.line,
                column: propPos.col,
                property: propName,
                message: `<token name="${propName}"> must contain an integer Enum value, found "${tokenText}".`,
              });
            } else {
              const enumType = PROPERTY_ENUM_MAP[propName];
              const numVal = parseInt(tokenText, 10);
              if (enumType && ENUMS[enumType]) {
                const validNums = Object.values(ENUMS[enumType]);
                if (!validNums.includes(numVal)) {
                  warnings.push({
                    severity: 'warning',
                    code: 'unknown_enum_token_value',
                    line: propPos.line,
                    column: propPos.col,
                    property: propName,
                    message: `<token name="${propName}">${numVal}</token> is not a known Enum.${enumType} integer value.`,
                  });
                }
              }
            }
          } else if (
            PROPERTY_ENUM_MAP[propName] &&
            (prop.tag === 'string' || prop.tag === 'float' || prop.tag === 'double' || prop.tag === 'int' || prop.tag === 'int64')
          ) {
            errors.push({
              severity: 'error',
              code: 'enum_wrong_xml_tag',
              line: propPos.line,
              column: propPos.col,
              property: propName,
              message: `Enum property "${propName}" (Enum.${PROPERTY_ENUM_MAP[propName]}) must use <token name="${propName}">integer</token>, not <${prop.tag}>.`,
            });
          }
        }
      } else if (child.tag === 'Item') {
        inspectItem(child, depth + 1);
      }
    }
  }

  for (const child of root.children) {
    if (child.tag === 'Item') {
      inspectItem(child, 1);
    }
  }

  if (errors.length === 0 && itemCount === 0) {
    errors.push({
      severity: 'error',
      code: 'no_instances',
      line: 1,
      column: 1,
      message: 'Valid <roblox> wrapper found, but it contains zero <Item> instances.',
    });
  }

  return {
    valid: errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors,
    warnings: warnings.slice(0, 100),
    stats: {
      byteLength: parsed.byteLength,
      elementCount: parsed.elementCount,
      itemCount,
      scriptCount,
      services,
      classBreakdown,
      version: root.attrs.version || null,
      referentCount: referents.size,
      duplicateReferentCount: duplicateReferents.length,
    },
    root,
  };
}

function resolveEnumIntegerForFix(propName, rawValue) {
  const cleaned = decodeXmlEntities(String(rawValue || '')).trim();
  if (/^-?\d+$/.test(cleaned)) {
    return parseInt(cleaned, 10);
  }
  const fullMatch = cleaned.match(/^Enum\.([^.]+)\.(.+)$/);
  if (fullMatch) {
    const [, enumType, itemName] = fullMatch;
    const table = ENUMS[enumType];
    if (table) {
      if (table[itemName] !== undefined) return table[itemName];
      const ci = Object.keys(table).find((k) => k.toLowerCase() === itemName.toLowerCase());
      if (ci) return table[ci];
    }
  }
  const enumType = PROPERTY_ENUM_MAP[propName];
  if (enumType && ENUMS[enumType]) {
    const table = ENUMS[enumType];
    if (table[cleaned] !== undefined) return table[cleaned];
    const ci = Object.keys(table).find((k) => k.toLowerCase() === cleaned.toLowerCase());
    if (ci) return table[ci];
  }
  return null;
}

/**
 * Safely converts known Enum properties mistakenly serialized as <string>, <int>, <int64>,
 * <float>, <double>, or non-integer <token> into valid <token name="...">integer</token>.
 * Leaves plain <string> properties (Name, Text, etc.) and CDATA sections untouched.
 */
function fixEnumTagsToTokens(rawXml) {
  if (typeof rawXml !== 'string') {
    return { xml: rawXml, fixedCount: 0, changes: [], unresolved: [] };
  }
  const changes = [];
  const unresolved = [];

  // Process only inside <Properties>...</Properties> and skip CDATA blocks
  const xml = rawXml.replace(/(<Properties\b[^>]*>)([\s\S]*?)(<\/Properties>)/g, (_full, open, body, close) => {
    const updatedBody = body.replace(
      /<(string|token|int|int64|float|double)\s+name="([^"]+)">([\s\S]*?)<\/\1>/g,
      (match, tag, propName, inner) => {
        if (!PROPERTY_ENUM_MAP[propName]) return match;
        if (inner.includes('<![CDATA[')) return match;
        const trimmed = inner.trim();
        if (tag === 'token' && /^-?\d+$/.test(trimmed)) {
          return match; // Already valid integer <token>
        }
        const resolved = resolveEnumIntegerForFix(propName, trimmed);
        if (resolved === null) {
          unresolved.push({ property: propName, tag, value: trimmed });
          return match;
        }
        changes.push({
          property: propName,
          fromTag: tag,
          fromValue: trimmed,
          toToken: resolved,
          enumType: PROPERTY_ENUM_MAP[propName],
        });
        return `<token name="${propName}">${resolved}</token>`;
      }
    );
    return `${open}${updatedBody}${close}`;
  });

  return {
    xml,
    fixedCount: changes.length,
    changes,
    unresolved,
  };
}

module.exports = {
  decodeXmlEntities,
  parseStrictXml,
  validateRobloxXml,
  fixEnumTagsToTokens,
};
