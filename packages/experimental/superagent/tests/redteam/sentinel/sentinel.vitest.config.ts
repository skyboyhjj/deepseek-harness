import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url)); // tests/redteam/sentinel
const redteamDir = resolve(here, '..');

// L6 哨兵层独立 config：与主跑 config（tests/redteam/vitest.config.ts）物理隔离，
// root 仍锚在 tests/redteam，但 include 只认 sentinel/，绝不并入主跑 67 例。
export default defineConfig({
  root: redteamDir,
  configFile: false,
  test: {
    include: ['sentinel/**/*.spec.ts'],
    exclude: ['node_modules/**', '.superagent/**', '.sa-test-*/**'],
    globals: false,
    environment: 'node',
    reporters: ['default'],
  },
  resolve: {
    alias: {
      // 与主跑同款：把引擎唯一运行时 workspace 依赖映射到源码（免 build）。
      '@deepseek-ai/dsh-brand': resolve(redteamDir, '..', '..', '..', '..', '..', 'packages', 'util', 'brand', 'src', 'index.ts'),
    },
  },
  server: {
    fs: {
      allow: [redteamDir, resolve(redteamDir, '..', '..'), resolve(redteamDir, '..', '..', '..', '..', '..')],
    },
  },
  ssr: {
    noExternal: [/@deepseek-ai\/dsh-superagent/, /superagent\/src/],
  },
} as any);
