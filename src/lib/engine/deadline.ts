/**
 * Shared time budget for lazy analysis routes. A route starts a deadline,
 * races slow work against it, and returns partial results instead of hanging.
 */
export const ROUTE_BUDGET_MS = 12_000;

export interface Deadline {
  readonly startedAt: number;
  readonly budgetMs: number;
  remainingMs(): number;
  expired(): boolean;
}

export function startDeadline(budgetMs = ROUTE_BUDGET_MS): Deadline {
  const startedAt = Date.now();
  return {
    startedAt,
    budgetMs,
    remainingMs: () => Math.max(0, budgetMs - (Date.now() - startedAt)),
    expired: () => Date.now() - startedAt >= budgetMs,
  };
}

export const TIMED_OUT = Symbol('timed-out');

/** Resolve with the fallback when the promise does not settle within ms. */
export async function withDeadline<T, F>(
  promise: Promise<T>,
  ms: number,
  fallback: F,
): Promise<T | F> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<F>((resolve) => {
    timer = setTimeout(() => resolve(fallback), Math.max(0, ms));
  });
  try {
    return await Promise.race([promise.catch(() => fallback), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Run tasks with a concurrency limit; tasks not started before the deadline are skipped. */
export async function mapWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  limit: number,
  deadline?: Deadline,
): Promise<Array<T | undefined>> {
  const results: Array<T | undefined> = new Array(tasks.length).fill(undefined);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      if (deadline?.expired()) return;
      const index = next;
      next += 1;
      try {
        results[index] = await tasks[index]();
      } catch {
        results[index] = undefined;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, worker),
  );
  return results;
}
