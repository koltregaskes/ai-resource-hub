/* eslint-disable no-console */
/** Fails when the published central export or its newest story is a day old. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const FEED_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'news-feed-latest.json')
const WARN_AFTER_DAYS = 1
const HARD_MAX_DAYS = 3
const MISSING_SOURCE = 'Check the Mac central routing and AI Resource Hub publisher receipts.';

export function assessRoutedFeedFreshness(feed, now = new Date()) {
  if (!feed || typeof feed !== 'object' || !Array.isArray(feed.articles) || !feed.articles.length) {
    throw new Error('Routed feed is missing articles.')
  }

  const nowMs = new Date(now).getTime()
  if (!Number.isFinite(nowMs)) {
    throw new Error('Routed feed freshness clock is invalid.')
  }

  const generatedMs = typeof feed.generated === 'string' && feed.generated.trim()
    ? new Date(feed.generated).getTime() : NaN
  if (!Number.isFinite(generatedMs)) {
    throw new Error('Routed feed generated timestamp is missing or invalid.')
  }

  const itemTimes = feed.articles.map((article, index) => {
    const time = new Date(article?.date).getTime()
    if (!Number.isFinite(time)) {
      throw new Error(`Routed feed article ${index + 1} date is missing or invalid.`)
    }
    return time
  })
  const newestMs = itemTimes.length ? Math.max(...itemTimes) : generatedMs
  if (generatedMs > nowMs + 5 * 60 * 1000 || itemTimes.some(time => time > nowMs + 5 * 60 * 1000)) {
    throw new Error('Routed feed contains a future timestamp.')
  }
  const ageDays = Math.max(nowMs - generatedMs, nowMs - newestMs) / 86_400_000

  return {
    ageDays,
    generatedAt: new Date(generatedMs).toISOString(),
    newestItemAt: new Date(newestMs).toISOString(),
    warn: ageDays >= WARN_AFTER_DAYS,
    hardFail: ageDays > HARD_MAX_DAYS,
  }
}

export function formatReport(assessment) {
  return [
    `Routed feed is ${assessment.ageDays.toFixed(1)} days old (generated ${assessment.generatedAt}, newest item ${assessment.newestItemAt}).`,
    `This check fails at ${WARN_AFTER_DAYS} day so a missed refresh is visible before a ${HARD_MAX_DAYS}-day age.`,
    `Missing source: ${MISSING_SOURCE}`,
  ].join(' ')
}

function main() {
  const feed = JSON.parse(fs.readFileSync(FEED_PATH, 'utf8'))
  const assessment = assessRoutedFeedFreshness(feed)
  const report = formatReport(assessment)
  if (assessment.warn) {
    console.error(`::error title=Routed feed is going stale::${report}`)
    process.exitCode = 1
    return
  }
  console.log(report)
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  try {
    main()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`::error title=Routed feed check failed::${message}`)
    process.exitCode = 1
  }
}

export { FEED_PATH, WARN_AFTER_DAYS, HARD_MAX_DAYS, MISSING_SOURCE }
