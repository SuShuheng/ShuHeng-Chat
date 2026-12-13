import clsx from 'clsx'
import { Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { isAndroid } from '../../services/api/nativeBridge.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconCheckOutline16, IconChevronDownOutline14 } from '../base/icons.js'
import css from './SettingsSelect.module.css'

type Input = {children:ReactNode;value:string|number;disabled?:boolean;className?:string;id?:string;'aria-label'?:string;'aria-describedby'?:string;onValueChange:(value:string)=>void}
type Source = {children?:ReactNode;value?:string|number;disabled?:boolean;label?:string}
type Row = {type:'group';label:string}|{type:'option';label:ReactNode;value:string;disabled:boolean}
const rows = (children:ReactNode, disabled=false):Row[] => Children.toArray(children).flatMap((child):Row[]=>{
  if (!isValidElement<Source>(child)) return []
  if(child.type===Fragment) return rows(child.props.children,disabled)
  if(child.type==='optgroup') return [{type:'group',label:child.props.label??''},...rows(child.props.children,disabled||!!child.props.disabled)]
  if(child.type==='option' && child.props.value!==undefined) return [
    {type:'option',value:String(child.props.value),label:child.props.children,disabled:disabled||!!child.props.disabled},
  ]
  return []
})

/** The in-app Android list preserves the supplied select options, including disabled rows and provider groups. */
export function SettingsSelect({children,onValueChange,...props}:Input) {
  if(!isAndroid) return <select {...props} onChange={e=>onValueChange(e.currentTarget.value)}>{children}</select>
  return <AndroidSelect {...props} onValueChange={onValueChange}>{children}</AndroidSelect>
}
function AndroidSelect({children,onValueChange,value,disabled,className,id,...aria}:Input) {
  const listId=useId()
  const items=rows(children)
  const selected=items.findIndex(row=>row.type==='option'&&row.value===String(value))
  const choices=items.flatMap((row,index)=>row.type==='option'&&!row.disabled?[index]:[])
  const current=items[selected]
  const [shown,setShown]=useState(false)
  const [active,setActive]=useState(-1)
  const open=shown&&!disabled
  const {anchorRef,floatingRef,position}=useAnchoredPosition<HTMLButtonElement,HTMLDivElement>(open,{clampToViewport:true,maxHeight:324})
  const close=(focus=false)=>{setShown(false);if(focus)anchorRef.current?.focus({preventScroll:true})}
  const start=()=>{setActive(choices.includes(selected)?selected:choices[0]??-1);setShown(true)}
  const select=(index:number)=>{
    const row=items[index]
    if(row?.type!=='option'||row.disabled)return
    close(true)
    if(row.value!==String(value))onValueChange(row.value)
  }
  useDismiss(open,[anchorRef,floatingRef],()=>close(true),{captureEscape:true})
  useEffect(()=>{
    if(!open)return
    const back=(event:Event)=>{event.preventDefault();close(true)}
    document.addEventListener('seekdeck:android-back',back)
    return ()=>document.removeEventListener('seekdeck:android-back',back)
  },[open])
  useLayoutEffect(()=>{
    if(open&&active>=0)floatingRef.current?.querySelector<HTMLElement>('[data-option-index="'+active+'"]')?.scrollIntoView({block:'nearest'})
  },[open,active,floatingRef])
  return <>
    <button type="button" {...aria} id={id} ref={anchorRef} disabled={disabled}
      data-settings-select className={clsx(css.button,className)}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open?listId:undefined}
      aria-activedescendant={open&&active>=0?listId+'-'+active:undefined}
      onClick={()=>open?close():start()}
      onKeyDown={event=>{
        if(event.key==='Tab'){if(open)close();return}
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){
          event.preventDefault()
          if(!open){start();return}
          const i=choices.indexOf(active)
          if(choices.length)setActive(choices[(i+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length]!)
        }else if(open&&(event.key==='Home'||event.key==='End')){
          event.preventDefault();setActive((event.key==='Home'?choices[0]:choices.at(-1))??-1)
        }else if(open&&(event.key==='Enter'||event.key===' ')){
          event.preventDefault();select(active)
        }
      }}>
      <span>{current?.type==='option'?current.label:''}</span><IconChevronDownOutline14 />
    </button>
    {open&&createPortal(<div id={listId} ref={floatingRef} role="listbox"
      aria-label={aria['aria-label']} className={css.menu} data-settings-picker
      style={{...position, minWidth:Math.min(anchorRef.current?.getBoundingClientRect().width??160,window.innerWidth-16), visibility:position?'visible':'hidden'}}>
      {items.map((row,index)=>row.type==='group'
        ? <div key={index} className={css.group} role="presentation">{row.label}</div>
        : <div key={index} id={listId+'-'+index} role="option" data-option-index={index}
            aria-selected={index===selected} aria-disabled={row.disabled||undefined}
            className={clsx(css.option,index===active&&css.active)}
            onPointerDown={e=>{if(e.pointerType==='mouse')e.preventDefault()}}
            onClick={()=>select(index)}>
            <span>{row.label}</span>{index===selected?<IconCheckOutline16/>:null}
          </div>)}
    </div>,document.body)}
  </>
}
