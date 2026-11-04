// Every visual decision lives here. Changing how the map looks means editing this file, not the components.
import type { Status } from '@systems-lens/engine';

/** Node size: area grows with the layer's intensity (relevance), between these radii. */
export const NODE = {
  minRadius: 8,
  maxRadius: 24,
  /** A failed node never shrinks below this, whatever the layer says. */
  failedMinRadius: 19,
  /** Size used when a layer has nothing to say about a node: small and calm, so it never outweighs what matters. */
  defaultIntensity: 0.1,
};

export function nodeRadius(intensity: number | undefined, status: Status): number {
  const i = Math.max(0, Math.min(1, intensity ?? NODE.defaultIntensity));
  const area = NODE.minRadius ** 2 + (NODE.maxRadius ** 2 - NODE.minRadius ** 2) * i;
  const r = Math.sqrt(area);
  return status === 'failed' ? Math.max(r, NODE.failedMinRadius) : r;
}

/** The default palette: colour means state. A layer may override it per node. */
export const STATUS_COLOUR: Record<Status, string> = {
  fogged: '#6b7280',
  idle: '#94a3b8',
  working: '#3b82f6',
  ok: '#22c55e',
  strained: '#f59e0b',
  failed: '#ef4444',
  done: '#eab308',
};

/** A small mark per status, so state never relies on colour alone. */
export const STATUS_GLYPH: Record<Status, string> = {
  ok: '',
  working: '◷',
  strained: '!',
  failed: '✕',
  done: '★',
  idle: '–',
  fogged: '?',
};

export const STATUS_LABEL: Record<Status, string> = {
  ok: 'Running',
  working: 'Working',
  strained: 'Strained',
  failed: 'Stopped',
  done: 'Done: collect',
  idle: 'Idle',
  fogged: 'Not yet modelled',
};

/** Link casing width from capacity (units/s); the fill inside it is the share actually flowing. */
export const LINK = {
  minWidth: 3,
  maxWidth: 16,
  widthPerUnit: 1,
  /** Particles: dash pattern and how fast they travel per unit of rate (screen units per sim second). */
  particleDash: '1.5 13',
  particleCycle: 14.5,
  particleSpeed: 0.6,
};

export function linkWidth(capacity: number): number {
  return Math.max(LINK.minWidth, Math.min(LINK.maxWidth, LINK.minWidth + capacity * LINK.widthPerUnit));
}

/** Foresight rings show issues due within this many seconds; the ring closes as the issue approaches. */
export const FORESIGHT_HORIZON = 2 * 3600;

/** How much non-trail items fade when a node is selected. */
export const DIM_OPACITY = 0.18;

/** Speeds offered in the time controls (sim seconds per real second). 0 is paused. */
export const SPEEDS = [0, 1, 60, 3600];

/** Most ticks run in one animation frame; beyond this, time is dropped rather than freezing the page. */
export const MAX_TICKS_PER_FRAME = 600;

/** Force layout: how springy and spread out the organic map is. */
export const LAYOUT = {
  flowDistance: 95,
  influenceDistance: 55,
  influenceStrength: 0.25,
  charge: -420,
  collide: 42,
  settleTicks: 320,
  /** Horizontal spacing per flow step, and how strongly nodes are pulled to their step. */
  columnSpacing: 150,
  flowPull: 0.12,
};

/** How long a node takes to grow or shrink to its new size when the layer changes. */
// ease-out: while running, sizes change a little every frame and the transition restarts; a curve that
// moves fastest at the start still converges, where 'ease' (slow start) would barely move.
export const SIZE_TRANSITION = '0.6s ease-out';
