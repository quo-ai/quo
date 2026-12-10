import { Loader2, Target, X } from 'lucide-react';
import { MAX_ROUNDS, type Goal } from '../../agent/goal';

/**
 * The chat's goal (agent/goal.ts), above the message box for as long as there is one: what it is, what Quo is doing
 * about it, and the way to end it. It is always there while a goal is set, because a goal makes Quo send messages
 * itself and each reply is paid like any other.
 */
export function GoalBar({ goal, onClear, onResume }: { goal: Goal; onClear: () => void; onResume: () => void }) {
  const state =
    goal.state === 'checking' ? 'Checking whether it is met…'
    : goal.state === 'met' ? 'Met.'
    : goal.state === 'paused' ? goal.note ?? 'Paused.'
    : goal.rounds ? `Not met yet: Quo sent it on (${goal.rounds} of ${MAX_ROUNDS - 1}). ${goal.note ?? ''}`.trim()
    : `Quo checks after each reply and sends it on until this is met, ${MAX_ROUNDS} replies at most.`;
  return (
    <div className="goal glass" role="status" aria-live="polite" data-state={goal.state}>
      <div className="goal-head">
        {goal.state === 'checking' ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Target size={14} aria-hidden="true" />}
        <span className="goal-text" title={goal.objective}><span className="goal-label">Goal</span> {goal.objective}</span>
        {goal.state === 'paused' && <button type="button" className="btn-link" onClick={onResume}>Resume</button>}
        <button type="button" className="icon-btn press" onClick={onClear} aria-label="Clear the goal" title="Clear the goal"><X size={14} /></button>
      </div>
      <p className="goal-state">{state}</p>
    </div>
  );
}
