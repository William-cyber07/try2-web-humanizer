// 人 means "person". Two strokes, drawn as paths so it looks the same on every
// device and doesn't depend on an installed Chinese font.

const STROKES = (
  <>
    <path d="M50 24C49 44 41 60 27 74" />
    <path d="M47 46C54 58 63 67 74 73" />
  </>
);

/** The small logo: a red tile with 人 in it. */
export function Mark() {
  return (
    <svg viewBox="0 0 96 96" width="28" height="28" aria-hidden="true" focusable="false">
      <rect width="96" height="96" rx="22" fill="#c03a24" />
      <g fill="none" stroke="#fbfcfb" strokeWidth="9" strokeLinecap="round">
        {STROKES}
      </g>
    </svg>
  );
}

/** The ink stamp that lands on the finished text. Drawn with a rough edge so it reads as stamped. */
export function Seal() {
  return (
    <svg className="seal" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
      <defs>
        <filter id="seal-rough" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="2.4" />
        </filter>
      </defs>
      <g filter="url(#seal-rough)" fill="none" stroke="currentColor" strokeLinecap="round">
        <rect x="6" y="6" width="84" height="84" rx="9" strokeWidth="5" />
        <rect x="14" y="14" width="68" height="68" rx="5" strokeWidth="1.5" opacity="0.55" />
        <g strokeWidth="8.5">{STROKES}</g>
      </g>
    </svg>
  );
}
