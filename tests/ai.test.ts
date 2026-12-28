import { describe, expect, it } from "vitest";
import {
  OpenAiCompatibleSummarizer,
  buildChatCompletionsUrl,
  buildMergeSummaryMessages,
  buildSummaryMessages,
  isLoopbackEndpoint,
  localFallbackSummary,
  localMergedSummary,
  sanitizeSummary
} from "../src/core/ai";
import { FakeHttp, makeOpenAiSummarizer } from "./helpers";

const input = {
  baseText: "旧标题\n\n旧段落",
  headText: "旧标题\n\n新段落，补充说明。",
  stats: { added: 8, removed: 1, modified: 1, total: 10 },
  sourcePath: "项目/计划.md"
};
const settings = {
  aiBaseUrl: "https://api.example.com/v1/",
  aiModel: "demo-model",
  aiTimeoutSec: 10
};

describe("OpenAI-compatible endpoint helpers", () => {
  it("normalizes chat completion URLs", () => {
    expect(buildChatCompletionsUrl("https://api.example.com/v1/")).toBe(
      "https://api.example.com/v1/chat/completions"
    );
    expect(buildChatCompletionsUrl("https://api.example.com/v1/chat/completions")).toBe(
      "https://api.example.com/v1/chat/completions"
    );
    expect(buildChatCompletionsUrl("http://localhost:11434/v1")).toBe(
      "http://localhost:11434/v1/chat/completions"
    );
    expect(buildChatCompletionsUrl("")).toBeNull();
    expect(buildChatCompletionsUrl("file:///etc/passwd")).toBeNull();
    expect(buildChatCompletionsUrl("not-a-url")).toBeNull();
  });

  it("recognizes loopback endpoints for keyless local models", () => {
    expect(isLoopbackEndpoint("http://localhost:11434/v1/chat/completions")).toBe(true);
    expect(isLoopbackEndpoint("http://127.0.0.1:1234/v1/chat/completions")).toBe(true);
    expect(isLoopbackEndpoint("https://api.example.com/v1/chat/completions")).toBe(false);
  });
});

describe("summary prompt and sanitization", () => {
  it("builds a compact diff-only prompt with instructions and stats", () => {
    const messages = buildSummaryMessages(input);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("不超过 60 个汉字");
    expect(messages[1]?.content).toContain("笔记：计划");
    expect(messages[1]?.content).toContain("修改 10 字（新增 8、删除 1、改写 1）");
    expect(messages[1]?.content).toContain("-旧段落");
    expect(messages[1]?.content).toContain("+新段落，补充说明。");
    expect(messages[1]?.content).not.toContain("只保留不变的长正文");
  });

  it("describes deleting surrounding headings without reporting the kept body as removed and re-added", () => {
    const before = "# 标题A\n\n正文B\n\n# 标题C\n";
    const messages = buildSummaryMessages({
      ...input,
      baseText: before,
      headText: "正文B",
      stats: { added: 0, removed: 15, modified: 0, total: 15 }
    });
    const prompt = messages[1]?.content ?? "";
    expect(prompt).toContain("修改 15 字（新增 0、删除 15、改写 0）");
    expect(prompt).toContain("-# 标题A");
    expect(prompt).toContain(" 正文B");
    expect(prompt).toContain("-# 标题C");
    expect(prompt).not.toContain("-正文B");
    expect(prompt).not.toContain("+正文B");
  });

  it("keeps long diff prompts within budget and excludes unchanged tails", () => {
    const unchanged = Array.from({ length: 400 }, (_, i) => `未改动的长正文第 ${i} 行`).join("\n");
    const messages = buildSummaryMessages({
      ...input,
      baseText: `开头\n\n要改的一行\n\n${unchanged}`,
      headText: `开头\n\n已改的一行\n\n${unchanged}`
    });
    const prompt = messages[1]?.content ?? "";
    expect(prompt).toContain("+已改的一行");
    expect(prompt).not.toContain("未改动的长正文第 399 行");
  });

  it("sanitizes AI output into one clean line", () => {
    expect(sanitizeSummary("总结：**补充了说明**\n并修正标题。")).toBe("**补充了说明** 并修正标题。");
    expect(sanitizeSummary("```\n总结：新增两行\n```\n")).toBe("");
    expect(sanitizeSummary("“调整了步骤顺序并补充注意事项”", 12)).toBe("调整了步骤顺序并补充注…");
    expect(sanitizeSummary("  加粗\n\n 句子  ")).toBe("加粗 句子");
    expect(sanitizeSummary("<script>alert(1)</script>补充说明")).not.toContain("<");
  });

  it("produces a deterministic local fallback with counts and a preview", () => {
    const fallback = localFallbackSummary(input);
    expect(fallback).toContain("净变化 10 字（新增 8、删除 1、改写 1）");
    expect(fallback).toContain("旧段落");
    expect(localFallbackSummary({ ...input, baseText: "same", headText: "same", stats: { added: 0, removed: 0, modified: 0, total: 0 } })).toContain("净变化 0 字");
  });
});

