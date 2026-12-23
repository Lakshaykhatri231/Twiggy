import { Fragment, type ReactNode } from "react";
import type { Language } from "@/lib/language";
import { isHinglish } from "@/server/domain/hinglish";

/** Tiny, safe markdown subset for chat: **bold**, *italic*, `code`, bullet/numbered lists, paragraphs. No HTML. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) out.push(<strong key={i++}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("`")) out.push(<code key={i++} className="rounded bg-leaf-100 px-1 text-[0.9em]">{tok.slice(1, -1)}</code>);
    else out.push(<em key={i++}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export interface Block {
  type: "p" | "ul" | "ol" | "place";
  lines: string[];
}

const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;
const plain = (s: string) => s.replace(/\*/g, "").trim();

/** "Sweet Corner 85 · ★ 4.6 · 19 min": the line that names a restaurant. The model doesn't always bold the name. */
export function placeLine(line: string): { name: string; rating: string | null; facts: string[] } | null {
  const [name, ...rest] = line.split(/\s+·(?:\s+|$)/).map(plain);
  if (!name || !rest.length || line.includes("₹") || /[?:]$/.test(line.trim())) return null;
  const star = rest.find((r) => r.startsWith("★"));
  return { name, rating: star ? star.replace(/★\s*/, "") : null, facts: rest.filter((r) => r && r !== star) };
}

/** Splits a reply into paragraphs, lists and restaurant names. A list needs no blank line around it, because models often leave it out. */
export function toBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let gap = true;
  for (const line of text.trim().split("\n")) {
    if (!line.trim()) {
      gap = true;
      continue;
    }
    const type = BULLET.test(line) ? "ul" : NUMBER.test(line) ? "ol" : placeLine(line) ? "place" : "p";
    const body = type === "p" ? line.trim().replace(/^#+\s*/, "") : type === "place" ? line.trim() : line.replace(type === "ul" ? BULLET : NUMBER, "");
    const prev = blocks.at(-1);
    // A blank line starts a new paragraph, but list items stay in one list.
    if (prev?.type === type && type !== "place" && (type !== "p" || !gap)) prev.lines.push(body);
    else blocks.push({ type, lines: [body] });
    gap = false;
  }
  return blocks;
}

/** "**Masala Dosa** · ₹272 · very spicy" becomes a row of the restaurant's card. */
function menuRow(line: string): { name: string; price: string; note: string } | null {
  const parts = line.split(/\s+·\s+/).map(plain);
  const at = parts.findIndex((p) => /^₹\s?[\d,]+$/.test(p));
  if (at < 1) return null;
  return { name: parts[0], price: parts[at], note: parts.filter((_, i) => i !== 0 && i !== at).join(" · ") };
}

export interface Pick {
  dish: string;
  price: string;
  restaurant: string | null;
}

/** What a tap on a dish says to Genie, in the language of the reply. The price tells two versions of a dish apart. */
export function pickText({ dish, price, restaurant }: Pick, reply: string, lang: Language): string {
  const talk = reply.split("\n").filter((l) => !/[₹★]/.test(l)).join(" ");
  if (lang === "hi") return `${restaurant ? `${restaurant} से ` : ""}एक ${dish} (${price} वाला) जोड़ो`;
  if (lang === "hinglish" || isHinglish(talk)) return `${restaurant ? `${restaurant} se ` : ""}ek ${dish} (${price} wala) add karo`;
  return `Add one ${dish} (the ${price} one)${restaurant ? ` from ${restaurant}` : ""}`;
}

function Dish({ line, restaurant, onPick }: { line: string; restaurant: string | null; onPick?: (p: Pick) => void }) {
  const row = menuRow(line);
  if (!row) return <div className="px-4 py-2">{inline(line)}</div>;
  const body = (
    <>
      <span className="min-w-0">
        <span className="font-semibold">{row.name}</span>
        {row.note && <span className="block text-[13px] leading-snug text-ink-soft">{row.note}</span>}
      </span>
      <span aria-hidden="true" className="leader" />
      <span className="font-semibold tabular-nums">{row.price}</span>
    </>
  );
  if (!onPick) return <div className="flex w-full items-baseline gap-2 px-4 py-2">{body}</div>;
  return (
    <button
      type="button"
      aria-label={`Add ${row.name}, ${row.price}${restaurant ? `, from ${restaurant}` : ""}`}
      onClick={() => onPick({ dish: row.name, price: row.price, restaurant })}
      className="group flex w-full items-baseline gap-2 px-4 py-2 text-left hover:bg-leaf-100"
    >
      {body}
      <span aria-hidden="true" className="ml-1 grid size-6 shrink-0 place-items-center self-center rounded-full bg-haldi text-base font-bold leading-none text-[#1b1b17] group-hover:bg-haldi-deep">
        +
      </span>
    </button>
  );
}

/** One restaurant as a shop: a painted signboard with an awning, and its dishes below. */
function PlaceCard({ line, dishes, onPick }: { line: string; dishes: string[]; onPick?: (p: Pick) => void }) {
  const place = placeLine(line)!;
  return (
    <section className="place-card" aria-label={place.name}>
      <header className="signboard">
        <h3 className="text-[1.4rem] font-extrabold leading-tight tracking-tight text-[#f7c52b]">{place.name}</h3>
        <p className="flex shrink-0 items-center gap-2 text-[13px]">
          {place.rating && <span className="rounded-md bg-[#f7c52b] px-1.5 py-0.5 font-bold tabular-nums text-[#1b1b17]">★ {place.rating}</span>}
          {place.facts.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </p>
      </header>
      {dishes.length > 0 && (
        <ul className="pb-1.5">
          {dishes.map((d, i) => (
            <li key={i}>
              <Dish line={d} restaurant={place.name} onPick={onPick} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Markdown({ text, onPick }: { text: string; onPick?: (p: Pick) => void }) {
  const blocks = toBlocks(text);
  return (
    <div className="prose-genie">
      {blocks.map((b, bi) => {
        if (b.type === "place") {
          const next = blocks[bi + 1];
          return <PlaceCard key={bi} line={b.lines[0]} dishes={next?.type === "ul" ? next.lines : []} onPick={onPick} />;
        }
        if (b.type === "p") {
          return (
            <p key={bi}>
              {b.lines.map((l, li) => (
                <Fragment key={li}>
                  {li > 0 && <br />}
                  {inline(l)}
                </Fragment>
              ))}
            </p>
          );
        }
        if (b.type === "ul" && blocks[bi - 1]?.type === "place") return null; // drawn inside the card above
        // a choice between restaurants only: one signboard each
        if (b.lines.every((l) => placeLine(l)?.rating)) return b.lines.map((l, li) => <PlaceCard key={`${bi}-${li}`} line={l} dishes={[]} />);
        if (b.lines.every((l) => menuRow(l))) {
          return (
            <ul key={bi} className="place-card py-1.5">
              {b.lines.map((l, li) => (
                <li key={li}>
                  <Dish line={l} restaurant={null} onPick={onPick} />
                </li>
              ))}
            </ul>
          );
        }
        const List = b.type;
        return (
          <List key={bi} className="plain">
            {b.lines.map((l, li) => (
              <li key={li}>{inline(l)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
