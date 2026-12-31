/**
 * The "don't send this edition" checks (hub #1497), shared by the feed
 * importers, the site build, the writer pre-check and the newsletter Worker.
 *
 * Every row is one story: { site, id, main: [category] }.
 *   ready     placed on this site with exactly one valid category
 *   held      placed on this site, but the category is missing, invalid or in conflict; left out of the edition
 *   unplaced  can't be placed on any site; the WHOLE edition and its send wait
 *
 * One unplaced row holds everything because it may be the damaged twin of a
 * story that looks fine, and could be hiding a category conflict.
 */

/** Same order on every machine: by Unicode code point, never by locale. */
export function compareCodePoints(a, b) {
  const left = Array.from(a, (char) => char.codePointAt(0));
  const right = Array.from(b, (char) => char.codePointAt(0));
  for (let i = 0; i < left.length && i < right.length; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return left.length - right.length;
}

const cleanId = (id) => (typeof id === 'string' && id.length > 0 && id === id.trim() ? id : null);

/** `sites` is every site a story may legitimately belong to; `site` is the one being built. */
export function gateRows(rows, { site, sites = [site], categories }) {
  if (!Array.isArray(rows)) throw new Error('invalid rows');
  const unplaced = [];
  const groups = new Map();
  // An index loop, because forEach, map and every all skip gaps in a list.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const problem = (reason, id = null) => unplaced.push({ row: i + 1, id, reason });
    if (!Object.hasOwn(rows, i)) { problem('gap in list'); continue; }
    if (!row || typeof row !== 'object' || Array.isArray(row)) { problem('invalid row'); continue; }
    const id = cleanId(row.id);
    if (!sites.includes(row.site)) { problem('unknown site', id); continue; }
    if (!id) { problem('missing or invalid id'); continue; }
    if (row.site !== site) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const ready = [];
  const held = [];
  for (const id of [...groups.keys()].sort(compareCodePoints)) {
    const group = groups.get(id);
    const valid = group.every((row) => Array.isArray(row.main) && row.main.length === 1 && categories.includes(row.main[0]));
    if (valid && new Set(group.map((row) => row.main[0])).size === 1) ready.push(id);
    else held.push(id);
  }
  return { ready, held, unplaced };
}

/** Plain-English reasons for a log or a receipt. Row numbers count from 1. */
export function describeUnplaced(unplaced) {
  return unplaced.map(({ row, id, reason }) => `row ${row}${id ? ` (${id})` : ''}: ${reason}`);
}

/**
 * Last check on a finished edition, just before notes are written or email goes out.
 * A finished edition should have nothing left to hold, so any problem stops it.
 * Returns a list of reasons; an empty list means it may go.
 */
export function editionHoldReasons(edition, categories) {
  const reasons = Array.isArray(edition?.hold) ? edition.hold.map(String) : [];
  if (edition?.hold && !Array.isArray(edition.hold)) reasons.push('edition is marked as held');
  if (!Array.isArray(edition?.stories)) return [...reasons, 'edition has no story list'];
  const rows = [];
  rows.length = edition.stories.length;
  for (let i = 0; i < rows.length; i++) {
    if (!Object.hasOwn(edition.stories, i)) continue;
    const story = edition.stories[i];
    rows[i] = story && typeof story === 'object' && !Array.isArray(story)
      ? { site: story.site === undefined ? 'this' : story.site, id: story.url, main: [story.category] }
      : story;
  }
  const { held, unplaced } = gateRows(rows, { site: 'this', categories });
  return [...reasons, ...describeUnplaced(unplaced), ...held.map((id) => `${id}: category missing, invalid or in conflict`)];
}
