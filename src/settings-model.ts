import {
  DEFAULT_INCLUDED_EXTENSIONS,
  normalizeExtensionList
} from "./core/extensions";

export interface LedgerSettings {
  /** Vault-relative folder that receives periodic record notes. */
  destinationRoot: string;
  /** Automatic commit interval in hours. `null` disables automatic commits. */
  autoCommitHours: number | null;
  /** Vault-relative folder prefixes that are never tracked. */
  excludedFolders: string[];
  /** File extensions (lowercase, including dot) whose files are tracked. */
  includedExtensions: string[];
  /**
   * Saved excluded extensions. Exclusions are also implied for any extension
   * absent from includedExtensions; this explicit list lets the selector keep
   * a configured exclusion visible after every file of that type is deleted.
   */
  excludedExtensions: string[];
  showWordCount: boolean;
  showRatioBar: boolean;
  showAiSummary: boolean;
  aiBaseUrl: string;
  aiModel: string;
  aiTimeoutSec: number;
  /**
   * Whether the one-time onboarding card has been dismissed. Fresh installs
   * start at `false`; data files created before this field existed normalize
   * to `true` so upgrading users are not greeted again.
   */
  onboardingDismissed: boolean;
}

export interface RecordStyleOptions {
  showWordCount: boolean;
  showRatioBar: boolean;
}

export const DEFAULT_SETTINGS: LedgerSettings = {
  destinationRoot: "变更记录",
  autoCommitHours: null,
  excludedFolders: [],
  includedExtensions: [...DEFAULT_INCLUDED_EXTENSIONS],
  excludedExtensions: [],
  showWordCount: true,
  showRatioBar: true,
  // D2: AI summaries are opt-in on fresh installs; existing saved values win.
  showAiSummary: false,
  aiBaseUrl: "",
  aiModel: "",
  aiTimeoutSec: 20,
  onboardingDismissed: false
};

export const MIN_AUTO_COMMIT_HOURS = 0.01;
export const MAX_AUTO_COMMIT_HOURS = 720;
export const MIN_AI_TIMEOUT_SEC = 3;
export const MAX_AI_TIMEOUT_SEC = 120;

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export function normalizeExcludedFolders(input: unknown): string[] {
  const raw: string[] = Array.isArray(input)
    ? input.filter((item): item is string => typeof item === "string")
    : typeof input === "string"
      ? input.split(/[\n,，;；]+/)
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const normalized = item
      .replace(/\\/g, "/")
      .trim()
      .replace(/^\/+|\/+$/g, "")
      .replace(/\/{2,}/g, "/");
    if (!normalized || normalized === "." || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

export function parseExcludedFoldersText(input: string): string[] {
  return normalizeExcludedFolders(input);
}

export function normalizeSettings(raw: unknown): LedgerSettings {
  const isRecord = raw !== null && typeof raw === "object" && !Array.isArray(raw);
  const value = (isRecord ? raw : {}) as Partial<LedgerSettings>;
  // Any existing data.json content (even a single unrelated key) marks an
  // upgraded install: do not show the first-run onboarding again.
  const legacyInstall = isRecord && Object.keys(raw as object).length > 0;
  const hours = value.autoCommitHours;
  const validHours =
    typeof hours === "number" &&
    Number.isFinite(hours) &&
    hours >= MIN_AUTO_COMMIT_HOURS &&
    hours <= MAX_AUTO_COMMIT_HOURS
      ? hours
      : null;
  const timeout = value.aiTimeoutSec;
  const timeoutSec =
    typeof timeout === "number" && Number.isFinite(timeout)
      ? Math.min(MAX_AI_TIMEOUT_SEC, Math.max(MIN_AI_TIMEOUT_SEC, Math.round(timeout)))
      : DEFAULT_SETTINGS.aiTimeoutSec;
  const includedExtensions = normalizeExtensionList(
    value.includedExtensions,
    DEFAULT_SETTINGS.includedExtensions
  );
  const includedSet = new Set(includedExtensions);
  const excludedExtensions = normalizeExtensionList(value.excludedExtensions, []).filter(
    (extension) => !includedSet.has(extension)
  );
  return {
    destinationRoot: asString(value.destinationRoot, DEFAULT_SETTINGS.destinationRoot).trim(),
    autoCommitHours: validHours,
    excludedFolders: normalizeExcludedFolders(value.excludedFolders),
    includedExtensions,
    excludedExtensions,
    showWordCount: asBoolean(value.showWordCount, DEFAULT_SETTINGS.showWordCount),
    showRatioBar: asBoolean(value.showRatioBar, DEFAULT_SETTINGS.showRatioBar),
    showAiSummary: asBoolean(value.showAiSummary, DEFAULT_SETTINGS.showAiSummary),
    aiBaseUrl: asString(value.aiBaseUrl, DEFAULT_SETTINGS.aiBaseUrl).trim(),
    aiModel: asString(value.aiModel, DEFAULT_SETTINGS.aiModel).trim(),
    aiTimeoutSec: timeoutSec,
    onboardingDismissed: asBoolean(value.onboardingDismissed, legacyInstall)
  };
}

export function styleOptionsFromSettings(settings: LedgerSettings): RecordStyleOptions {
  return {
    showWordCount: settings.showWordCount,
    showRatioBar: settings.showRatioBar
  };
}

export interface ParsedHours {
  value: number | null;
  error?: string;
}

/** Parses the free-form "automatic record interval in hours" setting. */
export function parseAutoCommitHours(raw: string): ParsedHours {
  const text = raw.trim();
  if (!text) return { value: null };
  if (!/^[+]?(?:\d+\.?\d*|\.\d+)$/.test(text)) {
    return { value: null, error: "请输入大于 0 的小时数，例如 1、2、6、0.5；留空或 0 表示关闭。" };
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value === 0) {
    if (value === 0) return { value: null };
    return { value: null, error: "请输入有效的小时数。" };
  }
  if (value < MIN_AUTO_COMMIT_HOURS || value > MAX_AUTO_COMMIT_HOURS) {
    return {
      value: null,
      error: `自动记录间隔需在 ${MIN_AUTO_COMMIT_HOURS}–${MAX_AUTO_COMMIT_HOURS} 小时之间。`
    };
  }
  return { value };
}
