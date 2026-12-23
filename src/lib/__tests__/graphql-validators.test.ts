import { describe, it, expect } from "vitest";
import {
  updateStepSchema,
  listGroupNameSchema,
  reorderItemsSchema,
  idListSchema,
  shareTaskSchema,
  inviteTokenSchema,
  sharingTargetListSchema,
  completeOnboardingSchema,
} from "../graphql-validators";

describe("validace vstupů – kroky, skupiny, sdílení, onboarding", () => {
  it("název kroku: 1–500 znaků", () => {
    expect(updateStepSchema.safeParse({ id: "s1", title: "Koupit mléko" }).success).toBe(true);
    expect(updateStepSchema.safeParse({ id: "s1", title: "" }).success).toBe(false);
    expect(updateStepSchema.safeParse({ id: "s1", title: "x".repeat(501) }).success).toBe(false);
  });

  it("název skupiny: ořízne mezery, 1–200 znaků", () => {
    expect(listGroupNameSchema.parse("  Práce  ")).toBe("Práce");
    expect(listGroupNameSchema.safeParse("   ").success).toBe(false);
    expect(listGroupNameSchema.safeParse("x".repeat(201)).success).toBe(false);
  });

  it("přeřazení a hromadné mazání mají strop na počet položek", () => {
    const item = { id: "a", sortOrder: 1 };
    expect(reorderItemsSchema.safeParse([item]).success).toBe(true);
    expect(reorderItemsSchema.safeParse([{ id: "a", sortOrder: 1.5 }]).success).toBe(false);
    expect(reorderItemsSchema.safeParse(Array(1001).fill(item)).success).toBe(false);
    expect(idListSchema.safeParse(Array(1001).fill("a")).success).toBe(false);
  });

  it("sdílení: id a token nesmí být prázdné ani přerostlé", () => {
    expect(shareTaskSchema.safeParse({ taskId: "t", targetUserId: "u" }).success).toBe(true);
    expect(shareTaskSchema.safeParse({ taskId: "", targetUserId: "u" }).success).toBe(false);
    expect(shareTaskSchema.safeParse({ taskId: "t", targetUserId: "u".repeat(101) }).success).toBe(
      false,
    );
    expect(inviteTokenSchema.safeParse("x".repeat(101)).success).toBe(false);
    expect(sharingTargetListSchema.safeParse({ connectionId: "c", listId: null }).success).toBe(
      true,
    );
  });

  it("onboarding: délky, kontext zařízení, souřadnice a počet seznamů", () => {
    const list = { name: "Práce", icon: "briefcase", deviceContext: "computer", location: null };
    expect(completeOnboardingSchema.safeParse({ lists: [list] }).success).toBe(true);
    expect(
      completeOnboardingSchema.safeParse({ lists: [{ ...list, name: "x".repeat(201) }] }).success,
    ).toBe(false);
    expect(
      completeOnboardingSchema.safeParse({ lists: [{ ...list, deviceContext: "fridge" }] }).success,
    ).toBe(false);
    expect(
      completeOnboardingSchema.safeParse({
        lists: [{ ...list, location: { name: "X", latitude: 120, longitude: 14 } }],
      }).success,
    ).toBe(false);
    expect(completeOnboardingSchema.safeParse({ lists: Array(51).fill(list) }).success).toBe(false);
  });
});
