import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const raster = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII='
let response
const calls=[]
globalThis.window = {webkit:{messageHandlers:{seekDeck:{postMessage:async body=>{
  calls.push(body)
  if (response instanceof Error) throw response
  return response
}}}}}
const {DEFAULT_MAGPIE_IMAGE_MODEL, MagpieImageError, listMagpieImages, runMagpieImage} = await import(pathToFileURL(process.argv[2]))
const input = {model:DEFAULT_MAGPIE_IMAGE_MODEL,prompt:'Fixture only',n:1}
response = [{id:DEFAULT_MAGPIE_IMAGE_MODEL,name:'GPT Image 2'},{id:'group/mixed',name:'Route group'},
            {id:'space in/model',name:'Bad'},{id:'ark/my-model',name:'Seedream'}]
assert.deepEqual((await listMagpieImages()).map(x=>x.id),[input.model,'ark/my-model'])
assert.deepEqual(calls.at(-1),{op:'magpieImageModels'})
response={images:[{dataUrl:raster,width:1,height:1}],usage:{input_tokens:1}}
assert.equal((await runMagpieImage({...input,complexity:'high'})).images.length,1)
assert.equal(calls.at(-1).complexity,undefined)
assert.ok(!('key' in calls.at(-1)))
await runMagpieImage({...input,model:'openai/gpt-image-2.6',complexity:'medium',background:'transparent',source:raster,mask:raster,region:[400,700,600,850]})
assert.equal(calls.at(-1).complexity,'medium')
assert.equal(calls.at(-1).source,raster)
assert.equal(calls.at(-1).mask,raster)
assert.deepEqual(calls.at(-1).region,[400,700,600,850])
assert.ok(!('markedPreview' in calls.at(-1)))
assert.equal(calls.at(-1).op,'magpieImageRun')
const n=calls.length
await assert.rejects(runMagpieImage({...input,source:'https://example.invalid/image.png'}),e=>e.code==='image-invalid-source' && !e.uncertain)
await assert.rejects(runMagpieImage({...input,mask:raster}),e=>e.code==='image-invalid-mask' && !e.uncertain)
await assert.rejects(runMagpieImage({...input,source:raster,mask:raster,region:[1,2,0,50]}),e=>e.code==='image-invalid-mask' && !e.uncertain)
await assert.rejects(runMagpieImage({...input,n:5}),e=>e.code==='image-invalid' && !e.uncertain)
assert.equal(calls.length,n)
for (const [code,uncertain] of [['image-auth',false],['image-rate',false],['image-timeout',true],['image-network',true],['nondescript',true]]) {
  response = new Error(code)
  await assert.rejects(runMagpieImage(input),e=>e instanceof MagpieImageError && e.uncertain===uncertain)
}
response={images:[{dataUrl:'https://example.invalid/image.png',width:1,height:1}]}
await assert.rejects(runMagpieImage(input),e=>e.code==='image-result-unavailable' && e.uncertain)
response={images:[{dataUrl:raster,width:1,height:1},{dataUrl:'data:image/svg+xml;base64,ABCD',width:1,height:1}]}
const partial=await runMagpieImage({...input,n:2})
assert.equal(partial.images.length,1);assert.equal(partial.partial,true)
console.log('PASS Magpie image bridge mock: catalog, sanitized fields, local raster validation, partials, rejection vs uncertain')
