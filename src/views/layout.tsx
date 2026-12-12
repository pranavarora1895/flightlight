import { raw } from "hono/html";
import { HELP_CSS, HelpButton } from "./help";
import type { Child } from "hono/jsx";

const CSS = `
:root {
  --bg: #0d1214; --surface: #141b1e; --surface-2: #1c2529; --border: #34444b; --hair: rgba(214,234,239,.14);
  --text: #dfecef; --muted: #86a0a9; --accent: #f2ee2a; --ink: #15191c; --field: #0a0f11;
  --good: #7ddc8f; --bad: #ff8a80;
  --h0: #2fbf5b; --h1: #9ad14b; --h2: #f2c12e; --h3: #f08a2c; --h4: #e5483d;
  --display: "Chakra Petch", "Segoe UI", system-ui, sans-serif;
  --mono: "JetBrains Mono", ui-monospace, Consolas, monospace;
}
* { box-sizing: border-box; }
body {
  margin: 0; font-family: "Inter", "Segoe UI", system-ui, sans-serif; color: var(--text);
  background: var(--bg) radial-gradient(rgba(214,234,239,.07) 1px, transparent 1px) 0 0 / 14px 14px;
}
a { color: var(--text); text-decoration: underline; text-underline-offset: 2px; }
h1 { font-family: var(--display); font-weight: 600; font-size: 30px; line-height: 1.1; margin: 0; letter-spacing: -.5px; }
h2 { font-family: var(--mono); font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; font-weight: 600; margin: 0 0 12px; color: var(--muted); }
.container { max-width: 1240px; margin: 0 auto; padding: 20px 14px 48px; }
.card { background: var(--surface); border: 1px solid var(--border); padding: 16px; margin-bottom: 16px; min-width: 0; position: relative; }
.header { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-end; justify-content: space-between; margin-bottom: 18px; padding: 16px 18px 16px 26px; background: var(--surface); border: 1px solid var(--border); position: relative; }
.header::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 10px; background: var(--accent); border-right: 1px solid var(--border); }
.eyebrow { font-family: var(--mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: var(--muted); margin-bottom: 6px; display: flex; gap: 14px; }
.header .actions { display: flex; gap: 8px; align-items: center; }
.muted { color: var(--muted); font-size: 13px; line-height: 1.5; }
.flash { padding: 10px 14px; margin-bottom: 16px; font-size: 14px; border: 1px solid var(--border); }
.flash.ok { background: var(--accent); color: var(--ink); border-color: var(--accent); }
.flash.err { background: #3a1714; color: #ffb4ab; border-color: #6b2a24; }
.flash.block { background: var(--h4); color: #fff; border-color: var(--h4); font-weight: 500; }
.flash.warn { background: #3a2f0f; color: #f6d77a; border-color: #6b5520; }
button:disabled { opacity: .45; cursor: not-allowed; }
.login-alt { display: flex; justify-content: space-between; align-items: center; margin-top: 16px; font-size: 13px; }
.login-alt a, button.linklike { color: var(--muted); background: none; border: 0; padding: 0; font: inherit; text-transform: none; letter-spacing: 0; text-decoration: underline; cursor: pointer; }
.login-alt a:hover, button.linklike:hover { color: var(--accent); }
.ap { position: relative; }
.ap-results { position: absolute; left: 0; right: 0; top: 100%; z-index: 40; background: var(--surface); border: 1px solid var(--border); border-top: 0; max-height: 320px; overflow: auto; box-shadow: 0 10px 24px rgba(0,0,0,.45); }
.ap-results:empty { display: none; }
.ap-opt { display: flex; gap: 12px; align-items: center; width: 100%; text-align: left; padding: 8px 12px; background: none; border: 0; border-bottom: 1px solid var(--border); color: var(--text); cursor: pointer; font: inherit; text-transform: none; letter-spacing: 0; }
.ap-opt:hover, .ap-opt:focus { background: var(--field); outline: none; }
.ap-code { font-family: 'JetBrains Mono', monospace; font-weight: 600; color: var(--accent); min-width: 36px; }
.ap-main { display: flex; flex-direction: column; font-size: 14px; }
.ap-sub { font-size: 12px; color: var(--muted); }
.ap-empty { padding: 10px 12px; color: var(--muted); font-size: 13px; }
button.mini { padding: 4px 10px; font-size: 11px; margin-right: 6px; background: transparent; color: var(--text); border: 1px solid var(--border); }
button.mini:hover { border-color: var(--accent); color: var(--accent); }
button.danger, button.mini.danger { color: #ffb4ab; border-color: #6b2a24; }
button.danger:hover, button.mini.danger:hover { background: #3a1714; color: #ffd3cd; }
tr.inactive td { opacity: .5; }
.admin-card { border-left: 4px solid var(--h4); }
.run-btn { display: inline-flex; align-items: center; gap: 10px; }
.go-arrows { width: 16px; height: 20px; flex: none; fill: none; stroke: #006b60; stroke-width: 2.8; stroke-linecap: square; stroke-linejoin: miter;
  filter: drop-shadow(0 0 2px rgba(0,190,165,.75)); }
.go-arrows path { animation: go-rise 1.3s ease-in-out infinite; }
.go-arrows path:nth-child(2) { animation-delay: .18s; }
.run-btn:hover .go-arrows path { animation-duration: .65s; }
.run-btn:disabled .go-arrows { display: none; }
@keyframes go-rise {
  0%, 100% { opacity: .45; transform: translateY(2px); }
  50% { opacity: 1; transform: translateY(-1px); }
}
@media (prefers-reduced-motion: reduce) { .go-arrows path { animation: none; opacity: 1; } }
.site-footer { text-align: center; padding: 24px 16px 32px; font-family: 'JetBrains Mono', monospace; font-size: 11px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--muted); }
.site-footer a { color: var(--muted); text-decoration: none; border-bottom: 1px solid var(--border); }
.site-footer a:hover { color: var(--accent); border-color: var(--accent); }
button, .btn { background: var(--text); color: var(--ink); border: 1px solid var(--text); border-radius: 0; padding: 9px 16px; font-size: 12px; font-family: var(--mono); letter-spacing: 1px; text-transform: uppercase; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-block; }
button.primary, .btn.primary { background: var(--accent); color: var(--ink); border-color: var(--accent); }
button.secondary, .btn.secondary { background: transparent; color: var(--text); border-color: var(--border); }
button:hover, .btn:hover { filter: brightness(1.15); }
button:disabled { opacity: .55; cursor: wait; }
label { display: block; font-family: var(--mono); font-size: 10px; letter-spacing: 1.2px; text-transform: uppercase; font-weight: 600; margin-bottom: 4px; color: var(--muted); }
input, select { width: 100%; background: var(--field); color: var(--text); border: 1px solid var(--border); border-radius: 0; padding: 8px 10px; font-size: 14px; font-family: var(--mono); }
input:focus, select:focus { outline: 3px solid var(--accent); outline-offset: 0; }
input[type=checkbox] { width: auto; accent-color: var(--accent); }
input[type=date] { color-scheme: dark; }
.form-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }
.check { display: flex; gap: 8px; align-items: flex-start; font-family: inherit; font-size: 14px; text-transform: none; letter-spacing: 0; color: var(--text); font-weight: 400; }
.hint { font-size: 12px; color: var(--muted); margin-top: 4px; font-weight: 400; font-family: "Inter", system-ui, sans-serif; text-transform: none; letter-spacing: 0; }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); margin-bottom: 18px; border: 1px solid var(--border); background: var(--surface); }
.kpi { padding: 12px 16px; border-right: 1px solid var(--hair); }
.kpi:first-child { background: var(--accent); }
.kpi .label { font-family: var(--mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--muted); }
.kpi:first-child, .kpi:first-child .label, .kpi:first-child .sub { color: var(--ink); }
.kpi .value { font-family: var(--display); font-size: 30px; font-weight: 600; margin: 4px 0 2px; font-variant-numeric: tabular-nums; line-height: 1.05; }
.kpi .sub { font-size: 12px; color: var(--muted); }
.down { color: var(--good); } .up { color: var(--bad); }
.layout { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 1000px) { .layout { grid-template-columns: minmax(0, 1fr) 340px; } .side { position: sticky; top: 12px; align-self: start; } }
.tabs { display: flex; gap: 0; margin-bottom: 12px; flex-wrap: wrap; align-items: center; }
.tab { padding: 7px 14px; border: 1px solid var(--border); margin-right: -1px; font-family: var(--mono); font-size: 11px; letter-spacing: 1px; text-transform: uppercase; color: var(--text); text-decoration: none; background: transparent; }
.tab.active { background: var(--accent); color: var(--ink); border-color: var(--accent); }
.grid-wrap { overflow: auto; max-height: 70vh; border: 1px solid var(--hair); }
table.grid { border-collapse: separate; border-spacing: 2px; font-size: 12px; font-family: var(--mono); font-variant-numeric: tabular-nums; }
table.grid th { position: sticky; background: var(--surface); color: var(--muted); font-weight: 500; padding: 4px 6px; white-space: nowrap; z-index: 1; font-size: 11px; }
table.grid thead th { top: 0; }
table.grid tbody th { left: 0; text-align: right; z-index: 2; }
table.grid thead th:first-child { left: 0; z-index: 3; font-size: 9px; letter-spacing: 1px; text-transform: uppercase; }
table.grid th .wd { display: block; font-size: 9px; letter-spacing: 1px; text-transform: uppercase; opacity: .75; }
table.grid td { min-width: 52px; height: 32px; text-align: center; padding: 0; }
table.grid td button { all: unset; display: block; width: 100%; height: 100%; line-height: 32px; cursor: pointer; color: var(--ink); font-weight: 600; font-family: var(--mono); font-size: 12px; }
table.grid td button:hover { outline: 2px solid var(--text); outline-offset: -2px; }
td.h0 { background: var(--h0); } td.h1 { background: var(--h1); } td.h2 { background: var(--h2); } td.h3 { background: var(--h3); }
td.h4 { background: var(--h4); } td.h4 button { color: #fff; }
td.na { background: rgba(214,234,239,.04); color: var(--muted); }
td.blocked { background: repeating-linear-gradient(45deg, transparent, transparent 3px, rgba(214,234,239,.07) 3px, rgba(214,234,239,.07) 4px); }
td.stale { opacity: .45; }
td.best button { outline: 3px solid var(--text); outline-offset: -3px; }
td.alert button::after { content: "◆"; font-size: 7px; vertical-align: super; margin-left: 2px; }
td.split button::before { content: "S·"; font-size: 9px; opacity: .7; }
.legend { display: flex; gap: 14px; flex-wrap: wrap; align-items: center; margin-top: 10px; font-family: var(--mono); font-size: 10px; letter-spacing: .5px; text-transform: uppercase; color: var(--muted); }
.legend .sw { display: inline-block; width: 14px; height: 14px; vertical-align: middle; margin-right: 0; border: 1px solid var(--hair); }
.scale { display: inline-flex; gap: 0; vertical-align: middle; margin-right: 4px; }
.panel-price { font-family: var(--display); font-size: 44px; font-weight: 600; line-height: 1; margin: 10px 0 4px; }
.panel-title { font-family: var(--display); font-size: 20px; font-weight: 600; margin: 0 0 2px; }
.kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; font-size: 13px; margin: 12px 0; border-top: 1px solid var(--hair); padding-top: 10px; }
.kv dt { color: var(--muted); font-family: var(--mono); font-size: 10px; text-transform: uppercase; letter-spacing: 1px; padding-top: 2px; } .kv dd { margin: 0; }
.path { font-family: var(--mono); font-weight: 600; letter-spacing: 1px; }
.warnbox { background: var(--accent); border: 1px solid var(--accent); color: var(--ink); padding: 8px 10px; font-size: 12px; margin: 10px 0; }
.links { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.links .btn { text-align: center; }
.section { margin-top: 18px; }
.htmx-indicator { display: none; } .htmx-request .htmx-indicator, .htmx-request.htmx-indicator { display: inline; }
table.family { width: 100%; font-size: 13px; border-collapse: collapse; }
table.family td, table.family th { padding: 6px 4px; border-bottom: 1px solid var(--hair); text-align: left; }
table.family th { font-family: var(--mono); font-size: 10px; letter-spacing: 1px; text-transform: uppercase; color: var(--muted); font-weight: 600; }
details > summary { cursor: pointer; font-family: var(--mono); font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; font-weight: 600; }
.login-wrap { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
.login-card { width: 100%; max-width: 420px; padding-left: 28px; }
.login-card::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 10px; background: var(--accent); border-right: 1px solid var(--border); }
.stack { display: grid; gap: 14px; }
`;

