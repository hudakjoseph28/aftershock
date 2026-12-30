import type { ReactNode } from "react";
import Link from "next/link";
import { DevnetBadge } from "@/components/shell/devnet-badge";
import { Wordmark } from "@/components/shell/wordmark";

type WorkspaceMode = "learn" | "test";

type TopBarProps = {
  mode?: WorkspaceMode;
  balanceLabel?: string;
  accountSlot?: ReactNode;
};

export function TopBar({
  mode = "learn",
  balanceLabel,
  accountSlot,
}: TopBarProps) {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-6 px-4 sm:px-8">
        <Wordmark />
        <nav aria-label="Workspace" className="hidden items-center gap-5 md:flex">
          <Link
            href="/learn"
            className={`text-[14px] font-medium ${
              mode === "learn" ? "text-cobalt" : "text-ink"
            }`}
          >
            {mode === "learn" ? "Lesson" : "Learn"}
          </Link>
          <Link href="/learn" className="text-[14px] font-medium text-ink">
            My coins
          </Link>
          <Link href="/learn" className="text-[14px] font-medium text-ink">
            History
          </Link>
          <Link
            href="/test"
            className={`text-[14px] font-medium ${
              mode === "test" ? "text-cobalt" : "text-ink"
            }`}
          >
            Test a launch
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <DevnetBadge />
          {balanceLabel ? (
            <p className="hidden font-mono text-[13px] tabular-nums text-ink sm:block">
              <span className="sr-only">Devnet SOL balance </span>
              {balanceLabel}
            </p>
          ) : null}
          {accountSlot}
        </div>
      </div>
    </header>
  );
}
