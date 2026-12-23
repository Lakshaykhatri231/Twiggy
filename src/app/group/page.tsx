import type { Metadata } from "next";
import { RunningGroup, StartGroup } from "@/components/group/group-start";
import { Tiffin } from "@/components/group/tiffin";
import { viewCart } from "@/server/domain/cart";
import { findGroup, groupView, openGroup } from "@/server/domain/groups";
import { baseUrlFromHeaders, requirePageSession } from "@/server/http/page";

export const metadata: Metadata = { title: "Group order" };

export default async function GroupOrderPage() {
  const s = await requirePageSession("/group");
  const [group, view] = await Promise.all([openGroup(s.userId), viewCart({ userId: s.userId })]);
  const cart = { items: view.items.map((i) => `${i.quantity} × ${i.name}`), restaurant: view.restaurant && { id: view.restaurant.id, name: view.restaurant.name } };

  if (!group) {
    return (
      <main className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-10 lg:grid-cols-[1.1fr_0.9fr]">
        <div>
          <h1 className="text-4xl font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-5xl">One order, and everyone fills their own tier</h1>
          <p className="mt-4 max-w-lg text-lg text-ink-soft">
            You host. Friends open your link, say how they eat, and add their own food. You see one bill with everyone’s share, and you place it.
          </p>
          <StartGroup cart={cart} />
        </div>
        <Tiffin label="Your group order, waiting for friends" tiers={[{ key: "you", name: "You", host: true, rules: "", dishes: cart.items }]} empty={3} />
      </main>
    );
  }

  const g = await groupView(await findGroup(group.token), null);
  const tiers = g.members.map((m) => ({
    key: m.id,
    name: m.name,
    host: m.is_host,
    rules: m.rules,
    dishes: g.items.filter((i) => i.member_id === m.id).map((i) => `${i.quantity} × ${i.name}`),
  }));
  return (
    <main className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-10 lg:grid-cols-[1.1fr_0.9fr]">
      <div>
        <h1 className="text-4xl font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-5xl">Your group order is open</h1>
        <p className="mt-3 text-lg text-ink-soft">
          {g.restaurant ? `${g.restaurant.name}. ₹${g.total.toLocaleString("en-IN")} so far.` : "Friends can already join. Your first dish picks the restaurant."}
        </p>
        <RunningGroup group={{ ...group, share_url: `${await baseUrlFromHeaders()}/g/${group.token}` }} cart={cart} friendsFood={view.items.some((i) => i.added_by)} />
      </div>
      <div className="self-start lg:sticky lg:top-20">
        <Tiffin label="Who is in your group order" tiers={tiers} empty={tiers.length < 4 ? 1 : 0} />
      </div>
    </main>
  );
}
