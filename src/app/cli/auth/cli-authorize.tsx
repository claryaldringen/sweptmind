"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

interface Labels {
  confirm: string;
  description: string;
  authorize: string;
  authorizing: string;
  cancel: string;
  failed: string;
  redirecting: string;
  limitReached: string;
}

/** The confirmation step of `sm login` — the token is created only by the button. */
export function CliAuthorize({
  callback,
  state,
  cancelHref,
  labels,
}: {
  callback: string;
  state: string;
  cancelHref: string;
  labels: Labels;
}) {
  const [status, setStatus] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function authorize() {
    setStatus("working");
    setError(null);
    try {
      const res = await fetch("/api/cli/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callback, state }),
      });
      const json: { redirectUrl?: string; error?: string } = await res.json().catch(() => ({}));
      if (!res.ok || !json.redirectUrl) {
        setError(json.error === "token_limit" ? labels.limitReached : labels.failed);
        setStatus("idle");
        return;
      }
      setStatus("done");
      // Back to the CLI listening on this computer (validated by the server)
      window.location.href = json.redirectUrl;
    } catch {
      setError(labels.failed);
      setStatus("idle");
    }
  }

  if (status === "done") {
    return <p className="text-sm">{labels.redirecting}</p>;
  }

  return (
    <>
      <p className="text-sm font-medium">{labels.confirm}</p>
      <p className="text-muted-foreground text-sm">{labels.description}</p>
      {error && (
        <div className="bg-destructive/10 text-destructive w-full rounded-lg px-4 py-3 text-sm">
          {error}
        </div>
      )}
      <div className="flex gap-2">
        <Button variant="outline" asChild>
          <a href={cancelHref}>{labels.cancel}</a>
        </Button>
        <Button onClick={authorize} disabled={status === "working"}>
          {status === "working" ? labels.authorizing : labels.authorize}
        </Button>
      </div>
    </>
  );
}
