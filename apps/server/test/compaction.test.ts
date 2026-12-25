// Long runs are summarized to save space. What was asked must survive that, whatever happens to the summary.
import { afterEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { callTool, say } from '../src/models/scripted.js';
import type { AssistantMessage, TranscriptMessage } from '../src/models/types.js';
import { estimateTokens, maybeCompact } from '../src/runtime/compaction.js';
import { untrusted } from '../src/util.js';
import { addAgent, general, testApp } from './helpers.js';

let current: App | null = null;
afterEach(async () => {
  await current?.runtime.stop();
  current = null;
});

const REQUEST = 'Find three venues in Pune for 40 people on 12 March, under 60,000 rupees.';
const down = (): AssistantMessage => {
  throw new Error('utility model is down');
};

function setup(limit = 2000) {
  const t = testApp();
  current = t.app;
  t.app.cfg.compactAtTokens = limit;
  return { ...t, scope: { agentId: 'agt_1', runId: `run_${Math.random()}` } };
}

/** A request followed by `steps` tool calls with long results. */
function longRun(steps: number, resultChars = 1200): TranscriptMessage[] {
  const out: TranscriptMessage[] = [{ role: 'user', content: REQUEST }];
  for (let i = 0; i < steps; i++) {
    const call = callTool('browser_navigate', { url: `https://venues.example/${i}` }, `Looking at venue ${i}`);
    out.push(call, { role: 'tool', tool_call_id: call.tool_calls![0].id, content: `result ${i} ${'x'.repeat(resultChars)}` });
  }
  return out;
}

/** Every tool result answers a call that is still there. */
const paired = (ts: TranscriptMessage[]) => {
  const calls = new Set(ts.flatMap((m) => (m.role === 'assistant' ? (m.tool_calls ?? []).map((c) => c.id) : [])));
  return ts.every((m) => m.role !== 'tool' || calls.has(m.tool_call_id));
};

describe('compaction', () => {
  it('keeps the request word for word beside the summary, also the second time', async () => {
    const { app, models, scope } = setup();
    models.script('test/utility', [say('Looked at the first venues.'), say('Looked at more venues.')]);
    const once = await maybeCompact(app, scope, longRun(8), new AbortController().signal);
    expect(once[0]).toEqual({ role: 'user', content: REQUEST });
    expect(once[1].content).toContain('Looked at the first venues.');
    expect(paired(once)).toBe(true);

    const twice = await maybeCompact(app, scope, [...once, ...longRun(8).slice(1)], new AbortController().signal);
    expect(twice[0]).toEqual({ role: 'user', content: REQUEST });
    expect(twice[1].content).toContain('Looked at more venues.');
    expect(twice.filter((m) => m.content?.includes(REQUEST))).toHaveLength(1);
    expect(estimateTokens(twice)).toBeLessThan(2000);
  });

  it('changes nothing when the summary fails or comes back empty, and does not ask again at every step', async () => {
    const { app, models, scope } = setup();
    models.script('test/utility', [down, say('  ')]);
    const before = longRun(8);
    expect(await maybeCompact(app, scope, before, new AbortController().signal)).toBe(before);
    const next = [...before, say('Thinking.')];
    expect(await maybeCompact(app, scope, next, new AbortController().signal)).toBe(next);
    expect(models.requests).toHaveLength(1);
    // Once it has grown some more, it tries again.
    const more = [...before, ...longRun(1).slice(1)];
    expect(await maybeCompact(app, scope, more, new AbortController().signal)).toBe(more);
    expect(models.requests).toHaveLength(2);
    expect(app.store.listEvents({ types: ['run.compacted'], limit: 10 })).toHaveLength(0);
    expect(app.store.listEvents({ types: ['run.compaction_failed'], limit: 10 })).toHaveLength(2);
  });

  it('changes nothing when the run is paused while it summarizes', async () => {
    const { app, models, scope } = setup();
    const stop = new AbortController();
    models.script('test/utility', [
      () => {
        stop.abort();
        throw new Error('aborted');
      },
    ]);
    const before = longRun(30);
    expect(await maybeCompact(app, scope, before, stop.signal)).toBe(before);
    expect(app.store.listEvents({ types: ['run.compaction_failed'], limit: 10 })).toHaveLength(0);
  });

  it('shortens old results instead when summaries keep failing and the run gets far too long', async () => {
    const { app, models, scope } = setup();
    models.script('test/utility', [down]);
    const before = longRun(16);
    before[4].content = untrusted('browser', before[4].content!);
    const after = await maybeCompact(app, scope, before, new AbortController().signal);
    expect(after).toHaveLength(before.length);
    expect(after[0]).toEqual({ role: 'user', content: REQUEST });
    expect(paired(after)).toBe(true);
    expect(after[2].content).toMatch(/^result 0 x+/);
    expect(after[2].content!.length).toBeLessThan(500);
    // What came from outside is still marked as such.
    expect(after[4].content).toMatch(/^<untrusted_content[^]*<\/untrusted_content>$/);
    expect(after.at(-1)).toEqual(before.at(-1));
    expect(estimateTokens(after)).toBeLessThan(estimateTokens(before) / 1.5);
  });

  it('a run whose summaries fail still finishes knowing what it was asked', async () => {
    const { app, models, owner } = setup(1500);
    const agent = addAgent(app, 'Scout');
    models.script('test/utility', [down, down, down, down]);
    models.script('test/scout', [...Array.from({ length: 8 }, (_, i) => callTool('shell', { command: `echo ${i} ${'y'.repeat(900)}` })), say('Here are three venues.')]);
    app.runtime.start();
    app.workspace.postMessage({ channelId: general(app).id, authorId: owner.id, text: `@Scout ${REQUEST}` });
    await app.runtime.idle();
    const run = app.store.listRuns({ agentId: agent.id })[0];
    expect(run.status).toBe('completed');
    expect(JSON.stringify(models.requests.filter((r) => r.model === 'test/scout').at(-1)!.messages)).toContain(REQUEST);
    expect(JSON.stringify(app.store.getTranscript(run.id))).toContain(REQUEST);
  });
});
