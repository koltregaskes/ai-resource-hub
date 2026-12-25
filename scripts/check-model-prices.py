"""Validate data/model-prices.json against data/model-price-rules.json.

Standard library only. Runs before every `npm run build` (prebuild).

Checks: expected schema and a non-empty row list; required fields; known
unit, the unit's currency and only the unit's price keys; finite
non-negative numbers; one rate_status per price, with verified rates
non-empty and unverified rates left empty; allowances only on units that
allow them, with a known unit, period and status; a row status that matches
its rates; https sources on the provider's approved hosts; ISO dates that
are not in the future; generated_at timezone-aware UTC timestamp not older
than any row's checked_at and not after the current UTC instant (or --today
when a date-only override is supplied; --now and --today are mutually
exclusive); ordered effective dates; no duplicate rows.
Rows checked more than stale_after_days calendar days ago (UTC) are flagged.

Usage: python scripts/check-model-prices.py [data.json] [--rules rules.json]
                                             [--now ISO-DATETIME | --today YYYY-MM-DD]
                                             [--fail-on-stale]
Exit code 1 on any error (or on stale rows with --fail-on-stale).
"""
import json
import math
import re
import sys
from collections import Counter
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
REQUIRED = ['id', 'provider', 'product', 'model_id', 'unit', 'variant', 'prices', 'rate_status',
            'currency', 'source_url', 'checked_at', 'status', 'notes']
OPTIONAL = {'category', 'effective_from', 'effective_to', 'allowance', 'unresolved_observations'}
ISO_TZ_DATETIME_RE = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$')


MAX_DECIMALS = 20  # the page can show up to 20 decimal places without rounding


def is_number(value):
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or value < 0:
        return False
    return -min(0, Decimal(repr(value)).as_tuple().exponent) <= MAX_DECIMALS


def parse_date(value):
    try:
        return date.fromisoformat(value) if isinstance(value, str) and len(value) == 10 else None
    except ValueError:
        return None


def parse_tz_datetime(value):
    if not isinstance(value, str) or not ISO_TZ_DATETIME_RE.match(value) or parse_date(value[:10]) is None:
        raise ValueError('not a timezone-aware ISO date-time')
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError('missing timezone')
    return parsed.astimezone(timezone.utc)


