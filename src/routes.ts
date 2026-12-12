import { resolveHubsForRoute } from "./airports";
import { MAX_STOPS_ANY } from "./constants";
import type { RouteGroup, User } from "./types";

export function normalizeStops(maxStops: number): number {
  return Math.max(0, Math.min(MAX_STOPS_ANY, maxStops));
}

/** Users with the same origin, destination and stop filter share one price grid. */
export function routeKeyFor(user: Pick<User, "origin" | "destination" | "max_stops">): string {
  return `${user.origin}-${user.destination}-s${normalizeStops(user.max_stops)}`;
}

export function groupUsersByRoute(users: User[]): RouteGroup[] {
  const groups = new Map<string, RouteGroup>();
  for (const user of users) {
    const key = routeKeyFor(user);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        key,
        origin: user.origin,
        destination: user.destination,
        maxStops: normalizeStops(user.max_stops),
        hubs: resolveHubsForRoute(user.origin, user.destination),
        splitEnabled: user.split_enabled === 1,
        users: [user],
        departStart: user.depart_start,
        departEnd: user.depart_end,
        returnStart: user.return_start,
        returnEnd: user.return_end,
      });
      continue;
    }
    existing.users.push(user);
    existing.splitEnabled ||= user.split_enabled === 1;
    if (user.depart_start < existing.departStart) existing.departStart = user.depart_start;
    if (user.depart_end > existing.departEnd) existing.departEnd = user.depart_end;
    if (user.return_start < existing.returnStart) existing.returnStart = user.return_start;
    if (user.return_end > existing.returnEnd) existing.returnEnd = user.return_end;
  }
  return [...groups.values()];
}
