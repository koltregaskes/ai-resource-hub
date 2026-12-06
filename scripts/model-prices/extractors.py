"""Read provider prices from labelled rows, columns and billing terms."""

import json
import re
from dataclasses import dataclass, field
from decimal import Decimal
from html.parser import HTMLParser


class ExtractionError(ValueError):
    pass


def one(values, label):
    matches = list(values)
    if len(matches) != 1:
        raise ExtractionError(f'{label}: expected one match, found {len(matches)}')
    return matches[0]


@dataclass(eq=False)
class Element:
    tag: str
    attrs: dict = field(default_factory=dict)
    parent: object = None
    children: list = field(default_factory=list)

    def find(self, *tags):
        for child in self.children:
            if isinstance(child, Element):
                if not tags or child.tag in tags:
                    yield child
                yield from child.find(*tags)

    def ancestors(self):
        node = self.parent
        while node:
            yield node
            node = node.parent

    @property
    def text(self):
        if self.tag in {'script', 'style', 'template', 'svg'}:
            return ''
        parts = (child.text if isinstance(child, Element) else child for child in self.children)
        return ' '.join(' '.join(parts).split())


class Document(HTMLParser):
    VOID = set('area base br col embed hr img input link meta param source track wbr'.split())

    def __init__(self, body):
        super().__init__(convert_charrefs=True)
        self.root = Element('document')
        self.node = self.root
        self.feed(body)
        self.close()

    def handle_starttag(self, tag, attrs):
        child = Element(tag, dict(attrs), self.node)
        self.node.children.append(child)
        if tag not in self.VOID:
            self.node = child

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        node = self.node
        while node.parent:
            if node.tag == tag:
                self.node = node.parent
                return
            node = node.parent

    def handle_data(self, data):
        self.node.children.append(data)


def table_rows(table):
    """Expand vertically merged model/variant labels, leaving group headers intact."""
    spans = {}
    for tr in table.find('tr'):
        cells = [c for c in tr.children if isinstance(c, Element) and c.tag in {'td', 'th'}]
        if not cells:
            continue
        row = []
        column = 0
        while cells or spans:
            if column in spans:
                text, remaining = spans[column]
                if remaining == 1:
                    del spans[column]
                else:
                    spans[column] = text, remaining - 1
            elif cells:
                cell = cells.pop(0)
                text = cell.text
                rowspan = cell.attrs.get('rowspan', '1')
                if rowspan.isdecimal() and 1 < int(rowspan) <= 100:
                    spans[column] = text, int(rowspan) - 1
            else:
                if column > max(spans):
                    break
                text = ''
            row.append(text)
            column += 1
        yield row


NUMBER = r'(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?'
USD = rf'\$\s*({NUMBER})'
TOKEN_COLUMNS = {'input': 'Input', 'cached_input': 'Cached input', 'output': 'Output'}


def amount(value):
    decimal = Decimal(value.replace(',', ''))
    number = int(decimal) if decimal == decimal.to_integral_value() else float(decimal)
    if Decimal(str(number)) != decimal:
        raise ExtractionError('source price cannot be represented without rounding')
    return number


def read(pattern, text, label):
    match = re.fullmatch(pattern, text, re.IGNORECASE)
    if not match:
        raise ExtractionError(f'{label}: missing or unclear rate')
    return amount(match[1])


def money(text):
    return read(USD, text, 'USD')


def columns(headers, row, labels, parse=money):
    if len(headers) != len(row) or any(headers.count(label) != 1 for label in labels.values()):
        raise ExtractionError('pricing table columns changed')
    return {key: parse(row[headers.index(label)]) for key, label in labels.items()}


def tables(root):
    return [list(table_rows(table)) for table in root.find('table')]


def section_table(root, heading, label):
    # Help and docs pages place the table after its section heading (sometimes
    # inside a wrapper). Stop at the next heading to avoid borrowing a rate.
    nodes = list(root.find('h2', 'h3', 'h4', 'table'))
    index = one((i for i, node in enumerate(nodes) if node.tag == heading and label(node)), 'pricing heading')
    heading_node = nodes[index]
    table = one((node for node in nodes[index + 1:index + 2] if node.tag == 'table'), 'section table')
    return heading_node, list(table_rows(table))


