import type { FundingInput } from "@/lib/wallet-confidence/score";
import { UNKNOWN_FUNDING_SOURCE, type FundingSource } from "./types";

const LABELS: Record<Exclude<FundingSource["kind"], "unknown" | "other">, string> =
  {
    creator: "Funded by the creator",
    "top-holder": "Funded by another top holder",
    cex: "Funded by a CEX",
    mixer: "Funded by a mixer",
    "fresh-hop": "Funded by a fresh hop wallet",
  };

export function toFundingSource(input: FundingInput | null | undefined): FundingSource {
  if (!input || input.status === "unknown" || !input.kind) {
    return { ...UNKNOWN_FUNDING_SOURCE };
  }
  const kind = input.kind;
  const address = input.source ?? null;
  let label: string | null = null;
  if (kind === "other") {
    label = address ? `Funded by ${address}` : "Funded by another wallet";
  } else if (kind in LABELS) {
    label = LABELS[kind as keyof typeof LABELS];
  }
  return {
    status: "known",
    address,
    kind,
    label,
  };
}

export function fundingInputFromSource(source: FundingSource): FundingInput {
  if (source.status === "unknown" || source.kind === "unknown") {
    return { status: "unknown" };
  }
  if (source.kind === "cex") {
    return { status: "known", kind: "other", source: source.address ?? undefined };
  }
  return {
    status: "known",
    kind: source.kind,
    source: source.address ?? undefined,
  };
}
