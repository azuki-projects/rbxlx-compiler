'use strict';

/**
 * Strict pure-Node.js XML parser & Roblox .rbxlx schema validator.
 * Provides both:
 *  - In-memory fast O(N) parsing/validation (parseStrictXml, validateRobloxXml)
 *  - True constant-memory streaming file parsing/validation/token-fixing
 *    (streamParseRobloxXmlFile, validateRobloxXmlFile, fixEnumTagsToTokensFile)
 *
 * Rejects XXE / DOCTYPE / ENTITY declarations, malformed tags, unclosed CDATA,
 * mismatched open/close tags, and non-Roblox root documents before uncompiling.
 */

const fs = require('fs');
const { ENUMS, PROPERTY_ENUM_MAP } = require('./constants');

const MAX_NESTING_DEPTH = 512;
const MAX_ERRORS = 50;
const MAX_WARNINGS = 100;
const STREAM_CHUNK_BYTES = 1024 * 1024; // 1 MB chunks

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

// Precompute Set of valid integer values per Enum for O(1) lookup
const ENUM_VALID_VALUES = {};
for (const [enumType, table] of Object.entries(ENUMS)) {
  ENUM_VALID_VALUES[enumType] = new Set(Object.values(table));
}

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

function advanceLineCol(state, str, start, end) {
  let line = state.line;
  let col = state.col;
  for (let i = start; i < end; i++) {
    if (str.charCodeAt(i) === 10) {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  state.line = line;
  state.col = col;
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

function parseAttributes(attrText, line, col, errors) {
  const attrs = {};
  let i = 0;
  const len = attrText.length;

  while (i < len) {
    while (i < len && attrText.charCodeAt(i) <= 32) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len) {
      const c = attrText.charCodeAt(i);
      if (c <= 32 || c === 61 || c === 47 || c === 62) break; // ws, =, /, >
      i++;
    }
    const name = attrText.slice(nameStart, i);
    if (!name || !/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(name)) {
      if (errors.length < MAX_ERRORS) {
        errors.push({
          severity: 'error',
          code: 'invalid_attribute',
          line,
          column: col + nameStart,
          message: `Invalid XML attribute name "${name || attrText[i]}".`,
        });
      }
      return attrs;
    }

    while (i < len && attrText.charCodeAt(i) <= 32) i++;
    if (attrText[i] !== '=') {
      if (errors.length < MAX_ERRORS) {
        errors.push({
          severity: 'error',
          code: 'missing_attr_equals',
          line,
          column: col + i,
          message: `Attribute "${name}" is missing "=".`,
        });
      }
      return attrs;
    }
    i++;
    while (i < len && attrText.charCodeAt(i) <= 32) i++;

    const quote = attrText[i];
    if (quote !== '"' && quote !== "'") {
      if (errors.length < MAX_ERRORS) {
        errors.push({
          severity: 'error',
          code: 'unquoted_attribute',
          line,
          column: col + i,
          message: `Attribute "${name}" value must be quoted.`,
        });
      }
      return attrs;
    }
    i++;

    const valStart = i;
    const valEnd = attrText.indexOf(quote, i);
    if (valEnd === -1) {
      if (errors.length < MAX_ERRORS) {
        errors.push({
          severity: 'error',
          code: 'unclosed_attribute_quote',
          line,
          column: col + valStart,
          message: `Unclosed quote for attribute "${name}".`,
        });
      }
      return attrs;
    }

    const rawVal = attrText.slice(valStart, valEnd);
    attrs[name] = rawVal.indexOf('&') === -1 ? rawVal : decodeXmlEntities(rawVal);
    i = valEnd + 1;
  }

  return attrs;
}

/**
 * In-memory O(N) strict XML parser producing a lightweight AST (for small/medium XML strings).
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

  const xml = rawXml.charCodeAt(0) === 0xfeff ? rawXml.slice(1) : rawXml;
  if (!xml.trim()) {
    return {
      valid: false,
      errors: [{ severity: 'error', code: 'empty_xml', line: 1, column: 1, message: 'Uploaded XML/.rbxlx file is empty.' }],
      warnings,
      root: null,
    };
  }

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

  const pos = { line: 1, col: 1 };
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
        stack[stack.length - 1].textParts.push(trailing.indexOf('&') === -1 ? trailing : decodeXmlEntities(trailing));
      } else if (trailing.trim()) {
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
        stack[stack.length - 1].textParts.push(textChunk.indexOf('&') === -1 ? textChunk : decodeXmlEntities(textChunk));
      } else if (textChunk.trim()) {
        errors.push({
          severity: 'error',
          code: 'unexpected_text_before_root',
          line: pos.line,
          column: pos.col,
          message: 'Unexpected text before the <roblox> root element.',
        });
      }
      advanceLineCol(pos, xml, i, lt);
    }

    const tagLine = pos.line;
    const tagCol = pos.col;

    // Comment <!-- ... -->
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      if (end === -1) {
        errors.push({ severity: 'error', code: 'unclosed_comment', line: tagLine, column: tagCol, message: 'Unclosed XML comment.' });
        break;
      }
      advanceLineCol(pos, xml, lt, end + 3);
      i = end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      if (end === -1) {
        errors.push({ severity: 'error', code: 'unclosed_cdata', line: tagLine, column: tagCol, message: 'Unclosed <![CDATA[ section.' });
        break;
      }
      if (stack.length === 0) {
        errors.push({ severity: 'error', code: 'cdata_outside_root', line: tagLine, column: tagCol, message: 'CDATA section is not allowed outside root element.' });
        break;
      }
      stack[stack.length - 1].textParts.push(xml.slice(lt + 9, end));
      advanceLineCol(pos, xml, lt, end + 3);
      i = end + 3;
      continue;
    }

    // Reject DOCTYPE / ENTITY declarations (prevents XXE & entity expansion bombs)
    if (xml.startsWith('<!DOCTYPE', lt) || xml.startsWith('<!doctype', lt) || xml.startsWith('<!ENTITY', lt) || xml.startsWith('<!entity', lt)) {
      errors.push({
        severity: 'error',
        code: 'forbidden_declaration',
        line: tagLine,
        column: tagCol,
        message: 'DOCTYPE and ENTITY declarations are rejected for security. Remove them before uploading.',
      });
      return { valid: false, errors, warnings, root: null };
    }

    // XML declaration / Processing instruction <?xml ... ?>
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      if (end === -1) {
        errors.push({ severity: 'error', code: 'unclosed_pi', line: tagLine, column: tagCol, message: 'Unclosed XML processing instruction.' });
        break;
      }
      advanceLineCol(pos, xml, lt, end + 2);
      i = end + 2;
      continue;
    }

    // Closing tag </tagName>
    if (xml.startsWith('</', lt)) {
      const gt = xml.indexOf('>', lt + 2);
      if (gt === -1) {
        errors.push({ severity: 'error', code: 'unclosed_end_tag', line: tagLine, column: tagCol, message: 'Unclosed closing tag.' });
        break;
      }
      const closeName = xml.slice(lt + 2, gt).trim();
      if (stack.length === 0) {
        errors.push({ severity: 'error', code: 'unexpected_end_tag', line: tagLine, column: tagCol, message: `Unexpected closing tag </${closeName}>.` });
        break;
      }
      const top = stack.pop();
      if (top.tag !== closeName) {
        errors.push({
          severity: 'error',
          code: 'mismatched_tag',
          line: tagLine,
          column: tagCol,
          message: `Mismatched XML tag: expected </${top.tag}> but found </${closeName}>.`,
        });
        break;
      }
      top.text = top.textParts.length === 1 ? top.textParts[0] : top.textParts.join('');
      delete top.textParts;
      advanceLineCol(pos, xml, lt, gt + 1);
      i = gt + 1;
      continue;
    }

    // Opening or self-closing tag <tagName ...> or <tagName .../>
    let gt = -1;
    let inQuote = 0;
    for (let j = lt + 1; j < len; j++) {
      const ch = xml.charCodeAt(j);
      if (inQuote) {
        if (ch === inQuote) inQuote = 0;
      } else if (ch === 34 || ch === 39) {
        inQuote = ch;
      } else if (ch === 62) {
        gt = j;
        break;
      }
    }

    if (gt === -1) {
      errors.push({ severity: 'error', code: 'unclosed_start_tag', line: tagLine, column: tagCol, message: 'Unclosed XML start tag.' });
      break;
    }

    let innerEnd = gt;
    const selfClosing = xml.charCodeAt(gt - 1) === 47;
    if (selfClosing) innerEnd = gt - 1;

    let nameEnd = lt + 1;
    while (nameEnd < innerEnd) {
      const c = xml.charCodeAt(nameEnd);
      if (c <= 32) break;
      nameEnd++;
    }
    const tagName = xml.slice(lt + 1, nameEnd);
    if (!tagName || !/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(tagName)) {
      errors.push({ severity: 'error', code: 'invalid_tag_name', line: tagLine, column: tagCol, message: `Invalid XML tag near "${tagName.slice(0, 24)}".` });
      break;
    }

    const attrs =
      nameEnd < innerEnd
        ? parseAttributes(xml.slice(nameEnd, innerEnd), tagLine, tagCol + 1 + tagName.length, errors)
        : {};

    if (errors.length >= 25) {
      errors.push({ severity: 'error', code: 'too_many_errors', line: tagLine, column: tagCol, message: 'Stopped parsing after 25 XML syntax errors.' });
      break;
    }

    const node = {
      tag: tagName,
      attrs,
      children: [],
      textParts: [],
      text: '',
      line: tagLine,
      col: tagCol,
    };

    elementCount++;

    if (stack.length > 0) {
      if (stack.length >= MAX_NESTING_DEPTH) {
        errors.push({
          severity: 'error',
          code: 'max_depth_exceeded',
          line: tagLine,
          column: tagCol,
          message: `XML nesting exceeds safe depth limit (${MAX_NESTING_DEPTH}).`,
        });
        break;
      }
      stack[stack.length - 1].children.push(node);
    } else if (!root) {
      root = node;
    } else {
      errors.push({
        severity: 'error',
        code: 'multiple_roots',
        line: tagLine,
        column: tagCol,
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

    advanceLineCol(pos, xml, lt, gt + 1);
    i = gt + 1;
  }

  if (errors.length === 0 && stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    errors.push({
      severity: 'error',
      code: 'unclosed_element',
      line: unclosed.line || 1,
      column: unclosed.col || 1,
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
 * Validates an uploaded .rbxlx / .xml string for BOTH well-formed XML syntax
 * and authentic Roblox Place XML schema structure (O(N) — no repeated line scans).
 */
function validateRobloxXml(rawXml) {
  const parsed = parseStrictXml(rawXml);
  const errors = [...parsed.errors];
  const warnings = [...parsed.warnings];
  let errorCount = errors.length;
  let warningCount = warnings.length;

  function addError(err) {
    errorCount++;
    if (errors.length < MAX_ERRORS) errors.push(err);
  }
  function addWarning(warn) {
    warningCount++;
    if (warnings.length < MAX_WARNINGS) warnings.push(warn);
  }

  const classBreakdown = {};
  const services = [];
  const referents = new Set();
  let duplicateReferentCount = 0;
  let itemCount = 0;
  let scriptCount = 0;

  if (!parsed.valid || !parsed.root) {
    return {
      valid: false,
      errorCount,
      warningCount,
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
    addError({
      severity: 'error',
      code: 'invalid_root_element',
      line: root.line || 1,
      column: root.col || 1,
      message: `Root element must be <roblox>, found <${root.tag}>.`,
    });
  } else {
    const version = root.attrs.version;
    if (version && version !== '4') {
      addWarning({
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
      addError({
        severity: 'error',
        code: 'invalid_item_class',
        line: node.line || 1,
        column: node.col || 1,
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
          line: node.line || 1,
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
          const tag = prop.tag;
          if (!KNOWN_PROP_TAGS.has(tag)) {
            addWarning({
              severity: 'warning',
              code: 'unknown_property_tag',
              line: prop.line || 1,
              column: prop.col || 1,
              message: `Unrecognized property element <${tag} name="${propName}">; preserved as string fallback.`,
            });
          } else if (tag === 'token') {
            const tokenText = (prop.text || '').trim();
            if (!/^-?\d+$/.test(tokenText)) {
              addError({
                severity: 'error',
                code: 'invalid_token_value',
                line: prop.line || 1,
                column: prop.col || 1,
                property: propName,
                message: `<token name="${propName}"> must contain an integer Enum value, found "${tokenText}".`,
              });
            } else {
              const enumType = PROPERTY_ENUM_MAP[propName];
              if (enumType && ENUM_VALID_VALUES[enumType]) {
                const numVal = parseInt(tokenText, 10);
                if (!ENUM_VALID_VALUES[enumType].has(numVal)) {
                  addWarning({
                    severity: 'warning',
                    code: 'unknown_enum_token_value',
                    line: prop.line || 1,
                    column: prop.col || 1,
                    property: propName,
                    message: `<token name="${propName}">${numVal}</token> is not a known Enum.${enumType} integer value.`,
                  });
                }
              }
            }
          } else if (
            PROPERTY_ENUM_MAP[propName] &&
            (tag === 'string' || tag === 'float' || tag === 'double' || tag === 'int' || tag === 'int64')
          ) {
            addError({
              severity: 'error',
              code: 'enum_wrong_xml_tag',
              line: prop.line || 1,
              column: prop.col || 1,
              property: propName,
              message: `Enum property "${propName}" (Enum.${PROPERTY_ENUM_MAP[propName]}) must use <token name="${propName}">integer</token>, not <${tag}>.`,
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

  if (errorCount === 0 && itemCount === 0) {
    addError({
      severity: 'error',
      code: 'no_instances',
      line: 1,
      column: 1,
      message: 'Valid <roblox> wrapper found, but it contains zero <Item> instances.',
    });
  }

  return {
    valid: errorCount === 0,
    errorCount,
    warningCount,
    errors,
    warnings,
    stats: {
      byteLength: parsed.byteLength,
      elementCount: parsed.elementCount,
      itemCount,
      scriptCount,
      services,
      classBreakdown,
      version: root.attrs.version || null,
      referentCount: referents.size,
      duplicateReferentCount,
    },
    root,
  };
}

function yieldEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Constant-memory streaming SAX-style XML parser for large .rbxlx / .xml files.
 * Calls handlers.onOpenElement(tag, attrs, line, col, selfClosing),
 * handlers.onText(text, isCdata), and handlers.onCloseElement(tag, line, col).
 */
async function streamParseRobloxXmlFile(filePath, handlers, onProgress) {
  const stat = fs.statSync(filePath);
  const totalBytes = stat.size;
  const errors = [];
  let errorCount = 0;

  function addError(err) {
    errorCount++;
    if (errors.length < MAX_ERRORS) errors.push(err);
  }

  if (totalBytes === 0) {
    addError({ severity: 'error', code: 'empty_xml', line: 1, column: 1, message: 'Uploaded XML/.rbxlx file is empty.' });
    return { valid: false, errors, errorCount, elementCount: 0, byteLength: 0 };
  }

  const stream = fs.createReadStream(filePath, {
    encoding: 'utf8',
    highWaterMark: STREAM_CHUNK_BYTES,
  });

  const pos = { line: 1, col: 1 };
  const tagStack = [];
  let buffer = '';
  let bytesRead = 0;
  let elementCount = 0;
  let hasRoot = false;
  let firstChunk = true;
  let aborted = false;

  async function processBuffer(isFinal) {
    let i = 0;
    const len = buffer.length;

    if (firstChunk && len > 0) {
      if (len < 10 && !isFinal) return;
      firstChunk = false;
      if (buffer.charCodeAt(0) === 0xfeff) {
        i = 1;
      }
      if (buffer.startsWith('<roblox!', i)) {
        addError({
          severity: 'error',
          code: 'binary_rbxl_not_supported',
          line: 1,
          column: 1,
          message: 'Binary Roblox place files (.rbxl) cannot be uncompiled here. Save/export the place from Roblox Studio as XML (.rbxlx) and upload again.',
        });
        aborted = true;
        return;
      }
    }

    while (i < len && !aborted) {
      const lt = buffer.indexOf('<', i);
      if (lt === -1) {
        if (!isFinal) {
          // Hold back trailing partial entity (e.g. "&am") until next chunk
          const tailStart = Math.max(i, len - 12);
          const amp = buffer.indexOf('&', tailStart);
          const flushEnd = amp !== -1 ? amp : len;
          if (flushEnd > i) {
            const textChunk = buffer.slice(i, flushEnd);
            if (tagStack.length > 0) {
              if (handlers.onText) handlers.onText(textChunk.indexOf('&') === -1 ? textChunk : decodeXmlEntities(textChunk), false);
            } else if (textChunk.trim()) {
              addError({
                severity: 'error',
                code: 'unexpected_text_before_root',
                line: pos.line,
                column: pos.col,
                message: 'Unexpected text before the <roblox> root element.',
              });
            }
            advanceLineCol(pos, buffer, i, flushEnd);
            i = flushEnd;
          }
          break;
        }
        // Final flush of remaining text
        const trailing = buffer.slice(i);
        if (tagStack.length > 0) {
          if (handlers.onText) handlers.onText(trailing.indexOf('&') === -1 ? trailing : decodeXmlEntities(trailing), false);
        } else if (trailing.trim()) {
          addError({
            severity: 'error',
            code: 'unexpected_text',
            line: pos.line,
            column: pos.col,
            message: 'Unexpected text content outside root XML element.',
          });
        }
        advanceLineCol(pos, buffer, i, len);
        i = len;
        break;
      }

      if (lt > i) {
        const textChunk = buffer.slice(i, lt);
        if (tagStack.length > 0) {
          if (handlers.onText) handlers.onText(textChunk.indexOf('&') === -1 ? textChunk : decodeXmlEntities(textChunk), false);
        } else if (textChunk.trim()) {
          addError({
            severity: 'error',
            code: 'unexpected_text_before_root',
            line: pos.line,
            column: pos.col,
            message: 'Unexpected text before the <roblox> root element.',
          });
        }
        advanceLineCol(pos, buffer, i, lt);
        i = lt;
      }

      // Need enough lookahead to classify '<...' across chunk boundaries
      const rem = len - lt;
      if (!isFinal && rem < 12) {
        break;
      }

      const tagLine = pos.line;
      const tagCol = pos.col;

      // Comment <!-- ... -->
      if (buffer.startsWith('<!--', lt)) {
        const end = buffer.indexOf('-->', lt + 4);
        if (end === -1) {
          if (!isFinal) break;
          addError({ severity: 'error', code: 'unclosed_comment', line: tagLine, column: tagCol, message: 'Unclosed XML comment.' });
          aborted = true;
          break;
        }
        advanceLineCol(pos, buffer, lt, end + 3);
        i = end + 3;
        continue;
      }

      // CDATA <![CDATA[ ... ]]>
      if (buffer.startsWith('<![CDATA[', lt)) {
        const end = buffer.indexOf(']]>', lt + 9);
        if (end === -1) {
          if (!isFinal) break;
          addError({ severity: 'error', code: 'unclosed_cdata', line: tagLine, column: tagCol, message: 'Unclosed <![CDATA[ section.' });
          aborted = true;
          break;
        }
        if (tagStack.length === 0) {
          addError({ severity: 'error', code: 'cdata_outside_root', line: tagLine, column: tagCol, message: 'CDATA section is not allowed outside root element.' });
          aborted = true;
          break;
        }
        if (handlers.onText) handlers.onText(buffer.slice(lt + 9, end), true);
        advanceLineCol(pos, buffer, lt, end + 3);
        i = end + 3;
        continue;
      }

      // Reject DOCTYPE / ENTITY
      if (
        buffer.startsWith('<!DOCTYPE', lt) ||
        buffer.startsWith('<!doctype', lt) ||
        buffer.startsWith('<!ENTITY', lt) ||
        buffer.startsWith('<!entity', lt)
      ) {
        addError({
          severity: 'error',
          code: 'forbidden_declaration',
          line: tagLine,
          column: tagCol,
          message: 'DOCTYPE and ENTITY declarations are rejected for security. Remove them before uploading.',
        });
        aborted = true;
        break;
      }

      // Processing instruction <? ... ?>
      if (buffer.startsWith('<?', lt)) {
        const end = buffer.indexOf('?>', lt + 2);
        if (end === -1) {
          if (!isFinal) break;
          addError({ severity: 'error', code: 'unclosed_pi', line: tagLine, column: tagCol, message: 'Unclosed XML processing instruction.' });
          aborted = true;
          break;
        }
        advanceLineCol(pos, buffer, lt, end + 2);
        i = end + 2;
        continue;
      }

      // Closing tag </tagName>
      if (buffer.startsWith('</', lt)) {
        const gt = buffer.indexOf('>', lt + 2);
        if (gt === -1) {
          if (!isFinal) break;
          addError({ severity: 'error', code: 'unclosed_end_tag', line: tagLine, column: tagCol, message: 'Unclosed closing tag.' });
          aborted = true;
          break;
        }
        const closeName = buffer.slice(lt + 2, gt).trim();
        if (tagStack.length === 0) {
          addError({ severity: 'error', code: 'unexpected_end_tag', line: tagLine, column: tagCol, message: `Unexpected closing tag </${closeName}>.` });
          aborted = true;
          break;
        }
        const expected = tagStack.pop();
        if (expected !== closeName) {
          addError({
            severity: 'error',
            code: 'mismatched_tag',
            line: tagLine,
            column: tagCol,
            message: `Mismatched XML tag: expected </${expected}> but found </${closeName}>.`,
          });
          aborted = true;
          break;
        }
        if (handlers.onCloseElement) handlers.onCloseElement(closeName, tagLine, tagCol);
        advanceLineCol(pos, buffer, lt, gt + 1);
        i = gt + 1;
        continue;
      }

      // Opening or self-closing tag
      let gt = -1;
      let inQuote = 0;
      for (let j = lt + 1; j < len; j++) {
        const ch = buffer.charCodeAt(j);
        if (inQuote) {
          if (ch === inQuote) inQuote = 0;
        } else if (ch === 34 || ch === 39) {
          inQuote = ch;
        } else if (ch === 62) {
          gt = j;
          break;
        }
      }

      if (gt === -1) {
        if (!isFinal) break;
        addError({ severity: 'error', code: 'unclosed_start_tag', line: tagLine, column: tagCol, message: 'Unclosed XML start tag.' });
        aborted = true;
        break;
      }

      let innerEnd = gt;
      const selfClosing = buffer.charCodeAt(gt - 1) === 47;
      if (selfClosing) innerEnd = gt - 1;

      let nameEnd = lt + 1;
      while (nameEnd < innerEnd) {
        const c = buffer.charCodeAt(nameEnd);
        if (c <= 32) break;
        nameEnd++;
      }
      const tagName = buffer.slice(lt + 1, nameEnd);
      if (!tagName || !/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(tagName)) {
        addError({ severity: 'error', code: 'invalid_tag_name', line: tagLine, column: tagCol, message: `Invalid XML tag near "${tagName.slice(0, 24)}".` });
        aborted = true;
        break;
      }

      const attrs =
        nameEnd < innerEnd
          ? parseAttributes(buffer.slice(nameEnd, innerEnd), tagLine, tagCol + 1 + tagName.length, errors)
          : {};
      if (errors.length > errorCount) errorCount = errors.length;

      if (errorCount >= 25) {
        addError({ severity: 'error', code: 'too_many_errors', line: tagLine, column: tagCol, message: 'Stopped parsing after 25 XML syntax errors.' });
        aborted = true;
        break;
      }

      elementCount++;

      if (tagStack.length > 0) {
        if (tagStack.length >= MAX_NESTING_DEPTH) {
          addError({
            severity: 'error',
            code: 'max_depth_exceeded',
            line: tagLine,
            column: tagCol,
            message: `XML nesting exceeds safe depth limit (${MAX_NESTING_DEPTH}).`,
          });
          aborted = true;
          break;
        }
      } else if (!hasRoot) {
        hasRoot = true;
      } else {
        addError({
          severity: 'error',
          code: 'multiple_roots',
          line: tagLine,
          column: tagCol,
          message: `Multiple root elements detected (<${tagName}>).`,
        });
        aborted = true;
        break;
      }

      if (handlers.onOpenElement) {
        handlers.onOpenElement(tagName, attrs, tagLine, tagCol, selfClosing);
      }

      if (!selfClosing) {
        tagStack.push(tagName);
      } else if (handlers.onCloseElement) {
        handlers.onCloseElement(tagName, tagLine, tagCol);
      }

      advanceLineCol(pos, buffer, lt, gt + 1);
      i = gt + 1;
    }

    buffer = i > 0 ? buffer.slice(i) : buffer;
  }

  for await (const chunk of stream) {
    if (aborted) break;
    bytesRead += Buffer.byteLength(chunk, 'utf8');
    buffer += chunk;
    await processBuffer(false);
    if (onProgress) onProgress({ bytesRead, totalBytes });
    await yieldEventLoop();
  }

  if (!aborted) {
    await processBuffer(true);
    if (errorCount === 0 && tagStack.length > 0) {
      addError({
        severity: 'error',
        code: 'unclosed_element',
        line: pos.line,
        column: pos.col,
        message: `Unclosed XML element <${tagStack[tagStack.length - 1]}>.`,
      });
    }
    if (onProgress) onProgress({ bytesRead: totalBytes, totalBytes });
  } else {
    stream.destroy();
  }

  return {
    valid: errorCount === 0,
    errors,
    errorCount,
    elementCount,
    byteLength: totalBytes,
  };
}

/**
 * Constant-memory streaming validator for large .rbxlx / .xml files.
 */
async function validateRobloxXmlFile(filePath, onProgress) {
  const errors = [];
  const warnings = [];
  let errorCount = 0;
  let warningCount = 0;

  function addError(err) {
    errorCount++;
    if (errors.length < MAX_ERRORS) errors.push(err);
  }
  function addWarning(warn) {
    warningCount++;
    if (warnings.length < MAX_WARNINGS) warnings.push(warn);
  }

  const classBreakdown = {};
  const services = [];
  const referents = new Set();
  let duplicateReferentCount = 0;
  let itemCount = 0;
  let scriptCount = 0;
  let rootTag = null;
  let version = null;

  let itemDepth = 0;
  let inProperties = false;
  let propDepth = 0;
  let activeProp = null; // { tag, name, line, col, textParts }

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
          propDepth++;
          if (propDepth === 1) {
            const propName = attrs.name || '';
            if (!KNOWN_PROP_TAGS.has(tag)) {
              addWarning({
                severity: 'warning',
                code: 'unknown_property_tag',
                line,
                column: col,
                message: `Unrecognized property element <${tag} name="${propName}">; preserved as string fallback.`,
              });
              activeProp = null;
            } else if (tag === 'token') {
              activeProp = { tag, name: propName, line, col, textParts: [] };
            } else if (
              PROPERTY_ENUM_MAP[propName] &&
              (tag === 'string' || tag === 'float' || tag === 'double' || tag === 'int' || tag === 'int64')
            ) {
              addError({
                severity: 'error',
                code: 'enum_wrong_xml_tag',
                line,
                column: col,
                property: propName,
                message: `Enum property "${propName}" (Enum.${PROPERTY_ENUM_MAP[propName]}) must use <token name="${propName}">integer</token>, not <${tag}>.`,
              });
              activeProp = null;
            } else {
              activeProp = null;
            }
          }
          return;
        }

        if (tag === 'Item') {
          itemDepth++;
          itemCount++;
          const className = attrs.class;
          const referent = attrs.referent;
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
            if (itemDepth === 1) services.push(className);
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
          return;
        }

        if (tag === 'Properties' && itemDepth > 0 && !selfClosing) {
          inProperties = true;
          propDepth = 0;
        }
      },

      onText(chunk) {
        if (activeProp) {
          activeProp.textParts.push(chunk);
        }
      },

      onCloseElement(tag) {
        if (inProperties) {
          if (propDepth === 1 && activeProp) {
            const tokenText = activeProp.textParts.join('').trim();
            if (!/^-?\d+$/.test(tokenText)) {
              addError({
                severity: 'error',
                code: 'invalid_token_value',
                line: activeProp.line,
                column: activeProp.col,
                property: activeProp.name,
                message: `<token name="${activeProp.name}"> must contain an integer Enum value, found "${tokenText}".`,
              });
            } else {
              const enumType = PROPERTY_ENUM_MAP[activeProp.name];
              if (enumType && ENUM_VALID_VALUES[enumType]) {
                const numVal = parseInt(tokenText, 10);
                if (!ENUM_VALID_VALUES[enumType].has(numVal)) {
                  addWarning({
                    severity: 'warning',
                    code: 'unknown_enum_token_value',
                    line: activeProp.line,
                    column: activeProp.col,
                    property: activeProp.name,
                    message: `<token name="${activeProp.name}">${numVal}</token> is not a known Enum.${enumType} integer value.`,
                  });
                }
              }
            }
            activeProp = null;
          }
          if (propDepth > 0) {
            propDepth--;
          } else if (tag === 'Properties') {
            inProperties = false;
          }
          return;
        }
        if (tag === 'Item' && itemDepth > 0) {
          itemDepth--;
        }
      },
    },
    onProgress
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

  return {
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

  const xml = rawXml.replace(/(<Properties\b[^>]*>)([\s\S]*?)(<\/Properties>)/g, (_full, open, body, close) => {
    const updatedBody = body.replace(
      /<(string|token|int|int64|float|double)\s+name="([^"]+)">([\s\S]*?)<\/\1>/g,
      (match, tag, propName, inner) => {
        if (!PROPERTY_ENUM_MAP[propName]) return match;
        if (inner.includes('<![CDATA[')) return match;
        const trimmed = inner.trim();
        if (tag === 'token' && /^-?\d+$/.test(trimmed)) {
          return match;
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

/**
 * Constant-memory streaming variant of fixEnumTagsToTokens for large .rbxlx / .xml files.
 * Streams chunk-by-chunk from inputPath to outputPath, preserving CDATA and large scripts verbatim.
 */
async function fixEnumTagsToTokensFile(inputPath, outputPath, onProgress) {
  const stat = fs.statSync(inputPath);
  const totalBytes = stat.size;
  const rs = fs.createReadStream(inputPath, { encoding: 'utf8', highWaterMark: STREAM_CHUNK_BYTES });
  const ws = fs.createWriteStream(outputPath, { encoding: 'utf8' });

  const changes = [];
  const unresolved = [];
  let fixedCount = 0;
  let bytesRead = 0;
  let inProps = false;
  let buffer = '';

  const TAG_RE = /<(string|token|int|int64|float|double)\s+name="([^"]+)">([^<]*)<\/\1>/g;

  function write(data) {
    if (!data) return Promise.resolve();
    if (ws.write(data)) return Promise.resolve();
    return new Promise((resolve) => ws.once('drain', resolve));
  }

  function replaceEnumTags(segment) {
    return segment.replace(TAG_RE, (match, tag, propName, inner) => {
      if (!PROPERTY_ENUM_MAP[propName]) return match;
      const trimmed = inner.trim();
      if (tag === 'token' && /^-?\d+$/.test(trimmed)) return match;
      const resolved = resolveEnumIntegerForFix(propName, trimmed);
      if (resolved === null) {
        if (unresolved.length < 100) unresolved.push({ property: propName, tag, value: trimmed });
        return match;
      }
      fixedCount++;
      if (changes.length < 100) {
        changes.push({
          property: propName,
          fromTag: tag,
          fromValue: trimmed,
          toToken: resolved,
          enumType: PROPERTY_ENUM_MAP[propName],
        });
      }
      return `<token name="${propName}">${resolved}</token>`;
    });
  }

  async function flush(isFinal) {
    while (buffer.length > 0) {
      if (!inProps) {
        const idx = buffer.indexOf('<Properties');
        if (idx === -1) {
          if (isFinal) {
            await write(buffer);
            buffer = '';
          } else {
            const safe = Math.max(0, buffer.length - 16);
            if (safe > 0) {
              await write(buffer.slice(0, safe));
              buffer = buffer.slice(safe);
            }
          }
          break;
        }
        const gt = buffer.indexOf('>', idx);
        if (gt === -1) {
          if (isFinal) {
            await write(buffer);
            buffer = '';
          } else if (idx > 0) {
            await write(buffer.slice(0, idx));
            buffer = buffer.slice(idx);
          }
          break;
        }
        const isSelfClosing = buffer.charCodeAt(gt - 1) === 47;
        await write(buffer.slice(0, gt + 1));
        buffer = buffer.slice(gt + 1);
        if (!isSelfClosing) inProps = true;
      } else {
        // Inside <Properties>...</Properties>: skip CDATA blocks verbatim
        const cdataIdx = buffer.indexOf('<![CDATA[');
        const closeIdx = buffer.indexOf('</Properties>');

        if (cdataIdx !== -1 && (closeIdx === -1 || cdataIdx < closeIdx)) {
          if (cdataIdx > 0) {
            await write(replaceEnumTags(buffer.slice(0, cdataIdx)));
            buffer = buffer.slice(cdataIdx);
          }
          const cdataEnd = buffer.indexOf(']]>', 9);
          if (cdataEnd === -1) {
            if (isFinal) {
              await write(buffer);
              buffer = '';
            }
            break;
          }
          await write(buffer.slice(0, cdataEnd + 3));
          buffer = buffer.slice(cdataEnd + 3);
          continue;
        }

        if (closeIdx !== -1) {
          await write(replaceEnumTags(buffer.slice(0, closeIdx)));
          await write('</Properties>');
          buffer = buffer.slice(closeIdx + '</Properties>'.length);
          inProps = false;
          continue;
        }

        if (isFinal) {
          await write(replaceEnumTags(buffer));
          buffer = '';
          break;
        }

        // Flush complete tags safely up to the last '<' when buffer gets large
        const lastLt = buffer.lastIndexOf('<');
        if (lastLt > 0) {
          await write(replaceEnumTags(buffer.slice(0, lastLt)));
          buffer = buffer.slice(lastLt);
        }
        break;
      }
    }
  }

  for await (const chunk of rs) {
    bytesRead += Buffer.byteLength(chunk, 'utf8');
    buffer += chunk;
    await flush(false);
    if (onProgress) onProgress({ bytesRead, totalBytes });
    await yieldEventLoop();
  }
  await flush(true);

  await new Promise((resolve, reject) => {
    ws.on('finish', resolve);
    ws.on('error', reject);
    ws.end();
  });

  return { fixedCount, changes, unresolved };
}

module.exports = {
  decodeXmlEntities,
  getLineCol,
  parseStrictXml,
  validateRobloxXml,
  streamParseRobloxXmlFile,
  validateRobloxXmlFile,
  fixEnumTagsToTokens,
  fixEnumTagsToTokensFile,
};
