import { useMemo, useState } from 'react';
import one from '../data/image-1.0.json';
import edits from '../data/image-1.1.json';
import { file } from '../site';
import { Bar, ModelPage, Place, Tabs, pct, useAddress } from '../shared';
import { Viewer, type Shown } from './Viewer';
import { ImageMethod, keyChecks } from './ImageMethod';

type Picture = (typeof one.images)[number];
type Entry = (typeof one.entries)[number];
type Result = { id: string; model: string; tool: string; score: number; checks: { label: string; pass: boolean }[]; skin: string | null; drift: number | null; full: string; small: string };
type Step = { id: string; title: string; prompt: string; before: string | null; previous: string | null; results: Result[] };
const families: { title: string; steps: Step[] }[] = edits.families;
type Go = (change: Partial<typeof start>, step?: boolean) => void;
const start = { v: '1.0', view: 'gallery', test: '', shot: '1', maker: '', img: '', board: '' };
type State = typeof start;
const shotName = ['', 'First picture', 'Edit 1', 'Edit 2'];
const scoreText = (score: number | null) => (score === null ? 'Not scored' : pct(score));
const labs = [...new Set(one.entries.map(({ lab }) => lab))].sort();
const steps = families.flatMap((family) => family.steps);

function verdict({ key, s, miss }: Picture) {
  if (s > 1 || !key) return null;
  return key === 'N' ? `Missed a key check, so a quarter of its marks came off.${miss ? ` ${miss.replace(/\.?$/, '.')}` : ''}` : 'Passed every key check.';
}

function Detail({ picture }: { picture: Picture }) {
  const entry = one.entries[picture.e]; const line = verdict(picture);
  return <>
    <p className="fb-score"><strong>{scoreText(picture.score)}</strong> {picture.raw !== null && picture.raw !== picture.score && <span>{pct(picture.raw)} before the deduction</span>}</p>
    {line && <p className="fb-verdict" data-pass={picture.key !== 'N'}>{line}</p>}
    {picture.v && <p className="fb-verdict">Alternate wording, shown for interest. It doesn’t count towards the ranking.</p>}
    {picture.note && <p>{picture.note}</p>}
    <ul className="fb-marks">{picture.marks.map(([label, mark, why]) => <li key={label}><span>{label}</span><b>{mark}/10</b><p>{why}</p></li>)}</ul>
    {picture.second && <details><summary>Second judge: {picture.second.by}, {pct(picture.second.mean)}</summary><p>{picture.second.note}</p><p className="fb-quiet">A check on the first judge. {picture.second.by === 'Gemini 4 Neon' ? 'Both saw the same picture; a disagreement over a key check was settled by a further look.' : 'It doesn’t change the published score.'}</p></details>}
    <p className="fb-links"><a href={file(picture.full)} target="_blank" rel="noopener">Open the picture on its own</a> <ModelPage slug={entry.hub} name={entry.model} /></p>
  </>;
}
const shown = (picture: Picture): Shown => { const { model, tool } = one.entries[picture.e]; return { id: String(picture.id), name: model, sub: `${tool}${picture.v ? ', alternate wording' : ''}`, src: file(picture.full), detail: <Detail picture={picture} /> }; };

function Card({ name, sub, score, src, alt, flag, onClick }: { name: string; sub: string; score: string; src: string; alt: string; flag?: boolean | null; onClick: () => void }) {
  return <li><button type="button" className="fb-card" onClick={onClick} aria-label={`${name}, ${sub}, ${score}${flag === undefined || flag === null ? '' : flag ? ', passed every key check' : ', missed a key check'}. Open the picture and its marks.`}>
    <span className="fb-thumb"><img src={src} alt={alt} loading="lazy" decoding="async" /></span>
    <span className="fb-cap"><strong>{name}</strong><b>{score}</b><small>{sub}</small>{flag !== undefined && flag !== null && <small className="fb-flag" data-pass={flag}>{flag ? '✓ Key checks' : '✗ Key check'}</small>}</span>
  </button></li>;
}

