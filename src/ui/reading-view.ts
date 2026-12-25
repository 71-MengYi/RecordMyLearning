import type { MarkdownPostProcessorContext, Plugin } from "obsidian";
import {
  RECORD_ITEM_CLASS,
  buildRecordClassNames,
  buildRecordDataAttributes,
  planRecordListMapping,
  type RecordViewMeta
} from "../core/reading-model";

/**
 * Reading-view enhancer (P1-1, conservative presentation-only layer).
 *
 * The post-processor never rewrites, wraps, reorders or removes existing
 * content. It only adds `ncl-record-*` classes and `data-ncl-*` attributes to
 * list items whose source lines were matched one-to-one against the section
 * text returned by Obsidian's official `getSectionInfo` API. When section info
 * is missing, the source has no NCL records, the section contains any list-like
 * construct that cannot be aligned, or the rendered item count differs from the
 * source record count, the element is left completely untouched.
 *
 * Reading view strips `%% ncl:... %%` comments from the DOM, so the visible DOM
 * text is never used to guess a mapping. No event listeners, timers or child
 * components are created; classes and attributes live on the section DOM that
 * Obsidian creates and disposes itself.
 */

const WARN_PREFIX = "[record-my-learning] 阅读视图增强已跳过：";

function collectRenderedListItems(el: HTMLElement): HTMLLIElement[] {
  if (!el || typeof el.querySelectorAll !== "function") return [];
  const descendants = Array.from(el.querySelectorAll<HTMLLIElement>("li"));
  if (typeof el.matches === "function" && el.matches("li")) {
    return [el as HTMLLIElement, ...descendants];
  }
  return descendants;
}

function applyRecordMarkers(el: HTMLElement, ctx: MarkdownPostProcessorContext): boolean {
  const items = collectRenderedListItems(el);
  if (items.length === 0) return false;
  // Idempotent: a fully processed element needs no further work.
  if (items.every((item) => item.classList.contains(RECORD_ITEM_CLASS))) return false;
  if (!ctx || typeof ctx.getSectionInfo !== "function") return false;

  const section = ctx.getSectionInfo(el);
  if (!section || typeof section.text !== "string") return false;
  if (!section.text.includes("%% ncl:")) return false;

  const mapping = planRecordListMapping(section.text, items.length);
  if (!mapping) return false;

  // Validate every target before the first DOM mutation so a failure can never
  // leave a half-enhanced section behind.
  const targets: Array<{ item: HTMLLIElement; meta: RecordViewMeta }> = [];
  for (const entry of mapping) {
    const item = items[entry.itemIndex];
    if (!item) return false;
    targets.push({ item, meta: entry.meta });
  }

  for (const target of targets) {
    for (const className of buildRecordClassNames(target.meta)) {
      target.item.classList.add(className);
    }
    const attributes = buildRecordDataAttributes(target.meta);
    for (const name of Object.keys(attributes)) {
      const value = attributes[name];
      if (value !== undefined) target.item.setAttribute(name, value);
    }
  }
  return true;
}

/**
 * Pure DOM entry point kept exported for debugging in an isolated vault.
 * Never throws; returns true only when at least one list item was newly marked.
 */
export function enhanceReadingElement(
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext
): boolean {
  try {
    return applyRecordMarkers(el, ctx);
  } catch (error) {
    console.warn(WARN_PREFIX, error);
    return false;
  }
}

/**
 * Registers the reading-view post-processor. Wave 2 `main.onload` should call
 * `registerReadingEnhancer(this)` exactly once. Registration is owned by the
 * plugin and removed automatically on unload.
 */
export function registerReadingEnhancer(plugin: Plugin): void {
  plugin.registerMarkdownPostProcessor((el, ctx) => {
    try {
      enhanceReadingElement(el, ctx);
    } catch (error) {
      console.warn(WARN_PREFIX, error);
    }
  });
}
