import { describe, it, expect } from "vitest";
import {
  addCalendarDays,
  calendarDaysBetween,
  isRangeReversed,
  moveRangeEnd,
  shiftRangeEnd,
} from "../task-date-range";

describe("task-date-range", () => {
  it("počítá kalendářní dny bez ohledu na čas", () => {
    expect(calendarDaysBetween("2026-12-23T23:00", "2026-12-24T01:00")).toBe(1);
    expect(calendarDaysBetween("2026-12-23", "2026-12-23T10:00")).toBe(0);
    expect(calendarDaysBetween("2026-03-01", "2026-02-27")).toBe(-2);
  });

  it("přičítá dny přes hranice měsíce, roku i změnu času a zachová čas", () => {
    expect(addCalendarDays("2026-12-31T09:30", 1)).toBe("2027-01-01T09:30");
    expect(addCalendarDays("2028-02-28", 2)).toBe("2028-03-01");
    expect(addCalendarDays("2026-03-28T02:30", 1)).toBe("2026-03-29T02:30");
    expect(addCalendarDays("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("konec rozsahu posune o stejný počet dní jako začátek", () => {
    expect(shiftRangeEnd("2026-12-23T09:00", "2026-12-23T10:00", "2026-12-24T09:00")).toBe(
      "2026-12-24T10:00",
    );
    expect(shiftRangeEnd("2026-12-23", "2026-12-25", "2026-12-30")).toBe("2027-01-01");
  });

  it("pozná konec před začátkem", () => {
    expect(isRangeReversed("2026-12-23", "2026-12-22")).toBe(true);
    expect(isRangeReversed("2026-12-23T11:00", "2026-12-23T10:00")).toBe(true);
    expect(isRangeReversed("2026-12-23T11:00", "2026-12-23T11:00")).toBe(false);
    // A date-only end lasts the whole day, a date-only start begins at midnight
    expect(isRangeReversed("2026-12-23T11:00", "2026-12-23")).toBe(false);
    expect(isRangeReversed("2026-12-23", "2026-12-23T01:00")).toBe(false);
  });

  it("při přesunu začátku zachová délku rozsahu", () => {
    expect(moveRangeEnd("2026-12-23T09:00", "2026-12-23T10:30", "2026-12-23T23:00")).toBe(
      "2026-12-24T00:30",
    );
    expect(moveRangeEnd("2026-12-20", "2026-12-22", "2026-12-28")).toBe("2026-12-30");
    expect(moveRangeEnd("2026-12-20", "2026-12-22T12:00", "2026-12-28")).toBe("2026-12-30T12:00");
  });

  it("vrátí null, když rozumný konec nezbývá", () => {
    expect(moveRangeEnd(null, "2026-12-22", "2026-12-28")).toBeNull();
    expect(moveRangeEnd("2026-12-23", "2026-12-20", "2026-12-28")).toBeNull();
    // Start gains a time later than the end's time on the same day
    expect(moveRangeEnd("2026-12-23", "2026-12-23T01:00", "2026-12-23T09:00")).toBeNull();
  });
});
