import { describe, it, expect } from "vitest";
import {
  parseRecurrence,
  computeNextDueDate,
  computeFirstOccurrence,
  formatRecurrenceLabel,
  alignDueDateToRecurrence,
  orderedWeekdays,
  nextOccurrenceFrom,
  withRecurrenceAnchor,
} from "../recurrence";

describe("parseRecurrence", () => {
  it("parses DAILY", () => {
    expect(parseRecurrence("DAILY")).toEqual({ type: "DAILY", interval: 1 });
  });

  it("parses WEEKLY with days", () => {
    expect(parseRecurrence("WEEKLY:1,3,5")).toEqual({
      type: "WEEKLY",
      interval: 1,
      days: [1, 3, 5],
    });
  });

  it("parses MONTHLY", () => {
    expect(parseRecurrence("MONTHLY")).toEqual({ type: "MONTHLY", interval: 1 });
  });

  it("parses YEARLY", () => {
    expect(parseRecurrence("YEARLY")).toEqual({ type: "YEARLY", interval: 1 });
  });

  it("deduplicates WEEKLY days", () => {
    expect(parseRecurrence("WEEKLY:1,1,3")).toEqual({
      type: "WEEKLY",
      interval: 1,
      days: [1, 3],
    });
  });

  it("returns null for invalid input", () => {
    expect(parseRecurrence("INVALID")).toBeNull();
    expect(parseRecurrence("")).toBeNull();
    expect(parseRecurrence("WEEKLY:")).toBeNull();
    expect(parseRecurrence("WEEKLY:8")).toBeNull();
  });

  it("parses DAILY with interval", () => {
    expect(parseRecurrence("DAILY:3")).toEqual({ type: "DAILY", interval: 3 });
  });

  it("parses DAILY without interval as interval 1", () => {
    expect(parseRecurrence("DAILY")).toEqual({ type: "DAILY", interval: 1 });
  });

  it("parses WEEKLY with interval", () => {
    expect(parseRecurrence("WEEKLY:2:1,3,5")).toEqual({
      type: "WEEKLY",
      interval: 2,
      days: [1, 3, 5],
    });
  });

  it("parses WEEKLY without interval as interval 1", () => {
    expect(parseRecurrence("WEEKLY:1,3,5")).toEqual({
      type: "WEEKLY",
      interval: 1,
      days: [1, 3, 5],
    });
  });

  it("parses MONTHLY with interval", () => {
    expect(parseRecurrence("MONTHLY:4")).toEqual({ type: "MONTHLY", interval: 4 });
  });

  it("parses MONTHLY without interval as interval 1", () => {
    expect(parseRecurrence("MONTHLY")).toEqual({ type: "MONTHLY", interval: 1 });
  });

  it("parses MONTHLY_LAST with interval", () => {
    expect(parseRecurrence("MONTHLY_LAST:2")).toEqual({ type: "MONTHLY_LAST", interval: 2 });
  });

  it("parses YEARLY with interval", () => {
    expect(parseRecurrence("YEARLY:2")).toEqual({ type: "YEARLY", interval: 2 });
  });

  it("rejects interval 0", () => {
    expect(parseRecurrence("DAILY:0")).toBeNull();
  });

  it("rejects negative interval", () => {
    expect(parseRecurrence("DAILY:-1")).toBeNull();
  });

  it("rejects non-numeric interval", () => {
    expect(parseRecurrence("DAILY:abc")).toBeNull();
  });
});

