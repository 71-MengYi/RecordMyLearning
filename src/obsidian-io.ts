import { TFile, normalizePath, requestUrl, type App } from "obsidian";
import type { HttpRequester } from "./core/ai";
import type { VaultIO } from "./core/ledger";

/** Vault adapter wired to Obsidian's vault API so index and open editors stay in sync. */
export function createObsidianVaultIO(app: App): VaultIO {
  return {
    exists: async (path) => app.vault.adapter.exists(normalizePath(path)),
    read: async (path) => app.vault.adapter.read(normalizePath(path)),
    create: async (path, data) => {
      await app.vault.create(normalizePath(path), data);
    },
    modify: async (path, data) => {
      const file = app.vault.getAbstractFileByPath(normalizePath(path));
      if (!(file instanceof TFile)) {
        throw new Error(`目标文件不存在或不是普通文件：${path}`);
      }
      await app.vault.modify(file, data);
    },
    append: async (path, data) => {
      const file = app.vault.getAbstractFileByPath(normalizePath(path));
      if (!(file instanceof TFile)) {
        throw new Error(`目标文件不存在或不是普通文件：${path}`);
      }
      await app.vault.append(file, data);
    },
    createFolder: async (path) => {
      await app.vault.createFolder(normalizePath(path));
    }
  };
}

/** Uses Obsidian's requestUrl to avoid browser CORS restrictions for AI endpoints. */
export const obsidianHttpRequester: HttpRequester = async (request) => {
  const response = await requestUrl({
    url: request.url,
    method: request.method,
    headers: request.headers,
    body: request.body,
    throw: false
  });
  return { status: response.status, text: response.text };
};
