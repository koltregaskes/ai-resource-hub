import { MODEL_FIELD_REVIEWS, getReviewedCatalogEntries } from './lib/model-field-reviews';

export interface ProviderCatalogEntry {
  id: string;
  name: string;
  colour: string;
  website: string;
  statusUrl?: string | null;
  apiDocsUrl?: string | null;
  description: string;
  founded?: string | null;
  headquarters?: string | null;
  ceo?: string | null;
  funding?: string | null;
  discoveryPrefixes?: string[];
}

export interface OfficialPricingDefinition {
  inputPrice: number;
  outputPrice: number;
  cachedInputPrice?: number;
  source: string;
  sourceUrl: string;
  /**
   * Date (YYYY-MM-DD) this price was last checked on the source page. This is
   * the only date the site may show as the price's freshness (hub #2121).
   * Field-reviewed entries get it from their review. Leave it unset when no
   * dated check is recorded: never use a run time.
   */
  checkedAt?: string;
}

export interface CatalogModelEntry {
  id: string;
  name: string;
  providerId: string;
  released?: string | null;
  contextWindow?: number | null;
  maxOutput?: number | null;
  openSource?: boolean;
  modality?: string;
  apiAvailable?: boolean;
  notes?: string | null;
  status?: 'active' | 'tracking' | 'preview' | 'superseded' | 'retired';
  category?: string;
  aliases?: string[];
  openRouterIds?: string[];
  officialUrl: string;
  frontier?: {
    requiredAsOf: string;
    providerHints?: string[];
    aliases?: string[];
  };
  officialPricing?: OfficialPricingDefinition;
  pricingConditions?: string;
}

export interface FrontierModelRequirement {
  name: string;
  providerHints: string[];
  aliases: string[];
  sourceUrl: string;
  requiredAsOf: string;
}

export interface ModelLifecycleOverride {
  canonicalId: string;
  aliases: readonly string[];
  status: 'retired' | 'deprecated';
  routedTo?: string;
  routedOn?: string;
  apiAvailable: false;
  notes: string;
  sourceUrl: string;
  /** Date (YYYY-MM-DD) the vendor's page gives for the shutdown or removal. */
  retiredOn?: string;
  /** Date (YYYY-MM-DD) the vendor page was read. */
  checkedAt?: string;
}

export const MODEL_LIFECYCLE_OVERRIDES = [
  {
    canonicalId: 'gemini-2.0-flash',
    aliases: ['gemini-2.0-flash-001'],
    status: 'retired',
    apiAvailable: false,
    notes: 'Shut down on 1 June 2026; migrate to a current Gemini Flash model.',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/deprecations',
  },
  {
    canonicalId: 'gemini-2.0-flash-lite',
    aliases: ['gemini-2.0-flash-lite-001'],
    status: 'retired',
    apiAvailable: false,
    notes: 'Shut down on 1 June 2026; migrate to a current Gemini Flash-Lite model.',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/deprecations',
  },
] as const satisfies readonly ModelLifecycleOverride[];

/**
 * Vendor retirements read from each vendor's own page on the checkedAt date.
 * Applied where data is published (scripts/lib/public-model-fields.ts), so a
 * retired model leaves ranked and priced views without waiting for a database
 * sync. The seed and sync jobs keep using MODEL_LIFECYCLE_OVERRIDES above.
 */
