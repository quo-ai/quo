import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { ClaudeStatus } from '../native';
import { CLAUDE_AGENT } from '../providers/claudeAgent';
import { refreshClaudeModels } from '../providers/claudeCatalog';

/** What to do first, when Claude Code can't be used yet. */
export const problemOf = (status: ClaudeStatus): string | null =>
  !status.installed ? 'Claude Code isn’t installed on this computer.'
    : status.problem ? status.problem
      : !status.signedIn ? 'Claude Code isn’t signed in. Run “claude auth login” in a terminal, then try again.'
        : null;

/**
 * In the model menu of someone who has Claude Code but hasn't used it here: one press, and its models are in the menu.
 * Quo starts Claude Code only then, because Claude Code contacts Anthropic.
 */
export function ClaudeAgentStart() {
  const [state, setState] = useState<'idle' | 'asking' | { problem: string }>('idle');
  const start = async () => {
    setState('asking');
    try {
      const problem = problemOf(await refreshClaudeModels(undefined, true));
      setState(problem ? { problem } : 'idle'); // its models take this row's place
    } catch {
      setState({ problem: 'Claude Code didn’t answer. Try again.' });
    }
  };
  return (
    <>
      <div className="popover-section"><KeyRound size={13} /> {CLAUDE_AGENT.name}</div>
      <button type="button" role="menuitem" className="menu-item press" disabled={state === 'asking'} onClick={() => void start()}>
        <span className="grow">
          <span className="title">Use your Claude Code login</span>
          <span className="sub" role="status">{state === 'idle' ? 'Lists every Claude model you can use here' : state === 'asking' ? 'Asking Claude Code…' : state.problem}</span>
        </span>
      </button>
    </>
  );
}
