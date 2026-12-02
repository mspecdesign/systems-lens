import { applyInput, tick, type Input, type Model, type TimedInput, type World } from '@systems-lens/engine';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_TICKS_PER_FRAME } from './style';

/**
 * Runs the engine in the browser: real time x speed becomes whole ticks of `dt` seconds, each
 * animation frame. The renderer only reads the world; inputs go through `apply`, like any other feed.
 */
export function useSimulation(start: () => World, model: Model, dt = 1, initialSpeed = 1, scheduled: TimedInput[] = []) {
  const [world, setWorld] = useState(start);
  // Scheduled inputs not yet applied, soonest first (orders landing at their ETAs).
  const pending = useRef([...scheduled].sort((a, b) => a.at - b.at));
  const [speed, setSpeed] = useState(initialSpeed);
  const worldRef = useRef(world);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  useEffect(() => {
    let last = performance.now();
    let owed = 0;
    let frame = 0;
    const loop = (now: number) => {
      // Cap the gap so a backgrounded tab doesn't come back to a huge catch-up.
      owed += (Math.min(250, now - last) / 1000) * speedRef.current;
      last = now;
      const ticks = Math.floor(owed / dt);
      if (ticks > 0) {
        owed = ticks > MAX_TICKS_PER_FRAME ? 0 : owed - ticks * dt;
        let w = worldRef.current;
        for (let i = 0; i < Math.min(ticks, MAX_TICKS_PER_FRAME); i++) {
          while (pending.current.length && pending.current[0]!.at <= w.time) w = applyInput(w, pending.current.shift()!.input);
          w = tick(w, dt, model);
        }
        worldRef.current = w;
        setWorld(w);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [model, dt]);

  /** Apply inputs in order. Returns an error message if the engine refuses one (nothing is applied). */
  const apply = useCallback((...inputs: Input[]): string | undefined => {
    try {
      const next = inputs.reduce(applyInput, worldRef.current);
      worldRef.current = next;
      setWorld(next);
      return undefined;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, []);

  const reset = useCallback(() => {
    pending.current = [...scheduled].sort((a, b) => a.at - b.at);
    const fresh = start();
    worldRef.current = fresh;
    setWorld(fresh);
  }, [start, scheduled]);

  return { world, speed, setSpeed, apply, reset };
}
