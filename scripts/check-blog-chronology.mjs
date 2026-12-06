import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const checker = process.argv[2];
if (!checker) throw new Error('Usage: node scripts/check-blog-chronology.mjs /path/to/website-tools/chronology-check');

const { readRepository } = await import(pathToFileURL(resolve(checker, 'articles.mjs')));
const { checkRepository } = await import(pathToFileURL(resolve(checker, 'check.mjs')));
const repository = readRepository(process.cwd(), 'ai-resource-hub');
repository.articles = repository.articles.filter(({ file }) => file.startsWith('src/pages/blog/'));

const report = checkRepository(repository);
writeFileSync('blog-chronology.json', `${JSON.stringify(report, null, 2)}\n`);
const undated = report.documents.filter((document) => !document.date);
console.log(`Checked ${report.counts.articlesChecked} dated blog articles. ${undated.length} undated, ${report.counts.high} high and ${report.counts.medium} medium findings.`);
for (const { file, line, confidence, phrase } of report.findings) {
  console.log(`${file}:${line} [${confidence}] ${phrase}`);
}
if (!report.counts.articlesChecked || undated.length || report.counts.high) process.exitCode = 1;
