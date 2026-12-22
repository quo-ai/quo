import { webBridge } from '../web/bridge';
import { setWebSettings, useWebSettings } from '../web/settings';
import { Toggle } from './Toggle';
import { AllowedSites } from './web/AllowedSites';
import { OpenAnyAddress } from './web/OpenAnyAddress';
import { SearchServices } from './web/SearchServices';

/** Whether models may search the web, and (desktop app) with which search service. */
export function WebSettings() {
  const settings = useWebSettings();
  const bridge = webBridge();
  return (
    <>
      <p className="note keys-intro">
        Models search when a question needs it. They open addresses you wrote, a search found, or a page they read links to. Quo asks you before any other address, unless you allowed its site or let them open any address.
      </p>
      <div className="toggle-list">
        <Toggle label="Let cloud models search the web" detail="Quo’s cloud models and your own keys. Off by itself when you’re offline." on={settings.online} onChange={online => setWebSettings({ online })} />
        {/* Offline models search only through the desktop app's web service. */}
        {bridge && <Toggle label="Let offline models search the web" detail="Off keeps an offline chat fully offline." on={settings.offline} onChange={offline => setWebSettings({ offline })} />}
        {bridge && <OpenAnyAddress bridge={bridge} />}
      </div>
      {bridge && <AllowedSites bridge={bridge} />}
      {bridge && <SearchServices bridge={bridge} />}
    </>
  );
}