def anthropic(row, root):
    header = ['Name', 'Input', 'Output', '5m writes', '1h writes', 'Hits and refreshes']
    table = one((t for t in tables(root) if t[:2] == [
        ['Model', 'Base tokens', 'Prompt caching'], header
    ]), 'Claude standard model table')
    suffix = '' if row['variant'] == 'standard' else f' for {row["variant"]}'
    pattern = rf'{USD}\s*/\s*MTok{re.escape(suffix)}'
    model = re.compile(rf'^{re.escape(row["product"])}(?: |$)')
    cells = one((c for c in table[2:] if len(c) == len(header) and model.match(c[0])
                 and re.fullmatch(pattern, c[1], re.IGNORECASE)), 'Claude model and prompt tier')
    labels = {**TOKEN_COLUMNS, 'cached_input': 'Hits and refreshes'}
    values = columns(header, cells, labels, lambda text: read(
        rf'{USD}\s*/\s*MTok(?:{re.escape(suffix)})?', text, 'USD per million tokens'
    ))
    return values, None


def openai(row, root):
    image = row['unit'] == 'usd_per_1m_image_tokens'
    if row['variant'] != 'standard' or row['unit'] not in {'usd_per_1m_tokens', 'usd_per_1m_image_tokens'}:
        raise ExtractionError('OpenAI table requires Standard token rates')
    headers = ['Model', 'Modality', 'Input', 'Output', 'Cached input'] if image else [
        'Model', 'Input', 'Output', 'Cached input', '30m write', '12h write'
    ]
    export = 'GroupedPricingTable' if image else 'TextTokenPricingTables'
    candidates = []
    unit_label = ''
    switcher_id = 'multimodal-image-pricing' if image else 'latest-pricing'
    for table in root.find('small', 'table'):
        if table.tag == 'small':
            if 'pricing-switcher-meta' in table.attrs.get('class', '').split():
                unit_label = table.text
            continue
        if unit_label not in {'Prices per 1M tokens.', 'Prices per 1M tokens unless noted.'}:
            continue
        ancestors = list(table.ancestors())
        if not any(a.attrs.get('data-content-switcher-id') == switcher_id for a in ancestors):
            continue
        if not any(a.attrs.get('component-export') == export for a in ancestors):
            continue
        pane = next((a for a in ancestors if 'data-content-switcher-pane' in a.attrs), None)
        if not pane or pane.attrs.get('data-value') != 'standard':
            continue
        entries = list(table_rows(table))
        if headers in entries[:2]:
            candidates.extend(c for c in entries[entries.index(headers) + 1:]
                              if len(c) == len(headers) and c[0] == row['model_id']
                              and (not image or c[1] == 'Image'))
    cells = one(candidates, 'OpenAI Standard model and modality')
    return columns(headers, cells, TOKEN_COLUMNS), None


def openai_markdown(row, body):
    if row['unit'] != 'usd_per_1m_tokens' or row['variant'] not in {'short context', 'long context'}:
        raise ExtractionError('OpenAI Markdown table requires a short or long token context rate')
    block = one(re.findall(r'^### Standard pricing data\s*\n((?:\|[^\n]+\n)+)',
                           body, flags=re.MULTILINE), 'OpenAI Standard markdown table')
    if 'Prices per 1M tokens.' not in body[:body.index(block)]:
        raise ExtractionError('OpenAI token pricing unit missing')
    cells = [[cell.strip() for cell in line.strip('|').split('|')] for line in block.splitlines()]
    header = cells[0]
    model = one((c for c in cells[2:] if c[0] == row['model_id']), 'OpenAI Standard context model')
    labels = {key: f'{row["variant"].capitalize()} {label.lower()}' for key, label in TOKEN_COLUMNS.items()}
    return columns(header, model, labels), None


def meta(row, root):
    family = re.sub(r' [0-9.]+$', '', row['product'])
    heading = family.lower().replace(' ', '-') + '-pricing'
    model_heading, table = section_table(root, 'h3', lambda node: node.attrs.get('id') == heading and node.text == family)
    siblings = iter(model_heading.parent.children)
    for node in siblings:
        if node is model_heading:
            break
    for node in siblings:
        if isinstance(node, Element):
            if node.tag != 'p' or row['model_id'] not in {code.text for code in node.find('code')}:
                raise ExtractionError('Meta table does not list this model version')
            break
    else:
        raise ExtractionError('Meta table is missing its model version')
    column = 'Standard mode' if row['variant'] == 'standard' else row['variant'].capitalize().replace('200k', '200K')
    label = column + ' (per 1M tokens)'
    index = one((i for i, text in enumerate(table[0]) if text == label), 'Meta token billing tier')
    prices = {}
    for key, usage in TOKEN_COLUMNS.items():
        cells = one((c for c in table[1:] if len(c) == len(table[0]) and c[0] == usage), f'Meta {usage}')
        prices[key] = money(cells[index])
    return prices, None


