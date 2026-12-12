import {
  DEFAULT_DEPART_OFFSET_DAYS,
  DEFAULT_DEPART_WINDOW_DAYS,
  DEFAULT_RETURN_WINDOW_DAYS,
  DEFAULT_TRIP_MIN_DAYS,
  MAX_TRIP_MIN_DAYS,
  MAX_WINDOW_DAYS,
  MIN_TRIP_MIN_DAYS,
  todayUtc,
} from "./constants";
import type { User } from "./types";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface TripDates {
  departStart: string;
  departEnd: string;
  returnStart: string;
  returnEnd: string;
  tripMinDays: number;
}

export function parseUtcDate(iso: string): Date | null {
  if (!ISO_DATE.test(iso)) return null;
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export function isIsoDate(value: string): boolean {
  return parseUtcDate(value) !== null;
}

export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const date = parseUtcDate(iso);
  if (!date) return iso;
  date.setUTCDate(date.getUTCDate() + days);
  return formatDateOnly(date);
}

export function daysBetween(startIso: string, endIso: string): number {
  const start = parseUtcDate(startIso);
  const end = parseUtcDate(endIso);
  if (!start || !end) return Number.NaN;
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

/** Every date from start to end inclusive. */
export function datesInRange(startIso: string, endIso: string): string[] {
  const days = daysBetween(startIso, endIso);
  if (!Number.isFinite(days) || days < 0) return [];
  return Array.from({ length: days + 1 }, (_, i) => addDays(startIso, i));
}

/** Pick `count` dates spread evenly across the list, always keeping both ends. */
export function sampleEvenly<T>(items: T[], count: number): T[] {
  if (count <= 0) return [];
  if (items.length <= count) return [...items];
  if (count === 1) return [items[0]];
  const picked = new Set<number>();
  const step = (items.length - 1) / (count - 1);
  for (let i = 0; i < count; i++) picked.add(Math.round(step * i));
  return [...picked].sort((a, b) => a - b).map((i) => items[i]);
}

/** Rotate which dates get sampled run to run so every day is refreshed over time. */
export function sampleRotating(items: string[], count: number, offset: number): string[] {
  if (count <= 0) return [];
  if (items.length <= count) return [...items];
  const step = items.length / count;
  const phases = Math.ceil(step);
  const shift = ((offset % phases) / phases) * step;
  const picked = new Set<number>();
  for (let i = 0; i < count; i++) {
    picked.add(Math.min(items.length - 1, Math.floor(i * step + shift)));
  }
  return [...picked].sort((a, b) => a - b).map((i) => items[i]);
}

export function defaultTripDates(today = todayUtc()): TripDates {
  const departStart = addDays(today, DEFAULT_DEPART_OFFSET_DAYS);
  const departEnd = addDays(departStart, DEFAULT_DEPART_WINDOW_DAYS);
  const returnStart = addDays(departStart, DEFAULT_TRIP_MIN_DAYS);
  const returnEnd = addDays(returnStart, DEFAULT_RETURN_WINDOW_DAYS);
  return {
    departStart,
    departEnd,
    returnStart,
    returnEnd,
    tripMinDays: DEFAULT_TRIP_MIN_DAYS,
  };
}

export function userTripDates(user: User): TripDates {
  return {
    departStart: user.depart_start,
    departEnd: user.depart_end,
    returnStart: user.return_start,
    returnEnd: user.return_end,
    tripMinDays: user.trip_min_days,
  };
}

/** Departure dates still worth searching (tomorrow onwards). */
export function upcomingDepartureDates(
  trip: Pick<TripDates, "departStart" | "departEnd">,
  today = todayUtc(),
): string[] {
  const earliest = addDays(today, 1);
  const start = trip.departStart > earliest ? trip.departStart : earliest;
  return datesInRange(start, trip.departEnd);
}

export function isTripInPast(trip: TripDates, today = todayUtc()): boolean {
  return trip.departEnd <= today;
}

export function isValidPair(trip: TripDates, dep: string, ret: string): boolean {
  return (
    dep >= trip.departStart &&
    dep <= trip.departEnd &&
    ret >= trip.returnStart &&
    ret <= trip.returnEnd &&
    daysBetween(dep, ret) >= trip.tripMinDays
  );
}

export function validateTripDateSettings(
  input: TripDates,
  today = todayUtc(),
): string | null {
  const fields = [
    ["Depart from", input.departStart],
    ["Depart by", input.departEnd],
    ["Return from", input.returnStart],
    ["Return by", input.returnEnd],
  ] as const;

  for (const [label, value] of fields) {
    if (!isIsoDate(value)) return `${label} must be a valid date (YYYY-MM-DD).`;
  }

  if (input.departEnd < input.departStart) {
    return "Depart by must be on or after Depart from.";
  }
  if (input.returnEnd < input.returnStart) {
    return "Return by must be on or after Return from.";
  }
  if (input.departEnd <= today) {
    return "Your departure window is in the past. Pick dates from tomorrow onwards.";
  }
  if (
    daysBetween(input.departStart, input.departEnd) + 1 > MAX_WINDOW_DAYS ||
    daysBetween(input.returnStart, input.returnEnd) + 1 > MAX_WINDOW_DAYS
  ) {
    return `Each date window can be at most ${MAX_WINDOW_DAYS} days.`;
  }
  if (
    !Number.isFinite(input.tripMinDays) ||
    input.tripMinDays < MIN_TRIP_MIN_DAYS ||
    input.tripMinDays > MAX_TRIP_MIN_DAYS
  ) {
    return `Min days away must be between ${MIN_TRIP_MIN_DAYS} and ${MAX_TRIP_MIN_DAYS}.`;
  }
  // At least one pair must work: the earliest departure with the latest return.
  if (daysBetween(input.departStart, input.returnEnd) < input.tripMinDays) {
    return "No departure and return pair is at least your min days away. Move the return window later or lower min days.";
  }
  return null;
}

export function formatDateShort(iso: string): string {
  const d = parseUtcDate(iso);
  if (!d) return iso;
  return d.toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function formatWeekday(iso: string): string {
  const d = parseUtcDate(iso);
  if (!d) return "";
  return d.toLocaleDateString("en-CA", { weekday: "short", timeZone: "UTC" });
}

export function formatDateRange(start: string, end: string): string {
  if (start === end) return formatDateShort(start);
  return `${formatDateShort(start)} to ${formatDateShort(end)}`;
}
