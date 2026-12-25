// Drives the Chromium window that is visible on the agent's desktop (and in the live view),
// so a human can watch every step and take over at any time.
import { chromium, type Browser, type BrowserContext, type Frame, type Locator, type Page } from 'playwright-core';
import { pageText, type TextRequest } from './page-text.js';
import { RECORD_BINDING, eventFromPage, muteInPage, recordInPage, type RecordedEvent } from './recorder.js';

const CDP_URL = 'http://127.0.0.1:9222';
/** Events kept between two collections; beyond it they are counted as dropped. */
const MAX_BUFFERED_EVENTS = 2000;
/** Everything a person can type into, covered over in recording screenshots. */
const FIELDS_TO_MASK =
  'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=""], [contenteditable="true"]';
/** Elements in one snapshot, and the characters they may take: with the page's text it has to fit in one tool result. */
const MAX_ELEMENTS = 200;
const MAX_ELEMENT_CHARS = 7000;

interface PageData {
  title: string;
  url: string;
  /** All of the page's text (pageText picks the part to show). */
  text: string;
  /** The character of it in the middle of what is on screen; null when nothing there could be placed. */
  onScreen: number | null;
  elements: string[];
  scrollY: number;
  scrollHeight: number;
  viewport: number;
}

export interface Snapshot {
  url: string;
  title: string;
  snapshot: string;
}

/** The visible part of the page as a JPEG, for things drawn rather than written (charts, tables inside images). */
export interface PageShot {
  image: string;
  mime: 'image/jpeg';
  url: string;
  title: string;
  width: number;
  height: number;
  scrollY: number;
  scrollHeight: number;
}

