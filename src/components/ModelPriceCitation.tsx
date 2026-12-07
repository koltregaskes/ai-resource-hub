import type { TokenPriceCitation } from '../data/model-prices';

export default function ModelPriceCitation({ citation }: { citation?: TokenPriceCitation | null }) {
  if (!citation) return null;
  const tier = citation.tier === 'standard' ? 'Standard tier' : `Base tier (${citation.tier})`;
  return (
    <span className="mt-1 block whitespace-normal font-sans text-[11px] font-normal text-[var(--color-text-muted)]">
      <a className="underline" href={citation.sourceUrl}>{tier}</a>
      {' · Checked '}<time dateTime={citation.checkedAt}>{citation.checkedAt}</time>
      {citation.stale && <strong> · Stale</strong>}
    </span>
  );
}
