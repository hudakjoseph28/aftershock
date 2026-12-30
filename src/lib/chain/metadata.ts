import "server-only";

import { artworkUrl } from "@/lib/chain/origin";
import { getCoinById, getCoinByMint } from "@/lib/chain/store";
import { ChainError } from "@/lib/chain/errors";

export async function readMetadata(id: string) {
  const trimmed = id.trim();
  if (trimmed === "" || trimmed.includes("/") || trimmed.includes("..")) {
    throw new ChainError(404, "Metadata was not found.", "metadata_missing");
  }
  const coin = (await getCoinById(trimmed)) ?? (await getCoinByMint(trimmed));
  if (!coin) {
    throw new ChainError(404, "Metadata was not found.", "metadata_missing");
  }
  return {
    name: coin.name,
    symbol: coin.symbol,
    description: coin.description || `${coin.name} on Solana devnet.`,
    image: artworkUrl(coin.artwork_preset),
    attributes: [
      { trait_type: "Network", value: "Solana Devnet" },
      { trait_type: "Ticker", value: coin.symbol },
    ],
  };
}
