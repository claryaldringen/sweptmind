export interface MailMessage {
  to: string;
  subject: string;
  /** Plain-text body – always present, the HTML part is an addition */
  text: string;
  html?: string;
}

export interface IMailer {
  /** false = no mail server is set up; `send` would throw and nothing may promise an e-mail */
  isConfigured(): boolean;
  send(message: MailMessage): Promise<void>;
}

export class MailerNotConfiguredError extends Error {
  constructor() {
    super("Mail is not configured");
    this.name = "MailerNotConfiguredError";
  }
}