export const VENDOR_RETIREMENTS: readonly ModelLifecycleOverride[] = [
  ...[
    ['mistral-nemo', 'open-mistral-nemo-2407', '2026-07-31'],
    ['mistral-small-3.1', 'mistral-small-2503', '2025-11-30'],
    ['pixtral-large', 'pixtral-large-2411', '2026-05-31'],
    ['mistral-medium-3', 'mistral-medium-2505', '2026-08-31'],
    ['mistral-large-2', 'mistral-large-2407', '2025-03-30'],
  ].map(([canonicalId, apiId, retiredOn]): ModelLifecycleOverride => ({
    canonicalId, aliases: [], status: 'retired', apiAvailable: false,
    notes: `Mistral retired ${apiId} on its API. This does not determine availability on other hosts.`,
    sourceUrl: 'https://docs.mistral.ai/models',
    retiredOn, checkedAt: '2026-12-29',
  })),
  {
    canonicalId: 'claude-opus-4.8-fast',
    aliases: [], status: 'retired', apiAvailable: false,
    notes: 'Anthropic removed fast mode for Claude Opus 4.8. This notice applies to fast mode only.',
    sourceUrl: 'https://platform.claude.com/docs/en/release-notes/overview',
    retiredOn: '2026-11-30', checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gpt-5',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 11 December 2026; OpenAI's listed replacement is gpt-6.2-sol.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-12-11',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gpt-5-mini',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 11 December 2026; OpenAI's listed replacement is gpt-6.1-terra.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-12-11',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gpt-5-nano',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 11 December 2026; OpenAI's listed replacement is gpt-6-luna.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-12-11',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gpt-5-pro',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 11 December 2026; OpenAI's listed replacement is gpt-6.2-sol.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-12-11',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'o3',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 11 December 2026; OpenAI's listed replacement is gpt-6.2-sol.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-12-11',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'o3-pro',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 11 December 2026; OpenAI's listed replacement is gpt-6.2-sol.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-12-11',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gpt-4.1-nano',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 23 October 2026; OpenAI's listed replacement is gpt-5.6-luna.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-10-23',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gpt-image-1',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 23 October 2026; OpenAI's listed replacement is gpt-image-2.5-sunburst or gpt-image-2.5-flare.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-10-23',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'o1',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 23 October 2026; OpenAI's listed replacement is gpt-5.6-sol.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-10-23',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'o3-mini',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 23 October 2026; OpenAI's listed replacement is gpt-5.6-sol.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-10-23',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'o4-mini',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 23 October 2026; OpenAI's listed replacement is gpt-5.6-terra.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-10-23',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'dall-e-3',
    aliases: ['dall-e-3-hd'],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 12 May 2026; OpenAI points to its image generation guide for replacements.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-05-12',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'o1-mini',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by OpenAI on 27 October 2025; OpenAI's listed replacement was o4-mini, itself since shut down.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2025-10-27',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gpt-4.5',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "The gpt-4.5-preview model was shut down by OpenAI on 14 July 2025; OpenAI's listed replacement was gpt-4.1.",
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2025-07-14',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gpt-4o',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: 'This record is the gpt-4o-2024-05-13 snapshot, not the rolling gpt-4o alias.',
    sourceUrl: 'https://developers.openai.com/api/docs/deprecations',
    retiredOn: '2026-10-23',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'sora',
    aliases: ['sora-turbo'],
    status: 'retired',
    apiAvailable: false,
    notes: 'OpenAI discontinued the Sora web and app experiences on 26 April 2026. The separate Sora API ended on 24 September. These catalogue names do not identify Sora 2 API snapshots.',
    sourceUrl: 'https://help.openai.com/en/articles/20001152-what-to-know-about-the-sora-discontinuation',
    retiredOn: '2026-04-26',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'claude-sonnet-4.5',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Retired by Anthropic on 30 November 2026; requests to it fail. Anthropic's recommended replacement is claude-sonnet-5-6.",
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
    retiredOn: '2026-11-30',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'claude-opus-4.1',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Retired by Anthropic on 5 August 2026; requests to it fail. Anthropic's recommended replacement is claude-opus-4-8.",
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
    retiredOn: '2026-08-05',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'claude-opus-4',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Retired by Anthropic on 15 June 2026; requests to it fail. Anthropic's recommended replacement is claude-opus-4-8.",
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
    retiredOn: '2026-06-15',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'claude-sonnet-4',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Retired by Anthropic on 15 June 2026; requests to it fail. Anthropic's recommended replacement is claude-sonnet-5-5.",
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
    retiredOn: '2026-06-15',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'claude-3.7-sonnet',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Retired by Anthropic on 19 February 2026; requests to it fail. Anthropic's recommended replacement is claude-sonnet-5-5.",
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
    retiredOn: '2026-02-19',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'claude-haiku-3.5',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Retired by Anthropic on 19 February 2026; requests to it fail. Anthropic's recommended replacement is claude-haiku-4-5.",
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
    retiredOn: '2026-02-19',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'claude-3-opus',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Retired by Anthropic on 5 January 2026; requests to it fail. Anthropic's recommended replacement is claude-opus-4-8.",
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
    retiredOn: '2026-01-05',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'claude-3.5-sonnet',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Retired by Anthropic on 28 October 2025; requests to it fail. Anthropic's recommended replacement is claude-sonnet-5-5.",
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
    retiredOn: '2025-10-28',
    checkedAt: '2026-12-29',
  },
  ...[
    ['gemini-4-argon', 'gemini-4-carbon', '2026-12-15'],
    ['gemini-omni-1.1-flash', 'gemini-omni-1.2-flash', '2026-12-10'],
    ['gemini-2.5-pro', 'gemini-3.8-flash', '2026-12-01'],
    ['gemini-2.5-flash', 'gemini-3.5-flash-lite', '2026-12-01'],
    ['gemini-3.5-flash', 'gemini-3.6-flash'],
  ].map(([canonicalId, routedTo, routedOn]): ModelLifecycleOverride => ({
    canonicalId, aliases: [], status: 'deprecated', apiAvailable: false,
    routedTo, routedOn,
    notes: canonicalId === 'gemini-4-argon'
      ? 'Existing projects are routed to gemini-4-carbon. New projects cannot call this ID.'
      : `Google routes requests for this ID to ${routedTo}, not to the original model.`,
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/deprecations',
    checkedAt: '2026-12-29',
  })),
  {
    canonicalId: 'imagen-4',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by Google on 17 August 2026; Google's listed replacement is gemini-nano-banana-3.",
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/deprecations',
    retiredOn: '2026-08-17',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'veo-3',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down on the Gemini API by Google on 30 June 2026; Google's listed replacement is gemini-omni-1.2-flash.",
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/deprecations',
    retiredOn: '2026-06-30',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'veo-2',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down on the Gemini API by Google on 30 June 2026; Google's listed replacement is gemini-omni-1.2-flash.",
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/deprecations',
    retiredOn: '2026-06-30',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'gemini-3-pro',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "The gemini-3-pro-preview model was shut down by Google on 9 March 2026.",
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/deprecations',
    retiredOn: '2026-03-09',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'imagen-3',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Shut down by Google on 10 November 2025; Google's listed replacement is gemini-nano-banana-3.",
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/deprecations',
    retiredOn: '2025-11-10',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'muse-spark-1.3-contributor',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Removed by Meta from the Model API and Muse Code pay-as-you-go on 16 December 2026; requests to it fail. Use muse-spark-1.3.",
    sourceUrl: 'https://dev.meta.ai/docs/pricing-rate-limits',
    retiredOn: '2026-12-16',
    checkedAt: '2026-12-29',
  },
  {
    canonicalId: 'muse-spark-1.2-contributor',
    aliases: [],
    status: 'retired',
    apiAvailable: false,
    notes: "Removed by Meta from the Model API and Muse Code pay-as-you-go on 16 December 2026; requests to it fail. Use muse-spark-1.2.",
    sourceUrl: 'https://dev.meta.ai/docs/pricing-rate-limits',
    retiredOn: '2026-12-16',
    checkedAt: '2026-12-29',
  },
];

