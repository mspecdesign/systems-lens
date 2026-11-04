import type { Crumb } from './trace';
import type { World } from './types';

/** One answer to "why?". */
export interface Why {
  crumb: Crumb;
  /** The influence that carried the cause to this step, if any. */
  via?: Crumb;
  /** For a flow step: downstream means it won't take any more; upstream means nothing is arriving. */
  toward?: 'downstream' | 'upstream';
}

/** A trail as a 5 Whys: the problem, then one step per "why?", as many as the system needs. The last is the root cause. */
export interface Whys {
  problem: Why;
  whys: Why[];
}

/**
 * Turn a trace into 5 Whys steps. Every crumb is a step, except an influence, which joins a cause
 * to its effect and travels with the step it leads to. Never truncated: the chain is as deep as it is.
 * Returns undefined for an empty trail (nothing is wrong).
 */
export function toWhys(world: World, trail: Crumb[]): Whys | undefined {
  const steps: Why[] = [];
  let via: Crumb | undefined;

  trail.forEach((crumb, i) => {
    if (crumb.kind === 'link' && crumb.reason === 'influence') {
      via = crumb;
      return;
    }
    const step: Why = { crumb, ...(via ? { via } : {}) };
    via = undefined;
    if (crumb.kind === 'link' && crumb.reason === 'flow') {
      const link = world.links.find((l) => l.id === crumb.id);
      const next = trail[i + 1];
      if (link && next?.kind === 'node') step.toward = next.id === link.to ? 'downstream' : 'upstream';
    }
    steps.push(step);
  });

  const [problem, ...whys] = steps;
  return problem && { problem, whys };
}
