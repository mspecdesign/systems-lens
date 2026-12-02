import { readFileSync } from 'node:fs';
import { lens } from './lens';

// Node's globals and fs, declared here rather than pulling in @types/node for three lines.
declare const process: { argv: string[]; exitCode?: number; stdout: { write(s: string): void } };

const { out, code } = lens(process.argv.slice(2), (path) => readFileSync(path, 'utf8'));
process.stdout.write(out.endsWith('\n') ? out : `${out}\n`);
process.exitCode = code;
