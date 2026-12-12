import AIRPORT_ROWS from "./data/airports.json";

export interface AirportInfo {
  code: string;
  city: string;
  country: string;
}

export const POPULAR_AIRPORTS: AirportInfo[] = [
  { code: "YYT", city: "St. John's", country: "Canada" },
  { code: "YYZ", city: "Toronto", country: "Canada" },
  { code: "YUL", city: "Montreal", country: "Canada" },
  { code: "YVR", city: "Vancouver", country: "Canada" },
  { code: "YHZ", city: "Halifax", country: "Canada" },
  { code: "DEL", city: "Delhi", country: "India" },
  { code: "BOM", city: "Mumbai", country: "India" },
  { code: "LHR", city: "London", country: "UK" },
  { code: "DXB", city: "Dubai", country: "UAE" },
  { code: "JFK", city: "New York", country: "USA" },
  { code: "LAX", city: "Los Angeles", country: "USA" },
  { code: "SJU", city: "San Juan", country: "Puerto Rico" },
  { code: "MCO", city: "Orlando", country: "USA" },
  { code: "CUN", city: "Cancun", country: "Mexico" },
];

export interface Airport {
  code: string;
  name: string;
  city: string;
  country: string;
  /** 0 large, 1 medium, 2 small */
  size: number;
}

/** Every airport with an IATA code and scheduled service (OurAirports, public domain). See scripts/build-airports.py. */
export const AIRPORTS: Airport[] = (AIRPORT_ROWS as [string, string, string, string, number][]).map(
  ([code, name, city, country, size]) => ({ code, name, city: city || name, country, size }),
);
const BY_CODE = new Map(AIRPORTS.map((a) => [a.code, a]));
/** Friendlier city names for the family's usual airports. */
const POPULAR_MAP = new Map(POPULAR_AIRPORTS.map((a) => [a.code, a]));

export function findAirport(code: string): Airport | undefined {
  return BY_CODE.get(code);
}

export function airportLabel(code: string): string {
  const city = POPULAR_MAP.get(code)?.city ?? BY_CODE.get(code)?.city;
  return city ? `${city} (${code})` : code;
}

export function airportCity(code: string): string {
  return POPULAR_MAP.get(code)?.city ?? BY_CODE.get(code)?.city ?? code;
}

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ");
}

/** Busy airports get a small boost so "san" shows San Francisco before smaller San airports. */
const BUSY = new Set(
  ("ATL DFW DEN ORD DXB LAX IST LHR DEL CDG JFK LAS AMS MIA MAD HND MCO FRA CLT MEX SEA PHX EWR SFO IAH BOS FLL MSP LGA DTW PHL SLC " +
    "DCA SAN BWI TPA AUS IAD BNA MDW HNL YYZ YVR YUL YYC YOW YHZ YEG YWG BOM BLR MAA CCU HYD COK AMD GOI SIN HKG ICN NRT PVG PEK CAN " +
    "BKK KUL CGK MNL SYD MEL BNE AKL DOH AUH RUH JED CAI JNB CPT NBO ADD LOS GRU GIG BOG LIM SCL EZE CUN PTY SJU SJO MUC ZRH VIE FCO " +
    "MXP BCN LIS DUB CPH ARN OSL HEL BRU WAW PRG ATH LGW MAN EDI STN SAT SJC OAK SMF PDX MSY RDU CLE PIT STL MCI IND CMH SNA ONT " +
    "BUR PBI RSW").split(" "),
);

/** Ranked type-ahead search over code, city, airport name and country. */
export function searchAirports(query: string, limit = 10): Airport[] {
  const q = fold(query.trim());
  if (!q) return POPULAR_AIRPORTS.map((p) => BY_CODE.get(p.code)!).filter(Boolean).slice(0, limit);
  const scored: { a: Airport; score: number }[] = [];
  for (const a of AIRPORTS) {
    const code = a.code.toLowerCase();
    const city = fold(a.city);
    const name = fold(a.name);
    const country = fold(a.country);
    let score = -1;
    if (code === q) score = 100;
    else if (city === q) score = 80;
    else if (city.startsWith(q)) score = 60;
    else if (code.startsWith(q)) score = 50;
    else if (name.split(/\s+/).some((w) => w.startsWith(q))) score = 40;
    else if (name.includes(q) || city.includes(q)) score = 30;
    else if (country.startsWith(q)) score = 10;
    if (score >= 0) scored.push({ a, score: score - a.size * 5 + (POPULAR_MAP.has(a.code) ? 3 : 0) + (/international/i.test(a.name) ? 2 : 0) + (BUSY.has(a.code) ? 8 : 0) });
  }
  return scored.sort((x, y) => y.score - x.score).slice(0, limit).map((s) => s.a);
}

/** Accepts "yyt", "St. John's (YYT)" or a city name and returns the IATA code it means. */
export function normalizeIata(raw: string): string {
  const text = raw.trim();
  const inParens = text.match(/\(([A-Za-z]{3})\)\s*$/);
  if (inParens) return inParens[1].toUpperCase();
  if (/^[A-Za-z]{3}$/.test(text)) return text.toUpperCase();
  return searchAirports(text, 1)[0]?.code ?? text.toUpperCase();
}

export function isValidIata(code: string): boolean {
  return BY_CODE.has(code);
}

export function parseHubList(raw: string): string[] {
  const hubs = raw
    .split(/[,;\s]+/)
    .map(normalizeIata)
    .filter((h) => isValidIata(h));

  return [...new Set(hubs)];
}

export function formatHubList(hubs: string[]): string {
  return hubs.join(",");
}

export const DEFAULT_ORIGIN = "YYT";
export const DEFAULT_DESTINATION = "DEL";

/** Major airports where international flights typically depart (no domestic connection needed). */
const MAJOR_INTL_HUBS = new Set(["YYZ", "YUL", "YVR", "YYC", "YOW", "YWG"]);

/** Default connection airports when origin is a smaller Canadian city. */
const DEFAULT_CONNECTION_HUBS = ["YYZ", "YUL"];

/**
 * Pick connection hub(s) automatically from origin → destination.
 * Users only set from/to; the tracker tries sensible hub options behind the scenes.
 */
export function resolveHubsForRoute(origin: string, destination: string): string[] {
  const from = normalizeIata(origin);
  const to = normalizeIata(destination);
  if (from === to) return [];

  if (MAJOR_INTL_HUBS.has(from)) {
    return [from];
  }

  return [...DEFAULT_CONNECTION_HUBS];
}
