// Half-entered work on the live game screen, kept on the device so leaving
// the page by accident (an iPhone edge swipe, a reload, the browser closing)
// doesn't lose it. A draft only comes back for the same game situation it was
// started in, and not after a day.

const MAX_AGE_MS = 12 * 60 * 60 * 1000;

interface Stored<T> {
  stamp: string;
  savedAt: number;
  value: T;
}

export function readDraft<T>(key: string, stamp: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw) as Stored<T>;
    if (d.stamp !== stamp || Date.now() - d.savedAt > MAX_AGE_MS) return null;
    return d.value;
  } catch {
    return null;
  }
}

export function writeDraft<T>(key: string, stamp: string, value: T): void {
  try {
    const d: Stored<T> = { stamp, savedAt: Date.now(), value };
    window.localStorage.setItem(key, JSON.stringify(d));
  } catch {
    // Private mode or storage full: nothing to keep it in.
  }
}

export function clearDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // As above.
  }
}

/** Where the game stands: a draft from any other moment doesn't apply. */
export function situationStamp(s: {
  plays: unknown[];
  possession: string;
  lineOfScrimmage: number;
  yardsToGo: number;
}): string {
  return `${s.plays.length}|${s.possession}|${s.lineOfScrimmage}|${s.yardsToGo}`;
}
