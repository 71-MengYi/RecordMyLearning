/**
 * Pure helpers for file-extension scope. Extensions are stored with a single
 * leading dot and lowercase (for example ".md") so case differences in vault
 * paths never create duplicate scope entries.
 */

export const DEFAULT_INCLUDED_EXTENSIONS = [".md"] as const;

export interface ExtensionCount {
  extension: string;
  count: number;
}

/** Extracts the lowercase trailing extension (including dot), or "". */
export function extensionFromPath(path: string): string {
  const normalized = (typeof path === "string" ? path : "").replace(/\\/g, "/").trim();
  if (!normalized) return "";
  const slash = normalized.lastIndexOf("/");
  const base = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const dot = base.lastIndexOf(".");
  // A leading-dot dotfile such as ".gitignore" has no extension; "name." too.
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot).toLowerCase();
}

/** Normalizes one extension token to ".ext" (lowercase). Invalid values -> "". */
export function normalizeExtension(input: unknown): string {
  if (typeof input !== "string") return "";
  let text = input.trim().toLowerCase();
  if (!text) return "";
  if (text.startsWith("*")) text = text.slice(1).trim();
  if (!text) return "";
  if (text.includes("/") || text.includes("\\") || /\s/.test(text)) return "";
  const dot = text.lastIndexOf(".");
  const body = dot >= 0 ? text.slice(dot + 1) : text;
  if (!body) return "";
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

/** True when the path has an extension explicitly included in settings. */
export function isExtensionIncluded(
  path: string,
  includedExtensions: readonly string[]
): boolean {
  const extension = extensionFromPath(path);
  if (!extension) return false;
  return includedExtensions.includes(extension);
}

/** Counts files per extension, ordered by frequency then name. */
export function countExtensionsFromPaths(paths: readonly string[]): ExtensionCount[] {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const extension = extensionFromPath(path);
    if (!extension) continue;
    counts.set(extension, (counts.get(extension) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([extension, count]) => ({ extension, count }))
    .sort((a, b) => b.count - a.count || a.extension.localeCompare(b.extension));
}
