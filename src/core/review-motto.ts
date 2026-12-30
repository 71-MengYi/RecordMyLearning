import type { LedgerSettings } from "../settings-model";
import { hashText } from "./hash";
import {
  formatLocalDateKey,
  getWeekStart,
  type HistoryRangeMode,
  type RecordTimelineItem,
  type RecordTimelineModel
} from "./record-history";

export const REVIEW_MOTTO_CACHE_FORMAT = "record-my-learning-review-motto-cache";
export const REVIEW_MOTTO_CACHE_VERSION = 1;
export const REVIEW_MOTTO_MAX_ENTRIES = 48;
/** Hard cap applied after model output; the prompt asks for <= 26 Chinese characters. */
export const REVIEW_MOTTO_MAX_LENGTH = 36;

export type ReviewMottoSource = "ai" | "local";
export type ReviewMottoReason =
  | "disabled"
  | "unconfigured"
  | "failed"
  | "empty-response"
  | "empty";

export type ReviewMottoSettings = Pick<
  LedgerSettings,
  "showAiSummary" | "aiBaseUrl" | "aiModel" | "aiTimeoutSec"
>;

export interface ReviewMottoScope {
  /** Stable cache key for the selected range: week start, month, year or all. */
  key: string;
  mode: HistoryRangeMode;
  /** Label shown after the kicker, e.g. 本周 / 本月 / 这一年 / 全部时间. */
  periodLabel: string;
  /** Existing review range label, e.g. 2026 年 12 月. */
  rangeLabel: string;
}

export interface ReviewMottoNoteHighlight {
  name: string;
  count: number;
  netCharacters: number;
  summary?: string;
}

export interface ReviewMottoContext {
  scope: ReviewMottoScope;
  totalRecords: number;
  activeDays: number;
  noteCount: number;
  netCharacters: number;
  added: number;
  removed: number;
  modified: number;
  missingStatsCount: number;
  noteHighlights: ReviewMottoNoteHighlight[];
  recentSummaries: Array<{ note: string; text: string }>;
}

export interface ReviewMottoCacheEntry {
  scopeKey: string;
  text: string;
  source: ReviewMottoSource;
  reason?: ReviewMottoReason;
  model?: string;
  /** Monday (local date) of the natural week when this entry was refreshed. */
  weekKey: string;
  /** Fingerprint of AI enablement + endpoint + model used to generate the entry. */
  configKey: string;
  generatedAt: number;
  /** Counts refreshes for this scope; used to rotate local fallbacks. */
  revision: number;
}

export interface ReviewMottoResult extends ReviewMottoCacheEntry {
  cached: boolean;
}

export interface ReviewMottoRequest {
  context: ReviewMottoContext;
  /** Manual 「换一句」 bypasses the weekly cache and writes a fresh entry. */
  force?: boolean;
}

export interface ReviewMottoGeneration {
  text: string;
  source: ReviewMottoSource;
  reason?: ReviewMottoReason;
  model?: string;
}

export type ReviewMottoGenerator = (
  context: ReviewMottoContext,
  settings: ReviewMottoSettings,
  variation: number
) => Promise<ReviewMottoGeneration>;

export interface ReviewMottoStore {
  loadReviewMottoCache(): Promise<ReviewMottoCacheEntry[]>;
  saveReviewMottoCache(entries: readonly ReviewMottoCacheEntry[]): Promise<void>;
  removeReviewMottoCache?(): Promise<void>;
}

export interface ReviewMottoServiceOptions {
  store: ReviewMottoStore;
  getSettings: () => ReviewMottoSettings;
  generate: ReviewMottoGenerator;
  now?: () => number;
  onWarning?: (message: string) => void;
}

export interface ReviewMottoCacheDocument {
  format: typeof REVIEW_MOTTO_CACHE_FORMAT;
  schemaVersion: typeof REVIEW_MOTTO_CACHE_VERSION;
  entries: ReviewMottoCacheEntry[];
}

