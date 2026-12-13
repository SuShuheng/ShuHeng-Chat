import './workOrb.css'

const dots = Array.from({length: 24}, (_, i) => {
  const z = 1 - 2 * (i + .5) / 24
  const r = Math.sqrt(1 - z*z)
  const a = i * 2.399963
  return [12 + 9 * r * Math.cos(a), 12 + 9 * r * Math.sin(a), .45 + (z+1)*.32, .32 + (z+1)*.28]
})

// At rest, use a regular hexagonal lattice instead of the live sphere's
// perspective dots, which intentionally vary in size and opacity.
const restDots = [-2,-1,0,1,2].flatMap(row => {
  const columns = 5 - Math.abs(row)
  return Array.from({length:columns}, (_,col) => [
    12 + (col - (columns - 1)/2)*4, 12 + row*2*Math.sqrt(3), .84, .8,
  ])
})

export function WorkOrb({mode,paused=false}:{mode:'connecting'|'working';paused?:boolean}) {
  return <svg className="work-orb" data-work-orb={mode} data-work-paused={paused || undefined} viewBox="0 0 24 24" aria-hidden="true">
    {(paused ? restDots : dots).map(([cx,cy,r,opacity],i)=><circle key={i} cx={cx} cy={cy} r={r} opacity={opacity}/>)}
  </svg>
}