/** The vendor retirement recorded for a model id or one of its aliases, if any. */
export function getModelLifecycleOverride(id: string): ModelLifecycleOverride | undefined {
  return [...MODEL_LIFECYCLE_OVERRIDES, ...VENDOR_RETIREMENTS]
    .find(override => override.canonicalId === id || (override.aliases as readonly string[]).includes(id));
}

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    colour: '#10a37f',
    website: 'https://openai.com',
    statusUrl: 'https://status.openai.com',
    apiDocsUrl: 'https://platform.openai.com/docs/models',
    description: 'OpenAI builds the GPT and o-series model families.',
    founded: '2015-12-11',
    headquarters: 'San Francisco, CA',
    ceo: 'Sam Altman',
    funding: '$13B+',
    discoveryPrefixes: ['openai'],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    colour: '#d97706',
    website: 'https://anthropic.com',
    statusUrl: 'https://status.claude.com',
    apiDocsUrl: 'https://docs.anthropic.com',
    description: 'Anthropic builds the Claude family with a strong safety and enterprise focus.',
    founded: '2021-01-28',
    headquarters: 'San Francisco, CA',
    ceo: 'Dario Amodei',
    funding: '$7.6B+',
    discoveryPrefixes: ['anthropic'],
  },
  {
    id: 'google',
    name: 'Google',
    colour: '#4285f4',
    website: 'https://deepmind.google',
    statusUrl: 'https://status.cloud.google.com',
    apiDocsUrl: 'https://ai.google.dev/gemini-api/docs/models',
    description: 'Google DeepMind builds Gemini and Gemma.',
    founded: '2010-01-01',
    headquarters: 'London / Mountain View',
    ceo: 'Demis Hassabis',
    funding: 'Alphabet subsidiary',
    discoveryPrefixes: ['google'],
  },
  {
    id: 'xai',
    name: 'xAI',
    colour: '#1da1f2',
    website: 'https://x.ai',
    statusUrl: 'https://status.x.ai',
    apiDocsUrl: 'https://docs.x.ai/developers/models',
    description: 'xAI builds the Grok family.',
    founded: '2023-07-12',
    headquarters: 'Austin, TX',
    ceo: 'Elon Musk',
    funding: '$6B+',
    discoveryPrefixes: ['x-ai'],
  },
  {
    id: 'alibaba',
    name: 'Alibaba',
    colour: '#ff6a00',
    website: 'https://www.alibabacloud.com/solutions/generative-ai',
    apiDocsUrl: 'https://help.aliyun.com/zh/model-studio/model-pricing',
    description: 'Alibaba Cloud builds the Qwen family.',
    founded: '2023-04-01',
    headquarters: 'Hangzhou, China',
    ceo: 'Daniel Zhang',
    funding: 'Alibaba subsidiary',
    discoveryPrefixes: ['qwen', 'aliyun'],
  },
  {
    id: 'bytedance',
    name: 'ByteDance',
    colour: '#2563eb',
    website: 'https://seed.bytedance.com/en/',
    description: 'ByteDance Seed develops the Seedance video and Seedream image model families.',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    colour: '#e040fb',
    website: 'https://www.minimaxi.com',
    apiDocsUrl: 'https://platform.minimaxi.com/docs/api-reference/api-overview',
    description: 'MiniMax builds multimodal and coding-capable frontier models.',
    founded: '2021-12-01',
    headquarters: 'Shanghai, China',
    ceo: 'Yan Junjie',
    funding: '$600M+',
    discoveryPrefixes: ['minimax'],
  },
  {
    id: 'zhipu',
    name: 'Zhipu AI',
    colour: '#00b4d8',
    website: 'https://www.zhipuai.cn',
    apiDocsUrl: 'https://docs.bigmodel.cn/cn/guide/models/text/glm-5',
    description: 'Zhipu AI builds the GLM series.',
    founded: '2019-01-01',
    headquarters: 'Beijing, China',
    ceo: 'Tang Jie',
    funding: '$400M+',
    discoveryPrefixes: ['zhipuai', 'z-ai'],
  },
  {
    id: 'moonshot',
    name: 'Moonshot AI',
    colour: '#f59e0b',
    website: 'https://moonshot.ai',
    apiDocsUrl: 'https://platform.moonshot.ai/docs/pricing/tools.en-US',
    description: 'Moonshot AI builds the Kimi family.',
    founded: '2023-03-01',
    headquarters: 'Beijing, China',
    discoveryPrefixes: ['moonshot', 'moonshotai'],
  },
  {
    id: 'microsoft',
    name: 'Microsoft',
    colour: '#2563eb',
    website: 'https://www.microsoft.com/ai',
    apiDocsUrl: 'https://learn.microsoft.com/azure/ai-foundry/model-inference/concepts/models',
    description: 'Microsoft publishes Phi-family models and hosts third-party frontier models via Azure AI Foundry.',
    discoveryPrefixes: ['microsoft'],
  },
  {
    id: 'nvidia',
    name: 'NVIDIA',
    colour: '#76b900',
    website: 'https://build.nvidia.com',
    apiDocsUrl: 'https://docs.api.nvidia.com',
    description: 'NVIDIA publishes Nemotron and hosted inference APIs for open models.',
    discoveryPrefixes: ['nvidia'],
  },
  {
    id: 'meta',
    name: 'Meta',
    colour: '#0a66ff',
    website: 'https://ai.meta.com/llama',
    description: 'Meta publishes the Llama family of open-weight models.',
    discoveryPrefixes: ['meta-llama', 'meta'],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    colour: '#2563eb',
    website: 'https://deepseek.com',
    statusUrl: 'https://status.deepseek.com',
    apiDocsUrl: 'https://api-docs.deepseek.com',
    description: 'DeepSeek publishes efficient frontier and open-weight reasoning models.',
    discoveryPrefixes: ['deepseek'],
  },
  {
    id: 'mistral',
    name: 'Mistral',
    colour: '#111827',
    website: 'https://mistral.ai',
    statusUrl: 'https://status.mistral.ai',
    apiDocsUrl: 'https://docs.mistral.ai',
    description: 'Mistral builds open and commercial frontier models from Europe.',
    discoveryPrefixes: ['mistralai', 'mistral'],
  },
  {
    id: 'cohere',
    name: 'Cohere',
    colour: '#2563eb',
    website: 'https://cohere.com',
    statusUrl: 'https://status.cohere.com',
    apiDocsUrl: 'https://docs.cohere.com',
    description: 'Cohere builds the Command family and enterprise retrieval models.',
    discoveryPrefixes: ['cohere'],
  },
  {
    id: 'amazon',
    name: 'Amazon',
    colour: '#ff9900',
    website: 'https://aws.amazon.com/bedrock',
    apiDocsUrl: 'https://docs.aws.amazon.com/bedrock',
    description: 'Amazon publishes the Nova family through AWS Bedrock.',
    discoveryPrefixes: ['amazon'],
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    colour: '#0f766e',
    website: 'https://www.perplexity.ai',
    apiDocsUrl: 'https://docs.perplexity.ai',
    description: 'Perplexity ships search-grounded Sonar models and AI answer products.',
    discoveryPrefixes: ['perplexity'],
  },
  {
    id: 'ai21',
    name: 'AI21 Labs',
    colour: '#7c3aed',
    website: 'https://www.ai21.com',
    apiDocsUrl: 'https://docs.ai21.com',
    description: 'AI21 Labs builds the Jamba model family.',
    discoveryPrefixes: ['ai21'],
  },
  {
    id: 'reka',
    name: 'Reka',
    colour: '#ec4899',
    website: 'https://www.reka.ai',
    description: 'Reka builds multimodal foundation models and fast reasoning variants.',
    discoveryPrefixes: ['rekaai', 'reka'],
  },
  {
    id: 'inflection',
    name: 'Inflection',
    colour: '#f97316',
    website: 'https://inflection.ai',
    description: 'Inflection develops conversational and assistant-style language models.',
    discoveryPrefixes: ['inflection'],
  },
  {
    id: '01ai',
    name: '01.AI',
    colour: '#16a34a',
    website: 'https://www.lingyiwanwu.com',
    description: '01.AI builds the Yi family and related multilingual foundation models.',
    discoveryPrefixes: ['01-ai', '01ai'],
  },
];

