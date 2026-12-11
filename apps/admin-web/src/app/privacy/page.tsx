import Link from 'next/link';
export const metadata = { title: 'Privacy Policy' };
export default function Privacy() {
  return (
    <main id="main" className="mx-auto max-w-3xl px-4 py-16 text-sm leading-7 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold">
      <Link href="/" className="text-brand">← Home</Link>
      <h1 className="mt-6 text-3xl font-semibold">Privacy Policy</h1>
      <p className="mt-2 text-muted">Template for operators of a ScreenCast Global Pro deployment. Have it reviewed by counsel before publishing.</p>
      <h2>What we collect</h2>
      <p>Account data (name, email, organization), screen metadata entered by administrators (name, country, city, optional location), device technical data reported by the player (browser, resolution, player version), and playback telemetry (state changes, errors, heartbeats).</p>
      <h2>What we do not collect</h2>
      <p>We do not download, store or re-host video files. Screens never send their GPS position. Playback telemetry describes devices, not people: it is not audience measurement.</p>
      <h2>Retention</h2>
      <p>Playback events are kept 90 days, device health reports 30 days, audit logs 1 year by default. Account data is kept while the organization is active.</p>
      <h2>Third-party players</h2>
      <p>Videos play in the provider’s official embedded player (for example YouTube), which is subject to that provider’s own privacy policy and may set its own cookies on the display.</p>
      <h2>Your rights</h2>
      <p>Organization administrators can export screen metadata and delete screens. Contact the operator of this deployment for access or deletion requests.</p>
    </main>
  );
}
