// Long runs: when the transcript gets big, summarize the older part with a cheap model and keep
// the recent tail verbatim. Tool calls and their results are never split.
import type { App } from '../app.js';
import type { TranscriptMessage, Usage } from '../models/types.js';
import { errorMessage } from '../util.js';

export const estimateTokens = (messages: unknown[]) => Math.ceil(JSON.stringify(messages).length / 3.5);

function render(m: TranscriptMessage): string {
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
  if (m.role === 'assistant') {
    const calls = (m.tool_calls ?? []).map((c) => `  → ${c.function.name}(${clip(c.function.arguments, 400)})`).join('\n');
    return `ASSISTANT: ${clip(m.content ?? '', 2000)}${calls ? `\n${calls}` : ''}`;
  }
  if (m.role === 'tool') return `TOOL RESULT: ${clip(m.content, 1500)}`;
  return `USER: ${clip(m.content, 3000)}`;
}

const SUMMARY_HEAD = '[Summary of your earlier work in this run]';
const isSummary = (m: TranscriptMessage | undefined) => m?.role === 'user' && m.content.startsWith(SUMMARY_HEAD);

/** The start of the text, with a note of what is missing. */
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters left out to save space)` : s);

/** How much of an old tool result stays when a run has to be shortened without a summary. */
const OLD_RESULT_CHARS = 300;
function shortened(m: TranscriptMessage): TranscriptMessage {
  // Well over the length kept, so one that was shortened before isn't cut again.
  if (m.role !== 'tool' || m.content.length < OLD_RESULT_CHARS * 2) return m;
  // Outside content stays marked as such: its closing tag was at the end.
  const close = m.content.match(/<\/untrusted_content>\s*$/)?.[0] ?? '';
  return { ...m, content: `${clip(m.content.slice(0, m.content.length - close.length), OLD_RESULT_CHARS)}${close && `\n${close}`}` };
}

/** Runs whose summary failed, and their size then: asking again at every step would only slow them down. */
const failedAt = new Map<string, number>();

/**
 * The transcript to go on with: the same one while it is small enough. When it isn't, the request that started the run
 * stays word for word, the older steps become a summary, and the recent ones stay as they are. When no summary can be
 * made nothing is lost: the transcript stays whole, and only one far over the limit has its old tool results shortened.
 */
export async function maybeCompact(
  app: App,
  scope: { agentId: string; runId: string },
  transcript: TranscriptMessage[],
  signal: AbortSignal,
): Promise<TranscriptMessage[]> {
  const limit = app.cfg.compactAtTokens;
  const size = estimateTokens(transcript);
  if (size < limit || size < (failedAt.get(scope.runId) ?? 0) + limit * 0.1) return transcript;

  // Keep roughly the last third verbatim, starting at a message that is not a tool result.
  const keepBudget = limit * 0.35;
  let cut = transcript.length;
  let kept = 0;
  while (cut > 1 && kept < keepBudget) {
    cut -= 1;
    kept += estimateTokens([transcript[cut]]);
  }
  while (cut < transcript.length && transcript[cut].role === 'tool') cut += 1;
  const request = transcript[0]?.role === 'user' && !isSummary(transcript[0]) ? transcript[0] : null;
  // The request, and the summary made last time, are what a new summary would only repeat.
  const settled = request && isSummary(transcript[1]) ? 2 : 1;
  if (cut <= settled || cut >= transcript.length) return transcript;

  const head = transcript.slice(0, cut);
  const tail = transcript.slice(cut);
  let summary: string | undefined;
  let usage: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  let error = 'the summary came back empty';
  try {
    const res = await app.models.chat({
      model: app.cfg.utilityModel,
      signal,
      maxTokens: 2000,
      messages: [
        {
          role: 'system',
          content:
            'You compress the work log of an AI agent so it can keep working. Write a dense summary: the goal and who asked, what has been done, key facts and findings (URLs, file paths, names, numbers), decisions, what is still open, and the immediate next step. Quote later instructions from people word for word. Do not invent anything.',
        },
        { role: 'user', content: head.map(render).join('\n\n') },
      ],
    });
    summary = res.message.content?.trim();
    usage = res.usage;
  } catch (err) {
    // Paused or cancelled: not a failure, and the run needs its transcript as it was.
    if (signal.aborted) return transcript;
    error = errorMessage(err);
  }

  if (!summary) {
    failedAt.set(scope.runId, size);
    const shorten = size >= limit * 2;
    app.bus.emit('run.compaction_failed', scope, { error, shortened: shorten, ...usage });
    return shorten ? [...head.map(shortened), ...tail] : transcript;
  }

  failedAt.delete(scope.runId);
  const next: TranscriptMessage[] = [
    // As many characters as the limit has tokens: a pasted document can't take up more than about a third of it.
    ...(request ? [{ ...request, content: clip(request.content, limit) }] : []),
    { role: 'user', content: `${SUMMARY_HEAD}\n${summary}` },
    ...tail,
  ];
  app.bus.emit('run.compacted', scope, { before: size, after: estimateTokens(next), dropped: head.length, ...usage });
  return next;
}
