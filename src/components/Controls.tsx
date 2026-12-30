import {Range,SupplyBar,HolderList,PatternCard} from "./controls/Direct";
import {executions} from "@/lib/chartData";
import type {
  LaunchConfig,
  LiveTokenSnapshot,
  Preset,
  SimulationResult,
} from "@/lib/engine/contract";
import { num, sol, usdc } from "@/lib/model";
import {
  patterns, colors, type Path,
  sellers, devHolding, dipBuyAmount,
  threshold,
  type Edit,
  type Settings,
} from "@/lib/planner";
import { Field } from "./common";
type Props = { s: Settings; edit: Edit };
const names: Record<string, string> = {
  "bags-default": "Bags Default",
  "believe-like": "Believe",
  "studio-like": "Studio",
  "small-practice": "Small practice",
};

export function Design({
  s,
  edit,
  presets,
  r,
}: { presets: Preset[]; r?: SimulationResult } & Props) {
  const c = s.config,
    f = c.feeSchedule,
    unit = c.quoteAsset;
  const update = (v: Partial<LaunchConfig>) => edit({ config: { ...c, ...v } });
  function fee(v: Partial<typeof f>) {
    const next = { ...f, ...v };
    if (next.mode === "fixed") {
      next.endingFeeBps = next.startingFeeBps;
      next.durationSeconds = 0;
      next.numberOfPeriods = 0;
    } else {
      next.durationSeconds = Math.max(
        1,
        Math.round(next.durationSeconds || 60),
      );
      next.numberOfPeriods = Math.min(next.durationSeconds, 30);
      while (next.durationSeconds % next.numberOfPeriods)
        next.numberOfPeriods--;
    }
    next.periodFrequencySeconds = next.numberOfPeriods
      ? next.durationSeconds / next.numberOfPeriods
      : 0;
    next.reductionFactor = !next.numberOfPeriods
      ? 0
      : Math.round(
          next.mode === "linear"
            ? (next.startingFeeBps - next.endingFeeBps) / next.numberOfPeriods
            : 10000 *
                (1 -
                  (next.endingFeeBps / next.startingFeeBps) **
                    (1 / next.numberOfPeriods)),
        );
    update({ feeSchedule: next });
  }
  const spread = ["dev-bag", "early", "retail"].map(
    (id) =>
      (100 *
        (r?.fills
          .filter((a) => a.actorGroupId === id && a.side === "buy")
          .reduce((n, a) => n + +a.amountOut, 0) ?? 0)) /
      +c.totalSupply,
  );
  return (
    <>
      <h3>1. Curve preset</h3>
      <div className="grid2">
        {Object.entries(names).map(([id, label]) => {
          const config = presets.find((p) => p.id === id)?.config;
          return (
            <button
              key={id}
              disabled={!config}
              aria-pressed={id === c.id}
              onClick={() => {
                if (config)
                  edit({
                    config,
                    dev:
                      unit === config.quoteAsset &&
                      threshold(config) > 1 &&
                      threshold(c) > 1
                        ? s.dev
                        : threshold(config) < 1
                          ? "0.005"
                          : config.quoteAsset === "USDC"
                            ? "300"
                            : "2",
                  });
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
      <small>
        {num(threshold(c), 2)} {unit} to migrate · {f.startingFeeBps / 100}%
        opening fee
      </small>
      <h3>2. Early supply</h3>
      <Field
        label={"Dev buy · " + unit}
        value={s.dev}
        onChange={(dev) => edit({ dev })}
      />
      <label>
        Early share of non-dev buys · {s.early}%
        <input
          type="range"
          min={1}
          max={95}
          value={s.early}
          onChange={(e) => edit({ early: +e.target.value })}
        />
      </label>
      <small>Supply held before sales</small>
      <div className="spread">
        {spread.map((x, i) => (
          <i key={i} style={{ width: x + "%" }} />
        ))}
      </div>
      <div className="shares">
        {["Dev", "Early", "Retail"].map((name, i) => (
          <span key={i}>
            {name} {r ? num(spread[i], 1) + "%" : "—"}
          </span>
        ))}
      </div>
      <h3>3. Fees</h3>
      <Field
        label="Opening fee (%)"
        min={0.25}
        max={99}
        value={f.startingFeeBps / 100}
        onChange={(v) => fee({ startingFeeBps: Math.round(+v * 100) })}
      />
      <details>
        <summary>Advanced</summary>
        <Field
          label={"Migration threshold · " + unit}
          value={threshold(c)}
          onChange={(v) =>
            update({
              migrationQuoteThreshold: String(
                Math.round(+v * 10 ** c.quoteDecimals),
              ),
            })
          }
        />
        <label>
          Fee schedule
          <select
            value={f.mode}
            onChange={(e) => fee({ mode: e.target.value as typeof f.mode })}
          >
            <option value="fixed">Fixed</option>
            <option value="linear">Linear</option>
            <option value="exponential">Exponential</option>
          </select>
        </label>
        {f.mode !== "fixed" && (
          <>
            <Field
              label="Ending fee (%)"
              value={f.endingFeeBps / 100}
              onChange={(v) => fee({ endingFeeBps: Math.round(+v * 100) })}
            />
            <Field
              label="Duration (seconds)"
              value={f.durationSeconds}
              onChange={(v) => fee({ durationSeconds: +v })}
            />
          </>
        )}
        <label>
          <input
            type="checkbox"
            checked={f.dynamicFeeEnabled}
            onChange={() => fee({ dynamicFeeEnabled: !f.dynamicFeeEnabled })}
          />{" "}
          Dynamic fee
        </label>
        <Field
          label="DAMM v2 fee (%)"
          value={c.dammFeeBps / 100}
          onChange={(v) => update({ dammFeeBps: Math.round(+v * 100) })}
        />
        <details>
          <summary>Curve segments ({c.curve.length})</summary>
          {c.curve.map((a, i) => (
            <div key={i}>
              {(["sqrtPrice", "liquidity"] as const).map((k) => (
                <label key={k}>
                  {i + 1} · {k === "sqrtPrice" ? "Upper √price" : "Liquidity"}
                  <input
                    value={a[k]}
                    inputMode="numeric"
                    onChange={(e) => {
                      if (/^\d*$/.test(e.target.value))
                        update({
                          curve: c.curve.map((b, j) =>
                            i === j ? { ...b, [k]: e.target.value } : b,
                          ),
                        });
                    }}
                  />
                </label>
              ))}
            </div>
          ))}
        </details>
      </details>
    </>
  );
}
export const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
type LiveProps=Props&{snap:LiveTokenSnapshot}
export function Wallets({s,edit,snap}:LiveProps){
const {holders,custom,id}=sellers(s,snap)
const chosen=id===custom.id?s.wallets:[]
return holders.length?<HolderList rows={holders.map(h=>{
const key=h.tokenAccount??h.owner
return {key,address:h.owner,share:100*+h.amount/+snap.supply,selected:chosen.includes(key)}
})} onToggle={key=>{
const wallets=chosen.includes(key)?chosen.filter(k=>k!==key):[...chosen,key]
edit({seller:wallets.length?custom.id:"",wallets})
}}/>:<small>No individual balances available.</small>
}
export function Trader({s,edit,snap,previews}:LiveProps&{previews?:Path[]}){
const {id,dev,top,bundles,custom,inventory,other,otherAmount,largest}=sellers(s,snap)
const holding=devHolding(snap)
const quoteUnit=snap.pool.quoteMint===sol?"SOL":snap.pool.quoteMint===usdc?"USDC":"quote"
const dip=dipBuyAmount(s,snap)
const pct=(v?:string|number)=>v===undefined?undefined:100*Number(v)/+snap.supply
const active=s.patterns,primary=active[0]
function select(i:number){
edit({patterns:[i,...active.filter(n=>n!==i)].slice(0,3)})
}
const count=[1,4,2,s.slices][primary],delay=[0,30,90,s.delay][primary]
function tune(change:Partial<Settings>){
edit({share:primary===3?s.share:100,slices:count,delay:delay||30,...change,patterns:[3,...active.filter(n=>n!==3)].slice(0,3)})
}
return <>
<h3>Who sells?</h3>
<SupplyBar selected={id} onSelect={seller=>edit({seller,wallets:[]})} segments={[
{label:"Dev",id:dev?.id,color:"#fa9357",share:holding},
{label:"Top holders",id:top?.id,color:"#ad8aff",share:pct(top?.tokenAmount)},
{label:inventory?"Other":"Unclassified",id:other?.id,color:"#e064a8",share:pct(otherAmount)},
{label:"Pool",color:"#595768",share:inventory?pct(inventory):undefined}
]}/>
{bundles.map(({group:g,data})=>g!==dev&&g!==top&&<div className="suspectedBundle" key={g.id}>
<button type="button" disabled={!Number(g.tokenAmount)} aria-pressed={id===g.id} onClick={()=>edit({seller:g.id,wallets:[]})}>
<span>{g.label}</span><span>{g.walletCount} wallets · {num(pct(g.tokenAmount)??0,2)}%</span>
</button>
{data?.evidence.map((e,i)=>{
const shortText=e.replace(/[1-9A-HJ-NP-Za-km-z]{32,}/g,short);
return <small key={i} title={e}>{id===g.id||!data.source||data.source!=="same-slot-early-buyers"?shortText:shortText.split(":")[0]+"."}</small>
})}
{data?.source==="same-slot-early-buyers"&&<small>Amount received at launch; may differ from current balance.</small>}
{!data&&<small>Common control is unverified.</small>}
</div>)}
{bundles.length>0&&<small className="bundleNote">Suspected bundles overlap other holders. Common control is unverified.</small>}
{largest&&largest!==dev&&largest!==top&&largest.kind!=="bundle"&&<button aria-pressed={id===largest.id} onClick={()=>edit({seller:largest.id})}>{largest.label}</button>}
{other&&id===other.id&&<small>Estimated from supply outside known groups and pool inventory.</small>}
<small>{id===custom.id?'Your group · '+custom.walletCount+' selected':'Tap wallets to build your group'}</small>
<Wallets {...{s,edit,snap}}/>
<h3>How do they sell?</h3>
<div className="pathCaption">Primary path <span>Compare ±</span></div>
{patterns.map((label,i)=>{
const r=previews?.find(p=>p.name===label)?.result
const points=r?[{t:0,price:+r.chart[0].price},...executions(r).map(x=>({t:x.elapsed??0,price:+x.fill.priceAfter}))]:[]
const j=active.indexOf(i)
return <PatternCard key={label} label={label} points={points} primary={primary===i} compared={j>=0} color={j===0?'#f381b4':colors[j]??'#aaa5bb'} onSelect={()=>select(i)} locked={j===0||(j>0&&active.length<=2)} onCompare={()=>edit({patterns:j>0?active.filter(n=>n!==i):[...active.slice(0,2),i]})}/>
})}
<Range label="Bag sold" min={1} max={100} value={primary===3?s.share:100} unit="%" onChange={share=>tune({share})}/>
<Range label="Sells" min={1} max={20} value={count} onChange={slices=>tune({slices})}/>
<Range label="Spacing" min={0} max={Math.max(180,delay)} value={count===1?0:delay} unit="s" onChange={delay=>tune({delay:Math.max(1,delay),slices:Math.max(count,2)})}/>
<div className="dipBuyers" role="group" aria-labelledby="dip-buyers-label">
<div id="dip-buyers-label">Assumed dip buyers between sells</div>
<div className="dipOptions">
{[0,1,5,10].map((n,i)=><button type="button" key={n} aria-pressed={(s.dipBuy??0)===n} title={n?n+"% of current pool quote liquidity":"No assumed buyers"} onClick={()=>edit({dipBuy:n})}>{["Off","Low","Medium","High"][i]}</button>)}
</div>
<small>{+dip>0?<>Assumption: buyers spend {num(dip,6)} {quoteUnit} ({s.dipBuy}% of pool liquidity) between each pair of sells. Not observed trading.</>:"Off: no new buyers between sells. Choose an amount to model assumed buying."}</small>
</div>
</>
}
