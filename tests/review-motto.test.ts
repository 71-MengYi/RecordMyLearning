import { describe, expect, it } from "vitest";
import { LocalStore } from "../src/core/local-store";
import {
  REVIEW_MOTTO_CACHE_FORMAT,
  REVIEW_MOTTO_CACHE_VERSION,
  REVIEW_MOTTO_MAX_ENTRIES,
  ReviewMottoService,
  buildReviewMottoContext,
  buildReviewMottoMessages,
  buildReviewMottoScope,
  formatReviewMottoEvidence,
  getNextReviewMottoWeekStart,
  getReviewMottoConfigKey,
  getReviewMottoWeekKey,
  localReviewMotto,
  parseReviewMottoCache,
  sanitizeReviewMotto,
  serializeReviewMottoCache,
  type ReviewMottoCacheEntry,
  type ReviewMottoContext,
  type ReviewMottoGeneration,
  type ReviewMottoGenerator,
  type ReviewMottoSettings,
  type ReviewMottoStore
} from "../src/core/review-motto";
import {
  buildRecordTimeline,
  formatLocalDateKey,
  type RecordHistoryFilters
} from "../src/core/record-history";
import { DEFAULT_SETTINGS } from "../src/settings-model";
import { LOCAL_BASE, MemoryFileSystem } from "./helpers";

const ROOT = "变更记录";
const NOW = new Date(2026, 11, 30, 12, 0, 0);
const WEEK_KEY = "2026-12-28";

function sampleSettings(overrides: Partial<ReviewMottoSettings> = {}): ReviewMottoSettings {
  return {
    showAiSummary: true,
    aiBaseUrl: "https://api.example.com/v1",
    aiModel: "demo-model",
    aiTimeoutSec: 20,
    ...overrides
  };
}

function sampleModel(filters: Partial<RecordHistoryFilters> = {}, mode: "week" | "month" | "year" | "all" = "month") {
  const raw = [
    "## 2026-12-25",
    "",
    "- 12:00 [[阅读方法]] · 改 4 字（+3 / -0 / ~1） · 重新梳理了主题阅读的步骤。 %% ncl:s1:0 %%",
    "- 11:00 [[英语听力]] · 改 2 字（+1 / -1 / ~0） · 补充了连读标记。 %% ncl:s2:0 %%",
    "## 2026-12-24",
    "",
    "- 09:00 [[阅读方法]] · 改 1 字（+0 / -1 / ~0） · 删去了一段重复的例子。 %% ncl:s3:0 %%"
  ].join("\n");
  return buildRecordTimeline([{ path: `${ROOT}/2026-12.md`, raw }], {
    root: ROOT,
    mode,
    anchor: mode === "week" ? new Date(2026, 11, 21) : new Date(2026, 11, 1),
    today: NOW,
    filters
  });
}

function fixtureContext(overrides: Partial<ReviewMottoContext> = {}): ReviewMottoContext {
  const model = sampleModel();
  const context = buildReviewMottoContext(model, NOW);
  return {
    ...context,
    ...overrides
  };
}

function emptyContext(mode: "week" | "month" | "year" | "all" = "month"): ReviewMottoContext {
  return {
    scope: {
      key: mode === "month" ? "month:2026-11" : `${mode}:empty`,
      mode,
      periodLabel: mode === "month" ? "本月" : "全部时间",
      rangeLabel: mode === "month" ? "2026 年 12 月" : "全部时间"
    },
    totalRecords: 0,
    activeDays: 0,
    noteCount: 0,
    netCharacters: 0,
    added: 0,
    removed: 0,
    modified: 0,
    missingStatsCount: 0,
    noteHighlights: [],
    recentSummaries: []
  };
}