function Gallery({ state, go }: { state: State; go: Go }) {
  const prompt = one.prompts.find(({ id }) => id === state.test) ?? one.prompts[0];
  const shot = [1, 2, 3].includes(Number(state.shot)) ? Number(state.shot) : 1;
  const all = useMemo(() => one.images.filter(({ p, s }) => p === prompt.id && s === shot).sort((a, b) => Number(!!a.v) - Number(!!b.v) || (b.score ?? -1) - (a.score ?? -1)), [prompt.id, shot]);
  const pictures = state.maker ? all.filter(({ e }) => one.entries[e].lab === state.maker) : all;
  const items = useMemo(() => pictures.map(shown), [pictures.map(({ id }) => id).join()]);
  const rivals = useMemo(() => all.map(shown), [all]);
  const passed = all.filter(({ key, v }) => key === 'Y' && !v).length; const counted = all.filter(({ v }) => !v).length;
  const text = prompt.shots.find((item) => item.shot === shot && !item.variant)!.text;
  return <section aria-label="Gallery">
    <div className="fb-tools">
      <label className="fb-pick"><span>Prompt</span><select value={prompt.id} onChange={(event) => go({ test: event.target.value })}>{one.prompts.map(({ id, title }, index) => <option key={id} value={id}>{index + 1}. {title}</option>)}</select></label>
      <label className="fb-pick"><span>Maker</span><select value={state.maker} onChange={(event) => go({ maker: event.target.value })}><option value="">All makers</option>{labs.map((lab) => <option key={lab}>{lab}</option>)}</select></label>
      <Tabs label="Picture" value={String(shot)} options={[1, 2, 3].map((id) => ({ id: String(id), label: shotName[id] }))} onChange={(id) => go({ shot: id })} />
    </div>
    <p className="fb-count" role="status">{pictures.length} {pictures.length === 1 ? 'picture' : 'pictures'}, best score first.{shot === 1 && !state.maker && ` ${passed || 'None'} of ${counted} passed every key check.`} Tap one to zoom in and see why.</p>
    {shot === 1 && <p className="fb-count"><strong>Key checks:</strong> {keyChecks[prompt.id]} Miss one and a quarter of the marks come off.</p>}
    <details className="fb-prompt"><summary>Exact prompt</summary><pre>{text}</pre></details>
    {pictures.length ? <ul className="fb-grid">{pictures.map((picture) => { const { model, tool } = one.entries[picture.e]; return <Card key={picture.id} name={model} sub={`${tool}${picture.v ? ' · alternate wording' : ''}`} score={scoreText(picture.score)} src={file(picture.small)} alt="" flag={shot === 1 && picture.key ? picture.key === 'Y' : null} onClick={() => go({ img: String(picture.id) })} />; })}</ul>
      : <p>{state.maker} has no picture for this step. <button type="button" className="fb-link" onClick={() => go({ maker: '' })}>Show all makers</button></p>}
    <Viewer items={items} rivals={rivals} open={state.img} title={`${prompt.title}, ${shotName[shot].toLowerCase()}`} onOpen={(id) => go({ img: id }, false)} onClose={() => go({ img: '' }, false)} />
  </section>;
}

function EntryDetail({ entry, index, editing, go }: { entry: Entry; index: number; editing: boolean; go: Go }) {
  const pictures = one.images.filter(({ e, s, v }) => e === index && !v && (editing ? s > 1 : s === 1)).sort((a, b) => a.p.localeCompare(b.p) || a.s - b.s);
  const marks: [string, number][] = editing && entry.edit ? [['Makes the change', entry.edit.changed], ['Leaves the rest alone', entry.edit.preserved], ['Picture quality (not counted)', entry.edit.quality]] : one.marks.map((label, at) => [label, entry.marks[at]]);
  return <div className="fb-open">
    <dl className="fb-split">{marks.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{pct(value)}</dd><Bar value={value} /></div>)}</dl>
    <ul className="fb-strip">{pictures.map((picture) => <li key={picture.id}><button type="button" onClick={() => go({ view: 'gallery', test: picture.p === 'P01' ? '' : picture.p, shot: String(picture.s), img: String(picture.id), maker: '' })}
      aria-label={`${one.prompts.find(({ id }) => id === picture.p)!.title}, ${shotName[picture.s]}, ${scoreText(picture.score)}`}>
      <img src={file(picture.small)} alt="" loading="lazy" /><span>{one.prompts.find(({ id }) => id === picture.p)!.title}{editing && `, ${shotName[picture.s].toLowerCase()}`}</span><b>{scoreText(picture.score)}</b></button></li>)}</ul>
    <ModelPage slug={entry.hub} name={entry.model} />
  </div>;
}

