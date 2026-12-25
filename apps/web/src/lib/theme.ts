// The appearance preference, shared by the profile menu and Settings → General. Stored per browser and applied in
// index.html before React renders, so there is no flash.
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { still } from './motion';

export type Theme = 'dark' | 'light' | 'system';

const listeners = new Set<() => void>();
const current = (): Theme => (document.documentElement.dataset.theme as Theme) || 'dark';

const light = window.matchMedia('(prefers-color-scheme: light)');
const isLight = (theme: Theme) => theme === 'light' || (theme === 'system' && light.matches);

/** `from`: the click that chose it. The new look opens in a circle from there, where the browser can do that. */
export function setTheme(theme: Theme, from?: { clientX: number; clientY: number }) {
  if (!from || still() || !document.startViewTransition || isLight(theme) === isLight(current())) return apply(theme);
  // Picked with the keyboard, a click has no place of its own.
  const [x, y] = from.clientX || from.clientY ? [from.clientX, from.clientY] : [window.innerWidth / 2, window.innerHeight / 2];
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const reveal = document.startViewTransition(() => flushSync(() => apply(theme)));
  reveal.ready.then(
    () =>
      document.documentElement.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 420, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' },
      ),
    () => undefined, // Skipped (another one started): the theme is applied all the same.
  );
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('teambot-theme', theme);
  } catch {
    /* Theme still works when storage is disabled. */
  }
  for (const fn of listeners) fn();
}

export function useTheme(): [Theme, typeof setTheme] {
  const theme = useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, current);
  return [theme, setTheme];
}