/** Runs inside the page. Tags interactive elements with data-tb-ref so tools can address them by number. */
function collectPage(args: { maxElements: number; maxChars: number }): PageData {
  document.querySelectorAll('[data-tb-ref]').forEach((e) => e.removeAttribute('data-tb-ref'));
  const selector = [
    'a[href]', 'button', 'input:not([type=hidden])', 'textarea', 'select', 'summary',
    '[role=button]', '[role=link]', '[role=checkbox]', '[role=radio]', '[role=tab]', '[role=menuitem]',
    '[role=option]', '[role=switch]', '[role=textbox]', '[role=combobox]', '[role=searchbox]',
    '[contenteditable=""]', '[contenteditable="true"]',
  ].join(',');
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  // Everything that could be used, with how far it is from what is on screen (0: showing).
  const found: { el: HTMLElement; order: number; away: number; below: boolean }[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
    if ((el as HTMLInputElement).disabled) continue;
    const away = Math.max(0, -rect.bottom, rect.top - innerHeight) + Math.max(0, -rect.right, rect.left - innerWidth);
    found.push({ el, order: found.length, away, below: rect.top >= innerHeight });
  }
  const describe = (el: HTMLElement, away: number) => {
    const tag = el.tagName.toLowerCase();
    const input = el as HTMLInputElement;
    const type = tag === 'input' ? input.type || 'text' : '';
    const role = el.getAttribute('role') ?? (tag === 'a' ? 'link' : tag === 'input' ? `input[${type}]` : tag);
    const labelEl = el.id ? (document.querySelector(`label[for="${CSS.escape(el.id)}"]`) as HTMLElement | null) : null;
    const name = clean(
      el.getAttribute('aria-label') ||
        labelEl?.innerText ||
        el.innerText ||
        el.getAttribute('placeholder') ||
        el.getAttribute('title') ||
        el.getAttribute('alt') ||
        el.getAttribute('name') ||
        (tag === 'a' ? el.getAttribute('href') : ''),
    ).slice(0, 100);
    let extra = '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      if (type === 'password') extra = input.value ? ' value=<hidden>' : '';
      else if (type === 'checkbox' || type === 'radio') extra = input.checked ? ' [checked]' : ' [unchecked]';
      else if (input.value) extra = ` value="${clean(input.value).slice(0, 60)}"`;
    }
    return `${role} "${name}"${extra}${away === 0 ? '' : ' (offscreen)'}`;
  };
  // The ones nearest to what is on screen, in page order: scrolling brings up the others.
  const listed: { order: number; el: HTMLElement; line: string }[] = [];
  let chars = 0;
  found.sort((a, b) => a.away - b.away || a.order - b.order);
  for (const { el, order, away } of found) {
    const line = describe(el, away);
    chars += line.length + 7;
    if (listed.length >= args.maxElements || chars > args.maxChars) break;
    listed.push({ order, el, line });
  }
  const left = found.slice(listed.length);
  listed.sort((a, b) => a.order - b.order);
  const lines = listed.map(({ el, line }, i) => {
    el.setAttribute('data-tb-ref', String(i + 1));
    return `[${i + 1}] ${line}`;
  });
  if (left.length) {
    const below = left.filter((e) => e.below).length;
    const where = [left.length - below && `${left.length - below} above or beside`, below && `${below} below`].filter(Boolean).join(', ');
    lines.push(`... ${left.length} more elements not listed (${where} what is on screen); scroll to list them`);
  }

  // What is on screen, as a place in the page's text: the text node in the middle of what is really showing (not covered
  // by something else). Menus that stay put while the page scrolls only count when nothing else shows.
  const showing: { node: Text; chars: number; into: number }[] = [];
  const pinned: typeof showing = [];
  const stays = new Map<Element, boolean>();
  const staysPut = (el: Element | null): boolean => {
    if (!el) return false;
    const known = stays.get(el);
    if (known !== undefined) return known;
    const position = getComputedStyle(el).position;
    const result = position === 'fixed' || position === 'sticky' || staysPut(el.parentElement);
    stays.set(el, result);
    return result;
  };
  const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const length = node.data.trim().length;
    if (!length || !node.parentElement) continue;
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    const [top, bottom, start, end] = [Math.max(r.top, 0), Math.min(r.bottom, innerHeight), Math.max(r.left, 0), Math.min(r.right, innerWidth)];
    if (bottom - top < 1 || end - start < 1) continue;
    const hit = document.elementFromPoint((start + end) / 2, (top + bottom) / 2);
    if (!hit || !(hit.contains(node) || node.parentElement.contains(hit))) continue;
    // A long paragraph counts for the share of it that shows. `into`: how far into it the middle of that is, which
    // matters when one block is the whole page (a log, a text file).
    const into = Math.floor(node.data.length * (((top + bottom) / 2 - r.top) / r.height));
    (staysPut(node.parentElement) ? pinned : showing).push({ node, chars: length * ((bottom - top) / r.height), into });
  }
  const seen = showing.length ? showing : pinned;
  let half = seen.reduce((sum, s) => sum + s.chars, 0) / 2;
  const middle = seen.find((s) => (half -= s.chars) <= 0);
  // innerText can't be asked where a node is, so a character that no page uses goes in front of it for a moment (never
  // inside an editor, which would take it for typing).
  const mark = '\uE0F7';
  let before: Node | undefined = middle?.node;
  for (let el = middle?.node.parentElement; el; el = el.parentElement) if (el.hasAttribute('contenteditable')) before = el;
  const marker = document.createTextNode(mark);
  before?.parentNode?.insertBefore(marker, before);
  const marked = (document.body?.innerText ?? '').slice(0, 2_000_000);
  marker.remove();
  const tidy = marked.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const at = tidy.indexOf(mark);
  const text = tidy.replace(mark, '');
  const scrolled = scrollY / Math.max(1, document.documentElement.scrollHeight);
  return {
    title: document.title,
    url: location.href,
    text,
    onScreen: at >= 0 ? at + (middle?.into ?? 0) : text ? Math.round(text.length * scrolled) : null,
    elements: lines,
    scrollY: Math.round(scrollY),
    scrollHeight: document.documentElement.scrollHeight,
    viewport: innerHeight,
  };
}

