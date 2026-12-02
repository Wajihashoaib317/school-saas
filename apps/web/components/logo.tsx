/** Takhti brand mark: the traditional wooden writing board (takhti) with its handle and a line of writing. */
/** `ink` = colour of the writing lines; defaults to the page surface so it contrasts with a brand-coloured board. */
export function TakhtiMark({ className = 'h-6 w-6', ink = 'rgb(var(--surface))' }: { className?: string; ink?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none" aria-hidden="true">
      <rect x="12.5" y="1.5" width="7" height="6" rx="2.5" stroke="currentColor" strokeWidth="2.2" />
      <rect x="5" y="6.5" width="22" height="24" rx="4.5" fill="currentColor" />
      <path d="M9.5 15.5c2-1.6 3.6 1.6 5.6 0s3.6 1.6 5.6 0 2.4-.6 2.4-.6" stroke={ink} strokeWidth="1.9" strokeLinecap="round" />
      <path d="M9.5 21.5h9" stroke={ink} strokeWidth="1.9" strokeLinecap="round" opacity=".75" />
    </svg>
  );
}

export function TakhtiLogo({ className = '', size = 'md', ink }: { className?: string; size?: 'md' | 'lg'; ink?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${size === 'lg' ? 'text-xl' : 'text-lg'} ${className}`}>
      <TakhtiMark className={size === 'lg' ? 'h-8 w-8' : 'h-6 w-6'} ink={ink} />
      Takhti
    </span>
  );
}
