import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type {
  CreateRemotePaymentRequestInput,
  IPaymentRequestGateway,
  RemotePaymentCheck,
  RemotePaymentRequest,
} from "@/domain/ports/payment-request-gateway";
import type { UctarnaConfig } from "./uctarna-config";

const TIMEOUT_MS = 10_000;
/** "Verify payment" makes Účtárna read the bank statement while we wait. */
const CHECK_TIMEOUT_MS = 20_000;

const amount = z.string().regex(/^\d+(\.\d{1,2})?$/);
const isoDate = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)))
  .transform((value) => new Date(value));
const httpsUrl = z
  .string()
  .refine((value) => /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(value));

// Účtárna's answer is outside input – nothing is taken from it unchecked, and only what
// SweptMind uses is kept (the payer's name and account are dropped here).
const remoteRequestSchema = z.object({
  id: z.string().min(1),
  reference: z.string(),
  kind: z.enum(["payment", "donation"]),
  status: z.enum(["pending", "paid", "expired", "cancelled"]),
  amount: amount.nullable(),
  currency: z.string(),
  variableSymbol: z.string().regex(/^\d{1,10}$/),
  expiresAt: isoDate.nullish().transform((value) => value ?? null),
  paidAt: isoDate.nullish().transform((value) => value ?? null),
  paidAmount: amount.nullish().transform((value) => value ?? null),
  paidCurrency: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  refundedAmount: amount.nullish().transform((value) => value ?? "0.00"),
  payer: z
    .object({
      method: z.string(),
      transactionId: z.string(),
      test: z.boolean().optional(),
    })
    .nullish()
    .transform((payer) =>
      payer
        ? { method: payer.method, transactionId: payer.transactionId, test: payer.test === true }
        : null,
    ),
  payment: z
    .object({
      account: z.string(),
      iban: z.string(),
      cardUrl: httpsUrl.nullish().transform((value) => value ?? null),
    })
    .transform(({ account, iban, cardUrl }) => ({ account, iban, cardUrl })),
});

const checkSchema = z.object({ retryAfterSeconds: z.number().nonnegative().optional() });

export function parseRemoteRequest(body: unknown): RemotePaymentRequest {
  const parsed = remoteRequestSchema.safeParse(body);
  if (!parsed.success) throw new Error("Účtárna: unexpected response");
  return parsed.data;
}

const sign = (secret: string, body: string) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/** Checks the X-Uctarna-Signature header against the raw body, in constant time. */
export function verifyUctarnaSignature(
  secret: string,
  body: string,
  signature: string | null | undefined,
): boolean {
  if (!signature) return false;
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

// Účtárna's ids are UUIDs; anything else never reaches a URL
const isRequestId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

/** How many QR images are remembered; the oldest go first. */
const QR_CACHE_SIZE = 200;

export class UctarnaPaymentRequestGateway implements IPaymentRequestGateway {
  // A request's QR code never changes, and the landing page shows the same one to everybody
  private readonly qrCodes = new Map<string, Uint8Array>();

  constructor(
    private readonly config: UctarnaConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async create(input: CreateRemotePaymentRequestInput): Promise<RemotePaymentRequest> {
    const response = await this.call("", {
      method: "POST",
      body: JSON.stringify({
        reference: input.reference,
        kind: input.kind,
        ...(input.amount !== null && { amount: input.amount }),
        description: input.description,
        ...(input.expiresAt && { expiresAt: input.expiresAt.toISOString() }),
        ...(input.returnUrl && { returnUrl: input.returnUrl }),
        metadata: input.metadata,
      }),
    });
    if (!response.ok) throw httpError(response);
    return parseRemoteRequest(await response.json());
  }

  async get(id: string): Promise<RemotePaymentRequest | null> {
    if (!isRequestId(id)) return null;
    const response = await this.call(`/${id}`);
    if (response.status === 404) return null;
    if (!response.ok) throw httpError(response);
    return parseRemoteRequest(await response.json());
  }

  async check(id: string): Promise<RemotePaymentCheck | null> {
    if (!isRequestId(id)) return null;
    const response = await this.call(`/${id}/check`, { method: "POST" }, CHECK_TIMEOUT_MS);
    if (response.status === 404) return null;
    if (!response.ok) throw httpError(response);
    const body: unknown = await response.json();
    const extra = checkSchema.safeParse(body);
    return {
      request: parseRemoteRequest(body),
      retryAfterSeconds: Math.ceil((extra.success && extra.data.retryAfterSeconds) || 0),
    };
  }

  async cancel(id: string): Promise<RemotePaymentRequest | null> {
    if (!isRequestId(id)) return null;
    const response = await this.call(`/${id}/cancel`, { method: "POST" });
    if (response.status === 404) return null;
    // 422 = it can't be cancelled any more (paid in the meantime) – report what it is
    if (response.status === 422) return this.get(id);
    if (!response.ok) throw httpError(response);
    return parseRemoteRequest(await response.json());
  }

  async fetchQrCode(id: string): Promise<Uint8Array | null> {
    if (!isRequestId(id)) return null;
    const cached = this.qrCodes.get(id);
    if (cached) return cached;

    const response = await this.call(`/${id}/qr.png`);
    if (response.status === 404) return null;
    if (!response.ok) throw httpError(response);
    const png = new Uint8Array(await response.arrayBuffer());

    if (this.qrCodes.size >= QR_CACHE_SIZE) {
      this.qrCodes.delete(this.qrCodes.keys().next().value!);
    }
    this.qrCodes.set(id, png);
    return png;
  }

  private call(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Response> {
    return this.fetchImpl(`${this.config.url}/api/v1/payment-requests${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        ...(init.body !== undefined && { "Content-Type": "application/json" }),
      },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  }
}

function httpError(response: Response): Error {
  return new Error(`Účtárna: HTTP ${response.status}`);
}
