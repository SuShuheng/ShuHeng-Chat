import {useId} from 'react'

type Point={label:string;amount:number|undefined;count:number}
type TrendProps={points:Point[]; selected:string; format:(n:number|undefined)=>string; onSelect:(key:string)=>void; filterLabel:string; chartLabel:string; peakLabel:string; styleMode:'line'|'bars'}

export function BillingTrend({points,selected,format,onSelect,filterLabel,chartLabel,peakLabel,styleMode}:TrendProps) {
  const fill=useId()
  const W=640,H=180, top=23,bottom=154,left=26,right=614
  const maximum=Math.max(0,...points.flatMap(p=>p.amount===undefined?[]:[p.amount]))
  const max=maximum>0 ? maximum : 1
  const x=(index:number)=>points.length===1?(left+right)/2:left+(right-left)*(index/(points.length-1))
  const y=(value:number)=>bottom-(bottom-top)*(value/max)
  const chunks: {x:number;y:number}[][]=[]
  for(const [index,point] of points.entries()){
    if(point.amount===undefined) continue
    const previous=points[index-1]
    const join=previous?.amount!==undefined&&Date.parse(point.label)-Date.parse(previous.label)===86400000
    if(!join||!chunks.length)chunks.push([])
    chunks[chunks.length-1].push({x:x(index),y:y(point.amount)})
  }
  const selectedPoint=points.find(point=>point.label===selected)
  return <div className="bill-trend" data-chart={styleMode} aria-label={chartLabel}>
    <div className="bill-trend-info" aria-live="polite">{selectedPoint ? <><time>{selectedPoint.label}</time><strong>{format(selectedPoint.amount)}</strong></> :
      <><span>{points.at(0)?.label} {points.length>1 ? ' → '+points.at(-1)?.label : ''}</span><strong>{points.some(point=>point.amount!==undefined)?peakLabel+' '+format(maximum):'—'}</strong></>}</div>
    <div className="bill-trend-scroll">
      <div className="bill-trend-canvas" style={{minInlineSize:Math.max(0,points.length*44)+'px'}}>
        <div className="bill-trend-plot">
          <svg viewBox={'0 0 '+W+' '+H} preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id={fill} x1="0" x2="0" y1="0" y2="1"><stop stopColor="currentColor" stopOpacity=".26"/><stop offset="100%" stopColor="currentColor" stopOpacity=".015"/></linearGradient></defs>
            {[top,(top+bottom)/2,bottom].map(pos=><line key={pos} className="bill-gridline" x1={left} x2={right} y1={pos} y2={pos}/>)}
            {styleMode==='bars'&&points.map((point,index)=>{
              if(point.amount===undefined)return null
              const width=Math.min(26,(right-left)/Math.max(1,points.length)*.55)
              const height=Math.max(1,bottom-y(point.amount))
              return <rect key={point.label} className="bill-trend-column" x={x(index)-width/2} y={bottom-height}
                width={width} height={height} rx="3" fill="currentColor" opacity={point.label===selected?1:.68}/>
            })}
            {styleMode==='line'&&chunks.filter(chunk=>chunk.length>1).map((chunk,index)=>{
              const data=chunk.map(pos=>pos.x+','+pos.y).join(' ')
              return <g key={index}><polygon fill={'url(#'+fill+')'} points={chunk[0].x+','+bottom+' '+data+' '+chunk[chunk.length-1].x+','+bottom}/>
                <polyline fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="2.5" strokeLinejoin="round" points={data}/></g>
            })}
          </svg>
          {points.map((point,index)=><button type="button" key={point.label} className="bill-trend-point" aria-pressed={selected===point.label}
            aria-label={filterLabel+' '+point.label+' · '+format(point.amount)} title={point.label+' · '+format(point.amount)}
            data-missing={point.amount===undefined||undefined}
            style={{left:(100*x(index)/W)+'%',top:(100*(point.amount===undefined?bottom:y(point.amount))/H)+'%'}}
            onClick={()=>onSelect(point.label)}><i/></button>)}
        </div>
        <div className="bill-trend-axis" aria-hidden="true">
          {points.map((point,index)=><span key={point.label} style={{left:(100*x(index)/W)+'%'}}>{point.label.slice(5)}</span>)}
        </div>
      </div>
    </div>
  </div>
}

type BarsProps={entries:Point[];selected:string;format:(n:number|undefined)=>string; onSelect:(id:string)=>void; name:(id:string)=>string}
export function BillingBars({entries,selected,format,onSelect,name}:BarsProps) {
  const max=Math.max(0,...entries.map(entry=>entry.amount??0))
  return <div className="bill-ranking">
    {entries.map((entry,index)=><button type="button" className="bill-ranking-row" key={entry.label}
      aria-pressed={selected===entry.label} onClick={()=>onSelect(entry.label===selected?'':entry.label)}>
      <span className="bill-rank-badge">{index+1}</span>
      <strong className="bill-rank-label">{name(entry.label)}</strong>
      <b>{format(entry.amount)}</b>
      <span className="bill-rank-track" aria-hidden="true">{entry.amount!==undefined&&max>0&&<i style={{inlineSize:Math.max(0,100*entry.amount/max)+'%'}}/>}</span>
    </button>)}
  </div>
}
