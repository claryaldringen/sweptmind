import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { auth } from "@/lib/auth";
import { services } from "@/infrastructure/container";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { interpolate } from "@/lib/i18n/interpolate";
import { getRequestLocale } from "@/lib/i18n/server";
import { Button } from "@/components/ui/button";
import { AcceptButton } from "./accept-button";

interface InvitePageProps {
  params: Promise<{ token: string }>;
}

export default async function InvitePage({ params }: InvitePageProps) {
  const { token } = await params;

  const dict = dictionaries[await getRequestLocale()];
  const t = dict.sharing;

  const session = await auth();
  const userId = session?.user?.id ?? null;
  const preview = await services.connection.getInvitePreview(token, userId);

  // Invalid or expired invite
  if (preview.status === "invalid") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
        <Link href="/" className="mb-8 flex items-center gap-2.5">
          <CheckCircle2 className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
          <span className="text-xl font-semibold tracking-tight">SweptMind</span>
        </Link>
        <div className="w-full max-w-[400px]">
          <div className="bg-destructive/10 text-destructive rounded-lg px-6 py-4 text-center">
            <p className="font-medium">{t.inviteInvalid}</p>
          </div>
          <div className="mt-6 text-center">
            <Link
              href="/"
              className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4"
            >
              {dict.common.notFoundBackHome}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const errorMessage =
    preview.viewer === "own"
      ? t.inviteInvalid
      : preview.viewer === "connected"
        ? t.alreadyConnected
        : null;

  const inviteTitle = interpolate(t.inviteTitle, {
    name: preview.inviterName ?? t.inviteSomeone,
  });

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <Link href="/" className="mb-8 flex items-center gap-2.5">
        <CheckCircle2 className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
        <span className="text-xl font-semibold tracking-tight">SweptMind</span>
      </Link>

      <div className="w-full max-w-[400px]">
        <h1 className="mb-2 text-center text-[28px] font-bold">{inviteTitle}</h1>

        {preview.viewer === "anonymous" ? (
          <>
            <p className="text-muted-foreground mb-8 text-center text-sm">{t.inviteSubtitle}</p>
            <div className="space-y-3">
              <Button asChild className="h-11 w-full text-base font-semibold">
                <Link href={`/login?callbackUrl=/invite/${token}`}>{t.inviteLogin}</Link>
              </Button>
              <Button asChild variant="outline" className="h-11 w-full text-base font-semibold">
                <Link href={`/register?callbackUrl=/invite/${token}`}>{t.inviteRegister}</Link>
              </Button>
            </div>
          </>
        ) : errorMessage ? (
          <>
            <div className="bg-destructive/10 text-destructive mt-4 rounded-lg px-4 py-3 text-center text-sm">
              {errorMessage}
            </div>
            <div className="mt-6 text-center">
              <Link
                href="/settings"
                className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4"
              >
                {dict.common.notFoundBackHome}
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="text-muted-foreground mb-8 text-center text-sm">{t.sharedTasks}</p>
            <AcceptButton token={token} label={t.inviteAccept} loadingLabel={dict.common.loading} />
          </>
        )}
      </div>
    </div>
  );
}
