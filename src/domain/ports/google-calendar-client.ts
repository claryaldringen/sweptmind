export interface GoogleCalendarEventData {
  /** On insert: the id the event should get (base32hex characters, unique in the calendar). */
  id?: string;
  summary?: string;
  description?: string;
  start: { dateTime: string; timeZone?: string } | { date: string };
  end: { dateTime: string; timeZone?: string } | { date: string };
  /** "cancelled" means deleted — SweptMind only ever reads it, or sends "confirmed" to restore. */
  status?: string;
  /** RRULE / EXDATE lines from Google Calendar (e.g. ["RRULE:FREQ=YEARLY"]) */
  recurrence?: string[];
  /** "default" for regular events; also "birthday", "fromGmail", "outOfOffice", ... */
  eventType?: string;
  /** Set on a modified/cancelled occurrence of a recurring series */
  recurringEventId?: string;
  organizer?: { email?: string; self?: boolean };
  attendees?: { email?: string; self?: boolean; responseStatus?: string }[];
  /** `private` is visible only to the app that wrote it. */
  extendedProperties?: { private?: Record<string, string> };
}

export interface IGoogleCalendarClient {
  /** Null when an event with the given `id` already exists in the calendar (409). */
  insertEvent(
    userId: string,
    calendarId: string,
    event: GoogleCalendarEventData,
  ): Promise<GoogleCalendarEventData | null>;
  /** Null when the event no longer exists (404 / 410). */
  patchEvent(
    userId: string,
    calendarId: string,
    eventId: string,
    event: Partial<GoogleCalendarEventData>,
  ): Promise<GoogleCalendarEventData | null>;
  /** Null when the event doesn't exist. */
  getEvent(
    userId: string,
    calendarId: string,
    eventId: string,
  ): Promise<GoogleCalendarEventData | null>;
  deleteEvent(userId: string, calendarId: string, eventId: string): Promise<void>;
  /** All pages of the listing; `nextSyncToken` is the one from the last page. */
  listEvents(
    userId: string,
    calendarId: string,
    syncToken?: string,
  ): Promise<{ items: GoogleCalendarEventData[]; nextSyncToken?: string }>;
  /** `resourceId` identifies the watched calendar and is needed to stop a channel. */
  watchEvents(
    userId: string,
    calendarId: string,
    channelId: string,
    webhookUrl: string,
    token?: string,
  ): Promise<{ expiration: string; resourceId?: string }>;
  stopChannel(userId: string, channelId: string, resourceId: string): Promise<void>;
  /** Forgets the user's Google access and refresh tokens. */
  clearTokens(userId: string): Promise<void>;
}
