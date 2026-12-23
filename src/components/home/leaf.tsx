"use client";

import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import { ALLERGEN_OPTIONS } from "@/components/profile/profile-fields";
import { Chip } from "@/components/ui";
import { extractTurnConstraints } from "@/server/agent/constraints";
import { prettyAllergen, type Allergen, type Diet } from "@/server/domain/allergens";
import { checkDish, tighten, type DishLike } from "@/server/domain/guardrails";
import { DishArt } from "./dish-art";

export interface MenuGroup extends DishLike {
  /** how many dishes on Twiggy are this one */
  count: number;
}

const DIETS: { id: Diet; label: string }[] = [
  { id: "nonveg", label: "I eat everything" },
  { id: "eggetarian", label: "Eggetarian" },
  { id: "veg", label: "Vegetarian" },
  { id: "jain", label: "Jain" },
];
const TRY = ["pure veg, no dairy", "mujhe moongphali se allergy hai", "मुझे दूध से एलर्जी है", "I can’t eat eggs or prawns"];

/** Banana leaf: tip on one side, cut straight on the other, where it runs off the screen. `tall` turns it for phones. */
function LeafShape({ tall }: { tall?: boolean }) {
  const p = (x: number, y: number) => (tall ? `${((y / 520) * 400).toFixed(1)} ${((1 - x / 1200) * 900).toFixed(1)}` : `${x} ${y}`);
  const id = tall ? "leaf-tall" : "leaf-wide";
  const outline = `M${p(6, 260)}C${p(24, 110)} ${p(150, 20)} ${p(420, 12)}C${p(700, 4)} ${p(1000, 10)} ${p(1230, 8)}L${p(1230, 512)}C${p(980, 512)} ${p(700, 516)} ${p(420, 508)}C${p(150, 500)} ${p(24, 410)} ${p(6, 260)}Z`;
  return (
    <svg viewBox={tall ? "0 0 400 900" : "0 0 1200 520"} preserveAspectRatio="none" aria-hidden="true" className={`absolute inset-0 size-full ${tall ? "md:hidden" : "hidden md:block"}`}>
      <clipPath id={id}>
        <path d={outline} />
      </clipPath>
      <path d={outline} fill="#2b6b45" />
      <g clipPath={`url(#${id})`} fill="none">
        {Array.from({ length: 34 }, (_, i) => {
          const x = i * 38 - 20;
          return (
            <g key={i}>
              <path d={`M${p(x, 262)}C${p(x + 30, 170)} ${p(x + 70, 80)} ${p(x + 120, -10)}L${p(x + 139, -10)}C${p(x + 89, 80)} ${p(x + 49, 170)} ${p(x + 19, 262)}C${p(x + 49, 350)} ${p(x + 89, 440)} ${p(x + 139, 530)}L${p(x + 120, 530)}C${p(x + 70, 440)} ${p(x + 30, 350)} ${p(x, 262)}Z`} fill="#2f744b" />
              <path d={`M${p(x, 262)}C${p(x + 30, 170)} ${p(x + 70, 80)} ${p(x + 120, -10)}M${p(x, 262)}C${p(x + 30, 350)} ${p(x + 70, 440)} ${p(x + 120, 530)}`} stroke="#5a9a6b" strokeWidth="1.2" opacity=".6" />
            </g>
          );
        })}
        <path d={`M${p(0, 262)}L${p(1200, 262)}`} stroke="#1c5234" strokeWidth={tall ? 11 : 15} />
        <path d={`M${p(0, 260)}L${p(1200, 260)}`} stroke="#a9cf8b" strokeWidth={tall ? 6 : 8} />
      </g>
      <path d={outline} fill="none" stroke="#8dbb74" strokeWidth="3" />
    </svg>
  );
}

/** Why a dish left, in a word or two. */
function reason(d: DishLike, diet: Diet, allergens: Allergen[]): string | null {
  const { violations } = checkDish(d, { diet, allergens });
  if (!violations.length) return null;
  const named = violations.flatMap((v) => (v.allergen ? [prettyAllergen(v.allergen)] : []));
  if (named.length) return named.join(", ");
  return d.veg_type === "nonveg" ? "non-veg" : d.veg_type === "egg" ? "egg" : "not Jain";
}

