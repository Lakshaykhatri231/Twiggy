export interface Tier {
  key: string;
  name: string;
  rules: string;
  dishes: string[];
  host?: boolean;
}

/** A group order drawn as a steel tiffin carrier: one tier per person, so everyone's food stays their own. */
export function Tiffin({ tiers, empty = 0, label }: { tiers: Tier[]; empty?: number; label: string }) {
  return (
    <figure className="tiffin" aria-label={label}>
      <div className="tiffin-handle" aria-hidden="true" />
      <ul className="tiffin-stack">
        {tiers.map((t) => (
          <li key={t.key} className="tiffin-tier">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-lg font-bold leading-tight">{t.host ? `${t.name}, the host` : t.name}</span>
              <span className="text-[13px] text-[#4a5650]">{t.rules}</span>
            </p>
            <p className="mt-0.5 text-[15px]">{t.dishes.length ? t.dishes.join(", ") : <span className="text-[#4a5650]">Nothing yet</span>}</p>
          </li>
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <li key={i} className="tiffin-tier tiffin-empty">
            <p>Room for a friend</p>
          </li>
        ))}
      </ul>
      <div className="tiffin-base" aria-hidden="true" />
    </figure>
  );
}
