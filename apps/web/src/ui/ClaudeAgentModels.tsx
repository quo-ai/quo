import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, KeyRound } from 'lucide-react';
import { readableModel } from '../chat/modelName';
import type { ClaudeModel } from '../native';
import { CLAUDE_AGENT, listedModel } from '../providers/claudeAgent';
import { loadClaudeVersions, pickClaudeModel, useClaudeModels } from '../providers/claudeCatalog';
import { ownModelId, type OwnModel } from '../providers/ownModels';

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

/** What Claude Code says about a model, as separate facts, without the version it starts with ("Opus 5.6 · For complex work · $4/$20 per Mtok"). */
export function factsOf(model: ClaudeModel): string[] {
  const facts = model.description.split(' · ').map(fact => fact.trim()).filter(Boolean);
  return facts.length > 1 && facts[0].toLowerCase().startsWith(model.name.toLowerCase()) ? facts.slice(1) : facts;
}

/**
 * Claude Agent in the model menu: the newest model of each family by its exact name, so what a new release brings is
 * there to choose with nothing to add; a chat with one moves on by itself when a newer one comes out. Claude Code's own
 * default and the specific versions, which stay as they are, open under one row. Choosing one switches to it.
 */
export function ClaudeAgentModels({ own: added, selected, onPick, query = '' }: ClaudeAgentModelsProps) {
  const models = useClaudeModels();
  const keyOf = (id: string) => `own:${ownModelId(CLAUDE_AGENT.id, id)}`;
  const nameOf = (model: ClaudeModel) => listedModel(model).name;
  const fits = (name: string) => !query || name.toLowerCase().includes(query) || CLAUDE_AGENT.name.toLowerCase().includes(query);
  const rows = models.filter(model => !model.pinned);
  // Claude Code's own default is one of the others: listed with them only when there is nothing else, or it is in use.
  const auto = rows.find(model => model.id === 'default');
  const autoFirst = Boolean(auto) && (rows.length === 1 || selected === keyOf('default'));
  const newest = rows.filter(model => (model !== auto || autoFirst) && fits(nameOf(model)));
  const versions = models.filter(model => model.pinned && fits(nameOf(model)));
  // Added by name, or from before the list was known.
  const others = added.filter(model => !models.some(listed => listed.id === model.apiModel) && fits(model.name));
  const more = [...(auto && !autoFirst && fits('Default') ? [auto] : []), ...versions];
  // Among search results, the version a newest one stands for now would show twice.
  const found = more.filter(model => !newest.some(first => first.resolved === model.id));
  const [open, setOpen] = useState(() => versions.some(model => keyOf(model.id) === selected));
  const [asking, setAsking] = useState(false);
  const here = useRef(true); // the menu can close before the answer comes
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  // The older versions are asked about the first time someone opens them (claudeCatalog.ts).
  const toggle = () => {
    setOpen(!open);
    if (open) return;
    setAsking(true);
    void loadClaudeVersions().catch(() => {}).finally(() => here.current && setAsking(false));
  };
  const choose = (model: ClaudeModel) => {
    pickClaudeModel(model);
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
  const listed = (model: ClaudeModel) => {
    const facts = model.id === 'default' ? [`What Claude Code uses itself, now ${readableModel(model.resolved) ?? 'its own choice'}`] : model.pinned ? [contextOf(model.contextTokens), ...factsOf(model)] : factsOf(model);
    return row(keyOf(model.id), model.id === 'default' ? 'Default' : nameOf(model), facts, () => choose(model), model.resolved ?? model.id);
  };

  return (
    <>
      <div className="popover-section"><KeyRound size={13} /> {CLAUDE_AGENT.name}</div>
      {newest.map(listed)}
      {others.map(model => row(`own:${model.id}`, model.name, [], () => onPick(`own:${model.id}`), model.apiModel))}
      {!query && models.length > 0 && (
        <button className="menu-item press" aria-expanded={open} onClick={toggle}>
          <span className="grow">
            <span className="title">Specific versions</span>
            <span className="sub">They stay the same when a newer one comes out</span>
          </span>
          {open ? <ChevronDown size={17} color="var(--ink-3)" /> : <ChevronRight size={17} color="var(--ink-3)" />}
        </button>
      )}
      {(query ? found : open ? more : []).map(listed)}
      {open && asking && <p className="menu-empty" role="status">Asking Claude Code which older versions you can use…</p>}
    </>
  );
}