interface CacheAccumulator {
  name: string;
  count: number;
  netCharacters: number;
  summary?: string;
}

const EMPTY_MOTTOS = [
  "这一页暂且留白，等你轻轻落下一笔。",
  "还没有记录也没关系，想起时再写下第一行。",
  "留一点空白也很好，不必急着填满每一页。"
] as const;

const LOW_ACTIVITY_MOTTOS = [
  "慢慢来，你认真写下的每一笔，都在往前走。",
  "哪怕只写了一点，也是你认真生活过的痕迹。",
  "小小的一步也算数，想起时再写一点就好。"
] as const;

const MODE_MOTTOS: Record<HistoryRangeMode, readonly string[]> = {
  week: [
    "这一周，你把零散的思考，又认真写下了一点。",
    "这一周，你在平凡的日子里，写出了自己的节奏。",
    "这一周，你认真落下的每一笔，都在慢慢发光。",
    "这一周，你把小小的坚持，悄悄写成了习惯。"
  ],
  month: [
    "这个月，你一遍遍打磨过的句子，正在变得更清晰。",
    "这个月，你把零散的片刻，一点点写成了答案。",
    "这个月，你认真写下的每一笔，都在悄悄生长。",
    "这个月，你在慢慢整理里，把想法安放得更好了。"
  ],
  year: [
    "这一年，你在慢慢积累里，走出了自己的节奏。",
    "这一年，你写下的认真，正在长成喜欢的样子。",
    "这一年，你把许多小小的坚持，写成了一段路。",
    "这一年，你在字里行间，慢慢靠近了想成为的自己。"
  ],
  all: [
    "一路写来，你认真写下的每一笔，都算数。",
    "一路写来，这些点滴已经慢慢长成了你的习惯。",
    "回头看看，你已经把热爱写成了日常。",
    "一路写来，你在自己的节奏里，走了很远。"
  ]
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function periodWordFor(mode: HistoryRangeMode): string {
  if (mode === "week") return "这一周";
  if (mode === "month") return "这个月";
  if (mode === "year") return "这一年";
  return "一路写来";
}

function pickMottoVariants(pool: readonly string[], revision: number): string {
  if (pool.length === 0) return EMPTY_MOTTOS[0];
  const normalized = ((Math.trunc(revision) % pool.length) + pool.length) % pool.length;
  return pool[normalized] ?? pool[0] ?? EMPTY_MOTTOS[0];
}

function truncateInline(text: string, maxLength: number): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, Math.max(1, maxLength - 1))}…`;
}

/** Local Monday date key used to refresh an entry at most once per natural week. */
export function getReviewMottoWeekKey(now: Date): string {
  return formatLocalDateKey(getWeekStart(now));
}

/** Next local Monday 00:00 (used by the open review view to revalidate weekly). */
export function getNextReviewMottoWeekStart(now: Date): Date {
  const start = getWeekStart(now);
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
}

export function buildReviewMottoScope(
  mode: HistoryRangeMode,
  anchor: Date,
  now: Date,
  rangeLabel: string
): ReviewMottoScope {
  if (mode === "week") {
    const start = getWeekStart(anchor);
    const currentStart = getWeekStart(now);
    return {
      key: `week:${formatLocalDateKey(start)}`,
      mode,
      periodLabel: start.getTime() === currentStart.getTime() ? "本周" : "这一周",
      rangeLabel
    };
  }
  if (mode === "month") {
    const year = anchor.getFullYear();
    const month = anchor.getMonth() + 1;
    const isCurrent =
      year === now.getFullYear() && month === now.getMonth() + 1;
    return {
      key: `month:${year}-${pad2(month)}`,
      mode,
      periodLabel: isCurrent ? "本月" : "这个月",
      rangeLabel
    };
  }
  if (mode === "year") {
    const year = anchor.getFullYear();
    return {
      key: `year:${year}`,
      mode,
      periodLabel: "这一年",
      rangeLabel
    };
  }
  return {
    key: "all",
    mode: "all",
    periodLabel: "全部时间",
    rangeLabel
  };
}

/**
 * Builds the compact, unfiltered fact sheet for the currently selected range.
 * Search/status/source filters affect only the timeline; the motto always
 * reflects the whole selected range.
 */
export function buildReviewMottoContext(
  model: RecordTimelineModel,
  now: Date = new Date()
): ReviewMottoContext {
  const items: readonly RecordTimelineItem[] = model.scopeItems ?? model.items;
  const stats = model.scopeStats ?? model.stats;
  let added = 0;
  let removed = 0;
  let modified = 0;
  const byNote = new Map<string, CacheAccumulator>();
  const recentSummaries: Array<{ note: string; text: string }> = [];
  const seenSummary = new Set<string>();

  for (const item of items) {
    const record = item.record;
    if (record.stats) {
      added += record.stats.added;
      removed += record.stats.removed;
      modified += record.stats.modified;
    }
    const key = item.normalizedSourceKey;
    let current = byNote.get(key);
    if (!current) {
      current = {
        name: item.sourceDisplayName,
        count: 0,
        netCharacters: 0
      };
      byNote.set(key, current);
    }
    current.count += 1;
    if (record.stats && Number.isFinite(record.stats.total)) {
      current.netCharacters += record.stats.total;
    }
    const rawSummary =
      record.summary && typeof record.summary.text === "string"
        ? record.summary.text.trim()
        : "";
    if (rawSummary) {
      const snippet = truncateInline(rawSummary, 72);
      if (!current.summary) current.summary = snippet;
      if (recentSummaries.length < 4 && !seenSummary.has(snippet)) {
        seenSummary.add(snippet);
        recentSummaries.push({ note: item.sourceDisplayName, text: snippet });
      }
    }
  }

  const noteHighlights = [...byNote.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.netCharacters - a.netCharacters ||
        a.name.localeCompare(b.name, "zh-CN")
    )
    .slice(0, 4)
    .map((note) => ({
      name: note.name,
      count: note.count,
      netCharacters: note.netCharacters,
      ...(note.summary ? { summary: note.summary } : {})
    }));

  return {
    scope: buildReviewMottoScope(model.mode, model.anchor, now, model.rangeLabel),
    totalRecords: stats.recordCount,
    activeDays: model.activityTotals.activeDays,
    noteCount: stats.noteCount,
    netCharacters: stats.netCharacters,
    added,
    removed,
    modified,
    missingStatsCount: stats.missingStatsCount,
    noteHighlights,
    recentSummaries
  };
}

export function formatReviewMottoEvidence(context: ReviewMottoContext): string[] {
  if (context.totalRecords <= 0) return [];
  return [
    `${context.activeDays.toLocaleString("zh-CN")} 个活跃日`,
    `${context.totalRecords.toLocaleString("zh-CN")} 次记录`,
    `${context.noteCount.toLocaleString("zh-CN")} 篇笔记`
  ];
}

export function getReviewMottoConfigKey(
  settings: Pick<LedgerSettings, "showAiSummary" | "aiBaseUrl" | "aiModel">
): string {
  return hashText(
    JSON.stringify([
      settings.showAiSummary ? "ai" : "local",
      settings.aiBaseUrl.trim(),
      settings.aiModel.trim()
    ])
  );
}

export function sanitizeReviewMotto(
  raw: string,
  maxLength = REVIEW_MOTTO_MAX_LENGTH
): string {
  const safeMax = Math.max(1, Math.trunc(maxLength));
  let text = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`~#>]+/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  text = text.replace(
    /^(?:(?:AI\s*)?(?:回顾)?寄语)(?:\s*[（(][^）)]{0,16}[）)])?(?:\s*[·\-—|｜]\s*[^:：]{0,16})?\s*[:：]\s*/i,
    ""
  );
  text = text.replace(/^(?:换一句|寄语)\s*[:：]\s*/, "");
  text = text.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "");
  text = text.replace(/\s+/g, " ").trim();
  const quotePairs: ReadonlyArray<readonly [string, string]> = [
    ["“", "”"],
    ['"', '"'],
    ["'", "'"],
    ["「", "」"],
    ["『", "』"],
    ["《", "》"]
  ];
  let stripped = true;
  while (stripped) {
    stripped = false;
    for (const [open, close] of quotePairs) {
      if (
        text.length >= 2 &&
        text.startsWith(open) &&
        text.endsWith(close)
      ) {
        text = text.slice(open.length, text.length - close.length).trim();
        stripped = true;
      }
    }
  }
  text = text.replace(/[<>]/g, "").trim();
  if (text.length > safeMax) {
    const slice = text.slice(0, safeMax);
    let sentenceEnd = -1;
    for (const mark of ["。", "！", "？"]) {
      sentenceEnd = Math.max(sentenceEnd, slice.lastIndexOf(mark));
    }
    if (sentenceEnd >= Math.floor(safeMax * 0.45)) {
      return slice.slice(0, sentenceEnd + 1).trim();
    }
    let softEnd = -1;
    for (const mark of ["，", "；", "、"]) {
      softEnd = Math.max(softEnd, slice.lastIndexOf(mark));
    }
    if (softEnd >= Math.floor(safeMax * 0.6)) {
      return `${slice.slice(0, softEnd).trim()}。`;
    }
    return `${text.slice(0, Math.max(1, safeMax - 1)).trim()}…`;
  }
  return text;
}

