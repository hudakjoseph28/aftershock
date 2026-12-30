type DockMarkProps = {
  className?: string;
  title?: string;
};

export function DockMark({ className, title }: DockMarkProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      role={title ? "img" : "presentation"}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {title ? <title>{title}</title> : null}
      <path
        d="M10 14.5c0-2.5 2-4.5 4.5-4.5S19 12 19 14.5V42h26V14.5c0-2.5 2-4.5 4.5-4.5S54 12 54 14.5V46c0 4.4-3.6 8-8 8H18c-4.4 0-8-3.6-8-8V14.5Z"
        fill="#14213D"
      />
      <path d="M18.5 36.5 24 28h18.5L48 36.5v5.2H18.5v-5.2Z" fill="#3157E8" />
      <rect x="29.5" y="23.5" width="8" height="5.2" rx="1" fill="#14213D" />
      <rect x="24.5" y="41.2" width="4.2" height="6.2" rx="0.6" fill="#14213D" />
      <rect x="35.3" y="41.2" width="4.2" height="6.2" rx="0.6" fill="#14213D" />
      <rect x="17.2" y="37.4" width="32.2" height="2.4" rx="0.4" fill="#F0643C" />
    </svg>
  );
}
