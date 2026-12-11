import Link from 'next/link';
export const metadata = { title: 'Terms of Service' };
export default function Terms() {
  return (
    <main id="main" className="mx-auto max-w-3xl px-4 py-16 text-sm leading-7 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold">
      <Link href="/" className="text-brand">← Home</Link>
      <h1 className="mt-6 text-3xl font-semibold">Terms of Service</h1>
      <p className="mt-2 text-muted">Template for operators of a ScreenCast Global Pro deployment. Have it reviewed by counsel before publishing.</p>
      <h2>Authorized screens and content</h2>
      <p>You may only pair displays you own or are authorized to manage, and only broadcast content you have the right to display publicly on those displays.</p>
      <h2>Provider rules</h2>
      <p>Playback uses official provider players. You must not attempt to remove provider branding or advertisements, bypass embedding, geographic, age or authentication restrictions, or use the service to generate artificial views or engagement.</p>
      <h2>Availability</h2>
      <p>Playback depends on each screen’s internet connection and on third-party providers, which may change or restrict their players at any time.</p>
      <h2>Plans</h2>
      <p>Plans are priced per managed screen. Plans above 10,000 screens are subject to infrastructure capacity approval.</p>
    </main>
  );
}
