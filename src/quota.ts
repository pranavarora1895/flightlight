import { AsyncLocalStorage } from "node:async_hooks";
import { MIN_GRID_ROWS, QUOTA_RESERVE, SERPAPI_FALLBACK_MONTHLY_LIMIT } from "./constants";
import { fetchSerpapiAccount } from "./serpapi";
import type { Env } from "./types";

export interface QuotaStatus {
  used: number;
  limit: number;
  left: number;
  exhausted: boolean;
  /** "serpapi" = SerpApi's own counter, "local" = self-tracked fallback */
  source: "serpapi" | "local";
}

const CACHE_KEY = "serpapi:account";
const CACHE_TTL_SECONDS = 300;

function localUsageKey(date = new Date()): string {
  return `serpapi:usage:${date.toISOString().slice(0, 7)}`;
}

export async function incrementLocalUsage(kv: KVNamespace): Promise<void> {
  const key = localUsageKey();
  const current = Number.parseInt((await kv.get(key)) ?? "0", 10) || 0;
  await kv.put(key, String(current + 1), { expirationTtl: 60 * 60 * 24 * 40 });
  // Usage changed, so the cached account snapshot is stale.
  await kv.delete(CACHE_KEY);
}

export async function getQuotaStatus(env: Env, fresh = false): Promise<QuotaStatus> {
  if (!fresh) {
    const cached = await env.PRICE_HISTORY.get<QuotaStatus>(CACHE_KEY, "json");
    if (cached) return cached;
  }

  const account = await fetchSerpapiAccount(env);
  let status: QuotaStatus;
  if (account) {
    status = {
      used: account.used,
      limit: account.limit,
      left: account.left,
      exhausted: account.left <= 0,
      source: "serpapi",
    };
  } else {
    const used = Number.parseInt((await env.PRICE_HISTORY.get(localUsageKey())) ?? "0", 10) || 0;
    const left = Math.max(0, SERPAPI_FALLBACK_MONTHLY_LIMIT - used);
    status = {
      used,
      limit: SERPAPI_FALLBACK_MONTHLY_LIMIT,
      left,
      exhausted: left <= 0,
      source: "local",
    };
  }
  await env.PRICE_HISTORY.put(CACHE_KEY, JSON.stringify(status), {
    expirationTtl: CACHE_TTL_SECONDS,
  });
  return status;
}

// ---------- guardrails ----------

export type QuotaLevel = "ok" | "low" | "exhausted";

export interface QuotaGuards {
  level: QuotaLevel;
  /** Room for a full grid check while keeping the reserve for live details. */
  canRunCheck: boolean;
  /** At least one search left for a single "Get live details" click. */
  canVerify: boolean;
}

export function quotaGuards(q: QuotaStatus): QuotaGuards {
  const canRunCheck = q.left - QUOTA_RESERVE >= MIN_GRID_ROWS;
  const canVerify = q.left > 0;
  return {
    level: !canVerify ? "exhausted" : !canRunCheck ? "low" : "ok",
    canRunCheck,
    canVerify,
  };
}

export class SearchBudgetError extends Error {
  constructor(message = "Search budget used up. Stopped before going over the SerpApi limit.") {
    super(message);
    this.name = "SearchBudgetError";
  }
}

interface SearchBudget {
  remaining: number;
}

const budgetStore = new AsyncLocalStorage<SearchBudget>();

/**
 * Every SerpApi search must run inside a budget. The budget is taken from the
 * live SerpApi balance, so the app can never send more searches than are left.
 */
export function withSearchBudget<T>(limit: number, fn: () => Promise<T>): Promise<T> {
  return budgetStore.run({ remaining: Math.max(0, Math.floor(limit)) }, fn);
}

export function consumeSearch(): void {
  const budget = budgetStore.getStore();
  if (!budget) throw new SearchBudgetError("SerpApi search attempted without a budget.");
  if (budget.remaining <= 0) throw new SearchBudgetError();
  budget.remaining -= 1;
}
