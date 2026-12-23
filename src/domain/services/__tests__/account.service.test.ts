import { describe, it, expect, vi, beforeEach } from "vitest";
import { AccountService, EmailMismatchError } from "../account.service";
import type { IBlobStorage } from "../../ports/blob-storage";
import type { IPaymentGateway } from "../../ports/payment-gateway";
import type { IAttachmentRepository } from "../../repositories/attachment.repository";
import type { ISubscriptionRepository } from "../../repositories/subscription.repository";
import type { IUserRepository } from "../../repositories/user.repository";
import type { Subscription } from "../../entities/subscription";

function makeSubscription(overrides: Partial<Subscription> = {}): Subscription {
  return {
    id: "sub-1",
    userId: "user-1",
    status: "active",
    plan: "monthly",
    paymentMethod: "stripe",
    stripeCustomerId: "cus_123",
    stripeSubscriptionId: "sub_123",
    cancelAtPeriodEnd: false,
    stripeEventAt: null,
    currentPeriodStart: new Date("2026-01-01"),
    currentPeriodEnd: new Date("2026-02-01"),
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    ...overrides,
  };
}

describe("AccountService.deleteAccount", () => {
  let userRepo: Pick<IUserRepository, "findById" | "delete">;
  let subscriptionRepo: Pick<ISubscriptionRepository, "findStripeByUser">;
  let paymentGateway: Pick<IPaymentGateway, "cancelSubscription">;
  let attachmentRepo: Pick<IAttachmentRepository, "findBlobUrlsByUser">;
  let blobStorage: Pick<IBlobStorage, "delete">;
  let pendingPayments: { cancelAllForUser: (userId: string) => Promise<void> };
  let service: AccountService;

  beforeEach(() => {
    userRepo = {
      findById: vi.fn().mockResolvedValue({ id: "user-1", email: "Martin@Example.com" }),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    subscriptionRepo = { findStripeByUser: vi.fn().mockResolvedValue([]) };
    pendingPayments = { cancelAllForUser: vi.fn().mockResolvedValue(undefined) };
    paymentGateway = { cancelSubscription: vi.fn().mockResolvedValue(undefined) };
    attachmentRepo = { findBlobUrlsByUser: vi.fn().mockResolvedValue([]) };
    blobStorage = { delete: vi.fn().mockResolvedValue(undefined) };
    service = new AccountService(
      userRepo as IUserRepository,
      subscriptionRepo as ISubscriptionRepository,
      paymentGateway as IPaymentGateway,
      attachmentRepo as IAttachmentRepository,
      blobStorage as IBlobStorage,
      pendingPayments,
    );
  });

  it("deletes the user when the confirmation email matches, ignoring case and spaces", async () => {
    await service.deleteAccount("user-1", "  martin@example.COM ");

    expect(userRepo.delete).toHaveBeenCalledWith("user-1");
  });

  it("refuses a wrong confirmation email and keeps the account", async () => {
    await expect(service.deleteAccount("user-1", "someone@else.com")).rejects.toBeInstanceOf(
      EmailMismatchError,
    );
    expect(userRepo.delete).not.toHaveBeenCalled();
  });

  it("refuses an unknown user", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(undefined);

    await expect(service.deleteAccount("user-1", "martin@example.com")).rejects.toThrow(
      "User not found",
    );
  });

  it("cancels every live Stripe subscription before deleting", async () => {
    vi.mocked(subscriptionRepo.findStripeByUser).mockResolvedValue([
      makeSubscription({ id: "a", stripeSubscriptionId: "sub_active" }),
      makeSubscription({ id: "b", stripeSubscriptionId: "sub_past_due", status: "past_due" }),
      makeSubscription({ id: "c", stripeSubscriptionId: "sub_ending", cancelAtPeriodEnd: true }),
      makeSubscription({ id: "d", stripeSubscriptionId: "sub_gone", status: "expired" }),
      makeSubscription({
        id: "e",
        stripeSubscriptionId: "sub_ended",
        status: "canceled",
        currentPeriodEnd: new Date("2020-01-01"),
      }),
    ]);

    await service.deleteAccount("user-1", "martin@example.com");

    expect(vi.mocked(paymentGateway.cancelSubscription).mock.calls.map(([id]) => id)).toEqual([
      "sub_active",
      "sub_past_due",
      "sub_ending",
    ]);
    expect(vi.mocked(paymentGateway.cancelSubscription).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(userRepo.delete).mock.invocationCallOrder[0],
    );
  });

  it("keeps the account when Stripe cancellation fails", async () => {
    vi.mocked(subscriptionRepo.findStripeByUser).mockResolvedValue([makeSubscription()]);
    vi.mocked(paymentGateway.cancelSubscription).mockRejectedValue(new Error("Stripe down"));

    await expect(service.deleteAccount("user-1", "martin@example.com")).rejects.toThrow(
      "Stripe down",
    );
    expect(userRepo.delete).not.toHaveBeenCalled();
  });

  it("cancels the pending payment requests before deleting", async () => {
    await service.deleteAccount("user-1", "martin@example.com");

    expect(pendingPayments.cancelAllForUser).toHaveBeenCalledWith("user-1");
    expect(vi.mocked(pendingPayments.cancelAllForUser).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(userRepo.delete).mock.invocationCallOrder[0],
    );
  });

  it("deletes the account even when the payment requests cannot be cancelled", async () => {
    vi.mocked(pendingPayments.cancelAllForUser).mockRejectedValue(new Error("Účtárna down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await service.deleteAccount("user-1", "martin@example.com");

    expect(userRepo.delete).toHaveBeenCalledWith("user-1");
  });

  it("deletes attachment files collected before the user, even if one of them fails", async () => {
    vi.mocked(attachmentRepo.findBlobUrlsByUser).mockResolvedValue([
      "/uploads/attachments/a.pdf",
      "/uploads/attachments/b.png",
    ]);
    vi.mocked(blobStorage.delete).mockRejectedValueOnce(new Error("EACCES"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await service.deleteAccount("user-1", "martin@example.com");

    expect(vi.mocked(attachmentRepo.findBlobUrlsByUser).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(userRepo.delete).mock.invocationCallOrder[0],
    );
    expect(blobStorage.delete).toHaveBeenCalledWith("/uploads/attachments/a.pdf");
    expect(blobStorage.delete).toHaveBeenCalledWith("/uploads/attachments/b.png");
  });
});
