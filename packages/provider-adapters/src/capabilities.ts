import type { VideoProvider } from '@screencast/shared-types';

export interface ProviderCapabilities {
  /** Remote playback through an official embed / player is implemented in this release. */
  remotePlayback: boolean;
  play: boolean;
  pause: boolean;
  stop: boolean;
  seek: boolean;
  volume: boolean;
  position: boolean;
  /** Browsers usually only allow autoplay when muted, unless the device runs in kiosk mode with an autoplay policy. */
  autoplayRequiresMute: boolean;
  /** Provider must show its own branding / ads; we never hide them. */
  providerBrandingRequired: boolean;
}

export interface ProviderInfo {
  provider: VideoProvider;
  label: string;
  /** Implementation status in this codebase. Only "available" providers can be broadcast. */
  status: 'available' | 'planned' | 'restricted';
  capabilities: ProviderCapabilities;
  limitations: string[];
}

const none: ProviderCapabilities = {
  remotePlayback: false,
  play: false,
  pause: false,
  stop: false,
  seek: false,
  volume: false,
  position: false,
  autoplayRequiresMute: true,
  providerBrandingRequired: true,
};

export const PROVIDERS: Record<VideoProvider, ProviderInfo> = {
  YOUTUBE: {
    provider: 'YOUTUBE',
    label: 'YouTube',
    status: 'available',
    capabilities: {
      remotePlayback: true,
      play: true,
      pause: true,
      stop: true,
      seek: true,
      volume: true,
      position: true,
      autoplayRequiresMute: true,
      providerBrandingRequired: true,
    },
    limitations: [
      'Uses the official YouTube IFrame Player API; YouTube branding and ads are shown as YouTube requires.',
      'Videos whose owner disabled embedding, private videos and age-restricted videos cannot play.',
      'Browsers block autoplay with sound unless the device is in kiosk mode with an autoplay policy, or someone taps the screen once. Broadcasts start muted by default.',
      'Live streams cannot be seeked beyond the live window.',
    ],
  },
  VIMEO: { provider: 'VIMEO', label: 'Vimeo', status: 'planned', capabilities: none, limitations: ['Planned for Phase 2 via the official Vimeo Player SDK. Owner privacy settings may block embedding.'] },
  FACEBOOK: { provider: 'FACEBOOK', label: 'Facebook Video', status: 'planned', capabilities: none, limitations: ['Planned for Phase 2 via the official Embedded Video Player. Only public videos can be embedded.'] },
  TIKTOK: { provider: 'TIKTOK', label: 'TikTok', status: 'restricted', capabilities: none, limitations: ['TikTok embeds do not expose a remote playback-control API; play/pause cannot be controlled remotely.'] },
  INSTAGRAM: { provider: 'INSTAGRAM', label: 'Instagram', status: 'restricted', capabilities: none, limitations: ['Instagram embeds do not support programmatic playback control.'] },
  X: { provider: 'X', label: 'X (Twitter)', status: 'restricted', capabilities: none, limitations: ['X post embeds do not support programmatic playback control.'] },
  MP4: { provider: 'MP4', label: 'Direct MP4', status: 'planned', capabilities: none, limitations: ['Planned for Phase 2 for media you own or are licensed to stream (HTML5 video).'] },
  HLS: { provider: 'HLS', label: 'HLS stream', status: 'planned', capabilities: none, limitations: ['Planned for Phase 2 for authorized, non-DRM HLS streams.'] },
  DASH: { provider: 'DASH', label: 'MPEG-DASH stream', status: 'planned', capabilities: none, limitations: ['Planned for Phase 2 for authorized, non-DRM DASH streams.'] },
};
