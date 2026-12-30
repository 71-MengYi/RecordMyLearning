import {
  countExtensionsFromPaths,
  extensionFromPath,
  normalizeExtension,
  normalizeExtensionList,
  type ExtensionCount
} from "./extensions";
import { normalizeVaultPath } from "./paths";
import { normalizeExcludedFolders, type LedgerSettings } from "../settings-model";

export interface ScopeVaultEntry {
  path: string;
  kind: "folder" | "file";
}

export interface ScopeFileNode {
  kind: "file";
  name: string;
  path: string;
  extension: string;
}

export interface ScopeFolderNode {
  kind: "folder";
  name: string;
  path: string;
  children: ScopeTreeNode[];
}

export type ScopeTreeNode = ScopeFolderNode | ScopeFileNode;

export interface ScopeVaultSnapshot {
  extensions: ExtensionCount[];
  tree: ScopeTreeNode[];
}

export interface ExtensionScopeEntry {
  extension: string;
  count: number;
  included: boolean;
  /** Present in the vault now but absent from both saved lists. */
  isNew: boolean;
}

export interface ScopeSelection {
  includedExtensions: string[];
  excludedExtensions: string[];
  excludedFolders: string[];
}

export interface ExcludedFolderSummary {
  roots: Array<{ path: string; name: string; descendantCount: number }>;
  inheritedCount: number;
}

function isHiddenRoot(firstSegment: string, configDir: string): boolean {
  const normalizedConfigDir = normalizeVaultPath(configDir);
  return (Boolean(normalizedConfigDir) && firstSegment === normalizedConfigDir) || firstSegment === ".trash";
}

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".ico",
  ".avif",
  ".tif",
  ".tiff",
  ".psd",
  ".pdf",
  ".zip",
  ".gz",
  ".tgz",
  ".tar",
  ".rar",
  ".7z",
  ".bz2",
  ".xz",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".flac",
  ".aac",
  ".mp4",
  ".mov",
  ".avi",
  ".mkv",
  ".webm",
  ".wmv",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".jar",
  ".class",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".epub",
  ".db",
  ".sqlite"
]);

/**
 * Binary formats are intentionally skipped for text-diff tracking even if the
 * user clicks their extension chip to include it. Kept as a heuristic so
 * common images/archives are never read as UTF-8 in bulk.
 */
export function isLikelyBinaryExtension(extensionOrPath: string): boolean {
  const extension = extensionOrPath.includes("/") || extensionOrPath.includes("\\")
    ? extensionFromPath(extensionOrPath)
    : normalizeExtension(extensionOrPath);
  if (!extension) return false;
  // Check the full compound token first, then its shorter trailing suffixes
  // (for example ".tar.gz" falls back to ".gz").
  let candidate = extension;
  while (candidate) {
    if (BINARY_EXTENSIONS.has(candidate)) return true;
    const nextDot = candidate.indexOf(".", 1);
    if (nextDot < 0) break;
    candidate = candidate.slice(nextDot);
  }
  return false;
}

/**
 * Detects decoded binary-looking text (NUL bytes, replacement characters or
 * control characters). A false positive would only skip a file; this guards
 * included binary extensions from producing garbage diffs.
 */
export function isLikelyBinaryText(text: string): boolean {
  if (!text) return false;
  if (text.includes("\u0000")) return true;
  const limit = Math.min(text.length, 8192);
  if (limit === 0) return false;
  let suspicious = 0;
  for (let index = 0; index < limit; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 0xfffd) {
      suspicious += 1;
    } else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      suspicious += 1;
    }
  }
  return suspicious / limit > 0.02;
}

function compareNames(a: ScopeTreeNode, b: ScopeTreeNode): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  const byName = a.name.localeCompare(b.name, "zh-CN", {
    numeric: true,
    sensitivity: "base"
  });
  return byName !== 0 ? byName : a.path.localeCompare(b.path);
}

function sortTree(nodes: ScopeTreeNode[]): void {
  nodes.sort(compareNames);
  for (const node of nodes) {
    if (node.kind === "folder") sortTree(node.children);
  }
}

/**
 * Builds the folder/file tree shown by the folder selector from a flat vault
 * listing. System folders (the configured config folder and .trash) are
 * omitted; empty folders and root-level files are preserved, and folders sort
 * before files.
 */
