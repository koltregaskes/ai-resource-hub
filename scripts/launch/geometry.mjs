export function geometryFindings() {
 const findings=[];const tolerance=1;const minFontPx=11.95;
 const skip=n=>{const closed=n.closest('details:not([open])');if(closed&&!closed.querySelector('summary')?.contains(n))return true;if(n.checkVisibility&&!n.checkVisibility({opacityProperty:true,visibilityProperty:true}))return true;return ['SCRIPT','STYLE','NOSCRIPT','TEMPLATE','TITLE','DESC','DEFS'].includes(n.tagName.toUpperCase())||!n.getClientRects().length||getComputedStyle(n).visibility==='hidden'||(n.getBoundingClientRect().width<=1&&n.getBoundingClientRect().height<=1);};
 const cssScale=el=>{let s=1;for(let n=el;n&&n.nodeType===1;n=n.parentElement){const t=getComputedStyle(n).transform;if(t&&t!=='none'){const m=new DOMMatrixReadOnly(t);const sx=Math.hypot(m.a,m.b),sy=Math.hypot(m.c,m.d);if(sx>0&&sy>0)s*=Math.min(sx,sy);}}return s;};
 const renderedFontPx=(el,rawPx)=>{if(!(rawPx>0))return rawPx;if(typeof el.getScreenCTM==='function'){const ctm=el.getScreenCTM();if(ctm){const sx=Math.hypot(ctm.a,ctm.b),sy=Math.hypot(ctm.c,ctm.d);return rawPx*(sx>0&&sy>0?Math.min(sx,sy):1);}}return rawPx*cssScale(el);};
 for(const el of document.querySelectorAll('body *')){
  if(skip(el))continue;
  const cls=typeof el.className==='string'?el.className:(el.getAttribute('class')||'');
  const rect=el.getBoundingClientRect();const region=el.closest('[data-airh-scroll-region]');const rr=region?.getBoundingClientRect();const managed=region&&region!==el&&region.tabIndex===0&&region.getAttribute('aria-label')&&['auto','scroll'].includes(getComputedStyle(region).overflowX)&&rr.left>=-tolerance&&rr.right<=innerWidth+tolerance;const visible=managed?{...rect,left:Math.min(rr.right,Math.max(rr.left,rect.left)),right:Math.min(rr.right,Math.max(rr.left,rect.right))}:rect;
  if(rect.width&&rect.height&&(visible.left < -tolerance||visible.right>innerWidth+tolerance)) findings.push({kind:'viewport',tag:el.tagName,cls,left:rect.left,right:rect.right});
  for(let parent=el.parentElement;parent;parent=parent.parentElement){
   const cs=getComputedStyle(parent),r=parent.getBoundingClientRect();
   if(['hidden','clip'].includes(cs.overflowY)&&(rect.top<r.top-tolerance||rect.bottom>r.bottom+tolerance)) findings.push({kind:'clip-y',tag:el.tagName,cls,parent:parent.tagName});
   const target=managed&&(parent===region||parent.contains(region))?visible:rect;
   if(['hidden','clip','auto','scroll'].includes(cs.overflowX)&& (target.left<r.left-tolerance||target.right>r.right+tolerance)) findings.push({kind:'clip-x',tag:el.tagName,cls,parent:parent.tagName});
  }
  if(el.children.length===0&&el.textContent.trim()&&el.clientWidth>1&&el.scrollWidth>el.clientWidth+tolerance&&['hidden','clip'].includes(getComputedStyle(el).overflowX))findings.push({kind:'clipped-text',tag:el.tagName,cls});
  const tag=el.tagName.toUpperCase();
  let directText='';for(const n of el.childNodes){if(n.nodeType===3&&n.nodeValue.trim()){directText=n.nodeValue.trim();break;}}
  if(!directText&&((tag==='INPUT'&&!['hidden','checkbox','radio','range','color'].includes(el.type))||tag==='TEXTAREA'))directText=(el.value||el.placeholder||'').trim();
  if(directText){const cs=getComputedStyle(el);const px=renderedFontPx(el,parseFloat(cs.fontSize));if(px>0&&px<minFontPx)findings.push({kind:'small-text',tag:el.tagName,cls,px:Number(px.toFixed(2)),text:directText.slice(0,40)});}
  if(!(el instanceof SVGElement)){
   for(const pseudo of ['::before','::after']){
    const pcs=getComputedStyle(el,pseudo),c=pcs.content;
    if(!c||c==='none'||c==='normal'||c.startsWith('url('))continue;
    const txt=c.replace(/^["']|["']$/g,'').trim();
    if(!txt||pcs.display==='none'||pcs.visibility==='hidden'||parseFloat(pcs.opacity)===0)continue;
    const raw=parseFloat(pcs.fontSize),px=raw>0?raw*cssScale(el):0;
    if(px>0&&px<minFontPx)findings.push({kind:'small-text',tag:el.tagName+pseudo,cls,px:Number(px.toFixed(2)),text:txt.slice(0,40)});
   }
  }
 }
 return findings.slice(0,30);
}
