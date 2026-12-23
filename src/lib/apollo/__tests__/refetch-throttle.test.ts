import { describe, expect, it } from "vitest";
import { createRefetchThrottle } from "../refetch-throttle";

describe("createRefetchThrottle", () => {
  it("runs immediately when there was no run yet", () => {
    expect(createRefetchThrottle(60_000, () => 0).shouldRun()).toBe(true);
  });

  it("skips runs younger than the interval and allows older ones", () => {
    let now = 1_000;
    const throttle = createRefetchThrottle(60_000, () => now);
    throttle.mark();

    now += 59_999;
    expect(throttle.shouldRun()).toBe(false);
    now += 1;
    expect(throttle.shouldRun()).toBe(true);

    throttle.mark();
    expect(throttle.shouldRun()).toBe(false);
  });
});
