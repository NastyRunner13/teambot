// Motion shared across the app. Most of it is CSS (the "motion" part of styles.css); here are the moves CSS can't make
// on its own: things leaving after React removed them, and lists changing order. Everything stays still when the
// system asks for reduced motion.
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Message } from '@teambot/shared';

/** Quick to start and soft to land; the same curve as --ease in styles.css. */
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
export const still = () => reduced.matches;

export function play(el: Element | null | undefined, frames: Keyframe[], ms: number, options: KeyframeAnimationOptions = {}) {
  return !el || still() ? undefined : el.animate(frames, { duration: ms, easing: EASE, ...options });
}

/**
 * Plays `ref`'s element out when its component goes (`when`, asked at that moment, can say not to). React has removed
 * the element by then, so a lifeless copy of the moment stays behind just long enough to leave.
 */
export function useExit(ref: RefObject<HTMLElement | null>, frames: Keyframe[], ms: number, when?: () => boolean) {
  const ask = useRef(when);
  ask.current = when;
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el && (ask.current?.() ?? true)) playOut(el, frames, ms);
    };
    // The frames of one kind of element never change.
  }, []);
}

/** `el` must still be in the page. Nothing happens if it turns out to stay (React's StrictMode rehearsing effects). */
function playOut(el: HTMLElement, frames: Keyframe[], ms: number) {
  if (still() || document.hidden || !el.isConnected) return;
  const at = el.getBoundingClientRect();
  if (!at.width || !at.height) return;
  const scrolled = [el, ...el.querySelectorAll('*')].filter((n) => n.scrollTop > 0).map((n) => [n, n.scrollTop] as const);
  queueMicrotask(() => {
    if (el.isConnected) return;
    // Back in the page, a frame would load all over again.
    for (const frame of el.querySelectorAll('iframe')) frame.remove();
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    el.classList.add('leaving');
    // A closed dialog is hidden: shown again, but no longer above everything.
    if (el instanceof HTMLDialogElement) el.setAttribute('open', '');
    Object.assign(el.style, { position: 'fixed', inset: 'auto', left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px`, maxHeight: 'none', margin: '0', transform: 'none' });
    document.body.append(el);
    for (const [n, top] of scrolled) n.scrollTop = top;
    const gone = () => el.remove();
    el.animate(frames, { duration: ms, easing: 'ease-in', fill: 'forwards' }).finished.then(gone, gone);
  });
}

/**
 * The messages that were here when the conversation opened: any other one arrived while you watched, and plays in.
 * Null until the conversation has loaded.
 */
export function useOpenedWith(key: string, messages: Message[], loaded: boolean): Set<string> | null {
  const opened = useRef<{ key: string; ids: Set<string> } | null>(null);
  if (loaded && opened.current?.key !== key) opened.current = { key, ids: new Set(messages.map((m) => m.id)) };
  return opened.current?.key === key ? opened.current.ids : null;
}

/** The children marked data-row glide to their new place when their order changes, and new ones fade in. */
export function useReorder(ref: RefObject<HTMLElement | null>) {
  const places = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const rows = [...(ref.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
    const before = places.current;
    const now = new Map(rows.map((r) => [r.dataset.row!, r.offsetTop]));
    places.current = now;
    // Other rows can move without a new order (a taller row, the sidebar folding): those just move.
    if (!before || [...before.keys()].join() === [...now.keys()].join()) return;
    for (const row of rows) {
      const from = before.get(row.dataset.row!);
      if (from === undefined) play(row, [{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], 260);
      else if (from !== row.offsetTop) play(row, [{ transform: `translateY(${from - row.offsetTop}px)` }, { transform: 'none' }], 320);
    }
  });
}

type Look = (x: number, y: number) => void;
const watchers = new Set<Look>();
let frame = 0;
const onPointer = (e: PointerEvent) => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    for (const look of watchers) look(e.clientX, e.clientY);
  });
};

/** Where the pointer is, at most once a frame. Returns how to stop. */
export function watchPointer(look: Look) {
  if (!watchers.size) window.addEventListener('pointermove', onPointer, { passive: true });
  watchers.add(look);
  return () => {
    watchers.delete(look);
    if (!watchers.size) window.removeEventListener('pointermove', onPointer);
  };
}
