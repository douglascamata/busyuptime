export const DEFAULT_MINUTES = { live: 5, history: 60 };
type Intervals = Partial<Record<keyof typeof DEFAULT_MINUTES, string>>;
export interface RefreshSettings {
  provider_display?: string;
  refresh?: Intervals;
  providers?: Record<string, Intervals & { enabled?: boolean }>;
}

/** Enum values are validated by firmware; missing or invalid fields use the schema defaults. */
export function refreshInterval(settings: RefreshSettings, provider: string, kind: keyof typeof DEFAULT_MINUTES): number {
  const override = settings.providers?.[provider]?.[kind];
  const minutes = Number(!override || override === "inherit" ? settings.refresh?.[kind] ?? DEFAULT_MINUTES[kind] : override);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_MINUTES[kind]) * 60_000;
}
