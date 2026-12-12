import {useEffect,useRef,useState,type InputHTMLAttributes} from 'react'
import {useTranslate} from '../../i18n/index.js'
import styles from './SettingsControls.module.css'

export const SettingsSwitch=({className,...props}:Omit<InputHTMLAttributes<HTMLInputElement>,'type'|'role'>)=>
  <input {...props} type="checkbox" role="switch" className={[styles.switch,className].filter(Boolean).join(' ')}/>

type SecretProps=Omit<InputHTMLAttributes<HTMLInputElement>,'type'|'className'> & {
  saved?:boolean
  loadSecret?:()=>Promise<string>
}
export function SettingsSecret({saved,loadSecret,value,...props}:SecretProps){
  const t=useTranslate()
  const root=useRef<HTMLSpanElement>(null)
  const [visible,setVisible]=useState(false)
  const [revealed,setRevealed]=useState('')
  const [failure,setFailure]=useState(false)
  useEffect(()=>{
    let live=true
    if(visible&&saved&&loadSecret&&!value){
      void loadSecret().then(s=>{if(live){setRevealed(s);setFailure(!s)}}).catch(()=>{if(live)setFailure(true)})
    }
    return ()=>{live=false}
  },[visible,saved,loadSecret,value])
  useEffect(()=>{
    const hide=()=>{setVisible(false);setRevealed('');setFailure(false)}
    const onVisibility=()=>{if(document.hidden)hide()}
    document.addEventListener('visibilitychange',onVisibility)
    const onCollapse=(event:Event)=>{
      if(event.target instanceof HTMLDetailsElement&&!event.target.open&&root.current&&event.target.contains(root.current))hide()
    }
    document.addEventListener('toggle',onCollapse,true)
    window.addEventListener('blur',hide)
    return ()=>{document.removeEventListener('visibilitychange',onVisibility);document.removeEventListener('toggle',onCollapse,true);window.removeEventListener('blur',hide)}
  },[])
  const savedValue=Boolean(saved&&loadSecret&&!value)
  return <span ref={root} className={styles.secret}>
    <input {...props} value={savedValue&&visible&&props.readOnly?revealed:value} readOnly={props.readOnly}
      placeholder={savedValue?(visible?((!props.readOnly&&revealed)||(failure?t('settingsSecretUnavailable'):'…')):'••••••••••••'):props.placeholder}
      onChange={e=>{setRevealed('');setFailure(false);props.onChange?.(e)}}
      type={visible?'text':'password'} className={styles.secretInput} autoCorrect="off" data-private="true"/>
    <button className={styles.eye} type="button" disabled={props.disabled}
      aria-label={t(visible?'settingsSecretHide':'settingsSecretShow')} aria-pressed={visible}
      onMouseDown={e=>e.preventDefault()} onClick={()=>{setRevealed('');setFailure(false);setVisible(!visible)}}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.55" aria-hidden="true">
        <path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z"/>
        <circle cx="12" cy="12" r="2.5"/>
        {!visible&&<path d="m3 21 18-18" strokeLinecap="round"/>}
      </svg>
    </button>
  </span>
}
