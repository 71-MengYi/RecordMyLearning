import type { App } from "obsidian";
import type { LocalStore } from "./core/local-store";

const API_KEY_SECRET_ID = "record-my-learning-api-key";

interface SecretStorageLike {
  getSecret(id: string): string | null;
  setSecret(id: string, value: string): void;
}

/**
 * Stores the AI API key outside `data.json`.
 *
 * Obsidian 1.11.4+ exposes system-backed SecretStorage. Older versions fall
 * back to a file inside the non-synced local subfolder
 * (`.obsidian/plugins/record-my-learning/local/secrets.json`).
 */
export class ApiKeyStore {
  private readonly app: App;
  private readonly store: LocalStore;

  constructor(app: App, store: LocalStore) {
    this.app = app;
    this.store = store;
  }

  private secretStorage(): SecretStorageLike | null {
    const candidate = (
      this.app as unknown as {
        secretStorage?: Partial<SecretStorageLike>;
      }
    ).secretStorage;
    if (
      candidate &&
      typeof candidate.getSecret === "function" &&
      typeof candidate.setSecret === "function"
    ) {
      return candidate as SecretStorageLike;
    }
    return null;
  }

  usesSystemStorage(): boolean {
    return this.secretStorage() !== null;
  }

  describeStorage(): string {
    if (this.usesSystemStorage()) {
      return "API Key 保存在 Obsidian 的密钥存储（系统钥匙串）中，不写入 data.json，也不会随仓库同步。";
    }
    return "当前 Obsidian 版本不支持 SecretStorage，API Key 保存在本地隐藏目录的 secrets.json 中；该文件不会被 Obsidian Sync 同步。";
  }

  async get(): Promise<string> {
    const storage = this.secretStorage();
    if (storage) {
      try {
        return storage.getSecret(API_KEY_SECRET_ID) ?? "";
      } catch {
        return "";
      }
    }
    return (await this.store.loadSecrets()).apiKey ?? "";
  }

  async set(value: string): Promise<void> {
    const storage = this.secretStorage();
    if (storage) {
      storage.setSecret(API_KEY_SECRET_ID, value);
      return;
    }
    await this.store.saveSecrets({ apiKey: value });
  }
}
