// A short text that changes in place (what an agent is doing, a chat's last message): the new one rises in.
import { useLayoutEffect, useRef } from 'react';
import { play } from '../lib/motion';

export function Swap({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(text);
  useLayoutEffect(() => {
    if (shown.current === text) return;
    shown.current = text;
    play(ref.current, [{ opacity: 0, transform: 'translateY(7px)' }, { opacity: 1, transform: 'none' }], 240);
  }, [text]);
  return (
    <span ref={ref} className={className}>
      {text}
    </span>
  );
}
