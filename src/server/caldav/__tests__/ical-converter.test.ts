import { describe, it, expect } from "vitest";
import {
  taskToVevent,
  veventToTaskData,
  recurrenceToRrule,
  rruleToRecurrence,
  foldLine,
} from "../ical-converter";
import type { Task } from "@/domain/entities/task";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    userId: "user-1",
    listId: "list-1",
    locationId: null,
    locationRadius: null,
    title: "Test Task",
    notes: null,
    isCompleted: false,
    completedAt: null,
    dueDate: null,
    dueDateEnd: null,
    reminderAt: null,
    recurrence: null,
    deviceContext: null,
    blockedByTaskId: null,
    shareCompletionMode: null,
    shareCompletionAction: null,
    shareCompletionListId: null,
    forceCalendarSync: false,
    skipMissedRecurrence: false,
    sortOrder: 0,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("recurrenceToRrule", () => {
  it("converts DAILY", () => {
    expect(recurrenceToRrule("DAILY")).toBe("FREQ=DAILY");
  });
  it("converts WEEKLY with days", () => {
    expect(recurrenceToRrule("WEEKLY:1,3,5")).toBe("FREQ=WEEKLY;BYDAY=MO,WE,FR");
  });
  it("converts WEEKLY with Sunday", () => {
    expect(recurrenceToRrule("WEEKLY:0,6")).toBe("FREQ=WEEKLY;BYDAY=SU,SA");
  });
  it("converts MONTHLY", () => {
    expect(recurrenceToRrule("MONTHLY")).toBe("FREQ=MONTHLY");
  });
  it("converts YEARLY", () => {
    expect(recurrenceToRrule("YEARLY")).toBe("FREQ=YEARLY");
  });
  it("returns null for null", () => {
    expect(recurrenceToRrule(null)).toBeNull();
  });
});

describe("rruleToRecurrence", () => {
  it("converts FREQ=DAILY", () => {
    expect(rruleToRecurrence("FREQ=DAILY")).toBe("DAILY");
  });
  it("converts FREQ=WEEKLY;BYDAY=MO,WE,FR", () => {
    expect(rruleToRecurrence("FREQ=WEEKLY;BYDAY=MO,WE,FR")).toBe("WEEKLY:1,3,5");
  });
  it("converts FREQ=MONTHLY", () => {
    expect(rruleToRecurrence("FREQ=MONTHLY")).toBe("MONTHLY");
  });
  it("converts FREQ=YEARLY", () => {
    expect(rruleToRecurrence("FREQ=YEARLY")).toBe("YEARLY");
  });
  it("handles RRULE: prefix", () => {
    expect(rruleToRecurrence("RRULE:FREQ=DAILY")).toBe("DAILY");
  });
  it("returns null for unsupported", () => {
    expect(rruleToRecurrence("FREQ=SECONDLY")).toBeNull();
  });
});

describe("taskToVevent", () => {
  it("creates VEVENT with date-only dueDate", () => {
    const task = makeTask({ dueDate: "2026-03-15" });
    const ical = taskToVevent(task, "task-1");
    expect(ical).toContain("BEGIN:VEVENT");
    expect(ical).toContain("END:VEVENT");
    expect(ical).toContain("SUMMARY:Test Task");
    expect(ical).toContain("UID:task-1");
    expect(ical).toContain("DTSTART;VALUE=DATE:20260315");
    expect(ical).toContain("DTEND;VALUE=DATE:20260316");
  });
  it("creates VEVENT with datetime dueDate", () => {
    const task = makeTask({ dueDate: "2026-03-15T14:30" });
    const ical = taskToVevent(task, "task-1");
    // 14:30 in Prague (CET) as UTC, so every client shows the user's local time
    expect(ical).toContain("DTSTART:20260315T133000Z");
    expect(ical).toContain("DTEND:20260315T143000Z");
  });
  it("includes DESCRIPTION when notes exist", () => {
    const task = makeTask({ notes: "Some notes" });
    const ical = taskToVevent(task, "task-1");
    expect(ical).toContain("DESCRIPTION:Some notes");
  });
  it("dokončený úkol má platný stav události a hotovo pozná podle názvu", () => {
    const ical = taskToVevent(makeTask({ isCompleted: true }), "task-1");
    // COMPLETED is a VTODO status and isn't valid on a VEVENT
    expect(ical).not.toContain("STATUS:COMPLETED");
    expect(ical).toContain("STATUS:CONFIRMED");
    expect(ical).toContain("SUMMARY:✓ Test Task");
  });
  it("includes RRULE for recurring tasks", () => {
    const task = makeTask({
      dueDate: "2026-03-15",
      recurrence: "WEEKLY:1,3,5",
    });
    const ical = taskToVevent(task, "task-1");
    expect(ical).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR");
  });
});

