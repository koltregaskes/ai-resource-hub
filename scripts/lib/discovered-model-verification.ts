import { isDiscoveryOnlyModel, stripDiscoveryOnlyNote, type ModelVerification } from '../../src/data/model-verification';
import { getOfficialTokenPrice } from '../../src/data/model-prices';
import { MODEL_PAGE_REVIEWS } from './model-field-reviews';
import { isCalendarDay, isOfficialLabUrl, type LabUpdate } from './official-release-sources';

type Model = {
  id: string;
  provider_id: string;
  notes: string | null;
  model_verification?: ModelVerification;
};

export function verifyDiscoveredModel<T extends Model>(model: T, release: LabUpdate | null, today: string): T {
  if (!model.model_verification && !isDiscoveryOnlyModel(model)) return model;

  const review = MODEL_PAGE_REVIEWS.find(row => row.id === model.id)?.fields;
  const name = review?.name;
  const provider = review?.providerId;
  // A review can cite a shared index. Require its identity citation to point
  // directly to this model before using it independently of a launch match.
  const url = name && URL.parse(name.sourceUrl);
  const modelSlug = model.id.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const namesModel = url?.pathname.split('/').filter(Boolean).at(-1)
    ?.replace(/[^a-z0-9]/gi, '').toLowerCase() === modelSlug;
  const reviewed = name?.verification === 'verified' && provider?.verification === 'verified'
    && provider.value === model.provider_id && namesModel
    && isOfficialLabUrl(model.provider_id, name.sourceUrl)
    && isCalendarDay(name.checkedAt) && name.checkedAt <= today
    ? { sourceUrl: name.sourceUrl, checkedAt: name.checkedAt }
    : undefined;

  const existing = model.model_verification;
  const matched = release && isOfficialLabUrl(model.provider_id, release.url)
    ? { sourceUrl: release.url, checkedAt: existing?.sourceUrl === release.url ? existing.checkedAt : today }
    : undefined;
  // Each verified token-price row records the exact model name and the
  // provider page it was read from, even when that page lists several models.
  const price = !matched && !reviewed && !existing
    ? getOfficialTokenPrice(model.id, model.provider_id, today)
    : null;
  const verification = matched ?? reviewed ?? existing ?? price?.citation;
  if (!verification) return model;

  const notes = stripDiscoveryOnlyNote(model.notes);
  if (existing && verification.sourceUrl === existing.sourceUrl && verification.checkedAt === existing.checkedAt && notes === model.notes) {
    return model;
  }

  const { sourceUrl, checkedAt } = verification;
  return { ...model, notes, model_verification: { sourceUrl, checkedAt } };
}
