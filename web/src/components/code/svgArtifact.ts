import {animationStyle,motionNode,transformStyle} from './svgMotion.js'
import {codeBytes, MAX_CODE_BYTES, MAX_CODE_PNG} from './codeArtifactExport.js'

const NS='http://www.w3.org/2000/svg'
const allowed=new Set('svg g defs symbol use title desc path rect circle ellipse line polyline polygon text tspan textPath marker clipPath mask pattern linearGradient radialGradient stop filter feBlend feColorMatrix feComponentTransfer feComposite feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence'.split(' '))
const safeAttr=new Set('id class role aria-label aria-labelledby aria-describedby width height viewBox preserveAspectRatio x x1 x2 y y1 y2 cx cy r rx ry d points dx dy rotate textLength lengthAdjust startOffset transform transform-origin fill fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity vector-effect opacity display visibility overflow color font-family font-size font-weight font-style letter-spacing word-spacing text-anchor dominant-baseline alignment-baseline baseline-shift writing-mode paint-order stop-color stop-opacity gradientUnits gradientTransform spreadMethod fx fy fr patternUnits patternContentUnits patternTransform clipPathUnits clip-rule maskUnits maskContentUnits clip-path mask filter marker-start marker-mid marker-end markerUnits markerWidth markerHeight refX refY orient filterUnits primitiveUnits in in2 result stdDeviation mode operator values type flood-color flood-opacity color-interpolation-filters scale surfaceScale diffuseConstant specularConstant specularExponent lighting-color azimuth elevation limitingConeAngle kernelUnitLength radius baseFrequency numOctaves seed stitchTiles offset k1 k2 k3 k4 slope intercept amplitude exponent tableValues xChannelSelector yChannelSelector'.split(' '))
const fragment=/^#[a-z0-9_.:-]{1,100}$/i
const reference=/^url\(\s*['"]?(#[a-z0-9_.:-]{1,100})['"]?\s*\)$/i
const localURLProps=new Set(['fill','stroke','filter','mask','clip-path','marker-start','marker-mid','marker-end'])
const safeCSS=new Set('fill fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity vector-effect opacity display visibility overflow color font-family font-size font-weight font-style letter-spacing word-spacing text-anchor dominant-baseline alignment-baseline baseline-shift writing-mode paint-order stop-color stop-opacity clip-path mask filter marker-start marker-mid marker-end flood-color flood-opacity'.split(' '))
const eligible=(key:string,value:string):string|undefined=>{
  if(value.length>160_000 || /[\\\p{Cc}]/u.test(value.replace(/[\t\r\n]/g,''))){return}
  const r=localURLProps.has(key) && reference.exec(value.trim())
  if(r){return 'url('+r[1]+')'}
  if(/(?:https?:|javascript:|data:|(?:image-set|cross-fade|image|paint|element|var|attr|env|src|url)\s*\(|\/\*|[<>{};@])/i.test(value)){return}
  return value
}
const declarations=(input:string,animate=true)=> [animate?animationStyle(input):'',...input.split(';').slice(0,128).flatMap(line=>{
  const i=line.indexOf(':')
  if(i<1){return []}
  const name=line.slice(0,i).trim().toLowerCase()
  const value=eligible(name,line.slice(i+1).trim())
  if(!safeCSS.has(name)&&!(value&&transformStyle(name,value))){return []}
  return value ? [name+':'+value] : []
})].filter(Boolean).join(';')

const selector=(v:string)=>v.length<=256 && /^(?:[.#][a-z_][\w-]*|[a-z][\w-]*)(?:[ \t,>]+(?:[.#][a-z_][\w-]*|[a-z][\w-]*))*$/i.test(v)
function safeStyles(value:string){
  const output:string[]=[]
  // Constructed sheets are never adopted into a document. Reject imports,
  // escapes and comments before parsing; rebuild the few permitted rules.
  const css=value.slice(0,60_000).replace(/\/\*[\s\S]*?\*\//g,'')
  if(/\\|@(?!keyframes\b)/i.test(css)){return ''}
  const add=(name:string,raw:string)=>{
    const safe=declarations(raw)
    if(selector(name)&&safe){output.push(name+'{'+safe+'}')}
  }
  if(typeof CSSStyleSheet.prototype.replaceSync!=='function'){
    if(!css.includes('@')){for(const [,name,decl] of [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].slice(0,128)){add(name.trim(),decl)}}
    return output.join('\n')
  }
  const sheet=new CSSStyleSheet()
  sheet.replaceSync(css)
  for(const rule of Array.from(sheet.cssRules).slice(0,128)){
    if(rule instanceof CSSStyleRule){add(rule.selectorText,rule.style.cssText)}
    if(typeof CSSKeyframesRule!=='undefined' && rule instanceof CSSKeyframesRule && /^[a-z_][\w-]{0,63}$/i.test(rule.name)){
      const frames:string[]=[]
      for(const key of Array.from(rule.cssRules).slice(0,128)){
        if(typeof CSSKeyframeRule==='undefined'||!(key instanceof CSSKeyframeRule)||!/^[\d.%, ]+$/.test(key.keyText)){continue}
        const safe=declarations(key.style.cssText,false)
        if(safe){frames.push(key.keyText+'{'+safe+'}')}
      }
      if(frames.length){output.push('@keyframes '+rule.name+'{'+frames.join('')+'}')}
    }
  }
  return output.join('\n')
}

/** Copy approved presentation nodes into a fresh isolated SVG. Never insert an input DOM
 * into the chat document. SVG export uses the same cleaned source as the image preview. */
export function cleanSVG(source:string):string {
  if(!source || codeBytes(source)>MAX_CODE_BYTES || /<!\s*(doctype|entity)/i.test(source)){throw Error('invalid')}
  const parsed=new DOMParser().parseFromString(source,'image/svg+xml')
  const root=parsed.documentElement
  if(root.localName!=='svg' || (root.namespaceURI && root.namespaceURI!==NS)){throw Error('invalid')}
  const output=document.implementation.createDocument(NS,'svg',null)
  let budget=10_000, motions=128
  const copy=(from:Element,to:Element,depth:number)=>{
    if(depth>80 || --budget<0){throw Error('invalid')}
    for (const attr of Array.from(from.attributes)) {
      const key=attr.localName
      if (key==='href' && ['use','textPath','linearGradient','radialGradient','pattern'].includes(to.localName) && fragment.test(attr.value.trim())) {
        to.setAttribute('href',attr.value.trim());continue
      }
      if(attr.namespaceURI){continue}
      if(key==='style'){
        const css=declarations(attr.value)
        if(css) {to.setAttribute('style',css)}
      }else if(safeAttr.has(key)){
        const value=eligible(key,attr.value)
        if(value!==undefined){to.setAttribute(key,value)}
      }
    }
    for (const child of Array.from(from.childNodes)) {
      if(child.nodeType===3 || child.nodeType===4) {
        if(['text','tspan','textPath','title','desc'].includes(to.localName)){to.append(output.createTextNode(child.nodeValue??''))}
      } else if(child.nodeType===1) {
        const el=child as Element
        if(el.namespaceURI && el.namespaceURI!==NS){continue}
        if(el.localName==='style'){
          const css=safeStyles(el.textContent??'')
          if(css) {const style=output.createElementNS(NS,'style');style.textContent=css;to.append(style)}
        }else if(el.localName.startsWith('animate')&&motions>0){
          const motion=motionNode(el,to)
          if(motion){motions--;to.append(motion)}
        }else if(allowed.has(el.localName)){
          const cloned=output.createElementNS(NS,el.localName)
          copy(el,cloned,depth+1)
          to.append(cloned)
        }
      }
    }
  }
  copy(root,output.documentElement,0)
  return new XMLSerializer().serializeToString(output)
}
export const svgImageURL=(svg:string)=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
export async function svgToPNG(svg:string):Promise<Blob> {
  const image=new Image()
  image.src=svgImageURL(svg)
  await image.decode()
  const width=image.naturalWidth, height=image.naturalHeight
  if (!width || !height){throw Error('invalid')}
  const factor=Math.min(2,2048/Math.max(width,height))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(factor*width))
  canvas.height=Math.max(1,Math.round(factor*height))
  const ctx=canvas.getContext('2d')
  if(!ctx){throw Error('invalid')}
  ctx.drawImage(image,0,0,canvas.width,canvas.height)
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob && blob.size<=MAX_CODE_PNG ? resolve(blob):reject(Error('invalid')),'image/png'))
}
