export const PLAYER_VERSION = '0.1.0';
/** Control-plane API origin. Defaults to the page origin (production: same domain behind the proxy). */
export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined) ?? window.location.origin;
/**
 * DEVELOPMENT/TEST ONLY: a synthetic adapter that simulates a player without contacting any
 * video provider, for automated tests of the control plane. Never enabled in production builds
 * unless VITE_ENABLE_TEST_ADAPTER=true is set explicitly at build time.
 */
export const TEST_ADAPTER_ALLOWED = import.meta.env.DEV || import.meta.env.VITE_ENABLE_TEST_ADAPTER === 'true';
