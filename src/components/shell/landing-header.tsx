import Link from "next/link";
import { DevnetBadge } from "@/components/shell/devnet-badge";
import { Wordmark } from "@/components/shell/wordmark";

export function LandingHeader() {
  return (
    <header className="border-b border-line bg-ivory">
      <div className="mx-auto flex min-h-14 max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:min-h-16 sm:gap-x-6 sm:px-8">
        <Wordmark compact />
        <nav aria-label="Modes" className="flex items-center gap-4 sm:gap-5">
          <Link href="/learn" className="text-[14px] font-medium text-ink">
            Learn
          </Link>
          <Link href="/test" className="text-[14px] font-medium text-ink">
            Test a launch
          </Link>
        </nav>
        <div className="ml-auto">
          <DevnetBadge compact />
        </div>
      </div>
    </header>
  );
}