/**
 * Warm deterministic fallback used when AI is disabled/unavailable/empty or
 * when no records exist. Never invents counts; the UI renders live evidence.
 */
export function localReviewMotto(
  context: ReviewMottoContext,
  revision = 0
): string {
  const mode = context.scope.mode;
  const word = periodWordFor(mode);
  let pool: readonly string[];
  if (context.totalRecords <= 0) {
    pool = EMPTY_MOTTOS;
  } else if (context.activeDays <= 1 || context.totalRecords <= 2) {
    pool = LOW_ACTIVITY_MOTTOS;
  } else if (
    context.added > context.removed + context.modified &&
    context.added >= 20
  ) {
    pool = [
      `${word}，新的想法正在慢慢长出来，你写下的都算数。`,
      `${word}，你为想法添了许多新枝叶，继续写下去吧。`,
      `${word}，你把新的念头认真记下，它们会慢慢发芽。`
    ];
  } else if (
    context.removed > context.added + context.modified &&
    context.removed >= 20
  ) {
    pool = [
      `${word}，删繁就简也是成长，你正在把重要的留下来。`,
      `${word}，舍去一些，留下的更像你真正想说的。`,
      `${word}，把不合适的轻轻放下，也是一种认真。`
    ];
  } else {
    pool = MODE_MOTTOS[mode];
  }
  return sanitizeReviewMotto(pickMottoVariants(pool, revision));
}

