/** Trip defaults for new users are relative to today so they are never in the past. */
export const DEFAULT_DEPART_OFFSET_DAYS = 30;
export const DEFAULT_DEPART_WINDOW_DAYS = 14;
export const DEFAULT_TRIP_MIN_DAYS = 28;
export const DEFAULT_RETURN_WINDOW_DAYS = 14;

export const MIN_TRIP_MIN_DAYS = 1;
export const MAX_TRIP_MIN_DAYS = 90;
/** Grid axes are one row/column per day, so windows are capped to keep the grid readable. */
export const MAX_WINDOW_DAYS = 31;

export const API_DELAY_MS = 400;
/** Cheapest N fares parsed from a detail (google_flights) response */
export const OPTIONS_PER_SEARCH = 5;

export const ALERT_BELOW_MIN = 100;
export const ALERT_BELOW_MAX = 20_000;
export const DEFAULT_ALERT_BELOW = 2400;
export const DEFAULT_ALERT_DROP_PCT = 10;
export const MAX_ALERT_DROP_PCT = 50;
/** Re-send an "under your price" alert for an unchanged best fare after this long */
export const ALERT_REMIND_TTL_SECONDS = 7 * 86_400;

/** Max stops each way. Google Flights only filters 0, 1, 2 or any; 3 means "any". */
export const DEFAULT_MAX_STOPS = 2;
export const MAX_STOPS_MIN = 0;
export const MAX_STOPS_ANY = 3;

/** Worker cron: daily automatic check window (see wrangler.jsonc triggers.crons). */
export const CRON_EXPRESSION = "0 14 * * *";
export const CRON_HOUR_UTC = 14;
export const CRON_MINUTE_UTC = 0;

export const DEFAULT_CHECK_INTERVAL_DAYS = 3;
export const MIN_CHECK_INTERVAL_DAYS = 2;
export const MAX_CHECK_INTERVAL_DAYS = 30;

/** SerpApi search budget per route run. */
export const MAX_GRID_ROWS = 16;
export const MIN_GRID_ROWS = 4;
export const DETAIL_CHECKS_PER_RUN = 3;
export const MIN_SPLIT_ROWS = 3;
/** Searches kept in reserve for manual "Get live details" clicks. */
export const QUOTA_RESERVE = 10;
/** Automatic checks can be scheduled at most this far ahead. */
export const MAX_AUTO_CHECK_DAYS = 180;
/** Minimum gap between manual "Check prices now" runs for the same route. */
export const MANUAL_RUN_COOLDOWN_HOURS = 6;
/** Self-tracked fallback when the SerpApi account endpoint is unreachable. */
export const SERPAPI_FALLBACK_MONTHLY_LIMIT = 250;

/** Price history kept in D1 */
export const HISTORY_DAYS = 60;
/** A grid cell older than this is shown faded */
export const STALE_CELL_DAYS = 7;

export const SESSION_COOKIE = "yyt_session";
export const SESSION_DAYS = 30;
export const MAGIC_LINK_MINUTES = 15;
/** A device that completed an email sign-in can sign back in with one click for this long. */
export const DEVICE_COOKIE = "fl_device";
export const TRUSTED_DEVICE_DAYS = 90;
/** Tutorial video shown in the help dialog. Empty hides the player. */
export const HELP_VIDEO_URL = "https://www.youtube-nocookie.com/embed/6_9xjLr3xTE?rel=0";

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function formatCad(amount: number): string {
  return `$${Math.round(amount).toLocaleString("en-CA")}`;
}

export function formatCadFull(amount: number): string {
  return `${formatCad(amount)} CAD`;
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function stopsLabel(maxStops: number): string {
  if (maxStops >= MAX_STOPS_ANY) return "Any stops";
  if (maxStops === 0) return "Nonstop";
  return `Up to ${maxStops} stop${maxStops === 1 ? "" : "s"}`;
}

export function googleFlightsSearchUrl(
  from: string,
  to: string,
  dep: string,
  ret?: string,
): string {
  const q = ret
    ? `Flights from ${from} to ${to} on ${dep} returning ${ret}`
    : `Flights from ${from} to ${to} on ${dep}`;
  return `https://www.google.com/travel/flights/search?q=${encodeURIComponent(q)}&curr=CAD`;
}
