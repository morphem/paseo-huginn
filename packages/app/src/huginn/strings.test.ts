import { describe, expect, it } from "vitest";
import { huginnResources, huginnT, pickHuginnLocale } from "./strings";

interface StringTree {
  [key: string]: string | StringTree;
}

function keyPaths(tree: StringTree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? [`${prefix}${key}`] : keyPaths(value, `${prefix}${key}.`),
  );
}

describe("pickHuginnLocale", () => {
  it("uses Polish when the app follows a Polish device", () => {
    expect(pickHuginnLocale("system", ["pl-PL", "en-US"])).toBe("pl");
    expect(pickHuginnLocale("system", ["pl"])).toBe("pl");
  });

  it("uses English for other devices and for an explicit app language", () => {
    expect(pickHuginnLocale("system", ["en-US", "pl-PL"])).toBe("en");
    expect(pickHuginnLocale("system", [])).toBe("en");
    expect(pickHuginnLocale("en", ["pl-PL"])).toBe("en");
    expect(pickHuginnLocale("fr", ["pl-PL"])).toBe("en");
  });
});

describe("Huginn strings", () => {
  it("has the same keys in Polish and English", () => {
    expect(keyPaths(huginnResources.pl).sort()).toEqual(keyPaths(huginnResources.en).sort());
  });

  it("resolves through the app i18n instance", () => {
    expect(huginnT("pl")("settings.title")).toBe("Dyktowanie Huginn");
    expect(huginnT("pl")("settings.dynamicVocab")).toBe("Dynamiczne słownictwo z sesji");
    expect(huginnT("en")("settings.dynamicVocab")).toBe("Dynamic vocabulary from the session");
    expect(huginnT("en")("settings.urlHint", { url: "https://x" })).toBe("Default: https://x");
  });
});
