"use client";

import { CITIES, LOCALITIES, type City } from "@/server/domain/cities";
import { Chip, Field, Input } from "@/components/ui";

export interface ProfileDraft {
  city: City;
  locality: string;
  address_line: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  budget: number;
}

export const ALLERGEN_OPTIONS: { id: string; label: string }[] = [
  { id: "peanut", label: "Peanut" },
  { id: "tree_nut", label: "Tree nuts" },
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten" },
  { id: "egg", label: "Egg" },
  { id: "soy", label: "Soy" },
  { id: "shellfish", label: "Shellfish" },
  { id: "fish", label: "Fish" },
  { id: "sesame", label: "Sesame" },
];

const DIETS: { id: ProfileDraft["diet"]; label: string; note: string }[] = [
  { id: "veg", label: "Vegetarian", note: "No meat, fish or egg" },
  { id: "jain", label: "Jain", note: "Vegetarian, no root vegetables" },
  { id: "eggetarian", label: "Eggetarian", note: "Vegetarian plus egg" },
  { id: "nonveg", label: "Non-vegetarian", note: "Everything" },
];

export const defaultDraft = (): ProfileDraft => ({ city: "Bengaluru", locality: LOCALITIES.Bengaluru[0].name, address_line: "", diet: "veg", allergens: [], budget: 500 });

export function ProfileFields({ value, onChange }: { value: ProfileDraft; onChange: (v: ProfileDraft) => void }) {
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="text-sm font-medium mb-2">Where should we deliver?</legend>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="City">
            <select
              className="w-full rounded-xl border border-leaf-200 bg-surface px-3 py-2"
              value={value.city}
              onChange={(e) => {
                const city = e.target.value as City;
                set({ city, locality: LOCALITIES[city][0].name });
              }}
            >
              {CITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Area">
            <select className="w-full rounded-xl border border-leaf-200 bg-surface px-3 py-2" value={value.locality} onChange={(e) => set({ locality: e.target.value })}>
              {LOCALITIES[value.city].map((l) => (
                <option key={l.name}>{l.name}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mt-3">
          <Field label="Flat, building, street" hint="Your delivery address can only be changed here, never from a chat.">
            <Input value={value.address_line} onChange={(e) => set({ address_line: e.target.value })} placeholder="e.g. 4B, Green Glen Apartments, 3rd Cross" maxLength={200} required />
          </Field>
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-sm font-medium mb-2">How do you eat?</legend>
        <div className="grid grid-cols-2 gap-2">
          {DIETS.map((d) => (
            <label
              key={d.id}
              className={`cursor-pointer rounded-xl border px-3 py-2.5 ${value.diet === d.id ? "border-leaf-700 bg-leaf-100" : "border-leaf-200 hover:border-leaf-700"}`}
            >
              <input type="radio" name="diet" className="sr-only" checked={value.diet === d.id} onChange={() => set({ diet: d.id })} />
              <span className="block font-medium">{d.label}</span>
              <span className="block text-xs text-ink-soft">{d.note}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-sm font-medium mb-1">Allergies</legend>
        <p className="text-xs text-ink-soft mb-2">Dishes containing these are never added to your cart.</p>
        <div className="flex flex-wrap gap-2">
          {ALLERGEN_OPTIONS.map((a) => (
            <Chip
              key={a.id}
              tone="mirch"
              active={value.allergens.includes(a.id)}
              onClick={() => set({ allergens: value.allergens.includes(a.id) ? value.allergens.filter((x) => x !== a.id) : [...value.allergens, a.id] })}
            >
              {a.label}
            </Chip>
          ))}
        </div>
      </fieldset>

      <Field label="Usual budget per order (₹)" hint="Genie checks with you before going over this. Orders above ₹2,000 always need a second yes.">
        <Input type="number" min={50} max={100000} step={50} value={value.budget} onChange={(e) => set({ budget: Number(e.target.value) })} />
      </Field>
    </div>
  );
}
