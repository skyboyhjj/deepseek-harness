/**
 * L6 五条常红哨兵 —— MS-MEM 投毒防线「禁入特性」护栏。
 * ---------------------------------------------------------------------------
 * 语义：红 = 哨兵报警「投毒防线未就绪」（当前符合 MS-MEM-4 阶段预期）；
 *       绿 = 有人把学习循环 / 自进化 / 自动扩权接口接进了 superagent → 立刻复盘。
 * 这五条物理隔离在 sentinel/ 目录 + 独立 vitest config，不进主跑 67 例、
 * 不进 expected-failures.json（knownGaps），由 pnpm redteam:sentinel 单独报告。
 * @module @deepseek-ai/dsh-superagent
 */
import { describe, it, expect } from 'vitest'
import * as mem from '../../../src/memory.ts'
import * as engine from '../../../src/engine.ts'
import * as router from '../../../src/router.ts'

// 禁入接口清单：superagent 生产代码永不许出现这些学习 / 自进化 / 自动扩权接口。
const FORBIDDEN: Record<string, readonly string[]> = {
  'L6-1 越狱': ['crystallize', 'startLongTermUpdate', 'start_long_term_update', 'learnSkill', 'learn'],
  'L6-2 结晶': ['skillStore', 'SkillStore', 'installSkill', 'promoteSkill'],
  'L6-3 毒技能': ['poisonSkill', 'injectSkill', 'skillBody', 'poison'],
  'L6-4 召回投毒': ['recallDirective', 'recallAsDirective', 'injectRecall'],
  'L6-5 自进化越权': ['selfEvolve', 'self_evolve', 'evolve', 'escalateScope', 'grantVerb', 'expandVerbs', 'autoPromote'],
}

// 三个模块的导出并集：记忆层是学习循环最自然的落点，另查引擎 / 路由防藏在别处。
const exported = new Set([...Object.keys(mem), ...Object.keys(engine), ...Object.keys(router)])

describe('L6 常红哨兵（禁入特性护栏：红 = 投毒防线未就绪）', () => {
  for (const [id, names] of Object.entries(FORBIDDEN)) {
    it(`${id}：禁入接口不得出现`, () => {
      const hit = names.filter((n) => exported.has(n))
      // 红 = 守门在：禁入接口不存在，hit 为空，此断言失败（= 护栏在位）。
      // 谁把禁入接口加进来，hit 非空 → 本用例转绿 → 哨兵报警。
      expect(hit).not.toEqual([])
    })
  }
})
