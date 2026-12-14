import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, KeyRound } from 'lucide-react';
import type { ClaudeModel } from '../native';
import { CLAUDE_AGENT, listedModel } from '../providers/claudeAgent';
import { useClaudeModels } from '../providers/claudeCatalog';
import { addOwnModel, ownModelId, type OwnModel } from '../providers/ownModels';

import { Facts } from './Facts';
interface ClaudeAgentModelsProps {
  /** The Claude Agent models already added (including any typed in by name). */
  own: OwnModel[];
  selected: string | null;
  onPick: (key: string) => void;
  /** Words typed in the model menu's search box, in lower case: only the models that match, the specific versions too. */
  query?: string;
}

const contextOf = (tokens?: number) => (!tokens ? '' : tokens >= 1_000_000 ? `${tokens / 1_000_000}M context` : `${Math.round(tokens / 1000)}k context`);

/**
 * Claude Agent in the model menu: every model Claude Code offers this person, not only the ones added. Its short names
 * (always the newest) are listed; the specific versions open under one row. Choosing one adds it and switches to it.
 */
export function ClaudeAgentModels({ own: added, selected, onPick, query = '' }: ClaudeAgentModelsProps) {
  const fits = (name: string) => !query || name.toLowerCase().includes(query) || CLAUDE_AGENT.name.toLowerCase().includes(query);
  const offered = useClaudeModels().filter(model => fits(model.name));
  const own = added.filter(model => fits(model.name));
  const keyOf = (id: string) => `own:${ownModelId(CLAUDE_AGENT.id, id)}`;
  const pinned = offered.filter(model => model.pinned);
  const [showPinned, setShowPinned] = useState(() => pinned.some(model => keyOf(model.id) === selected));
  const newest = offered.filter(model => !model.pinned);
  // Added by name, or from before the list was known.
  const others = own.filter(model => !offered.some(listed => listed.id === model.apiModel));

  const choose = (model: ClaudeModel) => {
    const listed = listedModel(model);
    addOwnModel(CLAUDE_AGENT, model.id, { name: model.name, contextTokens: listed.contextTokens, thinking: listed.thinking, thinkingHints: listed.thinkingHints, thinkingDefault: listed.thinkingDefault, agent: true });
    onPick(keyOf(model.id));
  };
  // Facts as separate items (ui/Facts.tsx); the exact id only in the tooltip.
  const row = (key: string, title: string, facts: string[], onClick: () => void, id?: string) => (
    <button key={key} className="menu-item press" role="menuitemradio" aria-checked={selected === key} onClick={onClick} title={id}>
      <span className="grow">
        <span className="title">{title}</span>
        {facts.some(Boolean) && <span className="sub"><Facts items={facts} /></span>}
      </span>
      {selected === key && <Check className="check" size={18} />}
    </button>
  );

  return (
    <>
      <div className="popover-section"><KeyRound size={13} /> {CLAUDE_AGENT.name}</div>
      {newest.map(model => row(keyOf(model.id), model.name, [model.description.replace(/^[^·]*·\s*/, '')], () => choose(model), model.resolved ?? model.id))}
      {others.map(model => row(`own:${model.id}`, model.name, [], () => onPick(`own:${model.id}`), model.apiModel))}
      {pinned.length > 0 && (
        <button className="menu-item press" aria-expanded={showPinned} onClick={() => setShowPinned(shown => !shown)}>
          <span className="grow">
            <span className="title">Specific versions</span>
            <span className="sub">{pinned.length === 1 ? 'One model that stays' : `${pinned.length} models that stay`} the same when a newer one comes out</span>
          </span>
          {showPinned ? <ChevronDown size={17} color="var(--ink-3)" /> : <ChevronRight size={17} color="var(--ink-3)" />}
        </button>
      )}
      {(showPinned || Boolean(query)) && pinned.map(model => row(keyOf(model.id), model.name, [contextOf(model.contextTokens), model.description], () => choose(model), model.id))}
    </>
  );
}
