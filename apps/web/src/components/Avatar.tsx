// Agents are little blob characters in their own color; people are their initials.
import { Hash } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Agent, Human } from '@teambot/shared';
import { play, still, watchPointer } from '../lib/motion';

/**
 * Agents keep an emoji (Telegram and Slack messages show it). In the app, that emoji picks the blob's shape:
 * the eight emoji the agent editor offers map to the eight shapes in order, any other emoji to one of them.
 */
export const SHAPE_EMOJI = ['🦉', '🦊', '🐙', '🐝', '🐼', '🐱', '🤖', '✨'];

export function shapeOf(avatar: string): number {
  const i = SHAPE_EMOJI.indexOf(avatar);
  if (i !== -1) return i;
  let h = 0;
  for (const ch of avatar) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h % SHAPE_EMOJI.length;
}

interface Shape {
  body: React.ReactNode;
  /** Eye centers. */
  eyes: [number, number][];
  tilt: number;
}

// A 48 × 48 canvas. Bodies are drawn in currentColor so the agent's color fills them.
const SHAPES: Shape[] = [
  { body: <path d="M9 27C8 16 15 8 25 8c10 0 15 7 15 16 0 10-6 17-16 17C15 41 9.6 35 9 27z" />, eyes: [[23, 20], [31, 19]], tilt: 10 },
  { body: <path d="M7 24c0-8 6-13 13-12 4 .5 6 3 10 2 6-1 11 3 11 10 0 10-8 17-18 17S7 34 7 24z" />, eyes: [[24, 22], [32, 21]], tilt: 6 },
  { body: <path d="M13 40c-3-4-3-10-3-16 0-11 6-18 14-18s14 7 14 18c0 6 0 12-3 16-3 3-6 0-11 0s-8 3-11 0z" />, eyes: [[20, 19], [28, 19]], tilt: 0 },
  { body: <path d="M5 29c0-9 8-15 19-15s19 6 19 15c0 7-6 11-19 11S5 36 5 29z" />, eyes: [[22, 24], [30, 24]], tilt: -4 },
  {
    body: (
      <>
        <circle cx="16" cy="28" r="10" />
        <circle cx="30" cy="23" r="13" />
      </>
    ),
    eyes: [[28, 20], [35, 20]],
    tilt: 8,
  },
  { body: <path d="M24 5c6 7 16 13 16 23 0 8-7 14-16 14S8 36 8 28C8 18 18 12 24 5z" />, eyes: [[20, 27], [28, 27]], tilt: -6 },
  { body: <path d="M10 37c-4 0-6-3-6-7 0-4 3-6 6-6 0-8 6-13 14-13 6 0 10 3 12 8 5 0 9 4 9 9s-4 9-9 9H10z" />, eyes: [[22, 24], [30, 24]], tilt: 4 },
  { body: <rect x="8" y="8" width="32" height="32" rx="13" transform="rotate(-9 24 24)" />, eyes: [[21, 21], [29, 20]], tilt: -9 },
];

/** How an agent feels, which is how it is doing: the eyes and the body show it. */
export type Mood = 'idle' | 'working' | 'waiting' | 'asleep' | 'upset' | 'happy';

const MOOD: Record<Agent['status'], Mood> = { idle: 'idle', working: 'working', waiting: 'waiting', paused: 'asleep', over_budget: 'asleep', error: 'upset' };

/** Eyes drawn as a line, around their own center: closed, smiling, worried (its inner end up). */
const EYE_LINE: Partial<Record<Mood, (left: boolean) => string>> = {
  asleep: () => 'M-3 0Q0 2.8 3 0',
  happy: () => 'M-3 1.4Q0-3.4 3 1.4',
  upset: (left) => (left ? 'M-2.7 1.3L2.7-1.3' : 'M-2.7-1.3L2.7 1.3'),
};

/** Now and then, and never quite in step with the others. Nothing runs in between. */
function useBlink(lids: React.RefObject<SVGGElement | null>, on: boolean, often: boolean) {
  useEffect(() => {
    if (!on || still()) return;
    let timer: ReturnType<typeof setTimeout>;
    const later = () => {
      timer = setTimeout(() => {
        const twice = Math.random() < 0.2;
        if (!document.hidden) play(lids.current, [{ transform: 'none' }, { transform: 'scaleY(0.08)' }, { transform: 'none' }], 190, { easing: 'ease-in-out', iterations: twice ? 2 : 1 });
        later();
      }, (often ? 2400 : 9000) + Math.random() * (often ? 5600 : 16_000));
    };
    later();
    return () => clearTimeout(timer);
  }, [lids, on, often]);
}

/**
 * `mood`: how it feels; without one it is only a picture of the agent. `alive`: a large one that has your attention (a
 * profile, an empty chat). It breathes, its eyes follow the pointer, and it likes being clicked.
 */
