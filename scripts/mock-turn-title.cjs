// Separate the auxiliary title call from regular fixture turn counts. Supports
// all three configured API formats and does not forward any request.
exports.installTurnTitleFixture = (page, title = '测试对话') => page.addInitScript((fixtureTitle) => {
  const installed = new WeakSet()
  const wrap = (bridge) => {
    const handler = bridge?.messageHandlers?.seekDeck
    if (!handler || installed.has(handler)) return bridge
    installed.add(handler)
    const previous = handler.postMessage
    handler.postMessage = (req) => {
      if (req.op === 'request' && req.route === '/anthropic/v1/messages') {
        let body
        try {
          body = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body), c => c.charCodeAt(0))))
        } catch {}
        const system = body?.system ?? body?.instructions ?? body?.messages?.find(t => t.role === 'system')?.content
        if (typeof system === 'string' && system.startsWith('Produce a concise chat title')) {
          const {id,format} = req
          const model = body.model
          const events = format === 'responses' ? [
            {type:'response.output_text.delta',delta:fixtureTitle},{type:'response.completed',response:{id,status:'completed'}},
          ] : format === 'completions' ? [
            {id,model,choices:[{delta:{content:fixtureTitle},finish_reason:'stop'}]},
          ] : [
            {type:'message_start',message:{id,model}},
            {type:'content_block_start',index:0,content_block:{type:'text',text:fixtureTitle}},
            {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'},
          ]
          const data = new TextEncoder().encode(events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''))
          setTimeout(()=>{
            window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'})
            window.seekDeckReceive({type:'data',id,data:btoa(String.fromCharCode(...data))})
            window.seekDeckReceive({type:'end',id})
          },15)
          return Promise.resolve(true)
        }
      }
      return previous.call(handler,req)
    }
    return bridge
  }
  let current = wrap(window.webkit)
  Object.defineProperty(window,'webkit',{configurable:true,get:()=>current,set:value=>{current=wrap(value)}})
}, title)
