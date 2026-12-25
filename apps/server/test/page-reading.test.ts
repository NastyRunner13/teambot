// How agents see web pages, against a real Chrome or Chromium: the browser code that runs in agent computers
// (computer/computerd), driven over CDP as it is there. Skipped where no browser is installed.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

interface Snapshot {
  snapshot: string;
}
interface Browser {
  navigate(url: string): Promise<Snapshot>;
  scroll(direction: 'up' | 'down', amount: number): Promise<Snapshot>;
  snapshot(ask?: { from?: number; find?: string }): Promise<Snapshot>;
  click(ref: number): Promise<Snapshot>;
}

const chrome = [
  process.env.TEAMBOT_TEST_CHROME,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].find((p) => p && fs.existsSync(p));

const paragraphs = (n: number) => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i}: ${'lorem ipsum dolor '.repeat(8)}</p>`).join('');
const PAGES: Record<string, string> = {
  '/long': `<header style="position:sticky;top:0;background:#fff">Site menu</header>${paragraphs(400)}<p>THE ANSWER IS FORTY-TWO</p>`,
  '/links': `${Array.from({ length: 600 }, (_, i) => `<p><a href="#l${i}">Link number ${i}</a></p>`).join('')}<button onclick="this.textContent='Downloaded'">Download the report</button>`,
  '/app': `<div style="height:300px;overflow:auto" id="pane">${paragraphs(300)}<p>LAST ROW OF THE PANE</p></div>`,
  '/editor': `<div contenteditable="true" id="doc">${paragraphs(100)}<div contenteditable="false">${paragraphs(100)}</div></div><script>window.typed = 0; new MutationObserver(() => window.typed++).observe(document.getElementById('doc'), { childList: true, subtree: true, characterData: true })</script><button onclick="this.textContent = 'edits: ' + window.typed">Count edits</button>`,
  '/log': `<pre>${Array.from({ length: 3000 }, (_, i) => `log line ${i} something happened here`).join('\n')}</pre>`,
  '/short': '<h1>Hello</h1><p>Just this.</p><button>Go</button>',
};

describe.skipIf(!chrome)('reading web pages in a real browser', () => {
  let browser: Browser;
  let base = '';
  let proc: ChildProcess;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'teambot-chrome-'));
  const site = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><title>Test page</title><body>${PAGES[req.url!] ?? ''}`);
  });
  const elements = (s: Snapshot) => s.snapshot.split('## Interactive elements')[1];
  /** Scroll down until the snapshot shows `text`, a few screens at a time, as an agent would. */
  async function scrollTo(text: string): Promise<Snapshot> {
    let s = await browser.scroll('down', 10);
    for (let i = 0; i < 9 && !s.snapshot.includes(text); i++) s = await browser.scroll('down', 10);
    return s;
  }

  beforeAll(async () => {
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    // Port 0: Chrome picks a free one and says which, so this never meets another browser.
    proc = spawn(chrome!, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank']);
    const cdp = await new Promise<string>((resolve, reject) => {
      let err = '';
      proc.stderr!.on('data', (d: Buffer) => {
        err += d;
        const m = err.match(/DevTools listening on ws:\/\/([^/\s]+)/);
        if (m) resolve(`http://${m[1]}`);
      });
      proc.on('exit', () => reject(new Error(`the browser stopped: ${err.slice(-500)}`)));
    });
    // By address: this file is typechecked without the browser's own types, which that code needs.
    const { BrowserController } = await import(new URL('../../../computer/computerd/src/browser.ts', import.meta.url).href);
    browser = new BrowserController(cdp) as Browser;
  }, 60_000);

  afterAll(async () => {
    const gone = new Promise((r) => proc.once('exit', r));
    proc.kill();
    site.close();
    await gone;
    // Chrome's helper processes can write to the profile for a moment after it has gone. A folder left in the temp
    // folder is no reason to fail.
    for (let i = 0; i < 25 && fs.existsSync(profile); i++) {
      try {
        fs.rmSync(profile, { recursive: true, force: true });
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }, 30_000);

  it('shows the part of a long page that is on screen', async () => {
    const top = await browser.navigate(`${base}/long`);
    expect(top.snapshot).toContain('Paragraph 0:');
    expect(top.snapshot).not.toContain('FORTY-TWO');
    const end = await scrollTo('THE ANSWER IS FORTY-TWO');
    expect(end.snapshot).toContain('THE ANSWER IS FORTY-TWO');
    expect(end.snapshot).not.toContain('Paragraph 0:');
  }, 60_000);

  it('shows the part on screen of one long block of text, like a log or a text file', async () => {
    expect((await browser.navigate(`${base}/log`)).snapshot).toContain('log line 0 ');
    expect((await browser.scroll('down', 10)).snapshot).not.toContain('log line 0 ');
    const at = await browser.scroll('down', 10);
    // 20 screens of 650 px down, whatever the height of a line here.
    const [, y, height] = at.snapshot.match(/Scroll: (\d+)px of (\d+)px/)!.map(Number);
    expect(at.snapshot).toContain(`log line ${Math.round((y / height) * 3000) + 5} `);
    expect((await scrollTo('log line 2999 ')).snapshot).toContain('log line 2999 ');
  }, 60_000);

  it('reads any part without scrolling, and finds words', async () => {
    const top = await browser.navigate(`${base}/long`);
    const from = Number(top.snapshot.match(/text_from: (\d+)/)![1]);
    expect((await browser.snapshot({ from })).snapshot).toContain(`characters ${from}-`);
    const found = await browser.snapshot({ find: 'the answer is' });
    expect(found.snapshot).toContain('Found "the answer is" once');
    expect(found.snapshot).toContain('THE ANSWER IS FORTY-TWO');
  }, 60_000);

  it('lists the buttons and links near what is on screen, so all of them can be reached', async () => {
    const top = await browser.navigate(`${base}/links`);
    expect(elements(top)).toContain('"Link number 0"');
    expect(elements(top)).toMatch(/more .*below/);
    const end = await scrollTo('Download the report');
    const button = elements(end).match(/\[(\d+)\] button "Download the report"/);
    expect(button).not.toBeNull();
    expect(end.snapshot.length).toBeLessThan(16_000);
    expect(elements(await browser.click(Number(button![1])))).toContain('button "Downloaded"');
  }, 60_000);

  it('follows a pane that scrolls inside the page', async () => {
    expect((await browser.navigate(`${base}/app`)).snapshot).not.toContain('LAST ROW');
    expect((await scrollTo('LAST ROW')).snapshot).toContain('LAST ROW OF THE PANE');
  }, 60_000);

  it('leaves the page as it was: nothing is typed into an editor by looking at it', async () => {
    await browser.navigate(`${base}/editor`);
    await browser.snapshot({ find: 'Count edits' });
    const button = Number(elements(await scrollTo('button "Count edits"')).match(/\[(\d+)\] button "Count edits"/)![1]);
    expect(elements(await browser.click(button))).toContain('"edits: 0"');
  }, 60_000);

  it('shows short pages whole, as before', async () => {
    const s = await browser.navigate(`${base}/short`);
    expect(s.snapshot).toContain('## Page text\nHello\n\nJust this.');
    expect(s.snapshot).toContain('[1] button "Go"');
    expect(s.snapshot).not.toContain('text_from');
  }, 60_000);
});
