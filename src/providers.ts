import { fetchSummary, fetchHistory } from "./statuspage.ts";
import { fetchOpenAI } from "./openai.ts";
import { fetchFutbol } from "./futbol.ts";
import { fetchAWS, fetchAWSHistory } from "./aws.ts";
import { fetchAzure, fetchAzureHistory } from "./azure.ts";
import { fetchGCP } from "./gcp.ts";
import { sanitizeName, type History, type Summary } from "./status.ts";
import type { ProviderSettings } from "./refresh.ts";

export interface LiveResult {
  summary?: Summary;
  history?: History;
  etag?: string;
  unchanged?: boolean;
}

export interface Provider {
  id: string; name: string; base: string;
  unit?: string;
  /** Summary status word for any issue, replacing the shared Minor/Major/Maintenance words. */
  issueWord?: string;
  read: (base: string, now: number, stopped: () => boolean, etag?: string, cached?: History | null, options?: ProviderSettings) => Promise<LiveResult>;
  history?: (base: string, now: number, stopped: () => boolean, cached?: History | null, options?: ProviderSettings) => Promise<History>;
  aliases: Record<string, string>;
  fallback?: (title: string) => string;
}

export const providers: Provider[] = [
  {
    id: "github", name: "GitHub", base: "https://www.githubstatus.com", 
    read: fetchSummary, history: fetchHistory,
    aliases: { "API Requests": "API", "Git Operations": "Git", "Pull Requests": "PRs" },
    fallback: title => title.includes("Copilot") ? "Copilot" : "GitHub",
  },
  {
    id: "openai", name: "OpenAI", base: "https://status.openai.com", 
    read: fetchOpenAI,
    aliases: { "Chat Completions": "Chat API", "File uploads": "Uploads", "Image Generation": "Images", "ChatGPT Work": "GPT Work", "Codex in ChatGPT Desktop": "Codex", "Compliance API": "Audit API", "Deep research": "Research" },
  },
  {
    id: "anthropic", name: "Anthropic", base: "https://status.claude.com", 
    read: fetchSummary, history: fetchHistory,
    aliases: { "claude.ai": "Claude", "Claude Console (platform.claude.com)": "Console", "Claude API (api.anthropic.com)": "API", "Claude Code": "Code", "Claude Cowork": "Cowork", "Claude for Government": "Gov" },
  },
  {
    id: "futbol", name: "Futbol", base: "https://hayahora.futbol/estado/blocked-any.txt",
    read: fetchFutbol, unit: "IP", issueWord: "Blocked", aliases: {},
  },
  {
    id: "jira", name: "Jira", base: "https://jira-software.status.atlassian.com",
    read: fetchSummary, history: fetchHistory,
    aliases: { "Viewing content": "Content", "Create and edit": "Editing", "Authentication and User Management": "Access", "Automation for Jira": "Automate", "Purchasing & Licensing": "Licenses", "Notifications": "Alerts", "Administration": "Admin", "Marketplace": "Apps" },
  },
  {
    id: "aws", name: "AWS", base: "https://health.aws.amazon.com",
    read: fetchAWS, history: fetchAWSHistory,
    aliases: {
      "Multiple services": "Multi", "Amazon EC2": "EC2", "Amazon S3": "S3",
      "Amazon API Gateway": "API GW", "AWS Lambda": "Lambda", "Amazon RDS": "RDS",
      "Amazon CloudFront": "CloudFrt", "Amazon CloudWatch": "CloudWtc",
      "Amazon DynamoDB": "DynamoDB", "Amazon Route 53": "Route 53",
      "Elastic Load Balancing": "ELB", "Amazon EKS": "EKS", "Amazon ECS": "ECS",
      "AWS Identity and Access Management": "IAM", "Amazon VPC": "VPC",
    },
  },
  {
    id: "azure", name: "Azure", base: "https://azure.status.microsoft",
    read: fetchAzure, history: fetchAzureHistory,
    aliases: {
      "Virtual Machines": "VMs", "Azure Kubernetes Service": "AKS", "Azure Functions": "Functions",
      "Azure App Service": "App Svc", "Azure SQL Database": "Azure SQL", "Azure Cosmos DB": "Cosmos DB",
      "Azure Storage": "Storage", "Azure OpenAI Service": "OpenAI", "Azure Active Directory": "Entra ID",
      "Microsoft Entra ID": "Entra ID", "Azure DevOps": "DevOps", "Azure Front Door": "FrontDoor",
      "Azure Data Factory": "Data Fact", "Network Connectivity": "Network",
    },
  },
  {
    id: "gcp", name: "GCP", base: "https://status.cloud.google.com",
    read: fetchGCP,
    aliases: {
      "Google Cloud Storage": "GCS", "Google Compute Engine": "GCE", "Google Kubernetes Engine": "GKE",
      "Google Cloud SQL": "Cloud SQL", "Google Cloud Networking": "Network", "Cloud Load Balancing": "Load Bal",
      "Cloud Functions": "Functions", "Cloud Pub/Sub": "Pub/Sub", "Cloud Firestore": "Firestore",
      "Cloud Spanner": "Spanner", "Cloud Build": "Build", "Cloud Logging": "Logging",
      "Cloud Monitoring": "Monitor", "Multiple Products": "Multi",
    },
  },
];

/** Provider names and aliases are resolved before data reaches the screens. */
export function normalize(provider: Provider, summary: Summary): Summary {
  for (const incident of summary.incidents) {
    if (!incident.components?.length) incident.components = [{ name: provider.fallback?.(incident.name) ?? provider.name }];
    for (const component of incident.components) {
      component.name = sanitizeName(provider.aliases[component.name] ?? component.name);
    }
  }
  return summary;
}
