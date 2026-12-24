/**
 * A rejection the user caused and should be told about: the thing is gone, the input
 * breaks a rule, the request collides with the current state. The GraphQL layer lets
 * these through to the client with their code (src/server/graphql/mask-error.ts);
 * any other `Error` is a bug or an outage and stays masked.
 */
export const DOMAIN_ERROR_CODES = ["NOT_FOUND", "VALIDATION", "CONFLICT"] as const;

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

/** What exactly was wrong, where the client can say more than the code alone. */
export const DOMAIN_ERROR_REASONS = [
  "DUE_DATE_END_BEFORE_START",
  "CIRCULAR_DEPENDENCY",
  "INVITE_USED",
  "INVITE_EXPIRED",
  "SELF_CONNECTION",
  "ALREADY_CONNECTED",
  "NOT_CONNECTED",
] as const;

export type DomainErrorReason = (typeof DOMAIN_ERROR_REASONS)[number];

export type DomainErrorParams = Record<string, string | number>;

export type DomainEntity =
  | "task"
  | "step"
  | "list"
  | "listGroup"
  | "location"
  | "tag"
  | "invite"
  | "connection"
  | "sharedTask";

export class DomainError extends Error {
  readonly reason?: DomainErrorReason;
  readonly params?: DomainErrorParams;

  constructor(
    readonly code: DomainErrorCode,
    /** English, for logs and API clients (CLI, MCP); the app translates by code/reason */
    message: string,
    options: { reason?: DomainErrorReason; params?: DomainErrorParams } = {},
  ) {
    super(message);
    this.name = "DomainError";
    this.reason = options.reason;
    this.params = options.params;
  }
}

const ENTITY_LABELS: Record<DomainEntity, string> = {
  task: "Task",
  step: "Step",
  list: "List",
  listGroup: "List group",
  location: "Location",
  tag: "Tag",
  invite: "Invite",
  connection: "Connection",
  sharedTask: "Shared task",
};

/** The entity does not exist – or belongs to someone else, which must look the same. */
export function notFound(entity: DomainEntity, message?: string): DomainError {
  return new DomainError("NOT_FOUND", message ?? `${ENTITY_LABELS[entity]} not found`, {
    params: { entity },
  });
}

export function invalid(reason: DomainErrorReason, message: string): DomainError {
  return new DomainError("VALIDATION", message, { reason });
}

export function conflict(reason: DomainErrorReason, message: string): DomainError {
  return new DomainError("CONFLICT", message, { reason });
}

export function isDomainErrorCode(value: unknown): value is DomainErrorCode {
  return typeof value === "string" && (DOMAIN_ERROR_CODES as readonly string[]).includes(value);
}

export function isDomainErrorReason(value: unknown): value is DomainErrorReason {
  return typeof value === "string" && (DOMAIN_ERROR_REASONS as readonly string[]).includes(value);
}
