import { describe, expect, it } from "vitest";
import { USER_LOCALES } from "@/domain/entities/user";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { composePasswordResetMail } from "../password-reset-mail";

const resetUrl = "https://sweptmind.test/reset-password?token=AbC_dEf-123&x=1";

describe("composePasswordResetMail", () => {
  it.each(USER_LOCALES)("odkaz na nové heslo v jazyce %s – text i HTML", (locale) => {
    const t = dictionaries[locale].passwordReset;

    const mail = composePasswordResetMail({
      kind: "reset",
      locale,
      resetUrl,
      expiresInMinutes: 60,
    });

    expect(mail.subject).toBe(t.mailSubject);
    expect(mail.text).toContain(t.mailIntro);
    expect(mail.text).toContain(resetUrl);
    expect(mail.text).toContain("60");
    expect(mail.text).toContain(t.mailIgnore);
    expect(mail.text).not.toContain("{minutes}");
    expect(mail.html).toContain(`<html lang="${locale}">`);
    expect(mail.html).toContain(
      'href="https://sweptmind.test/reset-password?token=AbC_dEf-123&amp;x=1"',
    );
    expect(mail.html).not.toContain("{minutes}");
  });

  it.each(USER_LOCALES)("účet bez hesla v jazyce %s – bez odkazu na nové heslo", (locale) => {
    const t = dictionaries[locale].passwordReset;

    const mail = composePasswordResetMail({
      kind: "no-password",
      locale,
      loginUrl: "https://sweptmind.test/login",
    });

    expect(mail.text).toContain(t.mailNoPasswordBody);
    expect(mail.text).toContain("https://sweptmind.test/login");
    expect(mail.text).not.toContain("reset-password");
    expect(mail.html).toContain('href="https://sweptmind.test/login"');
    expect(mail.html).not.toContain("reset-password");
  });

  it("text ze slovníku i adresu do HTML escapuje", () => {
    const mail = composePasswordResetMail({
      kind: "reset",
      locale: "fr",
      resetUrl: 'https://sweptmind.test/?a="><script>',
      expiresInMinutes: 60,
    });

    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&quot;&gt;&lt;script&gt;");
  });

  it("český text používá krátkou pomlčku, ne dlouhou", () => {
    expect(Object.values(dictionaries.cs.passwordReset).join(" ")).not.toContain("—");
  });
});
