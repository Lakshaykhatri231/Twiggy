/**
 * Delivery ETA = prep_minutes + travel time from restaurant to the user's address.
 * Travel: haversine distance × 1.3 road-winding factor at an average 25 km/h city speed.
 */
export const ROAD_FACTOR = 1.3;
export const AVG_SPEED_KMH = 25;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

export function travelMinutes(distanceKm: number): number {
  return Math.max(1, Math.ceil(((distanceKm * ROAD_FACTOR) / AVG_SPEED_KMH) * 60));
}

export function etaMinutes(prepMinutes: number, distanceKm: number): number {
  return prepMinutes + travelMinutes(distanceKm);
}

/** Order ETA: kitchen prepares items in parallel, so the slowest item dominates. */
export function orderEtaMinutes(itemPrepMinutes: number[], distanceKm: number): number {
  const prep = itemPrepMinutes.length ? Math.max(...itemPrepMinutes) : 0;
  return etaMinutes(prep, distanceKm);
}

export function roundKm(km: number) {
  return Math.round(km * 10) / 10;
}
