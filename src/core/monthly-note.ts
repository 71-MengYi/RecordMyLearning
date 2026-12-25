import { detectEol } from "./render";
import { formatTime } from "./time";

/**
 * Fixed monthly period template for v1.4.0: every record lives in
 * `${destinationRoot}/YYYY-MM.md`, grouped by `## YYYY-MM-DD` day headings.
 */
export const MONTHLY_PERIOD_TEMPLATE = "YYYY-MM";

/** Local-time month key in `YYYY-MM` form. */
export function formatMonthKey(timestamp: number): string {
  return formatTime(timestamp, MONTHLY_PERIOD_TEMPLATE);
}

/** Local-time day key in `YYYY-MM-DD` form. */
export function formatDayKey(timestamp: number): string {
  return formatTime(timestamp, "YYYY-MM-DD");
}

/** The Markdown level-2 heading line that starts a day block. */
export function dayHeadingLine(dayKey: string): string {
  return `## ${dayKey}`;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function isValidDayKey(dayKey: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

/**
 * Parses a day heading line. Accepts a leading BOM, and only recognises
 * `## YYYY-MM-DD` with a real calendar date. Anything else is not a day
 * heading (so malformed/manual headings are preserved and ignored).
 */
export function parseDayHeading(line: string): string | null {
  const withoutBom = line.startsWith("\uFEFF") ? line.slice(1) : line;
  const match = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(withoutBom);
  if (!match) return null;
  const dayKey = match[1] as string;
  return isValidDayKey(dayKey) ? dayKey : null;
}

/** Content of a brand-new monthly note (LF, heading, blank line, records). */
export function composeMonthlyNewContent(dayKey: string, lines: readonly string[]): string {
  return `## ${dayKey}\n\n${lines.join("\n")}\n`;
}

interface ScannedLine {
  text: string;
  start: number;
  contentEnd: number;
  eol: string;
  /** Offset right after this line's EOL (or EOF when it has none). */
  end: number;
}

function scanLines(raw: string): ScannedLine[] {
  const lines: ScannedLine[] = [];
  let index = 0;
  while (index < raw.length) {
    const start = index;
    let cursor = index;
    while (cursor < raw.length && raw[cursor] !== "\n" && raw[cursor] !== "\r") {
      cursor += 1;
    }
    const contentEnd = cursor;
    let eol = "";
    if (cursor < raw.length) {
      if (raw[cursor] === "\r" && raw[cursor + 1] === "\n") {
        eol = "\r\n";
        cursor += 2;
      } else {
        eol = raw[cursor] === "\r" ? "\r" : "\n";
        cursor += 1;
      }
    }
    lines.push({ text: raw.slice(start, contentEnd), start, contentEnd, eol, end: cursor });
    index = cursor;
  }
  return lines;
}

function hasTrailingEol(raw: string): boolean {
  return /(?:\r\n|\n|\r)$/.test(raw);
}

/** True when `raw` (which ends with an EOL) already ends with a blank line. */
function endsWithBlankLine(raw: string): boolean {
  const beforeLastEol = raw.replace(/(?:\r\n|\n|\r)$/, "");
  if (beforeLastEol === "") return true;
  if (hasTrailingEol(beforeLastEol)) return true;
  const lastEolIndex = Math.max(beforeLastEol.lastIndexOf("\n"), beforeLastEol.lastIndexOf("\r"));
  const lastLine = beforeLastEol.slice(lastEolIndex + 1);
  return /^[ \t]*$/.test(lastLine);
}

export type MonthlyInsertionPlan =
  | { kind: "append"; payload: string; content: string }
  | { kind: "modify"; content: string };

/**
 * Plans how to add record lines for `dayKey` to an existing monthly note.
 *
 * - New day / no matching heading: append a new `## YYYY-MM-DD` block (the
 *   payload only; existing bytes are never rewritten).
 * - Same day, last day heading in the file: append the new record lines to
 *   the end of the day block (which extends to EOF).
 * - Same day with a later day heading after it: insert the record lines right
 *   after the last non-empty line of that day's block, before the next day
 *   heading. Returns the full rewritten content for `vault.modify`; every
 *   byte outside the insertion point is preserved.
 *
 * All inserted lines use the file's dominant EOL (`detectEol`); empty or
 * whitespace-only files start with LF.
 */
export function planMonthlyInsertion(
  existingRaw: string,
  dayKey: string,
  lines: readonly string[]
): MonthlyInsertionPlan {
  const scanned = scanLines(existingRaw);
  const headings: Array<{ index: number; dayKey: string }> = [];
  for (let index = 0; index < scanned.length; index += 1) {
    const parsed = parseDayHeading(scanned[index]!.text);
    if (parsed !== null) headings.push({ index, dayKey: parsed });
  }

  const matches = headings.filter((heading) => heading.dayKey === dayKey);
  if (matches.length === 0) {
    if (/^\s*$/.test(existingRaw)) {
      const payload = `## ${dayKey}\n\n${lines.join("\n")}\n`;
      return { kind: "append", payload, content: existingRaw + payload };
    }
    const eol = detectEol(existingRaw);
    let prefix: string;
    if (!hasTrailingEol(existingRaw)) prefix = eol + eol;
    else if (endsWithBlankLine(existingRaw)) prefix = "";
    else prefix = eol;
    const payload = `${prefix}## ${dayKey}${eol}${eol}${lines.join(eol)}${eol}`;
    return { kind: "append", payload, content: existingRaw + payload };
  }

  // Multiple headings for the same day: the last one is the live day block.
  const matched = matches[matches.length - 1]!;
  const matchedLine = scanned[matched.index]!;
  const nextHeading = headings.find((heading) => heading.index > matched.index);
  const eol = detectEol(existingRaw);

  if (!nextHeading) {
    const tail = scanned.slice(matched.index + 1);
    const hasNonEmptyLine = tail.some((line) => line.text.trim() !== "");
    let payload: string;
    if (!hasNonEmptyLine) {
      payload =
        matchedLine.eol === ""
          ? `${eol}${eol}${lines.join(eol)}${eol}`
          : `${eol}${lines.join(eol)}${eol}`;
    } else if (hasTrailingEol(existingRaw)) {
      payload = `${lines.join(eol)}${eol}`;
    } else {
      payload = `${eol}${lines.join(eol)}${eol}`;
    }
    return { kind: "append", payload, content: existingRaw + payload };
  }

  let lastNonEmpty: ScannedLine | null = null;
  for (let index = matched.index + 1; index < nextHeading.index; index += 1) {
    const line = scanned[index]!;
    if (line.text.trim() !== "") lastNonEmpty = line;
  }
  const inserted =
    lastNonEmpty !== null
      ? `${lines.join(eol)}${eol}`
      : `${eol}${lines.join(eol)}${eol}`;
  const insertAt = lastNonEmpty !== null ? lastNonEmpty.end : matchedLine.end;
  const content =
    existingRaw.slice(0, insertAt) + inserted + existingRaw.slice(insertAt);
  return { kind: "modify", content };
}
