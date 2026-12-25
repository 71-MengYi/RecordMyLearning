import { describe, expect, it } from "vitest";
import {
  MONTHLY_PERIOD_TEMPLATE,
  composeMonthlyNewContent,
  dayHeadingLine,
  formatDayKey,
  formatMonthKey,
  parseDayHeading,
  planMonthlyInsertion
} from "../src/core/monthly-note";

function local(year: number, month: number, day: number, hour = 9, minute = 41): number {
  return new Date(year, month - 1, day, hour, minute, 0).getTime();
}

const DAY = "2026-12-25";
const NEXT_DAY = "2026-12-26";
const LINES = [
  "- 09:41 [[笔记/计划|计划]] · 改 2 字（+2 / -0 / ~0） %% ncl:abc:0 %%",
  "- 09:41 [[笔记/B|B]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:1 %%"
];

describe("month/day keys and day headings", () => {
  it("formats month and day keys from local time", () => {
    expect(MONTHLY_PERIOD_TEMPLATE).toBe("YYYY-MM");
    expect(formatMonthKey(local(2026, 12, 25))).toBe("2026-12");
    expect(formatDayKey(local(2026, 12, 25, 0, 0))).toBe("2026-12-25");
    expect(formatMonthKey(local(2026, 12, 31, 23, 59))).toBe("2026-12");
    expect(formatDayKey(local(2026, 12, 31, 23, 59))).toBe("2026-12-31");
    expect(formatMonthKey(local(2027, 1, 1, 0, 0))).toBe("2027-01");
    expect(formatDayKey(local(2027, 1, 1, 0, 0))).toBe("2027-01-01");
    expect(formatMonthKey(local(2024, 2, 29, 12, 0))).toBe("2024-02");
    expect(formatDayKey(local(2024, 2, 29, 12, 0))).toBe("2024-02-29");
  });

  it("builds the level-2 day heading line", () => {
    expect(dayHeadingLine(DAY)).toBe("## 2026-12-25");
    expect(dayHeadingLine("2027-01-01")).toBe("## 2027-01-01");
  });

  it("parses only valid ## YYYY-MM-DD headings, accepting a leading BOM and surrounding whitespace", () => {
    expect(parseDayHeading("## 2026-12-25")).toBe("2026-12-25");
    expect(parseDayHeading("\uFEFF## 2026-12-25")).toBe("2026-12-25");
    expect(parseDayHeading("##   2026-12-25   ")).toBe("2026-12-25");
    expect(parseDayHeading("##\t2026-12-25\t")).toBe("2026-12-25");
    expect(parseDayHeading("## 2024-02-29")).toBe("2024-02-29");
    expect(parseDayHeading("## 2026-01-31")).toBe("2026-01-31");
    expect(parseDayHeading("## 2026-04-30")).toBe("2026-04-30");
  });

  it("rejects malformed headings and invalid calendar dates", () => {
    const invalid = [
      "",
      "2026-12-25",
      "# 2026-12-25",
      "### 2026-12-25",
      "##2026-12-25",
      "## 2026-12-25 标题",
      " ## 2026-12-25",
      "> ## 2026-12-25",
      "## 2026-12-25-extra",
      "## 2026-13-01",
      "## 2026-00-10",
      "## 2026-01-00",
      "## 2026-01-32",
      "## 2026-02-29",
      "## 2025-02-29",
      "## 2026-04-31",
      "## 2026-06-31",
      "## 2026-09-31",
      "## 2026-11-31",
      "## 0000-01-01",
      "## 1900-02-29"
    ];
    for (const line of invalid) {
      expect(parseDayHeading(line), line).toBeNull();
    }
  });
});

describe("composeMonthlyNewContent", () => {
  it("creates a heading, a blank line and each record line on its own line (LF)", () => {
    expect(composeMonthlyNewContent(DAY, LINES[0] ? [LINES[0]] : [])).toBe(
      `## 2026-12-25\n\n${LINES[0]}\n`
    );
    expect(composeMonthlyNewContent(DAY, LINES)).toBe(
      `## 2026-12-25\n\n${LINES[0]}\n${LINES[1]}\n`
    );
    expect(composeMonthlyNewContent(NEXT_DAY, ["- 08:05 [[A]]"])).toBe(
      "## 2026-12-26\n\n- 08:05 [[A]]\n"
    );
  });
});

