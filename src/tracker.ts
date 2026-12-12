import {
  DETAIL_CHECKS_PER_RUN,
  formatCad,
  MAX_GRID_ROWS,
  MAX_STOPS_ANY,
  MIN_GRID_ROWS,
  MIN_SPLIT_ROWS,
  MANUAL_RUN_COOLDOWN_HOURS,
  QUOTA_RESERVE,
  STALE_CELL_DAYS,
  todayUtc,
} from "./constants";
import { addDays, daysBetween, isValidPair, sampleRotating, upcomingDepartureDates, userTripDates } from "./dates";
import {
  getActiveUsers,
  getGridCells,
  pruneHistory,
  saveFareDetail,
  savePricePoints,
} from "./db";
import { sendGridAlertEmail } from "./email";
import { getSearchPause } from "./admin";
import { getQuotaStatus, quotaGuards, SearchBudgetError, withSearchBudget } from "./quota";
import { groupUsersByRoute, routeKeyFor } from "./routes";
import { getUserLastCheckAt, isScheduled, isUserDue, setUserLastCheckAt } from "./schedule";
import {
  SerpapiError,
  searchCalendarRow,
  searchOneWayCalendar,
  searchRoundTripDetails,
} from "./serpapi";
import type {
  Env,
  FareDetail,
  GridCell,
  GridMode,
  PricePoint,
  RouteGroup,
  RunOptions,
  RunResult,
  User,
} from "./types";

const RUN_LOCK_KEY = "tracker:runLock";
const RUN_LOCK_TTL_SECONDS = 900;

// ---------- run lock ----------

async function tryAcquireRunLock(kv: KVNamespace): Promise<boolean> {
  if (await kv.get(RUN_LOCK_KEY)) return false;
  await kv.put(RUN_LOCK_KEY, new Date().toISOString(), { expirationTtl: RUN_LOCK_TTL_SECONDS });
  return true;
}

async function getCounter(kv: KVNamespace, key: string): Promise<number> {
  return Number.parseInt((await kv.get(key)) ?? "0", 10) || 0;
}

// ---------- budget ----------

export interface RunPlan {
  directRows: number;
  splitRows: number;
  details: number;
}

function daysLeftInMonth(now = new Date()): number {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 86_400_000));
}

/**
 * Spread the remaining SerpApi searches over the automatic runs still expected
 * this month, so the free tier never runs dry before the month resets.
 */
export function searchesPerRun(left: number, scheduledUsers: User[], now = new Date()): number {
  const daysLeft = daysLeftInMonth(now);
  const groups = groupUsersByRoute(scheduledUsers);
  const runsLeft = groups.reduce((sum, g) => {
    const interval = Math.min(...g.users.map((u) => u.check_interval_days));
    return sum + Math.max(1, Math.ceil(daysLeft / interval));
  }, 0);
  return Math.floor(Math.max(0, left - QUOTA_RESERVE) / Math.max(1, runsLeft));
}

export function planRun(allowance: number, depDays: number, wantSplit: boolean): RunPlan {
  const details = allowance >= MIN_GRID_ROWS + DETAIL_CHECKS_PER_RUN ? DETAIL_CHECKS_PER_RUN : allowance >= 3 ? 1 : 0;
  const rowBudget = allowance - details;
  const splitPossible = wantSplit && rowBudget >= MIN_GRID_ROWS + 2 + MIN_SPLIT_ROWS;
  if (!splitPossible) {
    return { directRows: Math.min(depDays, MAX_GRID_ROWS, rowBudget), splitRows: 0, details };
  }
  // Split needs 2 one-way calendars plus its own rows; give door-to-door ~60%.
  const shared = rowBudget - 2;
  const directRows = Math.min(depDays, MAX_GRID_ROWS, Math.ceil(shared * 0.6));
  const splitRows = Math.min(depDays, MAX_GRID_ROWS, shared - directRows);
  return { directRows, splitRows: splitRows >= MIN_SPLIT_ROWS ? splitRows : 0, details };
}

