/** A twig with one leaf, drawn as a single stroke. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="text-leaf-700">
      <path d="M4 20 C9 15, 12 11, 19 5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M11 12.5 C10.5 8.5, 13.5 5.5, 18 5.2 C18.2 9.6, 15.2 12.6, 11 12.5 Z" fill="var(--haldi)" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}
