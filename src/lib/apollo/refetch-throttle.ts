export interface RefetchThrottle {
  /** True when the last run is at least `minIntervalMs` old (or there was none) */
  shouldRun(): boolean;
  /** Records a run that is starting now */
  mark(): void;
}

/** Leading-edge throttle: run immediately if the last run is old enough, otherwise skip. */
export function createRefetchThrottle(
  minIntervalMs: number,
  now: () => number = Date.now,
): RefetchThrottle {
  let last: number | null = null;
  return {
    shouldRun: () => last === null || now() - last >= minIntervalMs,
    mark: () => {
      last = now();
    },
  };
}
