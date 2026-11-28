Is it you, or is it them? Uptime turns your BUSY Bar into a status board for the online services you rely on at work. When something breaks, a glance at your desk tells you whether the problem is on their side.

It watches **GitHub, OpenAI, Anthropic, Jira, AWS, Azure and Google Cloud (GCP)**, plus **Hay ahora fútbol** (shown as **Futbol**), a Spanish site that tracks IP addresses reported as blocked by Spanish internet providers during live football matches. Uptime reads each service's public status page over Wi-Fi. No account, sign-in or setup key is needed.

## At a glance

- **ALL UP** means every service you follow is reporting no problems.
- When something is wrong, Uptime names the service and says how bad it is: **3 major**, **1 minor**, **Maintenance**, or for Futbol the number of blocked IPs. If several services have problems, they take turns every four seconds.
- **CHECKING** appears while Uptime fetches the first update.
- If the bar can't reach a status page, it keeps showing the last status it knows and tries again later. Once that status is older than 15 minutes (or three check intervals, if yours are longer), the front screen dims and the back screen marks it **OLD** with the time of the last check.

## Details

Press **Start / Pause** to see one service at a time, with its logo on the right. A healthy service shows a check and **ALL UP**.

During an active incident, cards show each affected part of the service and how long the incident has lasted, changing every four seconds. A bar on the left edge shows which card you are on when there are several. Futbol shows its blocked-IP count instead.

Uptime shows what is happening right now. It doesn't keep a history of past incidents.

## Controls

- **Start / Pause**: switch between the summary and the details.
- **Wheel**: on the summary, step through services with problems. In the details, choose a service, or flip through its incident cards.
- **OK**: on the summary, check the live status of every service now. In the details, start or stop browsing incident cards.
- **Hold OK** in the details: check only the selected service.
- **Back**: stop browsing cards, then return to the summary, then quit.

## Settings

Open **Setup** in Uptime's launcher on your bar:

- **Provider display**: show each service in the details as a logo (default) or as its name.
- **Refresh**: how often to check each service, every 5 minutes unless you change it.
- **Providers**: turn any service off, or give it its own refresh interval.
- **Providers → AWS → Ignore Middle East**: skip incidents in the Bahrain and UAE regions (on by default).
- **Debug mode**: show a small square on both screens while a check is running (off by default).

Changes take effect the next time you open Uptime.

## Good to know

- Uptime needs Wi-Fi. It checks only while it is open, every 5 minutes by default, not every second.
- It sends no personal data and uses no server of its own. It downloads public status pages straight from each service.
- Futbol adds up the IPs reported as blocked across Spanish providers. It doesn't name the provider or test your own connection.

## Trademarks

Uptime is an independent app. It is not affiliated with, endorsed by or sponsored by GitHub, OpenAI, Anthropic, Atlassian, Amazon Web Services, Microsoft, Google or Hay ahora fútbol. All product names, company names and logos, including the pixel-art icons, are trademarks of their respective owners. Uptime uses them only to show which service each status comes from.
