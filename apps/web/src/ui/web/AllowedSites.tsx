import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { unwrap } from '../../native';
import type { DesktopWeb } from '../../web/bridge';

/** Sites the person allowed in the approval window ("Allow this site"): listed so they can take one off, or all. */
export function AllowedSites({ bridge }: { bridge: DesktopWeb }) {
  const [sites, setSites] = useState<string[] | null>(null);
  useEffect(() => {
    if (bridge.sites) void bridge.sites().then(result => setSites(result.ok ?? []));
  }, [bridge]);
  if (!bridge.sites || !bridge.forgetSite || !sites?.length) return null;
  const forget = async (site?: string) => {
    try {
      setSites(unwrap(await bridge.forgetSite!(site)));
    } catch {
      // The list stays as main has it.
    }
  };
  return (
    <div className="allowed-sites">
      <p className="settings-label">Sites models may open any page on</p>
      <ul>
        {sites.map(site => (
          <li key={site}>
            <span>{site}</span>
            <button type="button" className="icon-btn press" onClick={() => void forget(site)} aria-label={`Take ${site} off`} title="Take it off: Quo asks again">
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
      {sites.length > 1 && <button type="button" className="btn-link muted" onClick={() => void forget()}>Take them all off</button>}
    </div>
  );
}