describe("planMonthlyInsertion: creating a new day block", () => {
  it("starts an empty file with LF heading and records", () => {
    const payload = `## ${DAY}\n\n${LINES.join("\n")}\n`;
    expect(planMonthlyInsertion("", DAY, LINES)).toEqual({
      kind: "append",
      payload,
      content: payload
    });
  });

  it("uses the plain LF heading block for whitespace-only files while preserving existing bytes", () => {
    for (const raw of ["\n", "\n\n", "  \n\t\n"]) {
      const payload = `## ${DAY}\n\n${LINES.join("\n")}\n`;
      const plan = planMonthlyInsertion(raw, DAY, LINES);
      expect(plan.kind).toBe("append");
      if (plan.kind !== "append") continue;
      expect(plan.payload).toBe(payload);
      expect(plan.content).toBe(raw + payload);
    }
  });

  it("adds exactly one blank line before a new day block when the file lacks a trailing newline", () => {
    const raw = "# 手写日记";
    const plan = planMonthlyInsertion(raw, DAY, ["- 09:41 [[A]]"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\n\n## ${DAY}\n\n- 09:41 [[A]]\n`,
      content: `${raw}\n\n## ${DAY}\n\n- 09:41 [[A]]\n`
    });
  });

  it("adds one blank line when the file ends with exactly one newline", () => {
    const raw = "# 手写日记\n早上的手工记录。\n";
    const plan = planMonthlyInsertion(raw, DAY, ["- 09:41 [[A]]"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\n## ${DAY}\n\n- 09:41 [[A]]\n`,
      content: `${raw}\n## ${DAY}\n\n- 09:41 [[A]]\n`
    });
  });

  it("adds no extra blank line when the file already ends with a blank line", () => {
    for (const raw of [
      "# 手写日记\n\n",
      "# 手写日记\n  \n",
      "# 手写日记\n\t\n\n",
      "## 2026-12-24\n\n- 昨天\n\n"
    ]) {
      const plan = planMonthlyInsertion(raw, DAY, ["- 09:41 [[A]]"]);
      expect(plan).toEqual({
        kind: "append",
        payload: `## ${DAY}\n\n- 09:41 [[A]]\n`,
        content: `${raw}## ${DAY}\n\n- 09:41 [[A]]\n`
      });
    }
  });

  it("appends a new day block after existing day headings that do not match", () => {
    const raw = `## 2026-12-24\n\n- 昨天\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- 今天"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\n## ${DAY}\n\n- 今天\n`,
      content: `${raw}\n## ${DAY}\n\n- 今天\n`
    });
  });

  it("uses CRLF for new day blocks in CRLF files and keeps existing bytes intact", () => {
    const raw = "# 手写日记\r\n早上的手工记录。\r\n";
    const plan = planMonthlyInsertion(raw, DAY, ["- a", "- b"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\r\n## ${DAY}\r\n\r\n- a\r\n- b\r\n`,
      content: `${raw}\r\n## ${DAY}\r\n\r\n- a\r\n- b\r\n`
    });
    if (plan.kind === "append") {
      expect(plan.payload.replace(/\r\n/g, "")).not.toContain("\n");
      expect(plan.payload.replace(/\r\n/g, "")).not.toContain("\r");
      expect(plan.content.startsWith(raw)).toBe(true);
    }
    expect(planMonthlyInsertion("# 手写\r\n\r\n", DAY, ["- a"])).toMatchObject({
      kind: "append",
      payload: `## ${DAY}\r\n\r\n- a\r\n`
    });
    expect(planMonthlyInsertion("# 手写\r\n- 无换行", DAY, ["- a"])).toMatchObject({
      kind: "append",
      payload: `\r\n\r\n## ${DAY}\r\n\r\n- a\r\n`
    });
  });

  it("does not treat malformed or invalid date headings as matching or as block dividers", () => {
    const raw = `## 2026-12-25 加字\n- 手写\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- new"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\n## ${DAY}\n\n- new\n`,
      content: `${raw}\n## ${DAY}\n\n- new\n`
    });
  });
});

