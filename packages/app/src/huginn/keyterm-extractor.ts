// Session keyterms for one Huginn recording (EXP-05). Picks proper nouns and mixed-case or
// numbered names from the newest user messages, so Whisper spells them right. Pure and
// synchronous: it runs on the microphone press, before any audio, with no I/O.

export const MAX_SESSION_KEYTERMS = 30;
const MAX_MESSAGES = 4;
const MAX_MESSAGE_CHARS = 1024;
const MAX_LINE_CHARS = 512;
const MIN_TERM_CHARS = 2;
const MAX_TERM_CHARS = 32;
const MAX_TERM_BYTES = 48;

const DISTINCTIVE_BONUS = 3;
const RECENCY_BONUS = [4, 3, 2, 1] as const;
const REPEAT_TURN_BONUS = 2;

export interface ExtractSessionKeytermsOptions {
  /** Terms that always go first, in this order. */
  pinned?: readonly string[];
  /** At most `MAX_SESSION_KEYTERMS`. */
  maxTerms?: number;
}

// A line with any of these can hold a link, a path, an address, code or a credential.
const URL_PATTERN = /https?:\/\//i;
const PATH_PATTERN = /[/\\]/;
const SECRET_PATTERN = /token|secret|password|bearer|key\s*:/i;
const HEX_PATTERN = /[0-9a-f]{12,}/i;
const SENTENCE_END = /[.!?…:;]/;
const WORD_PATTERN = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu;
const NUMBER_PATTERN = /^\p{N}{1,4}$/u;
const INLINE_CODE = /`[^`]*`/g;

function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code < 0x10000) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

function isUsableTerm(term: string): boolean {
  const chars = [...term].length;
  return chars >= MIN_TERM_CHARS && chars <= MAX_TERM_CHARS && utf8Length(term) <= MAX_TERM_BYTES;
}

function isSkippedLine(line: string): boolean {
  return (
    line.length > MAX_LINE_CHARS ||
    URL_PATTERN.test(line) ||
    PATH_PATTERN.test(line) ||
    line.includes("@") ||
    line.includes("=") ||
    SECRET_PATTERN.test(line) ||
    HEX_PATTERN.test(line)
  );
}

/** Lines of one message outside fenced code blocks, with inline code removed. */
function proseLines(message: string): string[] {
  const capped = message.slice(0, MAX_MESSAGE_CHARS).normalize("NFC");
  const lines: string[] = [];
  let inFence = false;
  for (const raw of capped.split(/\r?\n/)) {
    if (raw.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || isSkippedLine(raw)) continue;
    lines.push(raw.replace(INLINE_CODE, " "));
  }
  return lines;
}

function hasDigit(word: string): boolean {
  return /\p{N}/u.test(word);
}

function isAcronym(word: string): boolean {
  return /^\p{Lu}{2,}$/u.test(word);
}

function hasInnerUppercase(word: string): boolean {
  return /\p{Ll}/u.test(word) && /^.+\p{Lu}/u.test(word);
}

function isCapitalized(word: string): boolean {
  return /^\p{Lu}/u.test(word);
}

/** Digits, inner uppercase or an all-caps acronym: a name even at the start of a sentence. */
function isDistinctive(term: string): boolean {
  return (
    hasDigit(term) || term.split(" ").some((word) => isAcronym(word) || hasInnerUppercase(word))
  );
}

interface Candidate {
  term: string;
  distinctive: boolean;
}

function lineCandidates(line: string): Candidate[] {
  const words = [...line.matchAll(WORD_PATTERN)].map((match) => ({
    text: match[0],
    start: match.index ?? 0,
  }));
  const candidates: Candidate[] = [];
  let previousEnd = -1;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const sentenceStart = previousEnd < 0 || SENTENCE_END.test(line.slice(previousEnd, word.start));
    previousEnd = word.start + word.text.length;
    if (!/\p{L}/u.test(word.text)) continue;
    let term = word.text;
    // "Archero 2": a name followed by a short number after one space.
    const next = words[index + 1];
    if (
      next &&
      isCapitalized(word.text) &&
      NUMBER_PATTERN.test(next.text) &&
      line.slice(previousEnd, next.start) === " "
    ) {
      term = `${word.text} ${next.text}`;
      previousEnd = next.start + next.text.length;
      index += 1;
    }
    const distinctive = isDistinctive(term);
    // A plain capitalized word starts most Polish sentences, so it is not a name there.
    if (!distinctive && (!isCapitalized(term) || sentenceStart)) continue;
    if (!isUsableTerm(term)) continue;
    candidates.push({ term, distinctive });
  }
  return candidates;
}

interface Ranked {
  term: string;
  distinctive: boolean;
  newestTurn: number;
  turns: number;
  order: number;
}

function score(entry: Ranked): number {
  return (
    (entry.distinctive ? DISTINCTIVE_BONUS : 0) +
    (RECENCY_BONUS[entry.newestTurn] ?? 0) +
    REPEAT_TURN_BONUS * (entry.turns - 1)
  );
}

/**
 * Up to 30 names from the newest user messages (`recentUserMessages` is newest first). Pinned
 * terms come first. Then the rest by score: distinctive casing or digits, recency, and one bonus
 * for each further message that has the term. Case-insensitive duplicates collapse into one term;
 * the spelling with distinctive casing wins, else the newest.
 */
export function extractSessionKeyterms(
  recentUserMessages: readonly string[],
  options: ExtractSessionKeytermsOptions = {},
): string[] {
  const limit = Math.max(
    0,
    Math.min(options.maxTerms ?? MAX_SESSION_KEYTERMS, MAX_SESSION_KEYTERMS),
  );
  const result: string[] = [];
  const taken = new Set<string>();

  for (const raw of options.pinned ?? []) {
    const term = raw.normalize("NFC").trim().replace(/\s+/g, " ");
    const key = term.toLowerCase();
    if (result.length >= limit || !isUsableTerm(term) || taken.has(key)) continue;
    taken.add(key);
    result.push(term);
  }

  const ranked = new Map<string, Ranked>();
  let order = 0;
  recentUserMessages.slice(0, MAX_MESSAGES).forEach((message, turn) => {
    const seenThisTurn = new Set<string>();
    for (const line of proseLines(message)) {
      for (const candidate of lineCandidates(line)) {
        const key = candidate.term.toLowerCase();
        if (taken.has(key)) continue;
        const entry = ranked.get(key);
        if (!entry) {
          ranked.set(key, { ...candidate, newestTurn: turn, turns: 1, order: order++ });
        } else {
          if (candidate.distinctive && !entry.distinctive) {
            entry.term = candidate.term;
            entry.distinctive = true;
          }
          if (!seenThisTurn.has(key)) entry.turns += 1;
        }
        seenThisTurn.add(key);
      }
    }
  });

  const rest = [...ranked.values()].sort(
    (left, right) => score(right) - score(left) || left.order - right.order,
  );
  for (const entry of rest) {
    if (result.length >= limit) break;
    result.push(entry.term);
  }
  return result;
}
