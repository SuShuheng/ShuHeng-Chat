(() => {
  let seq = 0
  const pending = new Map()
  const native = window.AndroidSeekDeck
  window.seekDeckAndroid = true
  window.seekDeckAndroidBack = () => {
    if (!document.dispatchEvent(new Event('seekdeck:android-back', {cancelable:true}))) return true
    const dialogs = Array.from(document.querySelectorAll('dialog[open],[role="dialog"][aria-modal="true"]'))
    const dialog = dialogs[dialogs.length - 1]
    if (!dialog) return false
    const back = dialog.querySelector('[data-settings-category-back]')
    if (back) { back.click(); return true }
    if (dialog instanceof HTMLDialogElement) {
      if (dialog.dispatchEvent(new Event('cancel', {cancelable:true}))) dialog.close()
    } else document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true}))
    return true
  }
  window.webkit = {messageHandlers:{seekDeck:{postMessage(value) {
    return new Promise((resolve,reject) => {
      if(!native){reject(new Error('请先更新 Android System WebView。'));return}
      const id=++seq
      const timer=setTimeout(()=>{
        if(pending.delete(id))reject(new Error('Android bridge timeout'))
      },420000)
      pending.set(id,{resolve,reject,timer})
      try{native.postMessage(JSON.stringify({id,value}))}
      catch(e){clearTimeout(timer);pending.delete(id);reject(e)}
    })
  }}}}
  if(native) native.onmessage=e=>{
    try {
      const packet=JSON.parse(e.data)
      if(packet.event){window.seekDeckReceive?.(packet.event);return}
      const task=pending.get(packet.id)
      if(!task)return
      pending.delete(packet.id);clearTimeout(task.timer)
      if(packet.error)task.reject(new Error(packet.error))
      else task.resolve(packet.value)
    } catch {}
  }
})()
