import Link from "next/link";

/** On pages where the host is choosing food for a group that is already running. */
export function GroupBanner({ restaurant, friends, className = "" }: { restaurant: { name: string } | null; friends: string[]; className?: string }) {
  return (
    <p className={`rounded-2xl border border-dashed border-leaf-700 px-4 py-3 text-sm ${className}`}>
      <strong>You’re hosting a group order{friends.length ? ` with ${friends.join(", ")}` : ""}.</strong>{" "}
      {restaurant ? `It’s from ${restaurant.name}.` : "The first dish you add picks the restaurant for everyone."}{" "}
      <Link href="/group" className="whitespace-nowrap underline">
        See the group order
      </Link>
    </p>
  );
}
