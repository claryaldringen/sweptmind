import { describe, it, expect, vi } from "vitest";
import { createHmac } from "node:crypto";
import { readUctarnaConfig } from "../uctarna-config";
import {
  UctarnaPaymentRequestGateway,
  parseRemoteRequest,
  verifyUctarnaSignature,
} from "../uctarna-payment-request-gateway";

const CONFIG = { url: "https://uctarna.test", apiKey: "key-123", webhookSecret: "secret" };

const REMOTE = {
  id: "0b0e6a3c-0d5f-4a52-9a53-0c1f6f6f0001",
  reference: "premium:monthly:user-1:x",
  description: "SweptMind Premium – 1 měsíc",
  kind: "payment",
  status: "paid",
  amount: "49.00",
  currency: "CZK",
  variableSymbol: "1500000001",
  expiresAt: "2026-06-29T12:00:00.000Z",
  paidAt: "2026-06-15T12:00:00.000Z",
  paidAmount: "49.00",
  paidCurrency: "CZK",
  refundedAmount: "0.00",
  payer: {
    method: "card",
    account: null,
    name: "Jan Novák",
    transactionId: "stripe:pi_1",
    bookedOn: "2026-06-15",
    currency: "CZK",
    test: true,
  },
  metadata: { userId: "user-1" },
  payment: {
    account: "2000000001/2010",
    iban: "CZ0020100000002000000001",
    bic: "FIOBCZPP",
    spayd: "SPD*1.0*ACC:CZ0020100000002000000001*AM:49.00*CC:CZK*X-VS:1500000001",
    qrUrl: "/api/v1/payment-requests/0b0e6a3c-0d5f-4a52-9a53-0c1f6f6f0001/qr.png",
    pageUrl: "https://uctarna.test/platba/0b0e6a3c",
    cardUrl: "https://uctarna.test/platba/0b0e6a3c/karta",
  },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("readUctarnaConfig", () => {
  it("bez proměnných vrátí null a nic nehlásí", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(readUctarnaConfig({})).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("přečte adresu bez lomítka na konci, klíč a tajemství", () => {
    expect(
      readUctarnaConfig({
        UCTARNA_URL: " https://uctarna.test/ ",
        UCTARNA_API_KEY: "key-123\\n",
        UCTARNA_WEBHOOK_SECRET: "secret",
      }),
    ).toEqual(CONFIG);
  });

  it("tajemství webhooku je nepovinné", () => {
    expect(
      readUctarnaConfig({ UCTARNA_URL: "http://localhost:3040", UCTARNA_API_KEY: "k" }),
    ).toEqual({ url: "http://localhost:3040", apiKey: "k", webhookSecret: null });
  });

  it.each([
    { UCTARNA_URL: "https://uctarna.test" },
    { UCTARNA_API_KEY: "key" },
    { UCTARNA_URL: "nope", UCTARNA_API_KEY: "key" },
    { UCTARNA_URL: "http://uctarna.test", UCTARNA_API_KEY: "key" },
  ])("neúplné nebo neplatné nastavení %j = platby vypnuté, bez pádu", (env) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(readUctarnaConfig(env)).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("parseRemoteRequest", () => {
  it("vezme jen to, co SweptMind potřebuje – bez jména a účtu plátce", () => {
    expect(parseRemoteRequest(REMOTE)).toEqual({
      id: REMOTE.id,
      reference: REMOTE.reference,
      kind: "payment",
      status: "paid",
      amount: "49.00",
      currency: "CZK",
      variableSymbol: "1500000001",
      expiresAt: new Date("2026-06-29T12:00:00.000Z"),
      paidAt: new Date("2026-06-15T12:00:00.000Z"),
      paidAmount: "49.00",
      paidCurrency: "CZK",
      refundedAmount: "0.00",
      payer: { method: "card", transactionId: "stripe:pi_1", test: true },
      payment: {
        account: "2000000001/2010",
        iban: "CZ0020100000002000000001",
        cardUrl: "https://uctarna.test/platba/0b0e6a3c/karta",
      },
    });
  });

  it("nezaplacený dar bez částky", () => {
    const parsed = parseRemoteRequest({
      ...REMOTE,
      kind: "donation",
      status: "pending",
      amount: null,
      expiresAt: null,
      paidAt: null,
      paidAmount: null,
      paidCurrency: null,
      payer: null,
      payment: { ...REMOTE.payment, cardUrl: null },
    });

    expect(parsed).toMatchObject({ kind: "donation", amount: null, payer: null, expiresAt: null });
    expect(parsed.payment.cardUrl).toBeNull();
  });

  it("platba bez příznaku test je ostrá", () => {
    const payer = { method: "bank", transactionId: "fio:1" };
    expect(parseRemoteRequest({ ...REMOTE, payer }).payer).toEqual({ ...payer, test: false });
  });

  it("odmítne odpověď jiného tvaru", () => {
    expect(() => parseRemoteRequest({ ...REMOTE, status: "weird" })).toThrow();
    expect(() => parseRemoteRequest({ error: "nope" })).toThrow();
    expect(() => parseRemoteRequest(null)).toThrow();
  });

  it("nepustí odkaz na kartu, který není https", () => {
    const payment = { ...REMOTE.payment, cardUrl: "javascript:alert(1)" };
    expect(() => parseRemoteRequest({ ...REMOTE, payment })).toThrow();
  });
});

describe("UctarnaPaymentRequestGateway", () => {
  const setup = (...responses: Response[]) => {
    const fetchMock = vi.fn<typeof fetch>();
    for (const response of responses) fetchMock.mockResolvedValueOnce(response);
    return { fetchMock, gateway: new UctarnaPaymentRequestGateway(CONFIG, fetchMock) };
  };

  it("create pošle požadavek s klíčem a časovým limitem", async () => {
    const { fetchMock, gateway } = setup(json(REMOTE, 201));

    const created = await gateway.create({
      reference: "premium:monthly:user-1:x",
      kind: "payment",
      amount: "49.00",
      description: "SweptMind Premium – 1 měsíc",
      expiresAt: new Date("2026-06-29T12:00:00Z"),
      returnUrl: "https://app.test/settings?payment=x",
      metadata: { userId: "user-1", plan: "monthly" },
    });

    expect(created.variableSymbol).toBe("1500000001");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://uctarna.test/api/v1/payment-requests");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer key-123" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({
      reference: "premium:monthly:user-1:x",
      kind: "payment",
      amount: "49.00",
      description: "SweptMind Premium – 1 měsíc",
      expiresAt: "2026-06-29T12:00:00.000Z",
      returnUrl: "https://app.test/settings?payment=x",
      metadata: { userId: "user-1", plan: "monthly" },
    });
  });

  it("dar pošle bez částky, expirace a návratové adresy", async () => {
    const { fetchMock, gateway } = setup(json({ ...REMOTE, kind: "donation", amount: null }, 201));

    await gateway.create({
      reference: "donation:x",
      kind: "donation",
      amount: null,
      description: "Dar SweptMind",
      expiresAt: null,
      returnUrl: null,
      metadata: {},
    });

    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      reference: "donation:x",
      kind: "donation",
      description: "Dar SweptMind",
      metadata: {},
    });
  });

  it("chyba Účtárny je chyba, ne tichý úspěch", async () => {
    const { gateway } = setup(json({ error: "boom" }, 500));

    await expect(gateway.get(REMOTE.id)).rejects.toThrow("Účtárna: HTTP 500");
  });

  it("get vrátí null pro neznámý požadavek", async () => {
    const { fetchMock, gateway } = setup(json({ error: "Požadavek neexistuje." }, 404));

    expect(await gateway.get(REMOTE.id)).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://uctarna.test/api/v1/payment-requests/${REMOTE.id}`,
    );
  });

  it("id, které není UUID, se do adresy nedostane", async () => {
    const { fetchMock, gateway } = setup();

    expect(await gateway.get("../admin")).toBeNull();
    expect(await gateway.fetchQrCode("x/y")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("check vrátí stav a retryAfterSeconds", async () => {
    const { fetchMock, gateway } = setup(
      json({ ...REMOTE, status: "pending", bankCheckedAt: null, retryAfterSeconds: 17 }),
    );

    const check = await gateway.check(REMOTE.id);

    expect(check?.retryAfterSeconds).toBe(17);
    expect(check?.request.status).toBe("pending");
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://uctarna.test/api/v1/payment-requests/${REMOTE.id}/check`,
    );
    expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
  });

  it("cancel vrátí zrušený požadavek", async () => {
    const { gateway } = setup(json({ ...REMOTE, status: "cancelled" }));

    expect((await gateway.cancel(REMOTE.id))?.status).toBe("cancelled");
  });

  it("cancel už zaplaceného požadavku vrátí jeho skutečný stav", async () => {
    const { fetchMock, gateway } = setup(
      json({ error: "Uhrazený požadavek nejde zrušit." }, 422),
      json(REMOTE),
    );

    expect((await gateway.cancel(REMOTE.id))?.status).toBe("paid");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fetchQrCode vrátí PNG", async () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const { fetchMock, gateway } = setup(
      new Response(png, { status: 200, headers: { "Content-Type": "image/png" } }),
    );

    expect(await gateway.fetchQrCode(REMOTE.id)).toEqual(png);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://uctarna.test/api/v1/payment-requests/${REMOTE.id}/qr.png`,
    );
  });

  it("QR téhož požadavku stahuje jen jednou", async () => {
    const { fetchMock, gateway } = setup(new Response(new Uint8Array([1]), { status: 200 }));

    await gateway.fetchQrCode(REMOTE.id);
    await gateway.fetchQrCode(REMOTE.id);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("verifyUctarnaSignature", () => {
  const body = '{"event":"payment_request.paid","paymentRequest":{"id":"x"}}';
  const signature = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;

  it("přijme správný podpis", () => {
    expect(verifyUctarnaSignature("secret", body, signature)).toBe(true);
  });

  it("odmítne chybějící, cizí nebo jinak dlouhý podpis a změněné tělo", () => {
    expect(verifyUctarnaSignature("secret", body, null)).toBe(false);
    expect(verifyUctarnaSignature("other", body, signature)).toBe(false);
    expect(verifyUctarnaSignature("secret", body, "sha256=abc")).toBe(false);
    expect(verifyUctarnaSignature("secret", `${body} `, signature)).toBe(false);
  });
});
