/**
 * Work that outlives the request that started it (event subscribers, in-process jobs). A normal
 * server just lets it finish; a serverless host freezes the process after the response, so
 * vercel.ts asks the platform to wait for backgroundIdle().
 */
const pending = new Set<Promise<unknown>>();

export function track(work: Promise<unknown>): void {
  const settled = work.catch(() => undefined).finally(() => pending.delete(settled));
  pending.add(settled);
}

export async function backgroundIdle(): Promise<void> {
  while (pending.size) await Promise.all([...pending]);
}
