"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { gql } from "@apollo/client";
import { useMutation } from "@apollo/client/react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import {
  domainErrorKey,
  getDomainError,
  HANDLES_DOMAIN_ERRORS_KEY,
} from "@/lib/apollo/domain-errors";

const ACCEPT_CONNECTION_INVITE = gql`
  mutation AcceptConnectionInvite($token: String!) {
    acceptConnectionInvite(token: $token)
  }
`;

interface AcceptConnectionInviteMutation {
  acceptConnectionInvite: boolean | null;
}

interface AcceptConnectionInviteMutationVariables {
  token: string;
}

interface AcceptButtonProps {
  token: string;
  label: string;
  loadingLabel: string;
}

export function AcceptButton({ token, label, loadingLabel }: AcceptButtonProps) {
  const router = useRouter();
  const { t } = useTranslations();
  const [error, setError] = useState<string | null>(null);

  const [acceptInvite, { loading }] = useMutation<
    AcceptConnectionInviteMutation,
    AcceptConnectionInviteMutationVariables
  >(ACCEPT_CONNECTION_INVITE, {
    onCompleted: () => {
      router.push("/settings");
      router.refresh();
    },
    // Shown inline below, in the visitor's language – no toast on top of it
    context: { [HANDLES_DOMAIN_ERRORS_KEY]: true },
    onError: (err) => {
      const domainError = getDomainError(err);
      setError(t(domainError ? domainErrorKey(domainError) : "errors.unexpected"));
    },
  });

  return (
    <div className="space-y-3">
      {error && (
        <div className="bg-destructive/10 text-destructive rounded-lg px-4 py-3 text-center text-sm">
          {error}
        </div>
      )}
      <Button
        className="h-11 w-full text-base font-semibold"
        disabled={loading}
        onClick={() => {
          setError(null);
          void acceptInvite({ variables: { token } });
        }}
      >
        {loading ? loadingLabel : label}
      </Button>
    </div>
  );
}
