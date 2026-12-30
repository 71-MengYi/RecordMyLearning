import { formatDateTime, displayNameFromPath, linkTargetFromPath } from "./paths";
import { formatTime } from "./time";
import type {
  CommitBlockPlan,
  DiffStats,
  RenderCommitInput,
  SummaryReason,
  SummaryRecord
} from "./types";
import type { RecordStyleOptions } from "../settings-model";
import type { StoredRecord } from "./record-store";

export interface Percentages {
  /** Yellow segment: rewritten characters. */
  modified: number;
  /** Green segment: newly added characters. */
  added: number;
  /** Red segment: removed characters. */
  removed: number;
}

/**
 * Percentages rounded to one decimal place with a largest-remainder method so
 * the three displayed values always add up to exactly 100.0 when total > 0.
 */
export function computePercentages(stats: DiffStats): Percentages {
  if (stats.total <= 0) return { modified: 0, added: 0, removed: 0 };
  const counts: Array<{ key: keyof Percentages; count: number }> = [
    { key: "modified", count: stats.modified },
    { key: "added", count: stats.added },
    { key: "removed", count: stats.removed }
  ];
  const parts = counts.map(({ key, count }, index) => {
    const exactTenths = (count * 1000) / stats.total;
    const floor = Math.floor(exactTenths);
    return { key, index, floor, remainder: exactTenths - floor };
  });
  let remaining = 1000 - parts.reduce((sum, part) => sum + part.floor, 0);
  const order = parts
    .slice()
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const part of order) {
    if (remaining <= 0) break;
    part.floor += 1;
    remaining -= 1;
  }
  const result: Percentages = { modified: 0, added: 0, removed: 0 };
  for (const part of parts) result[part.key] = part.floor / 10;
  return result;
}

export function renderRatioBar(stats: DiffStats, percentages = computePercentages(stats)): string {
  const label = `改写 ${percentages.modified.toFixed(1)}%，新增 ${percentages.added.toFixed(1)}%，删除 ${percentages.removed.toFixed(1)}%`;
  const segments: Array<[keyof Percentages, string]> = [
    ["modified", "ncl-ratio-modified"],
    ["added", "ncl-ratio-added"],
    ["removed", "ncl-ratio-removed"]
  ];
  const spans = segments
    .filter(([key]) => percentages[key] > 0)
    .map(
      ([key, className]) =>
        `<span class="ncl-ratio-seg ${className}" style="width:${percentages[key].toFixed(1)}%"></span>`
    )
    .join("");
  return `<span class="ncl-ratio-bar" role="img" aria-label="${label}">${spans}</span>`;
}

export function wikilinkForNote(path: string, displayName?: string): string {
  const target = linkTargetFromPath(path).replace(/\|/g, "").replace(/\]\]/g, "");
  const alias = (displayName ?? displayNameFromPath(path)).replace(/[|[\]]/g, "");
  if (!alias || alias === target) return `[[${target}]]`;
  return `[[${target}|${alias}]]`;
}

function statsText(stats: DiffStats): string {
  return `改 ${stats.total} 字（+${stats.added} / -${stats.removed} / ~${stats.modified}）`;
}

function ratioText(stats: DiffStats): string {
  const percentages = computePercentages(stats);
  const bar = renderRatioBar(stats, percentages);
  return `🟨${percentages.modified.toFixed(1)}% 🟩${percentages.added.toFixed(1)}% 🟥${percentages.removed.toFixed(1)}% ${bar}`;
}

export function summaryReasonLabel(reason: SummaryReason | undefined): string {
  return reason === "unconfigured"
    ? "未配置 AI"
    : reason === "empty-response"
      ? "空响应"
      : "调用失败";
}

function summaryText(summary: SummaryRecord): string {
  if (summary.source === "ai") {
    // D4: successful AI summaries are written as plain prose with no label prefix.
    return summary.text;
  }
  return `本地回退（${summaryReasonLabel(summary.reason)}）：${summary.text}`;
}

/**
 * Renders one changed block as a single Markdown list line. Successful AI
 * summaries are appended as plain text directly after the existing ` · `
 * separator (D4); local fallbacks keep their `本地回退（原因）：` label.
 */
