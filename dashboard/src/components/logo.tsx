// recall's mark: four squares joined into one, the top-right one just snapping into place. It is
// one colour, the text colour, so it follows light and dark mode.
export const Logo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true" className={className}>
    <rect x="2.25" y="17.75" width="12" height="12" rx="3" />
    <rect x="16.25" y="17.75" width="12" height="12" rx="3" />
    <rect x="2.25" y="3.75" width="12" height="12" rx="3" />
    <rect x="18.75" y="1.25" width="12" height="12" rx="3" />
  </svg>
);