def check(data, rules, now):
    if isinstance(now, datetime):
        if now.tzinfo is None or now.utcoffset() is None:
            raise ValueError('now must be a timezone-aware datetime')
        now_utc = now.astimezone(timezone.utc)
        today = now_utc.date()
    elif isinstance(now, date):
        now_utc = None
        today = now
    else:
        raise TypeError('now must be a datetime.datetime or datetime.date')

    errors, stale, expired = [], [], []
    if not isinstance(data, dict) or data.get('schema') != rules['data_schema']:
        return [f"schema must be {rules['data_schema']!r}"], stale, expired
    stale_days = data.get('stale_after_days')
    if not isinstance(stale_days, int) or isinstance(stale_days, bool) or stale_days < 1:
        errors.append('stale_after_days must be a positive integer')
        stale_days = 7
    generated_day = None
    raw_generated = data.get('generated_at')
    try:
        generated_utc = parse_tz_datetime(raw_generated)
        generated_day = generated_utc.date()
        if (now_utc is not None and generated_utc > now_utc) or (now_utc is None and generated_day > today):
            errors.append('generated_at is in the future')
    except ValueError:
        errors.append('generated_at must be a timezone-aware ISO date-time')
    rows = data.get('rows')
    if not isinstance(rows, list) or not rows:
        return errors + ['rows must be a non-empty list'], stale, expired

    units, statuses = rules['units'], set(rules['statuses'])
    hosts = rules['source_hosts']
    review_key = rules['review_field']
    ids = Counter(r.get('id') for r in rows if isinstance(r, dict))
    keys = Counter((r.get('provider'), r.get('model_id'), r.get('unit'), r.get('variant'), r.get('effective_from'))
                   for r in rows if isinstance(r, dict))

    for n, row in enumerate(rows):
        if not isinstance(row, dict):
            errors.append(f'row {n}: not an object')
            continue
        label = row.get('id') or f'row {n}'
        for field in REQUIRED:
            value = row.get(field)
            if value is None or (isinstance(value, str) and field != 'notes' and not value.strip()):
                errors.append(f'{label}: missing {field}')
        unknown = set(row) - set(REQUIRED) - OPTIONAL - {review_key}
        if unknown:
            errors.append(f'{label}: unknown fields {sorted(unknown)}')
        if ids[row.get('id')] > 1:
            errors.append(f'{label}: duplicate id')
        if keys[(row.get('provider'), row.get('model_id'), row.get('unit'), row.get('variant'), row.get('effective_from'))] > 1:
            errors.append(f'{label}: duplicate provider/model/unit/variant/effective_from')

        spec = units.get(row.get('unit'))
        if spec is None:
            errors.append(f'{label}: unknown unit {row.get("unit")!r}')
            continue
        if row.get('currency') != spec['currency']:
            errors.append(f'{label}: currency must be {spec["currency"]!r} for {row["unit"]}')

        prices, rate_status = row.get('prices'), row.get('rate_status')
        if not isinstance(prices, dict) or not prices:
            errors.append(f'{label}: prices must be a non-empty object')
            prices = {}
        if not isinstance(rate_status, dict):
            rate_status = {}
        bad_keys = set(prices) - set(spec['price_keys'])
        if bad_keys:
            errors.append(f'{label}: price keys {sorted(bad_keys)} not valid for {row["unit"]}')
        if set(rate_status) != set(prices):
            errors.append(f'{label}: rate_status must have exactly one entry per price')
        rate_ok = []
        for key, value in prices.items():
            state = rate_status.get(key)
            if value is not None and not is_number(value):
                errors.append(f'{label}: price {key} must be a finite non-negative number or null')
            if state not in statuses:
                errors.append(f'{label}: rate_status {key} must be verified or unverified')
            elif state == 'verified' and value is None:
                errors.append(f'{label}: verified rate {key} has no value')
            elif state == 'unverified' and value is not None:
                errors.append(f'{label}: unverified rate {key} must be left empty (record it in unresolved_observations)')
            rate_ok.append(state == 'verified')

        allowance = row.get('allowance')
        if allowance is not None:
            if not spec.get('allowance'):
                errors.append(f'{label}: unit {row["unit"]} does not take an allowance')
            elif not isinstance(allowance, dict):
                errors.append(f'{label}: allowance must be an object')
            else:
                if allowance.get('unit') not in rules['allowance_units'].get(row.get('provider'), []):
                    errors.append(f'{label}: allowance unit {allowance.get("unit")!r} is not valid for {row.get("provider")!r}')
                if allowance.get('period') not in rules['allowance_periods']:
                    errors.append(f'{label}: allowance period must be one of {rules["allowance_periods"]}')
                amount, state = allowance.get('amount'), allowance.get('status')
                if amount is not None and not is_number(amount):
                    errors.append(f'{label}: allowance amount must be a finite non-negative number or null')
                if state not in statuses:
                    errors.append(f'{label}: allowance status must be verified or unverified')
                elif (state == 'verified') != (amount is not None):
                    errors.append(f'{label}: allowance amount must be set if and only if it is verified')
                rate_ok.append(state == 'verified')

        expected = 'verified' if rate_ok and all(rate_ok) else 'unverified'
        if row.get('status') != expected:
            errors.append(f'{label}: status must be {expected!r} to match its rates')
        if row.get('status') == 'unverified' and not str(row.get('notes', '')).strip():
            errors.append(f'{label}: unverified row needs a reason in notes')
        observations = row.get('unresolved_observations')
        if observations is not None and (not isinstance(observations, list) or not observations
                                         or not all(isinstance(o, str) and o.strip() for o in observations)):
            errors.append(f'{label}: unresolved_observations must be a non-empty list of strings')

        if review_key in row:
            review = row[review_key]
            expected_keys = {'observed_at', 'prices'}
            if isinstance(allowance, dict):
                expected_keys.add('allowance_amount')
            if not isinstance(review, dict) or set(review) != expected_keys:
                errors.append(f'{label}: invalid {review_key} fields')
            else:
                observed = parse_date(review['observed_at'])
                if observed is None or observed > today:
                    errors.append(f'{label}: {review_key} needs a valid observation date')
                values = review['prices']
                if not isinstance(values, dict) or set(values) != set(prices) or not all(map(is_number, values.values())):
                    errors.append(f'{label}: {review_key} must contain every observed price')
                if 'allowance_amount' in review and not is_number(review['allowance_amount']):
                    errors.append(f'{label}: {review_key} must contain the observed allowance')
                if values == prices and review.get('allowance_amount') == (allowance.get('amount') if isinstance(allowance, dict) else None):
                    errors.append(f'{label}: {review_key} must differ from the published prices or allowance')

        url = urlparse(str(row.get('source_url', '')))
        if url.scheme != 'https' or not url.netloc or url.username or url.password or url.port:
            errors.append(f'{label}: source_url must be a plain https URL')
        elif url.hostname not in hosts.get(row.get('provider'), []):
            errors.append(f'{label}: source host {url.hostname!r} is not approved for {row.get("provider")!r}')

        checked = parse_date(row.get('checked_at'))
        if checked is None:
            errors.append(f'{label}: checked_at is not an ISO date')
        elif checked > today:
            errors.append(f'{label}: checked_at is in the future')
        else:
            if generated_day is not None and checked > generated_day:
                errors.append(f'{label}: checked_at {checked} is after generated_at {generated_day}')
            if (today - checked).days > stale_days:
                stale.append(f'{label}: checked {checked}, {(today - checked).days} days ago')
        start, end = row.get('effective_from'), row.get('effective_to')
        start_d, end_d = parse_date(start), parse_date(end)
        if start is not None and start_d is None:
            errors.append(f'{label}: effective_from is not an ISO date')
        if end is not None and end_d is None:
            errors.append(f'{label}: effective_to is not an ISO date')
        if start_d and end_d and start_d > end_d:
            errors.append(f'{label}: effective_from is after effective_to')
        if end_d and end_d < today:
            expired.append(f'{label}: rate ended {end_d}; the page hides it')
    return errors, stale, expired


