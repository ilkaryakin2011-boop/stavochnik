"""HTTP GET с паузой. Общий транспорт, не общие матчи."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request

_UA = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json",
    "Referer": "https://bo3.gg/",
}


def get_json(url: str, pause: float = 0.35, attempts: int = 4) -> dict | list:
    last_error: Exception | None = None
    for attempt in range(attempts):
        request = urllib.request.Request(url, headers=_UA)
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                payload = json.loads(response.read().decode())
            if pause:
                time.sleep(pause)
            return payload
        except urllib.error.HTTPError as error:
            last_error = error
            if error.code == 429:
                time.sleep(8.0 * (attempt + 1))
                continue
            if error.code in (500, 502, 503):
                time.sleep(1.5 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
            last_error = error
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"не удалось прочитать {url}") from last_error
