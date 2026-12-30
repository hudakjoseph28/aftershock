export function DevnetBadge({ compact = false }: { compact?: boolean }) {
  return (
    <p
      className={`inline-flex items-center rounded-full border border-cobalt/40 bg-ivory px-3 py-1 font-sans text-[12px] font-medium tracking-[0.02em] text-cobalt ${
        compact ? "max-w-[11.5rem] truncate" : ""
      }`}
    >
      Solana Devnet · Test money
    </p>
  );
}
