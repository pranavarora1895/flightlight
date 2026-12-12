import { API_DELAY_MS, MAX_STOPS_ANY, OPTIONS_PER_SEARCH, sleep } from "./constants";
import { consumeSearch, incrementLocalUsage } from "./quota";
import type {
  CalendarPrice,
  Env,
  FlightSearchResult,
  SerpapiFlightOption,
  SerpapiResponse,
} from "./types";

const SERPAPI_BASE = "https://serpapi.com/search.json";

export class SerpapiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SerpapiError";
  }
}

/** Google Flights stop filter: 0 any, 1 nonstop, 2 one stop or fewer, 3 two stops or fewer. */
export function stopsParam(maxStops: number): string {
  if (maxStops >= MAX_STOPS_ANY) return "0";
  return String(Math.max(0, maxStops) + 1);
}

async function serpapiGet(
  env: Env,
  params: Record<string, string>,
  label: string,
): Promise<SerpapiResponse> {
  const url = new URL(SERPAPI_BASE);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("currency", "CAD");
  url.searchParams.set("hl", "en");
  url.searchParams.set("gl", "ca");
  url.searchParams.set("api_key", env.SERPAPI_KEY);

  // Hard guardrail: throws before the request if this run has no searches left.
  consumeSearch();
  const started = Date.now();
  const response = await fetch(url.toString());
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new SerpapiError(`HTTP ${response.status} for ${label}${body ? `: ${body.slice(0, 200)}` : ""}`);
  }
  const data = (await response.json()) as SerpapiResponse;
  await incrementLocalUsage(env.PRICE_HISTORY);
  console.log(`[serpapi] ${label} ${Date.now() - started}ms status=${data.search_metadata?.status}`);

  if (data.search_metadata?.status === "Error" || data.error) {
    // "No results" style errors still return a usable empty payload.
    if (!data.error?.toLowerCase().includes("hasn't returned any results")) {
      throw new SerpapiError(data.error ?? `SerpApi error for ${label}`);
    }
  }
  await sleep(API_DELAY_MS);
  return data;
}

/**
 * Round-trip calendar row: one departure date, a price for every return date
 * up to `returnEnd`. One search credit.
 */
export async function searchCalendarRow(
  env: Env,
  from: string,
  to: string,
  depDate: string,
  returnEnd: string,
  maxStops: number,
): Promise<CalendarPrice[]> {
  const data = await serpapiGet(
    env,
    {
      engine: "google_flights_calendar",
      departure_id: from,
      arrival_id: to,
      type: "1",
      fixed_outbound_date: "true",
      date_range_start: depDate,
      date_range_end: returnEnd,
      stops: stopsParam(maxStops),
    },
    `calendar RT ${from}->${to} dep=${depDate} ret<=${returnEnd}`,
  );
  return (data.prices ?? []).filter(
    (p) => p.outbound_date === depDate && p.return_date && Number.isFinite(p.price),
  );
}

/** One-way calendar: a price per departure date in the range. One search credit. */
export async function searchOneWayCalendar(
  env: Env,
  from: string,
  to: string,
  start: string,
  end: string,
  maxStops: number,
): Promise<Map<string, number>> {
  const data = await serpapiGet(
    env,
    {
      engine: "google_flights_calendar",
      departure_id: from,
      arrival_id: to,
      type: "2",
      date_range_start: start,
      date_range_end: end,
      stops: stopsParam(maxStops),
    },
    `calendar OW ${from}->${to} ${start}..${end}`,
  );
  const prices = new Map<string, number>();
  for (const p of data.prices ?? []) {
    if (Number.isFinite(p.price)) prices.set(p.outbound_date, p.price);
  }
  return prices;
}

export function countOptionStops(option: SerpapiFlightOption): number {
  if (option.layovers && option.layovers.length > 0) return option.layovers.length;
  return Math.max(0, (option.flights?.length ?? 1) - 1);
}

export function extractOutboundPath(
  option: SerpapiFlightOption,
  origin: string,
  destination: string,
): string[] {
  const path: string[] = [];
  for (const leg of option.flights ?? []) {
    const dep = leg.departure_airport?.id?.toUpperCase();
    const arr = leg.arrival_airport?.id?.toUpperCase();
    if (dep && path[path.length - 1] !== dep) path.push(dep);
    if (arr) {
      path.push(arr);
      if (arr === destination.toUpperCase()) break;
    }
  }
  return path.length >= 2 ? path : [origin.toUpperCase(), destination.toUpperCase()];
}

/**
 * Full Google Flights round-trip search for one date pair. Price is the round-trip
 * total; Google only returns the outbound legs here, so stops and path are outbound.
 */
export async function searchRoundTripDetails(
  env: Env,
  from: string,
  to: string,
  depDate: string,
  retDate: string,
  maxStops: number,
): Promise<FlightSearchResult[]> {
  const data = await serpapiGet(
    env,
    {
      engine: "google_flights",
      departure_id: from,
      arrival_id: to,
      outbound_date: depDate,
      return_date: retDate,
      type: "1",
      adults: "1",
      sort_by: "2",
      stops: stopsParam(maxStops),
    },
    `RT ${from}->${to} ${depDate}/${retDate}`,
  );

  const bookingUrl = data.search_metadata?.google_flights_url?.trim() ?? "";
  // Stop filtering is done by Google; never fall back to price_insights, which ignores it.
  return [...(data.best_flights ?? []), ...(data.other_flights ?? [])]
    .filter((o) => o.price != null)
    .sort((a, b) => (a.price ?? 0) - (b.price ?? 0))
    .slice(0, OPTIONS_PER_SEARCH)
    .map((o) => ({
      price: o.price!,
      airline: o.flights?.[0]?.airline ?? o.airline ?? "Unknown",
      bookingUrl,
      stops: countOptionStops(o),
      routePath: extractOutboundPath(o, from, to),
    }));
}

export interface SerpapiAccount {
  used: number;
  limit: number;
  left: number;
}

/** SerpApi's own usage counter. This endpoint is free and does not use a search. */
export async function fetchSerpapiAccount(env: Env): Promise<SerpapiAccount | null> {
  try {
    const response = await fetch(
      `https://serpapi.com/account.json?api_key=${encodeURIComponent(env.SERPAPI_KEY)}`,
    );
    if (!response.ok) return null;
    const data = (await response.json()) as {
      searches_per_month?: number;
      this_month_usage?: number;
      total_searches_left?: number;
    };
    if (data.searches_per_month == null || data.total_searches_left == null) return null;
    return {
      used: data.this_month_usage ?? data.searches_per_month - data.total_searches_left,
      limit: data.searches_per_month,
      left: data.total_searches_left,
    };
  } catch {
    return null;
  }
}
