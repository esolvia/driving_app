import { defineConfig } from 'vitest/config';
import path from 'path';
import type { Plugin } from 'vite';

// Absolute path to the api-server source root.
// import.meta.dirname is artifacts/driving-directions → ../../ is the workspace root
// api-server lives at artifacts/api-server, so we go up one and across.
const API_SERVER_SRC = path.resolve(import.meta.dirname, '../api-server/src');

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../..');

// Absolute path to the api-zod library source root.
const API_ZOD_SRC = path.resolve(import.meta.dirname, '../../lib/api-zod/src');

/**
 * Vite plugin that lets test files import from sibling packages using
 * "@api-server/..." or "@workspace/api-zod" without triggering Vite's
 * cross-root import block.  The resolveId hook runs before import-analysis,
 * so the resolved absolute path is never treated as a root-escaping traversal.
 */
const crossPackageResolvePlugin: Plugin = {
  name: 'cross-package-resolve',
  resolveId(id: string) {
    if (id.startsWith('@api-server/')) {
      const rel = id.slice('@api-server/'.length);
      return path.resolve(API_SERVER_SRC, rel + '.ts');
    }
    if (id === '@workspace/api-zod') {
      return path.resolve(API_ZOD_SRC, 'index.ts');
    }
  },
};

export default defineConfig({
  plugins: [crossPackageResolvePlugin],
  test: {
    environment: 'node',
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@workspace/api-zod': path.resolve(import.meta.dirname, '../../lib/api-zod/src/index.ts'),
    },
  },
});
