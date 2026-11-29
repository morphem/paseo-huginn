import { describe, expect, it } from "vitest";
import {
  applyListenResults,
  committedText,
  EMPTY_LISTEN_TRANSCRIPT,
  hasReceivedText,
  receivedText,
} from "./listen-transcript";

describe("listen transcript", () => {
  it("replaces the interim with each new interim", () => {
    let t = applyListenResults(EMPTY_LISTEN_TRANSCRIPT, {
      isFinal: false,
      start: 0,
      duration: 1,
      text: "no więc",
    });
    t = applyListenResults(t, { isFinal: false, start: 0, duration: 2, text: "No więc dzisiaj" });
    expect(t.interim).toBe("No więc dzisiaj");
    expect(committedText(t)).toBe("");
    expect(receivedText(t)).toBe("No więc dzisiaj");
  });

  it("appends finals in audio order and drops the interim they replace", () => {
    let t = applyListenResults(EMPTY_LISTEN_TRANSCRIPT, {
      isFinal: false,
      start: 0,
      duration: 2,
      text: "draft",
    });
    t = applyListenResults(t, { isFinal: true, start: 0, duration: 12.4, text: " Pierwsze. " });
    expect(t.interim).toBe("");
    t = applyListenResults(t, { isFinal: false, start: 12.4, duration: 1, text: "drugie" });
    expect(receivedText(t)).toBe("Pierwsze. drugie");
    t = applyListenResults(t, { isFinal: true, start: 12.4, duration: 5, text: "Drugie." });
    expect(committedText(t)).toBe("Pierwsze. Drugie.");
  });

  it("keeps one final per start, so a replayed final is not doubled", () => {
    let t = applyListenResults(EMPTY_LISTEN_TRANSCRIPT, {
      isFinal: true,
      start: 0,
      duration: 3,
      text: "A.",
    });
    t = applyListenResults(t, { isFinal: true, start: 0, duration: 3, text: "A!" });
    expect(committedText(t)).toBe("A!");
  });

  it("skips empty finals and reports when text exists", () => {
    const t = applyListenResults(EMPTY_LISTEN_TRANSCRIPT, {
      isFinal: true,
      start: 0,
      duration: 3,
      text: "  ",
    });
    expect(committedText(t)).toBe("");
    expect(hasReceivedText(t)).toBe(false);
  });
});
