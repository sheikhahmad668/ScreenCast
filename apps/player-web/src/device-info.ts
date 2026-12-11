import type { DeviceInfo } from '@screencast/shared-types';
import { PLAYER_VERSION } from './config';

/** Self-reported, coarse technical info only. No location, no identifiers beyond the user agent. */
export function collectDeviceInfo(): DeviceInfo {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'ChromeOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? (/arm|aarch64/i.test(ua) ? 'Linux (ARM, e.g. Raspberry Pi)' : 'Linux') : 'Unknown';
  const deviceType = /SMART-TV|SmartTV|Tizen|Web0S|webOS|BRAVIA|AFT|Android TV|GoogleTV/i.test(ua) ? 'Smart TV / TV device' : /Android|iPad|Tablet/i.test(ua) ? 'Tablet' : 'Computer / signage player';
  return {
    deviceType,
    os,
    userAgent: ua.slice(0, 512),
    playerVersion: PLAYER_VERSION,
    resolution: `${Math.round(screen.width * devicePixelRatio)}x${Math.round(screen.height * devicePixelRatio)}`,
    orientation: screen.width >= screen.height ? 'landscape' : 'portrait',
    capabilities: {
      fullscreen: !!document.documentElement.requestFullscreen,
      mse: 'MediaSource' in window,
      wakeLock: 'wakeLock' in navigator,
      iframe: true,
    },
  };
}
