/**
 * Slows repeated requests. The count lives in this server instance's memory, so it blunts bursts
 * but is not a global quota; the database limits on invitations are the durable ones.
 */
export function createLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return function allow(key: string, now = Date.now()) {
    const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
    const ok = recent.length < max;
    if (ok) recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, list] of hits) if (list.every((at) => now - at >= windowMs)) hits.delete(k);
    return ok;
  };
}
