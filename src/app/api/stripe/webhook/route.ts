import { NextRequest, NextResponse } from "next/server";
import { services, stripeGateway } from "@/infrastructure/container";
import { InvalidStripeSignatureError } from "@/domain/ports/payment-gateway";

/**
 * Stripe events of the subscriptions sold before payments moved to Účtárna. Stripe
 * redelivers on anything but 2xx, and applying an event twice is harmless.
 */
export async function POST(req: NextRequest) {
  const body = await req.text();
  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  let snapshot;
  try {
    snapshot = await stripeGateway.readSubscriptionEvent(body, signature);
  } catch (err) {
    if (err instanceof InvalidStripeSignatureError) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }
    console.error("[stripe] webhook not read:", err);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }

  if (snapshot) {
    try {
      await services.subscription.applyStripeSubscription(snapshot);
    } catch (err) {
      console.error("[stripe] webhook not applied:", err);
      return NextResponse.json({ error: "Processing failed" }, { status: 500 });
    }
  }

  return NextResponse.json({ received: true });
}
