import { expect, it } from 'vitest';
import { MAX_VAR_VALUE_LENGTH, validateThemeManifest as validate } from '../src/validator';
import { manifest } from './fixtures';

it('validates and copies the shared contract, retaining complete CSS values', () => {
  const raw = {
    ...manifest('night_sky-2'), version: '2.3.5-beta.2+build.9',
    variables: {
      '--dy-skin-channels': '14, 15, 20', '--dy-skin-fonts': '"Test font", sans-serif',
      '--dy-skin-fallback': 'rgb(var(--dy-skin-channels, 14, 15, 20))',
      '--dy-skin-accent': '#03c3ff', '--dy-skin-shade': 'rgba(12, 25, 100, 0.65)',
      '--dy-skin-opacity': '.5', '--dy-skin-gap': 'calc(100% - 2rem)',
      '--dy-skin-space': 'clamp(2px, calc(1vw + var(--dy-skin-gap, 1em)), 20px)',
      '--dy-skin-color': 'var(--dy-skin-accent, hsl(205 30% 80%))',
      '--dy-skin-transform': '0.8s', '--dy-skin-margin': '1px 0 4px 0',
      '--dy-skin-text': 'inherit', '--dy-skin-border': '1px solid #fff',
    },
  };
  expect(validate(raw, raw.id)).toEqual({ ok: true, value: raw, errors: [], warnings: [] });
  expect(validate(raw).value?.variables).not.toBe(raw.variables);
  expect(validate(raw, 'other').ok).toBe(false);
});

it.each(Object.keys(manifest()))('requires the %s field and rejects null', key => {
  const raw: Record<string, unknown> = { ...manifest() };
  delete raw[key];
  expect(validate(raw).ok).toBe(false);
  expect(validate({ ...raw, [key]: null }).ok).toBe(false);
});

it.each([
  null, undefined, [], 42, 'manifest', new Date(), Object.create(manifest()),
  { ...manifest(), script: 'extra' }, { ...manifest(), name: '   ' },
  { ...manifest(), description: '<script>' }, { ...manifest(), author: false },
  { ...manifest(), permissions: ['file'] }, { ...manifest(), permissions: {} },
  { ...manifest(), variables: [] }, { ...manifest(), variables: { '--bad': 'red' } },
  { ...manifest(), variables: { '--dy-skin-MixedCase': 'blue' } },
  { ...manifest(), variables: { '--dy-skin-': 'empty' } },
  { ...manifest(), variables: { '--dy-skin-a;': 'red' } },
  { ...manifest(), variables: JSON.parse('{"__proto__":"bad"}') },
])('rejects malformed manifest case %#', raw => {
  const result = validate(raw);
  expect(result.ok).toBe(false);
  expect(result.value).toBeUndefined();
  expect(result.errors.length).toBeGreaterThan(0);
});

it.each([
  ['name', 100], ['author', 100], ['description', 500], ['id', 64],
] as const)('bounds the length of %s', (key, max) => {
  expect(validate({ ...manifest(), [key]: 'a'.repeat(max) }).ok).toBe(true);
  expect(validate({ ...manifest(), [key]: 'a'.repeat(max + 1) }).ok).toBe(false);
});

it.each(['A', '-bad', '../bad', 'bad ', 'foo/bar', 'con', 'nul', 'COM1', 'a.b', 'a:b', '中文'])(
  'refuses unsafe theme id %s', id => expect(validate(manifest(id)).ok).toBe(false),
);

it.each(['v1.0.0', '1.0', '01.2.3', '1.2.3-', '1.2.3-beta..a', '1.2.3-01', '1.2.3+', '1.2.3 a', '1.0.0+' + 'x'.repeat(59)])(
  'refuses invalid versions (%s)', version => expect(validate({ ...manifest(), version }).ok).toBe(false),
);

it.each(['theme.css', 'STYLE.CSS', './style.css', '../style.css', 'C:\\a.css', '/file.css', 'style.css ', 'style.css:extra'])(
  'requires root style.css (%s)', entryCss => expect(validate({ ...manifest(), entryCss }).ok).toBe(false),
);

function variable(value: unknown) {
  return validate({ ...manifest(), variables: { '--dy-skin-token': value } });
}

it('enforces character, name and count limits before trimming', () => {
  expect(variable('a'.repeat(MAX_VAR_VALUE_LENGTH)).ok).toBe(true);
  expect(variable('a'.repeat(200) + ' ').ok).toBe(false);
  expect(validate({ ...manifest(), variables: { ['--dy-skin-' + 'x'.repeat(91)]: '1' } }).ok).toBe(false);
  const many = Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`--dy-skin-${i}`, '1']));
  expect(validate({ ...manifest(), variables: many }).ok).toBe(false);
});

it.each([
  false, 24, '', '  ', '14,,15', 'var(--dy-skin-x, url/**/(1))', '/* empty */', 'red !important', '#abcdz', 'var(--dy-skin-a, 2quux)',
  'var(--dy-skin-a, 2px) 2quux', 'var(--other)', 'calc(1px +)', 'calc(1px ++ 2px)', 'clamp(1px, 2px)', 'calc(1px+ 2px)', 'calc(1px 2px)',
  'var(--dy-skin-x, #fff', 'red; color:black', 'red}a{color:red', '10px /*', 'var(--dy-skin-x, url("assets/bg.png"))',
  'calc(var(--dy-skin-x, expression(1)) * 2)', 'var(--dy-skin-x, url/**/("x"))', 'image-set("x" 1x)',
  'url(data:image/png;base64,AA==)', '\\75rl("x")', '@import "x"', '1px;--dy-skin-x:0', '<style>', '1px\n}',
])('rejects incomplete or unsafe variable case %#', value => {
  const result = variable(value);
  expect(result.ok).toBe(false);
  expect(result.errors.join()).toContain('--dy-skin-token');
});
