import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parse} from 'parse5';
const text=readFileSync('dist/ai-and-jobs/index.html','utf8');
const nodes=[];function visit(node){nodes.push(node);for(const child of node.childNodes??[])visit(child);}visit(parse(text));
const attr=(node,name)=>node.attrs?.find(a=>a.name===name)?.value;
test('every measured card/bar and export carries kind and receipts',()=>{
 const cards=nodes.filter(n=>attr(n,'data-vintage'));assert.equal(cards.length,9);
 assert.ok(cards.every(n=>attr(n,'data-kind')==='measured'));
 const exported=JSON.parse(readFileSync('dist/ai-and-jobs/data.json','utf8'));
 assert.equal(exported.section,'happening');assert.ok(exported.rows.every(r=>['measured','survey_estimate','model_derived_estimate'].includes(r.kind)&&r.source_url&&r.version.methodology_url&&r.vintage&&r.uncertainty_status==='not_published'));
 assert.ok(text.includes('Exposure is not impact'));assert.ok(text.includes('No projections admitted'));
 const transparency=readFileSync('dist/transparency/index.html','utf8');assert.ok(transparency.includes('id="ai-and-jobs"'));
 for(const row of exported.rows) assert.ok(transparency.includes(String(row.value)));
});

test('the measured view keeps each source date, accessible disclosure and comparison together',()=>{
 const countries=nodes.filter(n=>n.tagName==='details'&&attr(n,'data-vintage'));
 const pub=JSON.parse(readFileSync('dist/ai-and-jobs/data.json','utf8')).rows;
 const time=(node)=>[node,...(node.childNodes||[]).flatMap(time)];
 for(const id of new Set(pub.filter(r=>r.series.source_id==='indeed').map(r=>r.series.id))){
  const series=pub.filter(r=>r.series.id===id).sort((a,b)=>b.period.localeCompare(a.period));
  const now=series[0];
  const then=series.find(r=>r.period===(Number(now.period.slice(0,4))-1)+now.period.slice(4)&&r.series_version_id===now.series_version_id&&r.vintage===now.vintage&&r.source_url===now.source_url);
  const card=countries.filter(n=>attr(n,'id')===id);
  assert.equal(card.length,1,id);
  const children=time(card[0]);
  assert.ok(children.some(n=>n.tagName==='summary'));
  assert.deepEqual(children.map(n=>attr(n,'data-period')).filter(Boolean),[now.period,...(then?[then.period]:[])]);
  for(const r of series)assert.ok(children.some(n=>attr(n,'href')===r.source_url));
  assert.ok(children.some(n=>attr(n,'href')===now.version.methodology_url));
  assert.ok(children.some(n=>attr(n,'href')===now.rights.licence_url));
 }
 assert.ok(countries.length>0);
 assert.doesNotMatch(text,/width:(Infinity|NaN)%/);
});

test('the November chart dates, downloadable figures and earlier source reference have usable labels',()=>{
 const exported=JSON.parse(readFileSync('dist/ai-and-jobs/data.json','utf8')).rows;
 const source = exported[0].source_url;
 assert.equal(exported.length,36);
 assert.ok(exported.every(row=>row.source_url===source));
 assert.match(source,/b4c8b821c786ff2b2f567a96651da83ec8f549aa/);
 for(const date of ['2026-11-30','2026-12-16','2026-12-29']) {
  assert.ok(nodes.some(n=>n.tagName==='time'&&attr(n,'datetime')===date));
 }
 assert.ok(nodes.some(n=>n.tagName==='a'&&attr(n,'href')?.endsWith('/ai-and-jobs/data.json')&&attr(n,'download')!==undefined));
 assert.ok(nodes.some(n=>n.tagName==='a'&&attr(n,'href')?.includes('f80c70685a53184b5e7c7b5744956517785fd74a')));
 assert.ok(text.includes('Indeed may revise past figures.'));
 assert.equal(nodes.filter(n=>attr(n,'data-source-id')==='indeed').length,10);
 const statusLabels=nodes.filter(n=>attr(n,'data-staleness')!==undefined||attr(n,'data-release-day')!==undefined);
 assert.equal(statusLabels.length,10);
 assert.equal(new Set(statusLabels.map(n=>n.childNodes?.[0]?.value.trim())).size,1);
 assert.match(statusLabels[0].childNodes?.[0]?.value,/Latest figures from Indeed|Stale: refresh overdue/);
 const pageText=nodes.filter(n=>n.nodeName==='#text'&&!['script','style'].includes(n.parentNode?.nodeName))
  .map(n=>n.value).join(' ');
 assert.doesNotMatch(pageText,/Within source refresh window/);
});