/** Describe an element by snapshot ref, the focused element (ref null), or the element at a point on the screen. */
function describeElement(at: number | null | { x: number; y: number }) {
  let el: HTMLElement | null;
  if (at !== null && typeof at === 'object') {
    // Screen → page coordinates: the window's position plus the browser chrome around the page.
    const left = window.screenX + (window.outerWidth - window.innerWidth) / 2;
    const top = window.screenY + (window.outerHeight - window.innerHeight);
    const hit = document.elementFromPoint(at.x - left, at.y - top) as HTMLElement | null;
    const interactive =
      'a[href],button,input,textarea,select,summary,label,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[contenteditable=""],[contenteditable="true"]';
    el = (hit?.closest(interactive) as HTMLElement | null) ?? hit;
  } else {
    el = (at === null ? document.activeElement : document.querySelector(`[data-tb-ref="${at}"]`)) as HTMLElement | null;
  }
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  if (!el) return null;
  const tag = el.tagName.toLowerCase();
  const labelEl = el.id ? (document.querySelector(`label[for="${CSS.escape(el.id)}"]`) as HTMLElement | null) : null;
  const type = tag === 'input' ? (el as HTMLInputElement).type : '';
  const isButtonInput = ['submit', 'button', 'reset'].includes(type);
  const isField = (tag === 'input' && !isButtonInput) || tag === 'textarea' || tag === 'select';
  return {
    tag,
    role: el.getAttribute('role') ?? tag,
    type,
    name: clean(
      el.getAttribute('aria-label') || labelEl?.innerText || el.getAttribute('placeholder') ||
        (isField ? '' : el.innerText || (el as HTMLInputElement).value) ||
        el.getAttribute('title') || el.getAttribute('name') || el.id,
    ).slice(0, 120),
    autocomplete: el.getAttribute('autocomplete') ?? '',
  };
}

/** The promise's value, or `fallback` if it takes longer than `ms` (a page stuck on a dialog never answers). */
function within<T>(ms: number, p: Promise<T>, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<T>((resolve) => (timer = setTimeout(() => resolve(fallback), ms)));
  return Promise.race([p.catch(() => fallback), late]).finally(() => clearTimeout(timer));
}

interface Recording {
  id: string;
  startedAt: number;
  seq: number;
  events: RecordedEvent[];
  dropped: number;
  /** The last address announced per tab, so a page that reloads or re-renders isn't announced twice. */
  lastUrl: WeakMap<Page, string>;
  /** Removes the listeners added for this recording. */
  detach: (() => void)[];
}

export class BrowserController {
  private browser?: Browser;
  private active?: Page;
  /** The recording binding is exposed once per browser connection. */
  private bindingReady = false;
  private recording: Recording | null = null;

