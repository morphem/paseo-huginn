import * as SecureStore from "expo-secure-store";

// The Huginn API key lives only in the secure store (Android Keystore, iOS Keychain). Callers
// hold it in memory for one request. Logs here are fixed strings: an error from the native
// module is never logged, so no message can carry the key.

const KEY_NAME = "paseo-huginn.api-key";

export async function loadHuginnApiKey(): Promise<string | null> {
  try {
    const value = await SecureStore.getItemAsync(KEY_NAME);
    return value && value.trim() ? value.trim() : null;
  } catch {
    // An unreadable entry (for example after a backup restore to another device) is no key.
    console.warn("[huginn] The API key could not be read from the secure store.");
    return null;
  }
}

export class HuginnKeyStoreError extends Error {
  constructor(operation: "save" | "delete") {
    super(`The Huginn API key could not be ${operation === "save" ? "saved" : "deleted"}.`);
    this.name = "HuginnKeyStoreError";
  }
}

export async function saveHuginnApiKey(apiKey: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY_NAME, apiKey.trim());
  } catch {
    throw new HuginnKeyStoreError("save");
  }
}

export async function deleteHuginnApiKey(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY_NAME);
  } catch {
    throw new HuginnKeyStoreError("delete");
  }
}
