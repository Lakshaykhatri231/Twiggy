import type { ReactNode } from "react";

/** Dishes as they look from above, drawn on a 100 × 100 grid. Scatter is fixed, so server and browser draw the same. */

const at = (i: number, r: number, cx = 50, cy = 50) => {
  const a = i * 2.39996; // golden angle: an even, natural-looking spread
  const d = r * Math.sqrt((i + 0.5) / 100);
  return { x: +(cx + d * Math.cos(a)).toFixed(1), y: +(cy + d * Math.sin(a)).toFixed(1), a: Math.round((i * 137) % 180) };
};

function Katori({ gravy, children, cx = 50, cy = 50, r = 40 }: { gravy: string; children?: ReactNode; cx?: number; cy?: number; r?: number }) {
  return (
    <>
      <circle cx={cx} cy={cy + r * 0.07} r={r} fill="#0b2519" opacity=".35" />
      <circle cx={cx} cy={cy} r={r} fill="#cdd6d1" />
      <circle cx={cx} cy={cy} r={r * 0.95} fill="none" stroke="#f7faf8" strokeWidth={r * 0.05} />
      <circle cx={cx} cy={cy} r={r * 0.84} fill="#8b9993" />
      <circle cx={cx} cy={cy + r * 0.03} r={r * 0.8} fill={gravy} />
      <path d={`M${cx - r * 0.55} ${cy - r * 0.42}A${r * 0.7} ${r * 0.7} 0 0 1 ${cx + r * 0.1} ${cy - r * 0.68}`} fill="none" stroke="#fff" strokeWidth={r * 0.06} strokeLinecap="round" opacity=".5" />
      {children}
    </>
  );
}

function Rice({ base, grains, children }: { base: string; grains: string[]; children?: ReactNode }) {
  return (
    <>
      <path d="M12 54C10 30 30 14 52 14s38 16 37 40-18 34-39 34S14 78 12 54Z" fill="#0b2519" opacity=".3" transform="translate(0 4)" />
      <path d="M12 54C10 30 30 14 52 14s38 16 37 40-18 34-39 34S14 78 12 54Z" fill={base} />
      {Array.from({ length: 74 }, (_, i) => {
        const p = at(i, 41);
        return <ellipse key={i} cx={p.x} cy={p.y} rx="4.2" ry="1.4" fill={grains[i % grains.length]} transform={`rotate(${p.a} ${p.x} ${p.y})`} />;
      })}
      {children}
    </>
  );
}

const leafBits = (n: number, r: number, color = "#3f8f4a", cx = 50, cy = 50) =>
  Array.from({ length: n }, (_, i) => {
    const p = at(i * 7 + 3, r, cx, cy);
    return <path key={i} d={`M${p.x} ${p.y}q4-5 8 0q-4 4-8 0Z`} fill={color} transform={`rotate(${p.a} ${p.x} ${p.y})`} />;
  });

const chunks = (n: number, color: string, edge: string, r = 24, size = 11) =>
  Array.from({ length: n }, (_, i) => {
    const p = at(i * 9 + 4, r);
    return <rect key={i} x={p.x - size / 2} y={p.y - size / 2} width={size} height={size * 0.85} rx="3" fill={color} stroke={edge} strokeWidth="1.2" transform={`rotate(${p.a} ${p.x} ${p.y})`} />;
  });

const egg = (x: number, y: number, a: number) => (
  <g transform={`translate(${x} ${y}) rotate(${a})`}>
    <ellipse rx="12" ry="9" fill="#fffdf4" stroke="#e2dcc4" />
    <circle cx="1.5" r="5" fill="#f3a71c" />
  </g>
);

const nuts = (n: number, r = 34) =>
  Array.from({ length: n }, (_, i) => {
    const p = at(i * 8 + 5, r);
    return <ellipse key={i} cx={p.x} cy={p.y} rx="4" ry="3" fill="#dca65a" stroke="#9a6526" strokeWidth=".8" transform={`rotate(${p.a} ${p.x} ${p.y})`} />;
  });

const vada = (cx: number, cy: number, r: number) => (
  <g key={cx}>
    <circle cx={cx} cy={cy + 3} r={r} fill="#0b2519" opacity=".3" />
    <circle cx={cx} cy={cy} r={r} fill="#b96d1f" />
    <circle cx={cx - 1} cy={cy - 1} r={r * 0.88} fill="#d68a32" />
    <circle cx={cx} cy={cy} r={r * 0.3} fill="#1f4d3a" stroke="#9a5717" strokeWidth="2.5" />
    {[0, 1, 2, 3, 4, 5, 6].map((i) => {
      const a = (i / 7) * 6.283;
      return <circle key={i} cx={+(cx + r * 0.62 * Math.cos(a)).toFixed(1)} cy={+(cy + r * 0.62 * Math.sin(a)).toFixed(1)} r="1.5" fill="#8c4c12" />;
    })}
  </g>
);