export function buildReviewMottoMessages(
  context: ReviewMottoContext,
  variation = 0
): Array<{ role: "system" | "user"; content: string }> {
  const scope = context.scope;
  const systemParts = [
    "你是 Obsidian 插件 Record My Learning 的「回顾寄语」助手。请根据所选时间范围内的真实记录统计与改动摘要，写一句简短、温暖、真诚、有鼓励感的简体中文寄语。",
    "要求：1. 只输出寄语正文，一句话，不超过 26 个汉字；2. 不写具体次数、天数、日期等数字，统计数字会由界面另行展示；3. 只使用提供的事实，不编造未出现的主题、情绪或经历，不评判、不说教、不制造焦虑；4. 语气自然亲切，像认真读完这一页后轻轻说出的一句话，避免空泛鸡汤和夸张赞美；5. 不使用标题、列表、引号、书名号、代码块、emoji 或“AI 寄语：”等前缀，结尾不换行；6. 若范围为空，轻轻接住留白，不催促；若记录很少，肯定愿意落笔本身；若记录较多，可呼应持续、整理、打磨等真实迹象。",
    "只输出这一句话，不要解释。"
  ];
  if (variation > 0) {
    systemParts.splice(
      2,
      0,
      `这是用户点击「换一句」后的第 ${variation + 1} 次改写；请换一个角度或句式，保持同样的事实边界，不要重复套话。`
    );
  }

  const userLines = [
    `所选范围：${scope.rangeLabel}（${scope.periodLabel}）`,
    `记录概览：共 ${context.totalRecords} 条记录，${context.activeDays} 天有记录，涉及 ${context.noteCount} 篇笔记；净变化 ${context.netCharacters} 字（新增 ${context.added}、删除 ${context.removed}、改写 ${context.modified}）。`
  ];
  if (context.missingStatsCount > 0) {
    userLines.push(`其中 ${context.missingStatsCount} 条记录缺少字数统计。`);
  }
  if (context.totalRecords <= 0) {
    userLines.push("这个范围暂时没有记录。请写一句温柔、不催促的寄语，不要虚构任何改动、主题或数字。");
  } else {
    if (context.noteHighlights.length > 0) {
      userLines.push("主要涉及的笔记：");
      for (const note of context.noteHighlights) {
        const summary = note.summary ? `；最近改动：${note.summary}` : "";
        userLines.push(
          `- ${note.name}：${note.count} 次记录，净变化 ${note.netCharacters} 字${summary}`
        );
      }
    }
    if (context.recentSummaries.length > 0) {
      userLines.push("最近改动摘要（只作为写作线索，不要照抄）：");
      for (const item of context.recentSummaries) {
        userLines.push(`- ${item.note}：${item.text}`);
      }
    } else {
      userLines.push("没有可用的逐条摘要；只能依据上面的统计和笔记名，不要编造具体改动。");
    }
    userLines.push("请只输出一句寄语。");
  }

  return [
    { role: "system", content: systemParts.join("\n") },
    { role: "user", content: userLines.join("\n") }
  ];
}

