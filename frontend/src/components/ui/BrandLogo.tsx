export function BrandLogo({ size = 34 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect width="64" height="64" rx="8" fill="#0a0805" />
      <rect x="2" y="2" width="60" height="60" rx="6" stroke="#d4af6a" strokeWidth="2.5" strokeOpacity="0.8" />
      <circle cx="32" cy="18" r="3.2" fill="#d4af6a" />
      <path d="M16 40a16 16 0 0 1 32 0" stroke="#d4af6a" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M12 44h40" stroke="#d4af6a" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M22 49h20" stroke="#d4af6a" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.75" />
    </svg>
  );
}
