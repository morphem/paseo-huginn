import { describe, expect, it } from "vitest";
import { createUserMessage, type StreamItem } from "@/types/stream";
import { collectRecentUserMessages, sessionKeytermsFromStream } from "./session-keyterms";

const at = new Date(0);

function user(text: string): StreamItem {
  return createUserMessage({ id: text, text, timestamp: at });
}

function other(id: string): StreamItem {
  return { kind: "assistant_message", id, text: "Ignored Name", timestamp: at } as StreamItem;
}

describe("collectRecentUserMessages", () => {
  it("reads head then tail, newest first, and stops after 4 distinct messages", () => {
    const tail = [user("one"), user("two"), user("three")];
    const head = [user("four"), user("five"), user("five")];
    expect(collectRecentUserMessages(tail, head)).toEqual(["five", "four", "three", "two"]);
  });

  it("stops after 64 events", () => {
    const tail = [user("old"), ...Array.from({ length: 64 }, (_, index) => other(`a${index}`))];
    expect(collectRecentUserMessages(tail, [])).toEqual([]);
    expect(collectRecentUserMessages(tail.slice(0, 64), [])).toEqual(["old"]);
  });

  it("skips messages from other agents", () => {
    const relayed = { ...user("From Neon"), sender: { agentId: "x" } } as unknown as StreamItem;
    expect(collectRecentUserMessages([user("mine"), relayed], [])).toEqual(["mine"]);
  });
});

describe("sessionKeytermsFromStream", () => {
  it("gives no terms for a cold conversation", () => {
    expect(sessionKeytermsFromStream(undefined, undefined)).toEqual([]);
  });

  it("extracts names from the loaded user messages", () => {
    expect(sessionKeytermsFromStream([user("Ładuję dane do Snowflake.")], [])).toEqual([
      "Snowflake",
    ]);
  });
});