function memoryStore(): ReviewMottoStore & { entries: ReviewMottoCacheEntry[]; saves: number; removes: number } {
  const state = {
    entries: [] as ReviewMottoCacheEntry[],
    saves: 0,
    removes: 0,
    async loadReviewMottoCache() {
      return state.entries.map((entry) => ({ ...entry }));
    },
    async saveReviewMottoCache(entries: readonly ReviewMottoCacheEntry[]) {
      state.saves += 1;
      state.entries = entries.map((entry) => ({ ...entry }));
    },
    async removeReviewMottoCache() {
      state.removes += 1;
      state.entries = [];
    }
  };
  return state;
}

describe("review motto scopes and week cadence", () => {
  it("keys each selected range and labels current vs historical ranges", () => {
    expect(buildReviewMottoScope("week", new Date(2026, 11, 30), NOW, "2026-12-28 – 2027-01-03")).toMatchObject({
      key: "week:2026-12-28",
      periodLabel: "本周"
    });
    expect(buildReviewMottoScope("week", new Date(2026, 11, 21), NOW, "2026-12-21 – 2026-12-27")).toMatchObject({
      key: "week:2026-12-21",
      periodLabel: "这一周"
    });
    expect(buildReviewMottoScope("month", new Date(2026, 11, 1), NOW, "2026 年 12 月")).toMatchObject({
      key: "month:2026-12",
      periodLabel: "本月"
    });
    expect(buildReviewMottoScope("month", new Date(2026, 10, 1), NOW, "2026 年 11 月")).toMatchObject({
      key: "month:2026-11",
      periodLabel: "这个月"
    });
    expect(buildReviewMottoScope("year", new Date(2026, 0, 1), NOW, "2026 年")).toMatchObject({
      key: "year:2026",
      periodLabel: "这一年"
    });
    expect(buildReviewMottoScope("all", NOW, NOW, "全部时间")).toMatchObject({
      key: "all",
      periodLabel: "全部时间"
    });
  });

  it("rolls the weekly key over on local Monday 00:00", () => {
    const sunday = new Date(2026, 11, 27, 23, 59, 0);
    const monday = new Date(2026, 11, 28, 0, 0, 0);
    expect(getReviewMottoWeekKey(sunday)).toBe("2026-12-21");
    expect(getReviewMottoWeekKey(monday)).toBe("2026-12-28");
    expect(formatLocalDateKey(getNextReviewMottoWeekStart(sunday))).toBe("2026-12-28");
    expect(getNextReviewMottoWeekStart(sunday).getHours()).toBe(0);
    expect(formatLocalDateKey(getNextReviewMottoWeekStart(monday))).toBe("2027-01-04");
  });
});

describe("review motto context", () => {
  it("builds an unfiltered fact sheet from the whole selected range", () => {
    const filtered = sampleModel({ search: "完全不存在的关键词" });
    expect(filtered.totalFilteredCount).toBe(0);
    const context = buildReviewMottoContext(filtered, NOW);
    expect(context.scope.key).toBe("month:2026-12");
    expect(context.scope.periodLabel).toBe("本月");
    expect(context).toMatchObject({
      totalRecords: 3,
      activeDays: 2,
      noteCount: 2,
      netCharacters: 7,
      added: 4,
      removed: 2,
      modified: 1,
      missingStatsCount: 0
    });
    expect(context.noteHighlights[0]).toMatchObject({
      name: "阅读方法",
      count: 2,
      netCharacters: 5
    });
    expect(context.noteHighlights[0]?.summary).toContain("主题阅读");
    expect(context.recentSummaries).toHaveLength(3);
    expect(formatReviewMottoEvidence(context)).toEqual([
      "2 个活跃日",
      "3 次记录",
      "2 篇笔记"
    ]);
  });

  it("formats large evidence counts and handles an empty range", () => {
    const context = fixtureContext({
      totalRecords: 1024,
      activeDays: 268,
      noteCount: 38
    });
    expect(formatReviewMottoEvidence(context)).toEqual([
      "268 个活跃日",
      "1,024 次记录",
      "38 篇笔记"
    ]);
    expect(formatReviewMottoEvidence(emptyContext())).toEqual([]);
  });
});