describe("veventToTaskData", () => {
  it("parses date-only event", () => {
    const ical = [
      "BEGIN:VEVENT",
      "UID:ext-1",
      "SUMMARY:External Task",
      "DTSTART;VALUE=DATE:20260315",
      "DTEND;VALUE=DATE:20260316",
      "END:VEVENT",
    ].join("\r\n");
    const data = veventToTaskData(ical);
    expect(data).toEqual({
      title: "External Task",
      notes: null,
      dueDate: "2026-03-15",
      dueDateEnd: null,
      rangeEnd: "2026-03-15",
      isCompleted: false,
      recurrence: null,
      icalUid: "ext-1",
    });
  });
  it("parses datetime event", () => {
    const ical = [
      "BEGIN:VEVENT",
      "UID:ext-2",
      "SUMMARY:Meeting",
      "DTSTART:20260315T143000",
      "DTEND:20260315T153000",
      "END:VEVENT",
    ].join("\r\n");
    const data = veventToTaskData(ical);
    expect(data?.dueDate).toBe("2026-03-15T14:30");
  });
  it("parses DESCRIPTION as notes", () => {
    const ical = [
      "BEGIN:VEVENT",
      "UID:ext-3",
      "SUMMARY:Task",
      "DESCRIPTION:My notes",
      "DTSTART;VALUE=DATE:20260315",
      "END:VEVENT",
    ].join("\r\n");
    const data = veventToTaskData(ical);
    expect(data?.notes).toBe("My notes");
  });
  it("parses STATUS COMPLETED", () => {
    const ical = [
      "BEGIN:VEVENT",
      "UID:ext-4",
      "SUMMARY:Done Task",
      "STATUS:COMPLETED",
      "DTSTART;VALUE=DATE:20260315",
      "END:VEVENT",
    ].join("\r\n");
    const data = veventToTaskData(ical);
    expect(data?.isCompleted).toBe(true);
  });
  it("parses RRULE", () => {
    const ical = [
      "BEGIN:VEVENT",
      "UID:ext-5",
      "SUMMARY:Recurring",
      "DTSTART;VALUE=DATE:20260315",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
      "END:VEVENT",
    ].join("\r\n");
    const data = veventToTaskData(ical);
    expect(data?.recurrence).toBe("WEEKLY:1,3,5");
  });
});

describe("dueDateEnd", () => {
  it("taskToVevent uses dueDateEnd for DTEND when present (date-only)", () => {
    const task = makeTask({
      dueDate: "2026-03-21",
      dueDateEnd: "2026-03-23",
    });
    const vevent = taskToVevent(task, "uid-1");
    expect(vevent).toContain("DTSTART;VALUE=DATE:20260321");
    expect(vevent).toContain("DTEND;VALUE=DATE:20260324"); // +1 day per iCal spec (exclusive end)
  });

  it("taskToVevent uses dueDateEnd for DTEND when present (with time)", () => {
    const task = makeTask({
      dueDate: "2026-03-21T14:00",
      dueDateEnd: "2026-03-23T18:00",
    });
    const vevent = taskToVevent(task, "uid-1");
    expect(vevent).toContain("DTSTART:20260321T130000Z");
    expect(vevent).toContain("DTEND:20260323T170000Z");
  });

  it("veventToTaskData extracts dueDateEnd from DTEND", () => {
    const ical = [
      "BEGIN:VEVENT",
      "UID:uid-1",
      "SUMMARY:Trip",
      "DTSTART;VALUE=DATE:20260321",
      "DTEND;VALUE=DATE:20260324",
      "STATUS:NEEDS-ACTION",
      "END:VEVENT",
    ].join("\r\n");
    const data = veventToTaskData(ical);
    expect(data?.dueDate).toBe("2026-03-21");
    expect(data?.dueDateEnd).toBe("2026-03-23"); // -1 day: exclusive → inclusive
  });
});

