import nodemailer from "nodemailer";
import { MailerNotConfiguredError, type IMailer, type MailMessage } from "@/domain/ports/mailer";
import { readSmtpConfig, type SmtpConfig } from "./smtp-config";

/** The part of a nodemailer transport this adapter uses (tests pass their own). */
export interface MailTransport {
  sendMail(mail: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<unknown>;
}

export type MailTransportFactory = (config: SmtpConfig) => MailTransport;

const smtpTransport: MailTransportFactory = (config) =>
  nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.auth ?? undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

/**
 * Sends e-mail through the SMTP server from the environment. The environment is read on
 * first use, not at import – the app builds and starts without any mail settings.
 */
export class SmtpMailer implements IMailer {
  private config: SmtpConfig | null | undefined;
  private transport: MailTransport | undefined;

  constructor(
    private readonly readConfig: () => SmtpConfig | null = readSmtpConfig,
    private readonly createTransport: MailTransportFactory = smtpTransport,
  ) {}

  private getConfig(): SmtpConfig | null {
    if (this.config === undefined) this.config = this.readConfig();
    return this.config;
  }

  isConfigured(): boolean {
    return this.getConfig() !== null;
  }

  async send(message: MailMessage): Promise<void> {
    const config = this.getConfig();
    if (!config) throw new MailerNotConfiguredError();
    this.transport ??= this.createTransport(config);
    await this.transport.sendMail({
      from: config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }
}
