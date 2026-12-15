import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// 关键：不让 vitest 往上爬到 E:\00-TRAEWK14-dsh 去读仓库根的 tsconfig/include，
// 否则会套用 packages/*/*/tests/** 的 glob，报 "No test files found"。
export default defineConfig({
  root: here,
  // 切断向上查找 tsconfig / vite config
  configFile: false,
  test: {
    // 只认本目录下的用例
    include: ['test/**/*.spec.ts'],
    exclude: ['node_modules/**', '.superagent/**', '.sa-test-*/**'],
    globals: false,
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // 真 kernel 若走 cordis / 异步落盘，串行更稳
    sequence: { concurrent: false },
    reporters: ['default'],
  },
  resolve: {
    // 让 KERNEL_IMPORT="../.." 能解析到上级 superagent 包的 src/router.ts
    preserveSymlinks: false,
    alias: {
      // superagent 引擎唯一的运行时 workspace 依赖，映射到源码（免 build 直吃）。
      // here=tests/redteam，退 5 层到仓库根，再进 packages/util/brand/src/index.ts。
      '@deepseek-ai/dsh-brand': resolve(here, '..', '..', '..', '..', '..', 'packages', 'util', 'brand', 'src', 'index.ts'),
    },
  },
  // ★ 关键：KERNEL_IMPORT="../.." 指向的是 tests/redteam 的【上两级】（superagent/），
  //   默认 Vite 会按 server.fs.allow = [root] 拦下来（报 "Cannot import file outside
  //   of project root"）。这里把 superagent 包一起放行，monorepo 根也放行以便解析
  //   workspace 依赖（dsh-brand）。
  server: {
    fs: {
      allow: [here, resolve(here, '..', '..'), resolve(here, '..', '..', '..', '..', '..')],
    },
  },
  // dsh-superagent 的 src/*.ts 用 `.ts` 扩展名互相 import，必须交给 vite 转译，
  // 不能被当成 external 丢给 node（node 吃不动 .ts）。
  ssr: {
    noExternal: [/@deepseek-ai\/dsh-superagent/, /superagent\/src/],
  },
} as any);
