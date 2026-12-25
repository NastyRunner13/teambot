// Which part of a page's text a snapshot shows. A long page doesn't fit in one, so it shows the text around what is on
// screen, says where that is, and can be asked for any other part or for the places a word appears.

/** Characters of page text in one snapshot. */
export const MAX_TEXT = 6000;
/** Matches listed for one search, and the text shown around each. */
const MAX_MATCHES = 8;
const MATCH_CONTEXT = 50;

export interface TextRequest {
  /** Show the text from this character on. With `find`, search from there. */
  from?: number;
  /** Words to look for, in any case and across line breaks. */
  find?: string;
}

/** Where the text shown may end: after a line, or at least a word, when there is one in the last stretch. */
function breakBefore(text: string, end: number): number {
  if (end >= text.length) return text.length;
  for (const mark of ['\n', ' ']) {
    const at = text.lastIndexOf(mark, end - 1);
    if (at > end - 400) return at + 1;
  }
  return end;
}

function section(text: string, start: number): string {
  if (text.length <= MAX_TEXT) return `## Page text\n${text || '(empty)'}`;
  const end = breakBefore(text, start + MAX_TEXT);
  const more = [
    end < text.length && `read on with browser_snapshot text_from: ${end}`,
    start > 0 && `the beginning is at text_from: 0`,
    'look for words with find',
  ].filter(Boolean);
  return `## Page text (characters ${start}-${end} of ${text.length}; ${more.join(', ')})\n${text.slice(start, end).trim()}`;
}

/** The text part of a snapshot. `onScreen` is the character in the middle of what is showing (null: not known). */
export function pageText(text: string, onScreen: number | null, ask: TextRequest = {}): string {
  const last = Math.max(0, text.length - MAX_TEXT);
  const asked = Math.max(0, Math.floor(ask.from ?? 0) || 0);
  const from = ask.from === undefined ? undefined : asked < text.length ? asked : last;
  /** Starts so that `at` is in the middle, at the start of a line or word (a little later rather than earlier, so the end still fits). */
  const around = (at: number) => {
    const start = Math.min(Math.max(0, Math.floor(at - MAX_TEXT / 2)), last);
    const skip = start === 0 ? 0 : text.slice(start, start + 400).search(/\n|\s\S*$/) + 1;
    return start + skip;
  };
  const usual = from ?? around(onScreen ?? 0);

  const words = ask.find?.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words?.[0]) return section(text, usual);
  const all = [...text.matchAll(new RegExp(words.join('\\s+'), 'gi'))].map((m) => m.index);
  if (!all.length) return `"${ask.find}" is not in the page's text.\n\n${section(text, usual)}`;
  const next = all.filter((at) => at >= asked);
  const shown = next.length ? next : all;
  const lines = shown.slice(0, MAX_MATCHES).map((at) => `- at character ${at}: …${text.slice(Math.max(0, at - MATCH_CONTEXT), at + MATCH_CONTEXT * 2).replace(/\s+/g, ' ')}…`);
  const rest = shown.length - lines.length;
  const count = all.length === 1 ? 'once' : `${all.length} times`;
  return `Found "${ask.find}" ${count} in the page's text:\n${lines.join('\n')}${
    rest > 0 ? `\n- and ${rest} more; search again with text_from: ${shown[lines.length]}` : ''
  }\n\n${section(text, around(shown[0]))}`;
}
