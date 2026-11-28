import { afterEach, describe, expect, it, vi } from "vitest";

const API_KEY = "secret-key-123";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

import * as SecureStore from "expo-secure-store";
import {
  deleteHuginnApiKey,
  HuginnKeyStoreError,
  loadHuginnApiKey,
  saveHuginnApiKey,
} from "./key-store";

function spyConsole() {
  return (["log", "info", "warn", "error", "debug"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
}

function loggedText(spies: ReturnType<typeof spyConsole>): string {
  return JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
}

describe("Huginn key store", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves the trimmed key in the secure store and reads it back", async () => {
    vi.mocked(SecureStore.getItemAsync).mockResolvedValue(` ${API_KEY} `);
    await saveHuginnApiKey(` ${API_KEY}\n`);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("paseo-huginn.api-key", API_KEY);
    await expect(loadHuginnApiKey()).resolves.toBe(API_KEY);
  });

  it("reads an empty or missing entry as no key", async () => {
    vi.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
    await expect(loadHuginnApiKey()).resolves.toBeNull();
    vi.mocked(SecureStore.getItemAsync).mockResolvedValue("  ");
    await expect(loadHuginnApiKey()).resolves.toBeNull();
  });

  it("never logs or rethrows the key when the secure store fails", async () => {
    const spies = spyConsole();
    const leak = new Error(`native failure for ${API_KEY}`);
    vi.mocked(SecureStore.getItemAsync).mockRejectedValue(leak);
    vi.mocked(SecureStore.setItemAsync).mockRejectedValue(leak);
    vi.mocked(SecureStore.deleteItemAsync).mockRejectedValue(leak);

    await expect(loadHuginnApiKey()).resolves.toBeNull();
    const saveError = await saveHuginnApiKey(API_KEY).catch((error: unknown) => error);
    const deleteError = await deleteHuginnApiKey().catch((error: unknown) => error);

    expect(saveError).toBeInstanceOf(HuginnKeyStoreError);
    expect(deleteError).toBeInstanceOf(HuginnKeyStoreError);
    for (const error of [saveError, deleteError]) {
      expect(String(error)).not.toContain(API_KEY);
      expect(error).not.toHaveProperty("cause");
    }
    expect(loggedText(spies)).not.toContain(API_KEY);
  });
});
