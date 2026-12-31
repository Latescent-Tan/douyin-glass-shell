import { parse, tokenize, tokenTypes as t, type CssNode } from 'css-tree';

const html = /<\s*(?:\/\s*)?(?:script|style|html|head|body|link|meta|base|iframe|object|embed|svg|img|video|audio|form|input|div|a)\b/i;

export function checkHtml(text: string): void {
  if (html.test(text)) throw new Error('HTML tag sequence in CSS.');
}

function syntaxError(css: string, offset: number, message: string): never {
  const lines = css.slice(0, offset).split(/\r\n?|\n|\f/);
  throw new Error(`${lines.length}:${lines.at(-1)!.length + 1}: ${message}`);
}

const openers = new Map([
  [t.Function, t.RightParenthesis], [t.LeftParenthesis, t.RightParenthesis],
  [t.LeftCurlyBracket, t.RightCurlyBracket], [t.LeftSquareBracket, t.RightSquareBracket],
]);
const closers = new Set(openers.values());

// CSS error recovery closes strings, comments and blocks at EOF. Check the
// actual tokens first so validation never relies on that recovery.
function checkTokens(css: string): void {
  const invalid = css.search(/[\u0000-\u0008\u000b\u000e-\u001f\u007f\ufffd]/);
  if (invalid !== -1) syntaxError(css, invalid, 'Invalid character.');
  const tag = css.search(html);
  if (tag !== -1) syntaxError(css, tag, 'HTML tag sequence in CSS.');

  const stack: number[] = [];
  tokenize(css, (type, start, end) => {
    const closer = openers.get(type);
    if (closer !== undefined) {
      if (stack.length >= 64) syntaxError(css, start, 'CSS nesting too deep.');
      stack.push(closer);
    } else if (closers.has(type) && stack.pop() !== type) {
      syntaxError(css, start, 'Unexpected closing delimiter.');
    }
    if (type === t.Comment && (end - start < 4 || css.slice(end - 2, end) !== '*/')) {
      syntaxError(css, start, 'Unterminated comment.');
    }
    if (type === t.String || type === t.Url) {
      const expected = type === t.Url ? ')' : css[start];
      let i = end - 2;
      while (i >= start && css[i] === '\\') i--;
      if (end - start < 2 || css[end - 1] !== expected || (end - 2 - i) % 2 !== 0) {
        syntaxError(css, start, 'Unterminated string or URL.');
      }
    }
    if (type === t.BadString || type === t.BadUrl || type === t.CDO || type === t.CDC) {
      syntaxError(css, start, 'Malformed CSS token or HTML comment.');
    }
  });
  if (stack.length) syntaxError(css, css.length, 'Unclosed CSS block or function.');
}

export function parseStrict(css: string, context: 'stylesheet' | 'value'): CssNode {
  checkTokens(css);
  try {
    return parse(css, {
      context,
      positions: true,
      parseCustomProperty: true, // Includes nested var() fallbacks.
      onParseError(error) { throw error; },
    });
  } catch (error) {
    const e = error as Error & { offset?: number };
    syntaxError(css, e.offset ?? 0, e.message);
  }
}