def midjourney(row, root):
    table = one((t for t in tables(root) if t and 'Basic Plan' in t[0]
                 and all(any(c[0] == label for c in t) for label in ('Monthly Price', 'Annual Price', 'Fast GPU Time'))),
                'Midjourney plan comparison')
    if row['unit'] == 'usd_per_gpu_hour':
        cells = one((c[1:] for c in table if c[0] == 'Purchase Extra GPU Time'
                     and len(c) == len(table[0])), 'extra GPU time')
        prices = {read(rf'{USD}\s*/\s*hr', cell, 'USD per GPU hour') for cell in cells}
        return {'per_hour': one(prices, 'shared extra GPU hourly rate')}, None
    index = one((i for i, text in enumerate(table[0]) if text.casefold() == row['variant'].casefold()), 'Midjourney plan')
    def cell(label):
        return one((c[index] for c in table if len(c) == len(table[0]) and c[0] == label), label)
    gpu = cell('Fast GPU Time')
    explicit = re.fullmatch(rf'{NUMBER} hr/month \(({NUMBER}) minutes\)', gpu)
    minutes = amount(explicit[1]) if explicit else 60 * read(rf'({NUMBER}) hr/month', gpu, 'monthly GPU hours')
    prices = {
        'monthly_billing_per_month': money(cell('Monthly Price')),
        'annual_billing_per_year': read(rf'{USD} \(\$\s*{NUMBER} / month\)', cell('Annual Price'), 'annual USD total')
    }
    return prices, minutes


def flow(row, root):
    if row['unit'] == 'flow_credits_per_month':
        pattern = rf'{re.escape(row["product"])} subscribers receive an extra ({NUMBER}) Google Flow credits each month\.'
        text = one((n.text for n in root.find('li') if re.fullmatch(pattern, n.text)), 'Flow subscription credit allowance')
        return {'credits_per_month': read(pattern, text, 'monthly Flow credits')}, None
    if row['unit'] == 'flow_credits_per_second':
        _, table = section_table(root, 'h3', lambda node: node.text == 'Omni Flash 1.2 credit costs')
        price = one((c[3] for c in table if c[:3] == [
            'Generate or edit videos up to 10s', 'All users', row['variant']
        ] and len(c) == 4), 'Omni Flash resolution and duration')
        return {'credits': read(r'(\d+) credits? per second', price, 'Flow credits per second')}, None
    if row['model_id'] == 'veo-3.1-lite':
        _, table = section_table(root, 'h3', lambda node: node.text == 'Veo 3.1 Lite credit costs')
        prices = {}
        for key, tier in [('credits', 'All other users'), ('credits_ultra_subscribers', 'Google AI Ultra subscribers')]:
            text = one((c[3] for c in table if len(c) == 4 and c[:3] == [
                'Generate 4s, 6s, or 8s videos', tier, '720p'
            ]), f'Veo 3.1 Lite {tier}')
            prices[key] = read(r'(\d+) credits?', text, 'Flow credits per generation')
        return prices, None
    _, table = section_table(root, 'h3', lambda node: node.text == 'Retiring Google Flow model credit costs')
    model, duration = {
        'veo-3.1-fast': ('Veo 3.1 - Fast', '4s, 6s, 8s videos'),
        'veo-3.1-quality': ('Veo 3.1 - Quality', '8s videos')
    }[row['model_id']]
    text = one((c[2] for c in table if c[:2] == [model, duration] and len(c) == 3), 'retiring Veo model and duration')
    all_users = re.fullmatch(r'All users: (\d+)', text)
    if all_users:
        return dict.fromkeys(('credits', 'credits_ultra_subscribers'), int(all_users[1])), None
    tiers = re.fullmatch(r'Non-Ultra subscribers: (\d+) Ultra subscribers: (\d+)', text)
    if not tiers:
        raise ExtractionError('retiring Veo subscriber tiers missing')
    return {'credits': int(tiers[1]), 'credits_ultra_subscribers': int(tiers[2])}, None