describe("opakování tam a zpět", () => {
  it("export zachová interval a poslední den v měsíci", () => {
    expect(recurrenceToRrule("DAILY:3")).toBe("FREQ=DAILY;INTERVAL=3");
    expect(recurrenceToRrule("WEEKLY:2:1,4")).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH");
    expect(recurrenceToRrule("MONTHLY_LAST")).toBe("FREQ=MONTHLY;BYMONTHDAY=-1");
    expect(recurrenceToRrule("YEARLY:2")).toBe("FREQ=YEARLY;INTERVAL=2");
  });

  it("import zachová interval", () => {
    expect(rruleToRecurrence("FREQ=DAILY;INTERVAL=3")).toBe("DAILY:3");
    expect(rruleToRecurrence("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH")).toBe("WEEKLY:2:1,4");
    expect(rruleToRecurrence("FREQ=MONTHLY;BYMONTHDAY=-1")).toBe("MONTHLY_LAST");
  });

  it("týdenní pravidlo bez BYDAY se opakuje v den začátku, ne v pondělí", () => {
    // 2026-03-18 is a Wednesday
    expect(rruleToRecurrence("FREQ=WEEKLY", "2026-03-18")).toBe("WEEKLY:3");
    const data = veventToTaskData(
      [
        "BEGIN:VEVENT",
        "UID:w",
        "SUMMARY:Weekly",
        "DTSTART;VALUE=DATE:20260318",
        "RRULE:FREQ=WEEKLY",
        "END:VEVENT",
      ].join("\r\n"),
    );
    expect(data?.recurrence).toBe("WEEKLY:3");
  });

  it("pravidlo, které aplikace neumí, označí jako neznámé (undefined), ne jako žádné", () => {
    const base = ["BEGIN:VEVENT", "UID:r", "SUMMARY:R", "DTSTART;VALUE=DATE:20260310"];
    expect(
      veventToTaskData([...base, "RRULE:FREQ=MONTHLY;BYDAY=2TU", "END:VEVENT"].join("\r\n"))
        ?.recurrence,
    ).toBeUndefined();
    expect(veventToTaskData([...base, "END:VEVENT"].join("\r\n"))?.recurrence).toBeNull();
  });

  it("opakovaný úkol s časem exportuje v místním čase s pásmem uživatele", () => {
    const ical = taskToVevent(
      makeTask({ dueDate: "2026-03-16T09:00", recurrence: "WEEKLY:1" }),
      "task-1",
      { timeZone: "Europe/Prague" },
    );
    expect(ical).toContain("DTSTART;TZID=Europe/Prague:20260316T090000");
    expect(ical).toContain("DTEND;TZID=Europe/Prague:20260316T100000");
  });
});

describe("časy a pásma", () => {
  it("hodinový konec přejde přes půlnoc místo neplatné hodiny 24", () => {
    const ical = taskToVevent(makeTask({ dueDate: "2026-07-15T23:30" }), "task-1", {
      timeZone: "Europe/Prague",
    });
    expect(ical).toContain("DTSTART:20260715T213000Z");
    expect(ical).toContain("DTEND:20260715T223000Z");
    expect(ical).not.toMatch(/T24\d{4}/);
  });

  it("úkol s časem a koncem bez času nemíchá typy DTSTART a DTEND", () => {
    const ical = taskToVevent(
      makeTask({ dueDate: "2026-07-15T09:00", dueDateEnd: "2026-07-16" }),
      "task-1",
      { timeZone: "Europe/Prague" },
    );
    expect(ical).toContain("DTEND:20260716T215900Z");
    expect(ical).not.toContain("DTEND;VALUE=DATE");
  });

  it("čas v UTC (Z) převede do pásma uživatele", () => {
    const data = veventToTaskData(
      [
        "BEGIN:VEVENT",
        "UID:z",
        "SUMMARY:Call",
        "DTSTART:20260715T140000Z",
        "DTEND:20260715T153000Z",
        "END:VEVENT",
      ].join("\r\n"),
      { timeZone: "Europe/Prague" },
    );
    expect(data?.dueDate).toBe("2026-07-15T16:00");
    expect(data?.dueDateEnd).toBe("2026-07-15T17:30");
  });

  it("čas s TZID převede z toho pásma do pásma uživatele", () => {
    const data = veventToTaskData(
      [
        "BEGIN:VEVENT",
        "UID:t",
        "SUMMARY:NY call",
        "DTSTART;TZID=America/New_York:20260115T090000",
        "DTEND;TZID=America/New_York:20260115T100000",
        "END:VEVENT",
      ].join("\r\n"),
      { timeZone: "Europe/Prague" },
    );
    expect(data?.dueDate).toBe("2026-01-15T15:00");
    expect(data?.dueDateEnd).toBeNull(); // the default hour
  });

  it("vlastní export se naimportuje zpět na stejný čas", () => {
    const task = makeTask({ dueDate: "2026-07-15T09:15", dueDateEnd: "2026-07-15T11:45" });
    const ical = taskToVevent(task, "task-1", { timeZone: "America/New_York" });
    const data = veventToTaskData(ical, { timeZone: "America/New_York" });
    expect(data?.dueDate).toBe("2026-07-15T09:15");
    expect(data?.dueDateEnd).toBe("2026-07-15T11:45");
  });

  it("délku umí i z DURATION", () => {
    const data = veventToTaskData(
      [
        "BEGIN:VEVENT",
        "UID:d",
        "SUMMARY:Workshop",
        "DTSTART:20260715T090000",
        "DURATION:PT2H30M",
        "END:VEVENT",
      ].join("\r\n"),
    );
    expect(data?.dueDateEnd).toBe("2026-07-15T11:30");
  });
});