describe("OpenAiCompatibleSummarizer", () => {
  it("returns a labeled local fallback without network when configuration is incomplete", async () => {
    const http = new FakeHttp();
    const summarizer = new OpenAiCompatibleSummarizer(async () => "", http.requester);
    const noModel = await summarizer.summarize(input, { ...settings, aiModel: "" });
    expect(noModel).toMatchObject({ source: "local", reason: "unconfigured" });
    expect(noModel.text).toContain("净变化 10 字");
    expect(http.requests).toHaveLength(0);

    const remoteNoKey = await summarizer.summarize(input, settings);
    expect(remoteNoKey).toMatchObject({ source: "local", reason: "unconfigured" });
    expect(http.requests).toHaveLength(0);
  });

  it("allows a keyless loopback endpoint for local models", async () => {
    const http = new FakeHttp();
    const summarizer = new OpenAiCompatibleSummarizer(async () => "", http.requester);
    const result = await summarizer.summarize(input, {
      ...settings,
      aiBaseUrl: "http://localhost:11434/v1"
    });
    expect(result).toMatchObject({ source: "ai", text: "连接成功", model: "demo-model" });
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.headers.Authorization).toBeUndefined();
  });

  it("sends an OpenAI-compatible chat completion request and cleans the answer", async () => {
    const { http, summarizer } = makeOpenAiSummarizer("sk-test");
    http.handler = () => ({
      status: 200,
      text: JSON.stringify({
        choices: [{ message: { content: "总结：补充了说明，\n并修正标题。" } }]
      })
    });
    const result = await summarizer.summarize(input, settings);
    expect(result).toEqual({
      source: "ai",
      text: "补充了说明， 并修正标题。",
      model: "demo-model"
    });
    expect(http.requests).toHaveLength(1);
    const request = http.requests[0]!;
    expect(request.url).toBe("https://api.example.com/v1/chat/completions");
    expect(request.method).toBe("POST");
    expect(request.headers.Authorization).toBe("Bearer sk-test");
    expect(request.headers["Content-Type"]).toBe("application/json");
    const body = JSON.parse(request.body) as {
      model: string;
      messages: unknown[];
      temperature: number;
      max_tokens: number;
      stream: boolean;
    };
    expect(body.model).toBe("demo-model");
    expect(body.messages).toHaveLength(2);
    expect(body.max_tokens).toBe(160);
    expect(body.stream).toBe(false);
  });

  it("falls back to local summary on HTTP errors, malformed bodies, empty answers, and thrown errors", async () => {
    const { http, summarizer } = makeOpenAiSummarizer();
    http.handler = () => ({ status: 401, text: JSON.stringify({ error: "bad key" }) });
    expect(await summarizer.summarize(input, settings)).toMatchObject({
      source: "local",
      reason: "failed"
    });

    http.handler = () => ({ status: 200, text: "not json" });
    expect(await summarizer.summarize(input, settings)).toMatchObject({
      source: "local",
      reason: "failed"
    });

    http.handler = () => ({
      status: 200,
      text: JSON.stringify({ choices: [{ message: { content: "   \n  " } }] })
    });
    expect(await summarizer.summarize(input, settings)).toMatchObject({
      source: "local",
      reason: "empty-response"
    });

    http.handler = () => {
      throw new Error("network down");
    };
    expect(await summarizer.summarize(input, settings)).toMatchObject({
      source: "local",
      reason: "failed"
    });
  });

  it("tests connectivity with a tiny request and reports actionable errors", async () => {
    const { http, summarizer } = makeOpenAiSummarizer("sk-test");
    const ok = await summarizer.testConnection(settings, "sk-test");
    expect(ok).toEqual({ ok: true, message: "连接成功：demo-model 返回「连接成功」" });
    expect(JSON.parse(http.requests[0]!.body).max_tokens).toBe(16);

    const missing = await summarizer.testConnection({ ...settings, aiBaseUrl: "" }, "sk-test");
    expect(missing.ok).toBe(false);
    expect(missing.message).toContain("Base URL");

    http.handler = () => ({ status: 500, text: "server error" });
    const failed = await summarizer.testConnection(settings, "sk-test");
    expect(failed.ok).toBe(false);
    expect(failed.message).toContain("HTTP 500");
  });
});