function isMottoSource(value: unknown): value is ReviewMottoSource {
  return value === "ai" || value === "local";
}

function isMottoReason(value: unknown): value is ReviewMottoReason {
  return (
    value === "disabled" ||
    value === "unconfigured" ||
    value === "failed" ||
    value === "empty-response" ||
    value === "empty"
  );
}

function normalizeCacheEntry(value: unknown): ReviewMottoCacheEntry | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ReviewMottoCacheEntry>;
  if (
    typeof raw.scopeKey !== "string" ||
    !raw.scopeKey.trim() ||
    typeof raw.text !== "string" ||
    !raw.text.trim() ||
    !isMottoSource(raw.source) ||
    typeof raw.weekKey !== "string" ||
    !raw.weekKey.trim() ||
    typeof raw.configKey !== "string" ||
    !raw.configKey.trim() ||
    typeof raw.generatedAt !== "number" ||
    !Number.isFinite(raw.generatedAt)
  ) {
    return null;
  }
  if (raw.reason !== undefined && !isMottoReason(raw.reason)) return null;
  return {
    scopeKey: raw.scopeKey.trim(),
    text: raw.text.trim(),
    source: raw.source,
    ...(raw.reason ? { reason: raw.reason } : {}),
    ...(typeof raw.model === "string" && raw.model.trim()
      ? { model: raw.model.trim() }
      : {}),
    weekKey: raw.weekKey.trim(),
    configKey: raw.configKey,
    generatedAt: raw.generatedAt,
    revision:
      typeof raw.revision === "number" &&
      Number.isInteger(raw.revision) &&
      raw.revision >= 0
        ? raw.revision
        : 0
  };
}