def krea(row, root):
    label = 'List prices in US dollars, before any discount or promotion:'
    intro = one((n for n in root.find('p') if n.text == label), 'Krea USD list price section')
    plan = row['variant'].removesuffix(' plan')
    if sum(n.text.startswith(f'{plan} ') for n in intro.parent.find('p')) > 1:
        raise ExtractionError(f'{plan} has multiple compute tiers; row has no tier')
    lines = (n.text for n in intro.parent.find('p') if n.text.startswith(f'{plan}:'))
    text = one(lines, 'Krea named plan')
    period = row['allowance']['period']
    credits = rf', with ({NUMBER}) compute units per {period}\.'
    if plan == 'Free':
        match = re.fullmatch(rf'Free: {USD}{credits}', text)
        if match:
            return {'monthly_billing_per_month': amount(match[1])}, amount(match[2])
    else:
        match = re.fullmatch(rf'{re.escape(plan)}: {USD} per month billed monthly, or {USD} per month billed yearly{credits}', text)
        if match:
            annual = Decimal(match[2].replace(',', '')) * 12
            return {'monthly_billing_per_month': amount(match[1]),
                    'annual_billing_per_year': amount(str(annual))}, amount(match[3])
    raise ExtractionError('Krea billing terms or compute allowance missing')


def suno(row, root):
    if row['unit'] != 'usd_subscription':
        raise ExtractionError('Suno pricing page does not specify the credits charged per song')
    plan = row['variant'].removesuffix(' plan')
    card = one((n.parent for n in root.find('h2') if n.text == plan and n.parent.tag == 'li'),
               'Suno plan card')
    if plan == 'Free':
        monthly = one((n.text for n in card.find('span') if re.fullmatch(rf'{USD} / month', n.text)),
                      'Suno free monthly rate')
        prices = {'monthly_billing_per_month': read(rf'{USD} / month', monthly, 'monthly USD')}
    else:
        monthly = one((n.text for n in card.find('span') if 'line-through' in n.attrs.get('class', '').split()
                       and re.fullmatch(USD, n.text)), 'Suno annual view monthly list rate')
        annual = one((n.text for n in card.find('span') if n.text.startswith('Billed $')), 'Suno annual billing total')
        prices = {'monthly_billing_per_month': money(monthly),
                  'annual_billing_per_year': read(rf'Billed {USD}/year', annual, 'annual USD total')}
    credits = rf'({NUMBER}) song credits per {row["allowance"]["period"]}'
    allowance = one((n.text for n in card.find('span') if re.fullmatch(credits, n.text)), 'Suno song credit allowance')
    return prices, read(credits, allowance, 'Suno credits')


def elevenlabs(row, root):
    plan = row['variant'].removesuffix(' plan')
    heading = one((n for n in root.find('h3') if n.text == plan), 'ElevenLabs plan heading')
    card = one((n for n in heading.ancestors() if 'tw-h-full' in n.attrs.get('class', '').split()
                and len(list(n.find('h3'))) == 1), 'ElevenLabs plan card')
    text = card.text
    if plan == 'Free':
        monthly = one(re.findall(rf'^Free {USD} /mo\b', text), 'ElevenLabs free monthly rate')
        prices = {'monthly_billing_per_month': amount(monthly)}
    else:
        monthly = one(re.findall(
            rf'Billed monthly (?:\$\s*{NUMBER} first month Then )?{USD} (?:/mo|per month) Billed yearly',
            text
        ), 'ElevenLabs monthly list rate after promotion')
        annual = one(re.findall(rf'Billed yearly, {USD} a year\b', text), 'ElevenLabs annual billing total')
        prices = {'monthly_billing_per_month': amount(monthly), 'annual_billing_per_year': amount(annual)}
    pattern = rf'({NUMBER})([kM]?) credits per {row["allowance"]["period"]}'
    value, suffix = one(re.findall(pattern, text), 'ElevenLabs credit allowance')
    credits = Decimal(value.replace(',', '')) * {'': 1, 'k': 1000, 'M': 1000000}[suffix]
    return prices, int(credits) if credits == credits.to_integral_value() else float(credits)


