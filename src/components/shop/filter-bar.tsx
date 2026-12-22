"use client";

import type { ReactNode } from "react";
import { CUISINES, type readFilters } from "@/lib/search-filters";

type Filters = ReturnType<typeof readFilters>;

const control = "rounded-full border border-leaf-200 bg-surface px-3 py-2 text-sm focus:border-leaf-700 focus:outline-none";

function Pick({ name, label, value, any, children }: { name: string; label: string; value?: string | number; any?: string; children: ReactNode }) {
  return (
    <select name={name} aria-label={label} defaultValue={value ?? ""} className={`${control} ${value && any ? "border-leaf-700 bg-leaf-100 font-medium" : ""}`}>
      {any && <option value="">{any}</option>}
      {children}
    </select>
  );
}

/** Keeps a value typed into the address (say 275) selectable next to the usual steps. */
const steps = (usual: number[], value?: number) => [...new Set(value ? [...usual, value] : usual)].sort((a, b) => a - b);

/** A plain GET form, so it works without JavaScript and every search has its own link. */
export function FilterBar({ filters: f, sort, vegProfile, active }: { filters: Filters; sort: string; vegProfile: boolean; active: boolean }) {
  return (
    <form
      className="mt-5 space-y-2"
      role="search"
      onChange={(e) => {
        const el = e.target as unknown as HTMLInputElement;
        if (el.name !== "q") el.form?.requestSubmit();
      }}
    >
      <div className="flex gap-2">
        <input
          name="q"
          aria-label="Search dishes or restaurants"
          defaultValue={f.query}
          placeholder="Dosa, biryani, something spicy…"
          className="min-w-0 flex-1 rounded-full border border-leaf-200 bg-surface px-4 py-2 focus:border-leaf-700 focus:outline-none"
        />
        <button className="rounded-full bg-leaf-700 px-5 py-2 text-sm font-medium text-leaf-50 hover:bg-leaf-800">Search</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Pick name="cuisine" label="Cuisine" value={f.cuisine} any="Any cuisine">
          {[...new Set([...CUISINES, ...(f.cuisine ? [f.cuisine] : [])])].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Pick>
        <Pick name="max_price" label="Highest dish price" value={f.max_price} any="Any price">
          {steps([150, 200, 300, 500], f.max_price).map((n) => (
            <option key={n} value={n}>{`Up to ₹${n}`}</option>
          ))}
        </Pick>
        <Pick name="min_rating" label="Lowest rating" value={f.min_rating} any="Any rating">
          {steps([3.5, 4, 4.5], f.min_rating).map((n) => (
            <option key={n} value={n}>{`★ ${n} or more`}</option>
          ))}
        </Pick>
        <Pick name="max_eta_minutes" label="Longest delivery time" value={f.max_eta_minutes} any="Any delivery time">
          {steps([20, 30, 40, 60], f.max_eta_minutes).map((n) => (
            <option key={n} value={n}>{`Within ${n} min`}</option>
          ))}
        </Pick>
        <label className={`${control} flex items-center gap-2 ${vegProfile ? "opacity-60" : "cursor-pointer"}`} title={vegProfile ? "Your profile already shows only vegetarian dishes" : undefined}>
          <input type="checkbox" name="veg_only" value="true" defaultChecked={vegProfile || f.veg_only} disabled={vegProfile} className="accent-leaf-700" />
          Veg only
        </label>
        <Pick name="sort" label="Sort by" value={sort}>
          <option value="eta">Fastest</option>
          <option value="rating">Top rated</option>
          <option value="price">Cheapest</option>
          <option value="relevance">Best match</option>
        </Pick>
        {active && (
          // A full page load, so the browser resets the form too.
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a href="/restaurants" className="px-2 py-2 text-sm text-leaf-700 underline">
            Clear all
          </a>
        )}
      </div>
    </form>
  );
}
