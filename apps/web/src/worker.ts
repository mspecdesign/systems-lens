/// <reference lib="webworker" />
import { answer, compare, sensitivity } from '@systems-lens/authoring';
import type { Job } from './ask';

/**
 * Forward runs off the main thread, so the map keeps moving while a question is worked out.
 * Everything that crosses is plain data (rule 1), so the world and the recipe pass as they are.
 */
self.onmessage = (e: MessageEvent<{ id: number; job: Job }>) => {
  const { id, job } = e.data;
  try {
    const result =
      job.kind === 'answer'
        ? answer(job.recipe, job.world, job.question)
        : job.kind === 'compare'
          ? compare(job.recipe, job.question, { changes: job.changes })
          : sensitivity(job.recipe, job.question);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
