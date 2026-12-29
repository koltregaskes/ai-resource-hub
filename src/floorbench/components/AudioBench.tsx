import { useState } from 'react';
import data from '../data/audio.json';
import { file } from '../site';
import { Bar, ModelPage, Place, Tabs, pct, useAddress } from '../shared';

type Clip = (typeof data.clips)[number];
const start = { view: 'listen', test: 'S02', kind: 'sound' };
const played = data.tests.filter(({ id }) => data.clips.some((clip) => clip.test === id));

function Player({ clip, name, blind }: { clip: Clip; name: string; blind: boolean }) {
  const [failed, setFailed] = useState(false);
  return <li className="fb-sound">
    <div className="fb-cap"><strong>{blind ? name : clip.model}</strong><b>{blind ? '?' : pct(clip.score)}</b><small>{blind ? 'Name and score hidden' : clip.tool}</small></div>
    <audio controls preload="none" src={file(clip.file)} aria-label={`${blind ? name : clip.model}, ${clip.test}`} onError={() => setFailed(true)} onPlay={(event) => document.querySelectorAll('audio').forEach((other) => { if (other !== event.currentTarget) other.pause(); })} />
    {failed && <p role="alert">This clip didn’t play. <a href={file(clip.file)} download>Download it</a> instead.</p>}
    {!blind && <>
      {clip.missed && <p className="fb-verdict" data-pass={false}>{(clip.miss || 'Missed the main check').replace(/\.?$/, '.')} A quarter of its marks came off.</p>}
      <p>{clip.note}</p>
      {clip.ear && <p className="fb-verdict">Still needs a person to listen. {clip.ear}</p>}
      <details><summary>Why this score</summary><ul className="fb-marks">{clip.marks.map(([label, mark, why, by]) => <li key={label}><span>{label}</span><b>{mark}/10</b><p>{why}</p><small>{by}</small></li>)}</ul><p className="fb-quiet">{clip.seconds.toFixed(1)} seconds, loudness {clip.loudness.toFixed(0)} LUFS</p></details>
    </>}
  </li>;
}

function Listen({ test, go }: { test: string; go: (id: string) => void }) {
  const [blind, setBlind] = useState(false); const current = played.find(({ id }) => id === test) ?? played[0];
  // The blind order is fixed and has nothing to do with the scores.
  const clips = data.clips.filter((clip) => clip.test === current.id).sort((a, b) => blind ? ((a.id * 7919) % 101) - ((b.id * 7919) % 101) : b.score - a.score);
  return <section aria-label="Listen">
    <div className="fb-tools"><label className="fb-pick fb-pick-wide"><span>Test</span><select value={current.id} onChange={(event) => go(event.target.value)}>{played.map(({ id, title, kind }) => <option key={id} value={id}>{kind === 'sound' ? 'Sound' : 'Voice'}: {title}</option>)}</select></label>
      <button type="button" className="fb-btn" aria-pressed={blind} onClick={() => setBlind(!blind)}>{blind ? 'Show names and scores' : 'Hide names and listen'}</button></div>
    <blockquote className="fb-ask">{current.ask}</blockquote><p className="fb-count"><strong>To pass:</strong> {current.pass}</p>
    <ul className="fb-sounds">{clips.map((clip, index) => <Player key={clip.id} clip={clip} blind={blind} name={`Clip ${String.fromCharCode(65 + index)}`} />)}</ul>
  </section>;
}

