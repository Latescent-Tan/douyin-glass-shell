import { find, ident, lexer, walk, type CssNode, type FunctionNode, type Parentheses } from 'css-tree';
import { checkedDirectory } from './files';
import { ImageBudget } from './images';
import { CSS_VAR_NAME_PATTERN, MAX_CSS_BYTES, type CssFilterResult } from './policy';
import { checkHtml, parseStrict } from './syntax';

const atRules = new Set(['media', 'supports', 'layer', 'container', 'keyframes', '-webkit-keyframes', 'starting-style']);
// A positive list prevents new resource functions (including those accepting
// plain strings) from silently becoming part of the theme format.
const mathFunctions = new Set(
  'calc min max clamp round mod rem sin cos tan asin acos atan atan2 pow sqrt hypot log exp abs sign'.split(' '),
);
const functions = new Set(`
  var
  rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark
  linear-gradient repeating-linear-gradient radial-gradient repeating-radial-gradient
  conic-gradient repeating-conic-gradient -webkit-linear-gradient -webkit-radial-gradient
  blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia
  matrix matrix3d translate translatex translatey translatez translate3d scale scalex scaley scalez scale3d
  rotate rotatex rotatey rotatez rotate3d skew skewx skewy perspective
  cubic-bezier steps linear repeat minmax fit-content inset circle ellipse polygon path rect xywh
  counter counters symbols
`.trim().split(/\s+/));

function checkFunction(node: FunctionNode): void {
  const name = ident.decode(node.name).toLowerCase();
  if (!functions.has(name) && !mathFunctions.has(name)) throw new Error(`Disallowed function ${name.slice(0, 64)}().`);
  if (node.children.isEmpty) throw new Error(`Empty ${name}().`);
  if (['calc', 'min', 'max', 'clamp'].includes(name)) checkMath(node, name);
  if (name === 'var') {
    const first = node.children.first;
    if (first?.type !== 'Identifier' || !CSS_VAR_NAME_PATTERN.test(ident.decode(first.name))) {
      throw new Error('var() must reference a --dy-skin- variable.');
    }
    // An escaped function name does not use css-tree's dedicated var() grammar.
    if (node.name.includes('\\')) throw new Error('Use a literal var() function.');
  }
}

function checkMath(node: FunctionNode | Parentheses, name = 'calc'): void {
  let operand = true;
  let commas = 0;
  let dynamicArgs = false;
  for (const token of node.children) {
    if (operand) {
      if (!['Number', 'Dimension', 'Percentage', 'Function', 'Parentheses'].includes(token.type)
        && !(token.type === 'Identifier' && /^(?:e|pi|infinity|-infinity|nan)$/i.test(token.name))) {
        throw new Error('Expected an operand in math expression.');
      }
      if (token.type === 'Function' && token.name.toLowerCase() === 'var') dynamicArgs = true;
    } else if (token.type === 'Operator' && token.value === ',' && name !== 'calc') {
      commas++;
    } else if (token.type !== 'Operator' || !/^(?: [+-] |\s*[*/]\s*)$/.test(token.value)) {
      throw new Error('Expected an operator in math expression.');
    }
    operand = !operand;
  }
  if (operand) throw new Error('Incomplete math expression.');
  if (name === 'clamp' && !dynamicArgs && commas !== 2) throw new Error('clamp() requires three arguments.');
}

