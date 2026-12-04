import { config } from './env.js';

/**
 * Where a cloud request comes from, and which models may be used there. Some model makers don't serve every country
 * (their own lists, below), and OpenRouter's terms make Quo answerable for its customers keeping to them. So Quo offers a
 * maker's models only where that maker serves, and where the free model's maker doesn't, an open model is the free one.
 *
 * The country is the one Quo's host reports for the connection (Cloudflare's CF-IPCountry on Quo's own server, Vercel's
 * x-vercel-ip-country on the old address). It's used for that request only and never stored. Someone who sends the header
 * themselves can only hide where they are, as a VPN can: the same as the providers' own checks.
 */

// ISO 3166-1 codes of the countries and territories each maker does NOT serve: every code its own list leaves out
// (OpenAI's says "if a location is not included … our API is not available there"). Checked on 4 Dec 2026 against:
//   openai     https://developers.openai.com/api/docs/supported-countries
//   anthropic  https://www.anthropic.com/legal/supported-regions (a listed country's territories count as listed)
//   google     https://aistudio.google.com/docs/available-regions
//   x-ai       publishes no list; its terms rule out the countries under US embargo
// Parts of a country (Anthropic leaves out Crimea and four other regions of Ukraine) can't be told apart by country.
const NOT_SERVED: Record<string, string> = {
  openai: 'AI AQ AS BQ BV BY CC CK CN CU CW CX EH FK GG GI GS GU HK HM IM IO IR JE KP MO MP MS NF NU PN PR RU SX SY TC TK UM VE VG VI',
  anthropic: 'AF AQ BY CN CU EH HK IR KP MM MO RU SY VE YE',
  google: 'AF BV BY CN CU GP HK IR KP MF MM MO MQ PF RU SJ SX TF YT',
  'x-ai': 'CU IR KP',
};

const notServed = new Map(Object.entries(NOT_SERVED).map(([maker, codes]) => [maker, new Set(codes.split(/\s+/).filter(Boolean))]));

/** Two capital letters, or null when the host doesn't know (XX), sees Tor (T1) or sent nothing (tests, local runs). */
export function countryOf(request: Request): string | null {
  const code = (request.headers.get('cf-ipcountry') ?? request.headers.get('x-vercel-ip-country') ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1' ? code : null;
}

/** Whether a model (an OpenRouter id, "maker/name") may be used from this country. Unknown countries aren't refused. */
export function servedIn(modelId: string, country: string | null): boolean {
  if (!country) return true;
  return !notServed.get(modelId.split('/')[0])?.has(country);
}

/** The free model for this country: the usual one where its maker serves, otherwise the open one. */
export const freeModelId = (country: string | null): string => (servedIn(config.defaultCloudModel, country) ? config.defaultCloudModel : config.openFreeModel);

export const REGION_MESSAGE = 'This model isn’t offered in your country. Choose another one from the model menu.';
