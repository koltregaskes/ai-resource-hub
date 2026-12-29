import { useCallback, useLayoutEffect, useState } from 'react';
import { modelPage } from './site';

export const pct = (value: number, digits = 1) => `${value.toFixed(digits)}%`;

export function Bar({ value }: { value: number | null }) {
  return <span className="fb-bar" aria-hidden="true"><i style={{ width: `${value ?? 0}%` }} /></span>;
}

export function Place({ place, tied }: { place: number | null; tied?: boolean }) {
  return <span className="fb-place"><span aria-hidden="true">{place ? `${tied ? '=' : ''}${place}` : '–'}</span>
    <span className="fb-sr">{place ? `${tied ? 'Joint place' : 'Place'} ${place}. ` : 'Not placed. '}</span></span>;
}

export function ModelPage({ slug, name }: { slug: string | null; name: string }) {
  return slug ? <a className="fb-out" href={modelPage(slug)}>About {name} on the AI Resource Hub</a> : null;
}

export function Tabs<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (id: T) => void }) {
  return <div className="fb-tabs" role="group" aria-label={label}>
    {options.map((option) => <button type="button" key={option.id} aria-pressed={option.id === value} onClick={() => onChange(option.id)}>{option.label}</button>)}
  </div>;
}

// What is on screen lives in the address after the ?, so any picture, board or clip can be linked to.
export function useAddress<T extends Record<string, string>>(defaults: T) {
  const [state, setState] = useState(defaults);
  // Before the first paint, so a link to one test never flashes another.
  useLayoutEffect(() => {
    const read = () => setState({ ...defaults, ...Object.fromEntries([...new URLSearchParams(location.search)].filter(([key]) => key in defaults)) });
    read();
    addEventListener('popstate', read);
    return () => removeEventListener('popstate', read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = useCallback((change: Partial<T>, step = true) => setState((now) => {
    const next = { ...now, ...change };
    const query = new URLSearchParams(Object.entries(next).filter(([key, value]) => value && value !== defaults[key])).toString();
    const url = location.pathname + (query && `?${query}`);
    if (new URLSearchParams(location.search).toString() !== query) history[step ? 'pushState' : 'replaceState'](null, '', url);
    return next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);
  return [state, go] as const;
}