export function Blob({ color, shape, size, mood, alive = false }: { color: string; shape: number; size: number; mood?: Mood; alive?: boolean }) {
  const s = SHAPES[shape % SHAPES.length];
  const svg = useRef<SVGSVGElement>(null);
  const look = useRef<SVGGElement>(null);
  const lids = useRef<SVGGElement>(null);
  const [petted, setPetted] = useState(0);
  const shown = petted ? 'happy' : (mood ?? 'idle');
  const open = !EYE_LINE[shown];
  useBlink(lids, open && (alive || !!mood), alive || shown !== 'idle');

  useEffect(() => {
    if (!alive || !open || shown === 'working' || still()) return;
    const eyes = look.current;
    const stop = watchPointer((x, y) => {
      const r = svg.current?.getBoundingClientRect();
      if (!r || !eyes) return;
      const [dx, dy] = [x - r.left - r.width / 2, y - r.top - r.height / 2];
      const far = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, far / 180) * 3;
      eyes.style.transform = `translate(${((dx / far) * reach).toFixed(2)}px, ${((dy / far) * reach).toFixed(2)}px)`;
    });
    return () => {
      stop();
      if (eyes) eyes.style.transform = '';
    };
  }, [alive, open, shown]);

  useEffect(() => {
    if (!petted) return;
    const timer = setTimeout(() => setPetted(0), 1100);
    return () => clearTimeout(timer);
  }, [petted]);

  return (
    <svg
      ref={svg}
      className={`blob ${shown} ${alive ? 'alive' : ''}`}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      style={{ color }}
      onPointerDown={alive ? () => (setPetted((n) => n + 1), play(svg.current, SQUISH, 520)) : undefined}
    >
      <g className="blob-all">
        <g className="blob-body" fill="currentColor">
          {s.body}
        </g>
        <g ref={look} className="blob-look">
          <g ref={lids} className="blob-lids">
            {s.eyes.map(([x, y], i) => {
              const line = EYE_LINE[shown];
              return line ? (
                <path key={i} d={line(i === 0)} transform={`translate(${x} ${y + 1})`} fill="none" stroke="#0b0b0b" strokeWidth="1.9" strokeLinecap="round" />
              ) : (
                <ellipse key={i} cx={x} cy={y} rx={shown === 'waiting' ? 2.7 : 2.3} ry={shown === 'waiting' ? 4.2 : 3.5} fill="#0b0b0b" transform={`rotate(${s.tilt} ${x} ${y})`} />
              );
            })}
          </g>
        </g>
      </g>
    </svg>
  );
}

const SQUISH: Keyframe[] = [
  { transform: 'none', transformOrigin: '50% 100%' },
  { transform: 'scale(1.1, 0.84)', transformOrigin: '50% 100%', offset: 0.22 },
  { transform: 'scale(0.96, 1.06) translateY(-4%)', transformOrigin: '50% 100%', offset: 0.55 },
  { transform: 'none', transformOrigin: '50% 100%' },
];

/** An agent's mood, with a moment of joy when it finishes a job. */
function useMood(status: Agent['status'] | undefined): Mood {
  const before = useRef(status);
  const [cheering, setCheering] = useState(false);
  useEffect(() => {
    const finished = before.current === 'working' && status === 'idle';
    before.current = status;
    setCheering(finished);
    if (!finished) return;
    const timer = setTimeout(() => setCheering(false), 1900);
    return () => clearTimeout(timer);
  }, [status]);
  return cheering ? 'happy' : status ? MOOD[status] : 'idle';
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/**
 * `status` shows how an agent is doing: its mood and a dot ('mood' leaves out the dot). Without it (beside each message,
 * say) an agent is only its look, so a long chat stays quiet. `alive`: see Blob.
 */
export function Avatar({ member, size = 28, status = false, alive = false }: { member: Agent | Human | undefined; size?: number; status?: boolean | 'mood'; alive?: boolean }) {
  const mood = useMood(member?.kind === 'agent' ? member.status : undefined);
  if (!member || member.kind === 'human') {
    return (
      <span className="avatar human" style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }} title={member?.name}>
        {member ? initials(member.name) : '?'}
      </span>
    );
  }
  return (
    <span className={`avatar ${alive ? 'alive' : ''}`} style={{ width: size, height: size, '--agent': member.color } as CSSProperties} title={`${member.name} · ${STATUS_LABEL[member.status]}`}>
      <Blob color={member.color} shape={shapeOf(member.avatar)} size={size} mood={status || alive ? mood : undefined} alive={alive} />
      {status === true && <span className={`status-dot ${member.status}`} />}
    </span>
  );
}

/** A group conversation: two of its agents side by side, or a # when it has none. */
export function GroupAvatar({ agents, size = 40, status = false, alive = false }: { agents: Agent[]; size?: number; status?: boolean; alive?: boolean }) {
  if (!agents.length) {
    return (
      <span className="avatar group-hash" style={{ width: size, height: size }}>
        <Hash size={Math.round(size * 0.45)} />
      </span>
    );
  }
  const small = Math.round(size * 0.68);
  return (
    <span className="avatar group-avatar" style={{ width: size, height: size }}>
      {agents.slice(0, 2).map((a, i) => (
        <span key={a.id} className={`group-member m${i}`} style={agents.length === 1 ? { inset: 0, margin: 'auto' } : undefined}>
          <GroupMember agent={a} size={agents.length === 1 ? size : small} status={status} alive={alive} />
        </span>
      ))}
    </span>
  );
}

function GroupMember({ agent, size, status, alive }: { agent: Agent; size: number; status: boolean; alive: boolean }) {
  const mood = useMood(agent.status);
  return <Blob color={agent.color} shape={shapeOf(agent.avatar)} size={size} mood={status || alive ? mood : undefined} alive={alive} />;
}

export const STATUS_LABEL: Record<Agent['status'], string> = {
  idle: 'Idle',
  working: 'Working',
  waiting: 'Waiting for you',
  paused: 'Paused',
  over_budget: 'Over budget',
  error: 'Error',
};

export function StatusBadge({ agent }: { agent: Agent }) {
  const kind = { idle: '', working: 'ok', waiting: 'warn', paused: '', over_budget: 'warn', error: 'danger' }[agent.status];
  const label = agent.takeoverBy ? 'You have control' : STATUS_LABEL[agent.status];
  return <span className={`badge ${kind}`}>{label}</span>;
}