const BASE_VERIFIED_MODEL_CATALOG: CatalogModelEntry[] = [
  {
    id: 'gpt-5.4',
    name: 'GPT-5.4',
    providerId: 'openai',
    released: '2026-03-05',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Official GPT-5.4 API model; superseded as the current flagship by GPT-5.6.',
    status: 'active',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-5.4',
    openRouterIds: ['openai/gpt-5.4'],
    aliases: ['gpt 5.4'],
    frontier: {
      requiredAsOf: '2026-03-05',
    },
    officialPricing: {
      inputPrice: 2.5,
      outputPrice: 15,
      source: 'OpenAI (official)',
      sourceUrl: 'https://developers.openai.com/api/docs/models/gpt-5.4',
    },
  },
  {
    id: 'gpt-5.4-pro',
    name: 'GPT-5.4 Pro',
    providerId: 'openai',
    released: '2026-03-05',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Premium GPT-5.4 tier.',
    status: 'active',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-5.4-pro',
    openRouterIds: ['openai/gpt-5.4-pro'],
    officialPricing: {
      inputPrice: 30,
      outputPrice: 180,
      source: 'OpenAI (official)',
      sourceUrl: 'https://developers.openai.com/api/docs/models/gpt-5.4-pro',
    },
  },
  {
    id: 'gpt-5.4-mini',
    name: 'GPT-5.4 Mini',
    providerId: 'openai',
    released: '2026-03-17',
    contextWindow: 400_000,
    maxOutput: 32_768,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Smaller GPT-5.4 tier.',
    status: 'active',
    officialUrl: 'https://openai.com/index/introducing-gpt-5-4-mini-and-nano/',
    openRouterIds: ['openai/gpt-5.4-mini'],
    officialPricing: {
      inputPrice: 0.75,
      outputPrice: 4.5,
      source: 'OpenAI (official)',
      sourceUrl: 'https://openai.com/index/introducing-gpt-5-4-mini-and-nano/',
    },
  },
  {
    id: 'gpt-5.4-nano',
    name: 'GPT-5.4 Nano',
    providerId: 'openai',
    released: '2026-03-17',
    contextWindow: 400_000,
    maxOutput: 32_768,
    modality: 'text',
    apiAvailable: true,
    notes: 'Fastest and cheapest GPT-5.4 tier.',
    status: 'active',
    officialUrl: 'https://openai.com/index/introducing-gpt-5-4-mini-and-nano/',
    openRouterIds: ['openai/gpt-5.4-nano'],
    officialPricing: {
      inputPrice: 0.2,
      outputPrice: 1.25,
      source: 'OpenAI (official)',
      sourceUrl: 'https://openai.com/index/introducing-gpt-5-4-mini-and-nano/',
    },
  },
  {
    id: 'gpt-5.5',
    name: 'GPT-5.5',
    providerId: 'openai',
    released: '2026-04-23',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Official GPT-5.5 API model.',
    status: 'active',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-5.5',
    openRouterIds: ['openai/gpt-5.5'],
    aliases: ['gpt 5.5'],
    officialPricing: {
      inputPrice: 5,
      outputPrice: 30,
      cachedInputPrice: 0.5,
      source: 'OpenAI (official)',
      sourceUrl: 'https://developers.openai.com/api/docs/models/gpt-5.5',
    },
  },
  {
    id: 'gpt-5.5-pro',
    name: 'GPT-5.5 Pro',
    providerId: 'openai',
    released: '2026-04-23',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Official premium GPT-5.5 tier.',
    status: 'active',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-5.5-pro',
    openRouterIds: ['openai/gpt-5.5-pro'],
    officialPricing: {
      inputPrice: 30,
      outputPrice: 180,
      source: 'OpenAI (official)',
      sourceUrl: 'https://developers.openai.com/api/docs/models/gpt-5.5-pro',
    },
  },
  {
    id: 'gpt-5.6-sol',
    name: 'GPT-5.6 Sol',
    providerId: 'openai',
    released: '2026-07-09',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Current frontier GPT-5.6 model; the gpt-5.6 alias routes to Sol.',
    status: 'active',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-5.6-sol',
    openRouterIds: ['openai/gpt-5.6-sol'],
    aliases: ['gpt-5.6', 'gpt 5.6', 'gpt 5.6 sol'],
    frontier: {
      requiredAsOf: '2026-07-09',
      aliases: ['gpt-5.6-sol', 'gpt-5.6', 'gpt 5.6 sol'],
    },
    officialPricing: {
      inputPrice: 5,
      outputPrice: 30,
      cachedInputPrice: 0.5,
      source: 'OpenAI (official)',
      sourceUrl: 'https://developers.openai.com/api/docs/models/gpt-5.6-sol',
    },
  },
  {
    id: 'gpt-5.6-terra',
    name: 'GPT-5.6 Terra',
    providerId: 'openai',
    released: '2026-07-09',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Balanced GPT-5.6 tier for complex professional work.',
    status: 'active',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-5.6-terra',
    openRouterIds: ['openai/gpt-5.6-terra'],
    aliases: ['gpt 5.6 terra'],
    officialPricing: {
      inputPrice: 2.5,
      outputPrice: 15,
      cachedInputPrice: 0.25,
      source: 'OpenAI (official)',
      sourceUrl: 'https://developers.openai.com/api/docs/models/gpt-5.6-terra',
    },
  },
  {
    id: 'gpt-5.6-luna',
    name: 'GPT-5.6 Luna',
    providerId: 'openai',
    released: '2026-07-09',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Fast, cost-efficient GPT-5.6 tier.',
    status: 'active',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-5.6-luna',
    openRouterIds: ['openai/gpt-5.6-luna'],
    aliases: ['gpt 5.6 luna'],
    officialPricing: {
      inputPrice: 1,
      outputPrice: 6,
      cachedInputPrice: 0.1,
      source: 'OpenAI (official)',
      sourceUrl: 'https://developers.openai.com/api/docs/models/gpt-5.6-luna',
    },
  },
  {
    id: 'claude-opus-5',
    name: 'Claude Opus 5',
    providerId: 'anthropic',
    released: '2026-07-24',
    // Vendor specs: https://platform.claude.com/docs/en/models/overview
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Current generally available Opus model. Some safeguarded requests can fall back to Opus 4.8.',
    status: 'active',
    officialUrl: 'https://www.anthropic.com/news/claude-opus-5',
    openRouterIds: ['anthropic/claude-opus-5'],
    aliases: ['claude opus 5', 'opus 5'],
    frontier: {
      requiredAsOf: '2026-07-24',
    },
    officialPricing: {
      inputPrice: 5,
      outputPrice: 25,
      source: 'Anthropic (official)',
      sourceUrl: 'https://www.anthropic.com/news/claude-opus-5',
    },
  },
  {
    id: 'claude-opus-5-fast',
    name: 'Claude Opus 5 Fast',
    providerId: 'anthropic',
    released: '2026-07-24',
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Official faster Opus 5 mode, priced at twice the base token rate.',
    status: 'active',
    officialUrl: 'https://www.anthropic.com/news/claude-opus-5',
    openRouterIds: ['anthropic/claude-opus-5-fast'],
    aliases: ['claude opus 5 fast', 'opus 5 fast'],
    officialPricing: {
      inputPrice: 10,
      outputPrice: 50,
      source: 'Anthropic (official)',
      sourceUrl: 'https://www.anthropic.com/news/claude-opus-5',
    },
  },
  {
    id: 'claude-fable-5',
    name: 'Claude Fable 5',
    providerId: 'anthropic',
    released: '2026-06-09',
    // Vendor specs: https://platform.claude.com/docs/en/models/overview
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Generally available Mythos-class model. Safeguarded topics can fall back to Opus 4.8 or Opus 5.',
    status: 'active',
    officialUrl: 'https://www.anthropic.com/news/claude-fable-5-mythos-5',
    openRouterIds: ['anthropic/claude-fable-5'],
    aliases: ['claude fable 5', 'fable 5'],
    frontier: {
      requiredAsOf: '2026-07-01',
    },
    officialPricing: {
      inputPrice: 10,
      outputPrice: 50,
      source: 'Anthropic (official)',
      sourceUrl: 'https://www.anthropic.com/news/claude-fable-5-mythos-5',
    },
  },
  {
    id: 'claude-sonnet-5',
    name: 'Claude Sonnet 5',
    providerId: 'anthropic',
    released: '2026-06-30',
    // Vendor specs: https://platform.claude.com/docs/en/models/overview
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Generally available Sonnet model. Introductory pricing applies through 31 August 2026.',
    status: 'active',
    officialUrl: 'https://www.anthropic.com/news/claude-sonnet-5',
    openRouterIds: ['anthropic/claude-sonnet-5'],
    aliases: ['claude sonnet 5', 'sonnet 5'],
    frontier: {
      requiredAsOf: '2026-06-30',
    },
    officialPricing: {
      inputPrice: 2,
      outputPrice: 10,
      source: 'Anthropic (official, introductory through 2026-08-31)',
      sourceUrl: 'https://www.anthropic.com/news/claude-sonnet-5',
    },
  },
  {
    id: 'claude-opus-4.8',
    name: 'Claude Opus 4.8',
    providerId: 'anthropic',
    released: '2026-05-28',
    // Vendor specs: https://platform.claude.com/docs/en/models/overview
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Official Opus release retained for comparisons and fallback-routing context.',
    status: 'active',
    officialUrl: 'https://www.anthropic.com/news/claude-opus-4-8',
    openRouterIds: ['anthropic/claude-opus-4.8'],
    aliases: ['claude opus 4.8', 'opus 4.8'],
    officialPricing: {
      inputPrice: 5,
      outputPrice: 25,
      source: 'Anthropic (official)',
      sourceUrl: 'https://www.anthropic.com/news/claude-opus-4-8',
    },
  },
  {
    id: 'claude-opus-4.8-fast',
    name: 'Claude Opus 4.8 Fast',
    providerId: 'anthropic',
    released: '2026-05-28',
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Official faster Opus 4.8 mode.',
    status: 'active',
    officialUrl: 'https://www.anthropic.com/news/claude-opus-4-8',
    openRouterIds: ['anthropic/claude-opus-4.8-fast'],
    aliases: ['claude opus 4.8 fast', 'opus 4.8 fast'],
    officialPricing: {
      inputPrice: 10,
      outputPrice: 50,
      source: 'Anthropic (official)',
      sourceUrl: 'https://www.anthropic.com/news/claude-opus-4-8',
    },
  },
  {
    id: 'claude-opus-4.7',
    name: 'Claude Opus 4.7',
    providerId: 'anthropic',
    released: '2026-04-16',
    // Vendor specs: https://platform.claude.com/docs/en/models/overview
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Official generally available Opus release retained for historical comparisons.',
    status: 'active',
    officialUrl: 'https://www.anthropic.com/news/claude-opus-4-7',
    openRouterIds: ['anthropic/claude-opus-4.7'],
    aliases: ['claude opus 4.7', 'opus 4.7'],
    officialPricing: {
      inputPrice: 5,
      outputPrice: 25,
      source: 'Anthropic (official)',
      sourceUrl: 'https://www.anthropic.com/news/claude-opus-4-7',
    },
  },
  {
    id: 'claude-opus-4.6',
    name: 'Claude Opus 4.6',
    providerId: 'anthropic',
    released: '2026-02-05',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Official Opus release retained for historical comparisons.',
    status: 'active',
    officialUrl: 'https://www.anthropic.com/news/claude-opus-4-6',
    openRouterIds: ['anthropic/claude-opus-4.6'],
    frontier: {
      requiredAsOf: '2026-04-06',
    },
    officialPricing: {
      inputPrice: 5,
      outputPrice: 25,
      source: 'Anthropic (official)',
      sourceUrl: 'https://www.anthropic.com/news/claude-opus-4-6',
    },
  },
  {
    id: 'claude-sonnet-4.6',
    name: 'Claude Sonnet 4.6',
    providerId: 'anthropic',
    released: '2026-02-17',
    contextWindow: 200_000,
    maxOutput: 128_000,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Anthropic balanced frontier model.',
    status: 'active',
    officialUrl: 'https://www-cdn.anthropic.com/78073f739564e986ff3e28522761a7a0b4484f84.pdf',
    openRouterIds: ['anthropic/claude-sonnet-4.6'],
    frontier: {
      requiredAsOf: '2026-04-06',
    },
    officialPricing: {
      inputPrice: 3,
      outputPrice: 15,
      source: 'Anthropic (official)',
      sourceUrl: 'https://www.anthropic.com/pricing',
    },
  },
  {
    id: 'claude-mythos-preview',
    name: 'Claude Mythos Preview',
    providerId: 'anthropic',
    released: '2026-04-07',
    modality: 'text',
    apiAvailable: false,
    notes: 'Limited-access Anthropic frontier preview launched with Project Glasswing for defensive cybersecurity work.',
    status: 'preview',
    officialUrl: 'https://www.anthropic.com/glasswing',
    aliases: ['claude mythos', 'mythos preview', 'mythos'],
  },
  {
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    providerId: 'google',
    released: '2026-07-21',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    modality: 'text,vision,audio',
    apiAvailable: true,
    notes: 'Current generally available Gemini Flash model.',
    status: 'active',
    officialUrl: 'https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash',
    openRouterIds: ['google/gemini-3.6-flash'],
    aliases: ['gemini 3.6 flash'],
    frontier: {
      requiredAsOf: '2026-07-21',
    },
    officialPricing: {
      inputPrice: 1.5,
      outputPrice: 7.5,
      source: 'Google AI (official)',
      sourceUrl: 'https://ai.google.dev/gemini-api/docs/latest-model',
    },
  },
  {
    id: 'gemini-3.5-flash',
    name: 'Gemini 3.5 Flash',
    providerId: 'google',
    released: '2026-05-19',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    modality: 'text,vision,audio',
    apiAvailable: true,
    notes: 'Generally available Gemini Flash model retained for comparisons.',
    status: 'active',
    officialUrl: 'https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.5',
    openRouterIds: ['google/gemini-3.5-flash'],
    aliases: ['gemini 3.5 flash'],
    officialPricing: {
      inputPrice: 1.5,
      outputPrice: 9,
      source: 'Google AI (official)',
      sourceUrl: 'https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.5',
    },
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    providerId: 'google',
    released: '2026-07-21',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    modality: 'text,vision,audio',
    apiAvailable: true,
    notes: 'Current generally available low-cost Gemini Flash-Lite model.',
    status: 'active',
    officialUrl: 'https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite',
    openRouterIds: ['google/gemini-3.5-flash-lite'],
    aliases: ['gemini 3.5 flash lite', 'gemini 3.5 flash-lite'],
    officialPricing: {
      inputPrice: 0.3,
      outputPrice: 2.5,
      source: 'Google AI (official)',
      sourceUrl: 'https://ai.google.dev/gemini-api/docs/latest-model',
    },
  },
  {
    id: 'gemini-3.1-pro',
    name: 'Gemini 3.1 Pro',
    providerId: 'google',
    released: '2026-02-19',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    modality: 'text,vision,audio',
    apiAvailable: true,
    notes: 'Current Gemini 3.1 Pro preview line.',
    status: 'tracking',
    officialUrl: 'https://ai.google.dev/gemini-api/docs/changelog',
    openRouterIds: [
      'google/gemini-3.1-pro-preview',
      'google/gemini-3.1-pro-preview-customtools',
      'google/gemini-3.1-pro',
    ],
    aliases: ['gemini-3.1-pro-preview', 'gemini 3.1 pro preview'],
    frontier: {
      requiredAsOf: '2026-04-06',
      aliases: ['gemini-3.1-pro', 'gemini-3.1-pro-preview', 'gemini 3.1 pro'],
    },
  },
  {
    id: 'gemini-3-flash',
    name: 'Gemini 3 Flash',
    providerId: 'google',
    released: '2025-12-17',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    modality: 'text,vision,audio',
    apiAvailable: true,
    notes: 'Fast Gemini 3 series model.',
    status: 'tracking',
    officialUrl: 'https://ai.google.dev/gemini-api/docs/changelog',
    openRouterIds: ['google/gemini-3-flash-preview'],
  },
  {
    id: 'gemma-4',
    name: 'Gemma 4',
    providerId: 'google',
    released: '2026-04-02',
    contextWindow: 131_072,
    maxOutput: 16_384,
    modality: 'text',
    apiAvailable: false,
    openSource: true,
    notes: 'Open-weight Gemma 4 family anchor for local/open-source coverage.',
    status: 'tracking',
    officialUrl: 'https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/',
    openRouterIds: ['google/gemma-4-31b-it', 'google/gemma-4-26b-a4b-it'],
    aliases: ['gemma 4', 'gemma-4-27b', 'gemma-4-12b', 'gemma-4-e4b', 'gemma-4-e2b'],
    frontier: {
      requiredAsOf: '2026-04-06',
    },
  },
  {
    id: 'grok-4.20',
    name: 'Grok 4.20',
    providerId: 'xai',
    released: '2026-03-31',
    contextWindow: 2_000_000,
    maxOutput: 32_768,
    modality: 'text',
    apiAvailable: true,
    notes: 'xAI flagship model.',
    status: 'tracking',
    officialUrl: 'https://docs.x.ai/developers/models',
    openRouterIds: ['x-ai/grok-4.20', 'x-ai/grok-4.20-beta'],
    aliases: ['grok 4.20'],
    frontier: {
      requiredAsOf: '2026-04-06',
    },
  },
  {
    id: 'grok-4.20-multi-agent',
    name: 'Grok 4.20 Multi-Agent',
    providerId: 'xai',
    released: '2026-03-31',
    contextWindow: 2_000_000,
    maxOutput: 32_768,
    modality: 'text',
    apiAvailable: true,
    notes: 'xAI multi-agent Grok variant.',
    status: 'tracking',
    officialUrl: 'https://docs.x.ai/developers/models',
    openRouterIds: ['x-ai/grok-4.20-multi-agent', 'x-ai/grok-4.20-multi-agent-beta'],
  },
  {
    id: 'qwen3.6-plus',
    name: 'Qwen 3.6 Plus',
    providerId: 'alibaba',
    released: '2026-04-02',
    contextWindow: 1_000_000,
    maxOutput: 65_536,
    modality: 'text,vision',
    apiAvailable: true,
    notes: 'Latest Qwen Plus line in Model Studio pricing.',
    status: 'tracking',
    officialUrl: 'https://help.aliyun.com/zh/model-studio/model-pricing',
    openRouterIds: ['qwen/qwen3.6-plus'],
    aliases: ['qwen 3.6 plus', 'qwen3.6plus'],
    frontier: {
      requiredAsOf: '2026-04-06',
    },
  },
  {
    id: 'minimax-m2.7',
    name: 'MiniMax M2.7',
    providerId: 'minimax',
    released: '2026-03-18',
    contextWindow: 204_800,
    maxOutput: 32_768,
    modality: 'text',
    apiAvailable: true,
    notes: 'Current MiniMax flagship family line.',
    status: 'tracking',
    officialUrl: 'https://platform.minimaxi.com/docs/api-reference/api-overview',
    openRouterIds: ['minimax/minimax-m2.7'],
    aliases: ['minimax m2.7', 'm2.7'],
    frontier: {
      requiredAsOf: '2026-04-06',
    },
  },
  {
    id: 'glm-5',
    name: 'GLM-5',
    providerId: 'zhipu',
    released: '2026-02-12',
    contextWindow: 128_000,
    maxOutput: 16_384,
    modality: 'text',
    apiAvailable: true,
    notes: 'Zhipu flagship GLM 5 line.',
    status: 'tracking',
    officialUrl: 'https://docs.bigmodel.cn/cn/guide/models/text/glm-5',
    openRouterIds: ['z-ai/glm-5'],
    aliases: ['glm 5'],
    frontier: {
      requiredAsOf: '2026-04-06',
    },
  },
  {
    id: 'glm-5-turbo',
    name: 'GLM-5 Turbo',
    providerId: 'zhipu',
    released: '2026-03-15',
    contextWindow: 128_000,
    maxOutput: 16_384,
    modality: 'text',
    apiAvailable: true,
    notes: 'Lower-cost GLM 5 line.',
    status: 'tracking',
    officialUrl: 'https://docs.bigmodel.cn/cn/update/new-releases',
    openRouterIds: ['z-ai/glm-5-turbo'],
    aliases: ['glm 5 turbo'],
    frontier: {
      requiredAsOf: '2026-04-06',
      aliases: ['glm-5', 'glm 5', 'glm-5-turbo'],
    },
  },
  {
    id: 'kimi-k2.5',
    name: 'Kimi K2.5',
    providerId: 'moonshot',
    released: '2026-03-28',
    contextWindow: 128_000,
    maxOutput: 16_384,
    modality: 'text',
    apiAvailable: true,
    notes: 'Current Kimi family line in Moonshot platform docs.',
    status: 'tracking',
    officialUrl: 'https://platform.moonshot.ai/docs/pricing/tools.en-US',
    openRouterIds: ['moonshotai/kimi-k2.5', 'moonshotai/kimi-k2'],
    aliases: ['kimi k2.5', 'kimi-k2', 'kimi k2'],
    frontier: {
      requiredAsOf: '2026-04-06',
    },
  },

  /*
   * Hub #614 part 2 (12 Nov 2026): releases that were discovery-only, each
   * checked first-hand on the maker's own page. A field is set only when that
   * page states it; omitted specs must not inherit discovery values. Prices are set
   * only where the maker quotes an exact, single global price.
   */
  {
    id: 'gemini-4-argon',
    name: 'Gemini 4 Argon',
    providerId: 'google',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    apiAvailable: true,
    status: 'active',
    notes: 'Stable. Google lists $4/$20 per million tokens, $0.20 cached input (hub #1535). Default synchronous output is 65,536; long decode allows up to 1,048,576.',
    officialUrl: 'https://ai.google.dev/gemini-api/docs/models/gemini-4-argon',
    openRouterIds: ['google/gemini-4-argon'],
    officialPricing: {
      inputPrice: 4,
      outputPrice: 20,
      cachedInputPrice: 0.2,
      source: 'Google AI (official)',
      sourceUrl: 'https://ai.google.dev/gemini-api/docs/pricing#gemini-4-argon',
    },
  },
  {
    id: 'muse-ember',
    name: 'Muse Ember',
    providerId: 'meta',
    released: '2026-11-09',
    apiAvailable: true,
    status: 'active',
    notes: 'Meta API id muse-ember-1.0. Requests over 200K input tokens are billed at $0.30/$1.50 per million.',
    officialUrl: 'https://research.meta.ai/blog/muse-ember',
    openRouterIds: ['meta/muse-ember'],
    pricingConditions: 'Tiered by input length: up to 200K tokens is $0.10 input, $0.50 output and $0.004 cached input per million; above 200K is $0.30 input and $1.50 output per million. No global scalar price.',
  },
  {
    id: 'muse-wonder',
    name: 'Muse Wonder',
    providerId: 'meta',
    released: '2026-10-12',
    contextWindow: 1_048_576,
    apiAvailable: true,
    status: 'preview',
    notes: 'Meta API id muse-wonder-1.0.',
    officialUrl: 'https://research.meta.ai/blog/muse-wonder',
    openRouterIds: ['meta/muse-wonder'],
    officialPricing: {
      inputPrice: 4,
      outputPrice: 20,
      cachedInputPrice: 0.2,
      source: 'Meta (official)',
      sourceUrl: 'https://dev.meta.ai/docs/pricing-rate-limits',
    },
  },
  ...([
    ['muse-spark-1.3', 'Muse Spark 1.3', '2026-09-02', 'https://research.meta.ai/blog/introducing-muse-spark-1-3'],
    ['muse-spark-1.2', 'Muse Spark 1.2', '2026-08-05', 'https://research.meta.ai/blog/introducing-muse-code-and-muse-spark-1-2'],
    ['muse-spark-1.1', 'Muse Spark 1.1', '2026-07-09', 'https://ai.meta.com/blog/introducing-muse-spark-meta-model-api/'],
  ] as const).map(([id, name, released, officialUrl]): CatalogModelEntry => ({
    id,
    name,
    providerId: 'meta',
    released,
    contextWindow: 1_048_576,
    apiAvailable: true,
    status: 'tracking',
    notes: 'Vendor lifecycle status unverified; Meta gives no model lifecycle label. See field review.',
    officialUrl,
    openRouterIds: [`meta/${id}`],
    officialPricing: {
      inputPrice: 1.25,
      outputPrice: 4.25,
      cachedInputPrice: 0.15,
      source: 'Meta (official, standard mode)',
      sourceUrl: 'https://dev.meta.ai/docs/pricing-rate-limits',
    },
  })),
  ...([
    ['glm-5.3-flashx', 'GLM 5.3 FlashX', 'z-ai/glm-5.3-flashx'],
    ['glm-5.3-flashx-legal', 'GLM 5.3 FlashX Legal', 'z-ai/glm-5.3-flashx-legal'],
  ] as const).map(([id, name, openRouterId]): CatalogModelEntry => ({
    id,
    name,
    providerId: 'zhipu',
    apiAvailable: true,
    status: 'active',
    officialUrl: 'https://docs.z.ai/guides/vlm/glm-5.3-flash',
    openRouterIds: [openRouterId],
    officialPricing: {
      inputPrice: 0.37,
      outputPrice: 1.25,
      cachedInputPrice: 0.075,
      source: 'Z.ai (official)',
      sourceUrl: 'https://docs.z.ai/guides/overview/pricing',
    },
  })),
  {
    id: 'mistral-large-4-0',
    name: 'Mistral Large 4',
    providerId: 'mistral',
    openSource: true,
    apiAvailable: true,
    status: 'active',
    notes: 'Open weights under the Mistral Ecosystem open-weight licence. API id mistral-large-4.',
    officialUrl: 'https://docs.mistral.ai/models/mistral-large-4-0',
    openRouterIds: ['mistralai/mistral-large-4-0'],
    officialPricing: {
      inputPrice: 0.7,
      outputPrice: 2.1,
      cachedInputPrice: 0.07,
      source: 'Mistral (official)',
      sourceUrl: 'https://docs.mistral.ai/models/mistral-large-4-0',
    },
  },
  {
    id: 'nemotron-3.5-super-vl',
    name: 'Nemotron 3.5 Super VL',
    providerId: 'nvidia',
    released: '2026-10-15',
    openSource: true,
    status: 'active',
    notes: 'Open 120-billion-parameter model. NVIDIA publishes no API price or API availability guarantee; API availability is unverified.',
    officialUrl: 'https://blogs.nvidia.com/blog/nemotron-3-5-super-vl/',
    openRouterIds: ['nvidia/nemotron-3.5-super-vl'],
  },
  {
    id: 'qwen3.8-omni-flash',
    name: 'Qwen3.8 Omni Flash',
    providerId: 'alibaba',
    maxOutput: 131_072,
    apiAvailable: true,
    status: 'active',
    notes: 'Alibaba Cloud Model Studio. Official prices vary by region, so no single official price is set.',
    officialUrl: 'https://www.alibabacloud.com/help/en/model-studio/qwen3-8-omni-flash',
    openRouterIds: ['qwen/qwen3.8-omni-flash'],
  },
  {
    id: 'qwen3.8-flash',
    name: 'Qwen3.8 Flash',
    providerId: 'alibaba',
    apiAvailable: true,
    status: 'active',
    notes: 'Alibaba Cloud Model Studio. Official prices vary by region, so no single official price is set.',
    officialUrl: 'https://www.alibabacloud.com/help/en/model-studio/qwen3-8-flash',
    openRouterIds: ['qwen/qwen3.8-flash'],
  },
];

