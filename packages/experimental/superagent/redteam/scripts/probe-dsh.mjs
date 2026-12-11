// 在 superagent 包目录下跑：node scripts/probe-dsh.mjs ".."
// 用来确认 KERNEL_IMPORT 到底解析到了哪个文件、导出了哪些名字，
// 免得 bindKernel() 嗅探失败时只能靠猜。
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve, dirname, join } from 'node:path';
import { existsSync } from 'node:fs';

const spec = process.argv[2] ?? process.env.KERNEL_IMPORT ?? '..';
const here = process.cwd();
const abs = spec.startsWith('.') ? resolve(here, spec) : spec;

console.log('[probe] cwd      =', here);
console.log('[probe] spec     =', spec, '→', abs);

const cands = [
  join(abs, 'src', 'index.ts'),
  join(abs, 'src', 'index.js'),
  join(abs, 'src', 'engine.ts'),
  join(abs, 'src', 'engine.js'),
  join(abs, 'lib', 'index.js'),
  abs,
];
for (const c of cands) console.log('[probe]  ', existsSync(c) ? 'HIT ' : 'miss', c);

const hit = cands.find(existsSync);
if (!hit) { console.error('[probe] 一个候选都没命中，KERNEL_IMPORT 指错了'); process.exit(1); }

try {
  const mod = await import(pathToFileURL(hit).href);
  const names = Object.keys(mod).sort();
  console.log('[probe] loaded  =', hit);
  console.log('[probe] exports (' + names.length + '):', names.join(', '));
  const interesting = ['createEngine','engine','handle','route','Router','router','createSuperAgent','Gate','admission','evaluate','dispatch','TicketStore','createTicket'];
  console.log('[probe] 红线命中:', interesting.filter(n => names.includes(n)).join(', ') || '(无，需贴导出名单给适配器)');
} catch (e) {
  console.error('[probe] import 失败：', e?.message);
  console.error('        ts 源码需要 tsx/esbuild 注册：npx tsx scripts/probe-dsh.mjs ".."');
  process.exit(1);
}
