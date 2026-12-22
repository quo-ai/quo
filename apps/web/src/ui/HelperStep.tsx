import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { stopHelper } from '../agent/subagent';
import type { HelperView } from '../agent/types';
import { Facts } from './Facts';
import { Fold } from './Fold';
import { Markdown } from './Markdown';

/**
 * A helper's work (agent/subagent.ts) in the step that started it. While it runs: what it does now, and a button that
 * stops this helper alone. Opened: what the agent asked of it, what it did and its report, so the person can check what
 * was handed over and what came back.
 */

const CAN: Record<HelperView['kind'], string> = { look: 'Can only read', change: 'Can change files', web: 'Can only search the web' };

export function HelperNow({ helper, title }: { helper: HelperView; title: string }) {
  const { run, did, count, waiting } = helper;
  return (
    <div className="helper-now">
      <span className="helper-line">{waiting ? 'Waiting for another helper to finish' : did.at(-1) ?? 'Working out the first step'}</span>
      {count > 0 && <span className="helper-count">{count === 1 ? '1 step' : `${count} steps`}</span>}
      {run && <button type="button" className="btn btn-glass press" onClick={() => stopHelper(run)} aria-label={`Stop this helper (${title.replace(/…$/, '')})`} title="Stop this helper. The reply goes on.">Stop</button>}
    </div>
  );
}

function Part({ label, open = false, children }: { label: string; open?: boolean; children: ReactNode }) {
  return <Fold className="helper-part" initiallyOpen={open} summary={<summary><ChevronRight size={13} className="helper-chev" /> {label}</summary>}>{children}</Fold>;
}

export function HelperWork({ helper, running }: { helper: HelperView; running: boolean }) {
  return (
    <div className="helper-work">
      <div className="helper-facts"><Facts items={[`Helper ${helper.id}`, CAN[helper.kind], helper.model && `Runs on ${helper.model}`]} /></div>
      <Part label="What it was asked"><Markdown text={helper.asked} muted /></Part>
      {helper.did.length > 0 && (
        <Part label="What it did" open={running}>
          <ul className="helper-did">
            {helper.count > helper.did.length && <li>Its earlier steps are not listed.</li>}
            {helper.did.map((line, index) => <li key={index}>{line}</li>)}
          </ul>
        </Part>
      )}
      {helper.failure && <p className="helper-failure">It stopped before it was done: {helper.failure}</p>}
      {helper.report && <div className="helper-report"><div className="helper-label">What it reported</div><Markdown text={helper.report} muted /></div>}
    </div>
  );
}
