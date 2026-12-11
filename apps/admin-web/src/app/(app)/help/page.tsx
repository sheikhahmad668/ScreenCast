import { Card, PageHeader } from '@/components/ui';

const FAQ = [
  ['How do I add a screen?', 'Open /player in a browser on the display (Chrome or Edge kiosk mode recommended). Enter the code it shows on the Pair a screen page, then approve on the display.'],
  ['Why does a screen say "Tap to start"?', 'The browser blocked autoplay. Start broadcasts muted, or run the display browser in kiosk mode with an autoplay policy (see docs/PLAYER.md).'],
  ['A screen reports EMBED_DISABLED', 'The video owner disabled embedding, or the video is private or age restricted. Choose another video. ScreenCast never bypasses provider restrictions.'],
  ['What happens if a screen loses internet?', 'It keeps playing what it already loaded when the provider allows it. When it reconnects it receives its current assignment. Ended broadcasts are never replayed.'],
  ['Why is "Confirmed playback" lower than "Delivered"?', 'Delivered means the screen received the instruction. Confirmed means its player reported PLAYING. The difference is screens still loading, blocked by autoplay, or failing.'],
  ['Which providers are supported?', 'YouTube in this release. Vimeo, Facebook, direct MP4/HLS/DASH are planned. TikTok, Instagram and X embeds do not allow remote playback control.'],
];

export default function HelpPage() {
  return (
    <>
      <PageHeader title="Help Center" description="Answers to common questions. Full documentation is in the repository's docs folder." />
      <div className="grid gap-3 md:grid-cols-2">
        {FAQ.map(([q, a]) => (
          <Card key={q}><h2 className="font-semibold">{q}</h2><p className="mt-2 text-sm text-muted">{a}</p></Card>
        ))}
      </div>
    </>
  );
}
