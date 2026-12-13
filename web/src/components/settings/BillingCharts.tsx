import {useId} from 'react'

type Point={label:string;amount:number|undefined;count:number;partial?:boolean}
type TrendProps={inspect:(label:string)=>void;requestLabel:string;partialLabel:string;points:Point[]; selected:string; format:(n:number|undefined)=>string; onSelect:(key:string)=>void; filterLabel:string; chartLabel:string; peakLabel:string; axisValue:(n:number)=>string}

export function BillingTrend({inspect,requestLabel,partialLabel,points,selected,format,onSelect,filterLabel,chartLabel,peakLabel,axisValue}:TrendProps) {
  const fill=useId()
  const W=640,H=180, top=23,bottom=154,left=26,right=614
  const maximum=Math.max(0,...points.flatMap(p=>p.amount===undefined?[]:[p.amount]))
  const max=billingScale(maximum)
  const x=(index:number)=>points.length===1?(left+right)/2:left+(right-left)*(index/(points.length-1))
  const y=(value:number)=>bottom-(bottom-top)*(value/(max||1))
  const chunks: {x:number;y:number}[][]=[]
  for(const [index,point] of points.entries()){
    if(point.amount===undefined) continue
    const previous=points[index-1]
    const join=previous?.amount!==undefined&&Date.parse(point.label)-Date.parse(previous.label)===86400000
    if(!join||!chunks.length)chunks.push([])
    chunks[chunks.length-1].push({x:x(index),y:y(point.amount)})
  }
  const selectedPoint=points.find(point=>point.label===selected)??points.find(point=>point.amount===maximum)??points.at(-1)
  return <div className="bill-trend" aria-label={chartLabel}>
    <div className="bill-trend-info" aria-live="polite">{selectedPoint ? <><button className="bill-inspect" type="button" aria-label={selectedPoint.label+' · '+requestLabel} onClick={()=>inspect(selectedPoint.label)}><time>{selectedPoint.label}</time> · {requestLabel} ›</button><b>{format(selectedPoint.amount)}{selectedPoint.partial?' · '+partialLabel:''}</b></> :
      <><span>{points.at(0)?.label} {points.length>1 ? ' → '+points.at(-1)?.label : ''}</span><strong>{points.some(point=>point.amount!==undefined)?peakLabel+' '+format(maximum):'—'}</strong></>}</div>
    <div className="bill-chart-frame">
    <BillingAxis max={max} format={axisValue} top={top/H*100} bottom={bottom/H*100}/>
    <div className="bill-trend-scroll">
      <div className="bill-trend-canvas" style={{minInlineSize:Math.max(0,points.length*32)+'px'}}>
        <div className="bill-trend-plot">
          <svg viewBox={'0 0 '+W+' '+H} preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id={fill} x1="0" x2="0" y1="0" y2="1"><stop stopColor="currentColor" stopOpacity=".30"/><stop offset="100%" stopColor="currentColor" stopOpacity=".015"/></linearGradient></defs>
            {[top,(top+bottom)/2,bottom].map(pos=><line key={pos} className="bill-gridline" x1={left} x2={right} y1={pos} y2={pos}/>)}
            {selectedPoint&&<line className="bill-chart-guide" x1={x(points.indexOf(selectedPoint))} x2={x(points.indexOf(selectedPoint))} y1={top} y2={bottom}/>}
            {chunks.filter(chunk=>chunk.length>1).map((chunk,index)=>{
              const data=chunk.map(pos=>pos.x+','+pos.y).join(' ')
              return <g key={index}><polygon fill={'url(#'+fill+')'} points={chunk[0].x+','+bottom+' '+data+' '+chunk[chunk.length-1].x+','+bottom}/>
                <polyline fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" points={data}/></g>
            })}
          </svg>
          {points.map((point,index)=><button type="button" key={point.label} className="bill-trend-point"
            tabIndex={points.length<24||selectedPoint?.label===point.label?0:-1}
            onKeyDown={event=>{
              const step=event.key==='ArrowLeft'?-1:event.key==='ArrowRight'?1:0
              const next=points[index+step]
              if(!step||!next)return
              event.preventDefault()
              onSelect(next.label)
              event.currentTarget.parentElement?.querySelectorAll('button')[index+step]?.focus()
            }}
            aria-pressed={selectedPoint?.label===point.label}
            aria-label={filterLabel+' '+point.label+' · '+format(point.amount)} title={point.label+' · '+format(point.amount)}
            data-missing={point.amount===undefined||undefined}
            style={{left:(100*x(index)/W)+'%',top:(100*(point.amount===undefined?bottom:y(point.amount))/H)+'%'}}
            onClick={()=>onSelect(point.label)}><i/></button>)}
        </div>
        <div className="bill-trend-axis" aria-hidden="true">
          {points.map((point,index)=><span key={point.label} style={{left:(100*x(index)/W)+'%'}}>{point.label.slice(5)}</span>)}
        </div>
      </div>
    </div></div>
  </div>
}

type BarsProps={entries:Point[];selected:string;format:(n:number|undefined)=>string; onSelect:(id:string)=>void; name:(id:string)=>string;color?:(id:string)=>string}
export function BillingBars({entries,selected,format,onSelect,name,color}:BarsProps) {
  const max=Math.max(0,...entries.map(entry=>entry.amount??0))
  return <div className="bill-ranking">
    {entries.map((entry,index)=><button type="button" className="bill-ranking-row" key={entry.label}
      aria-pressed={selected===entry.label} onClick={()=>onSelect(entry.label===selected?'':entry.label)}>
      <span className="bill-rank-badge">{index+1}</span>
      <strong className="bill-rank-label">{name(entry.label)}</strong>
      <b>{format(entry.amount)}{entry.partial?'*':''}</b>
      <span className="bill-rank-track" aria-hidden="true">{entry.amount!==undefined&&max>0&&<i style={{inlineSize:Math.max(0,100*entry.amount/max)+'%',background:color?.(entry.label)}}/>}</span>
    </button>)}
  </div>
}

export function billingScale(value:number) {
  if(value<=0)return 0
  const unit=Math.pow(10,Math.floor(Math.log10(value)))
  if(unit===0)return value
  return ([1,2,2.5,5,10].find(step=>step*unit>=value) ?? 10)*unit
}

export function BillingAxis({max,format,top,bottom}:{max:number;format:(n:number)=>string;top:number;bottom:number}) {
  const values=max>0?[max,max/2,0]:[0]
  const labels=values.map(format)
  return <div className="bill-axis-rail" aria-hidden="true">
    <div className="bill-axis-plot">
      <span className="bill-axis-width">{labels.reduce((a,b)=>a.length>=b.length?a:b,"")}</span>
      {labels.map((label,index)=><span key={index}
        style={{top:(max>0?top+(bottom-top)*index/2:bottom)+'%'}}>{label}</span>)}
    </div>
  </div>
}