function Scores({ kind, go }: { kind: string; go: (change: Partial<typeof start>) => void }) {
  const [open, setOpen] = useState(''); const board = data.boards.find((item) => item.kind === kind) ?? data.boards[0];
  const titles = board.shared.map((id) => data.tests.find((test) => test.id === id)!.title);
  return <section aria-label="Scores">
    <div className="fb-tools"><Tabs label="Board" value={board.kind} options={[{ id: 'sound', label: 'Sound effects' }, { id: 'voice', label: 'Voices' }]} onChange={(id) => { go({ kind: id }); setOpen(''); }} /></div>
    <p className="fb-count">Ranked on the {board.shared.length === 1 ? 'test' : 'tests'} most models ran: {titles.join(' and ')}. One try each, so read small gaps as a tie. A clip still to be heard by a person could change its score. Tap a model for its marks and clips.</p>
    <ol className="fb-board">{board.rows.map((row) => { const key = row.model + row.tool; const on = open === key; return <li key={key} data-first={row.place === 1}>
      <button type="button" className="fb-row" aria-expanded={on} onClick={() => setOpen(on ? '' : key)}><Place place={row.place} tied={row.tied} /><span className="fb-who"><strong>{row.model}</strong><small>{row.tool}{row.place === null ? ` · ran ${row.done} of ${row.of} ranked tests` : ''}{row.ear ? ` · ${row.ear === 1 ? '1 clip' : `${row.ear} clips`} still to be heard by a person` : ''}</small></span><Bar value={row.place === null ? 0 : row.overall} /><b>{row.place === null ? '–' : pct(row.overall)}</b><span className="fb-chev" aria-hidden="true">{on ? '−' : '+'}</span></button>
      {on && <div className="fb-open"><dl className="fb-split">{data.categories.map((label, at) => <div key={label}><dt>{label}</dt><dd>{row.marks[at] === null ? '–' : pct(row.marks[at]!)}</dd><Bar value={row.marks[at]} /></div>)}</dl>
        <ul className="fb-lines">{row.tests.map((test) => <li key={test.id}><button type="button" className="fb-link" onClick={() => go({ view: 'listen', test: test.id })}>{data.tests.find(({ id }) => id === test.id)!.title}</button><b>{pct(test.score)}</b>{!test.shared && <small>Not in the ranking</small>}{test.missed && <small>Missed the main check</small>}</li>)}</ul><ModelPage slug={row.hub} name={row.model} /></div>}
    </li>; })}</ol>
  </section>;
}

export default function AudioBench() {
  const [state, go] = useAddress(start); const view = ['listen', 'scores', 'method'].includes(state.view) ? state.view : 'listen';
  return <>
    <div className="fb-controls"><Tabs label="View" value={view} options={[{ id: 'listen', label: 'Listen' }, { id: 'scores', label: 'Scores' }, { id: 'method', label: 'How it’s judged' }]} onChange={(id) => go({ view: id })} /></div>
    {view === 'listen' && <Listen test={state.test} go={(test) => go({ test })} />}
    {view === 'scores' && <Scores kind={state.kind} go={go} />}
    {view === 'method' && <section className="fb-prose" aria-label="How it’s judged"><h2>How a clip gets its score</h2>
      <p>First run {data.date}. Each clip is marked out of 10 on three things: does it do what was asked, does it keep the timing and controls, and does it sound clean. Miss the main check, such as the wrong date or a gap that wasn’t quiet, and a quarter of the marks come off.</p>
      <p>A model’s score is the average of the tests in the ranking. Every model got one try. Treat a single result as a sample.</p>
      <h3>Who judged</h3><p>Software measured what could be measured: words, timing, gaps and loudness. Two AI listeners judged the rest, and they can be wrong. Where they disagreed, the clip says it still needs a person.</p>
      <p>A person has checked one question so far, whether “read” was said the right way in the dates and money test. That raised two scores: Cartesia Sonic 3.6 and Seed Audio 1.0.</p>
      <h3>How it’s measured</h3><dl>{data.measuring.map(({ name, what }) => <div key={name}><dt>{name}</dt><dd>{what}</dd></div>)}</dl>
      <h3>The tests</h3><ul>{data.tests.map(({ id, title, ran }) => <li key={id}>{title}{!ran && ' (not run yet)'}</li>)}</ul></section>}
  </>;
}
