"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { useTranslations } from "@/lib/i18n";
import { domainErrorKey, subscribeDomainErrors } from "@/lib/apollo/domain-errors";

/**
 * Tells the user why the server refused a change (the task is gone, the end date is
 * before the start…). Without it the change would just silently roll back.
 */
export function DomainErrorToaster() {
  const { t } = useTranslations();

  useEffect(
    () =>
      subscribeDomainErrors((error) => {
        const key = domainErrorKey(error);
        // Same id = a repeated rejection replaces the toast instead of stacking
        toast.error(t(key), { id: key });
      }),
    [t],
  );

  return null;
}
