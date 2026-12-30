import { TAbstractFile, TFile, normalizePath, requestUrl, type App } from "obsidian";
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
    readBytes: async (path) => {
      const buffer = await app.vault.adapter.readBinary(normalizePath(path));
      return new Uint8Array(buffer);
    },
    createBytes: async (path, data) => {
      const buffer = data.buffer.slice(
        data.byteOffset,
        data.byteOffset + data.byteLength
      ) as ArrayBuffer;
      await app.vault.createBinary(normalizePath(path), buffer);
    },
    modifyBytes: async (path, data) => {
      const file = app.vault.getAbstractFileByPath(normalizePath(path));
      if (!(file instanceof TFile)) {
        throw new Error(`目标文件不存在或不是普通文件：${path}`);
      }
      const buffer = data.buffer.slice(
        data.byteOffset,
        data.byteOffset + data.byteLength
      ) as ArrayBuffer;
      await app.vault.modifyBinary(file, buffer);
    },
    rename: async (oldPath, newPath) => {
      const file = app.vault.getAbstractFileByPath(normalizePath(oldPath));
      if (!(file instanceof TAbstractFile)) {
        throw new Error(`源文件不存在：${oldPath}`);
      }
      await app.vault.rename(file, normalizePath(newPath));
    },
    list: async (path) => {
      const listing = await app.vault.adapter.list(normalizePath(path));
      return { files: listing.files, folders: listing.folders };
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
