import { describe, expect, it } from "vitest";
import { gameDateFromInput, localDateInput } from "../dates";

describe("game dates", () => {
  it("uses the local day, not the UTC one", () => {
    // 9pm local on Dec 5 is already Dec 6 in UTC west of Greenwich.
    expect(localDateInput(new Date(2026, 11, 5, 21, 30))).toBe("2026-12-05");
    expect(localDateInput(new Date(2026, 0, 9, 0, 5))).toBe("2026-01-09");
  });
  it("round-trips a date input through the stored timestamp", () => {
    expect(localDateInput(new Date(gameDateFromInput("2026-12-05")))).toBe("2026-12-05");
  });
});
