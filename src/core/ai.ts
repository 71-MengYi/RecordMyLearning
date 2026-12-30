import { buildPatchPreview, firstChangedLine } from "./diff";
import { displayNameFromPath } from "./paths";
import {
  buildReviewMottoMessages,
  localReviewMotto,
  sanitizeReviewMotto,
  type ReviewMottoContext,
  type ReviewMottoGeneration,
  type ReviewMottoSettings
} from "./review-motto";
import type { DiffStats, SummaryReason, SummarySource } from "./types";

export interface SummaryInput {
  baseText: string;
  headText: string;
  stats: DiffStats;
  sourcePath: string;
}

export interface MergeSummaryItem {
  time?: string;
  /** Original label such as `AI 总结` or `本地回退（未配置 AI）`. */
  label?: string;
  text: string;
}

export interface MergeSummaryInput {
  noteName: string;
  stats?: DiffStats;
  items: MergeSummaryItem[];
}

export interface SummarySettings {
  aiBaseUrl: string;
  aiModel: string;
  aiTimeoutSec: number;
}

export interface AiSummaryResult {
  source: SummarySource;
  text: string;
  model?: string;
  reason?: SummaryReason;
}

export interface HttpRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

export interface HttpResponse {
  status: number;
  text: string;
}

export type HttpRequester = (request: HttpRequest) => Promise<HttpResponse>;

export interface AiSummaryClient {
  summarize(input: SummaryInput, settings: SummarySettings): Promise<AiSummaryResult>;
  mergeSummaries(
    input: MergeSummaryInput,
    settings: SummarySettings
  ): Promise<AiSummaryResult>;
  testConnection(
    settings: Pick<SummarySettings, "aiBaseUrl" | "aiModel" | "aiTimeoutSec">,
    apiKey: string
  ): Promise<{ ok: boolean; message: string }>;
}

export type ApiKeyProvider = () => Promise<string>;

export class OpenAiCompatibleSummarizer implements AiSummaryClient {
  private readonly getApiKey: ApiKeyProvider;
  private readonly request: HttpRequester;

  constructor(getApiKey: ApiKeyProvider, request: HttpRequester) {
    this.getApiKey = getApiKey;
    this.request = request;
  }

  async summarize(input: SummaryInput, settings: SummarySettings): Promise<AiSummaryResult> {
    const apiKey = (await this.getApiKey()).trim();
    const baseUrl = settings.aiBaseUrl.trim();
    const model = settings.aiModel.trim();
    const localText = localFallbackSummary(input);
    if (!baseUrl || !model) {
      return { source: "local", text: localText, reason: "unconfigured" };
    }
    const endpoint = buildChatCompletionsUrl(baseUrl);
    if (!endpoint) {
      return { source: "local", text: localText, reason: "failed" };
    }
    if (!apiKey && !isLoopbackEndpoint(endpoint)) {
      return { source: "local", text: localText, reason: "unconfigured" };
    }

    try {
      const raw = await this.callChat(
        endpoint,
        apiKey,
        model,
        buildSummaryMessages(input),
        160,
        settings.aiTimeoutSec
      );
      const text = sanitizeSummary(raw);
      if (!text) {
        return { source: "local", text: localText, reason: "empty-response" };
      }
      return { source: "ai", text, model };
    } catch {
      return { source: "local", text: localText, reason: "failed" };
    }
  }

  async mergeSummaries(
    input: MergeSummaryInput,
    settings: SummarySettings
  ): Promise<AiSummaryResult> {
    const apiKey = (await this.getApiKey()).trim();
    const baseUrl = settings.aiBaseUrl.trim();
    const model = settings.aiModel.trim();
    const localText = localMergedSummary(input.items);
    if (!baseUrl || !model) {
      return { source: "local", text: localText, reason: "unconfigured" };
    }
    const endpoint = buildChatCompletionsUrl(baseUrl);
    if (!endpoint) {
      return { source: "local", text: localText, reason: "failed" };
    }
    if (!apiKey && !isLoopbackEndpoint(endpoint)) {
      return { source: "local", text: localText, reason: "unconfigured" };
    }
    try {
      const raw = await this.callChat(
        endpoint,
        apiKey,
        model,
        buildMergeSummaryMessages(input),
        160,
        settings.aiTimeoutSec
      );
      const text = sanitizeSummary(raw);
      if (!text) {
        return { source: "local", text: localText, reason: "empty-response" };
      }
      return { source: "ai", text, model };
    } catch {
      return { source: "local", text: localText, reason: "failed" };
    }
  }

