import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { services } from "@/infrastructure/container";

/**
 * The QR code of a payment request, fetched from Účtárna on the server – the browser gets
 * neither the API key nor Účtárna's address. A user's request is shown only to that user;
 * the donation request of the landing page to anyone.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await auth();

  let png: Uint8Array | null;
  try {
    png = await services.payment.getQrCode(session?.user?.id ?? null, id);
  } catch (err) {
    console.error("[payments] QR code not loaded:", err);
    return NextResponse.json({ error: "QR code unavailable" }, { status: 502 });
  }
  if (!png) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return new NextResponse(Buffer.from(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