export function parseReviewMottoCache(raw: unknown): ReviewMottoCacheEntry[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const doc = raw as Partial<ReviewMottoCacheDocument>;
  if (
    doc.format !== REVIEW_MOTTO_CACHE_FORMAT ||
    doc.schemaVersion !== REVIEW_MOTTO_CACHE_VERSION ||
    !Array.isArray(doc.entries)
  ) {
    return [];
  }
  const byScope = new Map<string, ReviewMottoCacheEntry>();
  for (const value of doc.entries) {
    const entry = normalizeCacheEntry(value);
    if (!entry) continue;
    const existing = byScope.get(entry.scopeKey);
    if (!existing || entry.generatedAt >= existing.generatedAt) {
      byScope.set(entry.scopeKey, entry);
    }
  }
  return [...byScope.values()]
    .sort((a, b) => b.generatedAt - a.generatedAt)
    .slice(0, REVIEW_MOTTO_MAX_ENTRIES);
}

export function serializeReviewMottoCache(
  entries: readonly ReviewMottoCacheEntry[]
): string {
  const document: ReviewMottoCacheDocument = {
    format: REVIEW_MOTTO_CACHE_FORMAT,
    schemaVersion: REVIEW_MOTTO_CACHE_VERSION,
    entries: entries.map((entry) => ({ ...entry }))
  };
  return JSON.stringify(document, null, 2);
}

export interface ReviewMottoGetOptions {
  force?: boolean;
  now?: number;
}

/**
 * Local-only weekly cache and generator coordinator. Automatic requests reuse
 * the entry generated in the same natural week for the same range; a new week
 * or a manual 「换一句」 generates a fresh entry. Concurrent automatic requests
 * for one range are coalesced.
 */
export class ReviewMottoService {
  private readonly store: ReviewMottoStore;
  private readonly getSettings: () => ReviewMottoSettings;
  private readonly generate: ReviewMottoGenerator;
  private readonly clock: () => number;
  private readonly onWarning?: (message: string) => void;
  private entries = new Map<string, ReviewMottoCacheEntry>();
  private loadPromise: Promise<void> | null = null;
  private loaded = false;
  private epoch = 0;
  private readonly inFlight = new Map<string, Promise<ReviewMottoResult>>();

  constructor(options: ReviewMottoServiceOptions) {
    this.store = options.store;
    this.getSettings = options.getSettings;
    this.generate = options.generate;
    this.clock = options.now ?? (() => Date.now());
    this.onWarning = options.onWarning;
  }

  async init(): Promise<void> {
    await this.ensureLoaded();
  }