export const VERIFIED_MODEL_CATALOG: CatalogModelEntry[] = [
  ...BASE_VERIFIED_MODEL_CATALOG.filter(model => !MODEL_FIELD_REVIEWS.some(review => review.id === model.id)),
  ...getReviewedCatalogEntries(),
];

const EXTRA_PROVIDER_PREFIX_MAP: Record<string, string> = {
  'meta-llama': 'meta',
  'deepseek': 'deepseek',
  'mistralai': 'mistral',
  'cohere': 'cohere',
  'perplexity': 'perplexity',
  'ai21': 'ai21',
  'amazon': 'amazon',
  'microsoft': 'microsoft',
  'nvidia': 'nvidia',
  'inflection': 'inflection',
  'rekaai': 'reka',
  '01-ai': '01ai',
};

export const PROVIDER_PREFIX_MAP: Record<string, string> = {
  ...EXTRA_PROVIDER_PREFIX_MAP,
  ...Object.fromEntries(
    PROVIDER_CATALOG.flatMap((provider) => (
      provider.discoveryPrefixes?.map((prefix) => [prefix, provider.id] as const) ?? []
    )),
  ),
};

function normaliseSegment(value: string): string {
  return value
    .toLowerCase()
    .replace(/[:@].*$/g, '')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/(^-|-$)/g, '');
}

