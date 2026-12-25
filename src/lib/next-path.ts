/** Where to go after logging in. Only a page of ours: "/\evil.example" and "/<tab>/evil.example" also leave the site,
 * and "/.//evil.example" is ours until it is shortened to "//evil.example". */
export function nextPath(next: string | null, origin: string): string {
  if (!next?.startsWith("/")) return "/genie";
  try {
    const u = new URL(next, origin);
    return u.origin === origin && !u.pathname.startsWith("//") ? u.pathname + u.search + u.hash : "/genie";
  } catch {
    return "/genie";
  }
}