  async testConnection(
    settings: Pick<SummarySettings, "aiBaseUrl" | "aiModel" | "aiTimeoutSec">,
    apiKey: string
  ): Promise<{ ok: boolean; message: string }> {
    const baseUrl = settings.aiBaseUrl.trim();
    const model = settings.aiModel.trim();
    if (!baseUrl || !model) {
      return { ok: false, message: "请先填写 Base URL 和模型名。" };
    }
    const endpoint = buildChatCompletionsUrl(baseUrl);
    if (!endpoint) {
      return { ok: false, message: "Base URL 格式无效，需要 http:// 或 https:// 地址。" };
    }
    const key = apiKey.trim();
    if (!key && !isLoopbackEndpoint(endpoint)) {
      return { ok: false, message: "请先填写 API Key（本机回环地址可留空）。" };
    }
    try {
      const raw = await this.callChat(
        endpoint,
        key,
        model,
        [
          {
            role: "system",
            content: "你是一个连接测试助手，只需按要求简短回复。"
          },
          { role: "user", content: "请只回复：连接成功" }
        ],
        16,
        settings.aiTimeoutSec
      );
      const reply = sanitizeSummary(raw, 40) || "已收到模型响应";
      return { ok: true, message: `连接成功：${model} 返回「${reply}」` };
    } catch (error) {
      return {
        ok: false,
        message: `连接失败：${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  /**
   * Generates one warm review motto for the selected range. Mirrors the
   * summary fallback policy: disabled/unconfigured/failed/empty responses
   * return a labeled local line and never block the review view.
   */
  async generateReviewMotto(
    context: ReviewMottoContext,
    settings: ReviewMottoSettings,
    variation = 0
  ): Promise<ReviewMottoGeneration> {
    const localText = localReviewMotto(context, variation);
    if (!settings.showAiSummary) {
      return { source: "local", text: localText, reason: "disabled" };
    }
    const baseUrl = settings.aiBaseUrl.trim();
    const model = settings.aiModel.trim();
    if (!baseUrl || !model) {
      return { source: "local", text: localText, reason: "unconfigured" };
    }
    const endpoint = buildChatCompletionsUrl(baseUrl);
    if (!endpoint) {
      return { source: "local", text: localText, reason: "failed" };
    }
    const apiKey = (await this.getApiKey()).trim();
    if (!apiKey && !isLoopbackEndpoint(endpoint)) {
      return { source: "local", text: localText, reason: "unconfigured" };
    }
    try {
      const raw = await this.callChat(
        endpoint,
        apiKey,
        model,
        buildReviewMottoMessages(context, variation),
        120,
        settings.aiTimeoutSec,
        0.8
      );
      const text = sanitizeReviewMotto(raw);
      if (!text) {
        return { source: "local", text: localText, reason: "empty-response" };
      }
      return { source: "ai", text, model };
    } catch {
      return { source: "local", text: localText, reason: "failed" };
    }
  }

  private async callChat(
    endpoint: string,
    apiKey: string,
    model: string,
    messages: Array<{ role: "system" | "user"; content: string }>,
    maxTokens: number,
    timeoutSec: number,
    temperature = 0.2
  ): Promise<string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json"
    };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const timeoutMs = Math.max(1, timeoutSec) * 1000;
    const response = await withTimeout(
      this.request({
        url: endpoint,
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: false
        }),
        timeoutMs
      }),
      timeoutMs + 500,
      "AI 请求超时"
    );
    if (response.status < 200 || response.status >= 300) {
      const detail = response.text.replace(/\s+/g, " ").trim().slice(0, 160);
      throw new Error(`HTTP ${response.status}${detail ? `：${detail}` : ""}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      throw new Error("AI 接口返回的不是有效 JSON");
    }
    const content = extractMessageContent(parsed);
    if (typeof content !== "string") {
      throw new Error("AI 接口响应中缺少 choices[0].message.content");
    }
    return content;
  }
}

export function buildChatCompletionsUrl(baseUrl: string): string | null {
  const trimmed = baseUrl.trim().replace(/\/+$/g, "");
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

function extractMessageContent(parsed: unknown): unknown {
  if (!parsed || typeof parsed !== "object") return undefined;
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const first = choices[0] as { message?: { content?: unknown } };
  return first?.message?.content;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), timeoutMs);
      })
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function buildSummaryMessages(
  input: SummaryInput
): Array<{ role: "system" | "user"; content: string }> {
  const preview = buildPatchPreview(input.baseText, input.headText, {
    maxLines: 90,
    maxChars: 4800,
    context: 1
  });
  const diffText =
    preview.text ||
    `旧片段：${truncateInline(input.baseText, 900)}\n新片段：${truncateInline(input.headText, 900)}`;
  const noteName = displayNameFromPath(input.sourcePath);
  return [
    {
      role: "system",
      content:
        "你是 Obsidian 插件 Record My Learning 的笔记变更摘要助手。请根据本地 diff 片段，用简体中文写一句客观、具体的变更总结。只描述实际发生的修改，不推测作者意图；不要使用标题、列表、代码块、引号或“总结：”之类的前缀；不超过 60 个汉字，只输出这一句话。"
    },
    {
      role: "user",
      content: [
        `笔记：${noteName}`,
        `变更统计：修改 ${input.stats.total} 字（新增 ${input.stats.added}、删除 ${input.stats.removed}、改写 ${input.stats.modified}）`,
        "diff 片段：",
        diffText
      ].join("\n")
    }
  ];
}