/**
 * The rule every order goes through, shown on a leaf: say what you don't eat and those dishes are taken away.
 * It runs the same reader (extractTurnConstraints) and the same check (checkDish) as Genie and the cart.
 */
export function Leaf({ served, menu, start, profile }: { served: DishLike[]; menu: MenuGroup[]; start: { diet: Diet; allergens: Allergen[] }; profile: boolean }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState(start);
  const said = useMemo(() => extractTurnConstraints(text), [text]);
  const rules = useMemo(() => tighten(picked, { diet: said.diet, allergens: said.allergens }), [picked, said]);
  const total = menu.reduce((n, g) => n + g.count, 0);
  const left = useMemo(() => menu.reduce((n, g) => n + (checkDish(g, rules).ok ? g.count : 0), 0), [menu, rules]);

  /** A tap on a chip keeps what was typed and changes just that one thing. */
  function pick(change: { diet?: Diet; toggle?: Allergen }) {
    const has = change.toggle && rules.allergens.includes(change.toggle);
    setPicked({
      diet: change.diet ?? rules.diet,
      allergens: change.toggle ? (has ? rules.allergens.filter((a) => a !== change.toggle) : [...rules.allergens, change.toggle]) : rules.allergens,
    });
    setText("");
  }

  const join = `/signup?${new URLSearchParams({ diet: rules.diet, ...(rules.allergens.length ? { allergens: rules.allergens.join(",") } : {}) })}`;

  return (
    <div>
      <div className="leaf">
        <LeafShape />
        <LeafShape tall />
        <ul className="leaf-dishes" aria-label="Dishes on the leaf">
          {served.map((d, i) => {
            const why = reason(d, rules.diet, rules.allergens);
            return (
              <li key={d.id} className="leaf-dish" data-gone={why ? "" : undefined} style={{ "--i": i } as CSSProperties}>
                <span className="leaf-art">
                  <DishArt name={d.name} />
                </span>
                <span className="leaf-name">{d.name}</span>
                {why && <span className="leaf-slip">{why}</span>}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mx-auto -mt-8 w-full max-w-4xl px-4 md:-mt-7">
        <div className="relative rounded-3xl border border-leaf-200 bg-surface p-5 shadow-[0_24px_50px_-30px_rgba(16,41,31,0.7)] sm:p-6">
          <label htmlFor="leaf-say" className="block text-lg font-bold tracking-tight">
            What don’t you eat?
          </label>
          <input
            id="leaf-say"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={200}
            autoComplete="off"
            placeholder="Type it your way, in English, Hinglish or Hindi"
            className="mt-2 w-full rounded-2xl border border-leaf-200 bg-leaf-50 px-4 py-3 text-lg placeholder:text-steel focus:border-leaf-700 focus:outline-none"
          />
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-soft">
            Try:
            {TRY.map((t) => (
              <button key={t} type="button" onClick={() => setText(t)} className="underline decoration-leaf-200 decoration-2 underline-offset-4 hover:decoration-haldi">
                {t}
              </button>
            ))}
          </p>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="How you eat">
            {DIETS.map((d) => (
              <Chip key={d.id} active={rules.diet === d.id} onClick={() => pick({ diet: d.id })}>
                {d.label}
              </Chip>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Allergies">
            {ALLERGEN_OPTIONS.map((a) => (
              <Chip key={a.id} tone="mirch" active={rules.allergens.includes(a.id as Allergen)} onClick={() => pick({ toggle: a.id as Allergen })}>
                {a.label}
              </Chip>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-leaf-200 pt-4">
            <p aria-live="polite" className="max-w-md">
              <strong className="tabular-nums">{left.toLocaleString("en-IN")}</strong> of our {total.toLocaleString("en-IN")} dishes are yours to order.
              {left < total && <> The other {(total - left).toLocaleString("en-IN")} can’t get into your cart.</>}
            </p>
            <Link href={profile ? "/genie" : join} className="rounded-full bg-haldi px-6 py-3 font-semibold text-[#1b1b17] hover:bg-haldi-deep">
              {profile ? "Order with Genie" : "Sign up with these rules"}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
