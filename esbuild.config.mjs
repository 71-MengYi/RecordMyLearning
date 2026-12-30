import esbuild from "esbuild";
import fs from "node:fs";
import process from "node:process";
import { builtinModules } from "node:module";

const prod = process.argv[2] === "production";
const noticesPath = new URL("./THIRD_PARTY_NOTICES.md", import.meta.url);
const notices = fs
  .readFileSync(noticesPath, "utf8")
  .replace(/^\uFEFF/, "")
  .replace(/\r\n?/g, "\n")
  .trimEnd()
  .split("\n")
  .map((line) => ` * ${line}`)
  .join("\n");

const banner = `/*
 * record-my-learning v2.0.0
 * Local-first note change tracking for Obsidian.
 * Source: https://github.com/71-MengYi/RecordMyLearning
 * Built from TypeScript source in src/.
 *
 * Bundled third-party notices:
${notices}
 */`;

const context = await esbuild.context({
  banner: { js: banner },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtinModules
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  minify: prod,
  legalComments: "none"
});

if (prod) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
