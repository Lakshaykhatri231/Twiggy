import Link from "next/link";
import { currentSession } from "@/server/auth/session";
import { getProfile } from "@/server/domain/profile";
import { LogoutButton } from "./logout-button";
import { Logo } from "./logo";

export async function SiteNav() {
  const s = await currentSession().catch(() => null);
  const p = s ? await getProfile(s.userId).catch(() => null) : null;
  const links = s
    ? [
        { href: "/genie", label: "Genie" },
        { href: "/restaurants", label: "Restaurants" },
        { href: "/group", label: "Group order" },
        { href: "/orders", label: "Orders" },
        { href: "/settings", label: "Settings" },
      ]
    : [];
  return (
    <header className="border-b border-leaf-200/70 bg-leaf-50/90 backdrop-blur sticky top-0 z-30">
      <nav className="mx-auto max-w-6xl px-4 h-14 flex items-center gap-4" aria-label="Main">
        <Link href="/" className="flex items-center gap-2 font-bold text-lg tracking-tight text-ink">
          <Logo />
          Twiggy
        </Link>
        <div className="flex-1 flex items-center gap-1 overflow-x-auto">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="px-3 py-1.5 rounded-full text-sm text-ink-soft hover:text-ink hover:bg-leaf-100 whitespace-nowrap">
              {l.label}
            </Link>
          ))}
        </div>
        {p ? (
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden sm:inline text-ink-soft">
              {p.locality}, {p.city}
            </span>
            <LogoutButton />
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm">
            <Link href="/login" className="px-3 py-1.5 rounded-full hover:bg-leaf-100">
              Log in
            </Link>
            <Link href="/signup" className="px-4 py-1.5 rounded-full bg-leaf-700 text-leaf-50 font-medium hover:bg-leaf-800">
              Sign up
            </Link>
          </div>
        )}
      </nav>
    </header>
  );
}
