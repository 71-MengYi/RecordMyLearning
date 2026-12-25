import { formatTime } from "./time";
import type { LedgerSettings } from "../settings-model";

export interface ResolvedTarget {
  ok: true;
  /** Vault-relative path including `.md`. */
  path: string;
  /** Rendered relative path (without root and without `.md`). */
  relativeLabel: string;
  /** Final file basename without `.md`. */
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

export function normalizeRelativeTemplate(template: string): string {
  let result = normalizeVaultPath(template);
  result = result.replace(/\.md$/i, "");
  result = result.replace(/\/+$/g, "");
  return result;
}

function validatePathShape(path: string, label: string): string | null {
  if (!path) return `${label}不能为空。`;
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) {
    return `${label}必须是仓库内的相对路径，不能以 / 或盘符开头。`;
  }
  if (ILLEGAL_PATH_CHARS.test(path)) {
    return `${label}包含文件名不支持的字符（< > : " | ? * 或控制字符）；为保证多端同步，请避免在文件名模板中使用冒号等符号。`;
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

export function validatePathTemplate(template: string): string | null {
  const normalized = normalizeRelativeTemplate(template);
  if (!normalized) return "周期笔记路径模板不能为空。";
  let insideLiteral = false;
  for (const char of normalized) {
    if (char === "[") {
      if (insideLiteral) return "周期笔记路径模板的方括号不能嵌套，请检查字面量写法。";
      insideLiteral = true;
    } else if (char === "]") {
      if (!insideLiteral) return "周期笔记路径模板存在多余的右方括号 ]，字面量请写成 [文本]。";
      insideLiteral = false;
    }
  }
  if (insideLiteral) {
    return "周期笔记路径模板存在未闭合的左方括号 [，字面量请写成 [文本]。";
  }
  const now = Date.now();
  // Validate against several dates so week-year, quarter and leap-day tokens
  // are exercised as well.
  const samples = [now, now + 86_400_000, Date.UTC(2024, 1, 29), Date.UTC(2026, 11, 31)];
  for (const stamp of samples) {
    let rendered: string;
    try {
      rendered = normalizeRelativeTemplate(formatTime(stamp, normalized));
    } catch {
      return "周期笔记路径模板无法被解析，请检查方括号和格式 token。";
    }
    const shapeError = validatePathShape(rendered, "格式化后的记录路径");
    if (shapeError) return shapeError;
  }
  return null;
}

export function resolvePeriodicPath(
  settings: Pick<LedgerSettings, "destinationRoot" | "pathTemplate">,
  timestamp: number
): TargetResolution {
  const root = normalizeVaultPath(settings.destinationRoot);
  const rootError = validateDestinationRoot(root);
  if (rootError) return { ok: false, error: rootError };
  const template = normalizeRelativeTemplate(settings.pathTemplate);
  if (!template) return { ok: false, error: "周期笔记路径模板不能为空。" };
  const templateError = validatePathTemplate(template);
  if (templateError) return { ok: false, error: templateError };
  let rendered: string;
  try {
    rendered = normalizeRelativeTemplate(formatTime(timestamp, template));
  } catch {
    return { ok: false, error: "周期笔记路径模板无法被解析，请检查格式 token。" };
  }
  const shapeError = validatePathShape(rendered, "格式化后的记录路径");
  if (shapeError) return { ok: false, error: shapeError };
  const relativeLabel = rendered;
  const path = `${root}/${rendered}.md`;
  const fullError = validatePathShape(root, "记录根目录");
  if (fullError) return { ok: false, error: fullError };
  const segments = path.split("/");
  const basename = segments[segments.length - 1]?.replace(/\.md$/i, "") ?? "";
  if (!basename) return { ok: false, error: "无法从模板解析出有效的笔记名。" };
  return { ok: true, path, relativeLabel, basename };
}

export interface TemplatePreviewRow {
  label: string;
  timestamp: number;
  path?: string;
  error?: string;
}

export function templatePreview(
  settings: Pick<LedgerSettings, "destinationRoot" | "pathTemplate">,
  now: number,
  dayMs = 86_400_000
): TemplatePreviewRow[] {
  const samples: Array<[string, number]> = [
    ["现在", now],
    ["1 天后", now + dayMs],
    ["32 天后", now + 32 * dayMs]
  ];
  return samples.map(([label, timestamp]) => {
    const resolved = resolvePeriodicPath(settings, timestamp);
    return resolved.ok
      ? { label, timestamp, path: resolved.path }
      : { label, timestamp, error: resolved.error };
  });
}

export function displayNameFromPath(path: string): string {
  const normalized = normalizeVaultPath(path);
  const parts = normalized.split("/");
  return (parts[parts.length - 1] ?? normalized).replace(/\.md$/i, "");
}

export function linkTargetFromPath(path: string): string {
  return normalizeVaultPath(path).replace(/\.md$/i, "");
}

export function isExcludedBySettings(path: string, settings: LedgerSettings): boolean {
  const normalized = normalizeVaultPath(path);
  const root = normalizeVaultPath(settings.destinationRoot);
  if (root && (normalized === root || normalized.startsWith(`${root}/`))) return true;
  if (normalized.startsWith(".obsidian/") || normalized.startsWith(".trash/")) return true;
  for (const folder of settings.excludedFolders) {
    const clean = normalizeVaultPath(folder);
    if (!clean) continue;
    if (normalized === clean || normalized.startsWith(`${clean}/`)) return true;
  }
  return false;
}

export function resolveConflictCopyPath(originalTargetPath: string, timestamp: number): string {
  const normalized = normalizeVaultPath(originalTargetPath);
  const stem = normalized.replace(/\.md$/i, "");
  const slash = stem.lastIndexOf("/");
  const dir = slash >= 0 ? stem.slice(0, slash) : "";
  const base = slash >= 0 ? stem.slice(slash + 1) : stem;
  const suffix = formatTime(timestamp, "YYYYMMDD-HHmmss");
  const copyName = `${base}.冲突副本-${suffix}.md`;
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
