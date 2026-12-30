import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { zipSync, strToU8 } from "fflate";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(rootDir, "versions.json"), "utf8"));

if (manifest.version !== pkg.version) {
  throw new Error(`manifest.json version ${manifest.version} != package.json version ${pkg.version}`);
}
if (versions[manifest.version] !== manifest.minAppVersion) {
  throw new Error(`versions.json entry for ${manifest.version} must equal minAppVersion ${manifest.minAppVersion}`);
}
if (!fs.existsSync(path.join(rootDir, "main.js"))) {
  throw new Error("main.js is missing. Run npm run build first.");
}

function crlfUtf8(text) {
  return `${text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n/g, "\r\n")}`;
}

function packageReadme(text) {
  return text
    .replace(/\[AGENTS\.md\]\(AGENTS\.md\)/g, "`AGENTS.md`（仅工作区，不随安装包分发）")
    .replace(/\[([^\]]+)\]\(release\/[^)]+\)/g, "`$1`（位于发布包）");
}

const releaseDir = path.join(rootDir, "release");
const pluginDir = path.join(releaseDir, manifest.id);
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });
fs.mkdirSync(path.join(pluginDir, "docs"), { recursive: true });

const textFiles = [
  { source: "manifest.json", target: "manifest.json" },
  { source: "main.js", target: "main.js" },
  { source: "styles.css", target: "styles.css" },
  { source: "README.md", target: "README.md", transform: packageReadme },
  { source: "README.zh-CN.md", target: "README.zh-CN.md" },
  { source: "LICENSE", target: "LICENSE" },
  { source: "THIRD_PARTY_NOTICES.md", target: "THIRD_PARTY_NOTICES.md" }
];
const zipEntries = {};
for (const file of textFiles) {
  const sourcePath = path.join(rootDir, file.source);
  if (!fs.existsSync(sourcePath)) throw new Error(`Missing package input: ${file.source}`);
  let text = crlfUtf8(fs.readFileSync(sourcePath, "utf8"));
  if (file.transform) text = file.transform(text);
  const targetPath = path.join(pluginDir, file.target);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, text, "utf8");
  zipEntries[`${manifest.id}/${file.target}`] = strToU8(text);
}

const docsDir = path.join(rootDir, "docs");
function walkDocs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) walkDocs(fullPath, out);
    else if (entry.isFile()) out.push(fullPath);
  }
  return out;
}
if (fs.existsSync(docsDir)) {
  for (const sourcePath of walkDocs(docsDir)) {
    const relativePath = path.relative(docsDir, sourcePath).split(path.sep).join("/");
    const targetPath = path.join(pluginDir, "docs", relativePath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const ext = path.extname(sourcePath).toLowerCase();
    if (ext === ".md") {
      const text = crlfUtf8(fs.readFileSync(sourcePath, "utf8"));
      fs.writeFileSync(targetPath, text, "utf8");
      zipEntries[`${manifest.id}/docs/${relativePath}`] = strToU8(text);
    } else if (ext === ".png") {
      const data = fs.readFileSync(sourcePath);
      fs.writeFileSync(targetPath, data);
      zipEntries[`${manifest.id}/docs/${relativePath}`] = new Uint8Array(data);
    }
  }
}

const zipName = `${manifest.id}-${manifest.version}.zip`;
const zipBytes = zipSync(zipEntries, { level: 9 });
const zipPath = path.join(releaseDir, zipName);
fs.writeFileSync(zipPath, zipBytes);

const checksums = [
  { name: zipName, data: zipBytes },
  { name: `${manifest.id}/manifest.json`, data: fs.readFileSync(path.join(pluginDir, "manifest.json")) },
  { name: `${manifest.id}/main.js`, data: fs.readFileSync(path.join(pluginDir, "main.js")) },
  { name: `${manifest.id}/styles.css`, data: fs.readFileSync(path.join(pluginDir, "styles.css")) }
];
const lines = checksums.map(({ name, data }) => {
  const digest = crypto.createHash("sha256").update(data).digest("hex");
  return `${digest}  ${name}`;
});
fs.writeFileSync(path.join(releaseDir, "SHA256SUMS.txt"), `${lines.join("\r\n")}\r\n`, "utf8");

const sizes = Object.entries(zipEntries)
  .map(([name, data]) => ({ entry: name, bytes: data.length }))
  .sort((a, b) => a.entry.localeCompare(b.entry));
console.log(`Packaged ${manifest.id} v${manifest.version}`);
for (const size of sizes) console.log(`  ${String(size.bytes).padStart(8)}  ${size.entry}`);
console.log(`  ${String(zipBytes.length).padStart(8)}  release/${zipName}`);
