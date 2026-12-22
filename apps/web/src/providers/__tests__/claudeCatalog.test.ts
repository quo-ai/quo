import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeModel, ClaudeModelList, ClaudeStatus, DesktopClaude } from '../../native';
import { installLocalStorage } from './helpers';

vi.mock('../../ui/Toasts', () => ({ toast: () => {} }));
installLocalStorage();

const EFFORTS = { efforts: ['low', 'medium', 'high'], default: 'medium', off: false };
const row = (id: string, resolved: string, more: Partial<ClaudeModel> = {}): ClaudeModel => ({ id, name: id[0].toUpperCase() + id.slice(1), description: '', pinned: false, thinking: EFFORTS, resolved, contextTokens: 200_000, ...more });
const version = (id: string, more: Partial<ClaudeModel> = {}): ClaudeModel => ({ id, name: `Claude ${id}`, description: '', pinned: true, thinking: { efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high', off: true }, contextTokens: 1_000_000, ...more });
/** What Claude Code says at first, and once Quo has asked about the newer model. */
const OPUS_55 = row('opus', 'claude-opus-5-5');
const OPUS_56 = row('opus', 'claude-opus-5-6', { runs: 'claude-opus-5-6', contextTokens: 1_000_000 });
const ready = (patch: Partial<ClaudeStatus> = {}): ClaudeStatus => ({ installed: true, signedIn: true, kind: 'subscription', plan: 'max', program: 'copy-1', models: [OPUS_56], refused: [], ...patch });
const list = (models: ClaudeModel[], patch: Partial<ClaudeModelList> = {}): ClaudeModelList => ({ models, refused: [], complete: true, ...patch });

/** A desktop app whose Claude Code answers `status`, then `full` (when let go), and `all` for every version. */
function install({ status = ready(), full = null, all = null, version: app = '1.9.8' }: { status?: ClaudeStatus; full?: ClaudeModelList | null; all?: ClaudeModelList | null; version?: string } = {}) {
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  const state = { status, full, all };
  const bridge = {
    status: vi.fn(async ({ check }: { check: boolean; again?: boolean }) => ({ ok: check ? state.status : { installed: state.status.installed, program: state.status.program } })),
    models: vi.fn(async (options?: { all?: boolean }) => {
      if (options?.all) return { ok: state.all };
      await held;
      return { ok: state.full };
    }),
    request: vi.fn(),
    abort: vi.fn(),
    onEvent: () => () => {},
  } satisfies DesktopClaude;
  (globalThis as { window?: unknown }).window = { quoDesktop: { claude: bridge, version: app, platform: 'linux' } };
  const started = () => bridge.status.mock.calls.filter(([options]) => options.check).length;
  return { bridge, release, state, started };
}
const stored = () => JSON.parse(localStorage.getItem('quo.claudeModels')!) as { models: ClaudeModel[]; at: number; allAt?: number };
const keep = (models: ClaudeModel[], patch: Record<string, unknown> = {}) => localStorage.setItem('quo.claudeModels', JSON.stringify({ models, at: Date.now(), app: '1.9.8', program: 'copy-1', login: 'subscription|max', ...patch }));
const load = async () => {
  vi.resetModules();
  return { ...(await import('../claudeCatalog')), ...(await import('../ownModels')), ...(await import('../claudeAgent')) };
};

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('Claude Agent’s model list', () => {
  it('shows Claude Code’s own rows at once the first time, then the newer models it was asked about', async () => {
    const { release } = install({ status: ready({ models: [OPUS_55], checking: true }), full: list([OPUS_56, version('claude-opus-5-6')]) });
    const { refreshClaudeModels } = await load();
    const seen: ClaudeStatus[] = [];
    const done = refreshClaudeModels(status => seen.push(status));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(stored().models.map(model => model.resolved)).toEqual(['claude-opus-5-5']);
    release();
    expect((await done).checking).toBe(false);
    expect(stored().models.map(model => model.id)).toEqual(['opus', 'claude-opus-5-6']);
    expect(stored().models[0].resolved).toBe('claude-opus-5-6');
  });

  it('never goes back to the older model while it asks again, and keeps versions it hears nothing about', async () => {
    keep([OPUS_56, version('claude-opus-5-6'), version('claude-opus-4-8'), version('claude-fable-5')]);
    const { release } = install({ status: ready({ models: [OPUS_55], checking: true }), full: list([OPUS_56, version('claude-opus-5-6')], { refused: ['claude-fable-5'] }) });
    const { refreshClaudeModels } = await load();
    let told = false;
    const done = refreshClaudeModels(() => (told = true));
    await vi.waitFor(() => expect(told).toBe(true));
    expect(stored().models[0].resolved).toBe('claude-opus-5-6');
    release();
    await done;
    expect(stored().models.map(model => model.id)).toEqual(['opus', 'claude-opus-5-6', 'claude-opus-4-8']);
  });

  it('forgets what another sign-in could use', async () => {
    keep([OPUS_56, version('claude-opus-4-8')]);
    install({ status: ready({ plan: 'pro', models: [row('sonnet', 'claude-sonnet-5-6')] }) });
    const { refreshClaudeModels } = await load();
    await refreshClaudeModels();
    expect(stored().models.map(model => model.id)).toEqual(['sonnet']);
  });

  it('gives a model in use its exact name, window and Thinking, as they are now', async () => {
    install({ status: ready({ models: [OPUS_56, version('claude-opus-4-8')] }) });
    const { refreshClaudeModels, addOwnModel, getOwnModel, CLAUDE_AGENT } = await load();
    addOwnModel(CLAUDE_AGENT, 'opus', { name: 'Opus' });
    addOwnModel(CLAUDE_AGENT, 'claude-opus-4-8');
    await refreshClaudeModels();
    expect(getOwnModel('claude-agent:opus')).toMatchObject({ name: 'Claude Opus 5.6', apiModel: 'opus', contextTokens: 1_000_000, thinking: ['low', 'medium', 'high'] });
    expect(getOwnModel('claude-agent:claude-opus-4-8')).toMatchObject({ contextTokens: 1_000_000, thinking: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], thinkingDefault: 'high' });
  });

  it('asks for the newest model by its own name only where Claude Code’s short name means an older one', async () => {
    keep([OPUS_56, row('sonnet', 'claude-sonnet-5-6'), version('claude-opus-5-5')]);
    install();
    const { runsAs } = await load();
    expect([runsAs('opus'), runsAs('sonnet'), runsAs('claude-opus-5-5'), runsAs('typed-by-hand')]).toEqual(['claude-opus-5-6', 'sonnet', 'claude-opus-5-5', 'typed-by-hand']);
  });
});

describe('keeping the list up to date by itself', () => {
  it('happens for someone who uses Claude Agent, and never starts Claude Code for someone who doesn’t', async () => {
    const { bridge, started } = install();
    const first = await load();
    await first.refreshClaudeModelsIfOld();
    expect(bridge.status).not.toHaveBeenCalled();
    first.addOwnModel(first.CLAUDE_AGENT, 'opus');
    await first.refreshClaudeModelsIfOld();
    expect(started()).toBe(1);
  });

  it('happens at once after an update of Quo or of Claude Code, and after some hours; otherwise it only looks', async () => {
    const asked = async (patch: Record<string, unknown>, setup: Parameters<typeof install>[0] = {}) => {
      keep([OPUS_56], patch);
      const { started } = install(setup);
      const { refreshClaudeModelsIfOld } = await load();
      await refreshClaudeModelsIfOld();
      return started();
    };
    expect(await asked({})).toBe(0);
    expect(await asked({ app: '1.9.7' })).toBe(1);
    expect(await asked({ program: 'copy-0' })).toBe(1);
    expect(await asked({ at: Date.now() - 7 * 3_600_000 })).toBe(1);
    expect(await asked({ at: Date.now() - 5 * 3_600_000 })).toBe(0);
    // A list from an older Quo: without exact models, or without how they think.
    keep([{ ...OPUS_56, resolved: undefined }]);
    const { started } = install();
    await (await load()).refreshClaudeModelsIfOld();
    expect(started()).toBe(1);
  });

  it('happens again in an app that stays open, but not over and over when nothing comes of it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    keep([OPUS_56]);
    const { started, state } = install();
    const { refreshClaudeModelsIfOld } = await load();
    await refreshClaudeModelsIfOld();
    expect(started()).toBe(0);
    vi.setSystemTime(Date.now() + 7 * 3_600_000);
    await Promise.all([refreshClaudeModelsIfOld(), refreshClaudeModelsIfOld()]);
    expect(started()).toBe(1);
    state.status = { installed: true, signedIn: false, program: 'copy-1', models: [] }; // signed out since
    vi.setSystemTime(Date.now() + 7 * 3_600_000);
    await refreshClaudeModelsIfOld();
    await refreshClaudeModelsIfOld();
    expect(started()).toBe(2);
    expect(stored().models.map(model => model.id)).toEqual(['opus']); // what was known stays
    state.status = ready({ program: 'copy-2' }); // updated: asked at once
    await refreshClaudeModelsIfOld();
    expect(started()).toBe(3);
  });

  it('tries again soon after a lost connection cut the check short', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    keep([OPUS_55], { at: 1 });
    const { started, release, state } = install({ status: ready({ models: [OPUS_55], checking: true }), full: list([OPUS_55], { complete: false }) });
    release();
    const { refreshClaudeModelsIfOld } = await load();
    await refreshClaudeModelsIfOld();
    await refreshClaudeModelsIfOld();
    expect(started()).toBe(1);
    state.full = list([OPUS_56]);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await refreshClaudeModelsIfOld();
    expect(started()).toBe(2);
    expect(stored().models[0].resolved).toBe('claude-opus-5-6');
  });
});

