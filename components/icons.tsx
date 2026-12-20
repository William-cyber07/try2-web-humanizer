const base = {
  viewBox: "0 0 20 20",
  width: 16,
  height: 16,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function CopyIcon() {
  return (
    <svg {...base}>
      <rect x="7" y="7" width="9" height="10" rx="2" />
      <path d="M4 13V5a2 2 0 0 1 2-2h7" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg {...base} width={16} height={16} strokeWidth={2.4}>
      <path d="M4.5 10.5l3.7 3.7L15.5 6.5" />
    </svg>
  );
}

export function StopIcon() {
  return (
    <svg {...base}>
      <rect x="5" y="5" width="10" height="10" rx="2" fill="currentColor" />
    </svg>
  );
}
