import { computePercentages, type Percentages } from "../core/render";
import type { DiffStats } from "../core/types";

/**
 * Renders the three-segment change ratio bar with DOM APIs. The same markup
 * is produced as a string by `renderRatioBar()` for Markdown export; this
 * helper avoids assigning HTML strings in plugin views and settings.
 */
export function renderRatioBarElement(
  parent: HTMLElement,
  stats: DiffStats,
  percentages: Percentages = computePercentages(stats)
): HTMLElement {
  const label = `改写 ${percentages.modified.toFixed(1)}%，新增 ${percentages.added.toFixed(1)}%，删除 ${percentages.removed.toFixed(1)}%`;
  const bar = parent.createSpan({
    cls: "ncl-ratio-bar",
    attr: { role: "img", "aria-label": label }
  });
  const segments: Array<[keyof Percentages, string]> = [
    ["modified", "ncl-ratio-modified"],
    ["added", "ncl-ratio-added"],
    ["removed", "ncl-ratio-removed"]
  ];
  for (const [key, className] of segments) {
    if (percentages[key] <= 0) continue;
    const segment = bar.createSpan({ cls: `ncl-ratio-seg ${className}` });
    segment.style.width = `${percentages[key].toFixed(1)}%`;
  }
  return bar;
}
