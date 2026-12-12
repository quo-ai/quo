/**
 * Compares the thinking spec of every cloud model with what OpenRouter says about it today, so the app never offers a level
 * a model lacks or hides one it has. It also checks that each model has an endpoint that keeps nothing: every chat asks
 * OpenRouter for zero data retention (server/openrouter.ts), so a model without one is refused every time.
 * Run it when models are added or updated:  npx tsx scripts/check-reasoning.ts
 * (needs the network; prints a line per difference and exits 1 if there is one).
 */
import { cloudModels } from '../server/cloudModels.js';

const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
type Reasoning = { mandatory?: boolean; default_enabled?: boolean; supported_efforts?: string[]; default_effort?: string };

const response = await fetch('https://openrouter.ai/api/v1/models');
const live = new Map(((await response.json()) as { data: { id: string; reasoning?: Reasoning }[] }).data.map(model => [model.id, model.reasoning]));

// The endpoints a chat that asks for zero retention can reach. Endpoints of a service tier (priority, flex) are left out:
// a request without that tier doesn't reach them. Safety Retention endpoints may keep messages to check for abuse, and
// OpenRouter uses them for such a chat only when the account allows them.
type Private = { model_id: string; service_tier?: string | null; safety_retention?: boolean };
const privateEndpoints = ((await (await fetch('https://openrouter.ai/api/v1/endpoints/zdr')).json()) as { data: Private[] }).data.filter(endpoint => !endpoint.service_tier);

let differences = 0;
for (const model of cloudModels()) {
  const remote = live.get(model.id);
  const spec = model.thinking;
  const say = (text: string) => {
    differences++;
    console.log(`${model.id}: ${text}`);
  };
  const reachable = privateEndpoints.filter(endpoint => endpoint.model_id === model.id);
  if (!reachable.length) say('no endpoint that keeps nothing: OpenRouter refuses every chat with this model');
  else if (reachable.every(endpoint => endpoint.safety_retention)) console.log(`${model.id}: note: only Safety Retention endpoints (they may keep messages to check for abuse)`);
  if (!remote) {
    if (spec) say('we describe thinking, OpenRouter does not');
    continue;
  }
  if (!spec) {
    say('OpenRouter describes thinking, we have none');
    continue;
  }
  const theirs = EFFORTS.filter(effort => (remote.supported_efforts ?? []).includes(effort)); // lowest first, like ours
  if (Boolean(remote.mandatory) !== spec.mandatory) say(`mandatory: ours ${spec.mandatory}, theirs ${Boolean(remote.mandatory)}`);
  if (spec.efforts.join() !== theirs.join()) say(`efforts: ours ${spec.efforts.join('/')}, theirs ${theirs.join('/')}`);
  if ((remote.default_effort ?? undefined) !== spec.default) say(`default effort: ours ${spec.default}, theirs ${remote.default_effort}`);
  if (!remote.mandatory && (remote.supported_efforts ?? []).includes('none') !== (spec.off === 'effort')) say('"none" effort differs');
}
console.log(differences ? `${differences} difference(s): update server/cloudModels.ts` : `All ${cloudModels().length} models match OpenRouter's description.`);
process.exit(differences ? 1 : 0);
