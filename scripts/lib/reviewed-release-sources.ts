import type { LabUpdate } from './official-release-sources';

// Dated first-party launch records checked against the actual model. Explicit
// IDs let a joint announcement confirm both models without substring matching.
const announcements: Array<LabUpdate & { ids: string[] }> = [
  {
    ids: ['claude-opus-5.6', 'claude-sonnet-5.6'],
    title: 'Introducing Claude Opus 5.6 and Claude Sonnet 5.6',
    date: '2026-12-21',
    url: 'https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6',
  },
  {
    ids: ['gpt-6.2-cyber'],
    title: 'Introducing GPT-6.2 Cyber and cyber-critical models in Daybreak',
    date: '2026-12-21',
    url: 'https://openai.com/index/introducing-gpt-6-2-cyber/',
  },
  {
    ids: ['gemini-helium'],
    title: 'Introducing Gemini Helium',
    date: '2026-12-18',
    url: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-helium/',
  },
  {
    ids: ['muse-glimmer-1.5'],
    title: 'Muse Glimmer 1.5: Pushing the Frontier of Local Agentic Models',
    date: '2026-12-18',
    url: 'https://research.meta.ai/blog/muse-glimmer-1-5',
  },
  {
    ids: ['mistral-5-flash', 'mistral-5-nano'],
    title: 'Mistral 5. Nano and Flash',
    date: '2026-12-17',
    url: 'https://mistral.ai/news/mistral-5/',
  },
  {
    ids: ['qwen4-35b-a3b'], title: 'Qwen4-35B-A3B is now available', date: '2026-12-04',
    url: 'https://github.com/QwenLM/Qwen4',
  },
  {
    ids: ['minimax-m4'], title: 'MiniMax M4 model release notes', date: '2026-12-03',
    url: 'https://platform.minimax.io/docs/release-notes/models',
  },
  {
    ids: ['ergo-1.0'], title: 'Amazon Ergo-1.0 is now available', date: '2026-12-01',
    url: 'https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html',
  },
  {
    ids: ['glm-5.4'], title: 'GLM-5.4: Toward Generalized Coding with Our First Loop Transformer', date: '2026-11-23',
    url: 'https://z.ai/blog/glm-5.4',
  },
  {
    ids: ['gemini-4-neon'], title: 'Introducing Gemini 4 Neon', date: '2026-11-18',
    url: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/',
  },
  {
    ids: ['gpt-6.2-astra', 'gpt-6.2-sol'], title: 'Introducing GPT-6.2 Astra and Sol', date: '2026-11-17',
    url: 'https://openai.com/index/introducing-gpt-6-2-astra-sol/',
  },
  {
    ids: ['qwen4-max'], title: 'Alibaba unveils Qwen4-Max', date: '2026-11-16',
    url: 'https://data.alibabagroup.com/ecms-files/1532295521/cecc5998-4c9c-4267-9e18-dafbfe2aa10f/%5BPress%20Release%5D%20Alibaba%20Unveils%20Qwen4-Max.pdf',
  },
  {
    ids: ['gemini-4-hydrogen'], title: 'Introducing Gemini 4 Hydrogen', date: '2026-11-12',
    url: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-hydrogen/',
  },
  {
    ids: ['gemini-4-carbon'], title: 'Gemini 4 Carbon is now available', date: '2026-11-10',
    url: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-4-carbon-now-available/',
  },
  {
    ids: ['claude-fable-5.2', 'claude-mythos-5.2'], title: 'Claude Fable 5.2 and Mythos 5.2', date: '2026-11-09',
    url: 'https://www.anthropic.com/claude-fable-and-mythos-5-2',
  },
  {
    ids: ['gemini-omni-1.2-flash'], title: 'Introducing Gemini Omni 1.2 Flash', date: '2026-11-05',
    url: 'https://blog.google/innovation-and-ai/technology/developers-tools/introducing-gemini-omni-1-2-flash/',
  },
];

export const reviewedReleaseSources = new Map(
  announcements.flatMap(({ ids, ...source }) => ids.map(id => [id, source] as const)),
);

// First-party lab posts reviewed alongside the launch backfill.
export const reviewedLabUpdates: LabUpdate[] = [
  {
    title: 'MiniMax publishes Finance Last Exam', date: '2026-12-05',
    url: 'https://www.minimax.io/blog/finance-last-exam',
  },
  {
    title: 'MiniMax introduces M4', date: '2026-12-04',
    url: 'https://www.minimax.io/blog/m4',
  },
  {
    title: 'Bringing dots to more people in ChatGPT', date: '2026-12-02',
    url: 'https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/',
  },
  {
    title: 'OpenAI and Salesforce expand their partnership', date: '2026-12-02',
    url: 'https://openai.com/index/expanding-our-salesforce-partnership/',
  },
  {
    title: 'Google’s November AI updates', date: '2026-12-03',
    url: 'https://blog.google/innovation-and-ai/technology/ai/google-ai-updates-november-2026/',
  },
];
