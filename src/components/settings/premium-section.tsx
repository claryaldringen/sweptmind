"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { gql } from "@apollo/client";
import { useMutation, useQuery } from "@apollo/client/react";
import { AlertCircle, Check, CreditCard, Crown, ExternalLink, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIsPremium } from "@/hooks/use-is-premium";
import { useTranslations } from "@/lib/i18n";
import { formatIban } from "@/lib/bank-account";

const PAYMENT_REQUEST_FIELDS = gql`
  fragment PremiumPaymentRequest on PaymentRequest {
    id
    plan
    status
    amount
    currency
    variableSymbol
    account
    iban
    qrUrl
    cardUrl
    expiresAt
  }
`;

const SUBSCRIPTION_FIELDS = gql`
  fragment PremiumSubscription on Subscription {
    id
    status
    plan
    paymentMethod
    currentPeriodEnd
    cancelAtPeriodEnd
  }
`;

const GET_PREMIUM_STATUS = gql`
  query GetPremiumStatus {
    subscription {
      ...PremiumSubscription
    }
    stripeSubscription {
      ...PremiumSubscription
    }
    premiumOffer {
      available
      monthlyPrice
      yearlyPrice
      currency
    }
    pendingPremiumPayment {
      ...PremiumPaymentRequest
    }
  }
  ${SUBSCRIPTION_FIELDS}
  ${PAYMENT_REQUEST_FIELDS}
`;

const START_PREMIUM_PAYMENT = gql`
  mutation StartPremiumPayment($plan: String!) {
    startPremiumPayment(plan: $plan) {
      ...PremiumPaymentRequest
    }
  }
  ${PAYMENT_REQUEST_FIELDS}
`;

const CHECK_PAYMENT = gql`
  mutation CheckPayment($id: String!) {
    checkPayment(id: $id) {
      retryAfterSeconds
      request {
        id
        status
      }
    }
  }
`;

const CANCEL_PAYMENT = gql`
  mutation CancelPayment($id: String!) {
    cancelPayment(id: $id)
  }
`;

const CREATE_CUSTOMER_PORTAL_SESSION = gql`
  mutation CreateCustomerPortalSession {
    createCustomerPortalSession
  }
`;

type Plan = "monthly" | "yearly";

interface SubscriptionInfo {
  id: string;
  status: string;
  plan: Plan;
  paymentMethod: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
}

interface PaymentRequestInfo {
  id: string;
  plan: Plan | null;
  status: string;
  amount: string | null;
  currency: string;
  variableSymbol: string;
  account: string;
  iban: string;
  qrUrl: string;
  cardUrl: string | null;
  expiresAt: string | null;
}

interface PremiumStatusData {
  subscription: SubscriptionInfo | null;
  stripeSubscription: SubscriptionInfo | null;
  premiumOffer: { available: boolean; monthlyPrice: number; yearlyPrice: number; currency: string };
  pendingPremiumPayment: PaymentRequestInfo | null;
}

interface CheckPaymentData {
  checkPayment: { retryAfterSeconds: number; request: { id: string; status: string } };
}

const WARNING_CLASS =
  "flex items-center gap-2 rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-700 dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-400";

/**
 * Premium in Settings: until when it is paid, buying or extending it with a one-off
 * payment (bank transfer QR or card, both through Účtárna), and the state of a Stripe
 * subscription from before. The Android/iOS app shows the status only – store rules
 * forbid offering payments outside the store.
 */
