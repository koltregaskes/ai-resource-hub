"""Tests for scripts/check-model-prices.py (standard library only).

Rule and date-boundary tests run against a fixed fixture
(scripts/fixtures/model-prices.fixture.json, checked 25 Nov 2026) with a
pinned UTC instant, so daily data refreshes never change their outcome. The
live data file is checked once, against the real current UTC instant.

Run: python scripts/test_check_model_prices.py
"""
import copy
import importlib.util
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('checker', ROOT / 'scripts' / 'check-model-prices.py')
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)

RULES = json.loads((ROOT / 'data' / 'model-price-rules.json').read_text(encoding='utf-8'))
FIXTURE = json.loads((ROOT / 'scripts' / 'fixtures' / 'model-prices.fixture.json').read_text(encoding='utf-8'))
FIXTURE_DAY = date(2026, 11, 25)
FIXTURE_NOW = datetime(2026, 11, 25, 18, 45, 0, tzinfo=timezone.utc)


def errors_for(mutate, now=FIXTURE_NOW):
    data = copy.deepcopy(FIXTURE)
    mutate(data)
    return checker.check(data, RULES, now)[0]


def row(data, row_id):
    return next(r for r in data['rows'] if r['id'] == row_id)


class LiveDataTests(unittest.TestCase):
    def test_live_data_is_valid_today(self):
        live = json.loads((ROOT / 'data' / 'model-prices.json').read_text(encoding='utf-8'))
        now = datetime.now(timezone.utc)
        self.assertEqual(checker.check(live, RULES, now)[0], [])


