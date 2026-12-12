import { CRON_HOUR_UTC, CRON_MINUTE_UTC, todayUtc } from "./constants";
import { getAllUsers } from "./db";
import type { Env, User } from "./types";

const LAST_CRON_SUMMARY_KEY = "tracker:lastCronSummary";

export interface CronRunSummary {
  skipped: boolean;
  skipReason?: string;
  usersChecked: number;
  searchCount: number;
  at: string;
}

export interface UserScheduleRow {
  userId: string;
  email: string;
  route: string;
  autoCheck: boolean;
  /** auto_check is switched on (it may still have ended). */
  autoCheckOn: boolean;
  active: boolean;
  /** Whether automatic checks could be resumed: departure window still ahead. */
  canResume: boolean;
  departEnd: string;
  checkIntervalDays: number;
  lastRunAt: string | null;
  nextCheckAt: string | null;
}

function lastRunKey(userId: string): string {
  return `tracker:lastRunAt:${userId}`;
}

export async function getUserLastCheckAt(kv: KVNamespace, userId: string): Promise<string | null> {
  return kv.get(lastRunKey(userId));
}

export async function setUserLastCheckAt(kv: KVNamespace, userId: string, iso: string): Promise<void> {
  await kv.put(lastRunKey(userId), iso);
}

function cronOnDay(day: Date): Date {
  return new Date(
    Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), CRON_HOUR_UTC, CRON_MINUTE_UTC),
  );
}

/** First cron firing at or after `target`. */
export function firstCronOnOrAfter(target: Date): Date {
  const sameDay = cronOnDay(target);
  if (sameDay >= target) return sameDay;
  sameDay.setUTCDate(sameDay.getUTCDate() + 1);
  return sameDay;
}

function intervalMs(user: User): number {
  return user.check_interval_days * 86_400_000;
}

/**
 * Cron fires daily; a user is due when their interval has elapsed. A small grace
 * window keeps a 3-day interval from slipping to 4 days because a run took minutes.
 */
export function isUserDue(user: User, lastRunAt: string | null, now = new Date()): boolean {
  if (!lastRunAt) return true;
  const graceMs = 60 * 60 * 1000;
  return now.getTime() - new Date(lastRunAt).getTime() + graceMs >= intervalMs(user);
}

/**
 * Automatic checks only run while switched on, before the user's end date,
 * and while the departure window is still in the future.
 */
export function isScheduled(user: User, today = todayUtc()): boolean {
  return (
    user.auto_check === 1 &&
    !!user.auto_check_until &&
    today <= user.auto_check_until &&
    today < user.depart_end
  );
}

export function autoCheckEnded(user: User, today = todayUtc()): boolean {
  return user.auto_check === 1 && !isScheduled(user, today);
}

/** The single source of truth for "next automatic check" shown in the UI. */
export function nextCheckAt(user: User, lastRunAt: string | null, now = new Date()): Date | null {
  if (!isScheduled(user, now.toISOString().slice(0, 10))) return null;
  let next: Date;
  if (!lastRunAt) {
    next = firstCronOnOrAfter(now);
  } else {
    const dueAt = new Date(new Date(lastRunAt).getTime() + intervalMs(user) - 60 * 60 * 1000);
    next = firstCronOnOrAfter(dueAt > now ? dueAt : now);
  }
  return next.toISOString().slice(0, 10) <= user.auto_check_until! ? next : null;
}

export async function recordCronInvocation(
  kv: KVNamespace,
  summary: Omit<CronRunSummary, "at">,
): Promise<void> {
  await kv.put(
    LAST_CRON_SUMMARY_KEY,
    JSON.stringify({ ...summary, at: new Date().toISOString() } satisfies CronRunSummary),
  );
}

export async function getLastCronSummary(kv: KVNamespace): Promise<CronRunSummary | null> {
  return kv.get<CronRunSummary>(LAST_CRON_SUMMARY_KEY, "json");
}

export async function getFamilySchedule(env: Env): Promise<UserScheduleRow[]> {
  const users = await getAllUsers(env.DB);
  return Promise.all(
    users.map(async (user) => {
      const lastRunAt = await getUserLastCheckAt(env.PRICE_HISTORY, user.id);
      return {
        userId: user.id,
        email: user.email,
        route: `${user.origin} to ${user.destination}`,
        autoCheck: user.active === 1 && isScheduled(user),
        autoCheckOn: user.auto_check === 1,
        active: user.active === 1,
        canResume: todayUtc() < user.depart_end,
        departEnd: user.depart_end,
        checkIntervalDays: user.check_interval_days,
        lastRunAt,
        nextCheckAt: nextCheckAt(user, lastRunAt)?.toISOString() ?? null,
      };
    }),
  );
}