describe("review motto prompt and local fallback", () => {
  it("builds a strict, factual prompt with summaries and variation guidance", () => {
    const context = fixtureContext();
    const messages = buildReviewMottoMessages(context, 0);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("不超过 26 个汉字");
    expect(messages[0]?.content).toContain("不写具体次数、天数、日期等数字");
    expect(messages[1]?.content).toContain("所选范围：2026 年 12 月（本月）");
    expect(messages[1]?.content).toContain("共 3 条记录，2 天有记录");
    expect(messages[1]?.content).toContain("阅读方法");
    expect(messages[1]?.content).toContain("重新梳理了主题阅读的步骤。");
    const varied = buildReviewMottoMessages(context, 1);
    expect(varied[0]?.content).toContain("第 2 次改写");

    const empty = buildReviewMottoMessages(emptyContext());
    expect(empty[1]?.content).toContain("暂时没有记录");
    expect(empty[1]?.content).not.toContain("主要涉及的笔记");
  });

  it("sanitizes labels, quotes, markdown, emoji and overlong output", () => {
    expect(sanitizeReviewMotto("AI 回顾寄语（本月）：“这个月，你认真地写下了自己的节奏。”\n"))
      .toBe("这个月，你认真地写下了自己的节奏。");
    expect(sanitizeReviewMotto("**回顾寄语**：`慢慢来`，你已经走了很远。🤍"))
      .toBe("慢慢来，你已经走了很远。");
    expect(sanitizeReviewMotto("「你把零散的思考，写成了清晰的句子。」"))
      .toBe("你把零散的思考，写成了清晰的句子。");
    const long = sanitizeReviewMotto("这一周，你把零散的思考认真写下，又把模糊的想法一点点整理清楚，还为自己留下了继续前进的力气。", 30);
    expect(long.length).toBeLessThanOrEqual(30);
    expect(/[。！？…]$/.test(long)).toBe(true);
    expect(sanitizeReviewMotto("<script>你好</script>")).toBe("script你好/script");
  });

  it("rotates warm non-numeric local fallbacks by activity shape and range", () => {
    const normal = fixtureContext();
    const lines = [0, 1, 2].map((revision) => localReviewMotto(normal, revision));
    expect(new Set(lines).size).toBe(3);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(36);
      expect(line).not.toMatch(/\d/);
      expect(line.startsWith("这个月")).toBe(true);
    }
    expect(localReviewMotto({ ...normal, scope: { ...normal.scope, mode: "week" } }, 0))
      .toContain("这一周");

    const added = localReviewMotto({ ...normal, added: 80, removed: 0, modified: 2 }, 0);
    expect(added).toContain("新的想法");
    const removed = localReviewMotto({ ...normal, added: 2, removed: 80, modified: 0 }, 0);
    expect(removed).toContain("删繁就简");
    expect(localReviewMotto({ ...normal, totalRecords: 1, activeDays: 1 }, 0))
      .toContain("慢慢来");
    expect(localReviewMotto(emptyContext(), 0)).toContain("留白");
  });

  it("changes the config fingerprint with AI enablement, URL and model only", () => {
    const base = getReviewMottoConfigKey(sampleSettings());
    expect(getReviewMottoConfigKey(sampleSettings({ aiTimeoutSec: 99 }))).toBe(base);
    expect(getReviewMottoConfigKey(sampleSettings({ showAiSummary: false }))).not.toBe(base);
    expect(getReviewMottoConfigKey(sampleSettings({ aiBaseUrl: "http://localhost:11434/v1" }))).not.toBe(base);
    expect(getReviewMottoConfigKey(sampleSettings({ aiModel: "other-model" }))).not.toBe(base);
  });
});

