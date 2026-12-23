import { describe, expect, it } from "vitest";
import { fetchWithRetry, isTransientStatus } from "../film/retry";
// The worker's copy must behave the same.
import { fetchWithRetry as workerFetchWithRetry } from "../../../film-worker/src/lib.mjs";

const answer = (status: number) => new Response(null, { status });

for (const [name, run] of [
  ["app", fetchWithRetry],
  ["film worker", workerFetchWithRetry as typeof fetchWithRetry],
] as const) {
  describe(`starting a film job retries Google's transient errors (${name})`, () => {
    it("retries a 503 and succeeds", async () => {
      const replies = [503, 503, 200];
      const waited: number[] = [];
      const res = await run(async () => answer(replies.shift()!), { sleep: async (ms) => void waited.push(ms) });
      expect(res.status).toBe(200);
      expect(waited).toEqual([2000, 5000]);
    });

    it("gives up after three retries and returns the last answer", async () => {
      let calls = 0;
      const res = await run(async () => (calls++, answer(503)), { sleep: async () => {} });
      expect(res.status).toBe(503);
      expect(calls).toBe(4);
    });

    it("doesn't retry a real refusal", async () => {
      let calls = 0;
      const res = await run(async () => (calls++, answer(403)), { sleep: async () => {} });
      expect(res.status).toBe(403);
      expect(calls).toBe(1);
    });

    it("retries a network failure", async () => {
      let calls = 0;
      const res = await run(
        async () => {
          if (calls++ === 0) throw new Error("socket hang up");
          return answer(200);
        },
        { sleep: async () => {} },
      );
      expect(res.status).toBe(200);
    });
  });
}

it("treats 429 and 5xx as transient", () => {
  expect([429, 500, 503].every(isTransientStatus)).toBe(true);
  expect([400, 403, 404].some(isTransientStatus)).toBe(false);
});