const LOCAL_TIME_SCRIPT = `
function flLocalize(root){(root||document).querySelectorAll('time[data-local]').forEach(function(el){var d=new Date(el.getAttribute('datetime'));if(!isNaN(d))el.textContent=d.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});});}
document.addEventListener('DOMContentLoaded',function(){flLocalize();});
document.addEventListener('htmx:afterSwap',function(e){flLocalize(e.target);});
`;

export function Layout(props: { title: string; children: Child }) {
  return (
    <>
    {raw("<!DOCTYPE html>")}
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title}</title>
        <style>{raw(CSS + HELP_CSS)}</style>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;600&family=Inter:wght@400;600&family=JetBrains+Mono:wght@400;600&display=swap" />
        <script src="https://unpkg.com/htmx.org@2.0.4" defer></script>
        <script>{raw(LOCAL_TIME_SCRIPT)}</script>
      </head>
      <body>
        {props.children}
        <HelpButton />
        <footer class="site-footer">
          © 2027 Pranav Arora · <a href="https://pranavarora.dev" target="_blank" rel="noopener">pranavarora.dev</a>
        </footer>
      </body>
    </html>
    </>
  );
}

/** Rendered server-side in UTC, then converted to the viewer's time zone in the browser. */
export function LocalTime(props: { iso: string | null; fallback?: string }) {
  if (!props.iso) return <span>{props.fallback ?? "Never"}</span>;
  return (
    <time datetime={props.iso} data-local="1">
      {new Date(props.iso).toISOString().replace("T", " ").slice(0, 16)} UTC
    </time>
  );
}

