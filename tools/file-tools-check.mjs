import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import exifr from 'exifr';
const DIR=path.resolve('tools/shots/file-tools'); fs.mkdirSync(DIR,{recursive:true});
const edge=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=9413',`--user-data-dir=${path.join(DIR,'profile')}`,'about:blank'],{stdio:'ignore'});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let ws; const results=[];
function check(label,ok,detail){ results.push({label,ok,detail}); if(!ok)throw new Error(`${label}: ${JSON.stringify(detail)}`); }
try {
 let target; for(let i=0;i<60;i++){try{target=(await(await fetch('http://127.0.0.1:9413/json/list')).json()).find(t=>t.type==='page')}catch{} if(target)break; await delay(200)}
 if(!target)throw new Error('Edge startup timeout');
 ws=new WebSocket(target.webSocketDebuggerUrl); await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let id=0; const pending=new Map();
 ws.onmessage=({data})=>{const m=JSON.parse(data);const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result)}};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
 const until=async(expr)=>{for(let i=0;i<100;i++){if(await evaluate(expr))return;await delay(100)}throw new Error(`Timed out ${expr}`)};
 await send('Page.enable'); await send('Runtime.enable');
 const go=async route=>{await send('Page.navigate',{url:`http://127.0.0.1:5180${route}`});await until('document.readyState === "complete"');await delay(120);await evaluate(`window.exports=[];HTMLAnchorElement.prototype.click=function(){const name=this.download;fetch(this.href).then(r=>r.arrayBuffer()).then(b=>{let s='';for(const x of new Uint8Array(b))s+=String.fromCharCode(x);window.exports.push({name,data:btoa(s)})})}`)};
 const file=async(selector,files)=>{const {root}=await send('DOM.getDocument');const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector});await send('DOM.setFileInputFiles',{nodeId,files});};
 const download=async selector=>{const before=await evaluate('exports.length');await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);await until(`exports.length > ${before}`);return await evaluate('exports.at(-1)')};
 // Generate real raster input, then add a synthetic EXIF camera/GPS payload.
 await go('/tools/image-privacy/');
 const png=await evaluate(`(()=>{const c=document.createElement('canvas');c.width=100;c.height=60;const x=c.getContext('2d');x.fillStyle='#ff0000';x.fillRect(0,0,50,60);x.fillStyle='#0000ff';x.fillRect(50,0,50,60);return c.toDataURL().split(',')[1]})()`);
 const jpg=await evaluate(`(()=>{const c=document.createElement('canvas');c.width=100;c.height=60;const x=c.getContext('2d');x.fillStyle='#ff0000';x.fillRect(0,0,100,60);return c.toDataURL('image/jpeg').split(',')[1]})()`);
 const jpeg=Buffer.from(jpg,'base64'); const tiff=Buffer.alloc(220); tiff.write('II',0); tiff.writeUInt16LE(42,2);tiff.writeUInt32LE(8,4);tiff.writeUInt16LE(3,8);
 function entry(offset,tag,type,count,value){tiff.writeUInt16LE(tag,offset);tiff.writeUInt16LE(type,offset+2);tiff.writeUInt32LE(count,offset+4);tiff.writeUInt32LE(value,offset+8)}
 entry(10,0x010f,2,11,50);entry(22,0x0112,3,1,6);entry(34,0x8825,4,1,64);tiff.write('TestCamera\0',50);tiff.writeUInt16LE(4,64);
 entry(66,1,2,2,78);entry(78,2,5,3,128);entry(90,3,2,2,69);entry(102,4,5,3,152);
 for(const [i,n]of [31,12,0,121,30,0].entries()){tiff.writeUInt32LE(n,128+i*8);tiff.writeUInt32LE(1,132+i*8)}
 const payload=Buffer.concat([Buffer.from('Exif\0\0'),tiff]);const segment=Buffer.alloc(4);segment[0]=255;segment[1]=225;segment.writeUInt16BE(payload.length+2,2);
 const tagged=Buffer.concat([jpeg.subarray(0,2),segment,payload,jpeg.subarray(2)]);
 const photo=path.join(DIR,'tagged.jpg'),one=path.join(DIR,'red-blue.png'),two=path.join(DIR,'second.png'); fs.writeFileSync(photo,tagged);fs.writeFileSync(one,Buffer.from(png,'base64'));fs.writeFileSync(two,Buffer.from(png,'base64'));
 const originalMeta=await exifr.parse(tagged);check('fixture has GPS and camera',originalMeta.Make==='TestCamera'&&Number.isFinite(originalMeta.latitude),originalMeta);
 await file('#privacy-file',[photo]);await until('!document.querySelector("#privacy-export").disabled && !document.querySelector("#privacy-meta").textContent.includes("正在读取")');
 const meta=await evaluate('document.querySelector("#privacy-meta").textContent');check('EXIF camera/GPS display',meta.includes('TestCamera')&&meta.includes('31.200000'),meta);
 let output=await download('#privacy-export');let data=Buffer.from(output.data,'base64');check('PNG strips GPS/camera',!(await exifr.parse(data))?.latitude&&!(await exifr.parse(data))?.Make,{name:output.name,size:data.length});
 fs.writeFileSync(path.join(DIR,'clean.png'),data);
 const cleanSize=await evaluate(`async function run(){const b=await fetch(exports.at(-1)?'data:image/png;base64,'+exports.at(-1).data:'').then(r=>r.blob());const im=await createImageBitmap(b);return [im.width,im.height]}run()`);check('EXIF orientation kept visually',cleanSize[0]===60&&cleanSize[1]===100,cleanSize);
 await evaluate(`document.querySelector('#privacy-format').value='image/jpeg';document.querySelector('#privacy-format').dispatchEvent(new Event('change'))`);output=await download('#privacy-export');data=Buffer.from(output.data,'base64');const cleanMeta=await exifr.parse(data);check('JPEG strips source metadata',!cleanMeta?.Make&&!cleanMeta?.latitude,{name:output.name,meta:cleanMeta});
 const xmpText='<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="31,12N" exif:GPSLongitude="121,30E"/></rdf:RDF></x:xmpmeta>';
 const xmpPayload=Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0'),Buffer.from(xmpText)]);const xmpHead=Buffer.from([255,225,0,0]);xmpHead.writeUInt16BE(xmpPayload.length+2,2);const xmpPath=path.join(DIR,'xmp.jpg');fs.writeFileSync(xmpPath,Buffer.concat([jpeg.subarray(0,2),xmpHead,xmpPayload,jpeg.subarray(2)]));
 await file('#privacy-file',[xmpPath]);await until('!document.querySelector("#privacy-meta").textContent.includes("正在读取") && !document.querySelector("#privacy-export").disabled');check('XMP location is disclosed',(await evaluate('document.querySelector("#privacy-meta").textContent')).includes('31,12N'));
 const huge=Buffer.from(png,'base64');huge.writeUInt32BE(15000,16);const hugePath=path.join(DIR,'oversized.png');fs.writeFileSync(hugePath,huge);await file('#privacy-file',[hugePath]);await until('document.querySelector("#privacy-status").textContent.includes("尺寸过大")');check('large raster rejected before decode',await evaluate('document.querySelector("#privacy-export").disabled'));
 // Collage actual DOM controls + output pixels and sizing.
 await go('/tools/collage/');await file('#collage-files',[one,two]);await until('document.querySelectorAll(".collage-item").length === 2 && !document.querySelector("#collage-download").disabled');
 await evaluate(`document.querySelector('#collage-width').value='400';document.querySelector('#collage-gap').value='10';document.querySelector('#collage-width').dispatchEvent(new Event('input',{bubbles:true}))`);
 output=await download('#collage-download');check('vertical export dimensions',output.name==='collage-400x490.png',output.name);
 for(const [mode,expected]of [['horizontal','400 × 117'],['grid','400 × 195']]){await evaluate(`document.querySelector('#collage-mode').value='${mode}';document.querySelector('#collage-mode').dispatchEvent(new Event('input',{bubbles:true}))`);const text=await evaluate('document.querySelector("#collage-size").textContent');check(`${mode} dimensions`,text.startsWith(expected),text)}
 await evaluate(`document.querySelectorAll('.collage-item')[1].querySelector('button').click()`);check('image reorder works',(await evaluate('document.querySelector(".collage-info b").textContent')).includes('second.png'));
 await evaluate(`document.querySelector('#collage-width').value='0';document.querySelector('#collage-width').dispatchEvent(new Event('input',{bubbles:true}))`);check('invalid size blocks download',await evaluate('document.querySelector("#collage-download").disabled'));
 // PDF page identity is encoded in width, so actual export ordering can be checked.
 const pdfA=await PDFDocument.create();[101,102,103].forEach(w=>pdfA.addPage([w,200]));const pdfB=await PDFDocument.create();pdfB.addPage([201,200]);const aPath=path.join(DIR,'a.pdf'),bPath=path.join(DIR,'b.pdf');fs.writeFileSync(aPath,await pdfA.save());fs.writeFileSync(bPath,await pdfB.save());
 await go('/tools/pdf/');await file('#files',[aPath,bPath]);await until('document.querySelectorAll(".pdf-file").length===2 && !document.querySelector("#download").disabled');
 output=await download('#download');let doc=await PDFDocument.load(Buffer.from(output.data,'base64'));check('PDF merges all pages',doc.getPages().map(p=>p.getWidth()).join(',')==='101,102,103,201',doc.getPages().map(p=>p.getWidth()));
 await evaluate(`document.querySelector('#mode').value='extract';document.querySelector('#mode').dispatchEvent(new Event('change'));document.querySelector('#range').value='1,3'`);output=await download('#download');doc=await PDFDocument.load(Buffer.from(output.data,'base64'));check('PDF range extracts pages',doc.getPages().map(p=>p.getWidth()).join(',')==='101,103',doc.getPages().map(p=>p.getWidth()));
 await evaluate(`document.querySelector('#range').value='99';document.querySelector('#download').click()`);await until('!document.querySelector("#download").disabled');check('invalid PDF range rejected',(await evaluate('document.querySelector("#status-text").textContent')).includes('1 到 3'));
 await evaluate(`document.querySelector('#mode').value='organize';document.querySelector('#mode').dispatchEvent(new Event('change'));document.querySelectorAll('.pdf-page input')[2].click();document.querySelector('#move-up').click()`);output=await download('#download');doc=await PDFDocument.load(Buffer.from(output.data,'base64'));check('PDF organize reorders pages',doc.getPages().map(p=>p.getWidth()).join(',')==='101,103,102',doc.getPages().map(p=>p.getWidth()));
 await evaluate(`document.querySelectorAll('.pdf-page input')[0].click();document.querySelector('#move-down').click()`);output=await download('#download');doc=await PDFDocument.load(Buffer.from(output.data,'base64'));check('PDF multi-selection preserves page order',doc.getPages().map(p=>p.getWidth()).join(',')==='102,101,103',doc.getPages().map(p=>p.getWidth()));
 await evaluate(`document.querySelector('#move-up').click()`);output=await download('#download');doc=await PDFDocument.load(Buffer.from(output.data,'base64'));check('PDF multi-selection moves back in order',doc.getPages().map(p=>p.getWidth()).join(',')==='101,103,102',doc.getPages().map(p=>p.getWidth()));
 await evaluate(`document.querySelector('#delete-pages').click()`);output=await download('#download');doc=await PDFDocument.load(Buffer.from(output.data,'base64'));check('PDF delete removes selected pages',doc.getPages().map(p=>p.getWidth()).join(',')==='102',doc.getPages().map(p=>p.getWidth()));
 for(const width of [320,390,768,1440]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});for(const route of ['/tools/collage/','/tools/pdf/','/tools/image-privacy/','/tools/']){await go(route);if(route.includes('collage')){await file('#collage-files',[one,two]);await until('document.querySelectorAll(".collage-item").length===2')}if(route.includes('/pdf/')){await file('#files',[aPath]);await until('document.querySelectorAll(".pdf-file").length===1 && !document.querySelector("#download").disabled');await evaluate(`document.querySelector('#mode').value='organize';document.querySelector('#mode').dispatchEvent(new Event('change'))`)}if(route.includes('privacy')){await file('#privacy-file',[photo]);await until('!document.querySelector("#privacy-export").disabled')}
 const metrics=await evaluate('({w:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})');check(`layout ${route} ${width}px`,metrics.scroll<=metrics.w+1,metrics);if(width===390){const{data}=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(DIR,`${route.split('/').filter(Boolean).at(-1)}-390.png`),Buffer.from(data,'base64'))}}}
 console.log(JSON.stringify(results,null,2));
} catch(error){console.error(error);console.log(JSON.stringify(results,null,2));process.exitCode=1}
finally{fs.writeFileSync(path.join(DIR,'results.json'),JSON.stringify(results,null,2));ws?.close();edge.kill()}
