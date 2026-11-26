# Providers

Provider definitions live in `src/providers.ts`.
Adapters own feed parsing. Screens receive normalized data and contain no provider-specific parsing rules.
Paths in this guide are relative to the repository root.

## Adapter contracts

Every provider has a stable `id`, full `name`, `base` URL, `read` adapter, and component `aliases`.
The live adapter returns a `Summary` and may also return `History`.
An optional `history` adapter fetches independent history.
An optional `fallback` resolves component names when the feed omits them.
An optional `unit` labels counts that do not represent incidents.

`Summary` and `History` are defined in `src/status.ts`.
See [architecture](architecture.md) for polling, retry, and persistence rules.

## Statuspage: GitHub, Anthropic, and Jira

These providers share `src/statuspage.ts`. Live checks stream `/api/v2/summary.json` in a single request, skipping components and scheduled maintenance, and use in-memory ETags (`If-None-Match`) so unchanged polls return `304 Not Modified`. Independent history streams the full incident list.
History uses persisted ETags only after a complete, successful parse.

Jira uses the shared Statuspage adapter. It streams `/api/v2/summary.json` first, then streams the full incident history separately. Component aliases shorten names for the cards (for example, Viewing content → Content and Automation for Jira → Automate). One incident can produce several component cards, but still counts as one incident. Its enable toggle and both refresh overrides use the standard settings. The blue logo is stored directly in `src/images/jira.png`. The editor shows Jira's original status-page mark for reference.

## OpenAI

OpenAI uses `src/openai.ts` because its API has no unresolved-incidents endpoint and omits component names. The adapter streams its recent incidents and joins active records to Atom components by incident ID. Missing component lists fall back to the provider name rather than guessing.

Live status and history come from the same response, on the live schedule.
Component lookup cancels its Atom reader after complete entries for all active incidents.
A missing or cut-off active entry fails the check. Unrelated history need not finish first.
OpenAI downloads get no immediate retry; a cut-off incident list or feed waits for the normal backoff.

## Futbol: reported IP blocks

**Futbol** reads [Hay ahora futbol's combined IP list](https://hayahora.futbol/estado/blocked-any.txt). A nonempty list shows a red status and the number of reported blocked IPs. An empty list shows healthy status. This combines observations across operators; it does not test whether your own connection blocks those IPs.

The feed has no incident times, so Futbol shows no duration or incident cards. Its daily strip records only checks made by Uptime: red when any block was observed that day, green when checked without blocks, and no column for unobserved days. Recovery preserves an earlier red observation on the same day. There is no separate history request.

Futbol counts non-empty lines directly from response bytes. It does not decode text
or parse IP addresses. It handles CRLF, blank lines, and a final line without a newline.
Content-Length is required and checked. Missing length, compressed bodies, and HTTP
errors fail the check. A short body gets up to two immediate retries.
Saved data stays intact on failure.

The adapter reports IP counts through `Summary.count` and `Provider.unit`.
It does not invent incident dates or timed cards.
See [Futbol's layout](ux.md#futbol) for its count header.

The 16×16 football uses white and dim white pixels in `src/images/futbol.png`. Futbol is enabled by default and inherits the global live-check interval.

## AWS

AWS uses `src/aws.ts` with separate live and independent history jobs. Live checks stream `https://health.aws.amazon.com/public/currentevents` directly in raw UTF-16BE bytes via native `indexOf('"')` (with UTF-8/UTF-16LE fallback), decoding only the small kept scalar fields and skipping `event_log`/`impacted_services` without decoding prose. Independent history streams `https://health.aws.amazon.com/public/events` on the history schedule, scanning `metadata` directly in raw UTF-16BE bytes via native `indexOf(':')` to extract AWS status codes (`0`–`3`). The **Ignore Middle East** setting under `Providers → AWS` (enabled by default) ignores Bahrain (`me-south-1`) and UAE (`me-central-1`) incidents in both live and history views; changing it invalidates the cached AWS snapshot on next launch.

## Azure

Azure uses `src/azure.ts`. Live checks stream the official RSS 2.0 feed at `https://azure.status.microsoft/en-us/status/feed/`, extracting active `<item>` entries and excluding mitigated/resolved items. Independent history streams the Post-Incident Review fragment at `https://azure.status.microsoft/en-us/statushistoryapi/` on the history schedule, scanning raw bytes with native `indexOf('h')` so unused PIR prose is never decoded to JS strings, and verifies the trailing `wa-historyResult-count` sentinel against parsed entries.

## GCP

GCP uses `src/gcp.ts` to stream `https://status.cloud.google.com/incidents.json` on the live schedule. It discards `updates` and `most_recent_update` prose, skips `affected_products` on resolved history, extracts up to six `affected_products` titles on active incidents, and persists `Last-Modified` (`If-Modified-Since`) in `history.etag` so unchanged same-day polls — including across restarts — return `304 Not Modified`.

## Add a provider

Add a definition in `src/providers.ts`: stable ID, full name, status-page URL, data adapter, optional history adapter, and component aliases (`aliases`). Add its 16×16 logo as `src/images/<id>.png`; screens use the provider ID for its asset name. Common Statuspage providers reuse `src/statuspage.ts`. A new feed format gets its own adapter and returns the same `Summary` and `History` types.

Add captured feed fixtures and parser tests for a new adapter.
The runtime creates a separate cache key for each provider.
The build creates its Enabled toggle, name assets, and supported interval overrides.
The provider's adapters determine whether an independent History control appears.
See [development](development.md) for generated settings and artwork rules.

## Feed references

- [GitHub Status API](https://www.githubstatus.com/api/v2)
- [OpenAI Status](https://status.openai.com/)
- [Anthropic Status](https://status.claude.com/)
- [Jira Status API](https://jira-software.status.atlassian.com/api)
- [Hay ahora futbol combined IP list](https://hayahora.futbol/estado/blocked-any.txt)
- [AWS Health Dashboard current events](https://health.aws.amazon.com/public/currentevents) and [history events](https://health.aws.amazon.com/public/events)
- [Azure Status RSS feed](https://azure.status.microsoft/en-us/status/feed/) and [Azure Status history](https://azure.status.microsoft/en-us/statushistoryapi/)
- [Google Cloud Service Health incidents](https://status.cloud.google.com/incidents.json)
