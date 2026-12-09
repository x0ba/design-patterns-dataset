import path from 'node:path';
import type { NextConfig } from 'next';

// The console imports the pipeline code in ../src, so the repo root is the
// project root for bundling and file tracing.
const root = path.resolve(import.meta.dirname, '..');

const extraOrigins = process.env.ALLOWED_DEV_ORIGINS?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];

const config: NextConfig = {
  turbopack: { root },
  outputFileTracingRoot: root,
  devIndicators: false,
  // Dev HMR only accepts localhost origins by default; bind HOST=0.0.0.0 for Tailscale/LAN.
  allowedDevOrigins: ['localhost', '127.0.0.1', ...extraOrigins],
};

export default config;
