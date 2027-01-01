/** The PIVOT balloon mark, as drawn in the workspace header. */
export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <circle cx="13" cy="13" r="10.5" className="b-ring" />
      <path d="M20.5 20.5 29 29" className="b-line" />
      <circle cx="29" cy="29" r="2" className="b-dot" />
      <text x="13" y="17.6" textAnchor="middle" className="b-num">1</text>
    </svg>
  );
}
