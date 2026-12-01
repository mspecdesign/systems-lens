import { readRecipeText, type Problem, type Question, type Recipe } from '@systems-lens/authoring';

/**
 * Recipes as files: open one from disk, save one back, and remember the ones opened in this
 * browser so a reload doesn't lose them. Nothing leaves the machine.
 */

const KEY = 'systems-lens.recipes';

export type Opened = { recipe: Recipe; problems?: undefined } | { recipe?: undefined; problems: Problem[]; file: string };

export async function openFile(file: File): Promise<Opened> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { problems: [{ at: '', message: `Couldn't read ${file.name}.` }], file: file.name };
  }
  const read = readRecipeText(text);
  return read.recipe ? { recipe: read.recipe } : { problems: read.problems, file: file.name };
}

/** Download a recipe as a JSON file named after it. */
export function saveFile(recipe: Recipe, name: string): void {
  const blob = new Blob([`${JSON.stringify(recipe, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Recipes opened earlier in this browser. Any that no longer check are dropped quietly. */
export function loadOpened(): Recipe[] {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown[];
    return stored.flatMap((r) => {
      const read = readRecipeText(JSON.stringify(r));
      return read.recipe ? [read.recipe] : [];
    });
  } catch {
    return [];
  }
}

export function storeOpened(recipes: Recipe[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(recipes));
  } catch {
    // Not remembered; the recipes still work for this visit.
  }
}

const QUESTIONS_KEY = 'systems-lens.questions';

/** Questions kept or forgotten in this browser, per recipe (they go into the file on Save). */
export function loadQuestions(): Record<string, Question[]> {
  try {
    return JSON.parse(localStorage.getItem(QUESTIONS_KEY) ?? '{}') as Record<string, Question[]>;
  } catch {
    return {};
  }
}

export function storeQuestions(all: Record<string, Question[]>): void {
  try {
    localStorage.setItem(QUESTIONS_KEY, JSON.stringify(all));
  } catch {
    // Not remembered; fine for this visit.
  }
}
