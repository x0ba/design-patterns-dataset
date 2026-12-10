import fs from 'node:fs';
import path from 'node:path';
import { NextResponse, type NextRequest } from 'next/server';

function codebookFile() {
  const beside = path.join(process.cwd(), 'dist/codebook.json');
  if (fs.existsSync(beside)) return beside;
  return path.join(process.cwd(), '../dist/codebook.json');
}

let cached: { mtimeMs: number; id: string | null } | undefined;

function firstEntryId(): string | null {
  let mtimeMs: number;
  const file = codebookFile();
  try { mtimeMs = fs.statSync(file).mtimeMs; } catch { return null; }
  if (cached?.mtimeMs === mtimeMs) return cached.id;
  let id: string | null = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { entries?: { id?: string }[] };
    id = parsed.entries?.[0]?.id ?? null;
  } catch {
    id = null;
  }
  cached = { mtimeMs, id };
  return id;
}

export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname !== '/codebook') return NextResponse.next();
  const id = firstEntryId();
  if (!id) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = `/codebook/${encodeURIComponent(id)}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: '/codebook' };