// ---------- search ----------

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isOutOfSearches(error: unknown): boolean {
  if (error instanceof SearchBudgetError) return true;
  return error instanceof SerpapiError && /run out of searches|plan.*limit/i.test(error.message);
}

/** SerpApi calls take 1 to 15 seconds each, so rows are fetched a few at a time. */
const SEARCH_CONCURRENCY = 4;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let stop: unknown = null;
  async function worker(): Promise<void> {
    while (next < items.length && !stop) {
      const index = next++;
      try {
        results[index] = await fn(items[index]);
      } catch (error) {
        stop = error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (stop) throw stop;
  return results;
}

async function searchDirectRows(
  env: Env,
  group: RouteGroup,
  dates: string[],
  today: string,
  log: string[],
): Promise<{ points: PricePoint[]; searches: number }> {
  const rows = await mapLimit(dates, SEARCH_CONCURRENCY, async (dep) => {
    try {
      const row = await searchCalendarRow(env, group.origin, group.destination, dep, group.returnEnd, group.maxStops);
      const points: PricePoint[] = row
        .filter((p) => p.return_date! >= group.returnStart && p.return_date! <= group.returnEnd)
        .map((p) => ({ routeKey: group.key, mode: "direct" as const, depDate: dep, retDate: p.return_date!, checkedOn: today, price: p.price }));
      log.push(`  row ${dep}: ${points.length} prices`);
      return points;
    } catch (error) {
      if (isOutOfSearches(error)) throw error;
      log.push(`  row ${dep}: error ${errorMessage(error)}`);
      return [];
    }
  });
  return { points: rows.flat(), searches: dates.length };
}

/**
 * Self-transfer via a hub: fly origin to hub the day before the international
 * departure, and hub to origin the day after the international return lands.
 */
async function searchSplitRows(
  env: Env,
  group: RouteGroup,
  hub: string,
  dates: string[],
  today: string,
  log: string[],
): Promise<{ points: PricePoint[]; searches: number }> {
  if (dates.length === 0) return { points: [], searches: 0 };
  const intlStops = group.maxStops >= MAX_STOPS_ANY ? MAX_STOPS_ANY : group.maxStops - 1;
  let searches = 2;
  let outbound: Map<string, number>;
  let inbound: Map<string, number>;
  try {
    [outbound, inbound] = await Promise.all([
      searchOneWayCalendar(env, group.origin, hub, addDays(dates[0], -1), addDays(dates[dates.length - 1], -1), 0),
      searchOneWayCalendar(env, hub, group.origin, addDays(group.returnStart, 1), addDays(group.returnEnd, 1), 0),
    ]);
  } catch (error) {
    if (isOutOfSearches(error)) throw error;
    log.push(`  split via ${hub}: error ${errorMessage(error)}`);
    return { points: [], searches };
  }
  if (outbound.size === 0 || inbound.size === 0) {
    log.push(`  split via ${hub}: no nonstop domestic fares, skipping`);
    return { points: [], searches };
  }

  const rowDates = dates.filter((dep) => outbound.has(addDays(dep, -1)));
  searches += rowDates.length;
  const rows = await mapLimit(rowDates, SEARCH_CONCURRENCY, async (dep) => {
    const outDate = addDays(dep, -1);
    const outPrice = outbound.get(outDate)!;
    try {
      const row = await searchCalendarRow(env, hub, group.destination, dep, group.returnEnd, intlStops);
      const points: PricePoint[] = [];
      for (const p of row) {
        const ret = p.return_date!;
        if (ret < group.returnStart || ret > group.returnEnd) continue;
        const inDate = addDays(ret, 1);
        const inPrice = inbound.get(inDate);
        if (inPrice == null) continue;
        points.push({
          routeKey: group.key,
          mode: `split:${hub}`,
          depDate: dep,
          retDate: ret,
          checkedOn: today,
          price: outPrice + p.price + inPrice,
          legs: { hub, outDate, outPrice, intlPrice: p.price, inDate, inPrice },
        });
      }
      log.push(`  split ${hub} row ${dep}: ${points.length} prices`);
      return points;
    } catch (error) {
      if (isOutOfSearches(error)) throw error;
      log.push(`  split ${hub} row ${dep}: error ${errorMessage(error)}`);
      return [];
    }
  });
  return { points: rows.flat(), searches };
}

async function checkDetails(
  env: Env,
  group: RouteGroup,
  points: PricePoint[],
  count: number,
  log: string[],
): Promise<number> {
  if (count <= 0) return 0;
  const candidates = points
    .filter((p) => p.mode === "direct")
    .filter((p) => group.users.some((u) => isValidPair(userTripDates(u), p.depDate, p.retDate)))
    .sort((a, b) => a.price - b.price)
    .slice(0, count);

  await mapLimit(candidates, SEARCH_CONCURRENCY, async (cell) => {
    try {
      const detail = await fetchFareDetail(env, group.key, group.origin, group.destination, group.maxStops, cell.depDate, cell.retDate);
      log.push(`  detail ${cell.depDate}/${cell.retDate}: ${detail ? `${detail.price} ${detail.airline}` : "no itinerary"}`);
    } catch (error) {
      if (isOutOfSearches(error)) throw error;
      log.push(`  detail ${cell.depDate}/${cell.retDate}: error ${errorMessage(error)}`);
    }
  });
  return candidates.length;
}

export async function fetchFareDetail(
  env: Env,
  routeKey: string,
  origin: string,
  destination: string,
  maxStops: number,
  depDate: string,
  retDate: string,
): Promise<FareDetail | null> {
  const options = await searchRoundTripDetails(env, origin, destination, depDate, retDate, maxStops);
  const best = options[0];
  if (!best) return null;
  const detail: FareDetail = {
    routeKey,
    depDate,
    retDate,
    checkedAt: new Date().toISOString(),
    price: best.price,
    airline: best.airline,
    outboundStops: best.stops,
    routePath: best.routePath,
    bookingUrl: best.bookingUrl,
  };
  await saveFareDetail(env.DB, detail);
  return detail;
}

async function runGroup(
  env: Env,
  group: RouteGroup,
  allowance: number,
  today: string,
  log: string[],
): Promise<number> {
  const depDates = upcomingDepartureDates(group, today);
  log.push(`Route ${group.key} (${group.users.length} user${group.users.length === 1 ? "" : "s"}), ${depDates.length} departure days, budget ${allowance} searches`);
  if (depDates.length === 0) {
    log.push("  departure window is in the past, skipping");
    return 0;
  }

  const hubs = group.hubs.filter((h) => h !== group.origin);
  const wantSplit = group.splitEnabled && hubs.length > 0 && group.maxStops >= 1;
  const plan = planRun(allowance, depDates.length, wantSplit);
  if (plan.directRows <= 0) {
    log.push("  not enough searches left this month, skipping");
    return 0;
  }

  const offsetKey = `tracker:rowOffset:${group.key}`;
  const offset = await getCounter(env.PRICE_HISTORY, offsetKey);
  await env.PRICE_HISTORY.put(offsetKey, String(offset + 1));

  const direct = await searchDirectRows(env, group, sampleRotating(depDates, plan.directRows, offset), today, log);
  let searches = direct.searches;
  const points = [...direct.points];

  if (plan.splitRows > 0) {
    const hubKey = `tracker:hubIndex:${group.key}`;
    const hubIndex = await getCounter(env.PRICE_HISTORY, hubKey);
    await env.PRICE_HISTORY.put(hubKey, String(hubIndex + 1));
    const hub = hubs[hubIndex % hubs.length];
    const split = await searchSplitRows(env, group, hub, sampleRotating(depDates, plan.splitRows, offset), today, log);
    searches += split.searches;
    points.push(...split.points);
  }

  await savePricePoints(env.DB, points);
  searches += await checkDetails(env, group, points, plan.details, log);
  log.push(`  saved ${points.length} prices using ${searches} searches`);
  return searches;
}

// ---------- alerts ----------

export function gridModesFor(user: User): GridMode[] {
  const modes: GridMode[] = ["direct"];
  if (user.split_enabled) {
    for (const hub of groupUsersByRoute([user])[0].hubs) {
      if (hub !== user.origin) modes.push(`split:${hub}`);
    }
  }
  return modes;
}

/** Valid, recent cells for a user: within their windows and at least min days apart. */
export async function getUserCells(env: Env, user: User, today = todayUtc()): Promise<GridCell[]> {
  const trip = userTripDates(user);
  const cells = await getGridCells(env.DB, routeKeyFor(user), gridModesFor(user), trip, addDays(today, -STALE_CELL_DAYS * 4));
  return cells.filter((c) => c.depDate > today && daysBetween(c.depDate, c.retDate) >= trip.tripMinDays);
}

async function dispatchAlerts(env: Env, user: User, today: string, log: string[]): Promise<void> {
  const fresh = (await getUserCells(env, user, today)).filter(
    (c) => daysBetween(c.checkedOn, today) <= STALE_CELL_DAYS,
  );
  if (fresh.length === 0) return;
  fresh.sort((a, b) => a.price - b.price);
  const best = fresh[0];

  // Keyed by route so changing your trip doesn't compare against the old route's prices.
  const routeKey = routeKeyFor(user);
  const lastBestKey = `alerts:lastBest:${user.id}:${routeKey}`;
  const lastAlertKey = `alerts:lastAlert:${user.id}:${routeKey}`;
  const lastBest = await env.PRICE_HISTORY.get<{ price: number }>(lastBestKey, "json");
  const lastAlert = await env.PRICE_HISTORY.get<{ price: number }>(lastAlertKey, "json");

  const under = fresh.filter((c) => c.price <= user.alert_below);
  const reasons: string[] = [];
  if (under.length > 0 && (!lastAlert || best.price < lastAlert.price)) {
    reasons.push(`fares at or below your alert price of ${formatCad(user.alert_below)}`);
  }
  if (lastBest && user.alert_drop_pct > 0 && best.price <= lastBest.price * (1 - user.alert_drop_pct / 100)) {
    reasons.push(`best fare dropped from ${formatCad(lastBest.price)} to ${formatCad(best.price)}`);
  }

  if (reasons.length > 0) {
    try {
      await sendGridAlertEmail(env, user, fresh, reasons);
      // Only mark as alerted once the email actually went out.
      await env.PRICE_HISTORY.put(lastAlertKey, JSON.stringify({ price: best.price }), {
        expirationTtl: 7 * 86_400,
      });
      log.push(`  alert sent to ${user.email}: ${reasons.join("; ")}`);
    } catch (error) {
      log.push(`  alert to ${user.email} failed: ${errorMessage(error)}`);
    }
  }
  await env.PRICE_HISTORY.put(lastBestKey, JSON.stringify({ price: best.price }));
}

// ---------- entry point ----------

function manualRunKey(routeKey: string): string {
  return `tracker:manualRun:${routeKey}`;
}

/** When the next manual "Check prices now" is allowed for this route, or null if it is allowed now. */
export async function manualRunAvailableAt(env: Env, user: User): Promise<string | null> {
  const last = await env.PRICE_HISTORY.get(manualRunKey(routeKeyFor(user)));
  if (!last) return null;
  const at = new Date(new Date(last).getTime() + MANUAL_RUN_COOLDOWN_HOURS * 3600_000);
  return at.getTime() > Date.now() ? at.toISOString() : null;
}

export async function runTracker(env: Env, options: RunOptions = {}): Promise<RunResult> {
  const log: string[] = [];
  const result = (partial: Partial<RunResult>): RunResult => ({
    skipped: false,
    log,
    searchCount: 0,
    usersChecked: 0,
    ...partial,
  });

  const pause = await getSearchPause(env);
  if (pause) {
    log.push(`Searches paused by admin since ${pause.at}`);
    return result({ skipped: true, skipReason: "Blocked: the family admin has paused all price searches." });
  }

  const quota = await getQuotaStatus(env, true);
  log.push(`SerpApi: ${quota.used}/${quota.limit} used (${quota.source})`);
  if (!quotaGuards(quota).canRunCheck) {
    return result({
      skipped: true,
      quotaExhausted: true,
      skipReason:
        quota.left <= 0
          ? `Blocked: all ${quota.limit} SerpApi searches for this month are used. Price checks are paused until the plan resets.`
          : `Blocked: only ${quota.left} SerpApi searches left this month (${quota.used}/${quota.limit} used). ${QUOTA_RESERVE} are kept for live details, so price checks are paused until the plan resets.`,
    });
  }

  if (!(await tryAcquireRunLock(env.PRICE_HISTORY))) {
    return result({ skipped: true, skipReason: "A price check is already running. Try again in a few minutes." });
  }

  try {
    const active = await getActiveUsers(env.DB);
    const scheduled = active.filter((u) => isScheduled(u));
    let groups: RouteGroup[];

    if (options.onlyUserId) {
      const mine = groupUsersByRoute(active).find((g) => g.users.some((u) => u.id === options.onlyUserId));
      groups = mine ? [mine] : [];
      if (mine && options.manual) {
        const last = await env.PRICE_HISTORY.get(manualRunKey(mine.key));
        const waitMs = last ? new Date(last).getTime() + MANUAL_RUN_COOLDOWN_HOURS * 3600_000 - Date.now() : 0;
        if (waitMs > 0) {
          const hours = Math.ceil(waitMs / 3600_000);
          return result({
            skipped: true,
            skipReason: `Blocked: this route was checked less than ${MANUAL_RUN_COOLDOWN_HOURS} hours ago. Try again in about ${hours} hour${hours === 1 ? "" : "s"}.`,
          });
        }
      }
    } else {
      const due: User[] = [];
      for (const user of scheduled) {
        if (isUserDue(user, await getUserLastCheckAt(env.PRICE_HISTORY, user.id))) due.push(user);
      }
      groups = groupUsersByRoute(due);
    }

    if (groups.length === 0) {
      return result({ skipped: true, skipReason: options.manual ? "No active route to check." : "No users due for an automatic check." });
    }

    const perRun = searchesPerRun(quota.left, scheduled.length > 0 ? scheduled : active);
    const today = todayUtc();
    let searchCount = 0;
    let usersChecked = 0;

    // Hard cap: the run can never send more searches than SerpApi says are left, minus the reserve.
    return await withSearchBudget(quota.left - QUOTA_RESERVE, async () => {
    for (const group of groups) {
      const remaining = quota.left - QUOTA_RESERVE - searchCount;
      if (remaining <= 0) {
        log.push(`Search budget used up, skipping ${group.key}`);
        break;
      }
      const allowance = Math.min(remaining, options.manual ? Math.max(perRun, MIN_GRID_ROWS + 1) : perRun);
      try {
        searchCount += await runGroup(env, group, allowance, today, log);
      } catch (error) {
        if (isOutOfSearches(error)) {
          log.push(errorMessage(error));
          return result({ skipped: true, quotaExhausted: true, skipReason: "SerpApi searches for this month are used up.", searchCount, usersChecked });
        }
        log.push(`Route ${group.key} failed: ${errorMessage(error)}`);
        console.error("[tracker]", error);
        continue;
      }

      if (options.manual) await env.PRICE_HISTORY.put(manualRunKey(group.key), new Date().toISOString(), { expirationTtl: MANUAL_RUN_COOLDOWN_HOURS * 3600 });
      const checkedAt = new Date().toISOString();
      for (const user of group.users) {
        await dispatchAlerts(env, user, today, log);
        await setUserLastCheckAt(env.PRICE_HISTORY, user.id, checkedAt);
        usersChecked += 1;
      }
    }

    await pruneHistory(env.DB, today);
    await getQuotaStatus(env, true);
    log.push(`Done: ${searchCount} searches, ${usersChecked} users`);
    console.log(log.join("\n"));
    return result({ searchCount, usersChecked });
    });
  } finally {
    await env.PRICE_HISTORY.delete(RUN_LOCK_KEY);
  }
}
