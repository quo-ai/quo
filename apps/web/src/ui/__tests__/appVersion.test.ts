import { describe, expect, it } from 'vitest';
import { updateDetail } from '../AppVersion';

describe('the version line in Settings', () => {
  it('says plainly where the desktop app’s updates stand', () => {
    const at = (state: Parameters<typeof updateDetail>[0]) => updateDetail(state);
    expect(at(null)).toBe('');
    expect(at({ state: 'idle', current: '1.8.0' })).toBe('');
    expect(at({ state: 'current', current: '1.8.0' })).toBe('Up to date.');
    expect(at({ state: 'downloading', current: '1.8.0', version: '1.8.1', percent: 40 })).toBe('Downloading Quo 1.8.1…');
    expect(at({ state: 'ready', current: '1.8.0', version: '1.8.1' })).toBe('Quo 1.8.1 is ready. Restart to finish.');
    expect(at({ state: 'available', current: '1.8.0', version: '1.8.1' })).toMatch(/^Quo 1\.8\.1 is out\. This Mac version can’t update itself/);
    expect(at({ state: 'available', current: '1.8.0', version: null })).toMatch(/^A new version is out/);
    expect(at({ state: 'error', current: '1.8.0' })).toMatch(/Couldn’t check/);
    expect(at({ state: 'flathub', current: '1.8.0' })).toBe('Flathub keeps Quo up to date.');
  });
});
