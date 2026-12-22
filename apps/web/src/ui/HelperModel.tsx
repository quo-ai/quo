import { useHelperModelList } from '../agent/helperModel';
import { setCodeSettings, useCodeSettings } from '../codeSettings';
import { choiceKey, type ModelChoice } from '../models';
import { describeCost } from './format';

const cost = (choice: ModelChoice) => (choice.kind === 'cloud' ? `, ${describeCost(choice.model.creditsPerMessage, '≈')} per message` : '');

/** The model that helpers which read or search run on (agent/helperModel.ts): the chat's own until the person chooses one. */
export function HelperModel() {
  const { helperModel } = useCodeSettings();
  const models = useHelperModelList();
  const groups = new Map<string, ModelChoice[]>();
  for (const choice of models) {
    const place = choice.kind === 'own' ? choice.provider.name : 'Quo’s cloud';
    groups.set(place, [...(groups.get(place) ?? []), choice]);
  }
  const gone = Boolean(helperModel) && !models.some(choice => choiceKey(choice) === helperModel);
  return (
    <>
      <div className="sheet-section-title">Model for helpers that read</div>
      <select className="pick" aria-label="Model for helpers that read" value={helperModel} onChange={event => setCodeSettings({ helperModel: event.target.value })}>
        <option value="">Same as the chat</option>
        {gone && <option value={helperModel}>Your choice can’t be used now: same as the chat</option>}
        {[...groups].map(([place, choices]) => (
          <optgroup key={place} label={place}>
            {choices.map(choice => <option key={choiceKey(choice)} value={choiceKey(choice)}>{choice.model.name}{cost(choice)}</option>)}
          </optgroup>
        ))}
      </select>
      <p className="note">For a big job, the model gives parts of the work to helpers. Most of them only read the project or search the web, and a cheaper model often does that well. What they read goes to that model’s provider. Helpers that change files always use the chat’s model.</p>
    </>
  );
}
