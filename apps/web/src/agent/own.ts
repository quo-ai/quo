import type { Environment } from '../../shared/environment';
import { agentSystemPrompt, parseNotes, toolDefinitions, toolServerDefinitions, toolServerTools, type Platform, type ToolServerTool } from '../../shared/agentTools';
import { chatWithProvider } from '../providers/chat';
import type { OwnModel } from '../providers/ownModels';
import type { ProviderInfo } from '../providers/registry';
import type { WireMessage } from '../providers/wire';
import type { AgentMessage, StepReply } from './types';
import type { ThinkChoice } from '../../shared/thinking';
import { isClaudeAgent } from '../providers/claudeAgent';

/**
 * One step of Code mode on a model reached with the user's own key: the same system prompt and tools as with
 * Quo's cloud models (shared/agentTools.ts), but the request goes from this computer straight to the provider.
 * Nothing is charged by Quo.
 */

const AGENT_MAX_TOKENS = 8192;

/** A message as the providers take it: the person's attached images as image parts before their words. */
export function toWire(message: AgentMessage): WireMessage {
  if (message.role !== 'user') return message;
  if (!message.images?.length) return { role: 'user', content: message.content };
  return { role: 'user', content: [...message.images.map(url => ({ type: 'image_url' as const, image_url: { url } })), ...(message.content ? [{ type: 'text' as const, text: message.content }] : [])] };
}

export async function askOwnAgentModel(
  provider: ProviderInfo,
  model: OwnModel,
  messages: AgentMessage[],
  options: { tools: string[]; project: string; platform: string; instructions?: { file: string; text: string } | null; /** A helper started by the task tool: read-only, with its own prompt. */ role?: 'explore' | 'worker' | 'summarize'; /** Told to the model: the date, the program, what it can do. */ environment?: Environment; /** Replaces the Code mode rules (a chat that only searches the web). */ system?: string; signal: AbortSignal; onText: (text: string, reasoning?: string) => void; /** From tool servers the person added (desktop). */ toolServers?: ToolServerTool[]; /** The person's Thinking choice: only Claude Agent takes it in Code mode (chat/thinking.ts), and never for the summary. */ effort?: ThinkChoice },
): Promise<StepReply> {
  const platform: Platform = options.platform === 'win32' || options.platform === 'darwin' ? options.platform : 'linux';
  const project = options.project.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 60) || 'project';
  const system = options.system ?? agentSystemPrompt(project, platform, options.tools, parseNotes(options.instructions), 'cloud', options.role, options.environment ?? null);
  const effort = options.effort && options.role !== 'summarize' && isClaudeAgent(provider) && model.thinking?.includes(options.effort) ? options.effort : undefined;
  const reply = await chatWithProvider(
    provider,
    { model: model.apiModel, maxTokens: AGENT_MAX_TOKENS, signal: options.signal, tools: [...toolDefinitions(options.tools), ...toolServerDefinitions(options.role ? [] : toolServerTools(options.toolServers))], messages: [{ role: 'system', content: system }, ...messages.map(toWire)], ...(options.role === 'summarize' ? { oneOff: true } : {}), ...(effort ? { effort } : {}) },
    partial => options.onText(partial.content, partial.reasoning),
  );
  return { content: reply.content, ...(reply.reasoning ? { reasoning: reply.reasoning } : {}), toolCalls: reply.toolCalls, finish: reply.finish, charged: 0, balance: null, usage: reply.usage, ...(reply.model ? { model: reply.model } : {}) };
}