function Scores({ editing, go }: { editing: boolean; go: Go }) {
  const [open, setOpen] = useState(-1);
  const rows = one.entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => !editing || entry.edit).sort((a, b) => (editing ? a.entry.edit!.place - b.entry.edit!.place : a.index - b.index));
  return <section aria-label="Scores">
    <div className="fb-tools"><Tabs label="Board" value={editing ? 'edit' : 'first'} options={[{ id: 'first', label: 'First pictures' }, { id: 'edit', label: 'Editing' }]} onChange={(id) => { go({ board: id === 'edit' ? id : '' }); setOpen(-1); }} /></div>
    <p className="fb-count">{editing ? 'Half the score is making the change that was asked. Half is leaving everything else alone. Two edits on each prompt.' : 'Average across six prompts, one try each. A dash means that service couldn’t run every prompt, so it has a score but no place, and the next model’s number skips one.'} The judge’s marks moved by up to about six points when it scored some pictures again, so treat small gaps as a tie. Tap a model to see its pictures.</p>
    <ol className="fb-board">{rows.map(({ entry, index }) => {
      const score = editing ? entry.edit!.score : entry.overall; const on = open === index;
      return <li key={index} data-first={(editing ? entry.edit!.place : entry.place) === 1}>
        <button type="button" className="fb-row" aria-expanded={on} onClick={() => setOpen(on ? -1 : index)}>
          <Place place={editing ? entry.edit!.place : entry.place} />
          <span className="fb-who"><strong>{entry.model}</strong><small>{entry.tool}{editing ? ` · ${entry.edit!.edits} of 12 edits` : entry.done < 6 ? ` · ran ${entry.done} of 6 prompts` : ''}</small></span>
          <Bar value={score} /><b>{pct(score)}</b><span className="fb-chev" aria-hidden="true">{on ? '−' : '+'}</span>
        </button>
        {on && <EntryDetail entry={entry} index={index} editing={editing} go={go} />}
      </li>;
    })}</ol>
  </section>;
}

function Prompts() {
  return <section aria-label="Prompts" className="fb-prose fb-wide">
    <p>The exact words every model was given. Each prompt has a first picture, then two edits to that picture.</p>
    {one.prompts.map((prompt, index) => <details className="fb-prompt" key={prompt.id} open={index === 0}><summary>{index + 1}. {prompt.title} <small>{prompt.aspect}</small></summary>
      {prompt.shots.map(({ shot, variant, text }) => <div key={`${shot}${variant}`}><h3>{shotName[shot]}{variant && `, ${variant.toLowerCase()} wording (not ranked)`}</h3><pre>{text}</pre></div>)}</details>)}
  </section>;
}

function EditDetail({ result }: { result: Result }) {
  const passed = result.checks.filter(({ pass }) => pass).length;
  return <>
    <p className="fb-score"><strong>{passed} of {result.checks.length} checks</strong> <span>{pct(result.score)}</span></p>
    <ul className="fb-checks">{result.checks.map(({ label, pass }) => <li key={label} data-out={pass ? 'pass' : 'fail'}><b>{pass ? 'Pass' : 'Fail'}</b><span>{label}</span></li>)}</ul>
    {result.skin && <p className="fb-quiet">Skin: {result.skin}</p>}
    {result.drift !== null && <p className="fb-quiet">Similarity to the starting picture outside the edited area: {pct(result.drift)}</p>}
    <p className="fb-links"><a href={file(result.full)} target="_blank" rel="noopener">Open the picture on its own</a></p>
  </>;
}
const shownEdit = (result: Result): Shown => ({ id: result.id, name: result.model, sub: result.tool, src: file(result.full), detail: <EditDetail result={result} /> });