describe("planMonthlyInsertion: same-day append at EOF", () => {
  it("adds the blank line and records when the heading is the last line without a newline", () => {
    const raw = `## ${DAY}`;
    const plan = planMonthlyInsertion(raw, DAY, ["- a"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\n\n- a\n`,
      content: `## ${DAY}\n\n- a\n`
    });
  });

  it("adds only the blank line when the heading has a newline but nothing else follows", () => {
    const raw = `## ${DAY}\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- a"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\n- a\n`,
      content: `## ${DAY}\n\n- a\n`
    });
  });

  it("follows the heading-only rule when only trailing blank lines follow the heading", () => {
    const raw = `## ${DAY}\n\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- a"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\n- a\n`,
      content: `## ${DAY}\n\n\n- a\n`
    });
  });

  it("appends records after existing content under the same heading using one line ending", () => {
    const raw = `## ${DAY}\n\n- old\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- new1", "- new2"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `- new1\n- new2\n`,
      content: `${raw}- new1\n- new2\n`
    });
  });

  it("adds a separating newline when existing content under the heading has no trailing newline", () => {
    const raw = `## ${DAY}\n\n- old`;
    const plan = planMonthlyInsertion(raw, DAY, ["- new"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `\n- new\n`,
      content: `${raw}\n- new\n`
    });
  });

  it("appends after handwritten lines under the same last heading", () => {
    const raw = `## ${DAY}\n\n- old\n\n今天的一点手写内容。\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- new"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `- new\n`,
      content: `${raw}- new\n`
    });
  });

  it("uses CRLF for same-day appends and keeps the original heading/EOL bytes", () => {
    const raw = `## ${DAY}\r\n\r\n- old\r\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- new1", "- new2"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `- new1\r\n- new2\r\n`,
      content: `${raw}- new1\r\n- new2\r\n`
    });
    expect(planMonthlyInsertion(`## ${DAY}\r\n- old`, DAY, ["- new"])).toEqual({
      kind: "append",
      payload: `\r\n- new\r\n`,
      content: `## ${DAY}\r\n- old\r\n- new\r\n`
    });
  });

  it("keeps earlier day blocks untouched and appends inside the last matching later day block", () => {
    const raw = `## 2026-12-24\n\n- old 24\n\n## ${DAY}\n\n- old 25\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- new 25"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `- new 25\n`,
      content: `${raw}- new 25\n`
    });
  });

  it("uses the last duplicate matching heading", () => {
    const raw = `## ${DAY}\n\n- first block old\n\n## ${DAY}\n\n- second block old\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- new"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `- new\n`,
      content: `${raw}- new\n`
    });
  });

  it("recognises BOM-prefixed day headings for same-day appends", () => {
    const raw = `\uFEFF## ${DAY}\n\n- old\n`;
    const plan = planMonthlyInsertion(raw, DAY, ["- new"]);
    expect(plan).toEqual({
      kind: "append",
      payload: `- new\n`,
      content: `${raw}- new\n`
    });
  });
});

