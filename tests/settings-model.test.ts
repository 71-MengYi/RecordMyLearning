import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  styleOptionsFromSettings,
  type LedgerSettings
} from "../src/settings-model";

/** Shape written by v1.2.0: every field except the two new ones. */
const OLD_V1_2_0_DATA = {
  destinationRoot: "记录",
  pathTemplate: "YYYY/YYYY-MM/YYYY-MM-DD",
  autoCommitHours: 2,
  excludedFolders: ["模板"],
  showWordCount: false,
  showRatioBar: true,
  showAiSummary: true,
  aiBaseUrl: "https://api.example.com/v1",
  aiModel: "example-model",
  aiTimeoutSec: 30
};

describe("D2 defaults and fresh installs", () => {
  it("defaults AI summaries to off and keeps the onboarding card visible", () => {
    expect(DEFAULT_SETTINGS.showAiSummary).toBe(false);
    expect(DEFAULT_SETTINGS.onboardingDismissed).toBe(false);
  });

  it("keeps every other default value unchanged", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      destinationRoot: "变更记录",
      pathTemplate: "YYYY/YYYY-MM/YYYY-MM-DD",
      autoCommitHours: null,
      excludedFolders: [],
      showWordCount: true,
      showRatioBar: true,
      showAiSummary: false,
      aiBaseUrl: "",
      aiModel: "",
      aiTimeoutSec: 20,
      onboardingDismissed: false
    });
  });

  it("normalizes null, undefined, empty and non-object input as a fresh install", () => {
    for (const raw of [null, undefined, {}, [], "", 0, false]) {
      const settings = normalizeSettings(raw);
      expect(settings).toEqual(DEFAULT_SETTINGS);
      expect(settings.showAiSummary).toBe(false);
      expect(settings.onboardingDismissed).toBe(false);
    }
  });
});