describe("ReviewMottoService weekly cache", () => {
  it("generates once per natural week and reuses the cached entry", async () => {
    const store = memoryStore();
    const calls: Array<{ scopeKey: string; variation: number }> = [];
    const generate: ReviewMottoGenerator = async (context, _settings, variation) => {
      calls.push({ scopeKey: context.scope.key, variation });
      return { source: "ai", text: `第 ${calls.length} 句认真写下的寄语。`, model: "demo-model" };
    };
    const service = new ReviewMottoService({
      store,
      getSettings: () => sampleSettings(),
      generate,
      now: () => NOW.getTime()
    });
    await service.init();
    const context = fixtureContext();
    const first = await service.get(context);
    expect(first).toMatchObject({ source: "ai", cached: false, weekKey: WEEK_KEY, revision: 0 });
    expect(calls).toEqual([{ scopeKey: "month:2026-12", variation: 0 }]);
    expect(store.saves).toBe(1);

    const second = await service.get(context);
    expect(second).toMatchObject({ source: "ai", cached: true, text: first.text });
    expect(calls).toHaveLength(1);
    expect(service.peek(context)).toMatchObject({ text: first.text, cached: true });
  });

  it("refreshes automatically after the weekly boundary and keeps revision moving", async () => {
    const store = memoryStore();
    let clock = NOW.getTime();
    let counter = 0;
    const generate: ReviewMottoGenerator = async () => {
      counter += 1;
      return { source: "ai", text: `第 ${counter} 句新寄语。`, model: "demo-model" };
    };
    const service = new ReviewMottoService({
      store,
      getSettings: () => sampleSettings(),
      generate,
      now: () => clock
    });
    await service.init();
    const context = fixtureContext();
    await service.get(context);
    clock = new Date(2027, 0, 4, 9, 0, 0).getTime();
    expect(service.peek(context)).toBeNull();
    const refreshed = await service.get(context);
    expect(refreshed).toMatchObject({
      cached: false,
      revision: 1,
      weekKey: "2027-01-04",
      text: "第 2 句新寄语。"
    });
    expect(counter).toBe(2);
  });

  it("lets manual 换一句 bypass the weekly cache and persist the replacement", async () => {
    const store = memoryStore();
    let counter = 0;
    const generate: ReviewMottoGenerator = async () => {
      counter += 1;
      return { source: "ai", text: `第 ${counter} 句手动改写的寄语。`, model: "demo-model" };
    };
    const service = new ReviewMottoService({
      store,
      getSettings: () => sampleSettings(),
      generate,
      now: () => NOW.getTime()
    });
    await service.init();
    const context = fixtureContext();
    await service.get(context);
    const forced = await service.get(context, { force: true });
    expect(forced).toMatchObject({ cached: false, revision: 1, text: "第 2 句手动改写的寄语。" });
    const after = await service.get(context);
    expect(after).toMatchObject({ cached: true, revision: 1, text: "第 2 句手动改写的寄语。" });
    expect(counter).toBe(2);
    expect(store.saves).toBe(2);
  });

  it("coalesces concurrent automatic requests for the same range", async () => {
    const store = memoryStore();
    const releaseRef: { fn?: () => void } = {};
    const gate = new Promise<void>((resolve) => {
      releaseRef.fn = resolve;
    });
    let calls = 0;
    const service = new ReviewMottoService({
      store,
      getSettings: () => sampleSettings(),
      now: () => NOW.getTime(),
      generate: async () => {
        calls += 1;
        await gate;
        return { source: "ai", text: "只生成一次的寄语。", model: "demo-model" };
      }
    });
    await service.init();
    const context = fixtureContext();
    const first = service.get(context);
    const second = service.get(context);
    releaseRef.fn?.();
    const [a, b] = await Promise.all([first, second]);
    expect(calls).toBe(1);
    expect(a.text).toBe("只生成一次的寄语。");
    expect(b.text).toBe(a.text);
    expect(store.saves).toBe(1);
  });

  it("caches each selected range independently", async () => {
    const store = memoryStore();
    const calls: string[] = [];
    const service = new ReviewMottoService({
      store,
      getSettings: () => sampleSettings(),
      now: () => NOW.getTime(),
      generate: async (context) => {
        calls.push(context.scope.key);
        return { source: "ai", text: `${context.scope.periodLabel}的寄语。`, model: "demo-model" };
      }
    });
    await service.init();
    const month = fixtureContext();
    const weekModel = sampleModel({}, "week");
    const week = buildReviewMottoContext(weekModel, NOW);
    const all = { ...month, scope: buildReviewMottoScope("all", NOW, NOW, "全部时间") };
    await service.get(month);
    await service.get(week);
    await service.get(all);
    await service.get(month);
    await service.get(week);
    expect(calls).toEqual(["month:2026-12", `week:${formatLocalDateKey(new Date(2026, 11, 21))}`, "all"]);
    expect(store.entries).toHaveLength(3);
  });

  it("invalidates the weekly cache when AI enablement or endpoint settings change", async () => {
    const store = memoryStore();
    let settings = sampleSettings();
    let calls = 0;
    const service = new ReviewMottoService({
      store,
      getSettings: () => settings,
      now: () => NOW.getTime(),
      generate: async () => {
        calls += 1;
        return { source: "ai", text: `第 ${calls} 句寄语。`, model: "demo-model" };
      }
    });
    await service.init();
    const context = fixtureContext();
    await service.get(context);
    settings = sampleSettings({ aiModel: "another-model" });
    expect(service.peek(context)).toBeNull();
    const refreshed = await service.get(context);
    expect(refreshed.cached).toBe(false);
    expect(calls).toBe(2);
  });

  it("does not call the generator for an empty range and falls back locally on errors", async () => {
    const store = memoryStore();
    let calls = 0;
    const service = new ReviewMottoService({
      store,
      getSettings: () => sampleSettings(),
      now: () => NOW.getTime(),
      generate: async () => {
        calls += 1;
        throw new Error("network down");
      }
    });
    await service.init();
    const empty = await service.get(emptyContext());
    expect(calls).toBe(0);
    expect(empty).toMatchObject({ source: "local", reason: "empty", cached: false });
    expect(empty.text).toContain("留白");
    const failed = await service.get(fixtureContext());
    expect(calls).toBe(1);
    expect(failed).toMatchObject({ source: "local", reason: "failed", cached: false });
    expect(failed.text.length).toBeGreaterThan(0);
    const again = await service.get(fixtureContext());
    expect(again.cached).toBe(true);
    expect(calls).toBe(1);
  });

  it("persists the weekly cache locally and reloads it across service instances", async () => {
    const fs = new MemoryFileSystem();
    const store = new LocalStore(fs.adapter, LOCAL_BASE);
    let calls = 0;
    const generate: ReviewMottoGenerator = async () => {
      calls += 1;
      return { source: "ai", text: "保存在本机的一句寄语。", model: "demo-model" };
    };
    const first = new ReviewMottoService({
      store,
      getSettings: () => sampleSettings(),
      generate,
      now: () => NOW.getTime()
    });
    await first.init();
    const context = fixtureContext();
    await first.get(context);
    expect(fs.exists(`${LOCAL_BASE}/review-motto-cache.json`)).toBe(true);
    expect(fs.exists(`${LOCAL_BASE}/data.json`)).toBe(false);
    expect(fs.exists("data.json")).toBe(false);

    const second = new ReviewMottoService({
      store: new LocalStore(fs.adapter, LOCAL_BASE),
      getSettings: () => sampleSettings(),
      generate,
      now: () => NOW.getTime()
    });
    await second.init();
    const cached = await second.get(context);
    expect(cached).toMatchObject({ cached: true, text: "保存在本机的一句寄语。" });
    expect(calls).toBe(1);

    await second.invalidateAll();
    expect(fs.exists(`${LOCAL_BASE}/review-motto-cache.json`)).toBe(false);
    await second.get(context);
    expect(calls).toBe(2);
  });

  it("keeps the cache file bounded to the newest entries", async () => {
    const store = memoryStore();
    let index = 0;
    let clock = NOW.getTime();
    const service = new ReviewMottoService({
      store,
      getSettings: () => sampleSettings(),
      now: () => clock,
      generate: async () => {
        index += 1;
        return { source: "ai", text: `第 ${index} 句寄语。`, model: "demo-model" };
      }
    });
    await service.init();
    for (let i = 0; i < REVIEW_MOTTO_MAX_ENTRIES + 4; i += 1) {
      clock += 1000;
      const context = {
        ...fixtureContext(),
        scope: { ...fixtureContext().scope, key: `month:test-${i}` }
      };
      await service.get(context);
    }
    expect(store.entries).toHaveLength(REVIEW_MOTTO_MAX_ENTRIES);
    expect(store.entries.some((entry) => entry.scopeKey === "month:test-0")).toBe(false);
    expect(store.entries.some((entry) => entry.scopeKey === `month:test-${REVIEW_MOTTO_MAX_ENTRIES + 3}`)).toBe(true);
  });
});

