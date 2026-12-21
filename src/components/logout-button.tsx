"use client";

export function LogoutButton() {
  return (
    <button
      type="button"
      className="px-3 py-1.5 rounded-full hover:bg-leaf-100 text-ink-soft hover:text-ink"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.href = "/";
      }}
    >
      Log out
    </button>
  );
}
