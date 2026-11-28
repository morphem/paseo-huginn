import { describe, expect, it } from "vitest";
import { stockDictationTranscript, transcriptTail } from "./transcript";

describe("transcriptTail", () => {
  it("keeps short text whole, with one space between committed and live text", () => {
    expect(transcriptTail({ committed: " Ala ma kota. ", live: "i psa" }, 100)).toEqual({
      committed: "Ala ma kota. ",
      live: "i psa",
      truncated: false,
    });
  });

  it("shows only the end of long text", () => {
    const tail = transcriptTail({ committed: "a".repeat(50) + "END", live: "live" }, 10);
    expect(tail).toEqual({ committed: "aaEND ", live: "live", truncated: true });
    expect((tail.committed + tail.live).length).toBe(10);
  });

  it("cuts the live text when it alone is longer than the limit", () => {
    expect(transcriptTail({ committed: "old", live: "0123456789" }, 4)).toEqual({
      committed: "",
      live: "6789",
      truncated: true,
    });
  });
});

describe("stockDictationTranscript", () => {
  it("shows the daemon partial transcript as committed text", () => {
    expect(stockDictationTranscript("Segment one.")).toEqual({
      committed: "Segment one.",
      live: "",
      notice: null,
    });
  });

  it("shows nothing for an empty partial transcript", () => {
    expect(stockDictationTranscript("  ")).toBeNull();
  });
});
