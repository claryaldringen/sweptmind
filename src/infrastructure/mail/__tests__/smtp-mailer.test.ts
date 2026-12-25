import { describe, expect, it, vi } from "vitest";
import { MailerNotConfiguredError } from "@/domain/ports/mailer";
import { readSmtpConfig, type SmtpConfig } from "../smtp-config";
import { SmtpMailer, type MailTransport } from "../smtp-mailer";

const ENV = {
  SMTP_HOST: "smtp.example.com",
  SMTP_PORT: "587",
  SMTP_USER: "mailer",
  SMTP_PASSWORD: "s3cret-password",
  MAIL_FROM: "SweptMind <noreply@example.com>",
};

describe("readSmtpConfig", () => {
  it("bez nastavení vrátí null a nic nevypíše", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readSmtpConfig({})).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("přečte úplné nastavení", () => {
    expect(readSmtpConfig(ENV)).toEqual({
      host: "smtp.example.com",
      port: 587,
      secure: false,
      auth: { user: "mailer", pass: "s3cret-password" },
      from: "SweptMind <noreply@example.com>",
    });
  });

  it("port je nepovinný (587) a 465 znamená TLS, pokud SMTP_SECURE neříká jinak", () => {
    const { SMTP_PORT: _port, ...withoutPort } = ENV;
    expect(readSmtpConfig(withoutPort)).toMatchObject({ port: 587, secure: false });
    expect(readSmtpConfig({ ...ENV, SMTP_PORT: "465" })).toMatchObject({ secure: true });
    expect(readSmtpConfig({ ...ENV, SMTP_PORT: "465", SMTP_SECURE: "false" })).toMatchObject({
      secure: false,
    });
    expect(readSmtpConfig({ ...ENV, SMTP_SECURE: "TRUE" })).toMatchObject({ secure: true });
  });

  it("server bez přihlášení jde nastavit vynecháním jména i hesla", () => {
    const { SMTP_USER: _user, SMTP_PASSWORD: _password, ...relay } = ENV;
    expect(readSmtpConfig(relay)).toMatchObject({ auth: null });
  });

  it("odřízne \\n, které na konci hodnoty nechává pm2", () => {
    expect(readSmtpConfig({ ...ENV, SMTP_PASSWORD: "s3cret-password\\n" })?.auth?.pass).toBe(
      "s3cret-password",
    );
  });

  it.each([
    ["chybí odesílatel", { ...ENV, MAIL_FROM: undefined }, "MAIL_FROM"],
    ["chybí server", { ...ENV, SMTP_HOST: "" }, "SMTP_HOST"],
    ["jméno bez hesla", { ...ENV, SMTP_PASSWORD: undefined }, "SMTP_PASSWORD"],
    ["port není číslo", { ...ENV, SMTP_PORT: "abc" }, "SMTP_PORT"],
    ["odesílatel s koncem řádku", { ...ENV, MAIL_FROM: "a@b.cz\nBcc: x@y.cz" }, "MAIL_FROM"],
  ])("neúplné nastavení (%s) vrátí null a pojmenuje proměnnou bez hodnot", (_n, env, field) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(readSmtpConfig(env)).toBeNull();

    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0][0]);
    expect(message).toContain(field);
    expect(message).not.toContain("s3cret-password");
    expect(message).not.toContain("smtp.example.com");
    warn.mockRestore();
  });
});

describe("SmtpMailer", () => {
  const config = readSmtpConfig(ENV) as SmtpConfig;

  it("prostředí čte až při prvním použití a jen jednou", async () => {
    const readConfig = vi.fn(() => config);
    const transport: MailTransport = { sendMail: vi.fn().mockResolvedValue({}) };
    const createTransport = vi.fn(() => transport);

    const mailer = new SmtpMailer(readConfig, createTransport);
    expect(readConfig).not.toHaveBeenCalled();
    expect(createTransport).not.toHaveBeenCalled();

    expect(mailer.isConfigured()).toBe(true);
    await mailer.send({ to: "a@example.com", subject: "S", text: "T" });
    await mailer.send({ to: "b@example.com", subject: "S", text: "T" });

    expect(readConfig).toHaveBeenCalledTimes(1);
    expect(createTransport).toHaveBeenCalledTimes(1);
    expect(createTransport).toHaveBeenCalledWith(config);
  });

  it("pošle zprávu s odesílatelem z nastavení, textem i HTML", async () => {
    const transport: MailTransport = { sendMail: vi.fn().mockResolvedValue({}) };
    const mailer = new SmtpMailer(
      () => config,
      () => transport,
    );

    await mailer.send({ to: "a@example.com", subject: "Subject", text: "Text", html: "<p>H</p>" });

    expect(transport.sendMail).toHaveBeenCalledWith({
      from: "SweptMind <noreply@example.com>",
      to: "a@example.com",
      subject: "Subject",
      text: "Text",
      html: "<p>H</p>",
    });
  });

  it("bez nastavení hlásí „nenastaveno“ a odeslání odmítne, aniž by se kamkoli připojoval", async () => {
    const createTransport = vi.fn();
    const mailer = new SmtpMailer(() => null, createTransport);

    expect(mailer.isConfigured()).toBe(false);
    await expect(mailer.send({ to: "a@example.com", subject: "S", text: "T" })).rejects.toThrow(
      MailerNotConfiguredError,
    );
    expect(createTransport).not.toHaveBeenCalled();
  });

  it("vytvoření s výchozím nastavením nic nečte ani se nepřipojuje", () => {
    expect(() => new SmtpMailer()).not.toThrow();
  });
});