describe("computeNextDueDate", () => {
  it("DAILY: advances by 1 day", () => {
    expect(computeNextDueDate("DAILY", "2026-03-04")).toBe("2026-03-05");
  });

  it("DAILY: preserves time component", () => {
    expect(computeNextDueDate("DAILY", "2026-03-04T14:00")).toBe("2026-03-05T14:00");
  });

  it("WEEKLY: advances to next matching day", () => {
    // 2026-03-04 is Wednesday (day 3). WEEKLY:1,5 = Mon, Fri.
    // Next matching day: Friday 2026-03-06
    expect(computeNextDueDate("WEEKLY:1,5", "2026-03-04")).toBe("2026-03-06");
  });

  it("WEEKLY: wraps to next week if no more days this week", () => {
    // 2026-03-06 is Friday (day 5). WEEKLY:1,5 = Mon, Fri.
    // Next matching day: Monday 2026-03-09
    expect(computeNextDueDate("WEEKLY:1,5", "2026-03-06")).toBe("2026-03-09");
  });

  it("WEEKLY: preserves time component", () => {
    expect(computeNextDueDate("WEEKLY:1,5", "2026-03-04T14:00")).toBe("2026-03-06T14:00");
  });

  it("WEEKLY: single day wraps to same day next week", () => {
    // 2026-03-04 is Wednesday (day 3). WEEKLY:3.
    // Next: Wednesday 2026-03-11
    expect(computeNextDueDate("WEEKLY:3", "2026-03-04")).toBe("2026-03-11");
  });

  it("MONTHLY: advances by 1 month", () => {
    expect(computeNextDueDate("MONTHLY", "2026-03-15")).toBe("2026-04-15");
  });

  it("MONTHLY: handles month-end overflow (Jan 31 → Feb 28)", () => {
    expect(computeNextDueDate("MONTHLY", "2026-01-31")).toBe("2026-02-28");
  });

  it("YEARLY: advances by 1 year", () => {
    expect(computeNextDueDate("YEARLY", "2026-03-04")).toBe("2027-03-04");
  });

  it("YEARLY: handles leap year (Feb 29 → Feb 28)", () => {
    expect(computeNextDueDate("YEARLY", "2024-02-29")).toBe("2025-02-28");
  });

  it("returns null for invalid recurrence", () => {
    expect(computeNextDueDate("INVALID", "2026-03-04")).toBeNull();
  });

  it("returns null when dueDate is null-ish", () => {
    expect(computeNextDueDate("DAILY", "")).toBeNull();
  });

  it("DAILY:3 advances by 3 days", () => {
    expect(computeNextDueDate("DAILY:3", "2026-03-04")).toBe("2026-03-07");
  });

  it("DAILY:3 preserves time component", () => {
    expect(computeNextDueDate("DAILY:3", "2026-03-04T14:00")).toBe("2026-03-07T14:00");
  });

  it("WEEKLY:2 advances to next matching day this week first", () => {
    // 2026-03-04 is Wednesday (day 3). WEEKLY:2:1,5 = every 2 weeks Mon, Fri.
    // Still within the same week cycle: next is Friday 2026-03-06
    expect(computeNextDueDate("WEEKLY:2:1,5", "2026-03-04")).toBe("2026-03-06");
  });

  it("WEEKLY:2 skips extra week when wrapping", () => {
    // 2026-03-06 is Friday (day 5). WEEKLY:2:1,5.
    // No more days this week. Next cycle = skip 1 extra week.
    // Next Monday: 2026-03-06 + (7 - 5 + 1) = +3 days = Mon Mar 9 (that's interval=1)
    // With interval=2: +3 + 7 = +10 days = Mon Mar 16
    expect(computeNextDueDate("WEEKLY:2:1,5", "2026-03-06")).toBe("2026-03-16");
  });

  it("WEEKLY:3 single day skips 2 extra weeks", () => {
    // 2026-03-04 is Wednesday (day 3). WEEKLY:3:3.
    // Next Wednesday with interval=1 would be 2026-03-11.
    // With interval=3: 2026-03-11 + 14 days = 2026-03-25
    expect(computeNextDueDate("WEEKLY:3:3", "2026-03-04")).toBe("2026-03-25");
  });

  it("MONTHLY:4 advances by 4 months", () => {
    expect(computeNextDueDate("MONTHLY:4", "2026-03-15")).toBe("2026-07-15");
  });

  it("MONTHLY_LAST:2 advances by 2 months to last day", () => {
    expect(computeNextDueDate("MONTHLY_LAST:2", "2026-03-31")).toBe("2026-05-31");
  });

  it("YEARLY:2 advances by 2 years", () => {
    expect(computeNextDueDate("YEARLY:2", "2026-03-04")).toBe("2028-03-04");
  });
});

