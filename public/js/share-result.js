import {shareCaption} from './share-summary.js';

function wrapped(ctx,text,x,y,width,lineHeight,maxLines){
 const words=String(text).split(/\s+/),lines=[];
 let line='';
 for(const word of words){
  if(line&&ctx.measureText(line+' '+word).width>width){lines.push(line);line=word;}
  else line+=(line?' ':'')+word;
 }
 if(line)lines.push(line);
 for(let i=0;i<Math.min(lines.length,maxLines);i++){
  let content=lines[i];
  if(i===maxLines-1&&lines.length>maxLines){
   while(content&&ctx.measureText(content+'…').width>width)content=content.slice(0,-1);
   content+='…';
  }
  ctx.fillText(content,x,y+i*lineHeight);
 }
}
export function drawShareCard(card,documentRef=document){
 const canvas=documentRef.createElement('canvas');canvas.width=1200;canvas.height=720;
 const c=canvas.getContext('2d');
 if(!c)throw Error('Image export is unavailable in this browser. Copy the research link instead.');
 c.fillStyle='#0b1210';c.fillRect(0,0,1200,720);
 c.fillStyle='#c2f85b';c.fillRect(48,46,7,28);
 c.font='700 23px system-ui, sans-serif';c.fillText('SNAP THEORY',72,69);
 c.fillStyle='#aab9b1';c.font='600 17px system-ui, sans-serif';c.fillText(card.kind,48,113);
 c.fillStyle='#f4f7f0';c.font='700 38px system-ui, sans-serif';
 wrapped(c,card.title,48,170,1096,49,2);
 for(const [i,[label,value]] of card.metrics.entries()){
  const x=48+i*374;
  c.fillStyle='#18291f';c.fillRect(x,271,354,139);
  c.fillStyle='#b8c7bf';c.font='500 18px system-ui, sans-serif';c.fillText(label,x+22,307);
  c.fillStyle='#c2f85b';c.font='700 41px system-ui, sans-serif';c.fillText(value,x+22,367);
 }
 c.fillStyle='#d0dcd3';c.font='500 19px system-ui, sans-serif';
 card.details.forEach((line,i)=>wrapped(c,line,48,454+i*49,1100,23,2));
 c.fillStyle='#91a399';c.font='500 17px system-ui, sans-serif';wrapped(c,card.note,48,624,1100,23,2);
 c.fillStyle='#c2f85b';c.font='700 22px system-ui, sans-serif';c.fillText('snaptheory.app',48,682);
 c.fillStyle='#91a399';c.font='500 16px system-ui, sans-serif';c.fillText('Full settings and source in the accompanying research link.',462,682);
 return canvas;
}

export async function openShareResult(card,url){
 const previous=document.getElementById('research-share-dialog');
 if(previous)previous.close();
 const dialog=document.createElement('dialog');dialog.id='research-share-dialog';dialog.className='research-share-dialog';
 dialog.setAttribute('aria-labelledby','research-share-title');
 dialog.innerHTML='<div class="research-share-head"><div><span class="st-kicker">SHARE THE EVIDENCE</span><h2 id="research-share-title">Your research, ready to share.</h2></div><button type="button" data-close aria-label="Close sharing dialog">✕</button></div>'+
  '<p>Download the result card and include the research link so others can check the full settings.</p>'+
  '<img class="research-share-preview" alt="" hidden />'+
  '<div class="research-actions"><button type="button" data-copy>Copy research link</button><button type="button" data-download disabled>Download image</button><button type="button" data-native hidden>Share image &amp; link</button></div>'+
  '<label class="research-share-caption">Caption and source link<textarea rows="7" readonly></textarea></label><p data-status role="status" aria-live="polite"></p>';
 const caption=shareCaption(card,url),textarea=dialog.querySelector('textarea');textarea.value=caption;
 const status=dialog.querySelector('[data-status]');
 const trigger=document.activeElement;
 let imageUrl=null;
 dialog.addEventListener('close',()=>{if(imageUrl)URL.revokeObjectURL(imageUrl);dialog.remove();trigger?.focus();},{once:true});
 dialog.querySelector('[data-close]').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
 dialog.querySelector('[data-copy]').addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(url);status.textContent='Research link copied. Include it with your image.';}
  catch{textarea.focus();textarea.select();status.textContent='Copy the caption and research link from the selected text.';}
 });
 document.body.appendChild(dialog);dialog.showModal();
 try{
  const canvas=drawShareCard(card);
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('Image export failed. Copy the research link instead.')),'image/png'));
  if(!dialog.isConnected)return;
  imageUrl=URL.createObjectURL(blob);
  const preview=dialog.querySelector('img');preview.src=imageUrl;preview.alt=caption;preview.hidden=false;
  const download=dialog.querySelector('[data-download]');download.disabled=false;
  download.addEventListener('click',()=>{
   const link=document.createElement('a');link.href=imageUrl;link.download='snap-theory-research.png';link.click();
   status.textContent='Image downloaded. Copy the research link to share alongside it.';
  });
  const file=typeof File==='function'?new File([blob],'snap-theory-research.png',{type:'image/png'}):null;
  if(file&&navigator.canShare?.({files:[file]})){
   const native=dialog.querySelector('[data-native]');native.hidden=false;
   native.addEventListener('click',async()=>{
    try{await navigator.share({files:[file],title:card.title,text:caption});status.textContent='Research shared.';}
    catch(error){if(error.name!=='AbortError')status.textContent='Sharing is unavailable. Download the image and copy the research link.';}
   });
  }
 }catch(error){status.textContent=error.message||'Image export unavailable. Copy the research link instead.';}
}
