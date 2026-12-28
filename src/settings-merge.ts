import type { LedgerSettings } from "./settings-model";

/**
 * Pure helpers for D5 external settings reloads (Obsidian Sync writes
 * data.json on disk and Obsidian calls `onExternalSettingsChange`).
 *
 * They perform a key-level three-way merge: keys the user changed locally
 * since the last persisted snapshot win, every other key adopts the synced
 * value. Nothing here writes files, touches secrets or depends on Obsidian.
 */

export function cloneSettings(settings: LedgerSettings): LedgerSettings {
  return {
    ...settings,
    excludedFolders: [...settings.excludedFolders],
    includedExtensions: [...settings.includedExtensions],
    excludedExtensions: [...settings.excludedExtensions]
  };
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function settingsEqual(a: LedgerSettings, b: LedgerSettings): boolean {
  return (
    a.destinationRoot === b.destinationRoot &&
    a.autoCommitHours === b.autoCommitHours &&
    stringArraysEqual(a.excludedFolders, b.excludedFolders) &&
    stringArraysEqual(a.includedExtensions, b.includedExtensions) &&
    stringArraysEqual(a.excludedExtensions, b.excludedExtensions) &&
    a.showWordCount === b.showWordCount &&
    a.showRatioBar === b.showRatioBar &&
    a.showAiSummary === b.showAiSummary &&
    a.aiBaseUrl === b.aiBaseUrl &&
    a.aiModel === b.aiModel &&
    a.aiTimeoutSec === b.aiTimeoutSec &&
    a.onboardingDismissed === b.onboardingDismissed
  );
}

/**
 * Copies every known field into the existing settings object. The plugin's
 * settings tab captures this object in its input closures, so keeping object
 * identity lets in-progress edits continue to target the live settings.
 */
export function applySettingsInPlace(target: LedgerSettings, source: LedgerSettings): void {
  target.destinationRoot = source.destinationRoot;
  target.autoCommitHours = source.autoCommitHours;
  target.excludedFolders = [...source.excludedFolders];
  target.includedExtensions = [...source.includedExtensions];
  target.excludedExtensions = [...source.excludedExtensions];
  target.showWordCount = source.showWordCount;
  target.showRatioBar = source.showRatioBar;
  target.showAiSummary = source.showAiSummary;
  target.aiBaseUrl = source.aiBaseUrl;
  target.aiModel = source.aiModel;
  target.aiTimeoutSec = source.aiTimeoutSec;
  target.onboardingDismissed = source.onboardingDismissed;
}

/**
 * Three-way merge: locally edited keys (current differs from baseline) are
 * kept; all remaining keys come from the externally synced settings.
 */
export function mergeExternalSettings(
  baseline: LedgerSettings,
  current: LedgerSettings,
  remote: LedgerSettings
): LedgerSettings {
  const merged = cloneSettings(remote);
  if (current.destinationRoot !== baseline.destinationRoot) {
    merged.destinationRoot = current.destinationRoot;
  }
  if (current.autoCommitHours !== baseline.autoCommitHours) {
    merged.autoCommitHours = current.autoCommitHours;
  }
  if (!stringArraysEqual(current.excludedFolders, baseline.excludedFolders)) {
    merged.excludedFolders = [...current.excludedFolders];
  }
  if (!stringArraysEqual(current.includedExtensions, baseline.includedExtensions)) {
    merged.includedExtensions = [...current.includedExtensions];
  }
  if (!stringArraysEqual(current.excludedExtensions, baseline.excludedExtensions)) {
    merged.excludedExtensions = [...current.excludedExtensions];
  }
  if (current.showWordCount !== baseline.showWordCount) {
    merged.showWordCount = current.showWordCount;
  }
  if (current.showRatioBar !== baseline.showRatioBar) {
    merged.showRatioBar = current.showRatioBar;
  }
  if (current.showAiSummary !== baseline.showAiSummary) {
    merged.showAiSummary = current.showAiSummary;
  }
  if (current.aiBaseUrl !== baseline.aiBaseUrl) {
    merged.aiBaseUrl = current.aiBaseUrl;
  }
  if (current.aiModel !== baseline.aiModel) {
    merged.aiModel = current.aiModel;
  }
  if (current.aiTimeoutSec !== baseline.aiTimeoutSec) {
    merged.aiTimeoutSec = current.aiTimeoutSec;
  }
  if (current.onboardingDismissed !== baseline.onboardingDismissed) {
    merged.onboardingDismissed = current.onboardingDismissed;
  }
  return merged;
}
