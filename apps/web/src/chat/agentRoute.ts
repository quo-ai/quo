import { AGENT_MAX_MESSAGES, FREE_CODE_CHARS, type AgentRole, type HelperFeatures, type ToolServerTool } from '../../shared/agentTools';
import type { ThinkChoice } from '../../shared/thinking';
import { CONTEXT_CHARS, type AgentDeps } from '../agent/loop';
import { agentContextChars, askLocalAgentModel } from '../agent/local';
import { AGENT_MAX_TOKENS, askOwnAgentModel } from '../agent/own';
import { askAgentModel } from '../agent/stream';
import { takesToolImages } from '../agent/toolImages';
import { localEngine } from '../engine/localEngine';
import type { ModelChoice } from '../models';
import { CLAUDE_AGENT_MAX_MESSAGES, isClaudeAgent } from '../providers/claudeAgent';
import { withDetails } from '../providers/details';
import { outputLimit, type OwnModel } from '../providers/ownModels';
import { environmentFor } from './environment';

/** How much of a conversation to send a model: about 70% of its window, in characters, at most CONTEXT_CHARS (web chats, and Code mode when the window isn't known). */
export const contextChars = (model: OwnModel): number => Math.min(CONTEXT_CHARS, Math.round((model.contextTokens ?? 128_000) * 3 * 0.7));
/**
 * A model's window as Code mode may fill it: less the part of its reply that the loop's own reserve doesn't cover, where
 * the provider is asked for a long reply (Anthropic counts the reply it may write against the window).
 */
const windowTokens = (model: OwnModel): number | undefined => (model.contextTokens ? model.contextTokens - Math.max(0, outputLimit(model, AGENT_MAX_TOKENS) - 8_000) : undefined);

/** What a request tells the model besides the conversation, as things stand now (a folder can open part way through). */
export interface AgentScene {
  tools: string[];
  project: string;
  platform: string;
  instructions: { file: string; text: string } | null;
  toolServers: ToolServerTool[];
  helpers?: HelperFeatures;
}

/** Who a request is for, when it isn't the agent itself: a helper of one kind, or the summariser, with its own tools. */
export interface AgentPart {
  role: Exclude<AgentRole, 'main'>;
  tools: string[];
}

/** How Code mode asks one model: the requests, and how much of a conversation fits. The chat's own model, or the one its helpers use. */
export interface AgentRoute {
  choice: ModelChoice;
  ask: (part: AgentPart | null, signal: AbortSignal) => AgentDeps['askModel'];
  window: Pick<AgentDeps, 'contextChars' | 'contextTokens' | 'maxMessages'>;
  /** It can look at the pictures its tools return. */
  seesPictures: boolean;
}

/** The free model's Code mode is small on purpose (few steps, a short conversation, no helpers or summaries). */
export const isLight = (choice: ModelChoice): boolean => choice.kind === 'cloud' && Boolean(choice.model.free) && !choice.model.agent;

export async function agentRoute(choice: ModelChoice, scene: () => AgentScene, thinking?: ThinkChoice): Promise<AgentRoute> {
  // A model saved before Quo read its provider's list learns its window first (providers/details.ts).
  const own = choice.kind === 'own' ? await withDetails(choice.provider, choice.model) : null;
  const chars = isLight(choice) ? FREE_CODE_CHARS * 0.85 : own ? contextChars(own) : choice.kind === 'local' ? agentContextChars((localEngine as { contextSize?: number | null }).contextSize ?? undefined) : undefined;
  const tokens = own ? windowTokens(own) : undefined;
  // Quo's server and the desktop app's Claude Agent take so many messages a request; the work is written up before then.
  const most = choice.kind === 'cloud' ? AGENT_MAX_MESSAGES : choice.kind === 'own' && isClaudeAgent(choice.provider) ? CLAUDE_AGENT_MAX_MESSAGES : undefined;
  return {
    choice,
    seesPictures: takesToolImages(choice),
    window: { ...(chars ? { contextChars: chars } : {}), ...(tokens ? { contextTokens: tokens } : {}), ...(most ? { maxMessages: most } : {}) },
    ask: (part, signal) => (messages, onText) => {
      const { helpers, toolServers, ...now } = scene();
      const options = {
        ...now,
        // A web helper has nothing of the project, not even its name or notes.
        ...(part?.role === 'research' ? { project: '', instructions: null } : {}),
        signal,
        onText,
        // Each request carries a fresh environment note (the clock moves, plan mode can be switched) for the models the app
        // prompts; Quo's own cloud models get the same from the server.
        ...(part?.role === 'summarize' ? {} : { environment: environmentFor(choice) }),
        ...(part ? part : { toolServers, ...(helpers ? { helpers } : {}) }),
        ...(thinking ? { effort: thinking } : {}),
      };
      return choice.kind === 'own' ? askOwnAgentModel(choice.provider, choice.model, messages, options)
        : choice.kind === 'local' ? askLocalAgentModel(choice.model, messages, options)
          : askAgentModel(choice.model.id, messages, options);
    },
  };
}
