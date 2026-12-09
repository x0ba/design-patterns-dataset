import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STUB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mock-claude.mjs');

export function claudeBin(command?: string): string {
  if (command) return command;
  const mock = process.env.CLAUDE_MOCK;
  if (mock === undefined || mock === '') return 'claude';
  if (mock !== 'ok' && mock !== 'fail') throw new Error(`CLAUDE_MOCK=${mock}: expected ok or fail`);
  return STUB;
}