function checkValue(node: CssNode, variable: boolean, parentFunction?: string): void {
  switch (node.type) {
    case 'Raw':
      throw new Error('Unparsed CSS fragment.');
    case 'Function':
      checkFunction(node);
      break;
    case 'String':
      checkHtml(node.value);
      break;
    case 'Identifier':
      checkHtml(ident.decode(node.name));
      break;
    case 'Dimension':
      if (variable && lexer.match('[ <length> | <angle> | <time> | <frequency> | <resolution> | <flex> ]', node).error) {
        throw new Error('Invalid CSS unit.');
      }
      break;
    case 'Hash':
      if (variable && !/^(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(node.value)) {
        throw new Error('Invalid hexadecimal color.');
      }
      break;
    case 'Parentheses':
      if (!parentFunction || !mathFunctions.has(ident.decode(parentFunction).toLowerCase())) {
        throw new Error('Unexpected parentheses outside a math function.');
      }
      checkMath(node);
      break;
    case 'Value':
      if (node.children.isEmpty || node.children.first?.type === 'WhiteSpace') {
        throw new Error('Missing CSS value.');
      }
      break;
  }
  if (node.type === 'Function' || node.type === 'Value' || node.type === 'Parentheses') {
    if (node.children.first?.type === 'Operator' || node.children.last?.type === 'Operator') {
      throw new Error('Incomplete CSS value.');
    }
  }
}

/** Parse the complete manifest value on its own, before interpolation into :root. */
export function checkVariable(value: string): void {
  if (/[{};<>!]/.test(value)) throw new Error('Disallowed declaration delimiter.');
  const ast = parseStrict(value, 'value');
  walk(ast, function (node) {
    checkValue(node, true, this.function?.name);
    if (node.type === 'Url') throw new Error('Resources are not allowed in manifest variables.');
    if (node.type === 'Value') {
      // Includes var() fallbacks. The grammar matcher cannot resolve var();
      // the walker still checks their names, nested functions, units and math.
      if (find(node, child => child.type === 'Function' && child.name.toLowerCase() === 'var')) return;
      const match = lexer.match(
        'inherit | initial | unset | revert | revert-layer | ' +
        '[ [ <color> | <length-percentage> | <number> | <angle> | <time> | <frequency> | <resolution> | ' +
        '<flex> | <custom-ident> | <image> | <string> ]+ ]#',
        node,
      );
      if (match.error) throw new Error('Unsupported theme variable value.');
    }
  });
}

function volatileClass(name: string): boolean {
  if (name.length > 128) return false;
  if (/^(?:css-|sc-|jsx-)[\w-]{5,}$/.test(name)) return true;
  const suffix = /(?:__|[_-])([a-zA-Z0-9]{5,})(?:_\d+)?$/.exec(name)?.[1];
  if (suffix && /[A-Z\d]/.test(suffix) && /[a-z]/.test(suffix)) return true;
  return /^(?=.*\d)(?=.*[A-Z])[a-zA-Z\d]{7,}$/.test(name) || /^_?(?=.*\d)[a-f\d]{7,}$/i.test(name);
}

function checkDeclaration(property: string, important: boolean | string): void {
  const name = ident.decode(property);
  if (name.startsWith('--')) {
    if (!CSS_VAR_NAME_PATTERN.test(name)) throw new Error('Custom properties must use --dy-skin- names.');
  } else if (!/^-?[a-z][a-z0-9-]*$/i.test(name) || /^(?:-ms-)?behavior$|^-moz-binding$/i.test(name)) {
    throw new Error(`Disallowed property "${name.slice(0, 64)}".`);
  }
  if (typeof important === 'string' && important.toLowerCase() !== 'important') throw new Error('Invalid priority.');
}

/** Supply an absolute, trusted theme directory only when resolving local assets. */
export function validateAndFilterCss(rawCss: string, options?: { themeDir: string }): CssFilterResult {
  const warnings: string[] = [];
  const parts: string[] = [];
  let cursor = 0;
  let position = '';
  try {
    if (typeof rawCss !== 'string') throw new Error('CSS content must be a string.');
    if (Buffer.byteLength(rawCss, 'utf8') > MAX_CSS_BYTES) throw new Error(`CSS exceeds ${MAX_CSS_BYTES} bytes.`);
    const css = rawCss.replace(/^\uFEFF/, '');
    const ast = parseStrict(css, 'stylesheet');
    const images = new ImageBudget(options ? checkedDirectory(options.themeDir) : undefined);

    walk(ast, function (node) {
      const loc = node.loc;
      position = loc ? `${loc.start.line}:${loc.start.column}: ` : '';
      checkValue(node, false, this.function?.name);
      switch (node.type) {
        case 'Atrule': {
          const name = ident.decode(node.name).toLowerCase();
          if (!atRules.has(name)) throw new Error(`Disallowed @${name.slice(0, 64)} rule.`);
          if (!node.prelude && name !== 'layer' && name !== 'starting-style') throw new Error(`Missing @${name} prelude.`);
          if (!node.block && name !== 'layer') throw new Error(`Missing @${name} block.`);
          break;
        }
        case 'Declaration':
          checkDeclaration(node.property, node.important);
          break;
        case 'ClassSelector': {
          const name = ident.decode(node.name);
          if (warnings.length < 50 && volatileClass(name)) {
            warnings.push(`${position}Volatile class .${name.slice(0, 80)}. Prefer semantic selectors.`);
          }
          break;
        }
        case 'Url':
          if (!loc || !this.declaration) throw new Error('URL outside a declaration.');
          if (css.slice(loc.start.offset, loc.end.offset).includes('\\')) throw new Error('Escaped image URL.');
          // Replace only parsed URL ranges. Preserve all other source bytes,
          // including the comment-only default and whitespace in custom values.
          parts.push(css.slice(cursor, loc.start.offset), `url("${images.inline(node.value)}")`);
          cursor = loc.end.offset;
          break;
      }
    });

    const output = parts.join('') + css.slice(cursor);
    position = '';
    if (Buffer.byteLength(output, 'utf8') > MAX_CSS_BYTES) throw new Error(`Inlined CSS exceeds ${MAX_CSS_BYTES} bytes.`);
    return { ok: true, css: output, blockedRules: [], errors: [], warnings };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const reason = code ? `Invalid theme directory (${code}).` : (error as Error).message;
    const message = position + reason;
    return { ok: false, css: '', blockedRules: [message], errors: [message], warnings };
  }
}
