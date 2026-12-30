import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultFiles = [
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "manifest.json",
  "versions.json",
  "esbuild.config.mjs",
  "vitest.config.ts",
  ".gitignore",
  "styles.css",
  "README.md",
  "README.zh-CN.md",
  "CHANGELOG.md",
  "THIRD_PARTY_NOTICES.md",
  "AGENTS.md",
  "LICENSE",
  "main.js",
  "eslint.config.mjs",
  ".github",
  "src",
  "tests",
  "scripts",
  "docs",
  "memory",
  ".agents"
];
const args = process.argv.slice(2);
const inputs = (args.length > 0 ? args : defaultFiles).map((entry) => path.resolve(rootDir, entry));
const textExtensions = new Set([
  ".ts",
  ".mjs",
  ".js",
  ".json",
  ".css",
  ".md",
  ".txt",
  ".yml",
  ".yaml",
  ".html",
  ".py"
]);

let converted = 0;
let visited = 0;
function processFile(filePath) {
  const base = path.basename(filePath);
  if (base === ".gitignore" || base === "LICENSE") {
    // extensionless text files we still normalize
  } else if (!textExtensions.has(path.extname(filePath).toLowerCase())) {
    return;
  }
  if (filePath.endsWith(".png") || filePath.endsWith(".zip")) return;
  const buffer = fs.readFileSync(filePath);
  if (buffer.includes(0)) return; // never touch binary files
  let text = buffer.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const normalized = `${text.replace(/\r\n?/g, "\n").replace(/\n/g, "\r\n")}`;
  visited += 1;
  if (buffer.toString("utf8") !== normalized) {
    fs.writeFileSync(filePath, normalized, "utf8");
    converted += 1;
  }
}
function walk(target) {
  if (!fs.existsSync(target)) return;
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(target).sort()) {
      if (
        entry === "node_modules" ||
        entry === ".tmp" ||
        entry === "release" ||
        entry === ".git"
      ) {
        continue;
      }
      walk(path.join(target, entry));
    }
  } else {
    processFile(target);
  }
}
for (const input of inputs) walk(input);
console.log(`UTF-8 (no BOM) + CRLF: checked ${visited} files, converted ${converted}.`);