export function buildVaultScopeTree(
  entries: readonly ScopeVaultEntry[],
  knownExtensions: readonly string[] = [],
  configDir = ""
): ScopeTreeNode[] {
  const root: ScopeFolderNode = { kind: "folder", name: "", path: "", children: [] };
  const folders = new Map<string, ScopeFolderNode>([["", root]]);
  const files = new Set<string>();

  const ensureFolder = (path: string): ScopeFolderNode | null => {
    if (!path) return root;
    const existing = folders.get(path);
    if (existing) return existing;
    const slash = path.lastIndexOf("/");
    const parentPath = slash >= 0 ? path.slice(0, slash) : "";
    const name = slash >= 0 ? path.slice(slash + 1) : path;
    const parent = ensureFolder(parentPath);
    if (!parent) return null;
    const node: ScopeFolderNode = { kind: "folder", name, path, children: [] };
    folders.set(path, node);
    parent.children.push(node);
    return node;
  };

  for (const entry of entries) {
    const normalized = normalizeVaultPath(entry.path);
    if (!normalized) continue;
    const firstSegment = normalized.split("/")[0] ?? "";
    if (isHiddenRoot(firstSegment, configDir)) continue;

    if (entry.kind === "folder") {
      ensureFolder(normalized);
      continue;
    }
    if (files.has(normalized) || folders.has(normalized)) continue;
    const slash = normalized.lastIndexOf("/");
    const parentPath = slash >= 0 ? normalized.slice(0, slash) : "";
    const parent = ensureFolder(parentPath);
    if (!parent) continue;
    files.add(normalized);
    parent.children.push({
      kind: "file",
      name: slash >= 0 ? normalized.slice(slash + 1) : normalized,
      path: normalized,
      extension: extensionFromPath(normalized, knownExtensions)
    });
  }

  sortTree(root.children);
  return root.children;
}

/** Builds a complete vault snapshot from flat file/folder entries. */
export function createScopeVaultSnapshot(
  entries: readonly ScopeVaultEntry[],
  knownExtensions: readonly string[] = [],
  configDir = ""
): ScopeVaultSnapshot {
  const visibleEntries = entries.filter((entry) => {
    const normalized = normalizeVaultPath(entry.path);
    if (!normalized) return false;
    return !isHiddenRoot(normalized.split("/")[0] ?? "", configDir);
  });
  const filePaths = visibleEntries
    .filter((entry) => entry.kind === "file")
    .map((entry) => entry.path);
  return {
    extensions: countExtensionsFromPaths(filePaths, knownExtensions),
    tree: buildVaultScopeTree(visibleEntries, knownExtensions, configDir)
  };
}

/**
 * Merges the vault's current extensions with previously saved selections.
 * Saved extensions whose files have all disappeared stay in the list with
 * count 0; new vault extensions default to excluded and are flagged isNew.
 */
export function buildExtensionScopeEntries(
  counts: readonly ExtensionCount[],
  settings: Pick<LedgerSettings, "includedExtensions" | "excludedExtensions">
): ExtensionScopeEntry[] {
  const includedSet = new Set(normalizeExtensionList(settings.includedExtensions));
  const excludedSet = new Set(normalizeExtensionList(settings.excludedExtensions));
  for (const extension of includedSet) excludedSet.delete(extension);

  const countByExtension = new Map<string, number>();
  const currentOrder: string[] = [];
  for (const item of counts) {
    const extension = normalizeExtension(item.extension);
    if (!extension) continue;
    const count = typeof item.count === "number" && Number.isFinite(item.count)
      ? Math.max(0, Math.floor(item.count))
      : 0;
    if (countByExtension.has(extension)) {
      countByExtension.set(extension, (countByExtension.get(extension) ?? 0) + count);
    } else {
      countByExtension.set(extension, count);
      currentOrder.push(extension);
    }
  }

  const entries: ExtensionScopeEntry[] = [];
  const seen = new Set<string>();
  for (const extension of currentOrder) {
    if (seen.has(extension)) continue;
    seen.add(extension);
    const count = countByExtension.get(extension) ?? 0;
    const explicitIncluded = includedSet.has(extension);
    const explicitExcluded = excludedSet.has(extension);
    const inherited = explicitIncluded || explicitExcluded
      ? null
      : resolveInheritedExtensionState(extension, includedSet, excludedSet);
    const included = explicitIncluded || inherited === true;
    entries.push({
      extension,
      count,
      included,
      isNew:
        count > 0 &&
        !included &&
        !explicitExcluded &&
        inherited === null
    });
  }

  const stored = normalizeExtensionList([...includedSet, ...excludedSet]);
  for (const extension of stored) {
    if (seen.has(extension)) continue;
    seen.add(extension);
    entries.push({
      extension,
      count: 0,
      included: includedSet.has(extension),
      isNew: false
    });
  }
  return entries;
}