describe("onboarding normalization for existing installs", () => {
  it("treats an old v1.2.0 data.json as upgraded and never re-prompts onboarding", () => {
    const settings = normalizeSettings(OLD_V1_2_0_DATA);
    expect(settings.onboardingDismissed).toBe(true);
    // Every saved value, including the old default showAiSummary: true, survives.
    expect(settings).toEqual({ ...OLD_V1_2_0_DATA, onboardingDismissed: true });
  });

  it("keeps an explicitly saved showAiSummary: false while marking the install as upgraded", () => {
    const settings = normalizeSettings({ ...OLD_V1_2_0_DATA, showAiSummary: false });
    expect(settings.showAiSummary).toBe(false);
    expect(settings.onboardingDismissed).toBe(true);
  });

  it("treats any object with at least one existing key as an existing install", () => {
    expect(normalizeSettings({ destinationRoot: "记录" })).toMatchObject({
      destinationRoot: "记录",
      showAiSummary: false,
      onboardingDismissed: true
    });
    expect(
      normalizeSettings({ aiBaseUrl: "https://api.example.com/v1", aiModel: "m" })
    ).toMatchObject({ showAiSummary: false, onboardingDismissed: true });
    // Unknown/future keys still prove a data.json already exists.
    expect(normalizeSettings({ someLegacyKey: 1 })).toMatchObject({
      showAiSummary: false,
      onboardingDismissed: true
    });
    expect(
      normalizeSettings({ onboardingDismissed: undefined, destinationRoot: "记录" })
    ).toMatchObject({ onboardingDismissed: true });
  });

  it("preserves explicit boolean onboardingDismissed values on fresh and existing data", () => {
    expect(normalizeSettings({ onboardingDismissed: false }).onboardingDismissed).toBe(false);
    expect(normalizeSettings({ onboardingDismissed: true }).onboardingDismissed).toBe(true);
    expect(
      normalizeSettings({ onboardingDismissed: false, destinationRoot: "记录" }).onboardingDismissed
    ).toBe(false);
    expect(
      normalizeSettings({ ...OLD_V1_2_0_DATA, onboardingDismissed: false }).onboardingDismissed
    ).toBe(false);
    expect(
      normalizeSettings({ ...OLD_V1_2_0_DATA, onboardingDismissed: true }).onboardingDismissed
    ).toBe(true);
  });

  it("preserves explicit showAiSummary true/false and only falls back to false when missing or invalid", () => {
    expect(normalizeSettings({ showAiSummary: true }).showAiSummary).toBe(true);
    expect(normalizeSettings({ showAiSummary: false }).showAiSummary).toBe(false);
    expect(
      normalizeSettings({
        showAiSummary: true,
        onboardingDismissed: false
      })
    ).toMatchObject({ showAiSummary: true, onboardingDismissed: false });
    expect(
      normalizeSettings({
        showAiSummary: false,
        onboardingDismissed: true
      })
    ).toMatchObject({ showAiSummary: false, onboardingDismissed: true });
    for (const invalid of ["yes", "true", 1, 0, null, undefined]) {
      expect(normalizeSettings({ showAiSummary: invalid }).showAiSummary).toBe(false);
      expect(normalizeSettings({ showAiSummary: invalid }).onboardingDismissed).toBe(true);
    }
  });

  it("falls back conservatively when onboardingDismissed is present but not a boolean", () => {
    expect(normalizeSettings({ onboardingDismissed: "yes" }).onboardingDismissed).toBe(true);
    expect(
      normalizeSettings({ onboardingDismissed: "no", destinationRoot: "记录" }).onboardingDismissed
    ).toBe(true);
  });

  it("is idempotent across fresh, upgraded and explicitly dismissed settings", () => {
    const inputs: unknown[] = [
      null,
      {},
      OLD_V1_2_0_DATA,
      { showAiSummary: true },
      { onboardingDismissed: false },
      { onboardingDismissed: false, destinationRoot: "记录" }
    ];
    for (const raw of inputs) {
      const once = normalizeSettings(raw);
      expect(normalizeSettings(once)).toEqual(once);
    }
  });

  it("exposes onboardingDismissed as part of the typed LedgerSettings shape", () => {
    const settings: LedgerSettings = { ...OLD_V1_2_0_DATA, onboardingDismissed: false };
    expect(normalizeSettings(settings)).toMatchObject({
      destinationRoot: "记录",
      showAiSummary: true,
      onboardingDismissed: false
    });
    expect(settings.onboardingDismissed).toBe(false);
  });
});

describe("existing normalization behaviour stays intact", () => {
  it("trims strings and clamps invalid hours and timeout like before", () => {
    const settings = normalizeSettings({
      destinationRoot: " 记录 ",
      pathTemplate: " YYYY ",
      autoCommitHours: -2,
      excludedFolders: "模板/\n草稿，模板",
      aiBaseUrl: " https://api.example.com/v1 ",
      aiModel: " model ",
      aiTimeoutSec: 999
    });
    expect(settings.destinationRoot).toBe("记录");
    expect(settings.pathTemplate).toBe("YYYY");
    expect(settings.autoCommitHours).toBeNull();
    expect(settings.excludedFolders).toEqual(["模板", "草稿"]);
    expect(settings.aiBaseUrl).toBe("https://api.example.com/v1");
    expect(settings.aiModel).toBe("model");
    expect(settings.aiTimeoutSec).toBe(120);

    const low = normalizeSettings({ aiTimeoutSec: 1, autoCommitHours: 0.5 });
    expect(low.aiTimeoutSec).toBe(3);
    expect(low.autoCommitHours).toBe(0.5);
    const high = normalizeSettings({ aiTimeoutSec: 45.6, autoCommitHours: 10_000 });
    expect(high.aiTimeoutSec).toBe(46);
    expect(high.autoCommitHours).toBeNull();
  });

  it("derives style options from the style toggles only", () => {
    expect(styleOptionsFromSettings({ ...DEFAULT_SETTINGS, showWordCount: false })).toEqual({
      showWordCount: false,
      showRatioBar: true
    });
    expect(
      styleOptionsFromSettings({
        ...DEFAULT_SETTINGS,
        showRatioBar: false,
        onboardingDismissed: true
      })
    ).toEqual({ showWordCount: true, showRatioBar: false });
  });
});
