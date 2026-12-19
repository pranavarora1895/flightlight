import { HELP_VIDEO_URL, MANUAL_RUN_COOLDOWN_HOURS, MAX_AUTO_CHECK_DAYS, QUOTA_RESERVE, TRUSTED_DEVICE_DAYS } from "../constants";

const STEPS: { title: string; body: string }[] = [
  {
    title: "Sign in",
    body: `Enter your email and open the link we send you. First-time users also need the family invite code. After that, this device is remembered for ${TRUSTED_DEVICE_DAYS} days, so you just click "Continue as you".`,
  },
  {
    title: "Set your trip",
    body: "Open Trip and alert settings below the grid. Pick where you fly from and to, the range of days you could leave, the range you could come back, and the shortest trip you'd take.",
  },
  {
    title: "Check prices now",
    body: `Press the yellow Check prices now button (the one with the rising teal arrows) at the top right to search fares for your trip straight away. It takes about a minute and fills the grid. You can use it once every ${MANUAL_RUN_COOLDOWN_HOURS} hours; between times the arrows disappear and a note says when it's free again.`,
  },
  {
    title: "Read the price grid",
    body: "Each row is a departure day and each column is a return day. Green is cheap and red is expensive. ◆ marks fares at or below your alert price, and the outlined cell is the best fare. Striped cells are shorter than your minimum trip.",
  },
  {
    title: "Look at a fare",
    body: "Click any price to see its history, the airline and route, and a button that opens the same search in Google Flights so you can book.",
  },
  {
    title: "Split tickets (optional)",
    body: "Turn on split tickets to also price a cheaper self-transfer through a big airport on the way. Flightlight picks up to two hubs for your route (for St. John's that's usually Toronto or Montreal) and shows them next to the option. Those cells show S·. They're separate tickets, so missed connections aren't protected.",
  },
  {
    title: "Get alerts",
    body: "Set Alert at or below to the price you'd book at, and a drop % to hear about big falls. You get one email with the best dates when either happens.",
  },
  {
    title: "Automatic checks and limits",
    body: `Prices are checked automatically until the end date you set (at most ${MAX_AUTO_CHECK_DAYS} days ahead). Check prices now works once every ${MANUAL_RUN_COOLDOWN_HOURS} hours. Searches come from a free monthly allowance: when it runs low (${QUOTA_RESERVE} are kept back), checks pause and a red banner explains why.`,
  },
];

export function HelpButton() {
  return (
    <>
      <button type="button" class="help-fab" aria-label="How to use Flightlight" title="How to use Flightlight" onclick="document.getElementById('help-dialog').showModal()">
        ?
      </button>
      <dialog id="help-dialog" class="help-dialog" onclick="if(event.target===this)this.close()">
        <div class="help-inner">
          <div class="help-head">
            <div>
              <div class="eyebrow"><span>Flightlight</span><span>Guide</span></div>
              <h2>How to use Flightlight</h2>
            </div>
            <button type="button" class="secondary" onclick="document.getElementById('help-dialog').close()" aria-label="Close">Close</button>
          </div>
          {HELP_VIDEO_URL &&
            (/youtube(-nocookie)?\.com\/embed\//.test(HELP_VIDEO_URL) ? (
              <iframe class="help-video" src={HELP_VIDEO_URL} title="Flightlight tutorial" loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen />
            ) : (
              <video class="help-video" src={HELP_VIDEO_URL} controls preload="none" playsinline />
            ))}
          <ol class="help-steps">
            {STEPS.map((s) => (
              <li>
                <strong>{s.title}</strong>
                <p>{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </dialog>
    </>
  );
}

export const HELP_CSS = `
.help-fab { position: fixed; left: 20px; bottom: 20px; z-index: 50; width: 44px; height: 44px; padding: 0; border-radius: 0; background: var(--accent); color: var(--ink); border: 0; font-family: 'Chakra Petch', sans-serif; font-size: 22px; font-weight: 600; cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,.45); }
.help-fab:hover { filter: brightness(1.08); }
.help-dialog { max-width: 640px; width: calc(100% - 32px); max-height: calc(100vh - 48px); padding: 0; border: 1px solid var(--border); border-left: 8px solid var(--accent); background: var(--surface); color: var(--text); }
.help-dialog::backdrop { background: rgba(5,8,9,.72); }
.help-inner { padding: 22px 24px 26px; }
.help-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.help-head h2 { font-family: 'Chakra Petch', sans-serif; font-size: 26px; font-weight: 600; margin: 6px 0 0; color: var(--text); text-transform: none; letter-spacing: 0; }
.help-video { width: 100%; aspect-ratio: 16 / 9; margin-top: 16px; border: 1px solid var(--border); background: #000; }
.help-steps { margin: 18px 0 0; padding: 0; list-style: none; counter-reset: step; }
.help-steps li { counter-increment: step; position: relative; padding: 12px 0 12px 44px; border-top: 1px solid var(--border); }
.help-steps li::before { content: counter(step, decimal-leading-zero); position: absolute; left: 0; top: 12px; font-family: 'JetBrains Mono', monospace; font-size: 13px; color: var(--accent); }
.help-steps strong { font-family: 'JetBrains Mono', monospace; font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; }
.help-steps p { margin: 4px 0 0; color: var(--muted); font-size: 14px; line-height: 1.5; }
@media (max-width: 600px) { .help-fab { left: 12px; bottom: 12px; } }
`;
