"""Re-check the official price snapshot. Run from any directory with Python 3."""

import argparse
import importlib.util
import json
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'scripts' / 'model-prices'))
from extractors import Document, extract  # noqa: E402
from sources import Sources  # noqa: E402

spec = importlib.util.spec_from_file_location('price_checker', ROOT / 'scripts' / 'check-model-prices.py')
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)

PRICE_PATH = ROOT / 'data' / 'model-prices.json'
FRESHNESS_PATH = ROOT / 'public' / 'data' / 'model-prices-freshness.json'


def recheck(snapshot, rules, previous, now, sources, emit=print):
    stamp = now.isoformat(timespec='seconds').replace('+00:00', 'Z')
    today = now.date().isoformat()
    counts = Counter()
    providers = defaultdict(Counter)
    documents = {}
    review_key = rules['review_field']

    def document(row):
        url = row['source_url']
        if url not in documents:
            try:
                body = sources.fetch(url, rules['source_hosts'][row['provider']])
                documents[url] = body if url.endswith('.md') else Document(body).root
            except ValueError as error:
                documents[url] = error
        result = documents[url]
        if isinstance(result, ValueError):
            raise result
        return result

    for row in snapshot['rows']:
        start, end = row.get('effective_from'), row.get('effective_to')
        reason = ''
        if (start and today < start) or (end and today > end):
            outcome, reason = 'skipped', 'outside the effective rate window'
        else:
            try:
                prices, allowance = extract(row, document(row))
                if set(prices) != set(row['prices']) or not all(map(checker.is_number, prices.values())):
                    raise ValueError('source did not establish every price in the billing unit')
                published_allowance = row.get('allowance')
                if (published_allowance is not None) != checker.is_number(allowance):
                    raise ValueError('source did not establish the full allowance')
                matches = prices == row['prices'] and allowance == (published_allowance or {}).get('amount')
                if matches:
                    outcome = 'confirmed'
                    row['checked_at'] = today
                else:
                    outcome = 'changed'
                    observation = {'observed_at': today, 'prices': prices}
                    if published_allowance is not None:
                        observation['allowance_amount'] = allowance
                    row[review_key] = observation
            except (ValueError, KeyError, IndexError, TypeError) as error:
                outcome, reason = 'failed', str(error)
        counts[outcome] += 1
        providers[row['provider']][outcome] += 1
        if reason:
            emit(f'{outcome.upper()} {row["id"]}: {reason.splitlines()[0] if reason else ""}')

    for provider, result in providers.items():
        emit(f'{provider}: {result["confirmed"]} confirmed, {result["changed"]} changed, '
             f'{result["failed"]} failed, {result["skipped"]} skipped')

    if counts['confirmed'] or counts['changed']:
        snapshot['generated_at'] = stamp
    pending = [row for row in snapshot['rows'] if review_key in row]
    return {
        'lastRunAt': stamp,
        'lastSuccessfulRunAt': stamp if counts['confirmed'] or counts['changed'] else previous.get('lastSuccessfulRunAt'),
        'rowsConfirmed': counts['confirmed'],
        'rowsNeedingReview': len(pending),
        'rowsFailed': counts['failed'],
        'rowsSkipped': counts['skipped'],
    }, pending


def review_body(rows, review_key):
    if not rows:
        return ''
    lines = ['The daily source check found prices or allowances for these rows that need editorial review.',
             'The published values are used until an editor reviews and clears the observation.', '']

    def display(value):
        return 'unverified' if value is None else str(value)

    for row in rows:
        obs = row[review_key]
        lines.extend([f'### {row["product"]} · {row["variant"]}',
                      f'[{row["provider"]} source]({row["source_url"]}) · observed {obs["observed_at"]} UTC',
                      '', f'Unit `{row["unit"]}` ({row["currency"]})', ''])
        for key, value in row['prices'].items():
            lines.append(f'- `{key}` — published {display(value)}, source {display(obs["prices"][key])}')
        if 'allowance_amount' in obs:
            allowance = row['allowance']
            lines.append(f'- Allowance ({allowance["unit"]} per {allowance["period"]}) — '
                         f'published {display(allowance["amount"])}, source {obs["allowance_amount"]}')
        lines.append('')
    return '\n'.join(lines)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--review-body', type=Path, help='Write a Markdown issue body when any rows need review')
    args = parser.parse_args()
    snapshot = read_json(PRICE_PATH)
    rules = read_json(ROOT / 'data' / 'model-price-rules.json')
    previous = read_json(FRESHNESS_PATH) if FRESHNESS_PATH.exists() else {}
    now = datetime.now(timezone.utc)

    def validate(phase):
        errors, _, _ = checker.check(snapshot, rules, now.date())
        if errors:
            parser.exit(1, f'Invalid price list {phase} re-check:\n' + '\n'.join(errors) + '\n')

    validate('before')
    freshness, pending = recheck(snapshot, rules, previous, now, Sources())
    validate('after')

    write_json(PRICE_PATH, snapshot)
    write_json(FRESHNESS_PATH, freshness)
    if args.review_body:
        args.review_body.write_text(review_body(pending, rules['review_field']), encoding='utf-8')
    print(json.dumps(freshness))


if __name__ == '__main__':
    main()