describe("computeFirstOccurrence", () => {
  it("DAILY: returns today", () => {
    // 2026-03-08
    expect(computeFirstOccurrence("DAILY", "2026-03-08")).toBe("2026-03-08");
  });

  it("WEEKLY: returns today if today matches a selected day", () => {
    // Sunday = day 0
    expect(computeFirstOccurrence("WEEKLY:0", "2026-03-08")).toBe("2026-03-08");
  });

  it("WEEKLY: returns next matching day this week", () => {
    // Monday = day 1
    // Wednesday is day 3, 2 days ahead
    expect(computeFirstOccurrence("WEEKLY:3,5", "2026-03-09")).toBe("2026-03-11");
  });

  it("WEEKLY: wraps to next week if no remaining days", () => {
    // Friday = day 5
    // Only Monday (day 1) selected, next Monday is 2026-03-16
    expect(computeFirstOccurrence("WEEKLY:1", "2026-03-13")).toBe("2026-03-16");
  });

  it("MONTHLY: returns today", () => {
    expect(computeFirstOccurrence("MONTHLY", "2026-03-15")).toBe("2026-03-15");
  });

  it("MONTHLY_LAST: returns last day of current month", () => {
    // Feb 15
    expect(computeFirstOccurrence("MONTHLY_LAST", "2026-02-15")).toBe("2026-02-28");
  });

  it("MONTHLY_LAST: returns today if today is the last day", () => {
    // Feb 28 (last day)
    expect(computeFirstOccurrence("MONTHLY_LAST", "2026-02-28")).toBe("2026-02-28");
  });

  it("YEARLY: returns today", () => {
    expect(computeFirstOccurrence("YEARLY", "2026-06-01")).toBe("2026-06-01");
  });

  it("returns null for invalid recurrence", () => {
    expect(computeFirstOccurrence("INVALID", "2026-03-08")).toBeNull();
  });

  it("DAILY:3 still returns today", () => {
    expect(computeFirstOccurrence("DAILY:3", "2026-03-08")).toBe("2026-03-08");
  });

  it("WEEKLY:2 still returns next matching day from today", () => {
    // Monday = day 1
    expect(computeFirstOccurrence("WEEKLY:2:3,5", "2026-03-09")).toBe("2026-03-11");
  });

  it("MONTHLY:4 still returns today", () => {
    expect(computeFirstOccurrence("MONTHLY:4", "2026-03-15")).toBe("2026-03-15");
  });

  it("YEARLY:2 still returns today", () => {
    expect(computeFirstOccurrence("YEARLY:2", "2026-06-01")).toBe("2026-06-01");
  });
});

describe("formatRecurrenceLabel", () => {
  const labels = {
    everyDay: "Every day",
    everyNDays: (n: number) => `Every ${n} days`,
    everyNWeeks: (n: number) => `Every ${n} weeks`,
    everyMonth: "Every month",
    everyNMonths: (n: number) => `Every ${n} months`,
    everyLastDay: "Last day of month",
    everyYear: "Every year",
    everyNYears: (n: number) => `Every ${n} years`,
    daysShort: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"],
  };

  it("returns null for null recurrence", () => {
    expect(formatRecurrenceLabel(null, labels)).toBeNull();
  });

  it("returns null for invalid recurrence", () => {
    expect(formatRecurrenceLabel("INVALID", labels)).toBeNull();
  });

  it("formats DAILY", () => {
    expect(formatRecurrenceLabel("DAILY", labels)).toBe("Every day");
  });

  it("formats DAILY:3", () => {
    expect(formatRecurrenceLabel("DAILY:3", labels)).toBe("Every 3 days");
  });

  it("formats WEEKLY with single day", () => {
    expect(formatRecurrenceLabel("WEEKLY:1", labels)).toBe("Mo");
  });

  it("formats WEEKLY with multiple days", () => {
    expect(formatRecurrenceLabel("WEEKLY:1,3,5", labels)).toBe("Mo, We, Fr");
  });

  it("formats WEEKLY with all 7 days as every day", () => {
    expect(formatRecurrenceLabel("WEEKLY:0,1,2,3,4,5,6", labels)).toBe("Every day");
  });

  it("formats WEEKLY:2 with interval", () => {
    expect(formatRecurrenceLabel("WEEKLY:2:1,5", labels)).toBe("Every 2 weeks: Mo, Fr");
  });

  it("formats MONTHLY", () => {
    expect(formatRecurrenceLabel("MONTHLY", labels)).toBe("Every month");
  });

  it("formats MONTHLY:4", () => {
    expect(formatRecurrenceLabel("MONTHLY:4", labels)).toBe("Every 4 months");
  });

  it("formats MONTHLY_LAST", () => {
    expect(formatRecurrenceLabel("MONTHLY_LAST", labels)).toBe("Last day of month");
  });

  it("formats MONTHLY_LAST:2", () => {
    expect(formatRecurrenceLabel("MONTHLY_LAST:2", labels)).toBe(
      "Every 2 months, last day of month",
    );
  });

  it("formats MONTHLY_LAST:2 keeping capitalized nouns (German)", () => {
    const german = {
      ...labels,
      everyNMonths: (n: number) => `Alle ${n} Monate`,
      everyLastDay: "Letzter Tag im Monat",
    };
    expect(formatRecurrenceLabel("MONTHLY_LAST:2", german)).toBe(
      "Alle 2 Monate, letzter Tag im Monat",
    );
  });

  it("formats YEARLY", () => {
    expect(formatRecurrenceLabel("YEARLY", labels)).toBe("Every year");
  });

  it("formats YEARLY:2", () => {
    expect(formatRecurrenceLabel("YEARLY:2", labels)).toBe("Every 2 years");
  });
});

