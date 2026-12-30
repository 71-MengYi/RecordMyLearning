import type { App } from "obsidian";

const API_KEY_SECRET_ID = "record-my-learning-api-key";

/**
 * Stores the AI API key in Obsidian's SecretStorage. Obsidian 1.11.5 and
 * later encrypt secrets on disk; the key never enters data.json, the local
 * plugin folder, or vault sync.
 */
export class ApiKeyStore {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  usesSystemStorage(): boolean {
    return true;
  }

  describeStorage(): string {
    return "API Key 保存在 Obsidian 的密钥存储（系统钥匙串）中，不写入 data.json，也不会随仓库同步。";
  }

  async get(): Promise<string> {
    try {
      return this.app.secretStorage.getSecret(API_KEY_SECRET_ID) ?? "";
    } catch {
      return "";
    }
  }

  async set(value: string): Promise<void> {
    this.app.secretStorage.setSecret(API_KEY_SECRET_ID, value);
  }
}