export function PremiumSection({ isNativeApp }: { isNativeApp: boolean }) {
  const { t, locale } = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isPremium, refetch: refetchPremium } = useIsPremium();
  const { data, refetch } = useQuery<PremiumStatusData>(GET_PREMIUM_STATUS, {
    fetchPolicy: "cache-and-network",
  });

  const refetchQueries = ["GetPremiumStatus"];
  const [startPayment, { loading: starting }] = useMutation(START_PREMIUM_PAYMENT, {
    refetchQueries,
    awaitRefetchQueries: true,
  });
  const [cancelPayment, { loading: cancelling }] = useMutation(CANCEL_PAYMENT, {
    refetchQueries,
    awaitRefetchQueries: true,
  });
  const [checkPayment, { loading: verifying }] = useMutation<CheckPaymentData>(CHECK_PAYMENT);
  const [createPortalSession, { loading: portalLoading }] = useMutation<{
    createCustomerPortalSession: string;
  }>(CREATE_CUSTOMER_PORTAL_SESSION);

  const [selectedPlan, setSelectedPlan] = useState<Plan>("yearly");
  const [failed, setFailed] = useState(false);
  const [verifyResult, setVerifyResult] = useState<"found" | "not_found" | null>(null);
  // Účtárna says when the bank can be read again; the button counts down to it
  const [cooldown, setCooldown] = useState<{ until: number; total: number } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!cooldown) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((cooldown.until - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) setCooldown(null);
    };
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  const verify = useCallback(
    async (id: string) => {
      try {
        const { data: result } = await checkPayment({ variables: { id } });
        if (!result) return;
        const { request, retryAfterSeconds } = result.checkPayment;
        if (request.status === "paid") {
          setVerifyResult("found");
          refetchPremium();
        } else if (request.status === "pending") {
          setVerifyResult("not_found");
          if (retryAfterSeconds > 0) {
            setSecondsLeft(retryAfterSeconds);
            setCooldown({
              until: Date.now() + retryAfterSeconds * 1000,
              total: retryAfterSeconds,
            });
          }
        }
        await refetch();
      } catch {
        setFailed(true);
      }
    },
    [checkPayment, refetch, refetchPremium],
  );

  // Back from the card payment page (?payment=<id>): see right away whether it went through
  const returnedPayment = searchParams.get("payment");
  const handledReturn = useRef<string | null>(null);
  useEffect(() => {
    if (!returnedPayment || handledReturn.current === returnedPayment) return;
    handledReturn.current = returnedPayment;
    router.replace("/settings", { scroll: false });
    // After the URL is cleaned up; the ref above keeps it to one check per return
    setTimeout(() => void verify(returnedPayment), 0);
  }, [returnedPayment, router, verify]);

  const handleVerify = (id: string) => {
    setVerifyResult(null);
    setFailed(false);
    void verify(id);
  };

  const handleStart = async () => {
    setFailed(false);
    setVerifyResult(null);
    try {
      await startPayment({ variables: { plan: selectedPlan } });
    } catch {
      setFailed(true);
    }
  };

  const handleCancel = async (id: string) => {
    setFailed(false);
    setVerifyResult(null);
    setCooldown(null);
    try {
      await cancelPayment({ variables: { id } });
    } catch {
      setFailed(true);
    }
  };

  const handleManageSubscription = async () => {
    setFailed(false);
    try {
      const { data: result } = await createPortalSession();
      if (result?.createCustomerPortalSession) {
        window.location.href = result.createCustomerPortalSession;
      }
    } catch {
      setFailed(true);
    }
  };

  const subscription = data?.subscription ?? null;
  const stripeSubscription = data?.stripeSubscription ?? null;
  const offer = data?.premiumOffer;
  const pending = isNativeApp ? null : (data?.pendingPremiumPayment ?? null);

  const hasStatus = isPremium && !!subscription;
  // A renewing Stripe subscription already pays for the next period
  const renewsInStripe = !!stripeSubscription && !stripeSubscription.cancelAtPeriodEnd;
  const canPurchase = !isNativeApp && !!offer?.available && !renewsInStripe;

  if (isNativeApp ? !hasStatus : !hasStatus && !stripeSubscription && !canPurchase && !pending) {
    return null;
  }

  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(locale);
  const formatPrice = (amount: number | string, currency: string) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(Number(amount));
  const planLabel = (plan: Plan | null) =>
    plan === "yearly" ? t("premium.planYear") : t("premium.planMonth");

  return (
    <div className="rounded-lg border p-5 md:col-span-2">
      <div className="mb-4 flex items-center gap-2">
        <Crown className="h-5 w-5 text-amber-500" />
        <div>
          <h2 className="text-lg font-semibold">{t("premium.title")}</h2>
          <p className="text-muted-foreground text-sm">{t("premium.subtitle")}</p>
        </div>
      </div>

      <div className="space-y-4">
        {/* ---- What the user has ---- */}
        {hasStatus && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{t("premium.currentPlan")}</span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">
                <Crown className="h-3 w-3" />
                {t("premium.premiumPlan")}
              </span>
            </div>
            <div className="text-muted-foreground space-y-1 text-sm">
              <p>
                {subscription.paymentMethod === "stripe"
                  ? `${subscription.plan === "yearly" ? t("premium.yearly") : t("premium.monthly")} · ${t("premium.paymentMethodCard")}`
                  : t("premium.paymentMethodPrepaid")}
              </p>
              <p>{t("premium.expiresOn", { date: formatDate(subscription.currentPeriodEnd) })}</p>
            </div>
          </div>
        )}

        {/* ---- Stripe subscription from before prepaid periods ---- */}
        {stripeSubscription && (
          <div className="space-y-3">
            {stripeSubscription.status === "past_due" ? (
              <div className={WARNING_CLASS}>
                <AlertCircle className="h-4 w-4 shrink-0" />
                {t("premium.paymentFailed")}
              </div>
            ) : stripeSubscription.cancelAtPeriodEnd ? (
              <div className={WARNING_CLASS}>
                <AlertCircle className="h-4 w-4 shrink-0" />
                {t("premium.cancelledInfo", {
                  date: formatDate(stripeSubscription.currentPeriodEnd),
                })}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                {t("premium.renewsOn", { date: formatDate(stripeSubscription.currentPeriodEnd) })}
              </p>
            )}
            {!isNativeApp && (
              <Button
                variant="outline"
                className="gap-2"
                onClick={handleManageSubscription}
                disabled={portalLoading}
              >
                <ExternalLink className="h-4 w-4" />
                {portalLoading ? t("premium.redirecting") : t("premium.manageSubscription")}
              </Button>
            )}
          </div>
        )}

        {/* ---- What Premium adds ---- */}
        {!isPremium && canPurchase && (
          <div>
            <p className="mb-2 text-sm font-medium">{t("premium.features")}</p>
            <div className="flex items-start gap-2 rounded-md bg-amber-50 p-3 dark:bg-amber-900/10">
              <Paperclip className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="text-sm font-medium">{t("premium.attachments")}</p>
                <p className="text-muted-foreground text-xs">{t("premium.attachmentsDesc")}</p>
              </div>
            </div>
          </div>
        )}

        {/* ---- Buy or extend ---- */}
        {canPurchase && !pending && offer && (
          <div className="space-y-3">
            {isPremium && (
              <div>
                <p className="text-sm font-medium">{t("premium.extend")}</p>
                <p className="text-muted-foreground text-xs">{t("premium.extendDesc")}</p>
              </div>
            )}
            {/* Stacked on phones: a narrow yearly button would let the discount
              badge cover its label. */}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                variant={selectedPlan === "monthly" ? "default" : "outline"}
                onClick={() => setSelectedPlan("monthly")}
                aria-pressed={selectedPlan === "monthly"}
                className="flex-1"
              >
                <div className="text-center">
                  <div className="text-sm">{t("premium.planMonth")}</div>
                  <div className="text-xs opacity-80">
                    {formatPrice(offer.monthlyPrice, offer.currency)}
                  </div>
                </div>
              </Button>
              <Button
                variant={selectedPlan === "yearly" ? "default" : "outline"}
                onClick={() => setSelectedPlan("yearly")}
                aria-pressed={selectedPlan === "yearly"}
                className="relative flex-1"
              >
                <div className="text-center">
                  <div className="text-sm">{t("premium.planYear")}</div>
                  <div className="text-xs opacity-80">
                    {formatPrice(offer.yearlyPrice, offer.currency)}
                  </div>
                </div>
                <span className="absolute -top-2 -right-2 rounded-full bg-green-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {t("premium.yearlyDiscount")}
                </span>
              </Button>
            </div>
            <Button className="w-full gap-2" onClick={handleStart} disabled={starting}>
              <Crown className="h-4 w-4" />
              {t("premium.buy")}
            </Button>
            <p className="text-muted-foreground text-xs">{t("premium.prepaidInfo")}</p>
          </div>
        )}

        {/* ---- A payment that has been started ---- */}
        {pending && (
          <div className="space-y-3 rounded-md border p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium">{t("premium.pendingTitle")}</p>
                <p className="text-muted-foreground text-xs">
                  {planLabel(pending.plan)}
                  {pending.amount && ` · ${formatPrice(pending.amount, pending.currency)}`}
                  {pending.expiresAt &&
                    ` · ${t("premium.payableUntil", { date: formatDate(pending.expiresAt) })}`}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => handleCancel(pending.id)}
                disabled={cancelling}
                aria-label={t("premium.cancelPayment")}
                title={t("premium.cancelPayment")}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              {/* eslint-disable-next-line @next/next/no-img-element -- PNG z vlastního API, next/image ho neoptimalizuje */}
              <img
                src={pending.qrUrl}
                alt={t("premium.qrAlt")}
                width={192}
                height={192}
                className="h-48 w-48 shrink-0 rounded-md bg-white"
              />
              <div className="min-w-0 space-y-3">
                <div>
                  <p className="text-sm font-medium">{t("premium.scanQR")}</p>
                  <p className="text-muted-foreground text-xs">{t("premium.scanQRDesc")}</p>
                </div>
                <dl className="text-muted-foreground space-y-0.5 text-xs">
                  <div>
                    <dt className="inline">{t("premium.account")}: </dt>
                    <dd className="text-foreground inline font-mono select-all">
                      {pending.account}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline">IBAN: </dt>
                    <dd className="text-foreground inline font-mono select-all">
                      {formatIban(pending.iban)}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline">{t("premium.variableSymbol")}: </dt>
                    <dd className="text-foreground inline font-mono select-all">
                      {pending.variableSymbol}
                    </dd>
                  </div>
                  {pending.amount && (
                    <div>
                      <dt className="inline">{t("premium.amount")}: </dt>
                      <dd className="text-foreground inline font-mono select-all">
                        {formatPrice(pending.amount, pending.currency)}
                      </dd>
                    </div>
                  )}
                </dl>
                {pending.cardUrl && (
                  <Button asChild variant="outline" className="gap-2">
                    <a href={pending.cardUrl} rel="noopener noreferrer">
                      <CreditCard className="h-4 w-4" />
                      {t("premium.payByCard")}
                    </a>
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <Button
                variant="outline"
                className="w-full gap-2"
                onClick={() => handleVerify(pending.id)}
                disabled={verifying || secondsLeft > 0}
              >
                <Check className="h-4 w-4" />
                {verifying
                  ? t("premium.verifying")
                  : secondsLeft > 0
                    ? t("premium.nextCheckIn", { seconds: String(secondsLeft) })
                    : t("premium.alreadyPaid")}
              </Button>
              {cooldown && secondsLeft > 0 && (
                <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                  <div
                    className="bg-primary h-full rounded-full transition-all duration-1000 ease-linear"
                    style={{ width: `${(1 - secondsLeft / cooldown.total) * 100}%` }}
                  />
                </div>
              )}
              {verifyResult === "not_found" && (
                <p className="text-muted-foreground text-sm" role="status">
                  {t("premium.paymentNotFound")}
                </p>
              )}
            </div>
          </div>
        )}

        {verifyResult === "found" && (
          <p className="text-sm font-medium text-green-600" role="status">
            {t("premium.paymentFound")}
          </p>
        )}
        {failed && (
          <p className="text-destructive text-sm" role="alert">
            {t("premium.paymentError")}
          </p>
        )}
      </div>
    </div>
  );
}
