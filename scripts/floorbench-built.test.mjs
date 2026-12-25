import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {check,kinds} from './floorbench.mjs';
const root=resolve(import.meta.dirname,'..'),dist=join(root,'dist'),read=p=>readFileSync(p,'utf8');
const page=p=>join(dist,p,'index.html');
const home=read(page('floorbench'));
for(const k of ['',...Object.keys(kinds)])test('built FloorBench '+k,()=>{
 const path='/floorbench/'+(k?k+'/':'');const html=read(page(path));
 const canonical=new URL(html.match(/<link rel="canonical" href="([^"]+)"/)[1]);assert.equal(canonical.pathname,path);
 for(const [,href] of html.matchAll(/href="([^"]+)"/g)){
  const u=new URL(href,canonical);if(u.origin!==canonical.origin)continue;
  const file=page(u.pathname);assert(existsSync(file),href);if(u.hash)assert(read(file).includes('id="'+u.hash.slice(1)+'"'));
 }
 assert(existsSync(join(dist,'floorbench.svg')));assert.equal(html.split('/floorbench.svg').length,3);
 if(!k)return;
 assert(home.includes('href="'+path+'"'));
 const d=check(k,JSON.parse(read(join(root,'src/data/floorbench',k+'.json'))));
 const rows=d.models.slice().sort((a,b)=>Number(b.ranked)-Number(a.ranked)||(a.ranked?b.overall-a.overall:0));
 const tr=[...html.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gs)].slice(1);assert.equal(tr.length,rows.length);
 rows.forEach((m,i)=>{
  const line=tr[i][1];assert(line.includes(m.name.replaceAll('&','&amp;'))&&line.includes(m.under??'not recorded')&&line.includes(`${m.done} of ${d.total} prompts`));
  assert.equal(line.includes('Unranked'),!m.ranked);
  const cells=[...line.matchAll(/data-score="([^"]+)">([^<]+)/g)];
  assert.deepEqual(cells.map(c=>c.slice(1)),[...m.scores,m.overall].map(n=>n===null?['missing','–']:[String(n),n.toFixed(1)+'%']));
  if(m.ranked&&m.overall===rows[0].overall)assert(home.includes(m.overall.toFixed(1)+'%'));
 });
 if(!rows.length)assert(!html.includes('<table'));
 if(k==='sound-effects')assert(html.includes('No results published yet'));
 if(k==='video')assert(html.includes('Video is being scored.'));
});
test('preserve main benchmark routes',()=>{
 assert(process.env.MAIN_DIST,'Set MAIN_DIST to a separate clean main build');const base=resolve(process.env.MAIN_DIST,'benchmarks');assert.notEqual(base,join(dist,'benchmarks'));
 const paths=readdirSync(base,{recursive:true}).filter(p=>p.endsWith('.html'));assert(paths.includes('index.html')&&paths.length>3);
 for(const p of paths)assert.match(read(join(dist,'benchmarks',p)),/<body\b/i,p);
});