class FixtureRuleTests(unittest.TestCase):
    def test_fixture_is_clean(self):
        self.assertEqual(checker.check(FIXTURE, RULES, FIXTURE_NOW)[0], [])

    def test_rejects_empty_or_wrong_schema(self):
        self.assertTrue(errors_for(lambda d: d.update(rows=[])))
        self.assertTrue(errors_for(lambda d: d.update(schema='model-prices/v1')))
        self.assertTrue(checker.check({}, RULES, FIXTURE_NOW)[0])

    def test_rejects_non_finite_and_bad_values(self):
        for bad in (float('nan'), float('inf'), -1, True, '2', 1e-21):
            self.assertTrue(errors_for(lambda d, b=bad: row(d, 'anthropic:claude-opus-5-5')['prices'].update(input=b)), bad)

    def test_accepts_tiny_finite_rate(self):
        self.assertEqual(errors_for(lambda d: row(d, 'anthropic:claude-opus-5-5')['prices'].update(input=1e-7)), [])

    def test_rejects_key_not_valid_for_unit(self):
        self.assertTrue(errors_for(lambda d: row(d, 'anthropic:claude-opus-5-5')['prices'].update(per_image=1)))

    def test_rejects_wrong_currency(self):
        self.assertTrue(errors_for(lambda d: row(d, 'suno:credits-per-song').update(currency='USD')))

    def test_unverified_rate_must_stay_empty(self):
        self.assertTrue(errors_for(lambda d: row(d, 'krea:basic')['prices'].update(monthly_billing_per_month=5.25)))

    def test_status_must_match_rates(self):
        self.assertTrue(errors_for(lambda d: row(d, 'elevenlabs:creator').update(status='verified')))

    def test_rejects_bad_allowance(self):
        self.assertTrue(errors_for(lambda d: row(d, 'suno:pro')['allowance'].update(period='week')))
        self.assertTrue(errors_for(lambda d: row(d, 'suno:pro')['allowance'].update(unit='credits')))
        self.assertTrue(errors_for(lambda d: row(d, 'anthropic:claude-opus-5-5').update(
            allowance={'amount': 1, 'unit': 'ElevenLabs credits', 'period': 'month', 'status': 'verified'})))

    def test_source_review_preserves_the_published_rates_and_has_complete_evidence(self):
        def review(data, **observation):
            row(data, 'anthropic:claude-opus-5-5')['source_review'] = observation

        prices = {'input': 5, 'cached_input': 0.2, 'output': 20}
        self.assertEqual(errors_for(lambda d: review(d, observed_at='2026-11-25', prices=prices)), [])
        self.assertTrue(errors_for(lambda d: review(d, observed_at='2026-11-26', prices=prices)))
        self.assertTrue(errors_for(lambda d: review(d, observed_at='2026-11-25', prices={'input': 5})))
        self.assertTrue(errors_for(lambda d: review(d, observed_at='2026-11-25', prices={**prices, 'input': 4})))
        self.assertTrue(errors_for(lambda d: review(d, observed_at='2026-11-25', prices=prices, allowance_amount=10)))

    def test_allowance_unit_must_belong_to_provider(self):
        self.assertTrue(errors_for(lambda d: row(d, 'suno:pro')['allowance'].update(unit='Midjourney Fast GPU minutes')))
        self.assertTrue(errors_for(lambda d: row(d, 'midjourney:basic')['allowance'].update(unit='Suno song credits')))

    def test_rejects_unapproved_or_insecure_source(self):
        self.assertTrue(errors_for(lambda d: row(d, 'anthropic:claude-opus-5-5').update(source_url='http://platform.claude.com/x')))
        self.assertTrue(errors_for(lambda d: row(d, 'anthropic:claude-opus-5-5').update(source_url='https://example.com/pricing')))
        self.assertTrue(errors_for(lambda d: row(d, 'anthropic:claude-opus-5-5').update(source_url='javascript:alert(1)')))
        self.assertTrue(errors_for(lambda d: row(d, 'anthropic:claude-opus-5-5').update(source_url='https://docs.x.ai/developers/models')))

    def test_rejects_duplicates_and_bad_dates(self):
        self.assertTrue(errors_for(lambda d: d['rows'].append(copy.deepcopy(d['rows'][0]))))
        self.assertTrue(errors_for(lambda d: d['rows'][0].update(checked_at='2026-13-01')))
        self.assertTrue(errors_for(lambda d: d['rows'][0].update(checked_at='2026-11-26')))
        self.assertTrue(errors_for(lambda d: d['rows'][0].update(effective_from='2026-12-02', effective_to='2026-12-01')))

    def test_rejects_stale_future_or_naive_generated_at(self):
        stale_errors = errors_for(lambda d: d.update(generated_at='2026-11-24T23:59:59Z'))
        self.assertTrue(any('after generated_at 2026-11-24' in err for err in stale_errors), stale_errors)
        future_errors = errors_for(lambda d: d.update(generated_at='2026-11-26T00:00:00Z'))
        self.assertIn('generated_at is in the future', future_errors)
        self.assertIn('generated_at must be a timezone-aware ISO date-time',
                      errors_for(lambda d: d.update(generated_at='2026-11-25T13:21:00')))
        self.assertIn('generated_at must be a timezone-aware ISO date-time',
                      errors_for(lambda d: d.update(generated_at='2026-11-25')))

    def test_rejects_same_day_future_generated_at_instant(self):
        # Exact boundary at current instant passes; +1s and +5h14m59s on the same UTC day fail (N04).
        self.assertEqual(errors_for(lambda d: d.update(generated_at='2026-11-25T18:45:00Z')), [])
        self.assertIn('generated_at is in the future',
                      errors_for(lambda d: d.update(generated_at='2026-11-25T18:45:01Z')))
        self.assertIn('generated_at is in the future',
                      errors_for(lambda d: d.update(generated_at='2026-11-25T23:59:59Z')))
        self.assertIn('generated_at is in the future',
                      errors_for(lambda d: d.update(generated_at='2026-11-25T20:00:00+01:00')))

        # Re-review N04 reproduction: at 2026-12-25T18:45:00Z, generated_at 2026-12-25T23:59:59Z must fail.
        dec_now = datetime(2026, 12, 25, 18, 45, 0, tzinfo=timezone.utc)
        dec_snapshot = copy.deepcopy(FIXTURE)
        dec_snapshot['generated_at'] = '2026-12-25T23:59:59Z'
        self.assertIn('generated_at is in the future', checker.check(dec_snapshot, RULES, dec_now)[0])

        with tempfile.TemporaryDirectory() as tmpdir:
            snapshot_path = Path(tmpdir) / 'snapshot.json'
            snapshot_path.write_text(json.dumps(dec_snapshot), encoding='utf-8')
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = checker.main([str(snapshot_path), '--now', '2026-12-25T18:45:00Z'])
            self.assertEqual(rc, 1)
            self.assertIn('ERROR generated_at is in the future', buf.getvalue())

    def test_rejects_conflicting_or_duplicate_cli_clock_overrides(self):
        dec_snapshot = copy.deepcopy(FIXTURE)
        dec_snapshot['generated_at'] = '2026-12-25T23:59:59Z'
        with tempfile.TemporaryDirectory() as tmpdir:
            snapshot_path = Path(tmpdir) / 'snapshot.json'
            snapshot_path.write_text(json.dumps(dec_snapshot), encoding='utf-8')
            for cli_args, expected_error in (
                ([str(snapshot_path), '--now', '2026-12-25T18:45:00Z', '--today', '2026-12-25'],
                 'ERROR --now and --today are mutually exclusive'),
                ([str(snapshot_path), '--today', '2026-12-25', '--now', '2026-12-25T18:45:00Z'],
                 'ERROR --now and --today are mutually exclusive'),
                ([str(snapshot_path), '--now=2026-12-25T18:45:00Z', '--today=2026-12-25'],
                 'ERROR --now and --today are mutually exclusive'),
                ([str(snapshot_path), '--now', '2026-12-25T18:45:00Z', '--now', '2026-12-25T23:59:59Z'],
                 'ERROR duplicate --now override'),
                ([str(snapshot_path), '--today', '2026-12-25', '--today', '2026-12-26'],
                 'ERROR duplicate --today override'),
                ([str(snapshot_path), '--today', '2026-02-31'],
                 'ERROR invalid --today date'),
            ):
                buf = io.StringIO()
                with redirect_stdout(buf):
                    rc = checker.main(cli_args)
                self.assertEqual(rc, 1, cli_args)
                self.assertIn(expected_error, buf.getvalue(), cli_args)

    def test_stale_uses_calendar_days(self):
        _, stale, _ = checker.check(FIXTURE, RULES, date(2026, 12, 2))
        self.assertEqual(stale, [])
        _, stale, _ = checker.check(FIXTURE, RULES, date(2026, 12, 3))
        self.assertEqual(len(stale), len(FIXTURE['rows']))

    def test_effective_dates_flag_ended_rates(self):
        _, _, expired = checker.check(FIXTURE, RULES, date(2026, 11, 30))
        self.assertEqual(expired, [])
        _, _, expired = checker.check(FIXTURE, RULES, date(2026, 12, 1))
        self.assertEqual(len(expired), 1)
        self.assertIn('google:gemini-4-argon:to-2026-11-30', expired[0])


if __name__ == '__main__':
    unittest.main()
