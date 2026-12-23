"use client";

import { gql } from "@apollo/client";
import { useQuery } from "@apollo/client/react";
import { Heart, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { dictionaries, useTranslations } from "@/lib/i18n";
import { DonationPanel } from "./donation-panel";

const DONATION_INFO = gql`
  query DonationInfo {
    donationInfo {
      id
      qrUrl
      iban
      account
      variableSymbol
    }
  }
`;

interface DonationInfo {
  id: string;
  qrUrl: string;
  iban: string;
  account: string;
  variableSymbol: string;
}

interface DonateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DonateDialog({ open, onOpenChange }: DonateDialogProps) {
  const { t, locale } = useTranslations();
  // network-only: a donation that has been paid is replaced by a fresh request
  const { data, loading } = useQuery<{ donationInfo: DonationInfo | null }>(DONATION_INFO, {
    skip: !open,
    fetchPolicy: "network-only",
  });
  const info = data?.donationInfo;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Heart className="h-4 w-4 text-rose-500" />
            {t("donate.title")}
          </DialogTitle>
          <DialogDescription>{t("donate.text")}</DialogDescription>
        </DialogHeader>
        {info ? (
          <DonationPanel
            qrUrl={info.qrUrl}
            iban={info.iban}
            account={info.account}
            variableSymbol={info.variableSymbol}
            texts={dictionaries[locale].donate}
            showDomesticAccount={locale === "cs"}
            variant="dialog"
          />
        ) : loading ? (
          <Loader2 className="text-muted-foreground mx-auto h-6 w-6 animate-spin" />
        ) : (
          <p className="text-muted-foreground text-sm">{t("donate.unavailable")}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
