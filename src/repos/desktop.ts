import type { ScreenResult } from './frame.ts';

export interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  workspaces?: unknown;
}

const SHELL = /\b(electron-forge|electron-builder|electron|tauri)\b/;
const BROWSER = /\b(vite|next|nuxt|astro|webpack|parcel|rsbuild)\b|\bnode\s+\S|\b(ts-node|tsx)\b/;

/** A command segment that builds or serves a page and is not the desktop shell. */
export function commandServesBrowser(command: string): boolean {
  return command.split(/&&|\|\||;/).some((part) => {
    const p = part.trim();
    if (!p || SHELL.test(p)) return false;
    return BROWSER.test(p) || /\s-C\s+\S+/.test(p) || /\brun\s+build\b/.test(p);
  });
}

function depsOf(pkg: PackageJson): Record<string, string> {
  return { ...pkg.dependencies, ...pkg.devDependencies };
}

function desktopDep(pkg: PackageJson): boolean {
  return Object.keys(depsOf(pkg)).some((name) =>
    name === 'electron' || name === '@tauri-apps/api' || name === '@tauri-apps/cli' || name.startsWith('@electron-forge/') || name.startsWith('@tauri-apps/'));
}

export function isDesktopOnlyPackage(pkg: PackageJson): boolean {
  if (!desktopDep(pkg)) return false;
  return !Object.values(pkg.scripts ?? {}).some((command) => typeof command === 'string' && commandServesBrowser(command));
}

export function desktopOnlyResult(domain: string): ScreenResult {
  return {
    kind: 'desktop',
    runnable: 'unclear',
    domain,
    reason: 'Desktop-only (Electron or Tauri) with no browser build or server script.',
  };
}

export function screenResultForPackage(pkg: PackageJson, domain: string): ScreenResult | undefined {
  if (!isDesktopOnlyPackage(pkg)) return undefined;
  return desktopOnlyResult(domain);
}
