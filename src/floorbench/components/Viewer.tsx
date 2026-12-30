import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

// The view is a scale plus where the picture's top-left corner sits, as a fraction of the frame. Every frame shares it,
// so two pictures always show the same part at the same size.
type View = { scale: number; x: number; y: number };
const home: View = { scale: 1, x: 0, y: 0 };
const most = 12;
const step = 1.5;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const keep = ({ scale, x, y }: View): View => ({ scale, x: clamp(x, 1 - scale, 0), y: clamp(y, 1 - scale, 0) });
type Zoom = { view: View; zoomAt: (factor: number, x?: number, y?: number) => void; panBy: (x: number, y: number) => void; reset: () => void };
const ZoomContext = createContext<Zoom | null>(null);

function ZoomPane({ src, alt }: { src: string; alt: string }) {
  const { view, zoomAt, panBy, reset } = useContext(ZoomContext)!;
  const frame = useRef<HTMLDivElement>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const gap = useRef(0);
  const scale = useRef(view.scale);
  scale.current = view.scale;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const point = (clientX: number, clientY: number) => {
    const box = frame.current!.getBoundingClientRect();
    return { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
  };
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      // At normal size the wheel scrolls the page, unless it is a pinch.
      if (!event.ctrlKey && scale.current <= 1) return;
      event.preventDefault();
      const spot = point(event.clientX, event.clientY);
      zoomAt(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018)), spot.x, spot.y);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [zoomAt]);
  function down(event: PointerEvent) {
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    gap.current = 0;
  }
  function move(event: PointerEvent) {
    const last = touches.current.get(event.pointerId);
    if (!last) return;
    const other = [...touches.current].find(([id]) => id !== event.pointerId)?.[1];
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (other) {
      const distance = Math.hypot(event.clientX - other.x, event.clientY - other.y);
      if (gap.current) { const middle = point((event.clientX + other.x) / 2, (event.clientY + other.y) / 2); zoomAt(distance / gap.current, middle.x, middle.y); }
      gap.current = distance;
    } else if (scale.current > 1) {
      const box = frame.current!.getBoundingClientRect();
      panBy((event.clientX - last.x) / box.width, (event.clientY - last.y) / box.height);
    }
  }
  function up(event: PointerEvent) { touches.current.delete(event.pointerId); gap.current = 0; }
  return <div className="fb-frame" ref={frame} tabIndex={0} role="group" data-frame="" data-zoomed={view.scale > 1}
    aria-label={`${alt}. Plus and minus zoom, zero resets, arrow keys move when zoomed.`}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
    onDoubleClick={(event) => { const spot = point(event.clientX, event.clientY); if (view.scale > 1) reset(); else zoomAt(3, spot.x, spot.y); }}>
    {failed ? <p role="alert">This picture didn’t load. Reload the page to try again.</p>
      : <img src={src} alt={alt} draggable={false} onError={() => setFailed(true)} style={{ transform: `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.scale})` }} />}
  </div>;
}

export type Shown = { id: string; name: string; sub: string; src: string; detail: ReactNode };

/** One picture, or two at the same zoom, over the page. `rivals` are what it can be put beside. */
export function Viewer({ items, rivals, open, onOpen, onClose, title }: { items: Shown[]; rivals: Shown[]; open: string; onOpen: (id: string) => void; onClose: () => void; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [beside, setBeside] = useState('');
  const [view, setView] = useState(home);
  const index = items.findIndex(({ id }) => id === open);
  const item = items[index];
  const other = rivals.find(({ id }) => id === beside && id !== open);
  const zoomAt = useCallback((factor: number, x = 0.5, y = 0.5) => setView((now) => {
    const scale = clamp(now.scale * factor, 1, most); const ratio = scale / now.scale;
    return keep({ scale, x: x - (x - now.x) * ratio, y: y - (y - now.y) * ratio });
  }), []);
  const panBy = useCallback((x: number, y: number) => setView((now) => keep({ ...now, x: now.x + x, y: now.y + y })), []);
  const reset = useCallback(() => setView(home), []);
  const zoom = useMemo(() => ({ view, zoomAt, panBy, reset }), [view, zoomAt, panBy, reset]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (item && !element.open) { element.showModal(); element.scrollTop = 0; }
    if (!item && element.open) element.close();
  }, [item]);
  useEffect(() => { document.documentElement.classList.toggle('fb-locked', !!item); return () => document.documentElement.classList.remove('fb-locked'); }, [item]);
  if (!item) return <dialog className="fb-viewer" ref={dialog} />;

  const next = (by: number) => { onOpen(items[(index + by + items.length) % items.length].id); reset(); };
  function key(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || (event.target as HTMLElement).tagName === 'SELECT') return;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [0.1, 0], ArrowRight: [-0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] };
    if (event.key === '+' || event.key === '=') zoomAt(step);
    else if (event.key === '-') zoomAt(1 / step);
    else if (event.key === '0') reset();
    else if (arrows[event.key] && view.scale > 1) panBy(...arrows[event.key]);
    else if (event.key === 'ArrowLeft' && items.length > 1) next(-1);
    else if (event.key === 'ArrowRight' && items.length > 1) next(1);
    else return;
    event.preventDefault();
  }
  return <dialog className="fb-viewer" ref={dialog} aria-label={`${title}, ${item.name}`} onKeyDown={key} onClose={onClose}
    onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
    <div className="fb-viewer-in">
      <header>
        <p className="fb-label">{title} · {index + 1} of {items.length}</p>
        <button type="button" className="fb-btn" onClick={() => dialog.current?.close()}>Close</button>
      </header>
      <ZoomContext.Provider value={zoom}>
        <div className="fb-frames" data-two={!!other}>
          {[item, ...(other ? [other] : [])].map((one) => <figure key={one.id}>
            <ZoomPane src={one.src} alt={`${one.name}, ${one.sub}`} />
            <figcaption><strong>{one.name}</strong> <span>{one.sub}</span></figcaption>
          </figure>)}
        </div>
      </ZoomContext.Provider>
      <div className="fb-viewer-bar">
        {items.length > 1 && <div><button type="button" className="fb-btn" onClick={() => next(-1)}>← <span>Previous</span></button><button type="button" className="fb-btn" onClick={() => next(1)}><span>Next</span> →</button></div>}
        <div>
          <button type="button" className="fb-btn" onClick={() => zoomAt(1 / step)} disabled={view.scale <= 1} aria-label="Zoom out">−</button>
          <output aria-label="Zoom">{Math.round(view.scale * 100)}%</output>
          <button type="button" className="fb-btn" onClick={() => zoomAt(step)} disabled={view.scale >= most} aria-label="Zoom in">+</button>
        </div>
        <label className="fb-pick"><span>Put beside</span>
          <select value={other ? beside : ''} onChange={(event) => setBeside(event.target.value)}>
            <option value="">Nothing</option>
            {rivals.filter(({ id }) => id !== open).map(({ id, name, sub }) => <option key={id} value={id}>{name} · {sub}</option>)}
          </select>
        </label>
      </div>
      <div className="fb-details" data-two={!!other}>
        <section aria-label={item.name}>{other && <h3>{item.name}</h3>}{item.detail}</section>
        {other && <section aria-label={other.name}><h3>{other.name}</h3>{other.detail}</section>}
      </div>
    </div>
  </dialog>;
}
