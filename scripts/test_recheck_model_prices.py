"""Tests against reduced examples of the official source markup and payloads."""

import copy
import importlib.util
import io
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError

sys.dont_write_bytecode = True
SCRIPTS = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('recheck', SCRIPTS / 'recheck-model-prices.py')
recheck = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recheck)
from extractors import Document, ExtractionError, extract  # noqa: E402
from sources import SourceError, Sources, robots_allows  # noqa: E402

FIXTURES = SCRIPTS / 'fixtures' / 'model-price-sources'
NOW = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
TOKEN_KEYS = ('input', 'cached_input', 'output')


def tokens(input_rate, cached, output):
    return dict(zip(TOKEN_KEYS, (input_rate, cached, output))), None


def subscription(monthly, annual, credits):
    return {'monthly_billing_per_month': monthly, 'annual_billing_per_year': annual}, credits


class ExtractionTests(unittest.TestCase):
    def read(self, fixture, provider, product, model_id, expected, *,
             variant='standard', unit='usd_per_1m_tokens', period='month', replacements=()):
        body = (FIXTURES / fixture).read_text(encoding='utf-8')
        for before, after in replacements:
            body = body.replace(before, after)
        markdown = fixture.endswith('.md')
        row = dict(provider=provider, product=product, model_id=model_id, variant=variant, unit=unit,
                   source_url='https://developers.openai.com/api/docs/pricing.md' if markdown else '',
                   allowance={'period': period})
        result = extract(row, body if markdown else Document(body).root)
        self.assertEqual(result, expected)

    def test_anthropic_prompt_tiers(self):
        for variant, expected in [('prompts up to 100,000 tokens', tokens(.1, .01, .5)),
                                  ('prompts over 100,000 tokens', tokens(.5, .05, 2.5))]:
            self.read('anthropic.html', 'Anthropic', 'Claude Haiku 5.5', 'claude-haiku-5-5', expected, variant=variant)

    def test_openai_standard_excludes_batch_and_text_modality(self):
        args = ('openai.html', 'OpenAI', 'GPT-6.2 Astra', 'gpt-6.2-astra', tokens(8, .4, 40))
        self.read(*args)
        with self.assertRaises(ExtractionError):
            self.read(*args, replacements=(('data-value="standard"', 'data-value="priority"'),))
        self.read('openai.html', 'OpenAI', 'GPT Image 2.6 Sunburst', 'gpt-image-2.6-sunburst', tokens(8, 2, 30),
                  unit='usd_per_1m_image_tokens')

    def test_openai_markdown_selects_the_context_tier(self):
        for variant, expected in [('short context', tokens(1, .05, 5)), ('long context', tokens(2, .1, 7.5))]:
            self.read('openai.md', 'OpenAI', 'GPT-6.1 Terra', 'gpt-6.1-terra', expected, variant=variant)

    def test_google_paid_token_rates_and_direct_per_image_prices(self):
        self.read('google.html', 'Google', 'Gemini 4 Hydrogen', 'gemini-4-hydrogen', tokens(1.5, .075, 7.5),
                  variant='paid tier')
        self.read('google.html', 'Google', 'Gemini Nano Banana 2.1', 'gemini-nano-banana-2.1',
                  ({'1k_image': .0336, '2k_image': .0504, '4k_image': .113}, None),
                  variant='paid tier', unit='usd_per_image')

    def test_grok_rendered_rates_disambiguate_regional_payload(self):
        args = ('xai.html', 'xAI', 'Grok 4.7', 'grok-4.7', tokens(4, 1, 12))
        self.read(*args, variant='prompts of 200k tokens or more')
        with self.assertRaisesRegex(ExtractionError, 'disagree'):
            self.read(*args, variant='prompts of 200k tokens or more', replacements=(('$2.00', '$3.00'),))

    def test_meta_requires_the_exact_model_version(self):
        self.read('meta.html', 'Meta', 'Muse Ember 1.0', 'muse-ember-1.0', tokens(.3, .012, 1.5),
                  variant='over 200K input tokens')
        with self.assertRaisesRegex(ExtractionError, 'model version'):
            self.read('meta.html', 'Meta', 'Muse Ember 2.0', 'muse-ember-2.0', None, variant='over 200K input tokens')

    def test_krea_billing_and_compute_tiers(self):
        self.read('krea.html', 'Krea', 'Krea Basic', 'krea-plan-basic', subscription(9, 63, 5000),
                  variant='Basic plan', unit='usd_subscription')
        with self.assertRaisesRegex(ExtractionError, 'multiple compute tiers'):
            self.read('krea.html', 'Krea', 'Krea Max', 'krea-plan-max', None, variant='Max plan', unit='usd_subscription')

    def test_flow_generation_second_and_month(self):
        for product, model, variant, unit, expected in [
            ('Veo Lite', 'veo-3.1-lite', 'standard', 'per_generation', {'credits': 10, 'credits_ultra_subscribers': 5}),
            ('Veo Fast', 'veo-3.1-fast', 'retiring model', 'per_generation', {'credits': 20, 'credits_ultra_subscribers': 10}),
            ('Veo Quality', 'veo-3.1-quality', 'retiring model', 'per_generation', {'credits': 100, 'credits_ultra_subscribers': 100}),
            ('Omni Flash', 'omni-flash-1.2', '720p', 'per_second', {'credits': 3}),
            ('Google AI Plus', 'google-ai-plus', 'extra monthly credits', 'per_month', {'credits_per_month': 200}),
        ]:
            with self.subTest(model=model):
                self.read('flow.html', 'Google Flow', product, model, (expected, None),
                          variant=variant, unit='flow_credits_' + unit)

    def test_subscription_list_rates_and_allowances(self):
        for file, provider, plan, expected in [
            ('suno.html', 'Suno', 'Pro', subscription(10, 96, 2500)),
            ('midjourney.html', 'Midjourney', 'Basic', subscription(10, 96, 200)),
            ('elevenlabs.html', 'ElevenLabs', 'Creator', subscription(22, 220, 121000)),
        ]:
            with self.subTest(provider=provider):
                self.read(file, provider, f'{provider} {plan}', f'{provider.lower()}-plan-{plan.lower()}', expected,
                          variant=f'{plan} plan', unit='usd_subscription')
        self.read('midjourney.html', 'Midjourney', 'Extra time', 'midjourney-extra-fast-gpu', ({'per_hour': 4}, None),
                  variant='all plans', unit='usd_per_gpu_hour')


