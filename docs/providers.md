# Providers

Provider definitions live in `src/providers.ts`.
Adapters own feed parsing. Screens receive normalized data and contain no provider-specific parsing rules.
Paths in this guide are relative to the repository root.

## Adapter contracts

Every provider has a stable `id`, full `name`, `base` URL, `read` adapter, and component `aliases`.
The live adapter returns a `Summary`, or `unchanged` after a `304 Not Modified`. Uptime fetches no incident history.
An optional `fallback` resolves component names when the feed omits them.
An optional `unit` labels counts that do not represent incidents.

`Summary` is defined in `src/status.ts`.
See [architecture](architecture.md) for polling, retry, and persistence rules.

## Statuspage: GitHub, Anthropic, and Jira

These providers share `src/statuspage.ts`. Live checks stream `/api/v2/summary.json` in a single request, skipping components and scheduled maintenance, and use in-memory ETags (`If-None-Match`) so unchanged polls return `304 Not Modified`.

Jira uses the shared Statuspage adapter. It streams `/api/v2/summary.json`. Component aliases shorten names for the cards (for example, Viewing content → Content and Automation for Jira → Automate). One incident can produce several component cards, but still counts as one incident. Its enable toggle and refresh override use the standard settings. The blue logo is stored directly in `src/images/jira.png`. The editor shows Jira's original status-page mark for reference.

## OpenAI

OpenAI uses `src/openai.ts` because its API has no unresolved-incidents endpoint and omits component names. The adapter streams its recent incidents and joins active records to Atom components by incident ID. Missing component lists fall back to the provider name rather than guessing.

It keeps only unresolved incidents from the list, and sends the last ETag so an unchanged list returns `304 Not Modified`.
Component lookup cancels its Atom reader after complete entries for all active incidents.
A missing or cut-off active entry fails the check. Older entries need not finish first.
OpenAI downloads get no immediate retry; a cut-off incident list or feed waits for the normal backoff.

## Futbol: reported IP blocks

**Futbol** reads [Hay ahora futbol's combined IP list](https://hayahora.futbol/estado/blocked-any.txt). A nonempty list shows a red status and the number of reported blocked IPs. An empty list shows healthy status. This combines observations across operators; it does not test whether your own connection blocks those IPs.

The feed has no incident times, so Futbol shows no duration or incident cards.

Futbol counts non-empty lines directly from response bytes. It does not decode text
or parse IP addresses. It handles CRLF, blank lines, and a final line without a newline.
Content-Length is required and checked. Missing length, compressed bodies, and HTTP
errors fail the check. A short body gets up to two immediate retries.
Saved data stays intact on failure.

The adapter reports IP counts through `Summary.count` and `Provider.unit`.
It does not invent incident dates or timed cards.
See [Futbol's layout](ux.md#futbol) for its count.

The 16×16 football uses white and dim white pixels in `src/images/futbol.png`. Futbol is enabled by default and inherits the global Refresh interval.

## AWS

AWS uses `src/aws.ts`. Live checks stream `https://health.aws.amazon.com/public/currentevents` directly in raw UTF-16BE bytes via native `indexOf('"')` (with UTF-8/UTF-16LE fallback), decoding only the small kept scalar fields and skipping `event_log`/`impacted_services` without decoding prose. The **Ignore Middle East** setting under `Providers → AWS` (enabled by default) ignores Bahrain (`me-south-1`) and UAE (`me-central-1`) incidents; changing it invalidates the saved AWS status on next launch.

## Azure

Azure uses `src/azure.ts`. Live checks stream the official RSS 2.0 feed at `https://azure.status.microsoft/en-us/status/feed/`, extracting active `<item>` entries and excluding mitigated/resolved items.

## GCP

GCP uses `src/gcp.ts` to stream `https://status.cloud.google.com/incidents.json`. It discards `updates` and `most_recent_update` prose, skips `affected_products` on resolved incidents, extracts up to six `affected_products` titles on active incidents, and sends the last `ETag` (`If-None-Match`) or `Last-Modified` (`If-Modified-Since`) so unchanged polls return `304 Not Modified`.

## Add a provider

Add a definition in `src/providers.ts`: stable ID, full name, status-page URL, live adapter, and component aliases (`aliases`). The detail screen shows component names in at most 9 characters and 44 pixels of the `small` font: keep aliases short. Add its 16×16 logo as `src/images/<id>.png`; screens use the provider ID for its asset name. Common Statuspage providers reuse `src/statuspage.ts`. A new feed format gets its own adapter and returns the same `Summary` type.

Add captured feed fixtures and parser tests for a new adapter.
The runtime creates a separate storage key for each provider.
The build creates its Enabled toggle and Refresh override.
See [development](development.md) for generated settings and artwork rules.

## Feed references

- [GitHub Status API](https://www.githubstatus.com/api/v2)
- [OpenAI Status](https://status.openai.com/)
- [Anthropic Status](https://status.claude.com/)
- [Jira Status API](https://jira-software.status.atlassian.com/api)
- [Hay ahora futbol combined IP list](https://hayahora.futbol/estado/blocked-any.txt)
- [AWS Health Dashboard current events](https://health.aws.amazon.com/public/currentevents)
- [Azure Status RSS feed](https://azure.status.microsoft/en-us/status/feed/)
- [Google Cloud Service Health incidents](https://status.cloud.google.com/incidents.json)
