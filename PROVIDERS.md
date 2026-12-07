# Monitored Providers

Uptime monitors 8 public status feeds directly from your BUSY Bar over Wi-Fi, with no accounts or API keys required. Every provider is enabled by default, and you can turn individual providers on or off under **Setup → Providers** in Uptime's launcher.

Use this guide to understand what each provider tracks and decide which ones are worth keeping enabled for your workflow.

## At a glance

| Provider | Display name | Monitors | Best for | Notes |
| --- | --- | --- | --- | --- |
| [GitHub](#github) | GitHub | Git, Pull Requests, Actions, Issues, API, Copilot | Software developers and teams using GitHub | Official status page |
| [OpenAI](#openai) | OpenAI | ChatGPT, OpenAI API, Codex, Images, Audio | Anyone relying on ChatGPT or the OpenAI API | Official status page |
| [Anthropic](#anthropic) | Anthropic | Claude (`claude.ai`), Claude API, Console, Claude Code | Anyone relying on Claude or the Anthropic API | Official status page |
| [Hay ahora fútbol](#hay-ahora-fútbol) | Futbol | IP addresses reported blocked by Spanish ISPs during football matches | Users in Spain affected by LaLiga ISP blocks | Shows blocked-IP count instead of timed incidents |
| [Jira](#jira) | Jira | Jira Software Cloud (issues, editing, auth, automation) | Teams tracking work in Atlassian Jira Cloud | Official status page |
| [AWS](#aws) | AWS | Amazon Web Services cloud services across regions | Teams hosting or building on AWS | Has **Ignore Middle East** toggle (on by default) |
| [Azure](#azure) | Azure | Microsoft Azure cloud services and Entra ID | Teams using Azure or Microsoft cloud identity | Official status RSS feed |
| [Google Cloud](#google-cloud) | GCP | Google Cloud Platform services | Teams hosting or building on GCP | Official Service Health feed |

---

## GitHub

- **Status page:** [www.githubstatus.com](https://www.githubstatus.com/)
- **What it monitors:** Core GitHub services including Git Operations, Pull Requests, GitHub Actions, API Requests, Issues, Webhooks, Pages, Packages, Codespaces, and GitHub Copilot.
- **What you see on the bar:** Active minor or major incidents, scheduled maintenance, and affected service cards (shortened for the small display, such as `Git`, `PRs`, `API`, or `Copilot`) with elapsed time.
- **Enable if:** Your code, CI pipelines, PR reviews, or Copilot depend on GitHub.

## OpenAI

- **Status page:** [status.openai.com](https://status.openai.com/)
- **What it monitors:** OpenAI's consumer and developer services, including ChatGPT, Codex, Chat Completions, Responses, File uploads, Image Generation, Deep research, and other OpenAI API endpoints.
- **What you see on the bar:** Active incidents with affected product/API cards (such as `Chat API`, `Codex`, `Uploads`, or `Images`) and how long the incident has been open.
- **Enable if:** You use ChatGPT, Codex, or applications powered by the OpenAI API.

## Anthropic

- **Status page:** [status.claude.com](https://status.claude.com/)
- **What it monitors:** Anthropic's services, including `claude.ai` (`Claude`), the Claude API (`API`), Claude Console (`Console`), Claude Code (`Code`), Claude Cowork (`Cowork`), and Claude for Government (`Gov`).
- **What you see on the bar:** Active minor or major incidents, maintenance notices, and per-service cards with elapsed duration.
- **Enable if:** You use Claude, Claude Code, or build on the Anthropic API.

## Hay ahora fútbol

- **Status page:** [hayahora.futbol](https://hayahora.futbol/)
- **Shown on the bar as:** **Futbol**
- **What it monitors:** A community-maintained Spanish tracker that publishes IP addresses currently reported as blocked by Spanish internet service providers (ISPs) during live football (LaLiga) matches. Because these blocks often target shared CDN and cloud IP ranges (such as Cloudflare), they frequently break unrelated websites, developer tools, and APIs across Spain while matches are being played.
- **What you see on the bar:**
  - When no blocked IPs are reported, Futbol shows as healthy (**ALL UP**).
  - When blocks are active, Futbol switches to red and displays the total number of reported blocked IPs across Spanish operators (for example `1234 IPs` or `12k IPs`).
  - Because the feed has no incident start timestamps, Futbol shows only the live IP count rather than timed incident cards.
- **Good to know:** Futbol combines observations across Spanish operators; it does not identify which specific ISP is blocking traffic and does not test your own internet connection.
- **Enable if:** You live or work in Spain and want an instant heads-up when match-day ISP blocks may be causing sites or APIs to fail. If you are outside Spain, you can safely disable it.

## Jira

- **Status page:** [jira-software.status.atlassian.com](https://jira-software.status.atlassian.com/)
- **What it monitors:** Atlassian Jira Software Cloud, including viewing, creating, and editing issues (`Content`, `Editing`), authentication and user management (`Access`), Automation for Jira (`Automate`), notifications (`Alerts`), administration (`Admin`), licensing (`Licenses`), and Marketplace apps (`Apps`).
- **What you see on the bar:** Active incidents, maintenance notices, and affected Jira component cards with elapsed duration.
- **Enable if:** Your team relies on Jira Software Cloud for issue tracking or sprint planning.

## AWS

- **Status page:** [health.aws.amazon.com](https://health.aws.amazon.com/)
- **What it monitors:** Active public service events on the Amazon Web Services Health Dashboard, covering services such as EC2, S3, Lambda, RDS, API Gateway (`API GW`), CloudFront, CloudWatch, DynamoDB, Route 53, ELB, EKS, ECS, IAM, and VPC.
- **What you see on the bar:** Active regional or global AWS service events with affected service cards and elapsed time.
- **Provider-specific setting:** **Providers → AWS → Ignore Middle East** is **on by default**. It filters out incidents limited to the Bahrain (`me-south-1`) and UAE (`me-central-1`) regions. Turn it off if you run workloads in those regions.
- **Enable if:** You host infrastructure on AWS or depend on services built on AWS.

## Azure

- **Status page:** [azure.status.microsoft](https://azure.status.microsoft/)
- **What it monitors:** Active incidents from the official Microsoft Azure Status RSS feed, covering Virtual Machines (`VMs`), AKS, Functions, App Service (`App Svc`), Azure SQL, Cosmos DB, Storage, Azure OpenAI Service, Microsoft Entra ID (`Entra ID`), Azure DevOps (`DevOps`), Front Door, Data Factory, and Networking.
- **What you see on the bar:** Active unresolved Azure incidents with affected service cards and elapsed duration (mitigated and resolved items are excluded).
- **Enable if:** Your infrastructure, CI/CD (Azure DevOps), or company sign-in (Entra ID) depends on Microsoft Azure.

## Google Cloud

- **Status page:** [status.cloud.google.com](https://status.cloud.google.com/)
- **Shown on the bar as:** **GCP**
- **What it monitors:** Active incidents from Google Cloud Service Health, covering Google Cloud Storage (`GCS`), Compute Engine (`GCE`), Kubernetes Engine (`GKE`), Cloud SQL, Cloud Networking, Cloud Load Balancing (`Load Bal`), Cloud Functions, Pub/Sub, Firestore, Spanner, Cloud Build, Logging, and Monitoring.
- **What you see on the bar:** Active unresolved incidents with up to six affected product cards per incident and elapsed duration.
- **Enable if:** You run workloads or rely on services hosted on Google Cloud Platform.

---

## Managing providers in Setup

1. Open **Setup → Providers** in Uptime's launcher on your BUSY Bar.
2. Select any provider to:
   - Toggle **Enabled** on or off. Disabling a provider stops Uptime from polling it and removes it from both screens without deleting its last saved status.
   - Override its **Refresh** interval (1, 2, 5, 10, 15, 30, or 60 minutes), or leave it on **Inherit** to follow the global Refresh interval (5 minutes by default).
3. Reopen Uptime to apply your changes.

Disabling providers you don't use keeps the summary focused on the services that matter to you and reduces background network traffic on the bar.

For technical details on how each feed is parsed—or how to add a new provider—see [docs/providers.md](docs/providers.md).