describe("čtení VEVENT z celého kalendáře", () => {
  const calendar = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VTIMEZONE",
    "TZID:Europe/Prague",
    "BEGIN:STANDARD",
    "DTSTART:19701025T030000",
    "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
    "TZOFFSETFROM:+0200",
    "TZOFFSETTO:+0100",
    "END:STANDARD",
    "END:VTIMEZONE",
    "BEGIN:VEVENT",
    "UID:apple-1",
    "DTSTART;TZID=Europe/Prague:20260715T090000",
    "DTEND;TZID=Europe/Prague:20260715T093000",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "DESCRIPTION:Reminder",
    "TRIGGER:-PT15M",
    "END:VALARM",
    "SUMMARY:Velmi dlouhý název události\\, který klient zalomil na v",
    " íc řádků",
    "DESCRIPTION:První řádek\\nDruhý řádek s cestou C:\\\\nový\\; konec",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:apple-2",
    "SUMMARY:Druhá událost",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  it("nebere DTSTART ani RRULE z VTIMEZONE", () => {
    const data = veventToTaskData(calendar, { timeZone: "Europe/Prague" });
    expect(data?.dueDate).toBe("2026-07-15T09:00");
    expect(data?.recurrence).toBeNull();
  });

  it("nebere DESCRIPTION z VALARM a spojí zalomené řádky", () => {
    const data = veventToTaskData(calendar, { timeZone: "Europe/Prague" });
    expect(data?.icalUid).toBe("apple-1");
    expect(data?.title).toBe("Velmi dlouhý název události, který klient zalomil na víc řádků");
    // An escaped backslash followed by "n" stays a backslash and an "n"
    expect(data?.notes).toBe("První řádek\nDruhý řádek s cestou C:\\nový; konec");
    expect(data?.dueDateEnd).toBe("2026-07-15T09:30");
  });

  it("bez VEVENT vrátí null", () => {
    expect(veventToTaskData("BEGIN:VCALENDAR\r\nEND:VCALENDAR")).toBeNull();
  });

  it("stav, který na událost nepatří, úkol neodškrtne ani neodznačí", () => {
    const withStatus = (status: string) =>
      veventToTaskData(
        ["BEGIN:VEVENT", "UID:s", "SUMMARY:S", `STATUS:${status}`, "END:VEVENT"].join("\r\n"),
      )?.isCompleted;
    expect(withStatus("CONFIRMED")).toBe(false);
    expect(withStatus("COMPLETED")).toBe(true);
  });
});

describe("zápis podle RFC 5545", () => {
  it("řádky delší než 75 oktetů zalomí a po spojení dají původní text", () => {
    const title = "Příliš žluťoučký kůň úpěl ďábelské ódy ".repeat(6).trim();
    const ical = taskToVevent(makeTask({ title, dueDate: "2026-03-15" }), "task-1");

    const encoder = new TextEncoder();
    for (const line of ical.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(ical.replace(/\r\n /g, "")).toContain(`SUMMARY:${title}`);
    expect(veventToTaskData(ical)?.title).toBe(title);
  });

  it("nezalomí uprostřed vícebajtového znaku", () => {
    const folded = foldLine("SUMMARY:" + "ž".repeat(80));
    expect(folded.replace(/\r\n /g, "")).toBe("SUMMARY:" + "ž".repeat(80));
    expect(folded).not.toContain("\uFFFD");
  });

  it("escapuje zpětné lomítko, středník, čárku a konce řádků včetně CR", () => {
    const notes = "a\\b; c, d\r\nnový řádek\rdalší";
    const ical = taskToVevent(makeTask({ notes }), "task-1");
    expect(ical).toContain("DESCRIPTION:a\\\\b\\; c\\, d\\nnový řádek\\ndalší");
    expect(veventToTaskData(ical)?.notes).toBe("a\\b; c, d\nnový řádek\ndalší");
  });
});