function EditGallery({ state, go }: { state: State; go: Go }) {
  const step = steps.find(({ id }) => id === state.test) ?? steps[0]; const earlier = steps.find(({ id }) => id === step.previous);
  const items = useMemo(() => step.results.map(shownEdit), [step]);
  const before = useMemo<Shown[]>(() => step.before ? [{ id: 'before', name: 'Starting picture', sub: 'before the edit', src: file(step.before), detail: <p>Every model was given this picture.</p> }]
    : earlier ? earlier.results.map((result) => ({ ...shownEdit(result), id: `before-${result.id}`, sub: 'before this edit' })) : [], [step, earlier]);
  return <section aria-label="Gallery">
    <div className="fb-tools"><label className="fb-pick fb-pick-wide"><span>Test</span><select value={step.id} onChange={(event) => go({ test: event.target.value })}>{families.map(({ title, steps: each }) => <optgroup key={title} label={title}>{each.map((item) => <option key={item.id} value={item.id}>{title === item.title ? title : `${title}: ${item.title}`}</option>)}</optgroup>)}</select></label></div>
    <div className="fb-job"><blockquote className="fb-ask">{step.prompt}</blockquote>
      {step.before && <figure className="fb-before"><img src={file(step.before)} alt="The starting picture given to every model" loading="lazy" /><figcaption>The picture every model started from</figcaption></figure>}</div>
    {earlier && <p className="fb-count">Each model carried on from its own last picture. <button type="button" className="fb-link" onClick={() => go({ test: earlier.id })}>See the step before</button></p>}
    <ul className="fb-grid fb-grid-four">{step.results.map((result) => <Card key={result.id} name={result.model} sub={`${result.tool} · ${result.checks.filter(({ pass }) => pass).length} of ${result.checks.length} checks passed`} score={pct(result.score)} src={file(result.small)} alt="" onClick={() => go({ img: result.id })} />)}</ul>
    <Viewer items={items} rivals={[...before, ...items]} open={state.img} title={step.title} onOpen={(id) => go({ img: id }, false)} onClose={() => go({ img: '' }, false)} />
  </section>;
}

function EditScores({ go }: { go: Go }) {
  const [open, setOpen] = useState('');
  return <section aria-label="Scores">
    <p className="fb-count">Seventeen pictures per model across eight kinds of job, each kind counting the same. Tap a model to see where it won and lost.</p>
    <ol className="fb-board">{edits.entries.map((entry) => { const on = open === entry.id; return <li key={entry.id} data-first={entry.place === 1}>
      <button type="button" className="fb-row" aria-expanded={on} onClick={() => setOpen(on ? '' : entry.id)}><Place place={entry.place} /><span className="fb-who"><strong>{entry.model}</strong><small>{entry.tool}</small></span><Bar value={entry.overall} /><b>{pct(entry.overall)}</b><span className="fb-chev" aria-hidden="true">{on ? '−' : '+'}</span></button>
      {on && <div className="fb-open"><ul className="fb-strip">{families.map((family, at) => { const last = family.steps.at(-1)!; return <li key={family.title}><button type="button" onClick={() => go({ view: 'gallery', test: family.steps[0].id, img: '' })} aria-label={`${family.title}, ${pct(entry.families[at])}. See the pictures`}><img src={file(last.results.find(({ id }) => id === entry.id)!.small)} alt="" loading="lazy" /><span>{family.title}</span><b>{pct(entry.families[at])}</b></button></li>; })}</ul><ModelPage slug={entry.hub} name={entry.model} /></div>}
    </li>; })}</ol>
  </section>;
}

function EditPrompts() {
  return <section aria-label="Prompts" className="fb-prose fb-wide">{families.map((family) => <div key={family.title}><h2>{family.title}</h2>{family.steps.map((step) => <div key={step.id}>{step.title !== family.title && <h3>{step.title}</h3>}<pre>{step.prompt}</pre></div>)}</div>)}</section>;
}

const views = [{ id: 'gallery', label: 'Gallery' }, { id: 'scores', label: 'Scores' }, { id: 'prompts', label: 'Prompts' }, { id: 'method', label: 'How it’s judged' }];

export default function ImageBench() {
  const [state, go] = useAddress(start);
  const second = state.v === '1.1'; const view = views.some(({ id }) => id === state.view) ? state.view : 'gallery';
  return <>
    <div className="fb-controls">
      <Tabs label="Test set" value={second ? '1.1' : '1.0'} options={[{ id: '1.0', label: 'Main test' }, { id: '1.1', label: 'Editing test' }]} onChange={(v) => go({ v, test: '', img: '', shot: '1', maker: '' })} />
      <Tabs label="View" value={view} options={views} onChange={(id) => go({ view: id, img: '' })} />
    </div>
    {view === 'gallery' && (second ? <EditGallery state={state} go={go} /> : <Gallery state={state} go={go} />)}
    {view === 'scores' && (second ? <EditScores go={go} /> : <Scores editing={state.board === 'edit'} go={go} />)}
    {view === 'prompts' && (second ? <EditPrompts /> : <Prompts />)}
    {view === 'method' && <ImageMethod second={second} />}
  </>;
}
