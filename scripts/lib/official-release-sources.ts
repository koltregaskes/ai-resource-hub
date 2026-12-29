import { readFileSync } from 'node:fs';

export type LabUpdate = { title: string; date: string; url: string; modelName?: string; dateIsUpdate?: boolean };
type ReleaseCandidate = { id: string; name: string; provider_id: string; released: string | null };

const providerHosts: Record<string, readonly string[]> = {
  alibaba: ['alibabacloud.com', 'help.aliyun.com', 'qwen.ai', 'qwenlm.github.io', 'qwencloud.com', 'docs.qwencloud.com', 'data.alibabagroup.com', 'platform.qianwenai.com'],
  amazon: ['aws.amazon.com', 'docs.aws.amazon.com', 'amazon.science', 'aboutamazon.com'],
  anthropic: ['anthropic.com', 'claude.com', 'platform.claude.com', 'docs.anthropic.com', 'support.claude.com'],
  apple: ['machinelearning.apple.com', 'apple.com'],
  deepseek: ['deepseek.com'],
  google: ['docs.cloud.google.com', 'blog.google', 'deepmind.google', 'ai.google.dev', 'cloud.google.com', 'developers.googleblog.com'],
  meta: ['ai.meta.com', 'about.fb.com', 'llama.com'],
  microsoft: ['microsoft.com', 'azure.com'],
  minimax: ['minimax.io', 'platform.minimax.io', 'ir.minimax.io'],
  mistral: ['mistral.ai', 'docs.mistral.ai'],
  moonshot: ['moonshot.ai', 'kimi.com'],
  nvidia: ['blogs.nvidia.com', 'nvidia.com'],
  cohere: ['cohere.com', 'docs.cohere.com'],
  openai: ['openai.com', 'help.openai.com', 'developers.openai.com', 'platform.openai.com'],
  xai: ['x.ai'],
  zhipu: ['z.ai', 'docs.z.ai', 'zcode.z.ai', 'autoclaw.z.ai', 'docs.bigmodel.cn'],
};

const modelCardOwners: Record<string, Record<string, readonly string[]>> = {
  'github.com': {
    alibaba: ['qwenlm'], anthropic: ['anthropics'], deepseek: ['deepseek-ai'],
    google: ['google-gemini', 'google-deepmind'], minimax: ['minimax-ai'], openai: ['openai'],
    mistral: ['mistralai'], zhipu: ['zai-org'],
  },
  'huggingface.co': {
    alibaba: ['qwen'], amazon: ['amazon'], deepseek: ['deepseek-ai'], google: ['google'],
    minimax: ['minimaxai'], mistral: ['mistralai'], zhipu: ['zai-org'],
  },
};

export function isOfficialLabUrl(provider: string, value: string): boolean {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname === '/') return false;
  const host = url.hostname.replace(/^www\./, '');
  // AutoClaw's English model archive returns 404 for both the index and the articles.
  if (host === 'autoclaw.z.ai' && /^\/en\/blog\/model(?:\/|$)/i.test(url.pathname)) return false;
  const [, owner, repo, section] = url.pathname.toLowerCase().split('/');
  if (Object.hasOwn(modelCardOwners, url.hostname)) {
    return Boolean(repo && (!section || section === 'releases') &&
      modelCardOwners[url.hostname][provider]?.includes(owner));
  }
  return (providerHosts[provider] ?? []).includes(host);
}

export function isCalendarDay(value: string): boolean {
  const timestamp = Date.parse(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(timestamp)
    && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function londonDay(value: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(value);
}

const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function findOfficialRelease(model: ReleaseCandidate, updates: readonly LabUpdate[]): LabUpdate | null {
  if (!model.released || !isCalendarDay(model.released)) return null;
  const names = new Set([normalise(model.name), normalise(model.id)]);
  let closest: LabUpdate | null = null;
  for (const update of updates) {
    if (update.dateIsUpdate || !isCalendarDay(update.date) || !isOfficialLabUrl(model.provider_id, update.url)) continue;
    const url = new URL(update.url);
    if (!url.hash && /(?:^|\/)(?:api|blog|changelog|docs|models|news|pricing|release-notes)\/?$/i.test(url.pathname)) continue;
    const distance = Math.abs(Date.parse(update.date) - Date.parse(model.released));
    if (distance > 86_400_000) continue;

    // A model-release changelog can name the exact model directly. For news
    // headlines require the exact model as the subject of the announcement.
    const headline = update.title.trim();
    if (/\b(?:coming soon|teaser|preregistration)\b/i.test(headline)) continue;
    const subject = update.modelName
      ?? headline.match(/^(?:introducing|announcing|releasing|launching):? (.+?)(?:\s*[:—]\s+.+)?[.!]?$/i)?.[1]
      ?? headline.match(/^(.+?) (?:(?:is )?(?:now |generally )?available|(?:now )?released|(?:now )?launched)(?: (?:on Amazon Bedrock|in (?:public )?preview))?(?:\s*[:—]\s+.+)?[.!]?$/i)?.[1];
    if (!subject || !names.has(normalise(subject))) continue;
    if (distance === 0) return update;
    closest ??= update;
  }
  return closest;
}

export function readLabNewsExport(path: string): LabUpdate[] {
  const snapshot = JSON.parse(readFileSync(path, 'utf8'));
  if (snapshot?.schema !== 'rooms-os.lab-news.v1' || !snapshot.labs || typeof snapshot.labs !== 'object') {
    throw new Error('Invalid Rooms OS Lab News export.');
  }
  return Object.values(snapshot.labs).flatMap((lab: any) =>
    (Array.isArray(lab.items) ? lab.items : []).flatMap((item: any): LabUpdate[] => {
      const at = Date.parse(item.at);
      if (item.kind !== 'article' || !Number.isFinite(at) ||
        typeof item.title !== 'string' || typeof item.url !== 'string') return [];
      return [{ title: item.title, url: item.url, date: londonDay(new Date(at)) }];
    }));
}

export function selectLabUpdates(provider: string, updates: readonly LabUpdate[], today: string): LabUpdate[] {
  const byUrl = new Map<string, LabUpdate>();
  for (const update of updates) {
    if (!update.title.trim() || !isCalendarDay(update.date) || update.date > today
      || !isOfficialLabUrl(provider, update.url)) continue;
    const url = new URL(update.url);
    // Preserve dated changelog anchors and drop tracking parameters.
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|trk$)/i.test(key)) url.searchParams.delete(key);
    }
    const key = update.modelName ? `${url.href} ${normalise(update.modelName)}` : url.href;
    const existing = byUrl.get(key);
    if (!existing || update.date > existing.date) byUrl.set(key, {
      title: update.title,
      date: update.date,
      url: url.href,
      ...(update.modelName ? { modelName: update.modelName } : {}),
      ...(update.dateIsUpdate ? { dateIsUpdate: true } : {}),
    });
  }
  return [...byUrl.values()].sort((a, b) => b.date.localeCompare(a.date) || a.url.localeCompare(b.url));
}
