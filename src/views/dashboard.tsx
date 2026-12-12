import { airportLabel, findAirport, resolveHubsForRoute, type Airport } from "../airports";
import {
  formatCad,
  googleFlightsSearchUrl,
  MAX_AUTO_CHECK_DAYS,
  MAX_CHECK_INTERVAL_DAYS,
  MAX_STOPS_ANY,
  MAX_TRIP_MIN_DAYS,
  MIN_CHECK_INTERVAL_DAYS,
  MIN_TRIP_MIN_DAYS,
  QUOTA_RESERVE,
  STALE_CELL_DAYS,
  stopsLabel,
  todayUtc,
} from "../constants";
import {
  addDays,
  datesInRange,
  daysBetween,
  formatDateRange,
  formatDateShort,
  formatWeekday,
  isTripInPast,
  userTripDates,
} from "../dates";
import { quotaGuards, type QuotaStatus } from "../quota";
import { autoCheckEnded } from "../schedule";
import type { SearchPause } from "../admin";
import type { UserScheduleRow } from "../schedule";
import type { FareDetail, GridCell, User } from "../types";
import { Layout, LocalTime } from "./layout";

function autoCheckUntilLabel(user: User): string {
  return user.auto_check_until ? formatDateShort(user.auto_check_until) : "no end date";
}

export type GridView = "direct" | "best";

export interface DashboardProps {
  user: User;
  cells: GridCell[];
  view: GridView;
  quota: QuotaStatus;
  lastRunAt: string | null;
  nextCheckAt: string | null;
  family: UserScheduleRow[];
  /** Set while the manual-check cooldown is running. */
  runAvailableAt: string | null;
  isAdmin: boolean;
  searchPause: SearchPause | null;
  message?: string;
  error?: string;
}

const cellKey = (dep: string, ret: string) => `${dep}|${ret}`;

/** Latest price per date pair for the chosen view ("best" = cheaper of door-to-door and split). */
export function pickCells(cells: GridCell[], view: GridView): Map<string, GridCell> {
  const map = new Map<string, GridCell>();
  for (const cell of cells) {
    if (view === "direct" && cell.mode !== "direct") continue;
    const key = cellKey(cell.depDate, cell.retDate);
    const existing = map.get(key);
    if (!existing || cell.price < existing.price) map.set(key, cell);
  }
  return map;
}

function heatClass(price: number, min: number, max: number): string {
  if (max <= min) return "h0";
  const t = (price - min) / (max - min);
  return `h${Math.min(4, Math.floor(t * 5))}`;
}

function Delta(props: { price: number; previous?: number }) {
  if (props.previous === undefined || props.previous === props.price) return <span class="sub">No change since last check</span>;
  const diff = props.price - props.previous;
  return (
    <span class={diff < 0 ? "down" : "up"}>
      {diff < 0 ? "▼" : "▲"} {formatCad(Math.abs(diff))} since last check
    </span>
  );
}