const ART: Record<string, ReactNode> = {
  "Masala Dosa": (
    <>
      <path d="M4 66 76 12c9-5 18 5 11 13L20 83C10 90-4 75 4 66Z" fill="#0b2519" opacity=".3" transform="translate(1 5)" />
      <path d="M4 66 76 12c9-5 18 5 11 13L20 83C10 90-4 75 4 66Z" fill="#dd9a3c" />
      <path d="M9 67 78 16M13 73 83 20M17 79 87 25" stroke="#a9621c" strokeWidth="1.6" strokeDasharray="13 5 4 6" opacity=".75" />
      <path d="M8 62 74 14" stroke="#f6c877" strokeWidth="3" strokeLinecap="round" />
      <Katori cx={76} cy={74} r={19} gravy="#f4f0dd">{leafBits(3, 9, "#4b8a3c", 76, 74)}</Katori>
    </>
  ),
  "Idli Sambar": (
    <>
      {[[30, 32], [66, 30], [34, 69]].map(([x, y]) => (
        <g key={`${x}`}>
          <circle cx={x} cy={y + 4} r="19" fill="#0b2519" opacity=".3" />
          <circle cx={x} cy={y} r="19" fill="#e9e6d8" />
          <circle cx={x - 1} cy={y - 2} r="15.5" fill="#fbfaf2" />
        </g>
      ))}
      <Katori cx={71} cy={71} r={21} gravy="#c4661c">{leafBits(4, 11, "#4b8a3c", 71, 71)}</Katori>
    </>
  ),
  "Medu Vada": <>{[vada(32, 35, 23), vada(69, 40, 23), vada(46, 72, 22)]}</>,
  "Lemon Rice": (
    <Rice base="#e9b51d" grains={["#f8d653", "#ffe588", "#dfa413"]}>
      {nuts(6)}
      {leafBits(6, 34)}
    </Rice>
  ),
  "Paneer Butter Masala": (
    <Katori gravy="#dd6a22">
      {chunks(6, "#fff6e0", "#e8cf9c")}
      <path d="M33 60c8 8 26 7 32-4" fill="none" stroke="#fff3dc" strokeWidth="2.5" strokeLinecap="round" />
      {leafBits(4, 22)}
    </Katori>
  ),
  "Butter Chicken": (
    <Katori gravy="#c8431a">
      {chunks(5, "#a9541f", "#7d3610", 24, 14)}
      <path d="M31 50c6-16 32-16 36 0s-20 18-24 6" fill="none" stroke="#ffe9cf" strokeWidth="3" strokeLinecap="round" />
    </Katori>
  ),
  "Hyderabadi Chicken Biryani": (
    <Rice base="#d99a35" grains={["#fff3d2", "#f3c25a", "#c9731d", "#fdf8e6"]}>
      <path d="M36 60c-4-14 10-26 22-20s10 22-2 27c-8 3-17 1-20-7Z" fill="#8f3f12" />
      <path d="M41 56c0-9 8-14 15-11" fill="none" stroke="#c46a2b" strokeWidth="3" strokeLinecap="round" />
      <path d="m62 62 14 13" stroke="#fbf4e2" strokeWidth="6" strokeLinecap="round" />
      {leafBits(6, 36)}
    </Rice>
  ),
  "Egg Fried Rice": (
    <Rice base="#d9b277" grains={["#f7e7c3", "#e6c389", "#fff6e0"]}>
      {egg(38, 40, -20)}
      {egg(62, 58, 30)}
      {leafBits(7, 36)}
    </Rice>
  ),
  "Prawn Curry": (
    <Katori gravy="#d2571b">
      {[[38, 42, 0], [62, 44, 100], [49, 64, 220]].map(([x, y, a]) => (
        <g key={x} transform={`translate(${x} ${y}) rotate(${a})`} fill="none" strokeLinecap="round">
          <path d="M-9 5A11 11 0 1 1 9 5" stroke="#f79a76" strokeWidth="7" />
          <path d="M-7-6-10-9M0-10V-6M7-7 5-4" stroke="#c65532" strokeWidth="1.5" />
          <path d="m9 5 5 4M9 5l0 6" stroke="#e0653d" strokeWidth="2.5" />
        </g>
      ))}
    </Katori>
  ),
  "Fish Fry": (
    <>
      <g transform="rotate(-18 50 50)">
        <path d="M8 54c14-26 46-28 64-6l18-13c-3 9-3 21 0 32L72 58C54 80 22 78 8 54Z" fill="#0b2519" opacity=".3" transform="translate(1 5)" />
        <path d="M8 54c14-26 46-28 64-6l18-13c-3 9-3 21 0 32L72 58C54 80 22 78 8 54Z" fill="#a84a16" />
        <path d="M31 40c4 8 4 19 0 27M43 37c5 9 5 23 0 32M55 40c4 8 4 18 0 26" fill="none" stroke="#e08a3c" strokeWidth="3" strokeLinecap="round" />
        <circle cx="20" cy="51" r="2.6" fill="#2a1206" />
      </g>
      <g transform="translate(74 80)">
        <circle r="12" fill="#f2cf2d" />
        <circle r="9.5" fill="#fbec94" />
        <path d="M0-9V9M-8-4 8 4M-8 4 8-4" stroke="#f2cf2d" strokeWidth="1.6" />
      </g>
    </>
  ),
  "Kung Pao Chicken": (
    <Katori gravy="#6f2410">
      {chunks(6, "#b5602a", "#7a3712", 25, 12)}
      {nuts(6, 27)}
      <path d="M34 62c5-1 9-4 11-9M58 33c4 2 9 1 12-2" stroke="#d92a1c" strokeWidth="4" strokeLinecap="round" fill="none" />
    </Katori>
  ),
  "Veg Hakka Noodles": (
    <>
      <circle cx="50" cy="55" r="38" fill="#0b2519" opacity=".3" />
      <circle cx="50" cy="50" r="38" fill="#c98a3a" />
      <g fill="none" stroke="#efc474" strokeWidth="3.6" strokeLinecap="round">
        <path d="M18 44c10-20 34-26 48-12s4 34-12 34-22-16-10-22 22 4 16 12" />
        <path d="M22 62c10 20 40 24 54 4M30 28c16-12 40-8 48 14M24 52c4 16 20 28 38 24M46 20c22-4 40 14 38 36" />
        <path d="M34 40c14-10 34 0 32 16" stroke="#fbdc9a" />
      </g>
      <path d="m32 34 12 5M66 28l4 11M60 72l12-5M28 66l9 4" stroke="#e0502a" strokeWidth="3.5" strokeLinecap="round" />
      {leafBits(5, 34, "#58a34a")}
    </>
  ),
  "Vada Pav": (
    <>
      <ellipse cx="50" cy="60" rx="40" ry="32" fill="#0b2519" opacity=".3" />
      <path d="M11 60c0 16 78 16 78 0v-8H11Z" fill="#e6b56a" />
      <path d="M9 53c8 9 16-3 26 4s18-5 28 2 18-4 28-6c-6-9-76-9-82 0Z" fill="#6fae3f" />
      <circle cx="50" cy="52" r="26" fill="#cf8427" />
      <path d="M12 48c0-24 18-34 38-34s38 10 38 34c-14 7-62 7-76 0Z" fill="#c67a2c" />
      <path d="M20 40c3-13 15-19 29-19" fill="none" stroke="#efb469" strokeWidth="5" strokeLinecap="round" />
      <path d="m70 74 16 9" stroke="#3f8f33" strokeWidth="5" strokeLinecap="round" />
    </>
  ),
  "Pani Puri": (
    <>
      {[[32, 32], [68, 31], [31, 69], [67, 70]].map(([x, y]) => (
        <g key={`${x}${y}`}>
          <circle cx={x} cy={y + 3} r="18" fill="#0b2519" opacity=".3" />
          <circle cx={x} cy={y} r="18" fill="#dc9d43" />
          <path d={`M${x - 12} ${y - 5}a13 13 0 0 1 9-8`} stroke="#f8d695" strokeWidth="3" fill="none" strokeLinecap="round" />
          <ellipse cx={x + 1} cy={y + 2} rx="9.5" ry="8.5" fill="#6d3f10" />
          <ellipse cx={x + 1} cy={y + 3} rx="7.5" ry="6.5" fill="#7ea52c" />
          <circle cx={x - 1} cy={y + 2} r="2" fill="#f0dca0" />
        </g>
      ))}
    </>
  ),
  "Gulab Jamun": (
    <Katori gravy="#cf8d2c">
      {[[40, 40], [61, 44], [47, 62]].map(([x, y]) => (
        <g key={x}>
          <circle cx={x} cy={y} r="11.5" fill="#5e230c" />
          <circle cx={x - 3} cy={y - 4} r="4" fill="#a85425" />
        </g>
      ))}
    </Katori>
  ),
  Rasmalai: (
    <Katori gravy="#f7e3a1">
      {[[40, 42], [62, 48], [44, 64]].map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r="11.5" fill="#fff8dd" stroke="#e8cd7c" strokeWidth="1.5" />
      ))}
      {leafBits(6, 22, "#7fa23a")}
    </Katori>
  ),
};

export const LEAF_DISHES = [
  "Masala Dosa", "Butter Chicken", "Lemon Rice", "Gulab Jamun", "Veg Hakka Noodles", "Prawn Curry", "Idli Sambar", "Vada Pav",
  "Rasmalai", "Medu Vada", "Paneer Butter Masala", "Fish Fry", "Pani Puri", "Egg Fried Rice", "Hyderabadi Chicken Biryani", "Kung Pao Chicken",
];

export function DishArt({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className="block size-full overflow-visible">
      {ART[name]}
    </svg>
  );
}
