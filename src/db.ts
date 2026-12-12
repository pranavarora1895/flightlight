import { DEFAULT_DESTINATION, DEFAULT_ORIGIN } from "./airports";
import {
  DEFAULT_ALERT_BELOW,
  DEFAULT_ALERT_DROP_PCT,
  DEFAULT_CHECK_INTERVAL_DAYS,
  DEFAULT_MAX_STOPS,
  HISTORY_DAYS,
} from "./constants";
import { addDays, defaultTripDates } from "./dates";
import type {
  FareDetail,
  GridCell,
  GridMode,
  PricePoint,
  SplitLegs,
  User,
} from "./types";

// ---------- users ----------

export async function getUserByEmail(db: D1Database, email: string): Promise<User | null> {
  return db
    .prepare("SELECT * FROM users WHERE email = ?")
    .bind(email.trim().toLowerCase())
    .first<User>();
}

export async function getUserById(db: D1Database, id: string): Promise<User | null> {
  return db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();
}

export async function upsertUser(db: D1Database, email: string): Promise<User> {
  const normalized = email.trim().toLowerCase();
  const existing = await getUserByEmail(db, normalized);
  if (existing) return existing;

  const trip = defaultTripDates();
  const user: User = {
    id: crypto.randomUUID(),
    email: normalized,
    origin: DEFAULT_ORIGIN,
    destination: DEFAULT_DESTINATION,
    alert_below: DEFAULT_ALERT_BELOW,
    alert_drop_pct: DEFAULT_ALERT_DROP_PCT,
    max_stops: DEFAULT_MAX_STOPS,
    depart_start: trip.departStart,
    depart_end: trip.departEnd,
    return_start: trip.returnStart,
    return_end: trip.returnEnd,
    trip_min_days: trip.tripMinDays,
    check_interval_days: DEFAULT_CHECK_INTERVAL_DAYS,
    auto_check: 1,
    auto_check_until: trip.departEnd,
    split_enabled: 0,
    active: 1,
    created_at: new Date().toISOString(),
  };

  await db
    .prepare(
      `INSERT INTO users (id, email, origin, destination, alert_below, alert_drop_pct, max_stops,
        depart_start, depart_end, return_start, return_end, trip_min_days,
        check_interval_days, auto_check, auto_check_until, split_enabled, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      user.id,
      user.email,
      user.origin,
      user.destination,
      user.alert_below,
      user.alert_drop_pct,
      user.max_stops,
      user.depart_start,
      user.depart_end,
      user.return_start,
      user.return_end,
      user.trip_min_days,
      user.check_interval_days,
      user.auto_check,
      user.auto_check_until,
      user.split_enabled,
      user.active,
      user.created_at,
    )
    .run();

  return user;
}

export async function getActiveUsers(db: D1Database): Promise<User[]> {
  const result = await db
    .prepare("SELECT * FROM users WHERE active = 1 ORDER BY created_at ASC")
    .all<User>();
  return result.results ?? [];
}

export async function getAllUsers(db: D1Database): Promise<User[]> {
  const result = await db.prepare("SELECT * FROM users ORDER BY created_at ASC").all<User>();
  return result.results ?? [];
}

export async function setUserActive(db: D1Database, userId: string, active: boolean): Promise<void> {
  await db.prepare("UPDATE users SET active = ? WHERE id = ?").bind(active ? 1 : 0, userId).run();
  if (!active) await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}

/** Admin resume: needs a valid end date, so default it to the user's last departure day. */
export async function resumeUserAutoCheck(db: D1Database, userId: string, until: string): Promise<void> {
  await db.prepare("UPDATE users SET auto_check = 1, auto_check_until = ? WHERE id = ?").bind(until, userId).run();
}

export async function setUserAutoCheck(
  db: D1Database,
  userId: string,
  autoCheck: boolean,
): Promise<void> {
  await db
    .prepare("UPDATE users SET auto_check = ? WHERE id = ? AND active = 1")
    .bind(autoCheck ? 1 : 0, userId)
    .run();
}

export interface UserSettings {
  origin: string;
  destination: string;
  alertBelow: number;
  alertDropPct: number;
  maxStops: number;
  departStart: string;
  departEnd: string;
  returnStart: string;
  returnEnd: string;
  tripMinDays: number;
  checkIntervalDays: number;
  autoCheck: boolean;
  autoCheckUntil: string | null;
  splitEnabled: boolean;
}

export async function updateUserSettings(
  db: D1Database,
  userId: string,
  s: UserSettings,
): Promise<void> {
  await db
    .prepare(
      `UPDATE users SET origin = ?, destination = ?, alert_below = ?, alert_drop_pct = ?, max_stops = ?,
        depart_start = ?, depart_end = ?, return_start = ?, return_end = ?, trip_min_days = ?,
        check_interval_days = ?, auto_check = ?, auto_check_until = ?, split_enabled = ? WHERE id = ?`,
    )
    .bind(
      s.origin,
      s.destination,
      s.alertBelow,
      s.alertDropPct,
      s.maxStops,
      s.departStart,
      s.departEnd,
      s.returnStart,
      s.returnEnd,
      s.tripMinDays,
      s.checkIntervalDays,
      s.autoCheck ? 1 : 0,
      s.autoCheckUntil,
      s.splitEnabled ? 1 : 0,
      userId,
    )
    .run();
}

// ---------- auth ----------

export async function createMagicLink(
  db: D1Database,
  email: string,
  ttlMinutes: number,
): Promise<string> {
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();
  await db
    .prepare("INSERT INTO magic_links (token, email, expires_at) VALUES (?, ?, ?)")
    .bind(token, email.trim().toLowerCase(), expiresAt)
    .run();
  return token;
}

export async function consumeMagicLink(db: D1Database, token: string): Promise<string | null> {
  const row = await db
    .prepare("DELETE FROM magic_links WHERE token = ? RETURNING email, expires_at")
    .bind(token)
    .first<{ email: string; expires_at: string }>();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row.email;
}

export async function createSession(
  db: D1Database,
  userId: string,
  ttlDays: number,
): Promise<string> {
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString();
  await db
    .prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(token, userId, expiresAt)
    .run();
  return token;
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
}

export async function getUserBySessionToken(db: D1Database, token: string): Promise<User | null> {
  const row = await db
    .prepare(
      `SELECT u.*, s.expires_at AS session_expires_at FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`,
    )
    .bind(token)
    .first<User & { session_expires_at: string }>();
  if (!row) return null;
  if (new Date(row.session_expires_at).getTime() < Date.now() || !row.active) {
    await deleteSession(db, token);
    return null;
  }
  const { session_expires_at: _expires, ...user } = row;
  return user;
}

// ---------- price grid ----------

export async function savePricePoints(db: D1Database, points: PricePoint[]): Promise<void> {
  if (points.length === 0) return;
  const stmt = db.prepare(
    `INSERT INTO price_points (route_key, mode, dep_date, ret_date, checked_on, price, legs)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (route_key, mode, dep_date, ret_date, checked_on)
     DO UPDATE SET price = excluded.price, legs = excluded.legs`,
  );
  const statements = points.map((p) =>
    stmt.bind(
      p.routeKey,
      p.mode,
      p.depDate,
      p.retDate,
      p.checkedOn,
      Math.round(p.price),
      p.legs ? JSON.stringify(p.legs) : null,
    ),
  );
  // D1 batches are transactional; keep them a reasonable size.
  for (let i = 0; i < statements.length; i += 100) {
    await db.batch(statements.slice(i, i + 100));
  }
}

export async function pruneHistory(db: D1Database, today: string): Promise<void> {
  await db
    .prepare("DELETE FROM price_points WHERE checked_on < ?")
    .bind(addDays(today, -HISTORY_DAYS))
    .run();
}

interface PricePointRow {
  mode: string;
  dep_date: string;
  ret_date: string;
  checked_on: string;
  price: number;
  legs: string | null;
}

/**
 * Latest price per cell inside the windows, plus the previous check for that cell.
 * Modes are combined by the caller.
 */
export async function getGridCells(
  db: D1Database,
  routeKey: string,
  modes: GridMode[],
  window: { departStart: string; departEnd: string; returnStart: string; returnEnd: string },
  since: string,
): Promise<GridCell[]> {
  if (modes.length === 0) return [];
  const placeholders = modes.map(() => "?").join(",");
  const result = await db
    .prepare(
      `SELECT mode, dep_date, ret_date, checked_on, price, legs FROM price_points
       WHERE route_key = ? AND mode IN (${placeholders})
         AND dep_date BETWEEN ? AND ? AND ret_date BETWEEN ? AND ?
         AND checked_on >= ?
       ORDER BY checked_on DESC`,
    )
    .bind(
      routeKey,
      ...modes,
      window.departStart,
      window.departEnd,
      window.returnStart,
      window.returnEnd,
      since,
    )
    .all<PricePointRow>();

  const cells = new Map<string, GridCell>();
  for (const row of result.results ?? []) {
    const key = `${row.mode}|${row.dep_date}|${row.ret_date}`;
    const existing = cells.get(key);
    if (!existing) {
      cells.set(key, {
        mode: row.mode as GridMode,
        depDate: row.dep_date,
        retDate: row.ret_date,
        price: row.price,
        checkedOn: row.checked_on,
        legs: row.legs ? (JSON.parse(row.legs) as SplitLegs) : undefined,
      });
    } else if (existing.previousPrice === undefined) {
      existing.previousPrice = row.price;
    }
  }
  return [...cells.values()];
}

export async function getCellHistory(
  db: D1Database,
  routeKey: string,
  mode: GridMode,
  depDate: string,
  retDate: string,
): Promise<{ checkedOn: string; price: number }[]> {
  const result = await db
    .prepare(
      `SELECT checked_on, price FROM price_points
       WHERE route_key = ? AND mode = ? AND dep_date = ? AND ret_date = ?
       ORDER BY checked_on ASC`,
    )
    .bind(routeKey, mode, depDate, retDate)
    .all<{ checked_on: string; price: number }>();
  return (result.results ?? []).map((r) => ({ checkedOn: r.checked_on, price: r.price }));
}

export async function saveFareDetail(db: D1Database, d: FareDetail): Promise<void> {
  await db
    .prepare(
      `INSERT INTO fare_details (route_key, dep_date, ret_date, checked_at, price, airline, outbound_stops, route_path, booking_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (route_key, dep_date, ret_date) DO UPDATE SET
         checked_at = excluded.checked_at, price = excluded.price, airline = excluded.airline,
         outbound_stops = excluded.outbound_stops, route_path = excluded.route_path, booking_url = excluded.booking_url`,
    )
    .bind(
      d.routeKey,
      d.depDate,
      d.retDate,
      d.checkedAt,
      Math.round(d.price),
      d.airline,
      d.outboundStops,
      JSON.stringify(d.routePath),
      d.bookingUrl,
    )
    .run();
}

export async function getFareDetail(
  db: D1Database,
  routeKey: string,
  depDate: string,
  retDate: string,
): Promise<FareDetail | null> {
  const row = await db
    .prepare("SELECT * FROM fare_details WHERE route_key = ? AND dep_date = ? AND ret_date = ?")
    .bind(routeKey, depDate, retDate)
    .first<{
      checked_at: string;
      price: number;
      airline: string;
      outbound_stops: number;
      route_path: string;
      booking_url: string;
    }>();
  if (!row) return null;
  return {
    routeKey,
    depDate,
    retDate,
    checkedAt: row.checked_at,
    price: row.price,
    airline: row.airline,
    outboundStops: row.outbound_stops,
    routePath: JSON.parse(row.route_path) as string[],
    bookingUrl: row.booking_url,
  };
}
