import { apiFetch, ApiError, connectionCut } from '../cloud/api';
import { readEvents } from '../cloud/sse';
import { tokensOf } from '../cloud/cloudEngine';
import { deviceInfo } from '../chat/environment';
import type { AgentRole, HelperFeatures, ToolServerTool } from '../../shared/agentTools';
import type { AgentMessage, StepReply } from './types';

/**
 * One request to the model in Code mode: the conversation so far goes to /api/chat
 * with `agent` set, and the reply comes back as text (streamed) plus any tools the
 * model wants to call. The server adds its own instructions and the tool list.
 */
export async function askAgentModel(
  modelId: string,
  messages: AgentMessage[],
  options: { tools: string[]; project: string; platform: string; instructions?: { file: string; text: string } | null; signal: AbortSignal; onText: (text: string, reasoning?: string) => void; /** A helper started by the task tool, or the summariser: its own prompt, and only its own tools. */ role?: AgentRole; /** What this app's helpers can do, for the task tool's description. */ helpers?: HelperFeatures; /** From tool servers the person added (desktop). */ toolServers?: ToolServerTool[] },
): Promise<StepReply> {
  const response = await apiFetch('chat', {
    body: { model: modelId, messages, agent: { tools: options.tools, project: options.project, platform: options.platform, environment: deviceInfo(), ...(options.role ? { role: options.role } : {}), ...(options.helpers && !options.role ? { helpers: options.helpers } : {}), ...(options.instructions ? { instructions: options.instructions } : {}), ...(options.toolServers?.length && !options.role ? { toolServers: options.toolServers } : {}) } },
    signal: options.signal,
  });
  const reply: StepReply = { content: '', reasoning: '', toolCalls: [], finish: null, charged: 0, balance: null };
  let finished = false;
  await readEvents(response, (event, payload) => {
    if (event === 'delta') {
      reply.content += (payload.c as string | undefined) ?? '';
      reply.reasoning += (payload.r as string | undefined) ?? '';
      options.onText(reply.content, reply.reasoning);
    } else if (event === 'tool_calls') {
      reply.toolCalls = (payload.calls as StepReply['toolCalls']) ?? [];
      reply.finish = (payload.finish as string | null) ?? null;
    } else if (event === 'done') {
      finished = true;
      reply.charged = (payload.charged as number | undefined) ?? 0;
      reply.balance = (payload.balance as number | null | undefined) ?? null;
      reply.finish = (payload.finish as string | null | undefined) ?? reply.finish;
      reply.usage = tokensOf(payload.tokens); // OpenRouter's count, so Code mode's window is measured as with own keys
    } else if (event === 'error') {
      throw new ApiError(502, payload.error as string, payload.message as string);
    }
  }, connectionCut);
  // Every reply ends with `done`: one that doesn't was cut off, and half an answer must not pass for a whole one.
  if (!finished) throw connectionCut();
  // OpenRouter says `length` when the reply stopped at the model's output limit.
  if (reply.finish === 'length') reply.cut = true;
  return reply;
}
