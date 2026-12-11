export * from './capabilities';
export * from './parse';
export type * from './player';

import { PROVIDERS } from './capabilities';
import { parseVideoUrl } from './parse';

/** Combined structural validation + capability check (no network). */
export function inspectVideoUrl(url: string) {
  const parsed = parseVideoUrl(url);
  if (!parsed.ok) return { parsed, provider: parsed.provider ? PROVIDERS[parsed.provider] : undefined, broadcastable: false as const };
  const provider = PROVIDERS[parsed.provider];
  return { parsed, provider, broadcastable: provider.status === 'available' && provider.capabilities.remotePlayback };
}
