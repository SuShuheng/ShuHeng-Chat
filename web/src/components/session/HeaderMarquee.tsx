import {useLayoutEffect,useRef,useState,type CSSProperties} from 'react'
import './headerMarquee.css'

/** One measured line. Re-rendering a streaming message does not restart it. */
export function HeaderMarquee({text,decorative=false}:{text:string;decorative?:boolean}){
  const frame=useRef<HTMLSpanElement>(null)
  const inner=useRef<HTMLSpanElement>(null)
  const [distance,setDistance]=useState(0)
  useLayoutEffect(()=>{
    const box=frame.current, line=inner.current
    if(!box||!line){return}
    const measure=()=>setDistance(Math.max(0,line.offsetWidth-box.clientWidth))
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(box)
    observer.observe(line)
    return ()=>observer.disconnect()
  },[text])
  return <span ref={frame} className="header-marquee" data-marquee-overflow={distance>1||undefined}
      style={{'--marquee-end':'-'+distance+'px','--marquee-time':Math.max(4,Math.min(24,(distance+30)/25))+'s'} as CSSProperties}
      title={decorative?undefined:text} aria-hidden={decorative||undefined}>
    <span ref={inner} key={text} className="header-marquee-line">{text}</span>
  </span>
}
