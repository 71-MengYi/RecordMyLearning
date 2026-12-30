import { formatTime } from "./time";
import { extensionFromPath, isExtensionIncluded } from "./extensions";
import type { LedgerSettings } from "../settings-model";

/** Fixed monthly period key. */
export const MONTHLY_PERIOD_TEMPLATE = "YYYY-MM";

/** Monthly compressed sync store suffix: `${destinationRoot}/YYYY-MM.ncl.json.gz`. */
export const RECORD_STORE_SUFFIX = ".ncl.json.gz";

/** Legacy v1 Markdown monthly record suffix: `${destinationRoot}/YYYY-MM.md`. */
export const LEGACY_MONTHLY_SUFFIX = ".md";

const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isMonthKey(value: string): boolean {
  return MONTH_KEY_RE.test(value);
}

export interface ResolvedTarget {
  ok: true;
  /** Vault-relative path including the compressed store suffix. */
  path: string;
  /** Rendered relative path (without root and suffix). */
  relativeLabel: string;
  /** Final file basename without suffix. */
  basename: string;
}

export interface TargetError {
  ok: false;
  error: string;
}

export type TargetResolution = ResolvedTarget | TargetError;

const ILLEGAL_PATH_CHARS = /[<>:"|?*\u0000-\u001f]/;

export function normalizeVaultPath(input: string): string {
  return input
    .replace(/\\/g, "/")
    .trim()
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

function validatePathShape(path: string, label: string): string | null {
  if (!path) return `${label}不能为空。`;
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) {
    return `${label}必须是仓库内的相对路径，不能以 / 或盘符开头。`;
  }
  if (ILLEGAL_PATH_CHARS.test(path)) {
    return `${label}包含文件名不支持的字符（< > : " | ? * 或控制字符）；为保证多端同步，请避免在路径中使用冒号等符号。`;
  }
  const segments = path.split("/");
  for (const segment of segments) {
    if (!segment) return `${label}不能包含空的路径段。`;
    if (segment === "." || segment === "..") {
      return `${label}不能包含 . 或 .. 路径段。`;
    }
    if (/[ .]$/.test(segment)) {
      return `${label}的路径段不能以空格或点结尾。`;
    }
  }
  if (segments[0] === ".obsidian" || segments[0] === ".trash") {
    return `${label}不能指向 Obsidian 的系统目录。`;
  }
  return null;
}

export function validateDestinationRoot(root: string): string | null {
  const normalized = normalizeVaultPath(root);
  if (!normalized) return "记录根目录不能为空，请填写仓库内的一个目录，例如「变更记录」。";
  return validatePathShape(normalized, "记录根目录");
}

export function resolvePeriodicPath(
  settings: Pick<LedgerSettings, "destinationRoot">,
  timestamp: number
): TargetResolution {
  const root = normalizeVaultPath(settings.destinationRoot);
  const rootError = validateDestinationRoot(root);
  if (rootError) return { ok: false, error: rootError };
  const monthKey = formatTime(timestamp, MONTHLY_PERIOD_TEMPLATE);
  return {
    ok: true,
    path: `${root}/${monthKey}${RECORD_STORE_SUFFIX}`,
    relativeLabel: monthKey,
    basename: monthKey
  };
}

export function recordStorePathForMonth(root: string, monthKey: string): string {
  const normalizedRoot = normalizeVaultPath(root);
  return normalizedRoot
    ? `${normalizedRoot}/${monthKey}${RECORD_STORE_SUFFIX}`
    : `${monthKey}${RECORD_STORE_SUFFIX}`;
}

export function recordStoreFileNameForMonth(monthKey: string): string {
  return `${monthKey}${RECORD_STORE_SUFFIX}`;
}

export function legacyMonthlyPathForMonth(root: string, monthKey: string): string {
  const normalizedRoot = normalizeVaultPath(root);
  return normalizedRoot
    ? `${normalizedRoot}/${monthKey}${LEGACY_MONTHLY_SUFFIX}`
    : `${monthKey}${LEGACY_MONTHLY_SUFFIX}`;
}

export function displayNameFromPath(path: string): string {
  const normalized = normalizeVaultPath(path);
  const parts = normalized.split("/");
  const base = parts[parts.length - 1] ?? normalized;
  const extension = extensionFromPath(normalized);
  return extension ? base.slice(0, base.length - extension.length) : base;
}

export function linkTargetFromPath(path: string): string {
  return normalizeVaultPath(path).replace(/\.md$/i, "");
}

/** Automatic exclusions independent of user folder selections. */
export function isAutoExcludedPath(
  path: string,
  settings: Pick<LedgerSettings, "destinationRoot">
): boolean {
  const normalized = normalizeVaultPath(path);
  const root = normalizeVaultPath(settings.destinationRoot);
  if (root && (normalized === root || normalized.startsWith(`${root}/`))) return true;
  if (
    normalized === ".obsidian" ||
    normalized.startsWith(".obsidian/") ||
    normalized === ".trash" ||
    normalized.startsWith(".trash/")
  ) {
    return true;
  }
  return false;
}

/** Automatic exclusions plus the user's excluded folders. */
export function isPathExcludedBySettings(
  path: string,
  settings: Pick<LedgerSettings, "destinationRoot" | "excludedFolders">
): boolean {
  const normalized = normalizeVaultPath(path);
  if (isAutoExcludedPath(normalized, settings)) return true;
  for (const folder of settings.excludedFolders) {
    const clean = normalizeVaultPath(folder);
    if (!clean) continue;
    if (normalized === clean || normalized.startsWith(`${clean}/`)) return true;
  }
  return false;
}

/**
 * True when a file path is outside the configured recording scope: either
 * auto/explicitly excluded by folder, or its extension is not included.
 */
export function isExcludedBySettings(path: string, settings: LedgerSettings): boolean {
  const normalized = normalizeVaultPath(path);
  if (isPathExcludedBySettings(normalized, settings)) return true;
  return !isExtensionIncluded(
    normalized,
    settings.includedExtensions,
    settings.excludedExtensions
  );
}

export function resolveConflictCopyPath(originalTargetPath: string, timestamp: number): string {
  const normalized = normalizeVaultPath(originalTargetPath);
  const hasStoreSuffix = normalized.toLowerCase().endsWith(RECORD_STORE_SUFFIX);
  const hasMdSuffix = /\.md$/i.test(normalized);
  const stem = hasStoreSuffix
    ? normalized.slice(0, -RECORD_STORE_SUFFIX.length)
    : hasMdSuffix
      ? normalized.slice(0, -3)
      : normalized;
  const slash = stem.lastIndexOf("/");
  const dir = slash >= 0 ? stem.slice(0, slash) : "";
  const base = slash >= 0 ? stem.slice(slash + 1) : stem;
  const suffix = formatTime(timestamp, "YYYYMMDD-HHmmss");
  const copyName = hasMdSuffix
    ? `${base}.冲突副本-${suffix}.md`
    : `${base}.冲突副本-${suffix}${RECORD_STORE_SUFFIX}`;
  return dir ? `${dir}/${copyName}` : copyName;
}

export function formatDateTime(timestamp: number): string {
  return formatTime(timestamp, "YYYY-MM-DD HH:mm:ss");
}

export function formatAutoSchedule(timestamp: number, now = Date.now()): string {
  const deltaMinutes = Math.max(0, Math.round((timestamp - now) / 60_000));
  if (deltaMinutes < 1) return "不到 1 分钟后";
  if (deltaMinutes < 60) return `约 ${deltaMinutes} 分钟后`;
  const hours = Math.floor(deltaMinutes / 60);
  const minutes = deltaMinutes % 60;
  return minutes ? `约 ${hours} 小时 ${minutes} 分钟后` : `约 ${hours} 小时后`;
}

export function computeNextAutoDue(
  lastAutoCommitAt: number | undefined,
  hours: number | null,
  now: number
): number | null {
  if (hours === null || !Number.isFinite(hours) || hours <= 0) return null;
  const intervalMs = hours * 3_600_000;
  if (typeof lastAutoCommitAt !== "number" || !Number.isFinite(lastAutoCommitAt)) {
    return now + intervalMs;
  }
  return lastAutoCommitAt + intervalMs;
}