  private warn(message: string): void {
    try {
      this.onWarning?.(message);
    } catch {
      // Diagnostics must never break the review view.
    }
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const stored = await this.store.loadReviewMottoCache();
          for (const entry of stored) {
            if (!this.entries.has(entry.scopeKey)) {
              this.entries.set(entry.scopeKey, { ...entry });
            }
          }
        } catch (error) {
          this.warn(`读取回顾寄语缓存失败：${errorText(error)}`);
        } finally {
          this.loaded = true;
          this.loadPromise = null;
        }
      })();
    }
    await this.loadPromise;
  }

  private entryUsable(
    entry: ReviewMottoCacheEntry | undefined,
    scopeKey: string,
    nowMs: number
  ): entry is ReviewMottoCacheEntry {
    if (!entry) return false;
    const weekKey = getReviewMottoWeekKey(new Date(nowMs));
    const configKey = getReviewMottoConfigKey(this.getSettings());
    return (
      entry.scopeKey === scopeKey &&
      entry.weekKey === weekKey &&
      entry.configKey === configKey &&
      entry.text.trim().length > 0
    );
  }

  /** Synchronous cache peek for flicker-free first paint. */
  peek(
    context: ReviewMottoContext,
    nowMs: number = this.clock()
  ): ReviewMottoResult | null {
    if (!this.loaded) return null;
    const existing = this.entries.get(context.scope.key);
    if (!this.entryUsable(existing, context.scope.key, nowMs)) return null;
    return { ...existing, cached: true };
  }

  async get(
    context: ReviewMottoContext,
    options: ReviewMottoGetOptions = {}
  ): Promise<ReviewMottoResult> {
    await this.ensureLoaded();
    const scopeKey = context.scope.key;
    const nowMs =
      typeof options.now === "number" && Number.isFinite(options.now)
        ? options.now
        : this.clock();
    const force = options.force === true;
    if (!force) {
      const existing = this.entries.get(scopeKey);
      if (this.entryUsable(existing, scopeKey, nowMs)) {
        return { ...existing, cached: true };
      }
      const pending = this.inFlight.get(scopeKey);
      if (pending) return pending;
    }
    const previous = this.inFlight.get(scopeKey);
    const task = (previous ? previous.catch(() => null) : Promise.resolve(null))
      .then(async () => {
        if (!force) {
          const current = this.entries.get(scopeKey);
          if (this.entryUsable(current, scopeKey, nowMs)) {
            return { ...current, cached: true };
          }
        }
        return this.generateAndStore(context, nowMs, force);
      });
    this.inFlight.set(scopeKey, task);
    try {
      return await task;
    } finally {
      if (this.inFlight.get(scopeKey) === task) {
        this.inFlight.delete(scopeKey);
      }
    }
  }

  private async generateAndStore(
    context: ReviewMottoContext,
    nowMs: number,
    force: boolean
  ): Promise<ReviewMottoResult> {
    const scopeKey = context.scope.key;
    const epoch = this.epoch;
    const previous = this.entries.get(scopeKey);
    const revision = (previous?.revision ?? -1) + 1;
    const settings = this.getSettings();
    const weekKey = getReviewMottoWeekKey(new Date(nowMs));
    const configKey = getReviewMottoConfigKey(settings);
    let generated: ReviewMottoGeneration;
    if (context.totalRecords <= 0) {
      generated = {
        text: localReviewMotto(context, revision),
        source: "local",
        reason: "empty"
      };
    } else {
      try {
        // Auto refreshes always ask without a rewrite hint; only an explicit
        // 「换一句」 tells the model to vary its angle.
        generated = await this.generate(context, settings, force ? revision : 0);
      } catch (error) {
        this.warn(`生成回顾寄语失败：${errorText(error)}`);
        generated = {
          text: localReviewMotto(context, revision),
          source: "local",
          reason: "failed"
        };
      }
    }
    let text = sanitizeReviewMotto(generated.text ?? "");
    if (!text) {
      text = localReviewMotto(context, revision);
      generated = {
        text,
        source: "local",
        reason: generated.source === "ai" ? "empty-response" : generated.reason ?? "failed",
        ...(generated.model ? { model: generated.model } : {})
      };
    }
    const entry: ReviewMottoCacheEntry = {
      scopeKey,
      text,
      source: generated.source === "ai" ? "ai" : "local",
      ...(generated.reason ? { reason: generated.reason } : {}),
      ...(generated.source === "ai" && generated.model
        ? { model: generated.model }
        : {}),
      weekKey,
      configKey,
      generatedAt: Math.trunc(nowMs),
      revision
    };
    if (this.epoch === epoch) {
      this.entries.set(scopeKey, entry);
      if (this.entries.size > REVIEW_MOTTO_MAX_ENTRIES) {
        const sorted = [...this.entries.values()].sort(
          (a, b) => b.generatedAt - a.generatedAt
        );
        this.entries = new Map(
          sorted
            .slice(0, REVIEW_MOTTO_MAX_ENTRIES)
            .map((value) => [value.scopeKey, value])
        );
      }
      try {
        await this.store.saveReviewMottoCache([...this.entries.values()]);
      } catch (error) {
        this.warn(`保存回顾寄语缓存失败：${errorText(error)}`);
      }
    }
    return { ...entry, cached: false };
  }

  /** Clears every cached range, e.g. after the local API Key changes. */
  async invalidateAll(): Promise<void> {
    await this.ensureLoaded();
    this.epoch += 1;
    this.entries.clear();
    this.inFlight.clear();
    try {
      if (this.store.removeReviewMottoCache) {
        await this.store.removeReviewMottoCache();
      } else {
        await this.store.saveReviewMottoCache([]);
      }
    } catch (error) {
      this.warn(`清除回顾寄语缓存失败：${errorText(error)}`);
    }
  }
}
