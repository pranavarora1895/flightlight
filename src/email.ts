import { formatCad, googleFlightsSearchUrl } from "./constants";
import { daysBetween, formatDateShort, formatWeekday, parseUtcDate } from "./dates";
import type { Env, GridCell, User } from "./types";

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function sendViaCloudflare(
  env: Env,
  to: string,
  subject: string,
  html: string,
): Promise<void> {
  await env.EMAIL.send({
    from: env.FROM_EMAIL,
    to,
    subject,
    html,
    text: stripHtml(html),
  });
  console.log(`[email] sent via Cloudflare to ${to}: ${subject}`);
}

async function sendViaResend(
  from: string,
  apiKey: string,
  to: string,
  subject: string,
  html: string,
): Promise<void> {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Resend error ${response.status}: ${body}`);
  }

  console.log(`[email] sent via Resend (${from}) to ${to}: ${subject}`);
}

function isResendDomainError(message: string): boolean {
  return (
    message.includes("domain is not verified") ||
    message.includes("verify a domain")
  );
}

function isResendRecipientError(message: string): boolean {
  return message.includes("only send testing emails to your own email");
}

export class EmailDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

async function sendEmail(
  env: Env,
  to: string,
  subject: string,
  html: string,
): Promise<void> {
  // Local `wrangler dev` only simulates the send_email binding (nothing is
  // delivered), so local runs and EMAIL_PROVIDER=resend go straight to Resend.
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(env.APP_URL ?? "");
  if (env.EMAIL_PROVIDER !== "resend" && !isLocal) {
    try {
      await sendViaCloudflare(env, to, subject, html);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[email] Cloudflare send failed: ${message}`);
    }
  }

  try {
    await sendViaResend(env.FROM_EMAIL, env.RESEND_API_KEY, to, subject, html);
    return;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[email] Resend send failed: ${message}`);
    throw new EmailDeliveryError(formatEmailError(message));
  }
}

function formatEmailError(message: string): string {
  if (isResendDomainError(message) || isResendRecipientError(message)) {
    return (
      "Email is not set up yet. Add and verify pranavarora.dev at resend.com/domains " +
      "(copy the DNS records into Cloudflare), then sign-in links will work for thearanavarora@gmail.com and family."
    );
  }
  return "Could not send email. Please try again shortly.";
}

export async function sendMagicLinkEmail(
  env: Env,
  to: string,
  verifyUrl: string,
): Promise<void> {
  await sendEmail(env, to, "Sign in to Flightlight", renderMagicLinkEmail(verifyUrl));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Email palette mirrors the dashboard (dark Nova theme, traffic-light prices).
// Light palette: mail apps (Gmail especially) recolour dark emails unpredictably,
// so emails stay light with dark text and keep the Nova yellow as the accent.
const C = {
  bg: "#eef1f2",
  surface: "#ffffff",
  border: "#cfd8db",
  text: "#15191c",
  muted: "#3f4f56",
  accent: "#f2ee2a",
  ink: "#15191c",
  heat: ["#2fbf5b", "#9ad14b", "#f2c12e", "#f08a2c", "#e5483d"],
};
const MONO = "'JetBrains Mono', Consolas, 'Courier New', monospace";
const DISPLAY = "'Chakra Petch', 'Segoe UI', Arial, sans-serif";
const SANS = "'Segoe UI', Arial, sans-serif";

function heat(price: number, min: number, max: number): string {
  if (max <= min) return C.heat[0];
  return C.heat[Math.min(4, Math.floor(((price - min) / (max - min)) * 5))];
}

function label(text: string, color = C.muted): string {
  return `<div style="font-family:${MONO};font-size:10px;letter-spacing:2px;text-transform:uppercase;color:${color};">${escapeHtml(text)}</div>`;
}

function fullDate(iso: string): string {
  return `${formatWeekday(iso)} ${formatDateShort(iso)}`;
}

/** One cell per departure date: the cheapest valid return from that day, colored cheap to expensive. */
function departureStrip(cells: GridCell[], best: GridCell): string {
  const byDep = new Map<string, GridCell>();
  for (const c of cells) {
    const cur = byDep.get(c.depDate);
    if (!cur || c.price < cur.price) byDep.set(c.depDate, c);
  }
  const days = [...byDep.values()].sort((a, b) => a.depDate.localeCompare(b.depDate));
  if (days.length < 2) return "";
  const prices = days.map((d) => d.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const width = Math.floor(100 / days.length);
  const tds = days
    .map((d) => {
      const isBest = d.depDate === best.depDate;
      const day = parseUtcDate(d.depDate)?.getUTCDate() ?? "";
      return `<td width="${width}%" title="${formatDateShort(d.depDate)}: ${formatCad(d.price)}" style="background:${heat(d.price, min, max)};${isBest ? `outline:2px solid ${C.text};outline-offset:-2px;` : ""}height:30px;text-align:center;font-family:${MONO};font-size:11px;font-weight:700;color:${C.ink};">${day}</td>`;
    })
    .join("");
  return `
  <tr><td style="padding:22px 24px 0;">
    ${label("Cheapest return by departure day")}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="2" style="margin-top:8px;border-collapse:separate;"><tr>${tds}</tr></table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;"><tr>
      <td style="font-family:${MONO};font-size:10px;color:${C.muted};">${escapeHtml(formatDateShort(days[0].depDate))}</td>
      <td style="font-family:${MONO};font-size:10px;color:${C.muted};text-align:center;">
        <span style="color:${C.heat[0]};">&#9632;</span> ${formatCad(min)} &nbsp; <span style="color:${C.heat[4]};">&#9632;</span> ${formatCad(max)}
      </td>
      <td style="font-family:${MONO};font-size:10px;color:${C.muted};text-align:right;">${escapeHtml(formatDateShort(days[days.length - 1].depDate))}</td>
    </tr></table>
  </td></tr>`;
}

function fareRows(user: User, cells: GridCell[], min: number, max: number): string {
  return cells
    .map((c) => {
      const url = googleFlightsSearchUrl(user.origin, user.destination, c.depDate, c.retDate);
      const td = `padding:10px 8px;border-top:1px solid ${C.border};font-family:${SANS};font-size:13px;color:${C.text};`;
      const via = c.legs ? `<div style="font-family:${MONO};font-size:10px;color:${C.accent};">SPLIT VIA ${escapeHtml(c.legs.hub)}</div>` : "";
      return `<tr>
        <td style="${td}"><span style="display:inline-block;width:8px;height:8px;background:${heat(c.price, min, max)};margin-right:6px;"></span>${escapeHtml(fullDate(c.depDate))}</td>
        <td style="${td}">${escapeHtml(fullDate(c.retDate))}${via}</td>
        <td style="${td}color:${C.muted};font-family:${MONO};font-size:12px;">${daysBetween(c.depDate, c.retDate)}d</td>
        <td style="${td}font-family:${DISPLAY};font-size:16px;font-weight:600;text-align:right;">${formatCad(c.price)}</td>
        <td style="${td}text-align:right;"><a href="${escapeHtml(url)}" style="font-family:${MONO};font-size:11px;font-weight:700;letter-spacing:1px;color:${C.ink};background:${C.accent};padding:5px 8px;text-decoration:none;white-space:nowrap;">BOOK&nbsp;&rarr;</a></td>
      </tr>`;
    })
    .join("");
}

export function renderGridAlertEmail(
  appUrl: string,
  user: User,
  cells: GridCell[],
  reasons: string[],
): { subject: string; html: string } | null {
  if (cells.length === 0) return null;
  const sorted = [...cells].sort((a, b) => a.price - b.price);
  const best = sorted[0];
  const prices = sorted.map((c) => c.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const top = sorted.filter((c) => c.price <= user.alert_below).slice(0, 5);
  const list = top.length > 0 ? top : sorted.slice(0, 5);
  const drop =
    best.previousPrice !== undefined && best.previousPrice > best.price
      ? `<div style="font-family:${MONO};font-size:12px;color:${C.ink};margin-top:6px;">&#9660; ${formatCad(best.previousPrice - best.price)} since last check</div>`
      : "";
  const route = `${user.origin} &#8644; ${user.destination}`;
  const subject = `${user.origin} to ${user.destination} from ${formatCad(best.price)} · ${formatDateShort(best.depDate)} to ${formatDateShort(best.retDate)}`;
  const reasonText = reasons.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(". ");
  const bestBook = googleFlightsSearchUrl(user.origin, user.destination, best.depDate, best.retDate);

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><link href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=JetBrains+Mono:wght@400;700&display=swap" rel="stylesheet"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(reasonText)}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:${C.surface};border:1px solid ${C.border};">
  <tr>
    <td width="10" style="background:${C.accent};"></td>
    <td style="padding:18px 24px 16px;">
      ${label("Flightlight · Price alert")}
      <div style="font-family:${DISPLAY};font-size:28px;font-weight:600;color:${C.text};margin-top:6px;">${route}</div>
      <div style="font-family:${SANS};font-size:13px;color:${C.muted};margin-top:4px;">${escapeHtml(reasonText)}.</div>
    </td>
  </tr>
  <tr><td colspan="2" style="padding:0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td style="background:${C.accent};padding:18px 24px;">
        ${label("Best fare now", C.ink)}
        <div style="font-family:${DISPLAY};font-size:44px;font-weight:700;line-height:1.05;color:${C.ink};margin-top:4px;">${formatCad(best.price)}</div>
        <div style="font-family:${SANS};font-size:14px;color:${C.ink};">${escapeHtml(fullDate(best.depDate))} to ${escapeHtml(fullDate(best.retDate))} · ${daysBetween(best.depDate, best.retDate)} day${daysBetween(best.depDate, best.retDate) === 1 ? "" : "s"}${best.legs ? ` · split via ${escapeHtml(best.legs.hub)}` : ""}</div>
        ${drop}
        <div style="margin-top:14px;"><a href="${escapeHtml(bestBook)}" style="display:inline-block;background:${C.ink};color:${C.accent};font-family:${MONO};font-size:12px;letter-spacing:1.5px;text-decoration:none;padding:10px 16px;">OPEN IN GOOGLE FLIGHTS &rarr;</a></div>
      </td></tr>
    </table>
  </td></tr>
  <tr><td colspan="2"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    ${departureStrip(cells, best)}
    <tr><td style="padding:22px 24px 0;">
      ${label(top.length > 0 ? `At or below your ${formatCad(user.alert_below)} alert` : "Cheapest fares")}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px;border-collapse:collapse;">
        <tr>
          <td style="padding:0 8px 6px;font-family:${MONO};font-size:9px;letter-spacing:1px;color:${C.muted};">DEPART</td>
          <td style="padding:0 8px 6px;font-family:${MONO};font-size:9px;letter-spacing:1px;color:${C.muted};">RETURN</td>
          <td style="padding:0 8px 6px;font-family:${MONO};font-size:9px;letter-spacing:1px;color:${C.muted};">STAY</td>
          <td style="padding:0 8px 6px;font-family:${MONO};font-size:9px;letter-spacing:1px;color:${C.muted};text-align:right;">ROUND TRIP</td>
          <td></td>
        </tr>
        ${fareRows(user, list, min, max)}
      </table>
    </td></tr>
    <tr><td style="padding:24px;">
      <a href="${escapeHtml(appUrl)}/dashboard" style="display:block;text-align:center;border:1px solid ${C.text};color:${C.text};font-family:${MONO};font-size:12px;letter-spacing:1.5px;text-decoration:none;padding:12px;">OPEN YOUR PRICE GRID</a>
      <div style="font-family:${SANS};font-size:11px;line-height:1.5;color:${C.muted};margin-top:16px;">
        Prices are Google Flights calendar fares in CAD for 1 adult, round trip, and can change at any time. Split-ticket fares are separate tickets with a self-transfer at the hub.
        You get this because your alert is set to ${formatCad(user.alert_below)}${user.alert_drop_pct > 0 ? ` or a ${user.alert_drop_pct}% drop` : ""}. Change it in your <a href="${escapeHtml(appUrl)}/dashboard" style="color:${C.muted};">trip settings</a>.
      </div>
    </td></tr>
  </table></td></tr>
</table>
${copyrightLine()}
</td></tr></table>
</body></html>`;
  return { subject, html };
}

export async function sendGridAlertEmail(
  env: Env,
  user: User,
  cells: GridCell[],
  reasons: string[],
): Promise<void> {
  const email = renderGridAlertEmail(env.APP_URL, user, cells, reasons);
  if (email) await sendEmail(env, user.email, email.subject, email.html);
}

export function renderMagicLinkEmail(verifyUrl: string): string {
  const url = escapeHtml(verifyUrl);
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><link href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=JetBrains+Mono:wght@400;700&display=swap" rel="stylesheet"><title>Sign in to Flightlight</title></head>
<body style="margin:0;padding:0;background:${C.bg};">
<div style="display:none;max-height:0;overflow:hidden;">Your Flightlight sign-in link. It expires in 15 minutes.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};"><tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="width:100%;max-width:480px;background:${C.surface};border:1px solid ${C.border};">
  <tr>
    <td width="10" style="background:${C.accent};"></td>
    <td style="padding:24px 28px 28px;">
      ${label("Flightlight · Family fare tracker")}
      <div style="font-family:${DISPLAY};font-size:30px;font-weight:600;color:${C.text};margin-top:8px;">Sign in</div>
      <div style="font-family:${SANS};font-size:14px;line-height:1.5;color:${C.muted};margin-top:6px;">Open your price grid and manage your trip and alerts.</div>
      <div style="margin-top:22px;"><a href="${url}" style="display:inline-block;background:${C.accent};color:${C.ink};font-family:${MONO};font-size:13px;font-weight:700;letter-spacing:2px;text-decoration:none;padding:13px 22px;">SIGN IN &rarr;</a></div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:26px;border-top:1px solid ${C.border};"><tr>
        <td style="padding-top:12px;">${label("Expires")}<div style="font-family:${MONO};font-size:13px;color:${C.text};margin-top:2px;">15 MIN</div></td>
        <td style="padding-top:12px;">${label("Single use")}<div style="font-family:${MONO};font-size:13px;color:${C.text};margin-top:2px;">YES</div></td>
      </tr></table>
      <div style="font-family:${SANS};font-size:11px;line-height:1.5;color:${C.muted};margin-top:18px;">If you didn't ask for this, you can ignore this email. Button not working? Paste this link into your browser:<br><a href="${url}" style="color:${C.muted};word-break:break-all;">${url}</a></div>
    </td>
  </tr>
</table>
${copyrightLine()}
</td></tr></table>
</body></html>`;
}

function copyrightLine(): string {
  return `<div style="font-family:${MONO};font-size:10px;letter-spacing:1.5px;color:${C.muted};margin-top:16px;text-align:center;">&copy; 2027 PRANAV ARORA &middot; <a href="https://pranavarora.dev" style="color:${C.muted};text-decoration:none;">PRANAVARORA.DEV</a></div>`;
}
