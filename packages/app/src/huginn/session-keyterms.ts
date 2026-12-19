import type { StreamItem } from "@/types/stream";
import { extractSessionKeyterms } from "./keyterm-extractor";

// Reads the session keyterms from a conversation that is already in memory. The walk is bounded,
// so the microphone press never scans a long stream.

const MAX_USER_MESSAGES = 4;
const MAX_EVENTS = 64;

/**
 * Up to 4 distinct texts the user sent, newest first. Reads at most 64 events, newest first:
 * `head` (the newest part) from its end, then `tail` from its end. Messages from other agents
 * (with a `sender`) are not the user's and are skipped.
 */
export function collectRecentUserMessages(
  tail: readonly StreamItem[],
  head: readonly StreamItem[],
): string[] {
  const messages: string[] = [];
  let visited = 0;
  for (const items of [head, tail]) {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      if (visited >= MAX_EVENTS || messages.length >= MAX_USER_MESSAGES) return messages;
      visited += 1;
      const item = items[index];
      if (item.kind !== "user_message" || item.sender) continue;
      const text = item.text.trim();
      if (text && !messages.includes(text)) messages.push(text);
    }
  }
  return messages;
}

export function sessionKeytermsFromStream(
  tail: readonly StreamItem[] | undefined,
  head: readonly StreamItem[] | undefined,
): string[] {
  return extractSessionKeyterms(collectRecentUserMessages(tail ?? [], head ?? []));
}
