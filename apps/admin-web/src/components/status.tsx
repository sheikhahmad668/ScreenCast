import { Badge, type Tone } from './ui';

const playbackTone: Record<string, Tone> = { PLAYING: 'green', PAUSED: 'amber', BUFFERING: 'cyan', LOADING: 'cyan', READY: 'blue', IDLE: 'gray', ENDED: 'gray', ERROR: 'red' };
const targetTone: Record<string, Tone> = { PENDING: 'gray', OFFLINE: 'gray', DELIVERED: 'blue', PLAYING: 'green', PAUSED: 'amber', BUFFERING: 'cyan', COMPLETED: 'indigo', FAILED: 'red', UNSUPPORTED: 'red', STOPPED: 'gray', REMOVED: 'gray' };
const broadcastTone: Record<string, Tone> = { DRAFT: 'gray', SCHEDULED: 'indigo', ACTIVE: 'green', PAUSED: 'amber', COMPLETED: 'blue', STOPPED: 'gray', FAILED: 'red', CANCELLED: 'gray' };
const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

export const ConnectionBadge = ({ connection }: { connection?: string | null }) =>
  connection === 'ONLINE' ? <Badge tone="green" dot>Online</Badge> : <Badge tone="gray" dot>Offline</Badge>;
export const PlaybackBadge = ({ state }: { state?: string | null }) => <Badge tone={playbackTone[state ?? 'IDLE'] ?? 'gray'}>{title(state ?? 'IDLE')}</Badge>;
export const TargetBadge = ({ state }: { state: string }) => <Badge tone={targetTone[state] ?? 'gray'}>{title(state)}</Badge>;
export const BroadcastBadge = ({ status }: { status: string }) => <Badge tone={broadcastTone[status] ?? 'gray'} dot={status === 'ACTIVE'}>{title(status)}</Badge>;
