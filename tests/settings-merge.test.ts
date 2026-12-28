import { describe, expect, it } from "vitest";
import {
  applySettingsInPlace,
  cloneSettings,
  mergeExternalSettings,
  settingsEqual
} from "../src/settings-merge";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type LedgerSettings
} from "../src/settings-model";

function make(overrides: Partial<LedgerSettings> = {}): LedgerSettings {
  return {
    ...DEFAULT_SETTINGS,
    excludedFolders: [...DEFAULT_SETTINGS.excludedFolders],
    includedExtensions: [...DEFAULT_SETTINGS.includedExtensions],
    excludedExtensions: [...DEFAULT_SETTINGS.excludedExtensions],
    ...overrides
  };
}

describe("external settings three-way merge (D5)", () => {
  it("adopts remote values when there are no local edits", () => {
    const baseline = make();
    const remote = make({
      destinationRoot: "同步/记录",
      aiModel: "remote-model",
      showAiSummary: true
    });
    const merged = mergeExternalSettings(baseline, baseline, remote);
    expect(merged).toEqual(remote);
    expect(merged).not.toBe(remote);
    expect(merged.excludedFolders).not.toBe(remote.excludedFolders);
  });

  it("keeps locally edited keys while adopting untouched remote keys", () => {
    const baseline = make();
    const current = cloneSettings(baseline);
    current.aiModel = "local-model";
    current.excludedFolders = ["草稿"];
    const remote = make({
      destinationRoot: "同步/记录",
      aiModel: "remote-model",
      showAiSummary: true,
      autoCommitHours: 0.5,
      excludedFolders: ["归档"]
    });
    const merged = mergeExternalSettings(baseline, current, remote);
    expect(merged.aiModel).toBe("local-model");
    expect(merged.excludedFolders).toEqual(["草稿"]);
    expect(merged.destinationRoot).toBe("同步/记录");
    expect(merged.showAiSummary).toBe(true);
    expect(merged.autoCommitHours).toBe(0.5);
    expect(merged.excludedFolders).not.toBe(current.excludedFolders);
  });

  it("keeps an explicit local showAiSummary toggle over a remote value", () => {
    const baseline = make({ showAiSummary: true });
    const current = cloneSettings(baseline);
    current.showAiSummary = false;
    const merged = mergeExternalSettings(baseline, current, baseline);
    expect(merged.showAiSummary).toBe(false);
  });

  it("adopts an explicit remote showAiSummary true or false when untouched", () => {
    const baseline = make({ showAiSummary: true });
    const remoteFalse = make({ showAiSummary: false });
    expect(
      mergeExternalSettings(baseline, cloneSettings(baseline), remoteFalse).showAiSummary
    ).toBe(false);
    const remoteTrue = make({ showAiSummary: true });
    expect(
      mergeExternalSettings(make(), cloneSettings(make()), remoteTrue).showAiSummary
    ).toBe(true);
  });

  it("keeps locally cleared autoCommitHours null", () => {
    const baseline = make({ autoCommitHours: 2 });
    const current = cloneSettings(baseline);
    current.autoCommitHours = null;
    const remote = make({ autoCommitHours: 6, destinationRoot: "远端" });
    const merged = mergeExternalSettings(baseline, current, remote);
    expect(merged.autoCommitHours).toBeNull();
    expect(merged.destinationRoot).toBe("远端");
  });

  it("merges included/excluded extension arrays with local edits winning", () => {
    const baseline = make();
    const current = cloneSettings(baseline);
    current.includedExtensions = [".md", ".canvas"];
    const remote = make({
      includedExtensions: [".md", ".txt"],
      excludedExtensions: [".png"]
    });
    const merged = mergeExternalSettings(baseline, current, remote);
    expect(merged.includedExtensions).toEqual([".md", ".canvas"]);
    expect(merged.excludedExtensions).toEqual([".png"]);
    expect(merged.includedExtensions).not.toBe(current.includedExtensions);
    expect(merged.excludedExtensions).not.toBe(remote.excludedExtensions);

    const localExcluded = cloneSettings(baseline);
    localExcluded.excludedExtensions = [".pdf"];
    const mergedExcluded = mergeExternalSettings(baseline, localExcluded, remote);
    expect(mergedExcluded.includedExtensions).toEqual([".md", ".txt"]);
    expect(mergedExcluded.excludedExtensions).toEqual([".pdf"]);
  });

  it("applies merged fields in place and keeps object identity", () => {
    const target = make();
    const source = make({
      destinationRoot: "新目录",
      excludedFolders: ["a"],
      includedExtensions: [".md", ".canvas"],
      excludedExtensions: [".png"]
    });
    const originalRef = target;
    applySettingsInPlace(target, source);
    expect(target).toBe(originalRef);
    expect(settingsEqual(target, source)).toBe(true);
    target.excludedFolders.push("b");
    expect(source.excludedFolders).toEqual(["a"]);
    target.includedExtensions.push(".txt");
    target.excludedExtensions.push(".pdf");
    expect(source.includedExtensions).toEqual([".md", ".canvas"]);
    expect(source.excludedExtensions).toEqual([".png"]);
  });

  it("does not mutate baseline, current or remote inputs", () => {
    const baseline = make();
    const current = cloneSettings(baseline);
    current.aiBaseUrl = "http://localhost:11434/v1";
    const remote = normalizeSettings({
      ...baseline,
      destinationRoot: "remote",
      excludedFolders: ["x"]
    });
    const before = JSON.stringify({ baseline, current, remote });
    const merged = mergeExternalSettings(baseline, current, remote);
    merged.excludedFolders.push("mutated");
    merged.includedExtensions.push(".mutated");
    merged.excludedExtensions.push(".mutated");
    merged.aiModel = "mutated";
    expect(JSON.stringify({ baseline, current, remote })).toBe(before);
  });

  it("settingsEqual distinguishes every field", () => {
    const base = make();
    expect(settingsEqual(base, cloneSettings(base))).toBe(true);
    const mutations: Array<Partial<LedgerSettings>> = [
      { destinationRoot: "x" },
      { autoCommitHours: 1 },
      { excludedFolders: ["x"] },
      { includedExtensions: [".canvas"] },
      { excludedExtensions: [".png"] },
      { showWordCount: false },
      { showRatioBar: false },
      { showAiSummary: true },
      { aiBaseUrl: "http://localhost/v1" },
      { aiModel: "m" },
      { aiTimeoutSec: 99 },
      { onboardingDismissed: true }
    ];
    for (const mutation of mutations) {
      expect(settingsEqual(base, make(mutation))).toBe(false);
    }
  });

  it("ignores the removed legacy pathTemplate field when normalizing, cloning and merging", () => {
    const legacyRaw = {
      ...DEFAULT_SETTINGS,
      destinationRoot: "旧目录",
      pathTemplate: "YYYY/YYYY-MM/YYYY-MM-DD"
    };
    const normalized = normalizeSettings(legacyRaw);
    expect(normalized.destinationRoot).toBe("旧目录");
    expect("pathTemplate" in normalized).toBe(false);
    expect(Object.keys(normalized)).toEqual(Object.keys(DEFAULT_SETTINGS));

    const baseline = make();
    const current = cloneSettings(baseline);
    const remote = normalizeSettings({
      ...baseline,
      destinationRoot: "同步/目录",
      pathTemplate: "YYYY"
    });
    const merged = mergeExternalSettings(baseline, current, remote);
    expect(merged.destinationRoot).toBe("同步/目录");
    expect("pathTemplate" in merged).toBe(false);
    expect(Object.keys(cloneSettings(merged))).toEqual(Object.keys(DEFAULT_SETTINGS));

    const target = make();
    applySettingsInPlace(target, merged);
    expect(target).toEqual(merged);
    expect("pathTemplate" in target).toBe(false);
  });
});