describe("review motto cache serialization", () => {
  it("round-trips valid entries, drops malformed ones and deduplicates scopes", () => {
    const entry: ReviewMottoCacheEntry = {
      scopeKey: "month:2026-12",
      text: "这个月，你认真地写下了自己的节奏。",
      source: "ai",
      model: "demo-model",
      weekKey: WEEK_KEY,
      configKey: "cfg",
      generatedAt: NOW.getTime(),
      revision: 2
    };
    const raw = serializeReviewMottoCache([entry]);
    expect(JSON.parse(raw)).toMatchObject({
      format: REVIEW_MOTTO_CACHE_FORMAT,
      schemaVersion: REVIEW_MOTTO_CACHE_VERSION
    });
    expect(parseReviewMottoCache(JSON.parse(raw))).toEqual([entry]);
    const parsed = parseReviewMottoCache({
      format: REVIEW_MOTTO_CACHE_FORMAT,
      schemaVersion: REVIEW_MOTTO_CACHE_VERSION,
      entries: [
        entry,
        { ...entry, generatedAt: entry.generatedAt + 10, text: "更新的一句。" },
        { ...entry, scopeKey: "", text: "无效" },
        { ...entry, scopeKey: "week:2026-12-28", source: "robot" },
        { ...entry, scopeKey: "week:2026-12-28", weekKey: "" }
      ]
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.text).toBe("更新的一句。");
    expect(parseReviewMottoCache({ format: "other", schemaVersion: 1, entries: [] })).toEqual([]);
    expect(parseReviewMottoCache(null)).toEqual([]);
  });

  it("returns an empty cache for a corrupt local file and tolerates save failures", async () => {
    const fs = new MemoryFileSystem();
    const store = new LocalStore(fs.adapter, LOCAL_BASE);
    fs.writeRaw(`${LOCAL_BASE}/review-motto-cache.json`, "{not json");
    expect(await store.loadReviewMottoCache()).toEqual([]);

    const warnings: string[] = [];
    const failingStore: ReviewMottoStore = {
      loadReviewMottoCache: async () => [],
      saveReviewMottoCache: async () => {
        throw new Error("disk full");
      }
    };
    const service = new ReviewMottoService({
      store: failingStore,
      getSettings: () => sampleSettings(),
      now: () => NOW.getTime(),
      onWarning: (message) => warnings.push(message),
      generate: async () => ({ source: "ai", text: "即使写盘失败也能展示的寄语。", model: "demo-model" })
    });
    await service.init();
    const result = await service.get(fixtureContext());
    expect(result.text).toBe("即使写盘失败也能展示的寄语。");
    expect(warnings.some((message) => message.includes("保存回顾寄语缓存失败"))).toBe(true);
  });

  it("passes through a disabled local generation result unchanged", async () => {
    const store = memoryStore();
    const service = new ReviewMottoService({
      store,
      getSettings: () => ({ ...DEFAULT_SETTINGS, showAiSummary: false }),
      now: () => NOW.getTime(),
      generate: async (context, _settings, variation): Promise<ReviewMottoGeneration> => ({
        source: "local",
        reason: "disabled",
        text: localReviewMotto(context, variation)
      })
    });
    await service.init();
    const result = await service.get(fixtureContext());
    expect(result).toMatchObject({ source: "local", reason: "disabled" });
  });
});
