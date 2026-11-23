import { fetchSummary, fetchHistory } from "./statuspage.ts";
import { fetchOpenAI } from "./openai.ts";
import { fetchFutbol } from "./futbol.ts";
import { sanitizeName, type History, type Summary } from "./status.ts";

export interface LiveResult {
  summary?: Summary;
  history?: History;
  etag?: string;
  unchanged?: boolean;
}

export interface Provider {
  id: string; name: string; base: string;
  unit?: string;
  read: (base: string, now: number, stopped: () => boolean, etag?: string, cached?: History | null) => Promise<LiveResult>;
  history?: (base: string, now: number, stopped: () => boolean, cached?: History | null) => Promise<History>;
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
    read: fetchFutbol, unit: "IP", aliases: {},
  },
  {
    id: "jira", name: "Jira", base: "https://jira-software.status.atlassian.com",
    read: fetchSummary, history: fetchHistory,
    aliases: { "Viewing content": "Content", "Create and edit": "Editing", "Authentication and User Management": "Access", "Automation for Jira": "Automate", "Purchasing & Licensing": "Licenses", "Notifications": "Alerts", "Administration": "Admin", "Marketplace": "Apps" },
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