describe("alignDueDateToRecurrence", () => {
  const today = "2026-10-15"; // Thursday

  it("bez termínu vezme nejbližší zvolený den od dneška", () => {
    expect(
      alignDueDateToRecurrence("WEEKLY:1", { dueDate: null, dueDateEnd: null }, today),
    ).toEqual({ dueDate: "2026-10-19", dueDateEnd: null });
    expect(
      alignDueDateToRecurrence("WEEKLY:4", { dueDate: null, dueDateEnd: null }, today),
    ).toEqual({ dueDate: "2026-10-15", dueDateEnd: null });
  });

  it("posune termín na zvolený den a zachová čas", () => {
    expect(
      alignDueDateToRecurrence(
        "WEEKLY:1",
        { dueDate: "2026-10-15T09:30", dueDateEnd: null },
        today,
      ),
    ).toEqual({ dueDate: "2026-10-19T09:30", dueDateEnd: null });
  });

  it("budoucí termín bere jako začátek, nepřeskočí ho na tento týden", () => {
    expect(
      alignDueDateToRecurrence("WEEKLY:1", { dueDate: "2026-11-04", dueDateEnd: null }, today),
    ).toEqual({ dueDate: "2026-11-09", dueDateEnd: null }); // 4. 11. is a Wednesday
    expect(
      alignDueDateToRecurrence("MONTHLY", { dueDate: "2026-10-20", dueDateEnd: null }, today),
    ).toEqual({ dueDate: "2026-10-20", dueDateEnd: null });
  });

  it("prošlý termín nahradí nejbližším výskytem od dneška", () => {
    expect(
      alignDueDateToRecurrence(
        "WEEKLY:1,4",
        { dueDate: "2026-10-01T08:00", dueDateEnd: null },
        today,
      ),
    ).toEqual({ dueDate: "2026-10-15T08:00", dueDateEnd: null });
  });

  it("při úpravě dnů existujícího opakování počítá od dneška", () => {
    // Mondays first moved the task to Monday; adding Thursday should bring it to today
    expect(
      alignDueDateToRecurrence(
        "WEEKLY:1,4",
        { dueDate: "2026-10-19T09:30", dueDateEnd: null },
        today,
        { fromToday: true },
      ),
    ).toEqual({ dueDate: "2026-10-15T09:30", dueDateEnd: null });
  });

  it("posune i konec rozsahu o stejný počet dní", () => {
    expect(
      alignDueDateToRecurrence(
        "WEEKLY:1",
        { dueDate: "2026-10-15T10:00", dueDateEnd: "2026-10-15T12:00" },
        today,
      ),
    ).toEqual({ dueDate: "2026-10-19T10:00", dueDateEnd: "2026-10-19T12:00" });
  });
});