export function renderRecordLine(
  block: CommitBlockPlan,
  input: RenderCommitInput,
  index: number
): string {
  const { plan, style } = input;
  const time = formatTime(plan.createdAt, "HH:mm");
  const link = wikilinkForNote(block.sourcePath, block.displayName);
  let subject = link;
  if (block.deleted) {
    subject = `~~${link}~~（已删除）`;
    if (block.segment.sealed) subject += "（同步前快照）";
  } else if (block.segment.sealed) {
    subject += "（同步前快照）";
  }

  const parts: string[] = [`- ${time} ${subject}`];
  if (style.showWordCount) {
    parts.push(statsText(block.stats));
  }
  if (style.showRatioBar) {
    parts.push(ratioText(block.stats));
  }
  if (block.summary) {
    const text = summaryText(block.summary);
    // An empty AI summary adds no segment at all (and never a dangling prefix).
    if (block.summary.source !== "ai" || text.trim()) parts.push(text);
  }
  // The Obsidian comment marker lives at the end of the same line, so it is
  // hidden in Reading view while still allowing idempotent read-back checks.
  return `${parts.join(" · ")} ${commitLineMarker(plan.commitId, index)}`;
}

export interface MergedRecordSummary {
  /**
   * Label before the colon, e.g. `AI 总结` or `本地合并（未配置 AI）`.
   * Successful AI summaries are rendered as plain prose without this label (D4).
   */
  label: string;
  text: string;
  /**
   * Optional explicit origin. `ai` renders `text` without any label; `local`
   * keeps `label：text`. When omitted, the historical `AI 总结` label is
   * treated as AI and any other label stays visible, so existing callers such
   * as the merge command keep their behaviour without changes.
   */
  source?: "ai" | "local";
}

export interface MergedRecordLineInput {
  /** Single clock time or a range such as `09:12–18:40`. */
  timeLabel: string;
  linkTarget: string;
  alias?: string;
  deletedAll: boolean;
  /** `none`: no sealed snapshots; `some`: mixed; `all`: every record was sealed. */
  sealedMode: "none" | "some" | "all";
  stats?: DiffStats;
  style: RecordStyleOptions;
  summary?: MergedRecordSummary;
  mergeId: string;
}

function mergedSummaryText(summary: MergedRecordSummary): string | undefined {
  const text = summary.text.trim();
  if (!text) return undefined;
  const isAi = summary.source ? summary.source === "ai" : summary.label.trim() === "AI 总结";
  if (isAi) return text;
  return `${summary.label}：${text}`;
}

/** Renders the compact one-line replacement produced by the merge command. */
export function renderMergedRecordLine(input: MergedRecordLineInput): string {
  const link = wikilinkForNote(input.linkTarget, input.alias);
  let subject = link;
  if (input.deletedAll) {
    subject = `~~${link}~~（已删除）`;
  }
  if (input.sealedMode !== "none") {
    subject += input.sealedMode === "all" ? "（同步前快照）" : "（含同步前快照）";
  }
  const parts: string[] = [`- ${input.timeLabel} ${subject}`];
  if (input.stats) {
    if (input.style.showWordCount) parts.push(statsText(input.stats));
    if (input.style.showRatioBar) parts.push(ratioText(input.stats));
  }
  if (input.summary) {
    const text = mergedSummaryText(input.summary);
    if (text !== undefined) parts.push(text);
  }
  return `${parts.join(" · ")} ${commitLineMarker(input.mergeId, 0)}`;
}

/**
 * Renders one stored record back to the legacy single-line Markdown format.
 * Used by native Markdown export; the sync store itself never contains
 * Markdown links that Obsidian could index.
 */
