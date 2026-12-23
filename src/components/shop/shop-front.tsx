import type { CSSProperties, ReactNode } from "react";

/** Each cuisine paints its board in its own colour and hangs its own sign. Drawn on a 48 × 48 grid, lines only. */
const SHOPS: Record<string, { board: string; art: ReactNode }> = {
  // a dosa rolled over its plate, with a chutney bowl
  "South Indian": { board: "#1f4d3a", art: <><path d="M5 27 36 9c5-2 8 4 4 7L12 34c-6 3-11-4-7-7Z" /><path d="M12 24c3 1 5 4 5 7M20 19c3 1 5 4 5 7M28 14c3 1 5 4 5 7" /><path d="M27 33h15c0 5-3 8-7.5 8S27 38 27 33Z" /><path d="M5 41h16" /></> },
  // a handled kadai with steam
  "North Indian": { board: "#7a3418", art: <><path d="M8 24h32c0 10-7 16-16 16S8 34 8 24Z" /><path d="M8 26c-5 0-5-6 0-5M40 26c5 0 5-6 0-5" /><path d="M17 17c-3-4 3-5 0-10M24 17c-3-4 3-5 0-10M31 17c-3-4 3-5 0-10" /></> },
  // a bowl of noodles with chopsticks
  Chinese: { board: "#5b2146", art: <><path d="M6 25h36c0 9-6 15-12 16H18C12 40 6 34 6 25Z" /><path d="M11 25c0-7 8-7 8 0M19 25c0-7 9-7 9 0M28 25c0-7 8-7 8 0" /><path d="M23 17 42 5M28 18 44 9" /></> },
  // a sealed dum handi
  Biryani: { board: "#66450c", art: <><path d="M12 20c-6 5-6 21 12 21s18-16 12-21" /><path d="M9 20h30M13 20c0-7 22-7 22 0" /><path d="M24 14v-4M21 9h6" /><path d="M14 30c3-3 5 3 8 0s5 3 8 0 4 1 5 0" /></> },
  // a pani puri with its splash
  "Street Food": { board: "#17506a", art: <><path d="M10 27c0-10 6-16 14-16s14 6 14 16-6 14-14 14-14-4-14-14Z" /><path d="M16 21c3-4 13-4 16 0 1 4-17 4-16 0Z" /><path d="M24 7V3M14 10l-3-3M34 10l3-3M8 18l-4-1M40 18l4-1" /></> },
  // a sprig of leaves
  Healthy: { board: "#3d5c16", art: <><path d="M24 43V17" /><path d="M24 20C14 20 11 13 12 5c8 1 13 6 12 15ZM24 28c0-8 5-13 14-13 0 9-6 14-14 13ZM24 37c-1-7-7-10-14-9 1 7 7 11 14 9Z" /></> },
  // a fish over waves
  Seafood: { board: "#1d3f78", art: <><path d="M7 20c7-11 21-11 27 0-6 11-20 11-27 0Z" /><path d="m34 20 8-7v14ZM15 17v1M21 13c3 4 3 10 0 14" /><path d="M5 38c4-4 6 3 10 0s6 3 10 0 6 3 10 0 5 1 8 0" /></> },
  // a kulfi on its stick, with a bite
  Desserts: { board: "#7d2a55", art: <><path d="M14 33V17c0-14 20-14 20 0 0 3-4 2-4 5s4 2 4 5v6Z" /><path d="M24 33v11M20 16v10M26 14v5" /></> },
};
const OTHER = SHOPS["South Indian"];

export const shopColor = (cuisine: string) => (SHOPS[cuisine] ?? OTHER).board;

export function ShopArt({ cuisine, className }: { cuisine: string; className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {(SHOPS[cuisine] ?? OTHER).art}
    </svg>
  );
}

/** A restaurant as a shop: painted signboard, awning, and what it sells. A closed one has its shutter down. */
export function ShopFront({ cuisine, open, board, children, className = "" }: { cuisine: string; open: boolean; board: ReactNode; children: ReactNode; className?: string }) {
  const style = { "--board": shopColor(cuisine) } as CSSProperties;
  return (
    <article className={`shop ${open ? "" : "shop-closed"} ${className}`} style={style}>
      <header className="shop-board">
        <ShopArt cuisine={cuisine} className="shop-art" />
        {board}
      </header>
      <div className={open ? "awning" : "shutter"}>{children}</div>
    </article>
  );
}
