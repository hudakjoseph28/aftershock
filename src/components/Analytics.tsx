import type { TokenAnalyticsResponse } from "@/lib/token-analytics/analytics";
import { dev, unit, percent, short, cash, type Snapshot } from "@/lib/analysis";
import { compact } from "@/lib/chartData";

export function Analytics({
  s,
  analytics: a,
  unavailable,
  detail,
  watch,
  enriching,
}: {
  s: Snapshot;
  analytics?: TokenAnalyticsResponse;
  unavailable: boolean;
  detail: string;
  watch: string[];
  enriching: boolean;
}) {
  const top = s.holderGroups.find((g) => g.kind === "top-holders");
  const quote = (n: string | null) => (n === null ? "Unknown" : compact(+n));
  const tape = a?.freshness.tape;
  const volume = a?.volume;
  const wallets = new Map(a?.wallets.map((w) => [w.wallet, w]));
  const holders = a?.topHolderSells.filter((h) => +h.tokenAmount > 0) ?? [];
  return (
    <div className="analytics">
      {detail === "Concentration" && (
        <>
          {enriching ? (
            <p>Loading holders…</p>
          ) : (
            <>
              <p>
                Top 10 excluding developer and pool inventory ·{" "}
                {top
                  ? percent((+top.tokenAmount / +s.supply) * 100)
                  : "Unknown"}{" "}
                &nbsp; Creator · {dev(s)}{" "}
                {s.creator?.wallet && short(s.creator.wallet)}
              </p>
              <details>
                <summary>
                  Suspected linked wallets ({s.suspectedBundles?.length ?? 0}{" "}
                  groups)
                </summary>
                <p>
                  Shared activity can suggest a link. It does not prove common
                  ownership.
                </p>
                {s.suspectedBundles?.map((b, i) => (
                  <p key={i}>
                    {b.source} · {b.evidence.join(" · ")} ·{" "}
                    {b.wallets.map((w) => short(w.owner)).join(", ")}
                  </p>
                ))}
              </details>
            </>
          )}
          {a && (
            <details>
              <summary>
                Excluded inventory ({a.excludedInventory.length})
              </summary>
              {a.excludedInventory.map((h, i) => (
                <p key={i}>
                  {h.label} · {short(h.owner)} ·{" "}
                  {percent(h.supplyShareBps / 100)}
                </p>
              ))}
            </details>
          )}
        </>
      )}
      {unavailable ? (
        <p>Analytics refresh unavailable. {a && "Showing previous results."}</p>
      ) : (
        !a && <p>Loading analytics…</p>
      )}
      {a && (
        <>
          <p>
            {a.tapeTradeCount} recent trades across {a.tapePools.length} pools ·{" "}
            {unit(s)}{" "}
            {tape?.fetchedAtUnix &&
              "· " +
                new Date(tape.fetchedAtUnix * 1000).toLocaleTimeString()}{" "}
            {tape?.status === "stale" && "· Partial history"}{" "}
            {tape?.status === "unknown" && "· Trade history unavailable"}
          </p>
          {detail === "Sell impact" ? (
            <>
              <p>
                Separate full-balance sales into {short(a.poolAddress)}, with no
                other trades assumed.
              </p>
              {holders.length ? (
                <table>
                  <thead>
                    <tr>
                      <th>Holder</th>
                      <th>Supply</th>
                      <th>Received ({unit(s)})</th>
                      <th>Price change</th>
                      <th>Projected cap</th>
                    </tr>
                  </thead>
                  <tbody>
                    {holders.map((h) => (
                      <tr key={h.owner}>
                        <td title={h.owner}>{short(h.owner)}</td>
                        <td>{percent(h.supplyShareBps / 100)}</td>
                        <td>{quote(h.quoteOut)}</td>
                        <td>
                          {h.priceImpact
                            ? percent(h.priceImpact.impactBps / 100)
                            : "Unknown"}
                        </td>
                        <td>
                          {h.priceImpact
                            ? cash(s, +h.priceImpact.priceAfter * +a.supply)
                            : "Unknown"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>Holder quotes unavailable.</p>
              )}
            </>
          ) : tape?.status === "unknown" ? null : detail === "Volume" &&
            volume ? (
            <table>
              <thead>
                <tr>
                  <th>Side</th>
                  <th>Trades</th>
                  <th>Tokens</th>
                  <th>{unit(s)}</th>
                </tr>
              </thead>
              <tbody>
                {(["buy", "sell"] as const).map((side) => (
                  <tr key={side}>
                    <td>{side === "buy" ? "Buys" : "Sells"}</td>
                    <td>{volume[`${side}Count`]}</td>
                    <td>{compact(+volume[`${side}TokenAmount`])}</td>
                    <td>{quote(volume[`${side}Quote`])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : detail === "P&L & flows" ? (
            <>
              <p>
                Average cost from observed trades. Missing cost basis or
                balances stay unknown. Watched wallets appear first.
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Wallet</th>
                    <th>Net tokens</th>
                    <th>Net {unit(s)}</th>
                    <th>Realized P&L</th>
                    <th>Unrealized P&L</th>
                  </tr>
                </thead>
                <tbody>
                  {[...new Set([...watch, ...wallets.keys()])].map((w) => {
                    const row = wallets.get(w);
                    return (
                      <tr key={w}>
                        <td title={w}>
                          {watch.includes(w) ? "★ " : ""}
                          {short(w)}
                        </td>
                        {row ? (
                          <>
                            <td>{quote(row.netTokenFlow)}</td>
                            <td>{quote(row.netQuoteFlow)}</td>
                            <td>{quote(row.realizedPnlQuote)}</td>
                            <td>{quote(row.unrealizedPnlQuote)}</td>
                          </>
                        ) : (
                          <td colSpan={4}>Outside this analytics sample</td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
