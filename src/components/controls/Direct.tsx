import {Check,Plus,Minus} from 'lucide-react'
import {num} from '@/lib/model'
import {useEffect,useState} from 'react'

export function Range({label,value,min,max,unit="",step=1,onChange}:{label:string;value:number;min:number;max:number;unit?:string;step?:number;onChange:(n:number)=>void}){
return <label className="rangeControl"><span>{label}<output>{value}{unit}</output></span><input type="range" min={min} max={max} step={step} value={value} aria-label={label} aria-valuetext={value+unit} onChange={e=>onChange(e.target.valueAsNumber)}/></label>
}
type Segment={id?:string;label:string;color:string;share?:number}
export function SupplyBar({segments,selected,onSelect}:{segments:Segment[];selected:string;onSelect:(id:string)=>void}){
function part(item:Segment,bar:boolean){
const {label,id,color,share}=item
const title=label+" · "+(share===undefined?"Unknown":num(share,2)+"%")
return <button key={label} type="button" title={title} aria-label={title} disabled={!id} aria-pressed={!!id&&id===selected} onClick={()=>id&&onSelect(id)} style={bar?{width:(share??0)+"%",background:color}:undefined}>{!bar&&<><i style={{background:color}}/>{label}<b>{share===undefined?'—':num(share,1)+'%'}</b></>}</button>
}
return <><div className="supplyBar">{segments.filter(x=>x.share).map(x=>part(x,true))}</div><div className="supplyKey">{segments.map(x=>part(x,false))}</div></>
}
export function HolderList({rows,onToggle}:{rows:{key:string;address:string;share:number;selected:boolean}[];onToggle:(key:string)=>void}){
return <div className="holderRows">{rows.map(h=><button key={h.key} title={h.address} aria-pressed={h.selected} onClick={()=>onToggle(h.key)}>{h.selected?<Check size={14}/>:<Plus size={14}/>}{h.address.slice(0,6)}…{h.address.slice(-4)}<b>{num(h.share,3)}%</b></button>)}</div>
}
type Point={t:number;price:number}
export function PatternCard({label,points,primary,compared,color,onSelect,onCompare,locked}:{label:string;points:Point[];primary:boolean;compared:boolean;color:string;onSelect:()=>void;onCompare:()=>void;locked:boolean}){
const low=Math.min(...points.map(p=>p.price)),high=Math.max(...points.map(p=>p.price))
const d=points.map(({t,price},i)=>{const x=3+43*t/Math.max(90,points.at(-1)!.t),y=4+19*(high-price)/(high-low||1);return i?'H'+x+'V'+y:'M0 '+y+'H3'}).join('')+'H49'
return <div className={'pathCard'+(primary?' chosen':'')}>
<button aria-pressed={primary} onClick={onSelect}><svg viewBox="0 0 50 28" aria-hidden="true">{points.length>1&&<path d={d} stroke={color} strokeWidth="2" fill="none" strokeLinejoin="round"/>}</svg>{label}</button>
<button aria-label={'Compare '+label} aria-pressed={compared} title={primary?'Primary path':compared?'Remove comparison':'Add comparison'} disabled={locked} onClick={onCompare} style={{color}}>{primary?<Check size={15}/>:compared?<Minus size={15}/>:<Plus size={15}/>}</button></div>
}

export function Count({value}:{value:string}){
const [shown,setShown]=useState(value)
useEffect(()=>{
 const match=value.match(/^([^\d]*?)(\d[\d,]*(?:\.\d+)?)(.*)$/)
 const media=matchMedia('(prefers-reduced-motion: reduce)')
 if(!match||media.matches){setShown(value);return}
 const [,prefix,number,suffix]=match
 const plain=number.replaceAll(",",""),target=+plain
 if(!target){setShown(value);return}
 const digits=plain.split('.')[1]?.length??0
 const start=performance.now()
 let frame=0
 function tick(now:number){
 const t=Math.max(0,Math.min(1,(now-start)/360))
 if(t===1||media.matches){setShown(value);return}
 const n=target*(1-(1-t)**3)
 const text=number.includes(",")?n.toLocaleString("en-US",{minimumFractionDigits:digits,maximumFractionDigits:digits}):n.toFixed(digits)
 setShown(prefix+text+suffix)
 frame=requestAnimationFrame(tick)
 }
 frame=requestAnimationFrame(tick)
 return ()=>cancelAnimationFrame(frame)
},[value])
return <span className="count">{shown}</span>
}