def main(argv):
    fail_on_stale = False
    now_override = None
    today_override = None
    rules_path = None
    positionals = []
    raw_args = list(argv)
    i = 0
    while i < len(raw_args):
        arg = raw_args[i]
        if arg == '--fail-on-stale':
            fail_on_stale = True
            i += 1
        elif arg in ('--now', '--today', '--rules') or arg.startswith(('--now=', '--today=', '--rules=')):
            if '=' in arg:
                flag, val = arg.split('=', 1)
                if not val:
                    print(f'ERROR {flag} requires a value')
                    return 1
                i += 1
            else:
                flag = arg
                if i + 1 >= len(raw_args) or raw_args[i + 1].startswith('--'):
                    print(f'ERROR {flag} requires a value')
                    return 1
                val = raw_args[i + 1]
                i += 2
            if flag == '--now':
                if now_override is not None:
                    print('ERROR duplicate --now override')
                    return 1
                if today_override is not None:
                    print('ERROR --now and --today are mutually exclusive')
                    return 1
                try:
                    now_override = parse_tz_datetime(val)
                except ValueError as exc:
                    print(f'ERROR invalid --now timestamp: {exc}')
                    return 1
            elif flag == '--today':
                if today_override is not None:
                    print('ERROR duplicate --today override')
                    return 1
                if now_override is not None:
                    print('ERROR --now and --today are mutually exclusive')
                    return 1
                parsed_today = parse_date(val)
                if parsed_today is None:
                    print(f'ERROR invalid --today date: {val}')
                    return 1
                today_override = parsed_today
            else:
                if rules_path is not None:
                    print('ERROR duplicate --rules option')
                    return 1
                rules_path = Path(val)
        elif arg.startswith('-'):
            print(f'ERROR unknown option: {arg}')
            return 1
        else:
            positionals.append(arg)
            i += 1

    if len(positionals) > 1:
        print('ERROR expected at most one data file path')
        return 1
    now = now_override if now_override is not None else (today_override if today_override is not None else datetime.now(timezone.utc))
    if rules_path is None:
        rules_path = ROOT / 'data' / 'model-price-rules.json'
    path = Path(positionals[0]) if positionals else ROOT / 'data' / 'model-prices.json'

    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        rules = json.loads(rules_path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        print(f'ERROR cannot read price data or rules: {exc}')
        return 1
    today = now.date() if isinstance(now, datetime) else now
    errors, stale, expired = check(data, rules, now)

    rows = data.get('rows') if isinstance(data, dict) and isinstance(data.get('rows'), list) else []
    print(f'{path.name}: {len(rows)} rows, checked against {today} (UTC)')
    by_provider = {}
    for row in rows:
        if isinstance(row, dict):
            by_provider.setdefault(row.get('provider'), Counter())[row.get('status')] += 1
    for provider, counts in by_provider.items():
        print(f'  {provider}: {counts["verified"]} verified, {counts["unverified"]} unverified')
    for line in expired:
        print(f'EXPIRED {line}')
    for line in stale:
        print(f'STALE {line}')
    for line in errors:
        print(f'ERROR {line}')
    print(f'{len(errors)} errors, {len(stale)} stale rows')
    return 1 if errors or (fail_on_stale and stale) else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
