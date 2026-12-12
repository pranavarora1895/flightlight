import { Hono } from "hono";
import type { Context } from "hono";
import { getSearchPause, isAdmin, setSearchPause } from "./admin";
import { isValidIata, normalizeIata, searchAirports } from "./airports";
import {
  clearSessionCookie,
  createSignedSession,
  createTrustedDevice,
  forgetTrustedDevice,
  getTrustedDeviceUser,
  getSessionUser,
  loginWithInvite,
  logout,
  verifyMagicLink,
} from "./auth";
import {
  ALERT_BELOW_MAX,
  ALERT_BELOW_MIN,
  MAX_ALERT_DROP_PCT,
  MAX_AUTO_CHECK_DAYS,
  MAX_CHECK_INTERVAL_DAYS,
  MAX_STOPS_ANY,
  MAX_STOPS_MIN,
  MIN_CHECK_INTERVAL_DAYS,
  todayUtc,
} from "./constants";
import { addDays, formatDateShort, isIsoDate, isValidPair, userTripDates, validateTripDateSettings } from "./dates";
import { getCellHistory, getFareDetail, getUserById, resumeUserAutoCheck, setUserActive, setUserAutoCheck, updateUserSettings } from "./db";
import { EmailDeliveryError } from "./email";
import { getQuotaStatus, quotaGuards, withSearchBudget } from "./quota";
import { routeKeyFor } from "./routes";
import { getFamilySchedule, getUserLastCheckAt, nextCheckAt, recordCronInvocation } from "./schedule";
import { fetchFareDetail, getUserCells, gridModesFor, manualRunAvailableAt, runTracker } from "./tracker";
import type { Env, GridMode, User } from "./types";
import { AirportResults, CellPanel, DashboardPage, SplitOption, type GridView } from "./views/dashboard";
import { LoginPage } from "./views/layout";

type AppEnv = { Bindings: Env; Variables: { user: User } };
const app = new Hono<AppEnv>();

function isSecure(request: Request): boolean {
  const url = new URL(request.url);
  return url.protocol === "https:" || url.hostname === "localhost";
}

function backTo(c: Context<AppEnv>, params: Record<string, string>) {
  const qs = new URLSearchParams(params).toString();
  return c.redirect(`/dashboard${qs ? `?${qs}` : ""}`, 303);
}

app.get("/health", (c) => c.text("OK"));

app.get("/", async (c) => {
  if (await getSessionUser(c.env, c.req.raw)) return c.redirect("/dashboard", 302);
  const device = await getTrustedDeviceUser(c.env, c.req.raw);
  return c.html(
    <LoginPage
      error={c.req.query("error")}
      message={c.req.query("message")}
      rememberedEmail={c.req.query("other") ? undefined : device?.email}
    />,
  );
});

