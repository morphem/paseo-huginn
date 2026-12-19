import AsyncStorage from "@react-native-async-storage/async-storage";
import { z } from "zod";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isNative } from "@/constants/platform";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import { HUGINN_REGISTERS } from "./listen-protocol";

// The non-secret Huginn settings. The API key is in `key-store.ts` (secure store), never here.

export const DEFAULT_HUGINN_URL = "https://huginn.prawdzik.eu";

const HuginnSettingsSchema = z.object({
  enabled: z.boolean(),
  url: z.string(),
  register: z.enum(HUGINN_REGISTERS),
  fallbackToStock: z.boolean().default(true),
  /** Send names from the current conversation to Huginn for each recording. Opt-in. */
  dynamicVocab: z.boolean().default(false),
});

export type HuginnSettings = z.infer<typeof HuginnSettingsSchema>;

export const DEFAULT_HUGINN_SETTINGS: HuginnSettings = {
  enabled: false,
  url: DEFAULT_HUGINN_URL,
  register: "pl-plus",
  fallbackToStock: true,
  dynamicVocab: false,
};

interface HuginnSettingsStore extends HuginnSettings {
  update(patch: Partial<HuginnSettings>): void;
}

export const useHuginnSettingsStore = create<HuginnSettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_HUGINN_SETTINGS,
      update: (patch) => set(patch),
    }),
    {
      name: "@paseo-huginn:settings",
      storage: createValidatedPersistStorage(AsyncStorage, HuginnSettingsSchema),
      partialize: ({ enabled, url, register, fallbackToStock, dynamicVocab }) => ({
        enabled,
        url,
        register,
        fallbackToStock,
        dynamicVocab,
      }),
    },
  ),
);

export function getHuginnSettings(): HuginnSettings {
  const { enabled, url, register, fallbackToStock, dynamicVocab } =
    useHuginnSettingsStore.getState();
  return { enabled, url, register, fallbackToStock, dynamicVocab };
}

/** Huginn dictation needs the secure store, so it exists on native only. */
export function useHuginnDictationEnabled(): boolean {
  const enabled = useHuginnSettingsStore((state) => state.enabled);
  return isNative && enabled;
}
