/** Google's "try again" answers: rate limits and server-side errors. */
export function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * Runs a request, retrying on Google's transient errors (429, 5xx) and on
 * network failures, after 2 s, 5 s and 15 s. Returns the last response either
 * way. Mirrors fetchWithRetry in film-worker/src/lib.mjs.
 */
export async function fetchWithRetry(
  doFetch: () => Promise<Response>,
  {
    waits = [2000, 5000, 15000],
    sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  }: { waits?: number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Response> {
  for (let i = 0; ; i++) {
    let res: Response;
    try {
      res = await doFetch();
    } catch (err) {
      if (i >= waits.length) throw err;
      await sleep(waits[i]);
      continue;
    }
    if (res.ok || !isTransientStatus(res.status) || i >= waits.length) return res;
    await sleep(waits[i]);
  }
}