/**
 * Compound extensions inherit the decision of their shorter parent suffix
 * (".mtn.md" -> ".md") unless they were explicitly saved. This keeps existing
 * ".md"-included setups tracking compound Markdown notes after the parser
 * starts listing them as distinct extensions.
 */
function resolveInheritedExtensionState(
  extension: string,
  includedSet: ReadonlySet<string>,
  excludedSet: ReadonlySet<string>
): boolean | null {
  let current = extension;
  while (true) {
    const nextDot = current.indexOf(".", 1);
    if (nextDot < 0) return null;
    current = current.slice(nextDot);
    if (includedSet.has(current)) return true;
    if (excludedSet.has(current)) return false;
  }
}

export function countExtensionScope(
  entries: readonly ExtensionScopeEntry[],
  includedState?: ReadonlyMap<string, boolean>
): { included: number; excluded: number; missing: number } {
  let included = 0;
  let excluded = 0;
  let missing = 0;
  for (const entry of entries) {
    const isIncluded = includedState?.has(entry.extension)
      ? Boolean(includedState.get(entry.extension))
      : entry.included;
    if (isIncluded) included += 1;
    else excluded += 1;
    if (entry.count === 0) missing += 1;
  }
  return { included, excluded, missing };
}

export function buildExtensionScopeSelection(
  entries: readonly ExtensionScopeEntry[],
  includedState: ReadonlyMap<string, boolean>
): Pick<ScopeSelection, "includedExtensions" | "excludedExtensions"> {
  const included: string[] = [];
  const excluded: string[] = [];
  for (const entry of entries) {
    const isIncluded = includedState.has(entry.extension)
      ? Boolean(includedState.get(entry.extension))
      : entry.included;
    if (isIncluded) included.push(entry.extension);
    else excluded.push(entry.extension);
  }
  const includedExtensions = normalizeExtensionList(included);
  const includedSet = new Set(includedExtensions);
  const excludedExtensions = normalizeExtensionList(excluded).filter(
    (extension) => !includedSet.has(extension)
  );
  return { includedExtensions, excludedExtensions };
}

function findFolderNode(nodes: readonly ScopeTreeNode[], path: string): ScopeFolderNode | null {
  for (const node of nodes) {
    if (node.kind !== "folder") continue;
    if (node.path === path) return node;
    const nested = findFolderNode(node.children, path);
    if (nested) return nested;
  }
  return null;
}

export function countScopeDescendants(node: ScopeFolderNode): number {
  let total = 0;
  for (const child of node.children) {
    total += 1;
    if (child.kind === "folder") total += countScopeDescendants(child);
  }
  return total;
}

/**
 * Collapses excluded folders to their topmost entries and counts how many
 * visible descendants inherit each exclusion. Entries that no longer exist in
 * the tree are still kept as roots so persisted exclusions are never lost.
 */
export function summarizeExcludedFolders(
  excludedFolders: readonly string[],
  tree: readonly ScopeTreeNode[] = []
): ExcludedFolderSummary {
  const clean = normalizeExcludedFolders(excludedFolders);
  const set = new Set(clean);
  const roots = clean
    .filter((path) => {
      const parts = path.split("/");
      for (let index = 1; index < parts.length; index += 1) {
        const ancestor = parts.slice(0, index).join("/");
        if (set.has(ancestor)) return false;
      }
      return true;
    })
    .sort((a, b) => a.localeCompare(b));

  const rootDetails = roots.map((path) => {
    const segments = path.split("/");
    const node = findFolderNode(tree, path);
    return {
      path,
      name: segments[segments.length - 1] ?? path,
      descendantCount: node ? countScopeDescendants(node) : 0
    };
  });
  const inheritedCount = rootDetails.reduce(
    (total, root) => total + root.descendantCount,
    0
  );
  return { roots: rootDetails, inheritedCount };
}
