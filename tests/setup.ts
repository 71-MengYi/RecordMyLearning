// Pure core modules target the Obsidian renderer, where `window` is always
// available. Vitest runs in a Node environment, so expose the global timers
// under `window` for pop-out-window-safe timer calls.
if (typeof globalThis.window === "undefined") {
  Object.defineProperty(globalThis, "window", {
    value: globalThis,
    configurable: true
  });
}
