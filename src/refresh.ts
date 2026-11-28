export const DEFAULT_MINUTES = 5;
export interface ProviderSettings { enabled?: boolean; live?: string; ignore_middle_east?: boolean }
export interface RefreshSettings {
  provider_display?: string;
  debug?: boolean;
  refresh?: string;
  providers?: Record<string, ProviderSettings>;
}

/** Enum values are validated by firmware; missing or invalid fields use the schema defaults. */
export function refreshInterval(settings: RefreshSettings, provider: string): number {
  const override = settings.providers?.[provider]?.live;
  const minutes = Number(!override || override === "inherit" ? settings.refresh ?? DEFAULT_MINUTES : override);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_MINUTES) * 60_000;
}
