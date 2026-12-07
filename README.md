# Uptime

A native BUSY Bar app that monitors **GitHub, OpenAI, Anthropic, Hay ahora futbol, Jira, AWS, Azure, and GCP** (see [PROVIDERS.md](PROVIDERS.md) for what each provider tracks).
It shows live status and active incidents. It runs on the bar itself.
Your Mac is needed only to build and install it.

Requires firmware **1.3.1+**, HTTP API **27.12.0+**, and Wi-Fi for live data.
USB is used for installation.

## Install and run

Use Node 24 or 25, Python 3, and Pillow. The Node version is set in `.nvmrc`.
Connect the bar by USB, then run:

```sh
npm ci
npm run typecheck
npm test
npm run app:stop
npm run app:install
npm run app:run
```

The package is `dist/io.github.douglascamata.uptime.tgz`. Installation uses USB address `10.0.4.20`.
To stop the app from your Mac, run `npm run app:stop`. Always stop it before installing a new build: installing while Uptime is running fails with `400 Bad Request`.

## Controls

| Control | Action |
| --- | --- |
| Top Start / Pause button | Switch between summary and detail |
| Wheel | Summary: move between providers with confirmed issues. Detail: select a provider, or change incident cards while browsing. |
| Wheel click / OK | In detail: enter or leave card browsing. In summary: refresh live status. |
| Hold OK in detail | Refresh only the selected provider’s live status. |
| Back in detail | Leave card browsing first; press again to return to summary. |
| Back in summary | Quit |
| Hold Back | Firmware force-quit |

## What the screens show

The summary shows **ALL UP** when every enabled provider has fresh, healthy data.
Providers that need attention rotate every four seconds.
The wheel selects providers with confirmed issues.
A provider with issues shows its logo and name, what is wrong below (such as **3 major**, **1 minor** or **Maintenance**; Futbol shows its IP count), and a page such as `1/2` when several providers are affected.
**CHECKING** means status is still loading. A failed check keeps showing the last known status and retries in the background.
When that status is older than 15 minutes (or 3 live intervals, if longer), the front screen dims to 50% (everything except the page) and the rear shows `OLD hh:mm UTC`.
**OFF** means all providers are disabled.

Detail shows one provider: its logo (or name) on the right and, on the left, a check and **ALL UP**, or an alert and **ISSUES**.
Uptime shows live status only; it keeps no incident history.

During an active incident, cards show affected services and elapsed time.
Cards advance every four seconds. Click OK to browse them with the wheel.
Hold OK to refresh that provider. With Debug mode on, a blue square marks a queued or running refresh.

Futbol shows reported blocked-IP counts across operators. It does not test your own connection.

## Settings

Open **Setup** in Uptime's launcher:

- **Provider display**: Logo (default) or Name. Long names bounce; fitting names stay still.
- **Refresh**: how often to check each provider; 5 minutes by default.
- **Providers → provider → Enabled**: turn a provider on or off (see [PROVIDERS.md](PROVIDERS.md) to decide which to enable). Its saved status stays on the bar.
- **Providers → provider → Refresh**: override the interval or choose Inherit.
- **Providers → AWS → Ignore Middle East**: on by default; ignores Bahrain and UAE regional incidents.
- **Debug mode**: off by default; shows the blue refresh marker (and its rear mirror) during checks.

Reopen Uptime to apply changes. If all providers are disabled, Back returns to the launcher.

## Technical documentation

- [Architecture](docs/architecture.md): lifecycle, polling, storage, streaming, and resource limits.
- [UX and display layout](docs/ux.md): navigation, status rules, settings, and pixel layout.
- [Providers](docs/providers.md): adapters, feed behavior, and adding a provider.
- [Development](docs/development.md): builds, generated assets, artwork, and demos.
- [Verification](docs/verification.md): tests, device checks, screenshots, and recorded measurements.

## License

Uptime is released under the [MIT License](LICENSE).

## Trademarks

Uptime is an independent app. It is not affiliated with, endorsed by or sponsored by GitHub, OpenAI, Anthropic, Atlassian, Amazon Web Services, Microsoft, Google or Hay ahora fútbol. All product names, company names and logos, including the pixel-art icons, are trademarks of their respective owners. Uptime uses them only to show which service each status comes from.