export function LoginPage(props: { error?: string; message?: string; rememberedEmail?: string }) {
  if (props.rememberedEmail) {
    return (
      <Layout title="Sign in · Flightlight">
        <div class="login-wrap">
          <div class="card login-card">
            <div class="eyebrow"><span>Flightlight</span><span>Family fare tracker</span></div>
            <h1>Welcome back</h1>
            <p class="muted">This device is remembered, so no email is needed.</p>
            <form method="post" action="/auth/device" class="stack" style="margin-top:20px">
              <button type="submit" class="primary">Continue as {props.rememberedEmail}</button>
            </form>
            <div class="login-alt">
              <a href="/?other=1">Use a different email</a>
              <form method="post" action="/auth/forget-device" style="display:inline">
                <button type="submit" class="linklike">Forget this device</button>
              </form>
            </div>
            {props.error && <div class="flash err">{props.error}</div>}
            {props.message && <div class="flash ok">{props.message}</div>}
          </div>
        </div>
      </Layout>
    );
  }
  return (
    <Layout title="Sign in · Flightlight">
      <div class="login-wrap">
        <div class="card login-card">
          <div class="eyebrow"><span>Flightlight</span><span>Family fare tracker</span></div>
          <h1>Sign in</h1>
          <p class="muted">Enter your email for a sign-in link. First-time users also need the family invite code. After that, this device is remembered for 90 days.</p>
          <form method="post" action="/auth/login" class="stack" style="margin-top:20px">
            <div>
              <label for="email">Email</label>
              <input id="email" name="email" type="email" required autocomplete="email" placeholder="you@example.com" />
            </div>
            <div>
              <label for="invite_code">
                Invite code <span class="muted" style="font-weight:400">(new users only)</span>
              </label>
              <input id="invite_code" name="invite_code" type="password" autocomplete="off" placeholder="Leave blank if you've signed in before" />
            </div>
            <button type="submit" class="primary">Send sign-in link</button>
            {props.error && <div class="flash err">{props.error}</div>}
            {props.message && <div class="flash ok">{props.message}</div>}
          </form>
        </div>
      </div>
    </Layout>
  );
}