function signedInRedirect(cookies: string[]) {
  const headers = new Headers({ Location: "/dashboard" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

/** One-click sign-in on a device that already completed an email sign-in. */
app.post("/auth/device", async (c) => {
  const user = await getTrustedDeviceUser(c.env, c.req.raw);
  if (!user) return c.redirect("/?error=This+device+is+no+longer+remembered.+Sign+in+with+email.", 302);
  return signedInRedirect([await createSignedSession(c.env, user.id, isSecure(c.req.raw))]);
});

app.post("/auth/forget-device", async (c) => {
  const cookie = await forgetTrustedDevice(c.env, c.req.raw, isSecure(c.req.raw));
  return new Response(null, { status: 302, headers: { Location: "/", "Set-Cookie": cookie } });
});

app.post("/auth/login", async (c) => {
  const form = await c.req.parseBody();
  // Same email on a remembered device: skip the email round trip.
  const device = await getTrustedDeviceUser(c.env, c.req.raw);
  if (device && device.email.toLowerCase() === String(form.email ?? "").trim().toLowerCase()) {
    return signedInRedirect([await createSignedSession(c.env, device.id, isSecure(c.req.raw))]);
  }
  try {
    const result = await loginWithInvite(c.env, String(form.email ?? ""), String(form.invite_code ?? ""));
    if (!result.ok) return c.html(<LoginPage error={result.error} />, 400);
    return c.html(<LoginPage message="Check your email for a sign-in link. It expires in 15 minutes." />);
  } catch (error) {
    console.error("[auth/login] failed", error);
    const message =
      error instanceof EmailDeliveryError || error instanceof Error ? error.message : "Something went wrong.";
    return c.html(<LoginPage error={message} />, 400);
  }
});

app.get("/auth/verify", async (c) => {
  const token = c.req.query("token");
  if (!token) return c.redirect("/?error=Missing+token", 302);
  const verified = await verifyMagicLink(c.env, token, isSecure(c.req.raw));
  if (!verified) return c.redirect("/?error=Invalid+or+expired+link", 302);
  const deviceCookie = await createTrustedDevice(c.env, verified.user.id, isSecure(c.req.raw));
  return signedInRedirect([verified.cookie, deviceCookie]);
});

app.post("/auth/logout", async (c) => {
  await logout(c.env, c.req.raw);
  return new Response(null, {
    status: 302,
    headers: { Location: "/", "Set-Cookie": clearSessionCookie(isSecure(c.req.raw)) },
  });
});

// Everything below needs a signed-in user.
const authed = new Hono<AppEnv>();
authed.use("*", async (c, next) => {
  const user = await getSessionUser(c.env, c.req.raw);
  if (!user) {
    if (c.req.header("HX-Request")) {
      c.header("HX-Redirect", "/");
      return c.body(null, 401);
    }
    return c.redirect("/", 302);
  }
  c.set("user", user);
  await next();
});

authed.get("/dashboard", async (c) => {
  const user = c.get("user");
  const view: GridView = c.req.query("view") === "best" && user.split_enabled === 1 ? "best" : "direct";
  const [cells, lastRunAt, family, quota, runAvailableAt, searchPause] = await Promise.all([
    getUserCells(c.env, user),
    getUserLastCheckAt(c.env.PRICE_HISTORY, user.id),
    getFamilySchedule(c.env),
    getQuotaStatus(c.env),
    manualRunAvailableAt(c.env, user),
    getSearchPause(c.env),
  ]);
  const admin = isAdmin(c.env, user);
  return c.html(
    <DashboardPage
      user={user}
      cells={cells}
      view={view}
      quota={quota}
      lastRunAt={lastRunAt}
      nextCheckAt={nextCheckAt(user, lastRunAt)?.toISOString() ?? null}
      family={admin ? family : family.filter((r) => r.active)}
      isAdmin={admin}
      searchPause={searchPause}
      runAvailableAt={runAvailableAt}
      message={c.req.query("message")}
      error={c.req.query("error")}
    />,
  );
});

function parseIntField(value: unknown): number {
  return Number.parseInt(String(value ?? ""), 10);
}

authed.post("/settings", async (c) => {
  const user = c.get("user");
  const form = await c.req.parseBody();
  const origin = normalizeIata(String(form.origin ?? ""));
  const destination = normalizeIata(String(form.destination ?? ""));
  const alertBelow = parseIntField(form.alert_below);
  const alertDropPct = parseIntField(form.alert_drop_pct);
  const maxStops = parseIntField(form.max_stops);
  const checkIntervalDays = parseIntField(form.check_interval_days);
  const trip = {
    departStart: String(form.depart_start ?? "").trim(),
    departEnd: String(form.depart_end ?? "").trim(),
    returnStart: String(form.return_start ?? "").trim(),
    returnEnd: String(form.return_end ?? "").trim(),
    tripMinDays: parseIntField(form.trip_min_days),
  };

  if (!isValidIata(origin) || !isValidIata(destination)) {
    const bad = !isValidIata(origin) ? String(form.origin ?? "") : String(form.destination ?? "");
    return backTo(c, { error: `Couldn't find an airport for "${bad.trim()}". Start typing a city or code and pick from the list.` });
  }
  if (origin === destination) return backTo(c, { error: "Origin and destination must be different." });
  if (!Number.isFinite(alertBelow) || alertBelow < ALERT_BELOW_MIN || alertBelow > ALERT_BELOW_MAX) {
    return backTo(c, { error: `Alert price must be between $${ALERT_BELOW_MIN} and $${ALERT_BELOW_MAX}.` });
  }
  if (!Number.isFinite(alertDropPct) || alertDropPct < 0 || alertDropPct > MAX_ALERT_DROP_PCT) {
    return backTo(c, { error: `Drop alert must be between 0 and ${MAX_ALERT_DROP_PCT}%.` });
  }
  if (!Number.isFinite(maxStops) || maxStops < MAX_STOPS_MIN || maxStops > MAX_STOPS_ANY) {
    return backTo(c, { error: "Pick a stops option from the list." });
  }
  if (
    !Number.isFinite(checkIntervalDays) ||
    checkIntervalDays < MIN_CHECK_INTERVAL_DAYS ||
    checkIntervalDays > MAX_CHECK_INTERVAL_DAYS
  ) {
    return backTo(c, { error: `Check interval must be between ${MIN_CHECK_INTERVAL_DAYS} and ${MAX_CHECK_INTERVAL_DAYS} days.` });
  }
  const dateError = validateTripDateSettings(trip);
  if (dateError) return backTo(c, { error: dateError });

  const autoCheck = form.auto_check === "1" || form.auto_check === "on";
  const autoCheckUntilRaw = String(form.auto_check_until ?? "").trim();
  const autoCheckUntil = autoCheckUntilRaw === "" ? null : autoCheckUntilRaw;
  if (autoCheck) {
    const today = todayUtc();
    const latest = addDays(today, MAX_AUTO_CHECK_DAYS);
    if (!autoCheckUntil || !isIsoDate(autoCheckUntil)) {
      return backTo(c, { error: "Automatic checks need an end date. Pick the last day to check." });
    }
    if (autoCheckUntil < today) {
      return backTo(c, { error: "The automatic check end date is in the past." });
    }
    if (autoCheckUntil > latest) {
      return backTo(c, { error: `Automatic checks can run at most ${MAX_AUTO_CHECK_DAYS} days ahead, so end them by ${formatDateShort(latest)}.` });
    }
    if (autoCheckUntil > trip.departEnd) {
      return backTo(c, { error: "End automatic checks on or before your last departure day. Prices after that aren't useful." });
    }
  } else if (autoCheckUntil && !isIsoDate(autoCheckUntil)) {
    return backTo(c, { error: "That end date isn't a valid date." });
  }

  await updateUserSettings(c.env.DB, user.id, {
    origin,
    destination,
    alertBelow,
    alertDropPct,
    maxStops,
    ...trip,
    checkIntervalDays,
    autoCheck,
    autoCheckUntil,
    splitEnabled: form.split_enabled === "1" || form.split_enabled === "on",
  });
  return backTo(c, { message: "Settings saved." });
});

// GET used to start a run; keep it harmless so link prefetching can't spend searches.
authed.get("/run", (c) => backTo(c, {}));

authed.post("/run", async (c) => {
  const user = c.get("user");
  const result = await runTracker(c.env, { manual: true, onlyUserId: user.id });
  if (result.skipped) return backTo(c, { error: result.skipReason ?? "Check skipped." });
  return backTo(c, { message: `Prices updated using ${result.searchCount} searches.` });
});

function readCellQuery(dep: unknown, ret: unknown): { dep: string; ret: string } | null {
  const d = String(dep ?? "");
  const r = String(ret ?? "");
  return isIsoDate(d) && isIsoDate(r) ? { dep: d, ret: r } : null;
}

async function renderCell(
  c: Context<AppEnv>,
  user: User,
  dep: string,
  ret: string,
  requestedMode: string | undefined,
  error?: string,
) {
  const modes = gridModesFor(user);
  const cells = (await getUserCells(c.env, user)).filter((x) => x.depDate === dep && x.retDate === ret);
  const mode: GridMode = modes.includes(requestedMode as GridMode) ? (requestedMode as GridMode) : "direct";
  const cell = cells.find((x) => x.mode === mode) ?? null;
  const routeKey = routeKeyFor(user);
  const [history, detail, quota] = await Promise.all([
    getCellHistory(c.env.DB, routeKey, mode, dep, ret),
    getFareDetail(c.env.DB, routeKey, dep, ret),
    getQuotaStatus(c.env),
  ]);
  return c.html(
    <CellPanel
      user={user}
      cell={cell}
      depDate={dep}
      retDate={ret}
      history={history}
      detail={detail}
      canVerify={quotaGuards(quota).canVerify && isValidPair(userTripDates(user), dep, ret)}
      error={error}
    />,
  );
}

authed.get("/cell", async (c) => {
  const q = readCellQuery(c.req.query("dep"), c.req.query("ret"));
  if (!q) return c.html(<p class="muted">Unknown dates.</p>, 400);
  return renderCell(c, c.get("user"), q.dep, q.ret, c.req.query("mode"));
});

authed.post("/cell/verify", async (c) => {
  const user = c.get("user");
  const form = await c.req.parseBody();
  const q = readCellQuery(form.dep, form.ret);
  if (!q || !isValidPair(userTripDates(user), q.dep, q.ret)) {
    return c.html(<p class="muted">Those dates are outside your trip settings.</p>, 400);
  }
  let error: string | undefined;
  try {
    const quota = await getQuotaStatus(c.env, true);
    if (await getSearchPause(c.env)) {
      error = "Blocked: the family admin has paused all price searches.";
    } else if (!quotaGuards(quota).canVerify) {
      error = `Blocked: no SerpApi searches left this month (${quota.used}/${quota.limit}).`;
    } else {
      // Exactly one search allowed, and never more than SerpApi says are left.
      const detail = await withSearchBudget(Math.min(1, quota.left), () =>
        fetchFareDetail(c.env, routeKeyFor(user), user.origin, user.destination, user.max_stops, q.dep, q.ret),
      );
      if (!detail) error = "Google Flights returned no itinerary for these dates and stop setting.";
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  return renderCell(c, user, q.dep, q.ret, "direct", error);
});

// ---------- admin ----------
// Only ADMIN_EMAIL may use these; everyone else gets a 403.

const admin = new Hono<AppEnv>();
admin.use("*", async (c, next) => {
  if (!isAdmin(c.env, c.get("user"))) return c.text("Forbidden", 403);
  await next();
});

admin.post("/searches", async (c) => {
  const form = await c.req.parseBody();
  const pause = form.paused === "1";
  await setSearchPause(c.env, pause, c.get("user").email);
  return backTo(c, { message: pause ? "All price searches are paused." : "Price searches are back on." });
});

admin.post("/users/:id", async (c) => {
  const me = c.get("user");
  const target = await getUserById(c.env.DB, c.req.param("id"));
  if (!target) return backTo(c, { error: "That account no longer exists." });
  const action = String((await c.req.parseBody()).action ?? "");
  const who = target.email;
  switch (action) {
    case "pause":
      await setUserAutoCheck(c.env.DB, target.id, false);
      return backTo(c, { message: `Paused automatic checks for ${who}.` });
    case "resume":
      if (!target.active) return backTo(c, { error: `Enable ${who} first.` });
      if (todayUtc() >= target.depart_end) return backTo(c, { error: `${who}'s departure window has passed, so there is nothing to check until they pick new dates.` });
      await resumeUserAutoCheck(c.env.DB, target.id, target.auto_check_until && target.auto_check_until >= todayUtc() ? target.auto_check_until : target.depart_end);
      return backTo(c, { message: `Resumed automatic checks for ${who}.` });
    case "disable":
      if (target.id === me.id) return backTo(c, { error: "You can't disable your own admin account." });
      await setUserActive(c.env.DB, target.id, false);
      return backTo(c, { message: `Disabled ${who}. They are signed out and can't sign in or run searches.` });
    case "enable":
      await setUserActive(c.env.DB, target.id, true);
      return backTo(c, { message: `Enabled ${who}.` });
    default:
      return backTo(c, { error: "Unknown admin action." });
  }
});

authed.route("/admin", admin);

// Type-ahead for the From and To fields; reads whichever field sent the request.
authed.get("/airports/hubs", (c) => {
  const origin = normalizeIata(c.req.query("origin") ?? "");
  const destination = normalizeIata(c.req.query("destination") ?? "");
  return c.html(<SplitOption origin={origin} destination={destination} checked={c.req.query("split_enabled") === "1"} />);
});

authed.get("/airports/search", (c) => {
  const q = c.req.query("q") ?? c.req.query("origin") ?? c.req.query("destination") ?? "";
  const field = c.req.query("origin") !== undefined ? "origin" : "destination";
  return c.html(<AirportResults field={field} airports={searchAirports(q)} />);
});

app.route("/", authed);

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        const result = await runTracker(env, {});
        await recordCronInvocation(env.PRICE_HISTORY, {
          skipped: result.skipped,
          skipReason: result.skipReason,
          usersChecked: result.usersChecked,
          searchCount: result.searchCount,
        });
      })(),
    );
  },
};