export function renderStoredRecordLine(record: StoredRecord): string {
  const timeLabel =
    record.timeStart === record.timeEnd
      ? record.timeStart
      : `${record.timeStart}–${record.timeEnd}`;
  const link = wikilinkForNote(record.sourcePath, record.sourceName);
  let subject = link;
  if (record.merged) {
    if (record.deleted) subject = `~~${link}~~（已删除）`;
    if (record.sealedMode === "all") subject += "（同步前快照）";
    else if (record.sealedMode === "some") subject += "（含同步前快照）";
  } else {
    if (record.deleted) subject = `~~${link}~~（已删除）`;
    if (record.sealedMode === "all") subject += "（同步前快照）";
  }
  const parts: string[] = [`- ${timeLabel} ${subject}`];
  if (record.stats) {
    if (record.style.showWordCount) parts.push(statsText(record.stats));
    if (record.style.showRatioBar) parts.push(ratioText(record.stats));
  }
  if (record.summary) {
    const text = record.summary.text;
    if (record.summary.source === "ai") {
      if (text.trim()) parts.push(text);
    } else {
      const label = record.summary.label || "本地回退";
      parts.push(`${label}：${text}`);
    }
  }
  return `${parts.join(" · ")} ${commitLineMarker(record.markerId, record.markerIndex)}`;
}

/**
 * Renders every changed block (one record per changed note snapshot) as a
 * single Markdown list line. No headings, blank lines, or multi-line callouts
 * are emitted.
 */
export function renderCommitLines(input: RenderCommitInput): string[] {
  const blocks = input.plan.notes.flatMap((note) => note.blocks);
  return blocks.map((block, index) => renderRecordLine(block, input, index));
}

/** Convenience wrapper: complete record lines joined by LF, without trailing LF. */
export function renderCommitBlock(input: RenderCommitInput): string {
  return renderCommitLines(input).join("\n");
}

export function commitLineMarker(commitId: string, index: number): string {
  return `%% ncl:${commitId}:${index} %%`;
}

/** True when every line marker of this commit exists in `raw`. */
export function hasCommitLines(raw: string, commitId: string, lineCount: number): boolean {
  if (!commitId || lineCount <= 0) return false;
  const normalized = normalizeEol(raw);
  for (let index = 0; index < lineCount; index += 1) {
    if (!normalized.includes(commitLineMarker(commitId, index))) return false;
  }
  return true;
}

export function normalizeEol(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function detectEol(raw: string): "\n" | "\r\n" {
  const crlf = (raw.match(/\r\n/g) ?? []).length;
  // Every CRLF contains one LF, so the remaining LFs are bare line endings.
  const loneLf = (raw.match(/\n/g) ?? []).length - crlf;
  return crlf > loneLf ? "\r\n" : "\n";
}

function toEol(text: string, eol: "\n" | "\r\n"): string {
  return eol === "\n" ? text : text.replace(/\n/g, "\r\n");
}

/**
 * Legacy helper retained for compatibility and old-format callers. New
 * monthly notes are composed with `composeMonthlyNewContent` in
 * `monthly-note.ts`, which adds the `## YYYY-MM-DD` day heading.
 */
export function composeNewTargetContent(lines: readonly string[]): string {
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

/**
 * Legacy helper retained for compatibility and old-format callers. Monthly
 * commits now use `planMonthlyInsertion` in `monthly-note.ts`.
 */
export function composeAppendPayload(existingRaw: string, lines: readonly string[]): string {
  if (lines.length === 0) return "";
  const eol = detectEol(existingRaw);
  const records = lines.map((line) => toEol(line, eol)).join(eol) + eol;
  if (existingRaw === "") return records;
  const endsWithNewline = /(?:\r\n|\n|\r)$/.test(existingRaw);
  return endsWithNewline ? records : eol + records;
}

export function composeConflictCopyContent(
  originalTargetPath: string,
  createdAt: number,
  lines: readonly string[],
  dayKey?: string
): string {
  const originalName = displayNameFromPath(originalTargetPath);
  const link = wikilinkForNote(originalTargetPath, originalName);
  const heading =
    dayKey !== undefined && dayKey.trim() !== "" ? [`## ${dayKey}`, ""] : [];
  return [
    "# Record My Learning · 冲突副本",
    `> 原目标：${link} · 另存于 ${formatDateTime(createdAt)}`,
    "",
    ...heading,
    ...lines,
    ""
  ].join("\n");
}
