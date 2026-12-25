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
  registerInputSchema,
} from "../graphql-validators";
import { loginSchema, registerSchema, PASSWORD_MAX_LENGTH } from "../validators";

describe("délka hesla", () => {
  const account = { name: "Test User", email: "test@example.com" };

  it("registrace na serveru i ve formuláři bere heslo 8–128 znaků", () => {
    expect(PASSWORD_MAX_LENGTH).toBe(128);
    for (const schema of [registerInputSchema, registerSchema]) {
      expect(schema.safeParse({ ...account, password: "x".repeat(7) }).success).toBe(false);
      expect(schema.safeParse({ ...account, password: "x".repeat(8) }).success).toBe(true);
      expect(schema.safeParse({ ...account, password: "x".repeat(128) }).success).toBe(true);
      expect(schema.safeParse({ ...account, password: "x".repeat(129) }).success).toBe(false);
    }
  });

  it("přihlášení pustí každé heslo, které projde registrací, a delší ne", () => {
    const login = (password: string) =>
      loginSchema.safeParse({ email: account.email, password }).success;
    expect(login("x".repeat(128))).toBe(true);
    expect(login("x".repeat(129))).toBe(false);
  });
});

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
