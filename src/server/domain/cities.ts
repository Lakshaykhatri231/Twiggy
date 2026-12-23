/**
 * Supported cities and preset localities (no paid geocoding needed).
 * City "centre" = centroid of that city's restaurants in the dataset; eval-token users live there.
 */
import { dictionary } from "./dictionary";
export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

export interface Locality {
  name: string;
  lat: number;
  lng: number;
}

export const CITY_CENTROIDS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
  Pune: { lat: 18.5116, lng: 73.8745 },
};

export const LOCALITIES: Record<City, Locality[]> = {
  Bengaluru: [
    { name: "Koramangala", lat: 12.9352, lng: 77.6245 },
    { name: "Indiranagar", lat: 12.9784, lng: 77.6408 },
    { name: "Jayanagar", lat: 12.925, lng: 77.5938 },
    { name: "Malleshwaram", lat: 13.0035, lng: 77.571 },
    { name: "MG Road", lat: 12.9756, lng: 77.6066 },
  ],
  Mumbai: [
    { name: "Bandra West", lat: 19.0596, lng: 72.8295 },
    { name: "Andheri East", lat: 19.1136, lng: 72.8697 },
    { name: "Powai", lat: 19.1176, lng: 72.906 },
    { name: "Dadar", lat: 19.0178, lng: 72.8478 },
    { name: "Chembur", lat: 19.0522, lng: 72.9005 },
  ],
  Delhi: [
    { name: "Connaught Place", lat: 28.6315, lng: 77.2167 },
    { name: "Hauz Khas", lat: 28.5494, lng: 77.2001 },
    { name: "Karol Bagh", lat: 28.6519, lng: 77.1909 },
    { name: "Lajpat Nagar", lat: 28.5677, lng: 77.2433 },
    { name: "Rajouri Garden", lat: 28.6415, lng: 77.1209 },
  ],
  Hyderabad: [
    { name: "Banjara Hills", lat: 17.4156, lng: 78.4347 },
    { name: "Ameerpet", lat: 17.4375, lng: 78.4482 },
    { name: "Charminar", lat: 17.3616, lng: 78.4747 },
    { name: "Begumpet", lat: 17.4447, lng: 78.4664 },
    { name: "Dilsukhnagar", lat: 17.3687, lng: 78.5247 },
  ],
  Chennai: [
    { name: "T. Nagar", lat: 13.0418, lng: 80.2341 },
    { name: "Adyar", lat: 13.0012, lng: 80.2565 },
    { name: "Anna Nagar", lat: 13.085, lng: 80.2101 },
    { name: "Mylapore", lat: 13.0368, lng: 80.2676 },
    { name: "Nungambakkam", lat: 13.0569, lng: 80.2425 },
  ],
  Pune: [
    { name: "Koregaon Park", lat: 18.5362, lng: 73.894 },
    { name: "Kothrud", lat: 18.5074, lng: 73.8077 },
    { name: "Viman Nagar", lat: 18.5679, lng: 73.9143 },
    { name: "Shivajinagar", lat: 18.5308, lng: 73.8475 },
    { name: "Hadapsar", lat: 18.5089, lng: 73.926 },
  ],
};

const CITY_ALIASES: Record<string, City> = dictionary({
  bengaluru: "Bengaluru", bangalore: "Bengaluru", blr: "Bengaluru", "bengaluru urban": "Bengaluru",
  mumbai: "Mumbai", bombay: "Mumbai", bom: "Mumbai",
  delhi: "Delhi", "new delhi": "Delhi", ncr: "Delhi", del: "Delhi",
  hyderabad: "Hyderabad", hyd: "Hyderabad", secunderabad: "Hyderabad",
  chennai: "Chennai", madras: "Chennai", maa: "Chennai",
  pune: "Pune", poona: "Pune", pnq: "Pune",
});

export function normalizeCity(input: string | null | undefined): City | null {
  if (typeof input !== "string") return null;
  return CITY_ALIASES[input.toLowerCase().trim().replace(/\s+/g, " ")] ?? null;
}

export function localityFor(city: City, name: string | null | undefined): Locality {
  const found = LOCALITIES[city].find((l) => l.name.toLowerCase() === (name ?? "").toLowerCase());
  return found ?? { name: `${city} centre`, ...CITY_CENTROIDS[city] };
}
