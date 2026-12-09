# Uptime

Is it you, or is it them? **Uptime** turns your BUSY Bar into a live status board for the online services you rely on at work. When something breaks, a glance at your desk tells you whether the problem is on their side.

It runs directly on your BUSY Bar over Wi-Fi — no account, sign-in, API key, or companion server required.

| Summary — All Up | Summary — Active Issue |
| :---: | :---: |
| ![Summary screen showing all services up](docs/images/summary.png) | ![Summary screen showing an active Anthropic major incident](docs/images/summary-issue.png) |
| **Detail — Healthy Service** | **Detail — Active Incident** |
| ![Detail screen showing OpenAI all up](docs/images/detail-healthy.png) | ![Detail screen showing a GitHub PRs incident](docs/images/detail-incident.png) |

<details>
<summary>See rear display views</summary>

| Summary — All Clear | Summary — Active Issue |
| :---: | :---: |
| ![Rear summary screen showing all clear](docs/images/back-summary.png) | ![Rear summary screen showing an Anthropic issue](docs/images/back-summary-issue.png) |
| **Detail — Healthy Service** | **Detail — Active Incident** |
| ![Rear detail screen showing OpenAI all clear](docs/images/back-detail-healthy.png) | ![Rear detail screen showing a GitHub PRs incident](docs/images/back-detail-incident.png) |

</details>

## Install

Install **Uptime** from the **BUSY Apps Catalog** onto your BUSY Bar.

- **Requirements:** BUSY Bar firmware **1.3.1+** and a **Wi-Fi** connection for live status updates.
- **Want to build or install from source?** See [CONTRIBUTING_GUIDE.md](CONTRIBUTING_GUIDE.md).

## Monitored services

Uptime reads each service's public status feed directly from the bar:

| Service | On the bar | What it watches |
| --- | --- | --- |
| **GitHub** | GitHub | Git, Pull Requests, Actions, Issues, API, Copilot |
| **OpenAI** | OpenAI | ChatGPT, OpenAI API, Codex, Images, Audio |
| **Anthropic** | Anthropic | Claude (`claude.ai`), Claude API, Console, Claude Code |
| **Jira** | Jira | Jira Software Cloud (issues, editing, auth, automation) |
| **AWS** | AWS | Amazon Web Services cloud services across regions |
| **Azure** | Azure | Microsoft Azure cloud services, Azure DevOps, Entra ID |
| **Google Cloud** | GCP | Google Cloud Platform services |
| **Hay ahora fútbol** | Futbol | IP addresses reported blocked by Spanish ISPs during live football matches |

See [PROVIDERS.md](PROVIDERS.md) for full details on what each provider tracks and how to decide which ones to enable.

> [!TIP]
> All 8 services are enabled by default. You can turn off any service you don't use — such as **Futbol** if you live outside Spain — under **Setup → Providers** in Uptime's launcher.

## How it works

### At a glance (Summary)

- **ALL UP** means every enabled service is reporting no problems.
- When something is wrong, Uptime shows the service's logo and name with a summary of the issue — such as **3 major**, **1 minor**, **Maintenance**, or for Futbol the number of blocked IPs.
- If several services have problems at once, they rotate every four seconds with a page indicator (such as `1/2`).
- **CHECKING** appears while Uptime loads the first update. **OFF** appears if all services are disabled.

### Details

- Press **Start / Pause** to inspect one service at a time, with its logo (or name) on the right. A healthy service shows a check and **ALL UP**.
- During an active incident, cards show each affected part of the service and how long the incident has lasted, advancing every four seconds. A bar on the left edge shows which card you're on when there are several. Futbol shows its blocked-IP count instead.
- Uptime shows what is happening right now and keeps no history of past incidents.

### When a status page can't be reached

- If the bar can't reach a service, it keeps showing the last status it knows and retries in the background.
- Once that saved status is older than 15 minutes (or 3 refresh intervals, if yours are longer), the front screen dims to 50% and the rear screen marks it **OLD** with the time of the last check (`OLD hh:mm UTC`).

## Controls

| Control | Action |
| --- | --- |
| **Start / Pause** (top button) | Switch between the summary and detail screens |
| **Wheel** | **Summary:** step through services with active issues.<br>**Details:** choose a service, or flip through incident cards while browsing. |
| **Wheel click / OK** | **Summary:** refresh live status for all enabled services.<br>**Details:** start or stop browsing incident cards. |
| **Hold OK** (in Details) | Refresh live status for only the selected service |
| **Back** | Leave card browsing → return to summary → quit |
| **Hold Back** | Firmware force-quit |

## Settings

Open **Setup** in Uptime's launcher on your BUSY Bar:

- **Provider display**: show each service in Details as a **Logo** (default) or its **Name**.
- **Refresh**: how often to check each service (**5 minutes** by default).
- **Providers → *service* → Enabled**: turn any service on or off. Its last saved status stays on the bar.
- **Providers → *service* → Refresh**: override the check interval for that service, or leave it on **Inherit**.
- **Providers → AWS → Ignore Middle East**: skip incidents limited to the Bahrain and UAE regions (**on** by default).
- **Debug mode**: show a small blue square on both screens while a refresh is queued or running (**off** by default).

Reopen Uptime to apply changes.

## Good to know

- **Wi-Fi only while open:** Uptime checks status only while the app is open, every 5 minutes by default — not continuously in the background.
- **Private by design:** Uptime sends no personal data and talks to no third-party relay. It fetches public status pages straight from each service.
- **About Futbol:** Futbol adds up IPs reported as blocked across Spanish operators. It doesn't name a specific ISP or test your own connection.

## Contributing

Want to build from source, run tests, tweak pixel art, or add a new provider? See [CONTRIBUTING_GUIDE.md](CONTRIBUTING_GUIDE.md).

## License

Uptime is released under the [MIT License](LICENSE).

## Trademarks

Uptime is an independent app. It is not affiliated with, endorsed by or sponsored by GitHub, OpenAI, Anthropic, Atlassian, Amazon Web Services, Microsoft, Google or Hay ahora fútbol. All product names, company names and logos, including the pixel-art icons, are trademarks of their respective owners. Uptime uses them only to show which service each status comes from.