class Response(io.BytesIO):
    status = 200


class RunTests(unittest.TestCase):
    def setUp(self):
        fixture = json.loads((SCRIPTS / 'fixtures' / 'model-prices.fixture.json').read_text())
        opus = copy.deepcopy(next(r for r in fixture['rows'] if r['model_id'] == 'claude-opus-5-5'))
        self.fixture_meta = {k: v for k, v in fixture.items() if k != 'rows'}
        self.rows = [
            opus,
            {**copy.deepcopy(opus), 'id': 'changed', 'prices': {**opus['prices'], 'input': 1}},
            {**copy.deepcopy(opus), 'id': 'unknown', 'model_id': 'missing', 'product': 'Missing'},
            {**copy.deepcopy(opus), 'id': 'ended', 'effective_to': '2026-12-05'},
        ]
        self.rules = json.loads((SCRIPTS.parent / 'data' / 'model-price-rules.json').read_text())

    def test_source_is_fetched_once_and_only_full_matches_move_the_date(self):
        requested = []
        messages = []

        def open_url(request, timeout):
            self.assertEqual(request.headers['User-agent'], 'AIResourceHub/1.0')
            requested.append(request.full_url)
            if request.full_url.endswith('/robots.txt'):
                return Response(b'User-agent: *\nAllow: /docs/')
            return Response((FIXTURES / 'anthropic.html').read_bytes())

        original = copy.deepcopy(self.rows)
        snapshot = {**self.fixture_meta, 'rows': self.rows}
        freshness, pending = recheck.recheck(snapshot, self.rules, {}, NOW, Sources(open_url), messages.append)
        self.assertEqual(requested, ['https://platform.claude.com/robots.txt', self.rows[0]['source_url']])
        self.assertEqual(self.rows[0], {**original[0], 'checked_at': '2026-12-06'})
        self.assertEqual(self.rows[1], {**original[1], 'source_review': {
            'observed_at': '2026-12-06', 'prices': original[0]['prices']
        }})
        self.assertEqual(self.rows[2:], original[2:])
        self.assertEqual(snapshot['generated_at'], '2026-12-06T12:00:00Z')
        self.assertEqual(recheck.checker.check({**self.fixture_meta, 'generated_at': snapshot['generated_at'], 'rows': [self.rows[0]]}, self.rules, NOW.date())[0], [])
        self.assertEqual(freshness, {'lastRunAt': '2026-12-06T12:00:00Z', 'lastSuccessfulRunAt': '2026-12-06T12:00:00Z',
                                     'rowsConfirmed': 1, 'rowsNeedingReview': 1, 'rowsFailed': 1, 'rowsSkipped': 1})
        issue = recheck.review_body(pending, 'source_review')
        self.assertIn('published 1, source 4', issue)
        self.assertIn(self.rows[0]['source_url'], issue)
        self.assertTrue(any(message.startswith('FAILED unknown: ') for message in messages))

    def test_denied_source_keeps_dates_and_pending_review(self):
        self.rows[1]['source_review'] = {'observed_at': '2026-12-05', 'prices': self.rows[0]['prices']}
        original = copy.deepcopy(self.rows)
        requested = []

        def open_url(request, timeout):
            requested.append(request.full_url)
            return Response(b'User-agent: *\nDisallow: /docs/*/about-claude/pricing$')

        previous = {'lastSuccessfulRunAt': '2026-12-05T12:00:00Z'}
        snapshot = {**self.fixture_meta, 'rows': self.rows}
        freshness, pending = recheck.recheck(snapshot, self.rules, previous, NOW, Sources(open_url), lambda _: None)
        self.assertEqual(requested, ['https://platform.claude.com/robots.txt'])
        self.assertEqual(self.rows, original)
        self.assertEqual(snapshot['generated_at'], self.fixture_meta['generated_at'])
        self.assertEqual(freshness['lastSuccessfulRunAt'], previous['lastSuccessfulRunAt'])
        self.assertEqual(freshness['rowsFailed'], 3)
        self.assertEqual(pending, [self.rows[1]])


