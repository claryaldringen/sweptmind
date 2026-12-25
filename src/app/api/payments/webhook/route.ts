import { NextRequest, NextResponse } from "next/server";
import { services, uctarnaConfig } from "@/infrastructure/container";
import { verifyUctarnaSignature } from "@/infrastructure/payment/uctarna-payment-request-gateway";

const HANDLED_EVENTS = new Set(["payment_request.paid", "payment_request.refunded"]);

/**
 * Účtárna's webhook. It only says "look at this request" – what the request's state is,
 * SweptMind reads from Účtárna itself. Anything but 2xx makes Účtárna deliver again, and
 * a repeated delivery changes nothing.
 */
export async function POST(req: NextRequest) {
  const secret = uctarnaConfig?.webhookSecret;
  if (!secret) {
    return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
  }

  const body = await req.text();
  if (!verifyUctarnaSignature(secret, body, req.headers.get("x-uctarna-signature"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: unknown;
  let requestId: unknown;
  try {
    const payload = JSON.parse(body) as { event?: unknown; paymentRequest?: { id?: unknown } };
    event = payload.event;
    requestId = payload.paymentRequest?.id;
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  // Events added to Účtárna later are acknowledged, not retried forever
  if (typeof event !== "string" || !HANDLED_EVENTS.has(event)) {
    return NextResponse.json({ received: true, ignored: true });
  }
  if (typeof requestId !== "string") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  try {
    const outcome = await services.payment.applyPaidRequest(requestId);
    return NextResponse.json({ received: true, outcome });
  } catch (err) {
    console.error("[payments] webhook not applied:", err);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
