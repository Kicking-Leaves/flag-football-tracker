import { describe, expect, it } from "vitest";
import { deviceKind, ignorableError, normalizeRoute, routeFeature, routeIds } from "../activity";
import { errorHealth, percentChange, scannerHealth, worstHealth } from "../service-stats";

const T = "11111111-2222-3333-4444-555555555555";
const G = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("normalizeRoute", () => {
  it("replaces ids and drops query and trailing slash", () => {
    expect(normalizeRoute(`/teams/${T}/games/${G}/film/watch/?play=3`)).toBe("/teams/:id/games/:id/film/watch");
    expect(normalizeRoute("/")).toBe("/");
    expect(normalizeRoute(`/teams/${T}/games/new`)).toBe("/teams/:id/games/new");
  });
});

describe("routeIds", () => {
  it("finds the team and game", () => {
    expect(routeIds(`/teams/${T}/games/${G}/stats`)).toEqual({ teamId: T, gameId: G });
    expect(routeIds(`/teams/${T}/games/new`)).toEqual({ teamId: T, gameId: null });
    expect(routeIds("/admin")).toEqual({ teamId: null, gameId: null });
  });
});

describe("routeFeature", () => {
  it("names each part of the app", () => {
    expect(routeFeature("/")).toBe("Home");
    expect(routeFeature("/teams/:id/games/:id")).toBe("Live scoring");
    expect(routeFeature("/teams/:id/games/:id/film/watch")).toBe("Film review");
    expect(routeFeature("/teams/:id/games/:id/film")).toBe("Film setup");
    expect(routeFeature("/teams/:id/seasons/:id")).toBe("Season page");
    expect(routeFeature("/teams/:id/seasons/:id/stats")).toBe("Season stats");
    expect(routeFeature("/admin/service")).toBe("Service dashboard");
    expect(routeFeature("/admin/feedback")).toBe("Site admin");
    expect(routeFeature("/somewhere")).toBe("Other");
  });
});

describe("deviceKind", () => {
  it("tells phones, tablets and computers apart", () => {
    expect(deviceKind("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148", 390, 5)).toBe("phone");
    expect(deviceKind("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari", 412, 5)).toBe("phone");
    expect(deviceKind("Mozilla/5.0 (Linux; Android 14; SM-X710) Safari", 800, 5)).toBe("tablet");
    expect(deviceKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari", 820, 5)).toBe("tablet");
    expect(deviceKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari", 1080, 0)).toBe("desktop");
    expect(deviceKind("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome", 1080, 0)).toBe("desktop");
  });
});

describe("ignorableError", () => {
  it("skips noise", () => {
    expect(ignorableError("Script error.")).toBe(true);
    expect(ignorableError("ResizeObserver loop completed with undelivered notifications.")).toBe(true);
    expect(ignorableError("TypeError: Failed to fetch")).toBe(true);
    expect(ignorableError("Cannot read properties of undefined (reading 'id')")).toBe(false);
  });
});

describe("health", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  it("rates the film scanner by its last check", () => {
    expect(scannerHealth("2026-12-03T11:45:00Z", 1, now)).toBe("good");
    expect(scannerHealth("2026-12-03T11:00:00Z", 1, now)).toBe("warning");
    expect(scannerHealth("2026-12-03T09:00:00Z", 1, now)).toBe("critical");
    expect(scannerHealth(null, 0, now)).toBe("good");
  });
  it("rates errors and combines levels", () => {
    expect(errorHealth(0)).toBe("good");
    expect(errorHealth(5)).toBe("warning");
    expect(errorHealth(30)).toBe("critical");
    expect(worstHealth(["good", "warning"])).toBe("warning");
    expect(worstHealth(["good", "critical", "warning"])).toBe("critical");
  });
  it("computes percent change", () => {
    expect(percentChange(15, 10)).toBe(50);
    expect(percentChange(5, 10)).toBe(-50);
    expect(percentChange(5, 0)).toBeNull();
  });
});
