// Which part of a web page's text a snapshot shows (computerd), so agents can read pages of any length.
import { describe, expect, it } from 'vitest';
import { MAX_TEXT, pageText } from '../../../computer/computerd/src/page-text.js';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `Line ${i} of the page, with some words on it.`).join('\n');
const LONG = lines(2000);

/** The text itself, without the heading and the notes around it. */
const body = (section: string) => section.split('\n').filter((l) => /^(Line|\w* ?\d+ of)/.test(l)).join('\n');

describe('page text in a snapshot', () => {
  it('shows a short page whole', () => {
    expect(pageText('Hello\nworld', 0)).toBe('## Page text\nHello\nworld');
    expect(pageText('', null)).toBe('## Page text\n(empty)');
  });

  it('starts at the top, and says how to read on', () => {
    const top = pageText(LONG, 0);
    expect(top).toContain('Line 0 of the page');
    expect(top.length).toBeLessThan(MAX_TEXT + 400);
    const [, from] = top.match(/text_from: (\d+)/)!;
    expect(top).toContain(`characters 0-${from} of ${LONG.length}`);
  });

  it('shows what is on screen after scrolling', () => {
    const at = LONG.indexOf('Line 1200 ');
    const text = pageText(LONG, at);
    expect(text).toContain('Line 1200 of the page');
    expect(text).toContain('Line 1190 of the page');
    expect(text).toContain('Line 1210 of the page');
    expect(text).not.toContain('Line 0 of the page');
    expect(pageText(LONG, LONG.length)).toContain('Line 1999 of the page');
  });

  it('can be read to the end, part by part, without gaps', () => {
    let from = 0;
    let read = '';
    for (let i = 0; i < 50; i++) {
      const part = pageText(LONG, 0, { from });
      const [, start, end] = part.match(/characters (\d+)-(\d+) of/)!.map(Number);
      expect(start).toBe(from);
      read += LONG.slice(start, end);
      expect(part).toContain(LONG.slice(start, end).trim());
      if (end === LONG.length) break;
      from = end;
    }
    expect(read).toBe(LONG);
    expect(pageText(LONG, 0, { from: LONG.length + 500 })).toContain('Line 1999 of the page');
  });

  it('finds words anywhere on the page, across line breaks and in any case', () => {
    const page = `${lines(1000)}\nThe Enterprise\nplan costs $42 (per seat).\n${lines(1000)}\nEnterprise plan: contact us.`;
    const found = pageText(page, 0, { find: 'enterprise  PLAN' });
    expect(found).toContain('Found "enterprise  PLAN" 2 times');
    expect(found).toContain('plan costs $42 (per seat).');
    const [, first, second] = found.match(/at character (\d+)[^]*at character (\d+)/)!.map(Number);
    expect(page.slice(first, first + 14)).toBe('The Enterprise'.slice(4) + '\npla');
    // Carrying on from the second match shows that one.
    expect(pageText(page, 0, { find: 'enterprise plan', from: second })).toContain('Enterprise plan: contact us.');
    // Not a pattern: brackets and dollar signs are just characters.
    expect(pageText(page, 0, { find: '$42 (per seat)' })).toContain('Found "$42 (per seat)" once');
    const missing = pageText(page, 0, { find: 'refund' });
    expect(missing).toContain('"refund" is not in the page\'s text');
    expect(body(missing)).toContain('Line 0 of the page');
  });

  it('stays small however often the words appear', () => {
    expect(pageText(LONG, 0, { find: 'page' }).length).toBeLessThan(MAX_TEXT + 2200);
  });
});
