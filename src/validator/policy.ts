export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors: string[];
  warnings: string[];
}

export interface CssFilterResult {
  ok: boolean;
  css: string;
  blockedRules: string[];
  errors: string[];
  warnings: string[];
}

export const THEME_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const CSS_VAR_NAME_PATTERN = /^--dy-skin-[a-z0-9-]+$/;
// Numeric core and prerelease identifiers cannot have redundant leading zeroes.
const numeric = '(?:0|[1-9][0-9]*)';
const prerelease = `(?:${numeric}|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)`;
export const SEMVER_PATTERN = new RegExp(
  `^${numeric}\\.${numeric}\\.${numeric}(?:-${prerelease}(?:\\.${prerelease})*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`,
);

export const MAX_CSS_BYTES = 512 * 1024;
export const MAX_VAR_VALUE_LENGTH = 200;
export const MAX_MANIFEST_BYTES = 128 * 1024;
export const MAX_IMAGE_BYTES = 256 * 1024;
export const MAX_TOTAL_IMAGE_BYTES = 320 * 1024;
