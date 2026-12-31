export interface GuideEntry {
  slug: string;
  title: string;
  description: string;
  category: 'Beginner' | 'Intermediate' | 'Practical' | 'Advanced';
  readTime: string;
}

/** Every page under /guides/. The guides index and site search both read this list. */
export const guides: GuideEntry[] = [
  { slug: 'prompting-basics', title: 'Prompting Basics: How to Talk to AI', description: 'How to write prompts that work. No technical background needed, just clear thinking and a few simple techniques.', category: 'Beginner', readTime: '8 min read' },
  { slug: 'choosing-an-ai-model', title: 'How to Choose the Right AI Model', description: 'ChatGPT, Claude or Gemini? How to match an assistant to your work, and when a free plan is enough.', category: 'Beginner', readTime: '9 min read' },
  { slug: 'reading-hub-tables', title: 'How to Read Our Tables', description: 'What each column means, how old a number is, and what a blank cell tells you.', category: 'Beginner', readTime: '3 min read' },
  { slug: 'understanding-ai-pricing', title: 'Understanding AI Pricing', description: 'What tokens are, why input and output are priced separately, and how to estimate what a job will cost.', category: 'Beginner', readTime: '7 min read' },
  { slug: 'advanced-prompting', title: 'Advanced Prompting Techniques', description: 'Chain-of-thought, few-shot learning, role prompting and more, for when the basics are not enough.', category: 'Intermediate', readTime: '12 min read' },
  { slug: 'ai-for-writing', title: 'Using AI for Writing & Content Creation', description: 'From blog posts to emails to fiction: how to use AI as a writing partner without losing your voice.', category: 'Practical', readTime: '10 min read' },
  { slug: 'ai-for-research', title: 'Using AI for Research & Analysis', description: 'How to research topics, summarise documents and check facts with AI, and the mistakes to avoid.', category: 'Practical', readTime: '10 min read' },
  { slug: 'local-models', title: 'Running AI Models on Your Own Computer', description: 'Which app to start with, what size of model your computer can run, and how to keep your prompts private.', category: 'Practical', readTime: '3 min read' },
  { slug: 'image-models', title: 'How to Choose an AI Image Model', description: 'What to test first, which licence lets you sell the result, and what a content label can and can’t prove.', category: 'Practical', readTime: '3 min read' },
  { slug: 'video-models', title: 'How to Choose an AI Video Model', description: 'How to plan a short clip, what to test before you pay, and what running one yourself really needs.', category: 'Practical', readTime: '3 min read' },
  { slug: 'voice-models', title: 'How to Choose an AI Voice Model', description: 'Speech from text and text from speech: what to pick, what to check, and which OpenAI API models close in January and February 2027.', category: 'Practical', readTime: '3 min read' },
];

/** Subjects already explained on the blog. The guides index links to these instead of repeating them. */
export const guideExplainers: Array<{ slug: string; question: string }> = [
  { slug: 'what-is-an-llm', question: 'What is a large language model?' },
  { slug: 'context-windows-explained', question: 'What is a context window?' },
  { slug: 'what-is-rag', question: 'What is RAG?' },
  { slug: 'ai-agents-explained', question: 'What is an AI agent?' },
  { slug: 'how-ai-benchmarks-work', question: 'How do AI benchmarks work?' },
  { slug: 'temperature-top-p-and-inference-settings', question: 'What do temperature and top-p do?' },
  { slug: 'open-source-vs-closed-ai', question: 'Open or closed models?' },
];
