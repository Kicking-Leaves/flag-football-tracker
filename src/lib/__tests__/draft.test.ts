import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readDraft, situationStamp, writeDraft } from "@/lib/draft";

describe("drafts kept on the device", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const at = { plays: [1, 2], possession: "team", lineOfScrimmage: 14, yardsToGo: 6 };

  it("comes back for the same moment of the game", () => {
    writeDraft("k", situationStamp(at), { yards: 7 });
    expect(readDraft("k", situationStamp(at))).toEqual({ yards: 7 });
  });

  it("doesn't come back once the game has moved on", () => {
    writeDraft("k", situationStamp(at), { yards: 7 });
    expect(readDraft("k", situationStamp({ ...at, plays: [1, 2, 3] }))).toBeNull();
    expect(readDraft("k", situationStamp({ ...at, possession: "opponent" }))).toBeNull();
  });

  it("doesn't come back the next day", () => {
    vi.useFakeTimers();
    writeDraft("k", "s", 1);
    vi.advanceTimersByTime(13 * 60 * 60 * 1000);
    expect(readDraft("k", "s")).toBeNull();
  });

  it("copes without storage", () => {
    vi.stubGlobal("window", {});
    expect(() => writeDraft("k", "s", 1)).not.toThrow();
    expect(readDraft("k", "s")).toBeNull();
  });
});
