import { useEffect, useState } from 'react';
import { unwrap } from '../../native';
import type { DesktopWeb } from '../../web/bridge';
import { Toggle } from '../Toggle';

/**
 * Whether models may open any public web address, not only ones a search found, the person wrote, or a page links to
 * (desktop web/sessions.js). Turning it on asks in a native dialog the page can't answer; what main decided comes back.
 */
export function OpenAnyAddress({ bridge }: { bridge: DesktopWeb }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void bridge.state().then(result => setOn(Boolean(result.ok?.openAny)));
  }, [bridge]);
  if (!bridge.openAny || on === null) return null;
  const change = async (next: boolean) => {
    if (busy) return; // the dialog is open: one answer at a time
    setBusy(true);
    try {
      setOn(Boolean(unwrap(await bridge.openAny!(next)).openAny));
    } catch {
      // Unchanged: the switch shows what main has.
    } finally {
      setBusy(false);
    }
  };
  return (
    <Toggle
      label="Let models open any web address"
      detail={on ? 'Any public page, without asking. A page could tell a model to send your chat to a website in an address.' : 'Off: Quo asks before opening an address nobody found.'}
      on={on}
      onChange={next => void change(next)}
    />
  );
}
