export function explainAnalyticsTrade(
  side: "buy" | "sell",
  tokenAmount: string,
  quoteAmount: string,
  symbol: string,
): string {
  const verb = side === "buy" ? "Bought" : "Sold";
  const ticker = symbol.trim() || "tokens";
  return `${verb} ${tokenAmount} ${ticker} for ${quoteAmount} SOL.`;
}
