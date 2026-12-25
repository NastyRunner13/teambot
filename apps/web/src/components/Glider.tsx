// The highlight behind the current item of a group (a tab, a segment, a conversation), which slides to the next one
// you pick. Put it last inside the group; the group is its positioned ancestor.
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { play } from '../lib/motion';

const CURRENT = '.active, [aria-pressed="true"], [aria-selected="true"]';

export function Glider({ style }: { style?: CSSProperties }) {
  const ref = useRef<HTMLSpanElement>(null);
  const at = useRef<{ x: number; y: number; w: number; h: number } | null>(null);

  function place(slide: boolean) {
    const el = ref.current!;
    const current = el.parentElement!.querySelector<HTMLElement>(CURRENT);
    const from = at.current;
    // Nothing is picked, or the group isn't showing.
    if (!current?.offsetWidth) {
      el.style.opacity = '0';
      at.current = null;
      return;
    }
    const to = { x: current.offsetLeft, y: current.offsetTop, w: current.offsetWidth, h: current.offsetHeight };
    at.current = to;
    const move = (r: typeof to) => ({ transform: `translate(${r.x}px, ${r.y}px)` });
    const size = (r: typeof to) => ({ width: `${r.w}px`, height: `${r.h}px` });
    Object.assign(el.style, move(to), size(to), { opacity: '1' });
    if (!slide || !from) return;
    // Sizes only when they differ: animating them lays the page out again on every frame.
    const resized = from.w !== to.w || from.h !== to.h;
    if (resized) play(el, [{ ...move(from), ...size(from) }, { ...move(to), ...size(to) }], 320);
    else if (from.x !== to.x || from.y !== to.y) play(el, [move(from), move(to)], 320);
  }

  useLayoutEffect(() => place(true));
  useEffect(() => {
    // Fonts loading or the sidebar folding move the items without a pick.
    const observer = new ResizeObserver(() => place(false));
    observer.observe(ref.current!.parentElement!);
    return () => observer.disconnect();
  }, []);

  return <span ref={ref} className="glider" style={style} aria-hidden="true" />;
}
