import { TFile, TFolder, type App } from "obsidian";
import { createScopeVaultSnapshot, type ScopeVaultEntry, type ScopeVaultSnapshot } from "./core/scope";
import { normalizeVaultPath } from "./core/paths";

const HIDDEN_ROOT_NAMES = new Set([".obsidian", ".trash"]);

/**
 * Reads the vault file/folder listing for the scope selector. This is a pure
 * snapshot of the vault structure; persisted extension selections are merged
 * later by buildExtensionScopeEntries.
 */
export function collectScopeVaultSnapshot(
  app: App,
  knownExtensions: readonly string[] = []
): ScopeVaultSnapshot {
  const entries: ScopeVaultEntry[] = [];
  for (const abstract of app.vault.getAllLoadedFiles()) {
    if (!(abstract instanceof TFile) && !(abstract instanceof TFolder)) continue;
    const path = normalizeVaultPath(abstract.path);
    if (!path) continue;
    const firstSegment = path.split("/")[0] ?? "";
    if (HIDDEN_ROOT_NAMES.has(firstSegment)) continue;
    entries.push({
      path,
      kind: abstract instanceof TFolder ? "folder" : "file"
    });
  }
  return createScopeVaultSnapshot(entries, knownExtensions);
}
