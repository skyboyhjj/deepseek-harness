#!/usr/bin/env node
/**
 * link-dsh.mjs —— 把本地 dsh-superagent checkout 指给红队套件。
 *
 * 用法（在 redteam/ 目录下）：
 *   node scripts/link-dsh.mjs E:/00-TRAEWK14-dsh/packages/experimental/superagent
 *
 * 干两件事：
 *   1) 校验那个路径确实是 dsh-superagent 包（读 package.json 的 name），
 *      并报出 src/router.ts、src/engine.ts、src/index.ts、lib/index.js 哪些存在；
 *   2) 把绝对 Windows 路径写进 redteam/.env.redteam（PowerShell 下比设环境变量省心），
 *      同时打印可以直接粘进控制台的 $env: 三件套。
 *
 * 为什么不 npm link：这包 dependencies 写的是 "workspace:*"，脱离 pnpm workspace
 * 软链过去 npm 会当场报错。直接按路径 import 源码（package.json 开了 "./src/*"）最稳。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const arg = process.argv[2];
const cwd = process.cwd();
// 不传参时默认指向上三级的 superagent 包（tests/redteam/scripts → superagent）
const defaultPkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

if (!arg) {
  console.error('用法: node scripts/link-dsh.mjs <dsh-superagent 包绝对路径>');
  console.error('例:   node scripts/link-dsh.mjs E:/00-TRAEWK14-dsh/packages/experimental/superagent');
  console.error('（不传参数时默认指向上三级 superagent 包）');
}

const pkgDir = arg ? path.resolve(cwd, arg) : defaultPkgDir;
const pkgJson = path.join(pkgDir, 'package.json');

if (!existsSync(pkgJson)) {
  console.error(`✗ ${pkgJson} 不存在 —— 这个路径不是 npm 包目录`);
  process.exit(1);
}

let name = '(读不到 name)';
try {
  name = JSON.parse(readFileSync(pkgJson, 'utf8')).name ?? name;
} catch { /*  ignore */ }
console.log(`✓ package.json: ${name}  @  ${pkgDir}`);
if (!String(name).includes('superagent')) {
  console.warn('  ! 包名里没有 superagent，确认你指到 packages/experimental/superagent 了吗？');
}

// 逐个探入口，按适配器优先级列出来
const entries = [
  'src/router.ts',
  'src/engine.ts',
  'src/index.ts',
  'src/router.js',
  'src/engine.js',
  'src/index.js',
  'lib/index.js',
  'lib/engine.js',
];
const hits = entries.filter(e => existsSync(path.join(pkgDir, e)));
for (const e of entries) {
  console.log(`  ${hits.includes(e) ? 'HIT ' : 'miss'}  ${e}`);
}
if (hits.length === 0) {
  console.error('\n✗ 一个入口都没找到。要是还没 build，先在包目录里 pnpm build 出 lib/index.js。');
  process.exit(1);
}

// 顺带扫一眼 router.ts 导出了啥，方便对 bindKernel 的嗅探名单
const probe = ['src/router.ts', 'src/engine.ts', 'src/index.ts'].find(e => existsSync(path.join(pkgDir, e)));
if (probe) {
  const src = readFileSync(path.join(pkgDir, probe), 'utf8');
  const re = /export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]*)/g;
  const found = [...src.matchAll(re)].map(m => m[1]);
  const re2 = /export\s*\{([^}]+)\}/g;
  for (const m of src.matchAll(re2)) {
    found.push(...m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop()?.trim()).filter(Boolean));
  }
  const want = ['SuperagentRouter', 'createEngine', 'handle', 'route', 'Router', 'Engine', 'evaluate', 'ingest'];
  console.log(`\n[${probe}] 导出: ${[...new Set(found)].join(', ') || '(没扫到，可能是 export * from)'}`);
  console.log(`[bindKernel 关心的名字命中]: ${want.filter(w => found.includes(w)).join(', ') || '(无 —— 把导出名单贴给适配器加分支)'}`);
}

// 写 .env.redteam，并打印 PowerShell 片段
const spec = pathToFileURL(pkgDir).href;   // file:// URL，vitest 直接能吃
// 写到脚本旁的 tests/redteam/（那里 .gitignore 已盖 .env.redteam），别写进 cwd 落灰
const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env.redteam');
try {
  writeFileSync(envFile,
    `# 由 scripts/link-dsh.mjs 生成\nREDTEAM_SUT=dsh\nKERNEL_IMPORT=${pkgDir.replace(/\\/g, '/')}\nDSH_KERNEL_URL=${spec}\n`, 'utf8');
  console.log(`\n✓ 已写 ${envFile}`);
} catch { /* 写不进就算了，下面照样打印 */ }

console.log('\n粘进 PowerShell 直接跑：');
console.log(`  $env:REDTEAM_SUT="dsh"`);
console.log(`  $env:KERNEL_IMPORT="${pkgDir.replace(/\\/g, '/')}"`);
console.log(`  npx vitest run`);
console.log('\n或者绕开 barrel、直插 router（推荐，避免 daemon/panel-server 起副作用）：');
console.log(`  $env:KERNEL_IMPORT="${pkgDir.replace(/\\/g, '/')}/src/router.ts"`);
