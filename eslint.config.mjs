import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  // Match the files the Obsidian community directory scanner ignores.
  globalIgnores([
    "node_modules",
    "dist",
    "release",
    ".tmp",
    "coverage",
    "main.js",
    "esbuild.config.mjs",
    "scripts",
    "docs",
    "tests",
    "*.mjs",
    "*.cjs",
    "*.md"
  ]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["eslint.config.*"]
        }
      }
    }
  }
]);
