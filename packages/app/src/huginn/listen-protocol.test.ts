import { describe, expect, it } from "vitest";
import {
  buildConfigureFrame,
  buildListenUrl,
  classifyClose,
  HuginnUrlError,
  isValidHuginnUrl,
  parseServerMessage,
} from "./listen-protocol";
import { results } from "./fakes";

describe("buildListenUrl", () => {
  it("turns the https base URL into the wss listen URL with the format and register", () => {
    const url = new URL(buildListenUrl("https://huginn.prawdzik.eu/", "pl-plus"));
    expect(url.protocol).toBe("wss:");
    expect(url.host).toBe("huginn.prawdzik.eu");
    expect(url.pathname).toBe("/v1/listen");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      encoding: "linear16",
      sample_rate: "16000",
      channels: "1",
      interim_results: "true",
      model: "pl-plus",
    });
  });

  it("keeps http as ws and a base path", () => {
    expect(buildListenUrl("http://192.168.88.98:8686/base", "pl")).toMatch(
      /^ws:\/\/192\.168\.88\.98:8686\/base\/v1\/listen\?/,
    );
  });

  it("refuses a URL without a scheme", () => {
    expect(() => buildListenUrl("huginn.prawdzik.eu", "pl")).toThrow(HuginnUrlError);
    expect(isValidHuginnUrl("ftp://x")).toBe(false);
    expect(isValidHuginnUrl("https://x")).toBe(true);
  });
});

describe("classifyClose", () => {
  it.each([
    [4401, "unauthorized"],
    [4503, "needs-gpu"],
    [1008, "bad-request"],
    [1011, "server"],
    [1006, "network"],
    [1001, "network"],
  ] as const)("maps close %i to %s", (code, kind) => {
    expect(classifyClose(code, false)).toBe(kind);
    expect(classifyClose(code, true)).toBe(kind);
  });

  it("reads 1000 as the normal end after CloseStream and as the session limit before it", () => {
    expect(classifyClose(1000, true)).toBeNull();
    expect(classifyClose(1000, false)).toBe("session-limit");
  });
});

describe("parseServerMessage", () => {
  it("parses Results, Huginn extensions and Metadata", () => {
    const final = parseServerMessage(
      JSON.stringify(results({ text: "Ala", isFinal: true, start: 0, duration: 1.5 })),
    );
    expect(final).toMatchObject({ type: "Results", is_final: true, start: 0, duration: 1.5 });
    expect(
      parseServerMessage(
        JSON.stringify({ type: "Huginn.Rewrite", register: "en", transcript: "Hi", model: "m" }),
      ),
    ).toEqual({ type: "Huginn.Rewrite", register: "en", transcript: "Hi" });
    expect(
      parseServerMessage(
        JSON.stringify({
          type: "Huginn.RewriteFailed",
          register: "pl-plus",
          message: "Luna: timeout",
          retryable: true,
          transcript: "Surowy tekst.",
        }),
      ),
    ).toEqual({
      type: "Huginn.RewriteFailed",
      register: "pl-plus",
      message: "Luna: timeout",
      retryable: true,
      transcript: "Surowy tekst.",
    });
    expect(parseServerMessage(JSON.stringify({ type: "Metadata", duration: 2 }))).toEqual({
      type: "Metadata",
      duration: 2,
    });
  });

  it("parses ConfigureSuccess and ConfigureFailure", () => {
    expect(parseServerMessage(JSON.stringify({ type: "ConfigureSuccess", keyterms: 2 }))).toEqual({
      type: "ConfigureSuccess",
    });
    expect(
      parseServerMessage(JSON.stringify({ type: "ConfigureFailure", description: "disabled" })),
    ).toEqual({ type: "ConfigureFailure", description: "disabled" });
  });

  it("ignores unknown types, bad JSON and binary frames", () => {
    expect(parseServerMessage(JSON.stringify({ type: "UtteranceEnd" }))).toBeNull();
    expect(parseServerMessage("{not json")).toBeNull();
    expect(parseServerMessage(new ArrayBuffer(2))).toBeNull();
    expect(parseServerMessage(JSON.stringify({ type: "Results", is_final: true }))).toBeNull();
  });
});

describe("buildConfigureFrame", () => {
  it("puts the keyterms in a Configure text frame", () => {
    expect(JSON.parse(buildConfigureFrame(["Archero 2", "HuiYi"]))).toEqual({
      type: "Configure",
      keyterms: ["Archero 2", "HuiYi"],
    });
  });

  it("never puts keyterms in the listen URL", () => {
    expect(buildListenUrl("https://huginn.example", "pl")).not.toMatch(/keyterm|keywords/);
  });
});
