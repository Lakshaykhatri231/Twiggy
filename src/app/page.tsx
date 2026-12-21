import Link from "next/link";
import { redirect } from "next/navigation";
import { currentSession } from "@/server/auth/session";

export default async function Home() {
  const s = await currentSession().catch(() => null);
  if (s) redirect("/genie");

  return (
    <main className="mx-auto max-w-6xl w-full px-4 pb-20">
      <section className="grid lg:grid-cols-[1.1fr_0.9fr] gap-10 lg:gap-16 items-center pt-10 sm:pt-16">
        <div>
          <h1 className="text-[2.6rem] sm:text-6xl leading-[1.02] font-extrabold tracking-[-0.035em] text-ink">
            Say what you’re craving.
            <br />
            Genie handles the rest, safely.
          </h1>
          <p className="mt-5 text-lg text-ink-soft max-w-[34rem] leading-relaxed">
            Type or speak your order in English, Hindi or Hinglish. Genie checks every dish against your diet and allergies, shows you the
            bill, and orders only after you say yes.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/signup" className="rounded-full bg-haldi px-6 py-3 font-semibold text-[#1b1b17] hover:bg-haldi-deep">
              Create your profile
            </Link>
            <Link href="/login" className="rounded-full border border-leaf-200 px-6 py-3 font-medium hover:bg-leaf-100">
              Log in
            </Link>
          </div>
          <p className="mt-6 text-sm text-ink-soft">Delivering in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune.</p>
        </div>

        {/* A real exchange, as it happens in Genie */}
        <div className="relative">
          <div className="rounded-3xl bg-leaf-700 p-5 sm:p-6 text-leaf-50 shadow-[0_30px_60px_-30px_rgba(16,41,31,0.6)]">
            <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-haldi text-[#1b1b17] px-4 py-3 text-[15px]">
              something spicy under ₹300 in 30 minutes, no peanuts, I’m vegetarian
            </div>
            <ul className="mt-4 space-y-1.5 text-sm text-leaf-50/80">
              <li>Searched 20 restaurants near Koramangala</li>
              <li>Hid 185 of 500 dishes: meat, egg or peanut</li>
              <li>Added Kadai Paneer from Dosa Co 25</li>
            </ul>
            <div className="mt-4 max-w-[90%] rounded-2xl rounded-bl-md bg-leaf-50 text-ink px-4 py-3 text-[15px]">
              Kadai Paneer (spice 4/5) for ₹272, at your door in about 21 minutes. Shall I place it?
            </div>
          </div>
          <div className="chit print-in absolute -bottom-28 right-3 sm:-right-4 w-56 rotate-[2.5deg] px-4 py-4 text-[12px] leading-5">
            <p className="font-semibold">KOT · Dosa Co 25</p>
            <div className="chit-rule my-2" />
            <p className="flex justify-between">
              <span>1 × Kadai Paneer (R)</span>
              <span>272</span>
            </p>
            <div className="chit-rule my-2" />
            <p className="flex justify-between font-semibold">
              <span>Total</span>
              <span>₹272</span>
            </p>
            <p className="mt-1 text-[#2f7d4f]">✓ veg · ✓ no peanut</p>
          </div>
        </div>
      </section>

      <section className="mt-28 grid md:grid-cols-3 gap-8">
        {[
          {
            t: "Your allergies are a hard rule",
            d: "Twiggy blocks any dish with your allergens or outside your diet before it reaches the cart, whatever anyone types. That includes instructions hidden in restaurant listings.",
          },
          {
            t: "Nothing is ordered without your yes",
            d: "You always see items, total, ETA and address first. Orders above ₹2,000 need a second yes.",
          },
          {
            t: "Works in Claude, ChatGPT and Cursor too",
            d: "Connect your Twiggy account to any MCP-capable assistant and order there, with the same safety rules.",
          },
        ].map((f) => (
          <div key={f.t}>
            <h2 className="text-xl font-bold tracking-tight">{f.t}</h2>
            <p className="mt-2 text-ink-soft leading-relaxed">{f.d}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
