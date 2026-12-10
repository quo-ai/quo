import { textOf, type ChatTurn, type GenerationUpdate } from '../engine/localEngine';
import { chatWithProvider } from './chat';
import { withDetails } from './details';
import { outputLimit, type OwnModel } from './ownModels';
import type { ProviderInfo } from './registry';
import { isLevel, reasoningParam, type ThinkChoice } from '../../shared/thinking';
import type { WebSource } from '../../shared/webSources';
import { linkedController } from '../cloud/cloudEngine';

/** A reply from a model reached with the user's own key. Like the cloud engine: the text so far goes through onUpdate. */

export interface OwnResult {
  content: string;
  reasoning: string;
  stopped: boolean;
  usage: { input: number; output: number } | null;
  /** Pages the provider's own search drew on. */
  sources: WebSource[];
  /** The exact model that answered, when the provider said. */
  model?: string;
  /** The reply stopped at the model's output limit. */
  cut?: boolean;
}

const CHAT_MAX_TOKENS = 4096;

/**
 * `web`: offer the model the provider's own search tool (OpenRouter's, Anthropic's); the model decides whether to search.
 * `thinking`: the person's choice, for a model that takes one. `oneOff`: a side call, such as notes on the chat.
 */
export async function generateOwn(provider: ProviderInfo, model: OwnModel, messages: ChatTurn[], onUpdate: (update: GenerationUpdate & { searches?: string[] }) => void, options: { web?: boolean; thinking?: ThinkChoice; oneOff?: boolean; /** Stops this request (the chat's Stop). */ signal?: AbortSignal } = {}): Promise<OwnResult> {
  const controller = linkedController(options.signal);
  const result: OwnResult = { content: '', reasoning: '', stopped: false, usage: null, sources: [] };
  // A model saved before Quo read its provider's list learns its output limit and thinking first (providers/details.ts).
  model = await withDetails(provider, model);
  const level = options.thinking && model.thinking?.includes(options.thinking) ? options.thinking : undefined;
  const reasoning = level && model.reasoning && isLevel(level) ? reasoningParam(model.reasoning, level) : undefined;
  try {
    const reply = await chatWithProvider(
      provider,
      {
        model: model.apiModel,
        maxTokens: outputLimit(model, CHAT_MAX_TOKENS),
        signal: controller.signal,
        ...(options.web && provider.id === 'anthropic' ? { webSearch: true } : {}),
        ...(options.web && provider.id === 'openrouter' ? { serverTools: [{ type: 'openrouter:web_search', parameters: { max_results: 5, max_uses: 3 } }] } : {}),
        // The person's Thinking choice, where the model has that level: an OpenRouter model's becomes its `reasoning`
        // setting (shared/thinking.ts; Auto sends nothing), Anthropic's and Claude Agent's efforts go as they are named.
        ...(level && !model.reasoning ? { effort: level } : {}),
        ...(reasoning ? { extra: { reasoning } } : {}),
        ...(model.adaptive ? { adaptive: true } : {}),
        ...(options.oneOff ? { oneOff: true } : {}),
        // A user turn keeps its images (src/chat/context.ts already chose which go); the other turns are text.
        messages: messages.map(turn => (turn.role === 'user' ? { role: 'user', content: turn.content } : { role: turn.role, content: textOf(turn.content) })) },
      partial => {
        result.content = partial.content;
        result.reasoning = partial.reasoning;
        onUpdate({ content: partial.content, reasoning: partial.reasoning, ...(partial.searches ? { searches: partial.searches } : {}) });
      },
    );
    Object.assign(result, { content: reply.content, reasoning: reply.reasoning, usage: reply.usage, sources: reply.sources ?? [], ...(reply.model ? { model: reply.model } : {}), ...(reply.cut ? { cut: true } : {}) });
  } catch (error) {
    if (controller.signal.aborted) result.stopped = true;
    else throw error;
  }
  return result;
}
