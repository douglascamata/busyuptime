/** Generate native settings from the same adapters the app actually schedules. */
import { writeFileSync } from 'node:fs';
import { providers } from '../src/providers.ts';
import { DEFAULT_MINUTES } from '../src/refresh.ts';

function interval(label: string, inherit = false, description?: string) {
  const minutes = [1, 2, 5, 10, 15, 30, 60];
  return {
    type: 'enum', label, ...(description ? { description } : {}),
    default: inherit ? 'inherit' : String(DEFAULT_MINUTES),
    options: [
      ...(inherit ? [{ value: 'inherit', label: 'Inherit' }] : []),
      ...minutes.map(value => ({ value: String(value), label: value < 60 ? `${value} min` : `${value / 60} h` })),
    ],
  };
}

const schema = {
  format_version: 1,
  // Additive defaults preserve existing display preferences without a version reset.
  version: 1,
  fields: {
    provider_display: {
      type: 'enum', label: 'Provider display',
      description: 'Detail screen panel. Reopen Uptime to apply.', default: 'logo',
      options: [{ value: 'logo', label: 'Logo' }, { value: 'name', label: 'Name' }],
    },
    refresh: interval('Refresh', false, 'How often to check each service. Reopen Uptime to apply.'),
    providers: {
      type: 'group', label: 'Providers',
      fields: Object.fromEntries(providers.map(provider => [provider.id, {
        type: 'group', label: provider.name, description: 'Inherit uses the global Refresh.',
        fields: {
          enabled: { type: 'boolean', label: 'Enabled', default: true, description: 'Reopen Uptime to apply.' },
          live: interval('Refresh', true),
          ...(provider.id === 'aws' ? {
            ignore_middle_east: {
              type: 'boolean', label: 'Ignore Middle East', default: true,
              description: 'Ignore Bahrain and UAE incidents. Reopen Uptime to apply.',
            },
          } : {}),
        },
      }])),
    },
    debug: {
      type: 'boolean', label: 'Debug mode', default: false,
      description: 'Show the refresh marker during checks. Reopen Uptime to apply.',
    },
  },
};
writeFileSync(new URL('../src/appmeta/settings.json', import.meta.url), JSON.stringify(schema, null, 2) + '\n');
