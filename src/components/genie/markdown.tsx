import type { ReactNode } from "react";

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
  type: "p" | "ul" | "ol";
  lines: string[];
}

const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;

/** Splits a reply into paragraphs and lists. A list doesn't need a blank line around it, because models often leave it out. */
export function toBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let gap = true;
  for (const line of text.trim().split("\n")) {
    if (!line.trim()) {
      gap = true;
      continue;
    }
    const type = BULLET.test(line) ? "ul" : NUMBER.test(line) ? "ol" : "p";
    const body = type === "p" ? line.trim().replace(/^#+\s*/, "") : line.replace(type === "ul" ? BULLET : NUMBER, "");
    const prev = blocks.at(-1);
    // A blank line starts a new paragraph, but list items stay in one list.
    if (prev?.type === type && (type !== "p" || !gap)) prev.lines.push(body);
    else blocks.push({ type, lines: [body] });
    gap = false;
  }
  return blocks;
}

/** "Sweet Corner 85 · ★ 4.6 · 19 min": the line above a restaurant's dishes. The model doesn't always bold the name. */
function restaurantLine(line: string): ReactNode {
  const [name, ...rest] = line.split(/\s+·\s+/);
  if (!rest.some((r) => r.trim().startsWith("★"))) return inline(line);
  return (
    <>
      <strong>{name.replace(/\*/g, "")}</strong>
      <span className="text-sm text-ink-soft"> · {rest.join(" · ")}</span>
    </>
  );
}

/** "**Masala Dosa** · ₹272 · mild" becomes a menu row with the price on the right. */
function menuRow(line: string): { name: string; price: string; note: string } | null {
  const parts = line.split(/\s+·\s+/);
  const at = parts.findIndex((p) => /^₹\s?[\d,]+$/.test(p.trim()));
  if (at < 1) return null;
  return { name: parts[0], price: parts[at].trim(), note: parts.filter((_, i) => i !== 0 && i !== at).join(" · ") };
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-genie">
      {toBlocks(text).map((b, bi) => {
        if (b.type === "p") {
          return (
            <p key={bi}>
              {b.lines.map((l, li) => (
                <span key={li}>
                  {li > 0 && <br />}
                  {restaurantLine(l)}
                </span>
              ))}
            </p>
          );
        }
        const List = b.type;
        return (
          <List key={bi}>
            {b.lines.map((l, li) => {
              const row = menuRow(l);
              return (
                <li key={li}>
                  {row ? (
                    <span className="flex items-baseline justify-between gap-4">
                      <span>
                        <strong>{row.name.replace(/\*/g, "")}</strong>
                        {row.note && <span className="text-sm text-ink-soft"> · {inline(row.note)}</span>}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums">{row.price}</span>
                    </span>
                  ) : (
                    inline(l)
                  )}
                </li>
              );
            })}
          </List>
        );
      })}
    </div>
  );
}