def google(row, root):
    if row['variant'] != 'paid tier':
        raise ExtractionError('Gemini extractor requires the paid tier')
    # The official page includes its Markdown/shortcodes in a preformatted element.
    model = re.escape(row['model_id'])
    heading = rf'^## [^\n]*\{{% id="{model}" %\}}[^\n]*\n'
    sections = []
    for node in root.find('pre'):
        text = ''.join(child for child in node.children if isinstance(child, str))
        sections.extend(re.findall(heading + r'(.*?)(?=^## |\Z)', text, re.MULTILINE | re.DOTALL))
    section = one(sections, 'Gemini model pricing section in documentation')
    standard = one(re.findall(r'{% tab title="Standard" %}(.*?){% /tab %}', section, re.DOTALL),
                   'Gemini Standard pricing tab')
    table = one(re.findall(r'{% table %}(.*?){% /table %}', standard, re.DOTALL), 'Gemini Standard pricing table')
    entries = [re.split(r'^\s*\* ', part.strip(), flags=re.MULTILINE)[1:]
               for part in re.split(r'^\s*---\s*$', table, flags=re.MULTILINE)]
    header = [cell.strip() for cell in entries[0]]
    if header != ['Feature', 'Free Tier', 'Paid Tier, per 1M tokens in USD']:
        raise ExtractionError('Gemini paid-tier billing unit missing')

    def paid(label):
        return one((entry[2].strip() for entry in entries[1:] if len(entry) == 3 and entry[0].strip() == label),
                   f'Gemini paid-tier {label}')

    if row['unit'] == 'usd_per_image':
        text = paid('Output price')
        return {f'{size.lower()}_image': amount(one(re.findall(rf'{USD} per {size} image\b', text), size))
                for size in ('1K', '2K', '4K')}, None
    if row['unit'] != 'usd_per_1m_tokens':
        raise ExtractionError('Gemini video price has no unambiguous per-second rate')
    return {
        'input': money(paid('Input price')),
        'cached_input': read(rf'{USD}\s+Implicit caching only \(explicit caching is not supported\)\.',
                             paid('Context caching price'), 'Gemini implicit cache rate'),
        'output': money(paid('Output price (including thinking tokens)')),
    }, None


def xai(row, root):
    if row['unit'] != 'usd_per_1m_tokens':
        raise ExtractionError('Grok media prices vary by resolution or quality; row does not specify a tier')
    prefix = 'globalThis.__XAI_PUBLIC_MODELS__='
    data = one((child[len(prefix):].strip().removesuffix(';') for n in root.find('script')
                for child in n.children if isinstance(child, str) and child.startswith(prefix)), 'Grok public model prices')
    configs = json.loads(data).get('clusterConfigs', [])
    models = [model for config in configs for model in config.get('languageModels', [])
              if model.get('name') == row['model_id']]

    def rate(model, key):
        value = model.get(key)
        if not isinstance(value, str) or not value.isascii() or not value.isdecimal():
            raise ExtractionError(f'Grok {key} unavailable')
        # The payload encodes 10^-10 USD per token. Verify the scale against
        # the model card's rendered USD per million input and output rates.
        return amount(str(Decimal(value) / 10000))

    heading = one((n for n in root.find('h3') if n.text == row['product']), 'Grok model card')
    card = next((n for n in heading.ancestors() if re.search(r'Input \$', n.text)), None)
    if not card:
        raise ExtractionError('Grok rendered rate unit missing')
    input_key, output_key = 'promptTextTokenPrice', 'completionTextTokenPrice'
    rendered = {
        key: amount(one(re.findall(rf'{label} {USD} / 1M tokens\b', card.text), f'Grok rendered {label}'))
        for label, key in [('Input', input_key), ('Output', output_key)]
    }
    matching = [model for model in models if all(rate(model, key) == value for key, value in rendered.items())]
    if not matching:
        raise ExtractionError('Grok public payload and rendered USD rates disagree')
    if {model.get('longContextThreshold') for model in matching} != {'200000'}:
        raise ExtractionError('Grok context tier threshold differs or is missing')
    keys = {
        'prompts under 200k tokens': [input_key, 'cachedPromptTokenPrice', output_key],
        'prompts of 200k tokens or more': [
            'promptTextTokenPriceLongContext', 'cachedPromptTokenPriceLongContext', 'completionTokenPriceLongContext'
        ],
    }.get(row['variant'])
    if keys is None:
        raise ExtractionError('Grok context tier is not supported')
    values = one({tuple(rate(model, key) for key in keys) for model in matching},
                 'Grok pricing tiers matching the rendered list rates')
    return dict(zip(TOKEN_COLUMNS, values)), None


EXTRACTORS = {
    'Anthropic': anthropic, 'OpenAI': openai, 'Meta': meta, 'Google': google, 'xAI': xai,
    'Google Flow': flow, 'Krea': krea, 'Suno': suno, 'Midjourney': midjourney, 'ElevenLabs': elevenlabs,
}


def extract(row, document):
    provider = row['provider']
    if provider == 'OpenAI' and row['source_url'].endswith('.md'):
        return openai_markdown(row, document)
    fn = EXTRACTORS.get(provider)
    if fn is None:
        raise ExtractionError('no extractor for this provider')
    return fn(row, document)
