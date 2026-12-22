import { describe, expect, it } from "vitest";
import { etaMinutes, haversineKm, travelMinutes } from "@/server/domain/eta";
import { buildSchedule, canCancel, statusAt, transitionsBetween } from "@/server/domain/simulator";

describe("eta", () => {
  it("haversine is sane (Bengaluru centre to Koramangala ≈ 5.5 km)", () => {
    expect(haversineKm(12.968, 77.5871, 12.9352, 77.6245)).toBeCloseTo(5.5, 0);
  });
  it("travel = km × 1.3 / 25 km/h", () => expect(travelMinutes(5)).toBe(16));
  it("eta = prep + travel", () => expect(etaMinutes(10, 5)).toBe(26));
});

describe("simulator", () => {
  const t0 = new Date("2026-12-22T10:00:00Z");
  const s = buildSchedule(t0, 15, 16, 0.1);
  it("moves strictly forward through the lifecycle", () => {
    const order = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
    for (let i = 1; i < order.length; i++) expect(new Date(s[order[i]]).getTime()).toBeGreaterThan(new Date(s[order[i - 1]]).getTime());
  });
  it("derives status from time", () => {
    expect(statusAt(s, t0)).toBe("PLACED");
    expect(statusAt(s, new Date(s.PREPARING))).toBe("PREPARING");
    expect(statusAt(s, new Date(t0.getTime() + 3600_000))).toBe("DELIVERED");
  });
  it("lists crossed transitions", () => {
    expect(transitionsBetween("PLACED", "PREPARING")).toEqual(["ACCEPTED", "PREPARING"]);
    expect(transitionsBetween("PREPARING", "ACCEPTED")).toEqual([]);
  });
  it("always leaves a real-time cancel window, even on a fast demo clock", () => {
    const fast = buildSchedule(t0, 15, 16, 0.1, 60);
    expect(new Date(fast.PREPARING).getTime() - t0.getTime()).toBeGreaterThanOrEqual(60_000);
    expect(statusAt(fast, new Date(t0.getTime() + 40_000))).not.toBe("PREPARING");
  });
  it("only allows cancel before preparing", () => {
    expect(canCancel("PLACED")).toBe(true);
    expect(canCancel("ACCEPTED")).toBe(true);
    expect(canCancel("PREPARING")).toBe(false);
    expect(canCancel("CANCELLED")).toBe(false);
  });
});
