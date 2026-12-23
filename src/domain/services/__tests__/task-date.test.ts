import { describe, it, expect } from "vitest";
import { dayBefore, isDateOnlyString, isRealCalendarDate, isTaskDateString } from "../task-date";
import { localToday } from "../task-notifications";

describe("task-date", () => {
  it("isRealCalendarDate zná délky měsíců a přestupné roky", () => {
    expect(isRealCalendarDate(2026, 2, 28)).toBe(true);
    expect(isRealCalendarDate(2026, 2, 29)).toBe(false);
    expect(isRealCalendarDate(2028, 2, 29)).toBe(true);
    expect(isRealCalendarDate(2026, 4, 31)).toBe(false);
    expect(isRealCalendarDate(2026, 13, 1)).toBe(false);
    expect(isRealCalendarDate(2026, 0, 1)).toBe(false);
    expect(isRealCalendarDate(2026, 1, 0)).toBe(false);
  });

  it("isDateOnlyString vyžaduje přesně YYYY-MM-DD", () => {
    expect(isDateOnlyString("2026-12-23")).toBe(true);
    expect(isDateOnlyString("2026-12-23T09:00")).toBe(false);
    expect(isDateOnlyString("2026-2-3")).toBe(false);
    expect(isDateOnlyString("2026-02-31")).toBe(false);
  });

  it("isTaskDateString přijme datum i datum s časem", () => {
    expect(isTaskDateString("2026-12-23")).toBe(true);
    expect(isTaskDateString("2026-12-23T09:00")).toBe(true);
    expect(isTaskDateString("2026-12-23T23:59:59")).toBe(true);
    expect(isTaskDateString("2026-12-23T24:00")).toBe(false);
    expect(isTaskDateString("2026-12-23T9:00")).toBe(false);
    expect(isTaskDateString("2026-12-23T09:00T10:00")).toBe(false);
    expect(isTaskDateString("2026-99-99garbage")).toBe(false);
  });

  it("dayBefore přechází přes hranice měsíce a roku", () => {
    expect(dayBefore("2026-03-10")).toBe("2026-03-09");
    expect(dayBefore("2026-03-01T08:00")).toBe("2026-02-28");
    expect(dayBefore("2028-03-01")).toBe("2028-02-29");
    expect(dayBefore("2026-01-01")).toBe("2025-12-31");
  });
});

describe("localToday", () => {
  // 23:30 UTC 5. 3. = 00:30 6. 3. v Praze, 18:30 5. 3. v New Yorku
  const now = new Date("2026-03-05T23:30:00Z");

  it("vrací datum v časovém pásmu uživatele, ne v UTC", () => {
    expect(localToday("Europe/Prague", now)).toBe("2026-03-06");
    expect(localToday("America/New_York", now)).toBe("2026-03-05");
    expect(localToday("Pacific/Auckland", now)).toBe("2026-03-06");
  });

  it("bez pásma nebo s neplatným použije výchozí (Europe/Prague)", () => {
    expect(localToday(null, now)).toBe("2026-03-06");
    expect(localToday(undefined, now)).toBe("2026-03-06");
    expect(localToday("Mars/Olympus", now)).toBe("2026-03-06");
  });
});
