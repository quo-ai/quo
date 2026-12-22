import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../cloud/api';
import { ProviderError } from '../../providers/errors';
import { runAgent } from '../loop';
import { isPassing } from '../retry';
import type { StepReply } from '../types';
import { call, reply, script, user } from './script';

describe('a request that fails', () => {
  const read = (id: string) => reply({ toolCalls: [call(id, 'read_file', { path: id })], finish: 'tool_calls' });
  /** Fails where the list has an error, otherwise replies. */
  function flaky(list: (StepReply | Error)[], waits = [0, 0, 0]) {
    const s = script([]);
    let at = 0;
    s.deps.retryWaits = waits;
    s.deps.askModel = async (messages, onText) => {
      s.asked.push(messages);
      const next = list[at++];
      if (next instanceof Error) {
        onText('Half a sen');
        throw next;
      }
      return next;
    };
    return s;
  }
  const cut = () => new ApiError(0, 'connection_cut', 'The connection dropped.');

  it('for a passing reason is tried again once there is work to lose, saying so while it waits; tools don’t run twice', async () => {
    const s = flaky([read('a'), cut(), new ProviderError(502, 'provider_failed', 'Overloaded', 'x'), new ProviderError(429, 'provider_limit', 'Too fast', 'x'), reply({ content: 'Done.' })]);
    const outcome = await runAgent(user, s.deps);
    expect(outcome.text).toBe('Done.');
    expect(s.ran).toHaveLength(1);
    expect(new Set(s.asked.slice(1).map(m => JSON.stringify(m))).size).toBe(1); // the same request each time
    const said = s.updates.flatMap(u => u.steps.filter(step => /Trying again/.test(step.title)).map(step => step.title));
    expect(said).toEqual(['The connection dropped. Trying again in 0s…', 'The provider had a problem. Trying again in 0s…', 'The provider asked to slow down. Trying again in 0s…']);
    expect(outcome.steps.map(step => step.tool)).toEqual(['read_file']); // the hitch leaves no step behind
    expect(s.updates.at(-1)?.text).toBe('Done.');
  });

  it('isn’t tried again before the first step (the chat handles it), after the last wait, or for a reason that stays', async () => {
    await expect(runAgent(user, flaky([cut(), reply({ content: 'x' })]).deps)).rejects.toMatchObject({ code: 'connection_cut' });
    expect((await runAgent(user, { ...flaky([cut(), reply({ content: 'x' })]).deps, retryFrom: 0 })).text).toBe('x');
    const tired = flaky([read('a'), cut(), cut(), cut(), cut(), reply({ content: 'x' })]);
    await expect(runAgent(user, tired.deps)).rejects.toMatchObject({ code: 'connection_cut' });
    expect(tired.asked).toHaveLength(5);
    const broke = flaky([read('a'), new ApiError(402, 'insufficient_credits', 'No credits'), reply({ content: 'x' })]);
    await expect(runAgent(user, broke.deps)).rejects.toMatchObject({ code: 'insufficient_credits' });
    expect(broke.asked).toHaveLength(2);
  });

  it('stops waiting the moment the person stops', async () => {
    const s = flaky([read('a'), cut(), reply({ content: 'x' })], [60_000]);
    const working = runAgent(user, s.deps);
    await vi.waitFor(() => expect(s.updates.some(u => u.steps.some(step => /Trying again in 60s/.test(step.title)))).toBe(true));
    s.controller.abort();
    expect(await working).toMatchObject({ stopped: true });
    expect(s.asked).toHaveLength(2);
  });

  it('is told apart: busy, too fast or cut off may pass; a used-up allowance, a missing model or key, and Claude Code’s own don’t', () => {
    for (const error of [cut(), new ApiError(0, 'offline', ''), new ApiError(502, 'upstream_error', ''), new ApiError(503, 'http_503', ''), new ProviderError(429, 'provider_limit', '', 'x'), new ProviderError(500, 'provider_server', '', 'x'), new ProviderError(0, 'provider_unreachable', '', 'x')]) expect(isPassing(error), error.message).toBe(true);
    for (const error of [new ApiError(429, 'free_limit', ''), new ApiError(429, 'free_budget', ''), new ApiError(402, 'insufficient_credits', ''), new ApiError(503, 'setup_required', ''), new ApiError(502, 'model_unavailable', ''), new ProviderError(402, 'provider_credit', '', 'x'), new ProviderError(200, 'provider_refused', '', 'x'), new ProviderError(502, 'claude_failed', '', 'claude'), new ProviderError(429, 'claude_limit', '', 'claude'), new ProviderError(401, 'provider_auth', '', 'x'), new Error('x'), null]) expect(isPassing(error)).toBe(false);
  });

  it('is never tried again on an offline model: its route has loaded it once more by then (agent/local.ts)', () => {
    for (const error of [new ProviderError(0, 'engine_stopped', '', 'local'), new ProviderError(0, 'provider_unreachable', '', 'local'), new ProviderError(500, 'provider_server', '', 'local')]) expect(isPassing(error)).toBe(false);
  });
});
