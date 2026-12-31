// Node 24. Run only in an isolated local preview checkout. Never stage the generated files.
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {check,empty,kinds} from './floorbench.mjs';
if(!process.argv[2]||process.env.CI)throw Error('Local checkout argument required; no CI export');
const root=resolve(process.argv[2],'web/app/benchmarks');
const load=(k,f)=>import(pathToFileURL(join(root,k+'-comparison',f+'.ts')).href);
function runs(k){
 const dir=join(root,k+'-comparison/runs');
 return readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>JSON.parse(readFileSync(join(dir,f),'utf8'))).sort((a,b)=>Number(!!b.primary)-Number(!!a.primary)||b.id.localeCompare(a.id));
}
const ver=r=>r.floorbenchVersion??r.benchmarkVersion??r.version??/\b(?:audio|image|floorbench|benchmark|v)\s*v?(\d+\.\d+(?:\.\d+)?)/i.exec(r.label+' '+r.title)?.[1]??null;
const board=(r,total,tests)=>({...empty(),date:r.id.slice(0,10),version:ver(r),total,tests});
function row(r,x,done,scores,complete,pending=false){
 const reason=x.held||x.ranked===false&&complete?'Held':!complete||scores.includes(null)?'Missing test':null;
 return {name:x.model,route:x.tool,under:r.version==='1.0'||r.images?'1.0':ver(r),done,scores,overall:x.overall,ranked:!reason,reason,pending};
}
const out=Object.fromEntries(Object.keys(kinds).map(k=>[k,empty()]));
const im=await load('image','score-summary'),images=runs('image');
const first=i=>i.shot===1&&!i.variant;
const total=new Set(images[0].images.filter(first).map(i=>i.prompt)).size;
const b=out.image=board({...images[0],version:'1.0'},total,im.qualityCategories.map(c=>c.label));
const seen=new Set();
for(const r of images.slice(0,1)){ // the live board ranks the main run only
 const cats=im.categorySummary(r.images);
 for(const x of im.scoreSummary(r.images)){
  const key=im.scoreRouteKey(x.model,x.tool);if(seen.has(key))continue;seen.add(key);
  const items=r.images.filter(i=>first(i)&&im.scoreRouteKey(i.model,i.platform)===key);
  const marks=im.qualityCategories.map(c=>cats.get(c.id).find(y=>im.scoreRouteKey(y.model,y.tool)===key));
  const done=new Set(items.filter(i=>i.score!==''&&Number.isFinite(Number(i.score))).map(i=>i.prompt)).size;
  b.models.push(row(r,{...x,held:items.some(i=>i.held||i.status==='held')},done,marks.map(y=>y?.score??null),done===total&&marks.every(y=>y?.promptsScored===total)));
 }
}
const audio=await load('audio','score-summary'),suite=await load('audio','suite'),r=runs('audio')[0];
for(const [key,kind] of [['voice','voice'],['sound-effects','sound']]){
 const ids=audio.sharedTests(r.clips,kind);
 const v=out[key]=board(r,ids.length,ids.map(id=>suite.tests.find(t=>t.id===id&&t.kind===kind).title));
 for(const x of audio.summarise(r.clips,kind)){
  const scores=ids.map(id=>x.tests.find(t=>t.prompt===id)?.score??null);
  v.models.push(row(r,x,x.sharedDone,scores,x.sharedDone===ids.length,x.needsEar>0));
 }
}
if(['image','voice','sound-effects'].some(k=>!out[k].models.length))throw Error('Expected scored boards');
for(const [k,d] of Object.entries(out))check(k,d);
for(const [k,d] of Object.entries(out))writeFileSync(new URL('../src/data/floorbench/'+k+'.json',import.meta.url),JSON.stringify(d,null,2)+'\n');
