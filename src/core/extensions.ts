/**
 * Pure helpers for file-extension scope. Extensions are stored with a single
 * leading dot and lowercase (for example ".md") so case differences in vault
 * paths never create duplicate scope entries. Compound extensions such as
 * ".mtn.md" (Mind Tree Nature) or ".excalidraw.md" (Excalidraw) are kept
 * intact when they belong to a known compound suffix.
 */

export const DEFAULT_INCLUDED_EXTENSIONS = [".md"] as const;

/**
 * Multi-dot extensions that Obsidian plugins or archive formats use as one
 * file type. Longest matching suffix wins; other extensions fall back to the
 * trailing dot segment so ordinary dotted note names stay ".md".
 */
export const COMPOUND_EXTENSIONS = [
  ".mtn.md",
  ".excalidraw.md",
  ".tar.gz",
  ".tar.bz2",
  ".tar.xz",
  ".tar.zst",
  ".tar.lz",
  ".tar.lzma"
] as const;

const BUILTIN_COMPOUND_EXTENSIONS = new Set<string>(COMPOUND_EXTENSIONS);

export interface ExtensionCount {
  extension: string;
  count: number;
}

function baseNameOf(path: string): string {
  const normalized = (typeof path === "string" ? path : "").replace(/\\/g, "/").trim();
  if (!normalized) return "";
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

/**
 * Lowercase dotted suffixes of a basename, longest first. A leading-dot
 * dotfile such as ".gitignore" has no extension; "name." has none either.
 */
function extensionCandidates(base: string): string[] {
  if (!base || base.endsWith(".")) return [];
  const candidates: string[] = [];
  for (let index = base.indexOf("."); index >= 0; index = base.indexOf(".", index + 1)) {
    if (index <= 0 || index === base.length - 1) continue;
    const candidate = base.slice(index).toLowerCase();
    // Whitespace cannot be part of an extension token and such suffixes are
    // ordinary prose in a filename (for example "notes. final.md").
    if (/\s/.test(candidate)) continue;
    candidates.push(candidate);
  }
  return candidates;
}

function buildKnownExtensionSet(extra: readonly string[] | undefined): Set<string> {
  if (!extra || extra.length === 0) return BUILTIN_COMPOUND_EXTENSIONS;
  const known = new Set<string>(BUILTIN_COMPOUND_EXTENSIONS);
  for (const item of extra) {
    const normalized = normalizeExtension(item);
    if (normalized) known.add(normalized);
  }
  return known;
}

/**
 * Extracts the lowercase extension (including dot), or "". Known compound
 * extensions are returned intact; anything else uses the last dot segment.
 * Extra known extensions (for example saved compound selections) extend the
 * built-in list.
 */
export function extensionFromPath(
  path: string,
  knownExtensions: readonly string[] = []
): string {
  const base = baseNameOf(path);
  if (!base) return "";
  const candidates = extensionCandidates(base);
  if (candidates.length === 0) return "";
  const known = buildKnownExtensionSet(knownExtensions);
  for (const candidate of candidates) {
    if (known.has(candidate)) return candidate;
  }
  return candidates[candidates.length - 1] ?? "";
}

/**
 * Normalizes one extension token to ".ext" or ".part.ext" (lowercase).
 * Invalid values -> "".
 */
export function normalizeExtension(input: unknown): string {
  if (typeof input !== "string") return "";
  let text = input.trim().toLowerCase();
  if (!text) return "";
  if (text.startsWith("*")) text = text.slice(1).trim();
  if (!text) return "";
  if (text.includes("/") || text.includes("\\") || /\s/.test(text)) return "";
  if (!text.startsWith(".")) text = `.${text}`;
  const body = text.slice(1);
  if (!body || body.startsWith(".") || body.endsWith(".") || body.includes("..")) return "";
  return `.${body}`;
}

/**
 * Normalizes a list/string of extensions into a unique sorted list.
 * Missing or unusable values fall back to the normalized fallback list.
 */
export function normalizeExtensionList(
  input: unknown,
  fallback: readonly string[] = []
): string[] {
  let raw: string[];
  if (Array.isArray(input)) {
    raw = input.filter((item): item is string => typeof item === "string");
  } else if (typeof input === "string") {
    raw = input.split(/[\s,，;；]+/).filter(Boolean);
  } else {
    raw = [...fallback];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const extension = normalizeExtension(item);
    if (!extension || seen.has(extension)) continue;
    seen.add(extension);
    result.push(extension);
  }
  return result.sort((a, b) => a.localeCompare(b));
}

/**
 * True when the path has an extension explicitly included in settings.
 * Matching walks suffixes from most specific to least specific, so an excluded
 * ".mtn.md" wins over an included ".md", while configured ".md" still covers
 * compound Markdown files when the compound token is not configured at all.
 * When both lists contain the same token, inclusion wins.
 */
export function isExtensionIncluded(
  path: string,
  includedExtensions: readonly string[],
  excludedExtensions: readonly string[] = []
): boolean {
  const base = baseNameOf(path);
  if (!base) return false;
  const candidates = extensionCandidates(base);
  if (candidates.length === 0) return false;
  const included = new Set<string>();
  for (const token of includedExtensions ?? []) {
    const normalized = normalizeExtension(token);
    if (normalized) included.add(normalized);
  }
  const excluded = new Set<string>();
  for (const token of excludedExtensions ?? []) {
    const normalized = normalizeExtension(token);
    if (normalized) excluded.add(normalized);
  }
  for (const candidate of candidates) {
    if (included.has(candidate)) return true;
    if (excluded.has(candidate)) return false;
  }
  return false;
}

/** Counts files per extension, ordered by frequency then name. */
export function countExtensionsFromPaths(
  paths: readonly string[],
  knownExtensions: readonly string[] = []
): ExtensionCount[] {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const extension = extensionFromPath(path, knownExtensions);
    if (!extension) continue;
    counts.set(extension, (counts.get(extension) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([extension, count]) => ({ extension, count }))
    .sort((a, b) => b.count - a.count || a.extension.localeCompare(b.extension));
}
