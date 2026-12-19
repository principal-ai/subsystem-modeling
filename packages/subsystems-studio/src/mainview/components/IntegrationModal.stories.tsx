import type { Meta, StoryObj } from "@storybook/react";
import { IntegrationModal } from "./IntegrationTools";

/**
 * `IntegrationSpec` is a container-bound object, so the story hand-rolls a
 * minimal one. `mark`/`extra` are omitted — the modal renders the header and
 * status block the same without them.
 */
const spec = {
  id: "opencode",
  name: "OpenCode",
  tagline: "Agent runtime",
  usage: "The agent runtime Studio drives for Maintain runs.",
  homepage: "https://opencode.ai",
  homepageLabel: "opencode.ai",
  mark: () => null,
  getStatus: async () => ({
    installed: true,
    bin: "/usr/local/bin/opencode2",
    installedVersion: "0.5.0",
    latestVersion: "0.5.0",
    updateAvailable: false,
    cliBusy: null,
  }),
  install: async () => ({ ok: true }),
  update: async () => ({ ok: true }),
  uninstall: async () => ({ ok: true }),
  subscribe: () => () => {},
} as never;

const status = {
  installed: true,
  bin: "/usr/local/bin/opencode2",
  installedVersion: "0.5.0",
  latestVersion: "0.5.0",
  updateAvailable: false,
  cliBusy: null,
} as never;

const meta = {
  title: "App Header/IntegrationModal",
  component: IntegrationModal,
  parameters: { layout: "fullscreen" },
  args: {
    spec,
    initial: status,
    onClose: () => {},
    onStatus: () => {},
  },
} satisfies Meta<typeof IntegrationModal>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Installed: Story = {};
