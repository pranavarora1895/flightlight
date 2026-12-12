import type { Env, User } from "./types";

const SEARCH_PAUSE_KEY = "admin:searchesPaused";

/** The single admin account, set by the ADMIN_EMAIL var in wrangler.jsonc. */
export function isAdmin(env: Env, user: Pick<User, "email"> | null | undefined): boolean {
  const admin = (env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  return !!admin && !!user && user.email.trim().toLowerCase() === admin;
}

export interface SearchPause {
  at: string;
  by: string;
}

/** Master switch: while set, no price check, automatic or manual, sends a SerpApi search. */
export async function getSearchPause(env: Env): Promise<SearchPause | null> {
  return env.PRICE_HISTORY.get<SearchPause>(SEARCH_PAUSE_KEY, "json");
}

export async function setSearchPause(env: Env, paused: boolean, by: string): Promise<void> {
  if (paused) {
    await env.PRICE_HISTORY.put(SEARCH_PAUSE_KEY, JSON.stringify({ at: new Date().toISOString(), by } satisfies SearchPause));
  } else {
    await env.PRICE_HISTORY.delete(SEARCH_PAUSE_KEY);
  }
}