describe("mergeSummaries (AI summary merging)", () => {
  const mergeInput = {
    noteName: "欢迎笔记",
    stats: { added: 12, removed: 2, modified: 1, total: 15 },
    items: [
      { time: "09:12", label: "AI 总结", text: "补充了开头。" },
      { time: "18:40", label: "本地回退（未配置 AI）", text: "补充了结尾。" }
    ]
  };

  it("builds a concise merge prompt containing only summaries and stats", () => {
    const messages = buildMergeSummaryMessages(mergeInput);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.content).toContain("合并成一句");
    expect(messages[0]?.content).toContain("不超过 60 个汉字");
    expect(messages[0]?.content).toContain("不编造");
    const user = messages[1]?.content ?? "";
    expect(user).toContain("笔记：欢迎笔记");
    expect(user).toContain("合并统计：改 15 字（新增 12 / 删除 2 / 改写 1）");
    expect(user).toContain("1. [09:12] 补充了开头。");
    expect(user).toContain("2. [18:40] 补充了结尾。");
    expect(user).not.toContain("baseText");
    expect(user).not.toContain("旧段落");
  });

  it("deduplicates and truncates local merged summaries deterministically", () => {
    expect(
      localMergedSummary([
        { text: "补充了开头。" },
        { text: " 补充了开头。 " },
        { text: "补充了结尾。" },
        { text: "   " }
      ])
    ).toBe("补充了开头。；补充了结尾。");
    const truncated = localMergedSummary(
      [{ text: "第一段摘要非常长" }, { text: "第二段摘要也非常长" }],
      9
    );
    expect(truncated).toBe("第一段摘要非常长…");
    expect(Array.from(truncated)).toHaveLength(9);
    expect(localMergedSummary([])).toBe("");
  });

  it("sends summaries to an OpenAI-compatible endpoint and cleans the merged answer", async () => {
    const { http, summarizer } = makeOpenAiSummarizer("sk-merge");
    http.handler = () => ({
      status: 200,
      text: JSON.stringify({
        choices: [{ message: { content: "总结：补充了开头，\n并完善了结尾。" } }]
      })
    });
    const result = await summarizer.mergeSummaries(mergeInput, settings);
    expect(result).toEqual({
      source: "ai",
      text: "补充了开头， 并完善了结尾。",
      model: "demo-model"
    });
    expect(http.requests).toHaveLength(1);
    const request = http.requests[0]!;
    expect(request.url).toBe("https://api.example.com/v1/chat/completions");
    expect(request.headers.Authorization).toBe("Bearer sk-merge");
    const body = JSON.parse(request.body) as {
      messages: Array<{ content: string }>;
      temperature: number;
      max_tokens: number;
    };
    expect(body.max_tokens).toBe(160);
    expect(body.temperature).toBe(0.2);
    expect(body.messages[0]?.content).toContain("合并助手");
    expect(body.messages[1]?.content).toContain("补充了结尾。");
  });

  it("returns local merged fallbacks for missing config, HTTP errors, empty responses, and keyless loopback", async () => {
    const http = new FakeHttp();
    const summarizer = new OpenAiCompatibleSummarizer(async () => "", http.requester);
    const noModel = await summarizer.mergeSummaries(mergeInput, { ...settings, aiModel: "" });
    expect(noModel).toEqual({
      source: "local",
      text: "补充了开头。；补充了结尾。",
      reason: "unconfigured"
    });
    const remoteNoKey = await summarizer.mergeSummaries(mergeInput, settings);
    expect(remoteNoKey).toMatchObject({ source: "local", reason: "unconfigured" });
    expect(http.requests).toHaveLength(0);

    const loopbackSettings = { ...settings, aiBaseUrl: "http://localhost:11434/v1" };
    const loopback = await summarizer.mergeSummaries(mergeInput, loopbackSettings);
    expect(loopback).toMatchObject({ source: "ai", text: "连接成功" });
    expect(http.requests).toHaveLength(1);

    http.handler = () => ({ status: 500, text: "boom" });
    expect(await summarizer.mergeSummaries(mergeInput, loopbackSettings)).toMatchObject({
      source: "local",
      text: "补充了开头。；补充了结尾。",
      reason: "failed"
    });
    http.handler = () => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content: "  " } }] }) });
    expect(await summarizer.mergeSummaries(mergeInput, loopbackSettings)).toMatchObject({
      source: "local",
      text: "补充了开头。；补充了结尾。",
      reason: "empty-response"
    });
  });
});
