import { AsyncLocalStorage } from "async_hooks";
import { logger } from "@/lib/logger";

/**
 * Per-run Google API call counter. A sync run wraps its work in
 * runWithApiCounter(); every wrapper in src/lib/google/* calls countApiCall()
 * which increments the active counter (if any). Outside a run the calls are
 * only logged.
 */

export interface ApiCounter {
  calls: number;
}

export type GoogleApi = "drive" | "sheets" | "docs" | "oauth";

const storage = new AsyncLocalStorage<ApiCounter>();

export function runWithApiCounter<T>(counter: ApiCounter, fn: () => Promise<T>): Promise<T> {
  return storage.run(counter, fn);
}

export function countApiCall(api: GoogleApi, op: string): void {
  const counter = storage.getStore();
  if (counter) counter.calls += 1;
  logger.debug(
    { operation: `google.${api}.${op}`, api, op, apiCalls: counter?.calls ?? null },
    "Google API call"
  );
}

/** Calls made so far in the active run (0 when no counter is active). */
export function currentApiCalls(): number {
  return storage.getStore()?.calls ?? 0;
}
