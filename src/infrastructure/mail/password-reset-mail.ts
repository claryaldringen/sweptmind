import type { MailMessage } from "@/domain/ports/mailer";
import type { PasswordResetMail } from "@/domain/services/password-reset.service";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { interpolate } from "@/lib/i18n/interpolate";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const paragraph = (text: string) => `<p style="margin:0 0 16px">${escapeHtml(text)}</p>`;

/** One button with the same address written out below it, text before and after. */
function layout(
  lang: string,
  before: string,
  action: { label: string; url: string },
  after: string[],
): string {
  const url = escapeHtml(action.url);
  return `<!DOCTYPE html>
<html lang="${lang}">
  <body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#18181b;font-size:15px;line-height:1.5">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
      <p style="margin:0 0 24px;font-size:18px;font-weight:600">SweptMind</p>
      ${paragraph(before)}
      <p style="margin:24px 0"><a href="${url}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${escapeHtml(action.label)}</a></p>
      <p style="margin:0 0 16px;word-break:break-all;font-size:13px;color:#52525b">${url}</p>
      ${after.map(paragraph).join("\n      ")}
    </div>
  </body>
</html>
`;
}

/** Text of the password reset e-mails in the recipient's language (plain text + HTML). */
export function composePasswordResetMail(mail: PasswordResetMail): Omit<MailMessage, "to"> {
  const t = dictionaries[mail.locale].passwordReset;

  if (mail.kind === "no-password") {
    return {
      subject: t.mailSubject,
      text: [t.mailNoPasswordBody, `${t.mailNoPasswordAction}:\n${mail.loginUrl}`, t.mailIgnore]
        .join("\n\n")
        .concat("\n"),
      html: layout(
        mail.locale,
        t.mailNoPasswordBody,
        { label: t.mailNoPasswordAction, url: mail.loginUrl },
        [t.mailIgnore],
      ),
    };
  }

  const expiry = interpolate(t.mailExpiry, { minutes: mail.expiresInMinutes });
  return {
    subject: t.mailSubject,
    text: [t.mailIntro, `${t.mailAction}:\n${mail.resetUrl}`, expiry, t.mailIgnore]
      .join("\n\n")
      .concat("\n"),
    html: layout(mail.locale, t.mailIntro, { label: t.mailAction, url: mail.resetUrl }, [
      expiry,
      t.mailIgnore,
    ]),
  };
}
