import { describe, it, expect } from "vitest";
import {
  addDaysNaive,
  dueDateEndFromCalendar,
  shiftNaive,
  taskCalendarRange,
  zonedToUtc,
} from "../calendar-time";

const tz = "Europe/Prague";

describe("naivní datum a čas", () => {
  it("posun přes půlnoc, měsíc a rok", () => {
    expect(shiftNaive("2026-12-31T23:30", 60)).toBe("2027-01-01T00:30");
    expect(addDaysNaive("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDaysNaive("2026-03-29", 1)).toBe("2026-03-30"); // the DST change doesn't matter
    expect(addDaysNaive("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("místní čas převede na okamžik i kolem změny času", () => {
    expect(zonedToUtc("2026-01-15T09:00", tz).toISOString()).toBe("2026-01-15T08:00:00.000Z");
    expect(zonedToUtc("2026-07-15T09:00", tz).toISOString()).toBe("2026-07-15T07:00:00.000Z");
    // The morning after the clocks went forward (29 Mar 2026)
    expect(zonedToUtc("2026-03-29T08:00", tz).toISOString()).toBe("2026-03-29T06:00:00.000Z");
    expect(zonedToUtc("2026-10-25T08:00", tz).toISOString()).toBe("2026-10-25T07:00:00.000Z");
    expect(zonedToUtc("2026-01-15T09:00", "America/New_York").toISOString()).toBe(
      "2026-01-15T14:00:00.000Z",
    );
  });
});

describe("taskCalendarRange", () => {
  it("úkol s časem bez konce trvá hodinu", () => {
    expect(taskCalendarRange("2026-05-10T23:30", null, tz)).toEqual({
      allDay: false,
      start: "2026-05-10T23:30",
      end: "2026-05-11T00:30",
    });
  });

  it("konec bez času u úkolu s časem znamená konec toho dne", () => {
    expect(taskCalendarRange("2026-05-10T09:00", "2026-05-12", tz).end).toBe("2026-05-12T23:59");
  });

  it("celodenní rozsah končí posledním dnem", () => {
    expect(taskCalendarRange("2026-05-10", "2026-05-12", tz)).toEqual({
      allDay: true,
      start: "2026-05-10",
      end: "2026-05-12",
    });
    expect(taskCalendarRange("2026-05-10", null, tz).end).toBe("2026-05-10");
  });

  it("konec před začátkem se nepoužije", () => {
    expect(taskCalendarRange("2026-05-10T09:00", "2026-05-10T08:00", tz).end).toBe(
      "2026-05-10T10:00",
    );
  });
});

describe("dueDateEndFromCalendar", () => {
  it("výchozí délka ani jednodenní celodenní událost nejsou výslovný konec", () => {
    expect(
      dueDateEndFromCalendar({ start: "2026-05-10T09:00", end: "2026-05-10T10:00" }, null, tz),
    ).toBeNull();
    expect(dueDateEndFromCalendar({ start: "2026-05-10", end: "2026-05-10" }, null, tz)).toBeNull();
    expect(dueDateEndFromCalendar({ start: "2026-05-10", end: null }, null, tz)).toBeNull();
  });

  it("jiný konec se uloží", () => {
    expect(
      dueDateEndFromCalendar({ start: "2026-05-10T09:00", end: "2026-05-10T12:00" }, null, tz),
    ).toBe("2026-05-10T12:00");
    expect(dueDateEndFromCalendar({ start: "2026-05-10", end: "2026-05-12" }, null, tz)).toBe(
      "2026-05-12",
    );
  });

  it("dokud se rozsah nezměnil, úkol si nechá svůj zápis konce", () => {
    const explicitHour = { dueDate: "2026-05-10T09:00", dueDateEnd: "2026-05-10T10:00" };
    expect(
      dueDateEndFromCalendar(
        { start: "2026-05-10T09:00", end: "2026-05-10T10:00" },
        explicitHour,
        tz,
      ),
    ).toBe("2026-05-10T10:00");

    const dateOnlyEnd = { dueDate: "2026-05-10T09:00", dueDateEnd: "2026-05-12" };
    expect(
      dueDateEndFromCalendar(
        { start: "2026-05-10T09:00", end: "2026-05-12T23:59" },
        dateOnlyEnd,
        tz,
      ),
    ).toBe("2026-05-12");
    // Moved in the calendar → the calendar's end wins
    expect(
      dueDateEndFromCalendar(
        { start: "2026-05-10T09:00", end: "2026-05-12T18:00" },
        dateOnlyEnd,
        tz,
      ),
    ).toBe("2026-05-12T18:00");
  });
});
