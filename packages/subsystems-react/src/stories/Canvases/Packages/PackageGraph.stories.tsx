import React from 'react';
import '@xyflow/react/dist/style.css';
import type { Meta, StoryObj } from '@storybook/react';
import { ThemeProvider, defaultEditorTheme } from '@principal-ade/industry-theme';
import { PackageGraph, type PackageGraphProps } from '../../../subsystem/PackageGraph';
import {
  LAYERED_WORKSPACE_PACKAGES,
  SUBSYSTEM_MODELING_PACKAGES,
} from '../../../subsystem/__fixtures__/packageGraphFixtures';

const meta = {
  title: 'Canvases/Packages/PackageGraph',
  component: PackageGraph,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <ThemeProvider theme={defaultEditorTheme}>
        <Story />
      </ThemeProvider>
    ),
  ],
} satisfies Meta<typeof PackageGraph>;

export default meta;
type Story = StoryObj<typeof meta>;

function Demo(props: PackageGraphProps) {
  return (
    <div style={{ width: '100%', height: '100vh' }}>
      <PackageGraph {...props} />
    </div>
  );
}

/**
 * This repo's own packages. `site` declares ranges on core and react that no
 * longer accept the versions on disk, so its two lines draw as drifted.
 */
export const ThisRepo: Story = {
  args: { model: SUBSYSTEM_MODELING_PACKAGES },
  render: (args) => <Demo {...args} />,
};

/** The same packages with the third-party and sibling-repo packages they pull in. */
export const WithExternalPackages: Story = {
  args: { model: SUBSYSTEM_MODELING_PACKAGES, defaultShowExternal: true },
  render: (args) => <Demo {...args} />,
};

/** Only what ships: dev dependencies switched off from the start. */
export const ProductionOnly: Story = {
  args: {
    model: SUBSYSTEM_MODELING_PACKAGES,
    defaultKinds: ['production', 'peer', 'optional'],
  },
  render: (args) => <Demo {...args} />,
};

/** A deeper invented workspace: a root, five layers, 21 packages. */
export const LayeredWorkspace: Story = {
  args: { model: LAYERED_WORKSPACE_PACKAGES, showRanges: false },
  render: (args) => <Demo {...args} />,
};

/** The same workspace read top to bottom. */
export const TopToBottom: Story = {
  args: { model: LAYERED_WORKSPACE_PACKAGES, showRanges: false, direction: 'DOWN' },
  render: (args) => <Demo {...args} />,
};
