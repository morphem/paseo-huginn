/** What the recording overlay shows: text that will stay, the open preview, and a notice. */
export interface DictationTranscript {
  committed: string;
  live: string;
  notice: string | null;
}

// A 20-minute dictation is ~20k characters. The panel shows the end; older text scrolls.
export const TRANSCRIPT_TAIL_CHARS = 4000;

export interface TranscriptTail {
  committed: string;
  live: string;
  truncated: boolean;
}

export function transcriptTail(
  transcript: Pick<DictationTranscript, "committed" | "live">,
  maxChars: number = TRANSCRIPT_TAIL_CHARS,
): TranscriptTail {
  const live = transcript.live.trim();
  const committed = transcript.committed.trim();
  const separator = committed && live ? " " : "";
  const total = committed.length + separator.length + live.length;
  if (total <= maxChars) {
    return { committed: committed + separator, live, truncated: false };
  }
  if (live.length >= maxChars) {
    return { committed: "", live: live.slice(live.length - maxChars), truncated: true };
  }
  const committedKeep = maxChars - live.length - separator.length;
  return {
    committed: committed.slice(committed.length - committedKeep) + separator,
    live,
    truncated: true,
  };
}

export function stockDictationTranscript(partialTranscript: string): DictationTranscript | null {
  if (!partialTranscript.trim()) {
    return null;
  }
  return { committed: partialTranscript, live: "", notice: null };
}
