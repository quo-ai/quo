import { useState } from 'react';
import { AT_ONCE_CHOICES, claudeAtOnce, setClaudeAtOnce } from '../../providers/claudeAtOnce';

/** How many replies Claude Agent may write at once (providers/claudeAtOnce.ts): chats, and Code mode's helpers. */
export function ClaudeAtOnce() {
  const [count, setCount] = useState(claudeAtOnce);
  const choose = (next: number) => {
    setCount(next);
    setClaudeAtOnce(next);
  };
  return (
    <>
      <div className="sheet-section-title">Replies at once</div>
      <div className="segmented" role="radiogroup" aria-label="Replies Claude Agent writes at once">
        {AT_ONCE_CHOICES.map(choice => (
          <button key={choice} type="button" role="radio" aria-checked={count === choice} aria-selected={count === choice} onClick={() => choose(choice)}>{choice}</button>
        ))}
      </div>
      <p className="note">Each reply runs its own Claude Code on this computer: chats answering together, and each helper in Code mode (one reply can use five). More takes more memory and more of your plan; past the number, a reply waits its turn.</p>
    </>
  );
}
