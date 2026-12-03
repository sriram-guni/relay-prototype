interface MarkProps {
  size?: number;
  tone?: 'dark' | 'light';
  className?: string;
}

/** Logo colors, taken from the trifold poster. */
export const LOGO_ORANGE = '#E8632B';
export const LOGO_NAVY = '#1B1F3B';

/**
 * The Relay mark (matches the trifold poster): an orange rounded square with
 * two opposing arrows, for items passing from one student to the next.
 */
export function RelayMark({ size = 28, className }: MarkProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
      <rect width="48" height="48" rx="12" fill={LOGO_ORANGE} />
      <g stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 18.5h21M28.5 13l5.5 5.5-5.5 5.5" />
        <path d="M35 29.5H14M19.5 24 14 29.5l5.5 5.5" />
      </g>
    </svg>
  );
}

export function Logo({ size = 28, tone = 'dark', className = '' }: MarkProps) {
  return (
    <span className={`inline-flex items-center ${className}`} style={{ gap: size * 0.3 }} aria-label="Relay">
      <RelayMark size={size} />
      <span
        className="font-display font-bold leading-none tracking-[-0.03em]"
        style={{ fontSize: size * 1.02, color: tone === 'dark' ? LOGO_NAVY : '#F7F4EC', marginTop: -size * 0.06 }}
      >
        Relay
      </span>
    </span>
  );
}
