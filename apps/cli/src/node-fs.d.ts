// The one piece of Node the command line uses, declared rather than adding @types/node.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
