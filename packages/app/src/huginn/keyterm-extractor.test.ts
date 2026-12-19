import { describe, expect, it } from "vitest";
import { extractSessionKeyterms, MAX_SESSION_KEYTERMS } from "./keyterm-extractor";

describe("extractSessionKeyterms", () => {
  it("finds proper nouns and mixed-case or numbered names", () => {
    const terms = extractSessionKeyterms([
      "Gram w Archero 2 i mam HuiYi, Valkyrie oraz Seraph na maksa.",
      "W pracy ładujemy dane z ONEKEY do Snowflake i dalej do Reltio.",
      "Postaw to na Node304 i odpal przez OpenCode.",
    ]);
    expect(terms).toEqual(
      expect.arrayContaining([
        "Archero 2",
        "HuiYi",
        "Valkyrie",
        "Seraph",
        "ONEKEY",
        "Snowflake",
        "Reltio",
        "Node304",
        "OpenCode",
      ]),
    );
    expect(terms).toHaveLength(9);
  });

  it("ignores plain sentence-initial words but keeps distinctive ones there", () => {
    expect(extractSessionKeyterms(["Dobra. Zrób to teraz! Potem Snowflake."])).toEqual([
      "Snowflake",
    ]);
    expect(extractSessionKeyterms(["HuiYi jest mocna. Node304 stoi. ONEKEY działa."])).toEqual([
      "HuiYi",
      "Node304",
      "ONEKEY",
    ]);
  });

  it("skips code, URLs, paths, mentions, assignments and secret-like lines", () => {
    const terms = extractSessionKeyterms([
      [
        "```",
        "const Hidden = SecretThing;",
        "```",
        "Zobacz `InlineCode` i Valkyrie.",
        "Link https://Example.com/Linked tutaj",
        "Plik w src/Huginn/Pathy.ts",
        "Napisz do @Mentioned albo Mail@Example",
        "Ustaw Assigned = 1",
        "Mój token to Tokenized",
        "Bearer AuthWord",
        "api key: KeyWord",
        "Hash deadbeefcafe1234 Hexy",
        `Długa linia ${"x ".repeat(300)} LongLine`,
      ].join("\n"),
    ]);
    expect(terms).toEqual(["Valkyrie"]);
  });

  it("inspects only the 4 newest messages and caps each one before parsing", () => {
    const messages = ["To Alfa.", "To Beta.", "To Gamma.", "To Delta.", "To Epsilon."];
    expect(extractSessionKeyterms(messages)).toEqual(["Alfa", "Beta", "Gamma", "Delta"]);
    // Lines of 401 chars stay under the line limit; only the 1024-char message cap hides the name.
    const filler = `${"b ".repeat(200)}\n`;
    expect(extractSessionKeyterms([`${filler.repeat(2)}To Hidden.`])).toEqual(["Hidden"]);
    expect(extractSessionKeyterms([`${filler.repeat(3)}To Hidden.`])).toEqual([]);
  });

  it("enforces the length limits in characters and UTF-8 bytes", () => {
    expect(extractSessionKeyterms([`To X oraz ${"Z".repeat(33)} i Ok.`])).toEqual(["Ok"]);
    // 17 two-byte letters = 34 bytes passes; 25 = 50 bytes fails the 48-byte limit.
    const fits = `Ż${"ż".repeat(16)}`;
    const tooWide = `Ż${"ż".repeat(24)}`;
    expect(extractSessionKeyterms([`Mam ${fits} i ${tooWide}.`])).toEqual([fits]);
  });

  it("ranks by distinctive casing, recency and repeat turns", () => {
    const terms = extractSessionKeyterms([
      "Teraz Seraph.",
      "Wcześniej Godforge i Reltio.",
      "Dawno ONEKEY i Reltio.",
    ]);
    // Reltio 3 + 2 = 5, ONEKEY 3 + 2 = 5 (later), Seraph 4, Godforge 3.
    expect(terms).toEqual(["Reltio", "ONEKEY", "Seraph", "Godforge"]);
  });

  it("deduplicates by lowercase and keeps the distinctive spelling", () => {
    expect(extractSessionKeyterms(["Mam Huiyi.", "Wcześniej HuiYi."])).toEqual(["HuiYi"]);
    expect(extractSessionKeyterms(["Snowflake i znów Snowflake."])).toEqual(["Snowflake"]);
  });

  it("puts pinned terms first and returns at most 30 terms", () => {
    const names = Array.from({ length: 40 }, (_, index) => `Name${index}`).join(" i ");
    const terms = extractSessionKeyterms([`Lista ${names}.`], {
      pinned: ["Huginn", "name3", " "],
    });
    expect(terms).toHaveLength(MAX_SESSION_KEYTERMS);
    expect(terms.slice(0, 3)).toEqual(["Huginn", "name3", "Name0"]);
    expect(terms.filter((term) => term.toLowerCase() === "name3")).toHaveLength(1);
    expect(extractSessionKeyterms(["Mam Seraph i Godforge."], { maxTerms: 1 })).toEqual(["Seraph"]);
  });

  it("returns nothing for empty or plain input", () => {
    expect(extractSessionKeyterms([])).toEqual([]);
    expect(extractSessionKeyterms(["dobra, zrób to szybko"])).toEqual([]);
  });
});
