"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CopyLink } from "@/components/copy-button";
import type { CartData } from "@/components/genie/types";
import { api } from "@/lib/api";
import { FriendsDietSwitch } from "./friends-diet-switch";

export interface OpenGroup {
  token: string;
  share_url: string;
  host_diet: string;
  friends_any_diet: boolean;
  friends: string[];
  restaurant: { id: string; name: string } | null;
}

/** The group order on this cart, kept up to date while friends join. Null when there is none. */
export function useOpenGroup(cart: Pick<CartData, "is_group_cart" | "version">) {
  const [group, setGroup] = useState<OpenGroup | null>(null);
  const isGroup = Boolean(cart.is_group_cart);
  useEffect(() => {
    if (!isGroup) return;
    let live = true;
    const load = () => {
      if (document.visibilityState === "visible") api<{ group: OpenGroup | null }>("/api/groups").then((r) => live && setGroup(r.group), () => {});
    };
    load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [isGroup, cart.version]);
  return { group: isGroup ? group : null, setGroup };
}

/** What the host needs next to the cart: the link to share, who has joined, and what friends may add. */
export function GroupPanel({ group, onRules }: { group: OpenGroup; onRules: (anyDiet: boolean) => void }) {
  return (
    <section className="rounded-2xl border border-leaf-200 p-4 text-sm" aria-label="Your group order">
      <p className="font-semibold">Share this link with friends</p>
      <p className="mt-1 text-ink-soft">
        {group.restaurant ? (
          <>They add their own food. {group.friends_any_diet ? "It has to suit them, and avoid your allergies." : "Everything has to suit you and them."} Lock the order when everyone’s in.</>
        ) : (
          <>They can join now. Your first dish picks the restaurant, and then they see its menu.</>
        )}
      </p>
      <CopyLink url={group.share_url} label="Group order link" />
      <p className="mt-2 text-ink-soft" aria-live="polite">
        {group.friends.length ? `Joined: ${group.friends.join(", ")}` : "Nobody has joined yet."}
      </p>
      {group.host_diet !== "nonveg" && (
        <div className="mt-3 border-t border-leaf-200 pt-3">
          <FriendsDietSwitch token={group.token} hostDiet={group.host_diet} on={group.friends_any_diet} onChange={(v) => onRules(v.friends_any_diet)} />
        </div>
      )}
      <Link href="/group" className="mt-3 inline-block underline">
        See the group order
      </Link>
    </section>
  );
}
