import { useEffect, useRef, useState } from 'react';
import data from '../data/video.json';
import { file } from '../site';
import { Bar, ModelPage, Place, Tabs, pct, useAddress } from '../shared';

type Rows = typeof data.overall;
type Result = (typeof data.results)[number];
type Test = (typeof data.tests)[number];
const start = { view: 'clips', test: '', model: '' };
const out: Record<string, string> = { pass: 'Pass', fail: 'Fail', partial: 'Partly' };
const model = (id: string) => data.models.find((item) => item.id === id)!;

function Clip({ result, test }: { result: Result; test: Test }) {
  const { model: name, tool, hub } = model(result.id); const [failed, setFailed] = useState(false); const player = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (player.current?.error) setFailed(true); }, []);
  const passed = result.checks.filter(({ outcome }) => outcome === 'pass').length; const partly = result.checks.filter(({ outcome }) => outcome === 'partial').length;
  return <li className="fb-clip" id={`${test.id}-${result.id}`} tabIndex={-1}>
    <video ref={player} controls playsInline preload="none" poster={file(result.still)} src={file(result.clip)} aria-label={`${name}, ${test.title}`} onError={() => setFailed(true)} onPlay={(event) => document.querySelectorAll('video').forEach((other) => { if (other !== event.currentTarget) other.pause(); })} />
    <div className="fb-cap"><strong>{name}</strong><b>{pct(result.score, 0)}</b><small>{tool}</small></div>
    {failed && <p role="alert">This clip didn’t play. <a href={file(result.clip)} download>Download it</a> instead.</p>}
    <p>{result.summary}</p>
    <details><summary>{passed} of {result.checks.length} checks passed{partly ? `, ${partly} partly` : ''}</summary>
      <ul className="fb-checks">{result.checks.map((check) => <li key={check.id} data-out={check.outcome}><b>{out[check.outcome]}</b><span><strong>{test.checks.find(({ id }) => id === check.id)!.label}</strong> {check.note}{check.dispute && <em>Judges disagreed. {check.dispute}</em>}<small>{check.by}</small></span></li>)}</ul>
      {result.sound && <p className="fb-quiet">Sound notes, not scored: {result.sound}</p>}
      <p className="fb-quiet">{result.settings}</p><ModelPage slug={hub} name={name} />
    </details>
  </li>;
}

function TestClips({ test }: { test: Test }) {
  const results = data.results.filter((result) => result.test === test.id).sort((a, b) => b.score - a.score); const mode = data.modes.find(({ id }) => id === test.mode)!;
  const perfect = results.filter(({ score }) => score === 100).length;
  return <section className="fb-test" id={test.id} aria-labelledby={`${test.id}-title`}>
    <h2 id={`${test.id}-title`}>{test.title}</h2>
    <p className="fb-label">Test {test.id.slice(1)} · {mode.label} · {test.seconds} seconds</p>
    <p className="fb-count">{perfect ? `${perfect} of ${results.length} passed every check.` : `None of the ${results.length} passed every check.`}{perfect >= 3 && ' So these checks can’t separate the best clips, and the test will be reviewed for the next version.'}</p>
    <div className="fb-given">
      {test.given && <figure>{test.given.endsWith('.mp4') ? <video controls playsInline preload="none" poster={file('video/T1-seedance-2.5-flash.webp')} src={file(test.given)} aria-label="The clip each model was asked to edit" /> : <img src={file(test.given)} alt={test.id === 'T2' ? 'The reference picture of an invented woman in a mustard raincoat' : 'The starting frame: a green armchair, desk and bookshelf'} loading="lazy" />}<figcaption>{test.id === 'T5' ? 'The clip they had to edit' : test.id === 'T2' ? 'The reference they were given' : 'The first frame they were given'}</figcaption></figure>}
      <details className="fb-prompt"><summary>Exact prompt and the six checks</summary><pre>{test.prompt}</pre><ol>{test.checks.map(({ id, label, how }) => <li key={id}><strong>{label}.</strong> {how}</li>)}</ol></details>
    </div>
    <ul className="fb-clips">{results.map((result) => <Clip key={result.id} result={result} test={test} />)}</ul>
    {data.notRun.filter((item) => item.test === test.id).map((item) => <p className="fb-quiet" key={item.model}>{model(item.model).model} wasn’t run on this test. {item.reason}</p>)}
  </section>;
}

