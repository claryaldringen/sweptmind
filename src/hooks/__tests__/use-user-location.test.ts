// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useUserLocation } from "../use-user-location";

type Success = (pos: { coords: { latitude: number; longitude: number } }) => void;

let onFix: Success | null = null;
const watchPosition = vi.fn((success: Success, _error?: unknown, _options?: PositionOptions) => {
  onFix = success;
  return 7;
});
const clearWatch = vi.fn();
const getCurrentPosition = vi.fn();

function fix(latitude: number, longitude: number) {
  act(() => onFix!({ coords: { latitude, longitude } }));
}

/** Roughly `metres` north of the given latitude. */
const north = (latitude: number, metres: number) => latitude + metres / 111_320;

beforeEach(() => {
  onFix = null;
  watchPosition.mockClear();
  clearWatch.mockClear();
  localStorage.clear();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { watchPosition, clearWatch, getCurrentPosition },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useUserLocation", () => {
  it("nesleduje polohu, dokud o to nikdo nepožádá", () => {
    renderHook(() => useUserLocation());
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it("sleduje s nízkou přesností a jen jedním watchem", () => {
    const { result } = renderHook(() => useUserLocation());

    act(() => result.current.startTracking());
    act(() => result.current.startTracking());

    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(watchPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: false });
    expect(result.current.isTracking).toBe(true);
  });

  it("ignoruje posun pod 50 m – stav ani localStorage se nemění", () => {
    const { result } = renderHook(() => useUserLocation());
    act(() => result.current.startTracking());

    fix(50, 14);
    const first = result.current.position;
    expect(first).toEqual({ latitude: 50, longitude: 14 });

    const setItem = vi.spyOn(Storage.prototype, "setItem");
    fix(north(50, 20), 14);
    fix(north(50, 45), 14);

    expect(result.current.position).toBe(first);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("posun o 50 m a víc polohu aktualizuje a uloží", () => {
    const { result } = renderHook(() => useUserLocation());
    act(() => result.current.startTracking());

    fix(50, 14);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    fix(north(50, 80), 14);

    expect(result.current.position?.latitude).toBeCloseTo(north(50, 80), 6);
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it("drobné posuny se nesčítají do tichého driftu – měří se od poslední přijaté polohy", () => {
    const { result } = renderHook(() => useUserLocation());
    act(() => result.current.startTracking());

    fix(50, 14);
    fix(north(50, 30), 14);
    fix(north(50, 60), 14);

    expect(result.current.position?.latitude).toBeCloseTo(north(50, 60), 6);
  });

  it("stopTracking zruší watch", () => {
    const { result } = renderHook(() => useUserLocation());
    act(() => result.current.startTracking());
    act(() => result.current.stopTracking());

    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(result.current.isTracking).toBe(false);
  });
});
