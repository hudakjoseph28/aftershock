import type {RefObject} from "react"

export type PriceMapping={toY:(percent:number)=>number;fromY:(y:number)=>number}
export function PriceHandle({value,label,min,max,mapping,onChange}:{value:number;label:string;min:number;max:number;mapping:RefObject<PriceMapping|null>;onChange:(percent:number)=>void}){
 const update=(v:number)=>onChange(Math.max(min,Math.min(max,Math.round(v))))
 return <button className={"priceHandle "+(min<0?"loss":"gain")} data-limit={value} role="slider" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={value+"%"} aria-orientation="vertical"
 onKeyDown={e=>{
 const d=({ArrowUp:1,ArrowRight:1,ArrowDown:-1,ArrowLeft:-1} as Record<string,number>)[e.key]
 if(d){e.preventDefault();update(value+d*(e.shiftKey?5:1))}
 }}
 onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
 onPointerMove={e=>{
 if(!e.currentTarget.hasPointerCapture(e.pointerId)||!mapping.current)return
 update(mapping.current.fromY(e.clientY-e.currentTarget.parentElement!.getBoundingClientRect().top))
 }}>
 <span>{label} {value>0?"+":""}{value}%</span></button>
}
