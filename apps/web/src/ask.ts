import type { Answer, Change, Comparison, Problem, Question, Recipe, Sensitivity } from '@systems-lens/authoring';
import type { World } from '@systems-lens/engine';

/** Work for the worker: answer a question now, compare a what-if, or test the assumptions. */
export type Job =
  | { kind: 'answer'; recipe: Recipe; world: World; question: Question }
  | { kind: 'compare'; recipe: Recipe; question: Question; changes: Change[] }
  | { kind: 'sensitivity'; recipe: Recipe; question: Question };

type Result<J extends Job> = J['kind'] extends 'answer'
  ? Answer
  : J['kind'] extends 'compare'
    ? Comparison | { problems: Problem[] }
    : { tried: Sensitivity[]; untried: string[] };

let worker: Worker | undefined;
let next = 0;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

/** Run a job in the worker. One worker, jobs in order. */
export function run<J extends Job>(job: J): Promise<Result<J>> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.error !== undefined) w?.reject(new Error(e.data.error));
      else w?.resolve(e.data.result);
    };
  }
  const id = ++next;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker!.postMessage({ id, job });
  });
}