describe("planMonthlyInsertion: same-day insertion before a later heading (modify)", () => {
  it("inserts after the last non-empty line of today's block before the next day heading", () => {
    const before = `## 2026-12-24\n\n- old 24\n\n## ${DAY}\n\n- old 25a\n- old 25b\n`;
    const separator = `\n`;
    const after = `## ${NEXT_DAY}\n\n- old 26\n\n## 2026-12-27\n\n- old 27\n`;
    const raw = before + separator + after;
    const plan = planMonthlyInsertion(raw, DAY, ["- new 25"]);
    const expected = before + `- new 25\n` + separator + after;
    expect(plan).toEqual({ kind: "modify", content: expected });
    // Everything outside the insertion point is byte-identical.
    expect(expected.startsWith(before)).toBe(true);
    expect(expected.endsWith(separator + after)).toBe(true);
  });

  it("inserts after the final handwritten non-empty line while preserving other handwriting and blank lines", () => {
    const raw = [
      `## ${DAY}`,
      "",
      "- old 25",
      "手写开头",
      "",
      "手写结尾",
      "",
      "",
      `## ${NEXT_DAY}`,
      "",
      "- old 26",
      ""
    ].join("\n");
    const plan = planMonthlyInsertion(raw, DAY, ["- new 1", "- new 2"]);
    const expected = [
      `## ${DAY}`,
      "",
      "- old 25",
      "手写开头",
      "",
      "手写结尾",
      "- new 1",
      "- new 2",
      "",
      "",
      `## ${NEXT_DAY}`,
      "",
      "- old 26",
      ""
    ].join("\n");
    expect(plan).toEqual({ kind: "modify", content: expected });
  });

  it("inserts right after the heading with a blank line when the day block has no non-empty lines", () => {
    const raw = `## ${DAY}\n## ${NEXT_DAY}\n\n- old 26\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new"])).toEqual({
      kind: "modify",
      content: `## ${DAY}\n\n- new\n## ${NEXT_DAY}\n\n- old 26\n`
    });
  });

  it("preserves pre-existing blank lines inside an empty day block when inserting", () => {
    const raw = `## ${DAY}\n\n\n## ${NEXT_DAY}\n- old 26\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new"])).toEqual({
      kind: "modify",
      content: `## ${DAY}\n\n- new\n\n\n## ${NEXT_DAY}\n- old 26\n`
    });
  });

  it("treats whitespace-only lines in the day block as empty when locating the insertion point", () => {
    const raw = `## ${DAY}\n  \n\t\n## ${NEXT_DAY}\n- old 26\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new"])).toEqual({
      kind: "modify",
      content: `## ${DAY}\n\n- new\n  \n\t\n## ${NEXT_DAY}\n- old 26\n`
    });
  });

  it("inserts at the last non-empty line even when the day block contains handwritten lines after blank lines", () => {
    const raw = `## ${DAY}\n\n- old 25\n\n手写尾部\n\n## ${NEXT_DAY}\n- old 26\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new"])).toEqual({
      kind: "modify",
      content: `## ${DAY}\n\n- old 25\n\n手写尾部\n- new\n\n## ${NEXT_DAY}\n- old 26\n`
    });
  });

  it("ignores malformed or invalid date headings when finding the next heading", () => {
    const raw = `## ${DAY}\n- old 25\n## 2026-13-45\n- 手写坏标题下\n## 2026-02-30\n\n## ${NEXT_DAY}\n- old 26\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new"])).toEqual({
      kind: "modify",
      content: `## ${DAY}\n- old 25\n## 2026-13-45\n- 手写坏标题下\n## 2026-02-30\n- new\n\n## ${NEXT_DAY}\n- old 26\n`
    });
  });

  it("keeps CRLF and original bytes when inserting inside a CRLF file", () => {
    const before = `## ${DAY}\r\n\r\n- old 25\r\n`;
    const after = `\r\n## ${NEXT_DAY}\r\n\r\n- old 26\r\n`;
    const raw = before + after;
    const plan = planMonthlyInsertion(raw, DAY, ["- new 1", "- new 2"]);
    const expected = before + `- new 1\r\n- new 2\r\n` + after;
    expect(plan).toEqual({ kind: "modify", content: expected });
    if (plan.kind !== "modify") return;
    expect(plan.content.startsWith(before)).toBe(true);
    expect(plan.content.endsWith(after)).toBe(true);
    const insertedLines = plan.content.slice(before.length, before.length + "- new 1\r\n- new 2\r\n".length);
    expect(insertedLines).toBe("- new 1\r\n- new 2\r\n");
    expect(insertedLines.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("inserts a blank line with CRLF when the CRLF day block is empty", () => {
    const raw = `## ${DAY}\r\n\r\n\r\n## ${NEXT_DAY}\r\n- old 26\r\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new"])).toEqual({
      kind: "modify",
      content: `## ${DAY}\r\n\r\n- new\r\n\r\n\r\n## ${NEXT_DAY}\r\n- old 26\r\n`
    });
  });

  it("uses the dominant EOL for inserted lines in mixed-EOL files without rewriting old lines", () => {
    const before = `## ${DAY}\r\n\r\n- old 25\r\n手写内容\n`;
    const middle = `\r\n`;
    const after = `## ${NEXT_DAY}\r\n- old 26\n`;
    const raw = before + middle + after;
    const plan = planMonthlyInsertion(raw, DAY, ["- new"]);
    expect(plan).toEqual({
      kind: "modify",
      content: before + `- new\r\n` + middle + after
    });
  });

  it("parses lone-CR line endings with accurate offsets when inserting", () => {
    const before = `## ${DAY}\r- old 25\r手写\r`;
    const after = `\r## ${NEXT_DAY}\r- old 26\r`;
    const raw = before + after;
    const plan = planMonthlyInsertion(raw, DAY, ["- new"]);
    // render.detectEol only distinguishes CRLF vs LF, so lone-CR files use LF for new lines.
    expect(plan).toEqual({
      kind: "modify",
      content: before + `- new\n` + after
    });
  });

  it("treats any later day heading positionally as the end of today's block, even if its date is earlier", () => {
    const raw = `## ${DAY}\n- old 25\n\n## 2026-12-24\n- old 24\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new 25"])).toEqual({
      kind: "modify",
      content: `## ${DAY}\n- old 25\n- new 25\n\n## 2026-12-24\n- old 24\n`
    });
  });

  it("uses the last duplicate matching heading even when an earlier duplicate exists", () => {
    const raw = `## ${DAY}\n- first block\n\n## ${DAY}\n- second block\n\n## ${NEXT_DAY}\n- 26\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new"])).toEqual({
      kind: "modify",
      content: `## ${DAY}\n- first block\n\n## ${DAY}\n- second block\n- new\n\n## ${NEXT_DAY}\n- 26\n`
    });
  });

  it("recognises a BOM-prefixed single heading file with a following day heading", () => {
    const raw = `\uFEFF## ${DAY}\n- old\n## ${NEXT_DAY}\n- 26\n`;
    expect(planMonthlyInsertion(raw, DAY, ["- new"])).toEqual({
      kind: "modify",
      content: `\uFEFF## ${DAY}\n- old\n- new\n## ${NEXT_DAY}\n- 26\n`
    });
  });

  it("is deterministic and keeps the append plan's content equal to existing plus payload", () => {
    const existing = `## 2026-12-24\n\n- old\n`;
    const first = planMonthlyInsertion(existing, DAY, LINES);
    const second = planMonthlyInsertion(existing, DAY, LINES);
    expect(first).toEqual(second);
    if (first.kind !== "append") throw new Error("expected append");
    expect(first.content).toBe(existing + first.payload);
  });
});