function Board({ title, rows, note, go, held }: { title: string; rows: Rows; note: string; go: (test: string, model: string) => void; held?: boolean }) {
  const [open, setOpen] = useState('');
  return <section className="fb-part"><h2>{title}</h2>{held && <p className="fb-provisional"><strong>Provisional.</strong> Seedance 2.5’s full model is being retested, so any place on this board could change.</p>}<p className="fb-count">{note}</p>
    <ol className="fb-board">{rows.map((row) => { const on = open === row.id; return <li key={row.id} data-first={row.place === 1}>
      <button type="button" className="fb-row" aria-expanded={on} onClick={() => setOpen(on ? '' : row.id)}><Place place={row.place} tied={row.tied} /><span className="fb-who"><strong>{row.model}</strong><small>{row.tool}{model(row.id).added && ` · added ${model(row.id).added}`}</small></span><Bar value={row.score} /><b>{pct(row.score, 0)}</b><span className="fb-chev" aria-hidden="true">{on ? '−' : '+'}</span></button>
      {on && <div className="fb-open"><ul className="fb-strip">{data.results.filter(({ id }) => id === row.id).map((result) => <li key={result.test}><button type="button" onClick={() => go(result.test, row.id)} aria-label={`${data.tests.find(({ id }) => id === result.test)!.title}, ${pct(result.score, 0)}. Go to the clip`}><img src={file(result.still)} alt="" loading="lazy" /><span>{data.tests.find(({ id }) => id === result.test)!.title}</span><b>{pct(result.score, 0)}</b></button></li>)}</ul></div>}
    </li>; })}
    {held && <li className="fb-held"><div className="fb-row"><Place place={null} /><span className="fb-who"><strong>Seedance 2.5 (full model)</strong><small>Being retested</small></span><span /><b>Held</b><span /></div></li>}</ol>
  </section>;
}

export default function VideoBench() {
  const [state, go] = useAddress(start); const view = ['clips', 'scores', 'method'].includes(state.view) ? state.view : 'clips';
  useEffect(() => {
    if (!state.test || view !== 'clips') return;
    const clip = state.model && document.getElementById(`${state.test}-${state.model}`);
    if (clip) clip.focus({ preventScroll: true });
    (clip || document.getElementById(state.test))?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [state.test, state.model, view]);
  const toTest = (test: string, name: string) => go({ view: 'clips', test, model: name });
  return <>
    <div className="fb-controls"><Tabs label="View" value={view} options={[{ id: 'clips', label: 'Clips' }, { id: 'scores', label: 'Scores' }, { id: 'method', label: 'How it’s judged' }]} onChange={(id) => go({ view: id, test: '', model: '' })} /></div>
    {view === 'clips' && <>
      <p className="fb-provisional">Seedance 2.5’s full model is being retested, so it isn’t here yet. Comparisons and pass counts cover the clips shown, and places could change.</p>
      <nav className="fb-jump" aria-label="Tests">{data.tests.map(({ id, title }) => <a key={id} href={`#${id}`} onClick={(event) => { event.preventDefault(); go({ test: id, model: '' }); document.getElementById(id)?.scrollIntoView({ block: 'start' }); }}>{title}</a>)}</nav>
      {data.tests.map((test) => <TestClips key={test.id} test={test} />)}
    </>}
    {view === 'scores' && <>
      <Board title="Overall" rows={data.overall} go={toTest} held note="Tests 1 to 4, for models that ran all four. Six checks a clip, half a point for a partial pass. Tap a model to go to its clips." />
      {data.partial.map(({ model: name, tests, rows }) => <Board key={name} title={`Like for like with ${name}`} rows={rows} go={toTest} held note={`${name} couldn’t take every test on the service we used, so it has no overall place. This board compares everyone on tests ${tests.map((id) => id.slice(1)).join(', ').replace(/, (\d)$/, ' and $1')} only.`} />)}
      {data.modes.map(({ id, label, note, rows }) => <Board key={id} title={label} rows={rows} go={toTest} held={id !== 'video-edit'} note={note} />)}
    </>}
    {view === 'method' && <section className="fb-prose" aria-label="How it’s judged"><h2>How the clips are scored</h2><p>First run {data.date}. {data.rule}</p>
      <ul>{data.notes.map((line) => <li key={line}>{line}</li>)}</ul><h3>Who judged</h3><ul>{data.judging.map((line) => <li key={line}>{line}</li>)}</ul>
      <h3>The clips here</h3><p>These are web copies at up to 720p. The judges saw the original files. Seedance 2.5’s full model has been run, but its result is being checked again, so its score isn’t published.</p></section>}
  </>;
}
