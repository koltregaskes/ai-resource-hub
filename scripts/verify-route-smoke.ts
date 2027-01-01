#!/usr/bin/env npx tsx
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

interface RouteCheck {
  route: string;
  file: string;
  expectedText: string;
}

const repoRoot = process.cwd();
const distRoot = path.join(repoRoot, 'dist');

const checks: RouteCheck[] = [
  { route: '/', file: 'index.html', expectedText: 'Latest model releases' },
  { route: '/leaderboard/', file: path.join('leaderboard', 'index.html'), expectedText: 'Reliability Floor' },
  { route: '/benchmarks/', file: path.join('benchmarks', 'index.html'), expectedText: 'AI Model Benchmarks' },
  { route: '/benchmarks/archive/', file: path.join('benchmarks', 'archive', 'index.html'), expectedText: 'Historical evaluated composites' },
  { route: '/benchmarks/categories/', file: path.join('benchmarks', 'categories', 'index.html'), expectedText: 'Ranks by category' },
  { route: '/contact/', file: path.join('contact', 'index.html'), expectedText: 'contact@elusionworks.com' },
  { route: '/privacy/', file: path.join('privacy', 'index.html'), expectedText: 'Browser preferences' },
  { route: '/new/', file: path.join('new', 'index.html'), expectedText: 'Latest model releases' },
  { route: '/labs/', file: path.join('labs', 'index.html'), expectedText: 'AI Labs &amp; Providers' },
  { route: '/models/', file: path.join('models', 'index.html'), expectedText: 'AI model directory' },
  { route: '/updates/', file: path.join('updates', 'index.html'), expectedText: 'Updates' },
  { route: '/floorbench/', file: path.join('floorbench', 'index.html'), expectedText: 'We asked AI for a watch at' },
  { route: '/floorbench/image/', file: path.join('floorbench', 'image', 'index.html'), expectedText: 'GPT Image 2.6 Sunburst' },
  { route: '/floorbench/video/', file: path.join('floorbench', 'video', 'index.html'), expectedText: 'Behind the pillar' },
  { route: '/floorbench/audio/', file: path.join('floorbench', 'audio', 'index.html'), expectedText: 'Hits in the right places' },
  { route: '/reliability-floor/', file: path.join('reliability-floor', 'index.html'), expectedText: 'Everyday reliability by model' },
];

const failures: string[] = [];

for (const check of checks) {
  const filePath = path.join(distRoot, check.file);

  if (!existsSync(filePath)) {
    failures.push(`${check.route} missing built file: ${path.relative(repoRoot, filePath)}`);
    continue;
  }

  const html = readFileSync(filePath, 'utf8');
  if (!html.includes(check.expectedText)) {
    failures.push(`${check.route} missing expected text: ${check.expectedText}`);
  }
}

// FloorBench: every picture, clip and sound its data names must be in the build, and nothing else should be.
const floorbenchMedia = path.join(distRoot, 'floorbench', 'media');
const named = new Set<string>();
const collect = (value: unknown): void => {
  if (typeof value === 'string') { if (/^(image|video|audio)\/.+\.(webp|mp4|mp3)$/.test(value)) named.add(value); }
  else if (value && typeof value === 'object') Object.values(value).forEach(collect);
};
const floorbenchData = path.join(repoRoot, 'src', 'floorbench', 'data');
for (const file of readdirSync(floorbenchData)) collect(JSON.parse(readFileSync(path.join(floorbenchData, file), 'utf8')));
for (const file of named) {
  const built = path.join(floorbenchMedia, file);
  if (!existsSync(built) || statSync(built).size < 500) failures.push(`/floorbench/ is missing ${file}`);
}
if (existsSync(floorbenchMedia)) {
  for (const file of readdirSync(floorbenchMedia, { recursive: true }) as string[]) {
    if (statSync(path.join(floorbenchMedia, file)).isFile() && !file.startsWith('hero') && !named.has(file.split(path.sep).join('/'))) failures.push(`/floorbench/ publishes ${file}, which no result uses`);
  }
}

console.log('Route smoke checks');
for (const check of checks) {
  console.log(`  ${check.route}`);
}

if (failures.length > 0) {
  console.log('\nBLOCK: route smoke checks failed');
  for (const failure of failures) {
    console.log(`  - ${failure}`);
  }
  process.exitCode = 1;
} else {
  console.log('\nOK route smoke checks passed');
}
