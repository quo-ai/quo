import { MAX_IMAGE_CHARS } from '../../shared/content';
import { shrinkImage } from '../attachments';
import type { ModelChoice } from '../models';
import { isClaudeAgent } from '../providers/claudeAgent';
import type { ProviderInfo } from '../providers/registry';
import type { ToolResult } from './types';

/**
 * Pictures a tool looked at (read_file on an image in the project, apps/desktop/src/agent/files/image.js). The desktop
 * app sends the file's bytes; here the picture is made smaller and given to the model only where the provider's format
 * carries a picture in a tool's result and the model can see it: Claude Agent, and Anthropic with the person's own key.
 * Every other model is told the picture can't be shown, so it says so instead of guessing what is in it.
 */

/** Long side of a picture a tool hands on, in pixels: enough to read the words in a screenshot. */
const TOOL_IMAGE_SIDE = 1568;
/** Pictures from tools sent with one request: the newest ones (own.ts leaves older ones out). */
export const MAX_TOOL_IMAGES = 4;
const NOT_SHOWN = 'Pictures can’t be shown to you here, so you have only its name and size. Tell the user you can’t see it.';
const UNREADABLE = 'The picture could not be opened, so it isn’t shown.';

export const providerTakesToolImages = (provider: ProviderInfo): boolean => isClaudeAgent(provider) || provider.protocol === 'anthropic';
export const takesToolImages = (choice: ModelChoice): boolean => choice.kind === 'own' && providerTakesToolImages(choice.provider);

function blobOf(dataUrl: string): Blob {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error('not a data address');
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: match[1] });
}

/** The picture as a JPEG small enough to send; smaller again if a detailed one is still too big. */
async function shrink(dataUrl: string): Promise<string> {
  const blob = blobOf(dataUrl);
  for (const [side, quality] of [[TOOL_IMAGE_SIDE, 0.85], [1280, 0.8], [1024, 0.7]] as const) {
    const made = (await shrinkImage(blob, side, quality)).dataUrl;
    if (made && made.length <= MAX_IMAGE_CHARS) return made;
  }
  throw new Error('too large');
}

/** A tool's result as this model gets it: its picture ready to send, or left out with a line saying so. */
export async function forModel(result: ToolResult, shown: boolean, makeSmall: (dataUrl: string) => Promise<string> = shrink): Promise<ToolResult> {
  if (result.display?.kind !== 'image' && !result.image) return result;
  const { image, ...rest } = result;
  if (!shown || !image) return { ...rest, text: `${result.text}\n[${NOT_SHOWN}]` };
  try {
    return { ...rest, image: await makeSmall(image) };
  } catch {
    return { ...rest, text: `${result.text}\n[${UNREADABLE}]` };
  }
}
