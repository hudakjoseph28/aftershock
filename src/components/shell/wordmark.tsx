import Link from "next/link";
import { DockMark } from "@/components/shell/dock-mark";

type WordmarkProps = {
  href?: string;
  compact?: boolean;
};

export function Wordmark({ href = "/", compact = false }: WordmarkProps) {
  const content = (
    <>
      <DockMark className={compact ? "h-7 w-7" : "h-8 w-8"} />
      <span className="font-serif text-[22px] leading-7 tracking-[-0.02em] text-ink">
        Drydock
      </span>
    </>
  );

  const className =
    "inline-flex items-center gap-2.5 rounded-md text-ink no-underline";

  if (!href) {
    return <span className={className}>{content}</span>;
  }

  return (
    <Link href={href} className={className} aria-label="Drydock">
      {content}
    </Link>
  );
}
