/**
 * The graph layout on its own: a subsystem model in, positioned nodes and routed
 * edges out.
 *
 * Nothing reachable from here touches React, the DOM, or the web graph library
 * at runtime, so it can be loaded on a server or in a React Native app that
 * draws the result itself. Import it as `@principal-ai/subsystems-react/layout`.
 * `layout.test.ts` holds that line.
 */

export * from './subsystem/model';
export {
  computeElkLayout,
  createElkLayouter,
  graphGeometryBounds,
  pointsToPath,
  pointsToSmoothPath,
} from './utils/elkLayout';
export type {
  ElkLayoutOptions,
  ElkLayoutResult,
  ElkRoutingStyle,
  LayoutRect,
  Point,
} from './utils/elkLayout';
