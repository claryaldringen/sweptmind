import type { AiUsage } from "../entities/ai-usage";

export interface IAiUsageRepository {
  getByUserAndMonth(userId: string, yearMonth: string): Promise<AiUsage | undefined>;
  /**
   * Atomically takes one analysis out of the month's budget. Returns false — and counts
   * nothing — when `limit` is already used up, however many requests race for the last one.
   */
  reserve(userId: string, yearMonth: string, limit: number): Promise<boolean>;
  /** Gives back one reserved analysis (never below zero). */
  release(userId: string, yearMonth: string): Promise<void>;
}
