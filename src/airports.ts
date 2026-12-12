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
  lat: number;
  lon: number;
}

/** Every airport with an IATA code and scheduled service (OurAirports, public domain). See scripts/build-airports.py. */
export const AIRPORTS: Airport[] = (AIRPORT_ROWS as [string, string, string, string, number, number, number][]).map(
  ([code, name, city, country, size, lat, lon]) => ({ code, name, city: city || name, country, size, lat, lon }),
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

/**
 * Gateway airports with strong international service, by country (first = biggest).
 * Split tickets fly the person to one of these on a separate domestic ticket.
 * Countries not listed fall back to their large airports.
 */
const GATEWAYS: Record<string, string[]> = {
  Canada: ["YYZ", "YUL", "YVR", "YYC", "YOW", "YEG"],
  "United States": ["JFK", "EWR", "ORD", "ATL", "LAX", "SFO", "DFW", "IAH", "MIA", "SEA", "BOS", "IAD", "DEN", "MCO"],
  India: ["DEL", "BOM", "BLR", "MAA", "HYD", "CCU", "COK", "AMD"],
  "United Kingdom": ["LHR", "LGW", "MAN", "EDI", "BHX"],
  Australia: ["SYD", "MEL", "BNE", "PER"],
  Mexico: ["MEX", "CUN", "GDL"],
  Brazil: ["GRU", "GIG", "BSB"],
  Germany: ["FRA", "MUC", "BER", "DUS"],
  France: ["CDG", "ORY", "NCE"],
  Italy: ["FCO", "MXP"],
  Spain: ["MAD", "BCN"],
  China: ["PEK", "PVG", "CAN", "PKX"],
  Japan: ["NRT", "HND", "KIX"],
  Nigeria: ["LOS", "ABV"],
  Pakistan: ["ISB", "LHE", "KHI"],
  Philippines: ["MNL", "CEB"],
};

/** Most split-ticket hubs offered for one route. */
const MAX_HUBS = 2;
/** A hub may add at most this much distance to the trip (2 = twice as far as flying straight there). */
const MAX_DETOUR = 2;

function km(a: Airport, b: Airport): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * Pick split-ticket hubs for a route from where the person actually flies:
 * gateways in the origin's country that sit roughly on the way to the destination,
 * ranked by detour with a nudge toward bigger gateways. Empty when the origin is already a gateway (nothing to split)
 * or no gateway is on the way.
 */
export function resolveHubsForRoute(origin: string, destination: string): string[] {
  const from = findAirport(normalizeIata(origin));
  const to = findAirport(normalizeIata(destination));
  if (!from || !to || from.code === to.code) return [];

  const gateways = GATEWAYS[from.country]
    ?? AIRPORTS.filter((a) => a.country === from.country && a.size === 0).map((a) => a.code);
  if (gateways.includes(from.code)) return [];

  const direct = km(from, to);
  return gateways
    .map((code) => findAirport(code))
    .filter((h): h is Airport => !!h && h.code !== to.code)
    .map((h, rank) => ({ code: h.code, detour: (km(from, h) + km(h, to)) / Math.max(direct, 1), rank }))
    .filter((h) => h.detour <= MAX_DETOUR)
    .sort((a, b) => a.detour + a.rank * 0.1 - (b.detour + b.rank * 0.1))
    .slice(0, MAX_HUBS)
    .map((h) => h.code);
}
