import type { StorybookConfig } from '@storybook/react-vite';
import { fileURLToPath } from 'node:url';

const config: StorybookConfig = {
  stories: ['../src/**/*.mdx', '../src/**/*.stories.@(js|jsx|mjs|ts|tsx)'],
  addons: [
    '@storybook/addon-links',
    '@storybook/addon-docs',
  ],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  typescript: {
    check: false,
    reactDocgen: 'react-docgen-typescript',
    reactDocgenTypescriptOptions: {
      shouldExtractLiteralValuesFromEnum: true,
      propFilter: (prop) =>
        prop.parent ? !/node_modules/.test(prop.parent.fileName) : true,
    },
  },
  async viteFinal(config) {
    if (config.resolve) {
      const existingAliases = config.resolve.alias;
      const coreSource = fileURLToPath(
        new URL('../../subsystems-core/src', import.meta.url),
      );
      const aliases = Array.isArray(existingAliases)
        ? existingAliases
        : Object.entries(existingAliases ?? {}).map(([find, replacement]) => ({
            find,
            replacement,
          }));
      config.resolve.alias = [
        {
          find: /^@principal-ai\/subsystems-core$/,
          replacement: `${coreSource}/index.ts`,
        },
        {
          find: /^@principal-ai\/subsystems-core\/(.+)$/,
          replacement: `${coreSource}/$1.ts`,
        },
        ...aliases,
        {
          find: '@storybook/blocks',
          replacement: '@storybook/addon-docs/blocks',
        },
        {
          find: 'handlebars',
          replacement: 'handlebars/dist/handlebars.js',
        },
      ];
    }

    // Include packages that need to be pre-bundled by Vite
    if (config.optimizeDeps) {
      config.optimizeDeps.include = [
        ...(config.optimizeDeps.include || []),
        '@principal-ai/subsystems-core',
        'handlebars',
      ];
    } else {
      config.optimizeDeps = {
        include: ['@principal-ai/subsystems-core', 'handlebars'],
      };
    }

    return config;
  },
};

export default config;
