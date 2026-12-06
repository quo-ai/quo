import { setFallbackSetting, useFallbackSetting, type Fallback } from '../net/settings';

const FALLBACK: { id: Fallback; label: string; detail: string }[] = [
  { id: 'switch', label: 'Switch', detail: 'Quo moves to your offline model by itself and runs your message there. You can undo it.' },
  { id: 'ask', label: 'Ask me', detail: 'Quo offers to switch and waits for you.' },
  { id: 'off', label: 'Do nothing', detail: 'The chat explains what happened and you decide.' },
];

/** What Quo does when a cloud model or your own key can't be reached or used (net/fallback.ts): only ever toward offline. */
export function CloudFallback() {
  const fallback = useFallbackSetting();
  return (
    <>
      <div className="sheet-section-title">When a cloud model can’t be used</div>
      <p className="note">No internet, no free messages or credits left, or a key that was refused.</p>
      <div className="segmented" role="radiogroup" aria-label="When a cloud model can’t be used">
        {FALLBACK.map(option => <button key={option.id} type="button" role="radio" aria-checked={fallback === option.id} aria-selected={fallback === option.id} onClick={() => setFallbackSetting(option.id)}>{option.label}</button>)}
      </div>
      <p className="note">{FALLBACK.find(option => option.id === fallback)?.detail} It only ever moves to your offline model, and when you’re back online it offers to switch back.</p>
    </>
  );
}