describe('the older versions', () => {
  it('are asked about when someone opens them: once for all who wait, and not again for a week', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    keep([OPUS_56, version('claude-opus-5-6')]);
    const { bridge } = install({ all: list([OPUS_56, version('claude-opus-4-8'), version('claude-opus-5-6'), version('claude-opus-5')]) });
    const { loadClaudeVersions } = await load();
    await Promise.all([loadClaudeVersions(), loadClaudeVersions()]);
    expect(stored().models.map(model => model.id)).toEqual(['opus', 'claude-opus-5-6', 'claude-opus-5', 'claude-opus-4-8']);
    await loadClaudeVersions();
    expect(bridge.models).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 8 * 24 * 3_600_000);
    await loadClaudeVersions();
    expect(bridge.models).toHaveBeenCalledTimes(2);
  });

  it('are asked about again after the person pressed “Check again”, which tries the refused ones once more', async () => {
    keep([OPUS_56], { allAt: Date.now() });
    const { bridge } = install({ all: list([OPUS_56]) });
    const { loadClaudeVersions, refreshClaudeModels } = await load();
    await loadClaudeVersions();
    expect(bridge.models).not.toHaveBeenCalled();
    await refreshClaudeModels(undefined, true);
    expect(bridge.status).toHaveBeenLastCalledWith({ check: true, again: true });
    await loadClaudeVersions();
    expect(bridge.models).toHaveBeenCalledWith({ all: true });
  });

  it('stay as they were known when the asking failed', async () => {
    keep([OPUS_56, version('claude-opus-4-8')]);
    const { bridge } = install({ all: list([OPUS_56], { complete: false }) });
    const { loadClaudeVersions } = await load();
    await loadClaudeVersions();
    expect(stored().models.map(model => model.id)).toEqual(['opus', 'claude-opus-4-8']);
    await loadClaudeVersions();
    expect(bridge.models).toHaveBeenCalledTimes(2); // not taken for an answer
  });
});
