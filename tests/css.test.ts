import { expect, it } from 'vitest';
import { MAX_CSS_BYTES, validateAndFilterCss as check } from '../src/validator';

it.each([
  '/* Empty default */', '/* @import "ignored.css"; url(example) */', '',
  'body { color: rgba(1, 2, 3, var(--dy-skin-opacity, .55)) !important; }',
  ':root{--dy-skin-r:calc(2 * (1px + 1rem))} button { border-radius:var(--dy-skin-r) }',
  'a{color:color-mix(in srgb, var(--dy-skin-tone, #ccc), blue 25%)}',
  'a{background:linear-gradient(125deg,#abc,rgba(0,0,0,.5))}',
  'a{filter:blur(1px) saturate(150%) drop-shadow(0 0 4px #222)}',
  'a::before{content:"the word url( is text"}',
  '@media screen and (min-width: 800px){main{display:grid;grid-template-columns:repeat(2,1fr)}}',
  '@supports (display:grid){main > article:is(.card, .panel){padding:16px}}',
  '@layer base { .card { & button:hover { opacity: .8 } } }',
  '@keyframes slide{from{transform:translateX(-10px)}to{transform:translateX(0)}}',
  'a{c\\6flor: red}', 'a{color:r\\67 b(1,2,3)}',
])('preserves safe CSS %#', css => {
  expect(check(css)).toEqual({ ok: true, css, warnings: [], blockedRules: [], errors: [] });
});

it('counts UTF-8 bytes, including comments and any initial BOM', () => {
  const sample = '/* 皮肤 */';
  const css = sample + ' '.repeat(MAX_CSS_BYTES - Buffer.byteLength(sample));
  expect(check(css).ok).toBe(true);
  expect(check(css + ' ').ok).toBe(false);
  expect(check('\uFEFF' + css).ok).toBe(false);
  expect(check('\uFEFF' + sample).css).toBe(sample);
  expect(check(null as unknown as string)).toMatchObject({ ok: false, css: '' });
});

it.each([
  '@import "base.css";', '@IMPORT url(assets/local.css);', '@\\69mport "theme.css";', '@im/**/port "test";',
  '@namespace x "https://example.invalid";', '@font-face{font-family:Demo;src:local("Test")}',
  '@supports {}', '@keyframes {}', '@unknown safe{}', '@supports(display:block){@import "other.css";}',
  'a{background:url(https://example.invalid/bg.png)}', 'a{background:url(//example.invalid/bg.png)}',
  'a{background:URL( "file:///assets/bg.jpg" )}', 'a{background:url(ftp://example.invalid/x)}',
  'a{background:url(blob:example)}', 'a{background:url(javascript:void)}', 'a{background:url("#local")}',
  'a{background:u\\72l("x")}', 'a{background:ur/**/l("x")}', 'a{background:url/**/("x")}',
  'a{background:url(\\68 ttps://example.invalid/x)}', 'a{background:url(var(--dy-skin-file))}',
  'a{background:image-set("other.png" 1x)}', 'a{background:-webkit-image-set("a.png" 1x)}',
  'a{background:i\\6d age-set("a.png" 1x)}', 'a{background:image("remote.png")}',
  'a{background:src("bg.png")}', 'a{background:cross-fade("a","b",50%)}', 'a{background:paint(p)}',
  'a{background:element(#a)}', 'a{background:attr(data-image type(<url>))}',
  'a{width:expression(1)}','a{width:e\\78pression(1)}','a{width:ex/**/pression(1)}',
  'a{behavior:none}', 'a{-ms-behavior:none}', 'a{-moz-binding:none}', 'a{b\\65havior:none}',
  'a{-moz-\\62inding:none}', 'a{*behavior:none}', 'a{be/**/havior:none}',
  'a{color:red!important!important}', 'a{--other:red}', 'a{color:var(--other,red)}',
  ':root{--dy-skin-x:url("__DY_SKIN_BG_DATA_URL__")}',
  ':root{--dy-skin-x:var(--dy-skin-y, url("other.png"))}',
  'a{color:var(--dy-skin-x,var(--dy-skin-y,image-set("other.png" 1x)))}',
  'a{color:var(--dy-skin-x,url /**/ ("other.png"))}',
  'a{color:calc(var(--dy-skin-x, expression(1)) * 2)}',
  '@media (min-width: 1px){a{background:url(assets/dot.png)}}',
  'a{content:"</style>"}', '/* <script> */', 'a{content:"<iframe>"}', 'a{content:"\\3c script>"}',
  '<!-- a{color:red} -->', 'a{color:red', 'a{color:red}}', 'a{color:}', 'a{color:red!bad}',
  'a{color:rgb(1,2,3}', 'a{color:var(--dy-skin-test,)}', 'a{content:"unterminated}',
  'a{color:red; /*', '/*/', 'a{color:red}/*', 'a { ba\\\nd: value }', 'a{color:\0red}',
  'a{color:calc(2px +)}', 'a{color:#fff;broken}', 'a{background:url("missing)}', 'body { content:"a\nb" }',
  'a{color:' + 'calc('.repeat(70) + '1'.concat(')'.repeat(70)) + '}',
])('fails closed with a source location for disallowed or malformed CSS %#', css => {
  const result = check(css);
  expect(result.ok, css).toBe(false);
  expect(result.css).toBe('');
  expect(result.errors[0]).toMatch(/^\d+:\d+:/);
  expect(result.blockedRules.length).toBeGreaterThan(0);
});

it('reports the line of the unsafe value and never returns a partially filtered stylesheet', () => {
  const result = check('a{color:red}\r\nb {\r\n  background: url(other.png);\r\n}');
  expect(result.errors[0]).toMatch(/^3:15:/);
  expect(result.css).toBe('');
});

it('only warns about unstable selectors, avoiding ordinary BEM and numbered classes', () => {
  const css = '.css-1a23bc, .Panel__kH7Yn, ._app_hQxwP_1, .s5AaV2L4, .card__KdFuA {color:red}';
  const result = check(css);
  expect(result).toMatchObject({ ok: true, css, errors: [], blockedRules: [] });
  expect(result.warnings).toHaveLength(5);
  expect(check('.toolbar__button, .container2, .gallery2024, .menu-item { color:red }').warnings).toEqual([]);
});
