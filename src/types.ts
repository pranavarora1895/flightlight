export interface Env {
  PRICE_HISTORY: KVNamespace;
  DB: D1Database;
  EMAIL: SendEmail;
  SERPAPI_KEY: string;
  RESEND_API_KEY: string;
  INVITE_CODE: string;
  SESSION_SECRET: string;
  FROM_EMAIL: string;
  APP_URL: string;
  /** Optional: "resend" skips the Cloudflare send_email binding (useful in local dev). */
  EMAIL_PROVIDER?: string;
  /** Account with admin controls (pause anyone, disable accounts, stop all searches). */
  ADMIN_EMAIL?: string;
}

export interface User {
  id: string;
  email: string;
  origin: string;
  destination: string;
  /** Alert when any valid fare is at or below this (CAD). */
  alert_below: number;
  /** Alert when the best fare drops by at least this percent since the last check. */
  alert_drop_pct: number;
  /** Max stops each way; 3 means any. */
  max_stops: number;
  depart_start: string;
  depart_end: string;
  return_start: string;
  return_end: string;
  trip_min_days: number;
  check_interval_days: number;
  auto_check: number;
  /** Last day automatic checks run (inclusive). Required while auto_check is on. */
  auto_check_until: string | null;
  split_enabled: number;
  active: number;
  created_at: string;
}

/** Fares are searched per route group so family members on the same route share searches. */
export interface RouteGroup {
  key: string;
  origin: string;
  destination: string;
  maxStops: number;
  hubs: string[];
  splitEnabled: boolean;
  users: User[];
  departStart: string;
  departEnd: string;
  returnStart: string;
  returnEnd: string;
}

export type GridMode = "direct" | `split:${string}`;

export interface SplitLegs {
  hub: string;
  outDate: string;
  outPrice: number;
  intlPrice: number;
  inDate: string;
  inPrice: number;
}

export interface PricePoint {
  routeKey: string;
  mode: GridMode;
  depDate: string;
  retDate: string;
  checkedOn: string;
  price: number;
  legs?: SplitLegs;
}

export interface GridCell {
  depDate: string;
  retDate: string;
  price: number;
  previousPrice?: number;
  checkedOn: string;
  mode: GridMode;
  legs?: SplitLegs;
}

export interface FareDetail {
  routeKey: string;
  depDate: string;
  retDate: string;
  checkedAt: string;
  price: number;
  airline: string;
  outboundStops: number;
  routePath: string[];
  bookingUrl: string;
}

export interface FlightSearchResult {
  price: number;
  airline: string;
  bookingUrl: string;
  stops: number;
  routePath: string[];
}

export interface CalendarPrice {
  outbound_date: string;
  return_date?: string;
  price: number;
}

export interface SerpapiAirportRef {
  id?: string;
}

export interface SerpapiFlightOption {
  price?: number;
  flights?: { airline?: string; departure_airport?: SerpapiAirportRef; arrival_airport?: SerpapiAirportRef }[];
  layovers?: unknown[];
  airline?: string;
}

export interface SerpapiResponse {
  search_metadata?: { status?: string; google_flights_url?: string };
  error?: string;
  best_flights?: SerpapiFlightOption[];
  other_flights?: SerpapiFlightOption[];
  prices?: CalendarPrice[];
}

export interface RunOptions {
  manual?: boolean;
  /** Manual runs only search the requesting user's route. */
  onlyUserId?: string;
}

export interface RunResult {
  skipped: boolean;
  skipReason?: string;
  quotaExhausted?: boolean;
  log: string[];
  searchCount: number;
  usersChecked: number;
}
