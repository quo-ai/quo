import { AlertCircle, Ban, Brain, ChevronRight, FilePlus, FileText, Folder, Globe, Link2, Pencil, Search, Square, Terminal, Download, Check, Circle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { planFromText } from '../agent/plan';
import type { AgentStep } from '../agent/types';
import { formatElapsed, useElapsed } from './elapsed';
import { Markdown } from './Markdown';

const ICONS: Record<string, typeof FileText> = {
  list_directory: Folder,
  read_file: FileText,
  find_files: Search,
  search_text: Search,
  edit_file: Pencil,
  write_file: FilePlus,
  run_command: Terminal,
  open_project: Folder,
  open_in_browser: Globe,
  command_output: Terminal,
  stop_command: Terminal,
  open_repo: Download,
  web_search: Globe,
  fetch_url: Link2,
};

function StepIcon({ step }: { step: AgentStep }) {
  if (step.status === 'running') return <span className="step-working" aria-hidden="true" />; // a dither block (dither.css)
  if (step.status === 'failed') return <AlertCircle size={14} />;
  if (step.status === 'declined') return <Ban size={14} />;
  if (step.status === 'stopped') return <Square size={12} />;
  const Icon = ICONS[step.tool] ?? Check;
  return <Icon size={14} />;
}

/**
 * A step's fold: what is inside is built only once it is opened. Closed steps used to build every line of their diffs and
 * outputs, so opening a long Code mode chat built hundreds of thousands of elements nobody looked at (measured: an
 * 11 MB chat, 347,000 elements and 7 seconds).
 */
function Fold({ className, initiallyOpen = false, summary, children }: { className?: string; initiallyOpen?: boolean; summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <details className={className} open={initiallyOpen || undefined} onToggle={event => setOpen(event.currentTarget.open)}>
      {summary}
      {open && children}
    </details>
  );
}

/** A diff with the added and removed lines coloured, command output as terminal text; anything else is plain. */
function Detail({ detail }: { detail: NonNullable<AgentStep['detail']> }) {
  if (detail.kind === 'plan') return <PlanList body={detail.body} />;
  if (detail.kind === 'note') return <div className="step-note"><Markdown text={detail.body} muted /></div>;
  if (detail.kind === 'output') return <pre className="step-pre output">{detail.body}</pre>;
  return (
    <pre className="step-pre">
      {detail.body.split('\n').map((line, index) => (
        <span key={index} className={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : undefined}>{line}{'\n'}</span>
      ))}
    </pre>
  );
}

/** "Edited src/app.ts  +3 −1": the counts at the end become small badges. */
function Title({ title }: { title: string }) {
  const counts = /^(.*?)\s{2}(\+\d+)(?:\s(−\d+))?$/.exec(title);
  if (!counts) return <span className="step-title">{title}</span>;
  return (
    <>
      <span className="step-title">{counts[1]}</span>
      <span className="diffstat"><span className="add">{counts[2]}</span>{counts[3] && <span className="del">{counts[3]}</span>}</span>
    </>
  );
}

/** The plan as a checklist: done, the one being worked on, and what is left. */
function PlanList({ body }: { body: string }) {
  return (
    <ul className="step-plan">
      {planFromText(body).map((item, index) => (
        <li key={index} className={item.status}>
          {item.status === 'completed' ? <Check size={13} /> : item.status === 'in_progress' ? <span className="step-working" aria-hidden="true" /> : <Circle size={11} />}
          <span>{item.step}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A thought's title, when the model gave it one: some providers start each summary of their thinking with a bold line
 * ("**Checking the tests**"), as OpenCode shows it. The rest is the body.
 */
export function thoughtTitle(text: string): { title: string; body: string } {
  const trimmed = text.trim();
  const match = /^\*\*([^*\n]+)\*\*(?:\r?\n\r?\n|$)/.exec(trimmed);
  return match ? { title: match[1].trim(), body: trimmed.slice(match[0].length).trim() } : { title: '', body: trimmed };
}

/** What the model thought before a step: one line, opened for the rest. */
function Thought({ text }: { text: string }) {
  const { title, body } = thoughtTitle(text);
  return (
    <li className="step thought">
      <Fold summary={<summary aria-label={title ? `Thought process: ${title}` : 'Thought process'}><Brain size={14} /> <span className="step-title">{title || 'Thought process'}</span> <ChevronRight size={13} className="step-chev" /></summary>}>
        <div className="step-note"><Markdown text={body || title} muted /></div>
      </Fold>
    </li>
  );
}

function Row({ step: given, live, openByDefault = false }: { step: AgentStep; live: boolean; openByDefault?: boolean }) {
  // A step only runs while its reply does: once the reply is over (stopped, failed, the app restarted), it shows as stopped.
  const step = !live && given.status === 'running' ? { ...given, status: 'stopped' as const } : given;
  const elapsed = useElapsed(step.status === 'running', 4, step.startedAt);
  const clock = elapsed !== null && <span className="step-time" aria-label={`${formatElapsed(elapsed)} so far`}>{formatElapsed(elapsed)}</span>;
  return (
    <li className={`step ${step.status}`}>
      {step.detail ? (
        <Fold initiallyOpen={openByDefault} summary={<summary><StepIcon step={step} /> <Title title={step.title} />{clock} <ChevronRight size={13} className="step-chev" /></summary>}>
          <Detail detail={step.detail} />
        </Fold>
      ) : (
        <div className="step-row"><StepIcon step={step} /> <Title title={step.title} />{clock}</div>
      )}
    </li>
  );
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const KINDS: [string[], string, string?][] = [
  [['list_directory', 'read_file', 'find_files', 'search_text'], 'look'],
  [['edit_file', 'write_file'], 'change'],
  [['run_command', 'command_output', 'stop_command'], 'command'],
  [['task'], 'helper'],
  [['git_commit'], 'commit'],
  [['update_plan'], 'plan update'],
  [['web_search', 'fetch_url'], 'web lookup'],
];

/** "9 earlier steps: 6 looks, 2 changes, 1 command". */
export function foldSummary(steps: AgentStep[]): string {
  const parts = KINDS.map(([tools, word]) => ({ count: steps.filter(step => tools.includes(step.tool)).length, word })).filter(part => part.count).map(part => plural(part.count, part.word));
  return `${plural(steps.length, 'earlier step')}${parts.length ? `: ${parts.join(', ')}` : ''}`;
}

/** Past this many steps in a stretch, the older ones fold away and the latest few stay in view. */
const FOLD_AFTER = 6;
const KEEP = 3;

/** Steps from one thing the model (or the person, while it worked) said to the next. */
export interface Stretch {
  /** The step the model wrote something before (its words lead the stretch); none for steps before it said anything. */
  said?: AgentStep;
  /** Words the person added while the reply ran (agent/loop.ts: steer), where they came in. */
  you?: AgentStep;
  steps: AgentStep[];
}

/** The steps in stretches, a new one wherever the model or the person said something, so words stay in view and only steps fold. */
export function stretches(steps: AgentStep[]): Stretch[] {
  const out: Stretch[] = [];
  for (const step of steps) {
    if (step.tool === 'user') {
      out.push({ you: step, steps: [] });
      continue;
    }
    if (step.text || !out.length) out.push(step.text ? { said: step, steps: [] } : { steps: [] });
    out[out.length - 1].steps.push(step);
  }
  return out;
}

/** A step, after what the model thought before it (the thought of the step that leads a stretch goes before its words). */
const rowsOf = (steps: AgentStep[], said: AgentStep | undefined, openPlan: string | undefined, live: boolean) =>
  steps.flatMap(step => [
    ...(step.reasoning && step !== said ? [<Thought key={`${step.id}-thought`} text={step.reasoning} />] : []),
    <Row key={step.id} step={step} live={live} openByDefault={step.id === openPlan} />,
  ]);

/**
 * What the coding agent did during a reply, in order: what it wrote between tools in full, what it thought as one line
 * each, and each step as one line, opened for the diff or the output.
 */
export function AgentSteps({ steps, live = false }: { steps: AgentStep[]; live?: boolean }) {
  // The agent's own checklist is the thing worth seeing while it works: the latest one is open, the rest stay folded.
  const latestPlan = [...steps].reverse().find(step => step.tool === 'update_plan')?.id;
  return (
    <ul className={`steps${live ? ' live' : ''}`} aria-label="What Quo Code did">
      {stretches(steps).flatMap(({ said, you, steps: stretch }) => {
        const folded = stretch.length > FOLD_AFTER ? stretch.slice(0, stretch.length - KEEP) : [];
        return [
          ...(you ? [<li key={you.id} className="step-you"><span className="step-you-who">You, while it worked</span><p>{you.text}</p></li>] : []),
          ...(said?.reasoning ? [<Thought key={`${said.id}-thought`} text={said.reasoning} />] : []),
          ...(said?.text ? [<li key={`${said.id}-said`} className="step-said"><Markdown text={said.text} /></li>] : []),
          ...(folded.length
            ? [
                <li key={`${folded[0].id}-fold`} className="step-fold">
                  <Fold summary={<summary><ChevronRight size={13} className="step-chev-start" /> {foldSummary(folded)}</summary>}>
                    <ul className="steps">{rowsOf(folded, said, latestPlan, live)}</ul>
                  </Fold>
                </li>,
              ]
            : []),
          ...rowsOf(stretch.slice(folded.length), said, latestPlan, live),
        ];
      })}
    </ul>
  );
}