class SourceTests(unittest.TestCase):
    def test_robots_wildcards_agent_specific_and_longest_match(self):
        policy = ('User-agent: *\nDisallow: /\n\nUser-agent: AIResourceHub\nDisallow: /docs/*.md$\n'
                  'User-agent: AIResourceHub\nAllow: /docs/public.md$\n')
        self.assertTrue(robots_allows(policy, '/docs/public.md'))
        self.assertFalse(robots_allows(policy, '/docs/pricing.md'))
        self.assertFalse(robots_allows(policy, '/docs/%70ricing.md'))
        self.assertTrue(robots_allows(policy, '/docs/pricing.md?locale=en'))

    def test_redirect_checks_robots_before_following_and_caches_http_error(self):
        calls = []

        def open_url(request, timeout):
            url = request.full_url
            calls.append(url)
            if url == 'https://old.example/p':
                raise HTTPError(url, 301, 'moved', {'Location': 'https://new.example/p'}, io.BytesIO())
            if url.endswith('/robots.txt'):
                return Response(b'User-agent: *\nAllow: /')
            raise HTTPError(url, 503, 'unavailable', {}, io.BytesIO())

        sources = Sources(open_url)
        for _ in range(2):
            with self.assertRaisesRegex(SourceError, '503'):
                sources.fetch('https://old.example/p', ['old.example', 'new.example'])
        self.assertEqual(calls, ['https://old.example/robots.txt', 'https://old.example/p',
                                 'https://new.example/robots.txt', 'https://new.example/p'])


if __name__ == '__main__':
    unittest.main()