describe("orderedWeekdays", () => {
  it("týden od neděle nebo od pondělí", () => {
    expect(orderedWeekdays()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(orderedWeekdays(1)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("v popisku řadí dny podle začátku týdne", () => {
    const labels = {
      everyDay: "Denně",
      everyNDays: (n: number) => `Každé ${n} dny`,
      everyNWeeks: (n: number) => `Každé ${n} týdny`,
      everyMonth: "Každý měsíc",
      everyNMonths: (n: number) => `Každé ${n} měsíce`,
      everyLastDay: "Poslední den v měsíci",
      everyYear: "Každý rok",
      everyNYears: (n: number) => `Každé ${n} roky`,
      daysShort: ["Ne", "Po", "Út", "St", "Čt", "Pá", "So"],
    };
    expect(formatRecurrenceLabel("WEEKLY:0,1", labels)).toBe("Ne, Po");
    expect(formatRecurrenceLabel("WEEKLY:0,1", { ...labels, weekStartsOn: 1 })).toBe("Po, Ne");
  });
});

describe("nextOccurrenceFrom", () => {
  const today = "2026-10-15"; // Thursday

  it("splněno včas posune o jeden výskyt", () => {
    expect(nextOccurrenceFrom("WEEKLY:4", "2026-10-15T09:00", today)).toBe("2026-10-22T09:00");
  });

  it("splněno se zpožděním do týdne vezme další výskyt od původního termínu", () => {
    expect(nextOccurrenceFrom("WEEKLY:4", "2026-10-08", today)).toBe("2026-10-22");
    expect(nextOccurrenceFrom("WEEKLY:4", "2026-10-09", "2026-10-13")).toBe("2026-10-15");
  });

  it("přeskočí všechny prošlé výskyty a dnešek", () => {
    expect(nextOccurrenceFrom("WEEKLY:4", "2026-09-17", today)).toBe("2026-10-22");
    expect(nextOccurrenceFrom("DAILY", "2026-10-01T07:00", today)).toBe("2026-10-16T07:00");
    expect(nextOccurrenceFrom("MONTHLY", "2026-06-20", today)).toBe("2026-10-20");
  });

  it("s includeToday může vyjít i dnešek (zmeškaný výskyt)", () => {
    expect(nextOccurrenceFrom("WEEKLY:1,4", "2026-10-12", today, { includeToday: true })).toBe(
      "2026-10-15",
    );
    expect(nextOccurrenceFrom("WEEKLY:4", "2026-10-08", "2026-10-09", { includeToday: true })).toBe(
      "2026-10-15",
    );
  });
});

/** Several consecutive occurrences, each computed from the previous one (as completing does). */
function series(recurrence: string, start: string, count: number): string[] {
  const dates: string[] = [];
  let current = start;
  for (let i = 0; i < count; i++) {
    current = computeNextDueDate(recurrence, current)!;
    dates.push(current);
  }
  return dates;
}

describe("kotva dne u měsíčního a ročního opakování", () => {
  it("MONTHLY:1:31 se po kratším měsíci vrací na 31.", () => {
    expect(series("MONTHLY:1:31", "2026-01-31", 5)).toEqual([
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
      "2026-06-30",
    ]);
  });

  it("MONTHLY:1:30 zůstává na 30. (ne poslední den měsíce)", () => {
    expect(series("MONTHLY:1:30", "2026-01-30", 3)).toEqual([
      "2026-02-28",
      "2026-03-30",
      "2026-04-30",
    ]);
  });

  it("MONTHLY:2:31 drží kotvu i s intervalem a časem", () => {
    expect(series("MONTHLY:2:31", "2026-12-31T09:00", 3)).toEqual([
      "2027-02-28T09:00",
      "2027-04-30T09:00",
      "2027-06-30T09:00",
    ]);
  });

  it("YEARLY:1:29 se v přestupném roce vrací na 29. února", () => {
    expect(series("YEARLY:1:29", "2024-02-29", 5)).toEqual([
      "2025-02-28",
      "2026-02-28",
      "2027-02-28",
      "2028-02-29",
      "2029-02-28",
    ]);
  });

  it("kotva přestane platit, když uživatel termín přesune na jiný den", () => {
    expect(series("MONTHLY:1:31", "2026-01-15", 2)).toEqual(["2026-02-15", "2026-03-15"]);
  });

  it("bez kotvy se den po zkrácení neobnoví (původní den není znám)", () => {
    expect(series("MONTHLY", "2026-01-31", 2)).toEqual(["2026-02-28", "2026-03-28"]);
  });

  it("nextOccurrenceFrom drží původní den přes přeskočené výskyty i bez kotvy", () => {
    expect(nextOccurrenceFrom("MONTHLY", "2026-01-31", "2026-03-05")).toBe("2026-03-31");
    expect(nextOccurrenceFrom("YEARLY", "2024-02-29", "2027-06-01")).toBe("2028-02-29");
  });

  it("parseRecurrence přijme kotvu a odmítne neplatnou", () => {
    expect(parseRecurrence("MONTHLY:1:31")).toEqual({
      type: "MONTHLY",
      interval: 1,
      anchorDay: 31,
    });
    expect(parseRecurrence("YEARLY:2:29")).toEqual({ type: "YEARLY", interval: 2, anchorDay: 29 });
    expect(parseRecurrence("MONTHLY:1:32")).toBeNull();
    expect(parseRecurrence("MONTHLY:1:0")).toBeNull();
    expect(parseRecurrence("MONTHLY:1:31:5")).toBeNull();
  });

  it("withRecurrenceAnchor přidá kotvu jen tam, kde hrozí zkrácení", () => {
    expect(withRecurrenceAnchor("MONTHLY", "2026-01-31")).toBe("MONTHLY:1:31");
    expect(withRecurrenceAnchor("MONTHLY:3", "2026-01-29T08:00")).toBe("MONTHLY:3:29");
    expect(withRecurrenceAnchor("MONTHLY", "2026-01-28")).toBe("MONTHLY");
    expect(withRecurrenceAnchor("MONTHLY:1:31", "2026-01-15")).toBe("MONTHLY");
    expect(withRecurrenceAnchor("MONTHLY:2:31", "2026-01-15")).toBe("MONTHLY:2");
    expect(withRecurrenceAnchor("YEARLY", "2024-02-29")).toBe("YEARLY:1:29");
    expect(withRecurrenceAnchor("YEARLY", "2026-03-31")).toBe("YEARLY");
    expect(withRecurrenceAnchor("MONTHLY", null)).toBe("MONTHLY");
    expect(withRecurrenceAnchor("WEEKLY:1,3", "2026-01-31")).toBe("WEEKLY:1,3");
    expect(withRecurrenceAnchor("MONTHLY_LAST", "2026-01-31")).toBe("MONTHLY_LAST");
  });

  it("formatRecurrenceLabel kotvu nezobrazuje", () => {
    const labels = {
      everyDay: "Každý den",
      everyNDays: (n: number) => `Každé ${n} dny`,
      everyNWeeks: (n: number) => `Každé ${n} týdny`,
      everyMonth: "Každý měsíc",
      everyNMonths: (n: number) => `Každé ${n} měsíce`,
      everyLastDay: "Poslední den v měsíci",
      everyYear: "Každý rok",
      everyNYears: (n: number) => `Každé ${n} roky`,
      daysShort: ["Ne", "Po", "Út", "St", "Čt", "Pá", "So"],
    };
    expect(formatRecurrenceLabel("MONTHLY:1:31", labels)).toBe("Každý měsíc");
    expect(formatRecurrenceLabel("YEARLY:2:29", labels)).toBe("Každé 2 roky");
  });
});

describe("vícetýdenní opakování – týden začíná pondělím (jako RRULE WKST=MO)", () => {
  it("WEEKLY:2:0,1 páruje pondělí s nedělí téhož týdne", () => {
    // 2026-03-09 je pondělí
    expect(series("WEEKLY:2:0,1", "2026-03-09", 4)).toEqual([
      "2026-03-15", // neděle téhož týdne
      "2026-03-23", // pondělí ob týden
      "2026-03-29",
      "2026-04-06",
    ]);
  });

  it("WEEKLY:2:0 z neděle skočí o 14 dní", () => {
    expect(series("WEEKLY:2:0", "2026-03-15", 2)).toEqual(["2026-03-29", "2026-04-12"]);
  });

  it("WEEKLY:3:6,0 drží sobotu a neděli v jednom týdnu", () => {
    // 2026-03-14 je sobota
    expect(series("WEEKLY:3:6,0", "2026-03-14", 3)).toEqual([
      "2026-03-15",
      "2026-04-04",
      "2026-04-05",
    ]);
  });

  it("týdenní opakování bez intervalu se nemění", () => {
    expect(series("WEEKLY:0,1", "2026-03-09", 3)).toEqual([
      "2026-03-15",
      "2026-03-16",
      "2026-03-22",
    ]);
  });
});
