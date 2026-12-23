/**
 * Order-status simulator.
 *
 * At placement every order gets a deterministic schedule. Status is a pure function
 * of (schedule, now), and `advance()` persists any newly crossed transitions. No
 * background worker is needed (works on serverless); every read moves the clock.
 */
export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
export type LifecycleStatus = (typeof ORDER_STATUSES)[number];
export type OrderStatus = LifecycleStatus | "CANCELLED";

export const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED"];

export interface Schedule {
  /** ISO timestamps for each lifecycle transition */
  PLACED: string;
  ACCEPTED: string;
  PREPARING: string;
  OUT_FOR_DELIVERY: string;
  DELIVERED: string;
  /** simulated minutes → real seconds factor used */
  scale: number;
}

export function timeScale(): number {
  const v = Number(process.env.SIM_TIME_SCALE ?? "0.1");
  return Number.isFinite(v) && v > 0 ? v : 0.1;
}

/** Said with every order: clock times come sooner than the quoted minutes, which looks like a mistake otherwise. */
export function clockNote(scale: number): string | undefined {
  return scale < 1 ? `Demo: deliveries are simulated ${Math.round(1 / scale)}x faster than real time, so the clock times come sooner than eta_minutes. Quote eta_minutes to the user.` : undefined;
}

/**
 * Real seconds a user always gets to cancel (PLACED/ACCEPTED), however fast the demo clock runs.
 * Delivery apps typically allow about a minute; SIM_CANCEL_WINDOW_SEC overrides it.
 */
export function cancelWindowSec(): number {
  const v = Number(process.env.SIM_CANCEL_WINDOW_SEC ?? "60");
  return Number.isFinite(v) && v >= 0 ? v : 60;
}

/**
 * Simulated-minute offsets: accept at 1, start preparing at 2, leave the kitchen when
 * prep is done (at least 3), deliver after travel. Real offset = simMinutes × 60s × scale,
 * floored so every state is visible for a few seconds even at aggressive scales.
 */
export function buildSchedule(placedAt: Date, prepMinutes: number, travelMin: number, scale = timeScale(), cancelWindow = cancelWindowSec()): Schedule {
  const sim = {
    ACCEPTED: 1,
    PREPARING: 2,
    OUT_FOR_DELIVERY: 2 + Math.max(prepMinutes, 3),
    DELIVERED: 2 + Math.max(prepMinutes, 3) + Math.max(travelMin, 2),
  };
  const minGapSec = 8;
  let prevSec = 0;
  const at = (simMin: number, floorSec = 0) => {
    const sec = Math.max(simMin * 60 * scale, prevSec + minGapSec, floorSec);
    prevSec = sec;
    return new Date(placedAt.getTime() + sec * 1000).toISOString();
  };
  return {
    PLACED: placedAt.toISOString(),
    ACCEPTED: at(sim.ACCEPTED),
    PREPARING: at(sim.PREPARING, cancelWindow),
    OUT_FOR_DELIVERY: at(sim.OUT_FOR_DELIVERY),
    DELIVERED: at(sim.DELIVERED),
    scale,
  };
}

/** Lifecycle status implied by the schedule at time `now`. */
export function statusAt(schedule: Schedule, now: Date): LifecycleStatus {
  let current: LifecycleStatus = "PLACED";
  for (const s of ORDER_STATUSES) {
    if (new Date(schedule[s]).getTime() <= now.getTime()) current = s;
  }
  return current;
}

/** Transitions strictly after `from` up to and including `to`, in order. */
export function transitionsBetween(from: LifecycleStatus, to: LifecycleStatus): LifecycleStatus[] {
  const i = ORDER_STATUSES.indexOf(from);
  const j = ORDER_STATUSES.indexOf(to);
  return j > i ? ORDER_STATUSES.slice(i + 1, j + 1) : [];
}

export function canCancel(status: OrderStatus): boolean {
  return CANCELLABLE.includes(status);
}

export function minutesRemaining(schedule: Schedule, now: Date): number {
  const ms = new Date(schedule.DELIVERED).getTime() - now.getTime();
  // report in *simulated* minutes so the UI matches the quoted ETA
  return Math.max(0, Math.ceil(ms / 1000 / 60 / schedule.scale));
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Restaurant accepted",
  PREPARING: "Being prepared",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