export function sanitizeSummary(raw: string, maxLength = 180): string {
  let text = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  text = text.replace(/^(?:AI\s*总结|变更总结|总结|摘要)\s*[:：]\s*/i, "");
  text = text.replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, "").trim();
  text = text.replace(/[<>]/g, "");
  if (text.length > maxLength) {
    text = `${text.slice(0, Math.max(1, maxLength - 1))}…`;
  }
  return text;
}

export function buildMergeSummaryMessages(
  input: MergeSummaryInput
): Array<{ role: "system" | "user"; content: string }> {
  const numbered = input.items
    .map((item, index) => `${index + 1}. ${item.time ? `[${item.time}] ` : ""}${item.text}`)
    .join("\n");
  const userLines = [`笔记：${input.noteName}`];
  if (input.stats) {
    userLines.push(
      `合并统计：改 ${input.stats.total} 字（新增 ${input.stats.added} / 删除 ${input.stats.removed} / 改写 ${input.stats.modified}）`
    );
  }
  userLines.push("已有变更总结：", numbered);
  return [
    {
      role: "system",
      content:
        "你是 Obsidian 插件 Record My Learning 的摘要合并助手。请把同一篇笔记的多条变更总结合并成一句简洁、客观的简体中文总结，保留主要变化，不编造、不推测意图；不要使用标题、列表、代码块、引号或“总结：”之类的前缀；不超过 60 个汉字，只输出这一句话。"
    },
    { role: "user", content: userLines.join("\n") }
  ];
}

/** Deterministic local fallback used when AI summary merging is unavailable. */
export function localMergedSummary(
  items: readonly MergeSummaryItem[],
  maxLength = 180
): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const item of items) {
    const text = sanitizeSummary(item.text ?? "", maxLength);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  let joined = parts.join("；");
  if (joined.length > maxLength) {
    joined = `${joined.slice(0, Math.max(1, maxLength - 1))}…`;
  }
  return joined;
}

export function localFallbackSummary(input: SummaryInput): string {
  const preview = firstChangedLine(input.baseText, input.headText, 28);
  const breakdown = `净变化 ${input.stats.total} 字（新增 ${input.stats.added}、删除 ${input.stats.removed}、改写 ${input.stats.modified}）`;
  return preview ? `${breakdown}，主要涉及「${preview}」。` : `${breakdown}。`;
}

function truncateInline(text: string, maxLength: number): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength - 1)}…`;
}
