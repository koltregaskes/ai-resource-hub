import assert from 'node:assert/strict';
export const kinds={image:'Image',video:'Video',voice:'Voice','sound-effects':'Sound Effects',music:'Music'};
export const empty=()=>({schema:1,version:null,date:null,total:0,tests:[],models:[]});
const keys=(x,s)=>assert.deepEqual(Object.keys(x).sort(),s.split(' ').sort());
const text=x=>typeof x==='string'&&/^[\p{L}\p{N} .,+&()’'_-]{1,96}$/u.test(x)&&x.trim()===x;
const version=x=>x===null||typeof x==='string'&&/^v?\d+(\.\d+){1,3}$/i.test(x);
export function check(k,d){
 assert(Object.hasOwn(kinds,k));keys(d,'schema version date total tests models');
 assert(d.schema===1&&Array.isArray(d.models)&&Array.isArray(d.tests));
 if(!d.models.length){assert.deepEqual(d,empty());return d}
 assert(['image','voice','sound-effects'].includes(k)&&version(d.version)&&/^\d{4}-\d\d-\d\d$/.test(d.date)&&new Date(d.date).toISOString().startsWith(d.date));
 assert(d.tests.length&&d.tests.every(text)&&new Set(d.tests).size===d.tests.length);
 if(k==='image')assert.deepEqual(d.tests,['Prompt adherence','Typography','Anatomy & physics','Style']);
 assert(Number.isSafeInteger(d.total)&&d.total>0&&(k==='image'||d.total===d.tests.length));
 const seen=new Set();
 for(const m of d.models){
  keys(m,'name route under done scores overall ranked reason pending');
  const id=JSON.stringify([m.name,m.route]);assert(text(m.name)&&text(m.route)&&version(m.under)&&!seen.has(id));seen.add(id);
  assert(Array.isArray(m.scores)&&m.scores.length===d.tests.length&&typeof m.pending==='boolean');
  const a=m.scores.filter(x=>x!==null);assert(a.length&&a.every(x=>Number.isFinite(x)&&x>=0&&x<=100));
  assert(Number.isInteger(m.done)&&m.done>0&&m.done<=d.total&&(k==='image'||m.done===a.length));
  assert([null,'Held','Missing test'].includes(m.reason)&&m.ranked===(m.reason===null));
  if(m.done<d.total||a.length<d.tests.length)assert(!m.ranked);
  const mean=a.reduce((s,x)=>s+x,0)/a.length;
  assert.equal(m.overall,k==='image'?mean:Math.round(mean*10+1e-9)/10,'Overall mismatch');
 }
 return d;
}
