import assert from 'node:assert/strict'
import { encodeWav, MAX_SECONDS, SAMPLE_RATE } from '../web/src/services/speech/recorder.ts'

const a = new Float32Array([1,0,-1,0.5]), b = new Float32Array([0.5,0.5,-1,-1,-1])
const sample = await encodeWav([a,b],a.length+b.length,48000).arrayBuffer()
const pcm = new DataView(sample)
assert.equal(pcm.getUint32(24,true),SAMPLE_RATE)
assert.equal(pcm.getUint32(40,true),6)
assert.deepEqual([44,46,48].map(i=>pcm.getInt16(i,true)),[0,16383,-32768])
for(const rate of [8000,16000,44100,48000]) {
  const parts = [new Float32Array(100).fill(1),new Float32Array(rate-100).fill(1)]
  const out = await encodeWav(parts,rate,rate).arrayBuffer()
  assert.equal(out.byteLength,44+2*SAMPLE_RATE)
  assert.ok(new Int16Array(out,44).every(v=>v===32767))
}
const over=new Float32Array(16000*(MAX_SECONDS+1))
const capped=await encodeWav([over],over.length,16000).arrayBuffer()
assert.equal(capped.byteLength,44+2*MAX_SECONDS*SAMPLE_RATE)
console.log('PASS 8/16/44.1/48 kHz WAV, weighted resample across input chunks, and 120-second cap')
