import { renderStoredRecordLine } from "./render";
import type { RecordStoreDocument, StoredRecord } from "./record-store";

/**
 * Renders one monthly store to the legacy Markdown record format:
 * `## YYYY-MM-DD`, blank line, then one single-line record per change.
 */
export function renderStoredMonthMarkdown(
  _month: string,
  records: readonly StoredRecord[]
): string {
  if (records.length === 0) return "";
  const byDay = new Map<string, StoredRecord[]>();
  for (const record of records) {
    const bucket = byDay.get(record.dayKey);
    if (bucket) bucket.push(record);
    else byDay.set(record.dayKey, [record]);
  }
  const days = [...byDay.keys()].sort((a, b) => a.localeCompare(b));
  const blocks = days.map((dayKey) => {
    const lines = (byDay.get(dayKey) ?? []).map(renderStoredRecordLine);
    return `## ${dayKey}\n\n${lines.join("\n")}\n`;
  });
  return blocks.join("\n");
}

export interface ExportedMarkdownMonth {
  month: string;
  fileName: string;
  content: string;
}

/**
 * Escapes square brackets so exported Markdown written inside the vault never
 * creates Obsidian wikilinks or Markdown links. Reading view still shows the
 * original `[[note]]` text.
 */
export function escapeMarkdownLinksForVault(markdown: string): string {
  return markdown.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

export function buildExportMarkdownFiles(
  documents: readonly RecordStoreDocument[]
): ExportedMarkdownMonth[] {
  return documents
    .slice()
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((doc) => ({
      month: doc.month,
      fileName: `${doc.month}.md`,
      content: escapeMarkdownLinksForVault(renderStoredMonthMarkdown(doc.month, doc.records))
    }));
}
