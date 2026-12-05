/**
 * Shared icon vocabulary for subsystem component nodes.
 *
 * Primary icons identify what a node is. Secondary icons identify orthogonal
 * facts (role, storage backing, deprecation), and state icons identify
 * host-local lifecycle markers. Keeping the mappings here prevents the canvas,
 * stories, and tests from drifting apart.
 */

import {
  Archive,
  Bot,
  Database,
  HardDrive,
  Layers3,
  List,
  LogIn,
  MemoryStick,
  Network,
  Server,
  SquareFunction,
  Type,
  Unplug,
  UserRound,
  Workflow,
  createLucideIcon,
  type LucideIcon,
} from 'lucide-react';
import type {
  SubsystemComponentConstruct,
  SubsystemComponentRole,
} from './model';

/** The curled standalone `f` from Lucide's SquareFunction, without its box. */
export const FunctionLetter = createLucideIcon('FunctionLetter', [
  ['path', { d: 'M9 17c2 0 2.8-1 2.8-2.8V10c0-2 1-3.3 3.2-3', key: 'f-stem' }],
  ['path', { d: 'M9 11.2h5.7', key: 'f-crossbar' }],
]);

/** A class declaration: an outlined box with a `C`. */
export const ClassGlyph = createLucideIcon('ClassGlyph', [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2', key: 'class-box' }],
  ['path', { d: 'M16 7.5a5.5 5.5 0 1 0 0 9', key: 'class-c' }],
]);

export const CONSTRUCT_ICON: Record<SubsystemComponentConstruct, LucideIcon> = {
  function: FunctionLetter,
  class: ClassGlyph,
  method: SquareFunction,
  interface: Unplug,
  type_alias: Type,
  enum: List,
  store: Layers3,
  external: Network,
  custom_entity: UserRound,
};

const ENTITY_ICON: Record<string, LucideIcon> = {
  person: UserRound,
  agent: Bot,
  bot: Bot,
  service: Server,
  queue: List,
};

/** Custom entities use their authored kind when it has a known glyph. */
export function iconForComponent(component: {
  construct: SubsystemComponentConstruct;
  entityKind?: string;
}): LucideIcon {
  if (component.construct !== 'custom_entity') {
    return CONSTRUCT_ICON[component.construct];
  }
  const kind = component.entityKind?.trim().toLowerCase() ?? '';
  return ENTITY_ICON[kind] ?? CONSTRUCT_ICON.custom_entity;
}

export const ROLE_ICON: Record<SubsystemComponentRole, LucideIcon> = {
  entry: LogIn,
  service: Workflow,
};

export const STORAGE_ICON: Record<string, LucideIcon> = {
  memory: MemoryStick,
  disk: HardDrive,
  external: Database,
};

export const DEPRECATED_ICON = Archive;