  constructor(private cdpUrl = CDP_URL) {}

  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.cdpUrl}/json/version`, { signal: AbortSignal.timeout(2000) });
      return res.ok;
    } catch {
      return false;
    }
  }

  private async context(): Promise<BrowserContext> {
    if (this.browser?.isConnected()) return this.browser.contexts()[0];
    let lastErr: unknown;
    for (let i = 0; i < 20; i++) {
      try {
        this.browser = await chromium.connectOverCDP(this.cdpUrl, { timeout: 10_000 });
        this.browser.on('disconnected', () => {
          this.browser = undefined;
          this.active = undefined;
          this.bindingReady = false;
          // The pages went with the browser; a recording in progress keeps its events and stops listening.
          if (this.recording) for (const off of this.recording.detach.splice(0)) off();
        });
        const ctx = this.browser.contexts()[0] ?? (await this.browser.newContext());
        ctx.on('page', (p) => {
          this.active = p;
        });
        await this.exposeRecorder(ctx);
        return ctx;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    throw new Error(`browser is not available: ${lastErr instanceof Error ? lastErr.message : lastErr}`);
  }

  private async page(): Promise<Page> {
    const ctx = await this.context();
    if (this.active && !this.active.isClosed()) return this.active;
    const pages = ctx.pages().filter((p) => !p.isClosed());
    this.active = pages[pages.length - 1] ?? (await ctx.newPage());
    return this.active;
  }

  private async settle(page: Page) {
    await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
    await page.waitForTimeout(700);
  }

  private async locate(ref: number): Promise<Locator> {
    if (!Number.isInteger(ref) || ref < 1) throw new Error('ref must be a positive element number from browser_snapshot');
    const page = await this.page();
    const loc = page.locator(`[data-tb-ref="${ref}"]`).first();
    if ((await loc.count()) === 0) {
      throw new Error(`Element [${ref}] not found. The page may have changed; call browser_snapshot for fresh refs.`);
    }
    return loc;
  }

  async snapshot(ask: TextRequest = {}): Promise<Snapshot> {
    const page = await this.page();
    const limits = { maxElements: MAX_ELEMENTS, maxChars: MAX_ELEMENT_CHARS };
    let data: PageData;
    try {
      data = await page.evaluate(collectPage, limits);
    } catch {
      // Navigation in flight destroyed the context; wait and retry once.
      await this.settle(page);
      data = await page.evaluate(collectPage, limits);
    }
    const pages = (await this.context()).pages().filter((p) => !p.isClosed()).length;
    const header = [
      `URL: ${data.url.slice(0, 1000)}`,
      `Title: ${data.title || '(none)'}`,
      `Scroll: ${data.scrollY}px of ${data.scrollHeight}px (viewport ${data.viewport}px)` + (pages > 1 ? ` · ${pages} tabs open` : ''),
    ].join('\n');
    const snapshot = `${header}\n\n${pageText(data.text, data.onScreen, ask)}\n\n## Interactive elements (use the number as ref)\n${
      data.elements.join('\n') || '(none)'
    }`;
    return { url: data.url, title: data.title, snapshot };
  }

  async screenshot(): Promise<PageShot> {
    const page = await this.page();
    // A tab in the background may never paint, so its capture would hang.
    await page.bringToFront().catch(() => undefined);
    const buf = await page.screenshot({ type: 'jpeg', quality: 80, scale: 'css', timeout: 20_000 });
    const view = await page.evaluate(() => ({
      title: document.title,
      width: innerWidth,
      height: innerHeight,
      scrollY: Math.round(scrollY),
      scrollHeight: document.documentElement.scrollHeight,
    }));
    return { image: buf.toString('base64'), mime: 'image/jpeg', url: page.url(), ...view };
  }

  /** The tab a person at the screen is looking at: the one whose document is visible. */
  private async visiblePage(): Promise<Page | null> {
    for (const p of (await this.context()).pages().filter((x) => !x.isClosed())) {
      if (await within(2000, p.evaluate(() => document.visibilityState === 'visible'), false)) return p;
    }
    return null;
  }

  // ── recording a demonstration ─────────────────────────────────────────
  // While a person drives the computer, frames report their clicks, typing and keys through a binding, and computerd
  // announces each page they open. The server collects the events every few seconds.

  private push(event: Omit<RecordedEvent, 'seq' | 't'>) {
    const rec = this.recording;
    if (!rec) return;
    if (rec.events.length >= MAX_BUFFERED_EVENTS) {
      rec.dropped += 1;
      return;
    }
    rec.seq += 1;
    rec.events.push({ seq: rec.seq, t: Date.now() - rec.startedAt, ...event });
  }

  private async announce(page: Page) {
    const rec = this.recording;
    if (!rec || page.isClosed()) return;
    const url = page.url();
    if (!url || url === 'about:blank' || rec.lastUrl.get(page) === url) return;
    rec.lastUrl.set(page, url);
    this.push({ kind: 'navigate', url: url.slice(0, 2000), title: (await page.title().catch(() => '')).slice(0, 200) });
  }

  /** Switch the recorder on in a frame once its document has loaded, and announce the page when it is a tab's own. */
  private async instrument(frame: Frame) {
    await frame.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => undefined);
    if (!this.recording || frame.isDetached()) return;
    await within(5000, frame.evaluate(recordInPage, RECORD_BINDING), undefined);
    if (frame === frame.page().mainFrame()) await this.announce(frame.page());
  }

  private watch(page: Page, rec: Recording) {
    const onNavigated = (frame: Frame) => void this.instrument(frame);
    page.on('framenavigated', onNavigated);
    rec.detach.push(() => page.off('framenavigated', onNavigated));
    for (const frame of page.frames()) void this.instrument(frame);
  }

  /**
   * The recording binding, exposed once per connection, as soon as computerd connects: Playwright only takes calls
   * once it has been installed in every open tab, which a tab that stopped answering would hold up for good. It does
   * nothing until a recording starts (calls are dropped), and the recorder itself is only put in pages while recording.
   */
  private async exposeRecorder(ctx: BrowserContext) {
    if (this.bindingReady) return;
    this.bindingReady = true;
    const exposed = ctx
      .exposeBinding(RECORD_BINDING, (source, payload: unknown) => {
        const event = this.recording && source.page ? eventFromPage(payload, source.page.url()) : null;
        if (event) this.push(event);
      })
      .catch((err: Error) => {
        // Still registered from before (same connection): it is there, which is all that matters.
        if (!/already registered/i.test(err.message)) console.error(`recording binding: ${err.message}`);
      });
    await Promise.race([exposed, new Promise((resolve) => setTimeout(resolve, 5000))]);
  }

  async startRecording(id: string) {
    if (!id) throw new Error('id is required');
    const ctx = await this.context();
    if (this.recording) await this.stopRecording();
    const rec: Recording = { id, startedAt: Date.now(), seq: 0, events: [], dropped: 0, lastUrl: new WeakMap(), detach: [] };
    this.recording = rec;
    const onPage = (page: Page) => this.watch(page, rec);
    ctx.on('page', onPage);
    rec.detach.push(() => ctx.off('page', onPage));
    // The page the person is looking at comes first: the demonstration starts there.
    const shown = await this.visiblePage();
    if (shown) await this.announce(shown);
    for (const page of ctx.pages().filter((p) => !p.isClosed())) {
      // Tabs left open in the background weren't opened during the demonstration, so they aren't announced.
      if (!rec.lastUrl.has(page)) rec.lastUrl.set(page, page.url());
      this.watch(page, rec);
    }
    return { id, url: shown?.url() ?? null };
  }

  /** Hand over what was recorded since the last call. */
  recordedEvents() {
    const rec = this.recording;
    if (!rec) return { id: null, recording: false, events: [], dropped: 0 };
    const events = rec.events.splice(0);
    const dropped = rec.dropped;
    rec.dropped = 0;
    return { id: rec.id, recording: true, events, dropped };
  }

  async stopRecording() {
    const rec = this.recording;
    if (!rec) return { id: null, events: [], dropped: 0 };
    const out = this.recordedEvents();
    this.recording = null;
    for (const off of rec.detach.splice(0)) off();
    if (this.browser?.isConnected()) {
      for (const page of this.browser.contexts()[0]?.pages() ?? []) {
        for (const frame of page.frames()) await within(2000, frame.evaluate(muteInPage), undefined);
      }
    }
    return { id: rec.id, events: out.events, dropped: out.dropped };
  }

  /**
   * A still of the tab the person is looking at, for a recording. Nothing is brought to the front (they are using the
   * screen), and every field is covered over, so what was typed (passwords above all) never ends up in a picture.
   * Null when no tab is showing.
   */
  async recordingScreenshot(): Promise<PageShot | null> {
    const page = await this.visiblePage();
    if (!page) return null;
    const mask = page.frames().map((f) => f.locator(FIELDS_TO_MASK));
    const buf = await page.screenshot({ type: 'jpeg', quality: 70, scale: 'css', timeout: 20_000, mask, maskColor: '#9aa0a6' });
    const view = await page.evaluate(() => ({
      title: document.title,
      width: innerWidth,
      height: innerHeight,
      scrollY: Math.round(scrollY),
      scrollHeight: document.documentElement.scrollHeight,
    }));
    return { image: buf.toString('base64'), mime: 'image/jpeg', url: page.url(), ...view };
  }

  async describe(ref?: number) {
    const page = await this.page();
    const el = await page.evaluate(describeElement, ref ?? null).catch(() => null);
    return { url: page.url(), element: el };
  }

  /** The element under a point on the screen, for clicks made with the mouse rather than by ref. */
  async describeAt(x: number, y: number) {
    const page = await this.page();
    const el = await page.evaluate(describeElement, { x, y }).catch(() => null);
    return { url: page.url(), element: el };
  }

  async navigate(url: string): Promise<Snapshot> {
    if (!url.trim()) throw new Error('url is required');
    const target = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
    const page = await this.page();
    await page.bringToFront().catch(() => undefined);
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await this.settle(page);
    return this.snapshot();
  }

  async click(ref: number): Promise<Snapshot> {
    const loc = await this.locate(ref);
    await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
    await loc.click({ timeout: 10_000 });
    await this.settle(await this.page());
    return this.snapshot();
  }

  async type(ref: number, text: string, submit: boolean, clear: boolean): Promise<Snapshot> {
    const loc = await this.locate(ref);
    const tag = await loc.evaluate((el) => el.tagName.toLowerCase());
    if (tag === 'select') {
      await loc.selectOption({ label: text }).catch(() => loc.selectOption(text));
    } else if (tag === 'input' || tag === 'textarea') {
      if (clear) await loc.fill(text, { timeout: 10_000 });
      else await loc.pressSequentially(text, { delay: 10 });
    } else {
      await loc.click({ timeout: 10_000 });
      if (clear) await (await this.page()).keyboard.press('ControlOrMeta+A');
      await (await this.page()).keyboard.type(text, { delay: 10 });
    }
    if (submit) await loc.press('Enter');
    await this.settle(await this.page());
    return this.snapshot();
  }

  async press(key: string): Promise<Snapshot> {
    if (!key) throw new Error('key is required');
    const page = await this.page();
    await page.keyboard.press(key);
    await this.settle(page);
    return this.snapshot();
  }

  async scroll(direction: 'up' | 'down', amount: number): Promise<Snapshot> {
    const page = await this.page();
    const screens = Math.min(Math.max(amount || 1, 0.25), 10);
    /** Turn the wheel, and say whether anything scrolled. */
    const wheel = async () => {
      const scrolled = page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            document.addEventListener('scroll', () => resolve(true), { capture: true, once: true });
            setTimeout(() => resolve(false), 500);
          }),
      );
      const moved = within(1500, scrolled, true);
      await page.mouse.wheel(0, (direction === 'down' ? 1 : -1) * screens * 650);
      return moved;
    };
    if (!(await wheel())) {
      // The wheel scrolls what is under the mouse. In apps where only a pane scrolls, that is often not where it is.
      const middle = await page.evaluate(() => ({ x: innerWidth / 2, y: innerHeight / 2 }));
      await page.mouse.move(middle.x, middle.y);
      await wheel();
    }
    await page.waitForTimeout(400);
    return this.snapshot();
  }

  async back(): Promise<Snapshot> {
    const page = await this.page();
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => undefined);
    await this.settle(page);
    return this.snapshot();
  }

  async tabs() {
    const ctx = await this.context();
    const current = await this.page();
    const pages = ctx.pages().filter((p) => !p.isClosed());
    return Promise.all(
      pages.map(async (p, index) => ({ index, url: p.url(), title: await p.title().catch(() => ''), active: p === current })),
    );
  }

  async switchTab(index: number): Promise<Snapshot> {
    const pages = (await this.context()).pages().filter((p) => !p.isClosed());
    const page = pages[index];
    if (!page) throw new Error(`no tab at index ${index}`);
    this.active = page;
    await page.bringToFront();
    return this.snapshot();
  }
}