export function deriveModelIdFromOpenRouterId(openRouterId: string): string {
  const [, rawModel = openRouterId] = openRouterId.split('/');
  return normaliseSegment(rawModel)
    .replace(/-preview(?:-[a-z0-9]+)?$/g, '')
    .replace(/-beta$/g, '')
    .replace(/-latest$/g, '')
    .replace(/-customtools$/g, '')
    .replace(/-thinking$/g, '')
    .replace(/-multi-agent$/g, '-multi-agent')
    .replace(/-\d{4}-\d{2}-\d{2}$/g, '');
}

export function getOpenRouterModelMap(): Record<string, string> {
  const explicitEntries = VERIFIED_MODEL_CATALOG.flatMap((model) => (
    model.openRouterIds?.map((openRouterId) => [openRouterId, model.id] as const) ?? []
  ));
  return Object.fromEntries(explicitEntries);
}

export function getWatchedProviderPrefixes(): Set<string> {
  return new Set(Object.keys(PROVIDER_PREFIX_MAP));
}

export function getCatalogProvidersById(): Map<string, ProviderCatalogEntry> {
  return new Map(PROVIDER_CATALOG.map((provider) => [provider.id, provider]));
}

export function getCatalogModelsById(): Map<string, CatalogModelEntry> {
  return new Map(VERIFIED_MODEL_CATALOG.map((model) => [model.id, model]));
}

export function findCatalogModelByAlias(candidate: string): CatalogModelEntry | null {
  const normalised = normaliseSegment(candidate).replace(/-/g, '');
  return VERIFIED_MODEL_CATALOG.find((model) => {
    const candidates = [
      model.id,
      model.name,
      ...(model.aliases ?? []),
      ...(model.openRouterIds ?? []),
    ].flatMap((value) => value.includes('/') ? [value, value.split('/')[1]] : [value]);
    return candidates.some((value) => normaliseSegment(value).replace(/-/g, '') === normalised);
  }) ?? null;
}

export function getFrontierRequirements(): FrontierModelRequirement[] {
  return VERIFIED_MODEL_CATALOG
    .filter((model) => model.frontier)
    .map((model) => ({
      name: model.name,
      providerHints: model.frontier?.providerHints ?? [model.providerId],
      aliases: model.frontier?.aliases ?? [model.id, model.name],
      sourceUrl: model.officialUrl,
      requiredAsOf: model.frontier?.requiredAsOf ?? new Date().toISOString().slice(0, 10),
    }));
}

export function getOfficialPricingCatalog(): CatalogModelEntry[] {
  return VERIFIED_MODEL_CATALOG.filter((model) => model.officialPricing);
}