function PriceGrid(props: { user: User; cells: Map<string, GridCell>; today: string }) {
  const trip = userTripDates(props.user);
  const rows = datesInRange(trip.departStart, trip.departEnd);
  const cols = datesInRange(trip.returnStart, trip.returnEnd);
  const valid = [...props.cells.values()].filter((c) => daysBetween(c.depDate, c.retDate) >= trip.tripMinDays);
  const prices = valid.map((c) => c.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const best = valid.reduce<GridCell | null>((b, c) => (!b || c.price < b.price ? c : b), null);

  return (
    <div class="grid-wrap">
      <table class="grid">
        <thead>
          <tr>
            <th>Depart ↓ / Return →</th>
            {cols.map((ret) => (
              <th>
                <span class="wd">{formatWeekday(ret)}</span>
                {formatDateShort(ret)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((dep) => (
            <tr>
              <th>
                <span class="wd">{formatWeekday(dep)}</span>
                {formatDateShort(dep)}
              </th>
              {cols.map((ret) => {
                const nights = daysBetween(dep, ret);
                if (nights < trip.tripMinDays || dep <= props.today) {
                  return <td class="blocked" title={dep <= props.today ? "Date has passed" : `${nights} days: shorter than your ${trip.tripMinDays}-day minimum`}></td>;
                }
                const cell = props.cells.get(cellKey(dep, ret));
                if (!cell) return <td class="na" title="Not checked yet">·</td>;
                const classes = [
                  heatClass(cell.price, min, max),
                  daysBetween(cell.checkedOn, props.today) > STALE_CELL_DAYS ? "stale" : "",
                  best && cell === best ? "best" : "",
                  cell.price <= props.user.alert_below ? "alert" : "",
                  cell.mode !== "direct" ? "split" : "",
                ].filter(Boolean).join(" ");
                return (
                  <td class={classes}>
                    <button
                      type="button"
                      title={`${formatDateShort(dep)} to ${formatDateShort(ret)} (${nights} days): ${formatCad(cell.price)}`}
                      hx-get={`/cell?dep=${dep}&ret=${ret}&mode=${encodeURIComponent(cell.mode)}`}
                      hx-target="#cell-panel"
                    >
                      {cell.price.toLocaleString("en-CA")}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Legend(props: { splitShown: boolean }) {
  return (
    <div class="legend">
      <span>
        <span class="scale">
          {[0, 1, 2, 3, 4].map((i) => <span class="sw" style={`background:var(--h${i})`}></span>)}
        </span>{" "}
        cheap to expensive
      </span>
      <span>◆ at or below your alert price</span>
      <span>
        <span class="sw" style="outline:2px solid #dfecef;outline-offset:-2px"></span> best fare
      </span>
      <span>faded: older than {STALE_CELL_DAYS} days</span>
      <span>striped: under your min days away</span>
      {props.splitShown && <span>S: self-transfer via a hub</span>}
    </div>
  );
}

function AirportField(props: { field: "origin" | "destination"; label: string; code: string }) {
  const id = props.field;
  return (
    <div class="ap">
      <label for={id}>{props.label}</label>
      <input
        id={id}
        name={id}
        value={airportLabel(props.code)}
        required
        autocomplete="off"
        spellcheck={false}
        placeholder="City, airport or code"
        role="combobox"
        aria-autocomplete="list"
        aria-controls={`${id}-results`}
        hx-get="/airports/search"
        hx-trigger="input changed delay:120ms, focus"
        hx-target={`#${id}-results`}
        onfocus="this.select()"
        onkeydown={`if(event.key==='Enter'){var b=document.querySelector('#${id}-results button');if(b){event.preventDefault();b.click();}}if(event.key==='Escape'){document.getElementById('${id}-results').innerHTML='';}`}
        onblur={`setTimeout(function(){document.getElementById('${id}-results').innerHTML=''},180)`}
      />
      <div id={`${id}-results`} class="ap-results" role="listbox" />
    </div>
  );
}

export function AirportResults(props: { field: string; airports: Airport[] }) {
  if (props.airports.length === 0) return <div class="ap-empty">No airports found</div>;
  return (
    <>
      {props.airports.map((a) => (
        <button
          type="button"
          role="option"
          class="ap-opt"
          onmousedown="event.preventDefault()"
          onclick={`var i=document.getElementById('${props.field}');i.value=this.dataset.label;this.parentNode.innerHTML='';i.dispatchEvent(new Event('change',{bubbles:true}));`}
          data-label={`${a.city} (${a.code})`}
        >
          <span class="ap-code">{a.code}</span>
          <span class="ap-main">{a.city}<span class="ap-sub">{a.name} · {a.country}</span></span>
        </button>
      ))}
    </>
  );
}

/** Split-ticket option; reloads itself when From or To changes so the hubs match the route. */
export function SplitOption(props: { origin: string; destination: string; checked: boolean }) {
  const hubs = resolveHubsForRoute(props.origin, props.destination);
  return (
    <div
      id="split-option"
      hx-get="/airports/hubs"
      hx-include="#origin, #destination, [name=split_enabled]"
      hx-trigger="change from:#origin, change from:#destination"
      hx-swap="outerHTML"
    >
      <label class="check">
        <input type="checkbox" name="split_enabled" value="1" checked={props.checked && hubs.length > 0} disabled={hubs.length === 0} />
        <span>
          Also price split tickets {hubs.length > 0 ? <>via <strong>{hubs.join(" or ")}</strong></> : "(no hub on the way for this route)"}
          <div class="hint">
            {hubs.length > 0
              ? `Separate tickets: a domestic flight to ${hubs.join(" or ")} the day before, then the international round trip from there, then a domestic flight home the day after. `
              : "Split tickets need a bigger airport in your country that's on the way; your From airport already is one, or none fits this route. "}
            {hubs.length > 0 && "Can be cheaper, but missed connections are not protected and you re-check bags. Uses some of your monthly searches."}
          </div>
        </span>
      </label>
    </div>
  );
}

function SettingsForm(props: { user: User }) {
  const u = props.user;
  return (
    <details class="card" open={isTripInPast(userTripDates(u))}>
      <summary>Trip and alert settings</summary>
      <form method="post" action="/settings" class="stack" style="margin-top:14px">
        <div class="form-grid">
          <AirportField field="origin" label="From" code={u.origin} />
          <AirportField field="destination" label="To" code={u.destination} />
          <div>
            <label for="max_stops">Stops each way</label>
            <select id="max_stops" name="max_stops">
              {[0, 1, 2, MAX_STOPS_ANY].map((n) => <option value={String(n)} selected={Math.min(u.max_stops, MAX_STOPS_ANY) === n}>{stopsLabel(n)}</option>)}
            </select>
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label for="depart_start">Depart from</label>
            <input id="depart_start" name="depart_start" type="date" value={u.depart_start} required />
          </div>
          <div>
            <label for="depart_end">Depart by</label>
            <input id="depart_end" name="depart_end" type="date" value={u.depart_end} required />
          </div>
          <div>
            <label for="return_start">Return from</label>
            <input id="return_start" name="return_start" type="date" value={u.return_start} required />
          </div>
          <div>
            <label for="return_end">Return by</label>
            <input id="return_end" name="return_end" type="date" value={u.return_end} required />
          </div>
          <div>
            <label for="trip_min_days">Min days away</label>
            <input id="trip_min_days" name="trip_min_days" type="number" min={MIN_TRIP_MIN_DAYS} max={MAX_TRIP_MIN_DAYS} value={String(u.trip_min_days)} required />
          </div>
        </div>
        <p class="hint" style="margin:0">Each window can be up to 31 days. Every day becomes a row or column of the grid.</p>
        <div class="form-grid">
          <div>
            <label for="alert_below">Alert at or below (CAD)</label>
            <input id="alert_below" name="alert_below" type="number" min="100" max="20000" step="10" value={String(u.alert_below)} required />
            <div class="hint">Emails you when any fare in your grid hits this price.</div>
          </div>
          <div>
            <label for="alert_drop_pct">Alert on a drop of (%)</label>
            <input id="alert_drop_pct" name="alert_drop_pct" type="number" min="0" max="50" value={String(u.alert_drop_pct)} required />
            <div class="hint">Emails you when your best fare falls this much since the last check. 0 turns it off.</div>
          </div>
          <div>
            <label for="check_interval_days">Check every (days)</label>
            <input id="check_interval_days" name="check_interval_days" type="number" min={MIN_CHECK_INTERVAL_DAYS} max={MAX_CHECK_INTERVAL_DAYS} value={String(u.check_interval_days)} required />
          </div>
        </div>
        <div class="form-grid">
          <label class="check" style="align-self:end">
            <input type="checkbox" name="auto_check" value="1" checked={u.auto_check === 1} />
            <span>Automatic price checks</span>
          </label>
          <div>
            <label for="auto_check_until">Stop automatic checks on</label>
            <input id="auto_check_until" name="auto_check_until" type="date" min={todayUtc()} max={addDays(todayUtc(), MAX_AUTO_CHECK_DAYS)} value={u.auto_check_until ?? u.depart_end} />
            <div class="hint">Required. Checks stop after this day, at most {MAX_AUTO_CHECK_DAYS} days ahead and no later than your last departure day.</div>
          </div>
        </div>
        <SplitOption origin={u.origin} destination={u.destination} checked={u.split_enabled === 1} />
        <div>
          <button type="submit" class="primary">Save settings</button>
        </div>
      </form>
    </details>
  );
}

function scheduleStatus(r: UserScheduleRow) {
  if (!r.active) return "Disabled";
  if (r.autoCheck) return <LocalTime iso={r.nextCheckAt} fallback="Soon" />;
  if (!r.canResume) return "Trip dates passed";
  if (r.autoCheckOn) return "Ended";
  return "Paused";
}

function AdminAction(props: { id: string; action: string; label: string; danger?: boolean; confirm?: string }) {
  return (
    <form method="post" action={`/admin/users/${props.id}`} style="display:inline" onsubmit={props.confirm ? `return confirm(${JSON.stringify(props.confirm)})` : undefined}>
      <input type="hidden" name="action" value={props.action} />
      <button type="submit" class={`mini${props.danger ? " danger" : ""}`}>{props.label}</button>
    </form>
  );
}

function FamilySchedule(props: { rows: UserScheduleRow[]; currentUserId: string; isAdmin: boolean }) {
  return (
    <details class="card" open={props.isAdmin}>
      <summary>Family schedule{props.isAdmin ? " · admin" : ""}</summary>
      <table class="family" style="margin-top:10px">
        <thead>
          <tr><th>Who</th><th>Route</th><th>Next automatic check</th>{props.isAdmin && <th>Admin</th>}</tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr class={r.active ? "" : "inactive"}>
              <td>{r.userId === props.currentUserId ? "You" : r.email}</td>
              <td>{r.route}</td>
              <td>{scheduleStatus(r)}</td>
              {props.isAdmin && (
                <td class="admin-actions">
                  {r.active && (r.autoCheck
                    ? <AdminAction id={r.userId} action="pause" label="Pause" />
                    : r.canResume && <AdminAction id={r.userId} action="resume" label="Resume" />)}
                  {r.userId !== props.currentUserId && (r.active
                    ? <AdminAction id={r.userId} action="disable" label="Disable" danger confirm={`Disable ${r.email}? They'll be signed out and can't run searches.`} />
                    : <AdminAction id={r.userId} action="enable" label="Enable" />)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p class="muted">Family members on the same route and stop setting share one price grid, so their checks cost searches only once.</p>
    </details>
  );
}

export function DashboardPage(props: DashboardProps) {
  const { user, quota } = props;
  const today = todayUtc();
  const trip = userTripDates(user);
  const cells = pickCells(props.cells, props.view);
  const valid = [...cells.values()].filter((c) => daysBetween(c.depDate, c.retDate) >= trip.tripMinDays && c.depDate > today);
  const best = valid.reduce<GridCell | null>((b, c) => (!b || c.price < b.price ? c : b), null);
  const underCount = valid.filter((c) => c.price <= user.alert_below).length;
  const tripPast = isTripInPast(trip, today);
  const guards = quotaGuards(quota);
  const checkBlocked = !guards.canRunCheck || tripPast || !!props.runAvailableAt || !!props.searchPause;
  const autoEnded = autoCheckEnded(user, today);

  return (
    <Layout title="Flightlight">
      <div class="container">
        <div class="header">
          <div>
            <div class="eyebrow"><span>Flightlight</span><span>Round trip · 1 adult · CAD</span></div>
            <h1>{airportLabel(user.origin)} ⇄ {airportLabel(user.destination)}</h1>
            <div class="muted">
              Depart {formatDateRange(trip.departStart, trip.departEnd)}, return {formatDateRange(trip.returnStart, trip.returnEnd)}, at least {trip.tripMinDays} days away, {stopsLabel(user.max_stops).toLowerCase()} each way
            </div>
          </div>
          <div class="actions">
            <form method="post" action="/run" class="run-form" onsubmit="this.querySelector('button').disabled=true;this.querySelector('button').lastChild.textContent=' Checking prices, about a minute...'">
              <button type="submit" class="primary run-btn" disabled={checkBlocked}>
                <svg class="go-arrows" viewBox="0 0 16 20" aria-hidden="true">
                  <path d="M3 9l5-5 5 5" />
                  <path d="M3 16l5-5 5 5" />
                </svg>
                Check prices now
              </button>
            </form>
            <form method="post" action="/auth/logout">
              <button type="submit" class="secondary">Sign out</button>
            </form>
          </div>
        </div>

        {props.message && <div class="flash ok">{props.message}</div>}
        {props.error && <div class="flash err">{props.error}</div>}
        {tripPast && <div class="flash err">Your departure window has passed. Pick new dates in the settings below.</div>}
        {guards.level === "exhausted" && (
          <div class="flash block">
            <strong>Searches blocked.</strong> All {quota.limit} SerpApi searches for this month are used ({quota.used}/{quota.limit}). Price checks, automatic checks and live details are paused until the plan resets.
          </div>
        )}
        {guards.level === "low" && (
          <div class="flash block">
            <strong>Price checks blocked.</strong> Only {quota.left} SerpApi searches are left this month ({quota.used}/{quota.limit}). The last {QUOTA_RESERVE} are kept for live details, so checks are paused until the plan resets.
          </div>
        )}
        {props.searchPause && (
          <div class="flash block">
            <strong>All price searches are paused by the family admin.</strong> Grids still show the last prices, but nothing new is checked until searches are turned back on.
          </div>
        )}
        {props.runAvailableAt && guards.canRunCheck && !tripPast && (
          <div class="flash warn">
            Manual checks are limited to one every few hours per route to protect your searches. Next one available <LocalTime iso={props.runAvailableAt} />.
          </div>
        )}
        {autoEnded && !tripPast && (
          <div class="flash warn">Automatic checks ended on {autoCheckUntilLabel(user)}. Set a new end date in the settings below to resume them.</div>
        )}

        <div class="kpis">
          <div class="kpi">
            <div class="label">Best fare now</div>
            <div class="value">{best ? formatCad(best.price) : "No data"}</div>
            <div class="sub">{best ? `${formatDateShort(best.depDate)} to ${formatDateShort(best.retDate)}${best.mode !== "direct" ? ", split ticket" : ""}` : "Run a check to fill the grid"}</div>
          </div>
          <div class="kpi">
            <div class="label">Change</div>
            <div class="value" style="font-size:16px;padding-top:6px">{best ? <Delta price={best.price} previous={best.previousPrice} /> : "No data"}</div>
          </div>
          <div class="kpi">
            <div class="label">Alert at or below</div>
            <div class="value">{formatCad(user.alert_below)}</div>
            <div class="sub">{underCount} fare{underCount === 1 ? "" : "s"} in range{user.alert_drop_pct > 0 ? `, or a ${user.alert_drop_pct}% drop` : ""}</div>
          </div>
          <div class="kpi">
            <div class="label">Checks</div>
            <div class="value" style="font-size:14px;padding-top:6px">Last: <LocalTime iso={props.lastRunAt} /></div>
            <div class="sub">Next: {props.nextCheckAt ? <LocalTime iso={props.nextCheckAt} /> : autoEnded ? "ended" : user.auto_check ? "none before end date" : "paused"}{user.auto_check && user.auto_check_until && !autoEnded ? `, until ${formatDateShort(user.auto_check_until)}` : ""}</div>
          </div>
          <div class="kpi">
            <div class="label">SerpApi searches this month</div>
            <div class="value">{quota.used} / {quota.limit}</div>
            <div class="sub">{quota.source === "serpapi" ? "From your SerpApi account" : "Estimated (SerpApi unreachable)"}</div>
          </div>
        </div>

        <div class="layout">
          <div>
            <div class="card">
              <div class="tabs">
                <a class={`tab${props.view === "direct" ? " active" : ""}`} href="/dashboard?view=direct">Door-to-door</a>
                {user.split_enabled === 1 && (
                  <a class={`tab${props.view === "best" ? " active" : ""}`} href="/dashboard?view=best">Cheapest incl. split tickets</a>
                )}
                <span class="muted" style="margin-left:auto">Click a price for details</span>
              </div>
              {cells.size === 0 && !tripPast ? (
                <p class="muted">No prices yet. Click <strong>Check prices now</strong> to fill the grid.</p>
              ) : null}
              <PriceGrid user={user} cells={cells} today={today} />
              <Legend splitShown={props.view === "best"} />
            </div>
          </div>
          <div class="side">
            <div class="card" id="cell-panel">
              <h2>Fare details</h2>
              <p class="muted">Pick a cell in the grid to see its price history, itinerary and booking links.</p>
            </div>
          </div>
        </div>

        <SettingsForm user={user} />
        {props.isAdmin && (
          <div class="card admin-card">
            <div class="label">Admin · SerpApi master switch</div>
            <p class="muted" style="margin:6px 0 12px">
              {props.searchPause
                ? <>All searches are paused (since <LocalTime iso={props.searchPause.at} />). Nobody's checks, manual or automatic, use SerpApi until you turn them back on.</>
                : <>Searches are on. Pausing stops every price check for everyone, including automatic ones, without changing anyone's settings.</>}
            </p>
            <form method="post" action="/admin/searches" onsubmit={props.searchPause ? undefined : "return confirm('Pause all price searches for everyone?')"}>
              <input type="hidden" name="paused" value={props.searchPause ? "0" : "1"} />
              <button type="submit" class={props.searchPause ? "primary" : "secondary danger"}>{props.searchPause ? "Turn searches back on" : "Pause all searches"}</button>
            </form>
          </div>
        )}
        <FamilySchedule rows={props.family} currentUserId={user.id} isAdmin={props.isAdmin} />
      </div>
    </Layout>
  );
}

function Sparkline(props: { points: { checkedOn: string; price: number }[] }) {
  const pts = props.points;
  if (pts.length < 2) return <p class="muted">Price history appears after a second check.</p>;
  const w = 290;
  const h = 64;
  const prices = pts.map((p) => p.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || 1;
  const coords = pts.map((p, i) => {
    const x = (i / (pts.length - 1)) * (w - 8) + 4;
    const y = h - 6 - ((p.price - min) / span) * (h - 12);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <div>
      <svg width="100%" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Price history">
        <polyline points={coords.join(" ")} fill="none" stroke="#dfecef" stroke-width="1.5" />
        {coords.map((c) => {
          const [x, y] = c.split(",");
          return <rect x={Number(x) - 3} y={Number(y) - 3} width="6" height="6" fill="#f2ee2a" stroke="#15191c" />;
        })}
      </svg>
      <div class="muted" style="display:flex;justify-content:space-between">
        <span>{formatDateShort(pts[0].checkedOn)}</span>
        <span>low {formatCad(min)}, high {formatCad(max)}</span>
        <span>{formatDateShort(pts[pts.length - 1].checkedOn)}</span>
      </div>
    </div>
  );
}

export interface CellPanelProps {
  user: User;
  cell: GridCell | null;
  depDate: string;
  retDate: string;
  history: { checkedOn: string; price: number }[];
  detail: FareDetail | null;
  canVerify: boolean;
  error?: string;
}

export function CellPanel(props: CellPanelProps) {
  const { user, cell, depDate, retDate, detail } = props;
  const days = daysBetween(depDate, retDate);
  const legs = cell?.legs;
  return (
    <div>
      <h2>Fare details</h2>
      <div class="panel-title">
        {formatWeekday(depDate)} {formatDateShort(depDate)} to {formatWeekday(retDate)} {formatDateShort(retDate)}
      </div>
      <div class="muted">{days} days away, {legs ? `self-transfer via ${legs.hub}` : "door-to-door, one ticket"}</div>
      {cell ? (
        <>
          <div class="panel-price">{formatCad(cell.price)}</div>
          <Delta price={cell.price} previous={cell.previousPrice} />
          <div class="muted">Calendar price checked {formatDateShort(cell.checkedOn)}</div>
        </>
      ) : (
        <p class="muted">No calendar price for this pair yet.</p>
      )}

      {legs && (
        <>
          <dl class="kv">
            <dt>{formatDateShort(legs.outDate)}</dt><dd>{user.origin} to {legs.hub}: {formatCad(legs.outPrice)}</dd>
            <dt>{formatDateShort(depDate)}</dt><dd>{legs.hub} ⇄ {user.destination} round trip: {formatCad(legs.intlPrice)}</dd>
            <dt>{formatDateShort(legs.inDate)}</dt><dd>{legs.hub} to {user.origin}: {formatCad(legs.inPrice)}</dd>
          </dl>
          <div class="warnbox">Three separate tickets. If a flight is late, the next one is not protected, and you re-check bags at {legs.hub}. Includes a night at the hub each way.</div>
          <div class="links">
            <a class="btn secondary" href={googleFlightsSearchUrl(user.origin, legs.hub, legs.outDate)} target="_blank" rel="noopener noreferrer">{user.origin} to {legs.hub}</a>
            <a class="btn primary" href={googleFlightsSearchUrl(legs.hub, user.destination, depDate, retDate)} target="_blank" rel="noopener noreferrer">{legs.hub} ⇄ {user.destination}</a>
            <a class="btn secondary" href={googleFlightsSearchUrl(legs.hub, user.origin, legs.inDate)} target="_blank" rel="noopener noreferrer">{legs.hub} to {user.origin}</a>
          </div>
        </>
      )}

      <h2 class="section">Price history</h2>
      <Sparkline points={props.history} />

      {!legs && (
        <>
          <h2 class="section">Live itinerary</h2>
          {detail ? (
            <dl class="kv">
              <dt>Price</dt><dd><strong>{formatCad(detail.price)}</strong> round trip</dd>
              <dt>Airline</dt><dd>{detail.airline}</dd>
              <dt>Outbound</dt><dd class="path">{detail.routePath.join(" → ")}</dd>
              <dt>Stops</dt><dd>{detail.outboundStops === 0 ? "Nonstop" : `${detail.outboundStops} on the way out`}</dd>
              <dt>Checked</dt><dd><LocalTime iso={detail.checkedAt} /></dd>
            </dl>
          ) : (
            <p class="muted">Not checked yet. The cheapest cells get live details automatically on each run.</p>
          )}
          {props.error && <div class="flash err">{props.error}</div>}
          {props.canVerify && (
            <button
              type="button"
              class="secondary"
              hx-post="/cell/verify"
              hx-vals={JSON.stringify({ dep: depDate, ret: retDate })}
              hx-target="#cell-panel"
              hx-disabled-elt="this"
            >
              Get live details (uses 1 search)<span class="htmx-indicator">...</span>
            </button>
          )}
          <div class="links">
            <a class="btn primary" href={detail?.bookingUrl || googleFlightsSearchUrl(user.origin, user.destination, depDate, retDate)} target="_blank" rel="noopener noreferrer">
              Open in Google Flights
            </a>
          </div>
        </>
      )}
    </div>
  );
}
