export interface DeviceCredential {
  deviceId: string;
  organizationId: string;
  screenCode: string;
  token: string;
}
/**
 * Optional screen slot (?screen=2) so several player windows in ONE browser can each be a
 * separate paired screen (e.g. testing several screens on one laptop). No slot = default identity.
 */
export const SCREEN_SLOT: string = (() => {
  try {
    const v = new URLSearchParams(window.location.search).get('screen') ?? '';
    return /^[A-Za-z0-9_-]{1,32}$/.test(v) ? v : '';
  } catch {
    return '';
  }
})();
const suffix = SCREEN_SLOT ? `.${SCREEN_SLOT}` : '';
const KEY = `scgp.device.v1${suffix}`;
const SEEN = `scgp.seen.v1${suffix}`;
const MAX_SEEN = 300;

export function loadCredential(): DeviceCredential | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return v?.token && v?.deviceId ? v : null;
  } catch {
    return null;
  }
}
export const saveCredential = (c: DeviceCredential) => localStorage.setItem(KEY, JSON.stringify(c));
export const clearCredential = () => {
  localStorage.removeItem(KEY);
  localStorage.removeItem(SEEN);
};

/** Persistent de-duplication of processed command ids (survives reloads). */
export class SeenCommands {
  private ids: string[];
  constructor(private storage: Storage = localStorage) {
    try {
      this.ids = JSON.parse(storage.getItem(SEEN) ?? '[]');
    } catch {
      this.ids = [];
    }
  }
  has(id: string) {
    return this.ids.includes(id);
  }
  add(id: string) {
    this.ids.push(id);
    if (this.ids.length > MAX_SEEN) this.ids = this.ids.slice(-MAX_SEEN);
    this.storage.setItem(SEEN, JSON.stringify(this.ids));
  }
}
