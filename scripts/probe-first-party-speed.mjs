import { open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnvFile } from 'node:process';

const source = 'airh-first-party-probe';
const protocol = 'stream-text-60-v1';
const maxTokens = 60;
const prompt = 'Output the integers from 1 to 100 in ascending order, separated by commas. Begin immediately with 1. Use no prose or markdown.';
const chat = {
  messages: [{ role: 'user', content: prompt }],
  stream: true,
  stream_options: { include_usage: true },
};

const targets = [
  {
    provider: 'openai', key: 'OPENAI_API_KEY', model: 'gpt-6.2-sol',
    url: 'https://api.openai.com/v1/chat/completions',
    body: { ...chat, max_completion_tokens: maxTokens, reasoning_effort: 'low', service_tier: 'default', store: false },
  },
  {
    provider: 'google', key: 'GEMINI_API_KEY', model: 'gemini-4-neon',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse',
    body: {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: maxTokens, thinkingConfig: { thinkingLevel: 'LOW' } },
    },
  },
  {
    provider: 'xai', key: 'XAI_API_KEY', model: 'grok-4.7',
    url: 'https://api.x.ai/v1/chat/completions',
    body: { ...chat, max_completion_tokens: maxTokens },
  },
  {
    provider: 'minimax', key: 'MINIMAX_API_KEY', model: 'MiniMax-M3.1-Flash',
    url: 'https://api.minimax.io/v1/chat/completions',
    body: { ...chat, max_completion_tokens: maxTokens, reasoning_split: true, reasoning_effort: 'low' },
  },
];

async function* readEvents(body) {
  let buffer = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let match;
    while ((match = /\r?\n\r?\n/.exec(buffer))) {
      const frame = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      const data = frame.split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart()).join('\n');
      if (data === '[DONE]') return;
      if (data) yield JSON.parse(data);
    }
  }
  if (buffer.trim()) throw new Error('incomplete event stream');
}

function readEvent(event, provider) {
  if (event.error || event.base_resp?.status_code) throw new Error('provider returned a stream error');
  if (provider === 'google') {
    const candidate = event.candidates?.[0];
    const usage = event.usageMetadata;
    return {
      text: candidate?.content?.parts?.filter((part) => !part.thought)
        .map((part) => part.text ?? '').join('') ?? '',
      done: ['STOP', 'MAX_TOKENS'].includes(candidate?.finishReason),
      tokens: usage?.candidatesTokenCount,
    };
  }
  const choice = event.choices?.[0];
  const usage = event.usage;
  const details = usage?.completion_tokens_details;
  const hidden = details?.reasoning_tokens;
  // MiniMax may include unitemised thinking in completion_tokens.
  const tokens = details?.text_tokens ?? (usage && (hidden !== undefined || provider !== 'minimax')
    ? usage.completion_tokens - (hidden ?? 0) : undefined);
  return {
    text: choice?.delta?.content ?? '',
    done: ['stop', 'length'].includes(choice?.finish_reason),
    tokens,
  };
}

export async function measure(target, key, fetchStream = fetch, now = () => performance.now()) {
  const headers = { 'content-type': 'application/json', accept: 'text/event-stream' };
  if (target.provider === 'google') headers['x-goog-api-key'] = key;
  else headers.authorization = `Bearer ${key}`;
  const body = target.provider === 'google' ? target.body : { model: target.model, ...target.body };
  const start = now();
  const response = await fetchStream(target.url, {
    method: 'POST', headers, body: JSON.stringify(body), redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    await response.body?.cancel();
    throw new Error(`expected a streaming response (HTTP ${response.status})`);
  }
  let first;
  let last;
  let outputTokens;
  let completed = false;
  for await (const event of readEvents(response.body)) {
    const observed = now();
    const { text, tokens, done } = readEvent(event, target.provider);
    if (text) {
      first ??= observed;
      last = observed;
    }
    if (tokens !== undefined) outputTokens = tokens;
    completed ||= done;
  }
  if (!completed || !Number.isInteger(outputTokens) || outputTokens < 2 || outputTokens > maxTokens
    || first === undefined || last <= first) {
    throw new Error('stream lacked a complete, timed answer with provider-reported text usage');
  }
  return {
    model_id: target.model.toLowerCase(),
    provider_id: target.provider,
    source, protocol,
    recorded_at: new Date().toISOString(),
    provider_endpoint: target.url.split('?')[0],
    output_tokens: outputTokens,
    ttft_ms: Math.round(first - start),
    // The first visible token has already arrived at the start of this interval.
    speed: Number(((outputTokens - 1) * 1_000 / (last - first)).toFixed(2)),
  };
}

async function main() {
  const envFile = resolve(homedir(), 'Rooms OS/.env');
  try {
    if ((await stat(envFile)).mode & 0o077) throw new Error('environment permissions');
    loadEnvFile(envFile);
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('could not load the Rooms OS environment');
  }
  const path = new URL('../data/pg-cache/first_party_speed.json', import.meta.url);
  const lockPath = new URL('./first_party_speed.lock', path);
  const lock = await open(lockPath, 'wx').catch(() => {
    throw new Error('Could not lock the speed cache. Check for another running speed probe.');
  });
  try {
    const previous = JSON.parse(await readFile(path, 'utf8'));
    const observations = [];
    for (const target of targets) {
      const key = process.env[target.key];
      if (!key) {
        console.log(`${target.model}: skipped because ${target.key} is unavailable.`);
        continue;
      }
      try {
        const result = await measure(target, key);
        observations.push(result);
        console.log(`${target.model}: ${result.ttft_ms} ms to first text, ${result.speed} tokens/s.`);
      } catch (error) {
        // Transport exceptions and provider bodies can carry identifying request data.
        const diagnostic = /^(expected a streaming response \(HTTP \d{3}\)|stream lacked a complete, timed answer with provider-reported text usage)$/.test(error.message)
          ? error.message : 'stream request failed';
        console.error(`${target.model}: ${diagnostic}. Check API access and streaming usage support for this model.`);
      }
    }
    if (!observations.length) {
      process.exitCode = 1;
      return;
    }
    const rows = [...previous, ...observations];
    const temporary = new URL(`./first_party_speed.${process.pid}.tmp`, path);
    await writeFile(temporary, JSON.stringify(rows, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
