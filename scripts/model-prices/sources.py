"""Fetch each approved source once, checking robots.txt before every hop."""

import re
from functools import lru_cache
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urldefrag, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

AGENT = "AIResourceHub"
MAX_BYTES = 24 * 1024 * 1024
REDIRECTS = {301, 302, 303, 307, 308}


class SourceError(ValueError):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def robots_path(path):
    # RFC 9309 compares octets. Decode percent-encoded unreserved characters only.
    def normalise(match):
        char = chr(int(match[0][1:], 16))
        return char if re.fullmatch(r'[a-zA-Z0-9._~-]', char) else match[0].upper()
    return re.sub(r'%[0-9a-fA-F]{2}', normalise, quote(path, safe="/%?=&:*+$;,@!~'()[]"))


def robots_allows(body, path):
    agents, rules, groups = [], [], []
    seen_rule = False
    for line in body.lstrip('\ufeff').splitlines():
        key, _, value = line.partition('#')[0].partition(':')
        key, value = key.strip().lower(), value.strip()
        if key == 'user-agent':
            if seen_rule:
                groups.append((agents, rules))
                agents, rules, seen_rule = [], [], False
            agents.append(value.lower())
        elif key in {'allow', 'disallow'} and agents:
            seen_rule = True
            if value.startswith('/'):
                rules.append((robots_path(value), key == 'allow'))
    groups.append((agents, rules))
    matching = [rules for agents, rules in groups if AGENT.lower() in agents]
    if not matching:
        matching = [rules for agents, rules in groups if '*' in agents]
    matches = []
    for rules in matching:
        for pattern, allow in rules:
            end = pattern.endswith('$')
            value = pattern[:-1] if end else pattern
            regex = '.*'.join(map(re.escape, value.split('*')))
            if re.match(regex + (r'\Z' if end else ''), robots_path(path)):
                matches.append((len(value.replace('*', '')), allow))
    return max(matches, default=(0, True))[1]


class Sources:
    def __init__(self, opener=None):
        self.opener = opener or build_opener(NoRedirect()).open

    @lru_cache(maxsize=None)
    def request(self, url):
        # Cache failures as results too. A failed request is still a request.
        try:
            with self.opener(Request(url, headers={'User-Agent': f'{AGENT}/1.0'}), timeout=15) as response:
                body = response.read(MAX_BYTES + 1)
                if len(body) > MAX_BYTES:
                    return None, '', 'response exceeded size limit'
                return response.status, body.decode('utf-8', errors='replace'), ''
        except HTTPError as error:
            with error:
                return error.code, '', error.headers.get('Location', '') if error.code in REDIRECTS else ''
        except (URLError, OSError, ValueError) as error:
            return None, '', str(error)

    @staticmethod
    def approved(url, hosts):
        parts = urlsplit(url)
        return (parts.scheme == 'https' and parts.hostname in hosts and not
                (parts.username or parts.password or parts.port))

    @lru_cache(maxsize=None)
    def robots(self, origin, hosts):
        url = origin + '/robots.txt'
        for _ in range(6):
            status, body, detail = self.request(url)
            if status == 200:
                return body, None
            if status in {404, 410}:
                return '', None
            if status not in REDIRECTS:
                return '', f'robots.txt unavailable ({status or detail})'
            url = urldefrag(urljoin(url, detail)).url
            if not self.approved(url, hosts):
                return '', 'robots.txt redirects outside its approved host'
        return '', 'robots.txt redirect limit reached'

    def fetch(self, url, hosts):
        url = urldefrag(url).url
        for _ in range(6):
            if not self.approved(url, hosts):
                raise SourceError('source redirects outside its approved hosts')
            parts = urlsplit(url)
            rules, error = self.robots(f'{parts.scheme}://{parts.netloc}', tuple(hosts))
            if error:
                raise SourceError(error)
            path = parts.path or '/'
            if parts.query:
                path += '?' + parts.query
            if not robots_allows(rules, path):
                raise SourceError('robots.txt disallows this URL')
            status, body, detail = self.request(url)
            if status == 200:
                return body
            if status not in REDIRECTS:
                raise SourceError(f'pricing source unavailable ({status or detail})')
            url = urldefrag(urljoin(url, detail)).url
        raise SourceError('source redirect limit reached')
