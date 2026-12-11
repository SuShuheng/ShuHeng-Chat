type Name = 'close'|'more'|'save'|'share'|'edit'|'resize'|'mark'|'remove'|'prev'|'next'|'plus'|'minus'|'reset'|'copy'|'refresh'|'stack'|'tick'
const paths:Record<Name,string> = {
  close:'M6 6l12 12M18 6L6 18',more:'M4 12h.01M12 12h.01M20 12h.01',
  save:'M12 3v12m-4-4 4 4 4-4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  share:'M12 15V3m-4 4 4-4 4 4M6 10H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1',
  edit:'M9 12h6m-3-3v6M20 18.2a8.5 8.5 0 1 0-3 1.8l2.2.6a1 1 0 0 0 1.1-1.3z',
  resize:'M6 6H3V3m18 3V3h-3M3 18v3h3m12 0h3v-3M7 7h10v10H7z',
  mark:'M3 16C7 6 15 3 14 8c-.8 3.1-7 8.5-4.2 9.6 2.2.7 6.8-7.8 8.8-5.9s-3.2 6.2-1.4 7.2c1.2.7 2.7-1 3.9-2.1',
  remove:'M4.5 14.5 14.5 4.5a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8l-10 10a2 2 0 0 1-2.8 0l-2.2-2.2a2 2 0 0 1 0-2.8zm5-5 5 5',
  prev:'m15 5-7 7 7 7',next:'m9 5 7 7-7 7',plus:'M12 5v14M5 12h14',minus:'M5 12h14',
  reset:'M4 11a8 8 0 1 1 2 6M4 6v5h5',copy:'M9 9h12v12H9zM15 3H3v12',
  refresh:'M20 4v5h-5M20 9a8 8 0 1 0 0 7',stack:'M9 3h11v12M4 8h12v12H4z',tick:'m5 12 5 5L19 8',
}
export function ImageGlyph({name,size=22}:{name:Name;size?:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor"
    strokeWidth={name==='more'?3.5:1.8} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}
