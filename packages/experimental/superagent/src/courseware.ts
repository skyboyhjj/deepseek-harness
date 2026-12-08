/**
 * Deterministic courseware executor: the M4 worker replaces the observe-mode
 * stub with real, deterministic answers drawn from the `first-principles-skills`
 * courseware (李善友《第一性原理》13 课). It never calls a model; it renders a
 * three-layer「概念 → 机制 → 应用」conclusion and cites real lesson titles.
 * @module @deepseek-ai/dsh-superagent
 */

import type { Worker, WorkerInput, WorkerResult } from './worker.ts'

/** One courseware lesson, pre-summarized into the three answer layers. */
export interface Lesson {
  /** One-based lesson ordinal. */
  readonly number: number
  /** The real lesson title from the courseware. */
  readonly title: string
  readonly concept: string
  readonly mechanism: string
  readonly application: string
}

/** The three-layer overview answer for the「第一性原理」topic. */
export interface CoursewareOverview {
  readonly concept: string
  readonly mechanism: string
  readonly application: string
}

/** The courseware's overall「第一性原理」answer. */
export const COURSEWARE_OVERVIEW: CoursewareOverview = {
  concept: '第一性原理是从不可再简化的基本假设（公理）出发、用演绎法进行推理的思维模型；它帮我们清洗大脑中不可靠的既有思维模式，建立可信赖的底层认知。',
  mechanism: '双轮驱动——用苏格拉底式追问层层下探到底层公理，再用费曼学习法把抽象原理讲清楚并验证自己是否真懂。',
  application: '马斯克用物理学思维把造火箭拆到材料成本（第12课），巴菲特用价值投资护城河思维做长期决策（第10课），孙正义用时光机模型跨时空套利（第11课）。',
}

/** The 13 real lessons, each pre-summarized into concept / mechanism / application. */
export const COURSEWARE_LESSONS: readonly Lesson[] = [
  {
    number: 1,
    title: '刻意练习三步骤：业余选手与高手的本质区别',
    concept: '高手与业余的本质区别不在天赋，而在是否用正确的方法刻意练习。',
    mechanism: '找到套路（思维模型）、拆解桥段、反复练习内化基本功。',
    application: '投资、写作、运动等专业能力的刻意训练。',
  },
  {
    number: 2,
    title: '李叫兽与芒格的思维模型学习法',
    concept: '用多元思维模型理解世界，避免单一视角的偏见。',
    mechanism: '格栅理论——跨学科收集思维模型，再组合用于决策。',
    application: '芒格的价值投资决策框架。',
  },
  {
    number: 3,
    title: '李善友教授如何从读书中学习？',
    concept: '读书的本质是建立认知结构，而非囤积信息。',
    mechanism: '主题式阅读 + 输出倒逼，把书读成自己的模型。',
    application: '构建个人知识体系。',
  },
  {
    number: 4,
    title: '第一性原理是使用演绎法的推理基石',
    concept: '第一性原理是演绎法推理的基石，从公理推出结论。',
    mechanism: '公理化 + 演绎推理，区别于归纳法与类比。',
    application: '建立可信赖的思维模型。',
  },
  {
    number: 5,
    title: '第一性原理背后的哲学基石',
    concept: '第一性原理有本体论与认识论的哲学根基。',
    mechanism: '追问「是什么」与「如何知道」，下探到不可再分的公理。',
    application: '理解科学范式与世界观。',
  },
  {
    number: 6,
    title: '如何发现第一性原理？',
    concept: '发现第一性原理有一套可操作的方法。',
    mechanism: '苏格拉底式追问 + 费曼学习法双轮驱动。',
    application: '从现象下探到底层原理。',
  },
  {
    number: 7,
    title: '整个工业革命和工商管理都建立在牛顿世界观之上',
    concept: '工业革命与工商管理建立在牛顿机械论世界观之上。',
    mechanism: '还原论 + 确定性因果。',
    application: '理解现代管理与工业逻辑。',
  },
  {
    number: 8,
    title: '创新建立在达尔文世界观之上',
    concept: '创新遵循达尔文进化论世界观。',
    mechanism: '变异、选择、遗传的演化机制。',
    application: '用演化思维理解创新与商业演化。',
  },
  {
    number: 9,
    title: '第一性原理如何影响政治经济',
    concept: '第一性原理可以推演政治经济制度。',
    mechanism: '从基本假设推导制度设计。',
    application: '政治经济分析。',
  },
  {
    number: 10,
    title: '如何像巴菲特一样思考？',
    concept: '巴菲特式思考即价值投资思维。',
    mechanism: '护城河 + 安全边际 + 能力圈。',
    application: '长期投资决策。',
  },
  {
    number: 11,
    title: '孙正义如何用时光机模型赢得科技浪潮',
    concept: '时光机模型即把成熟市场的模式搬到落后市场。',
    mechanism: '跨时空套利。',
    application: '捕捉科技浪潮投资机会。',
  },
  {
    number: 12,
    title: '马斯克的物理学思维与方法论',
    concept: '物理学第一性思维即拆到物理极限再重构。',
    mechanism: '把问题拆到基本物理量与材料成本，再重新组合。',
    application: '特斯拉与 SpaceX 的成本重构。',
  },
  {
    number: 13,
    title: '从递弱代偿原理中推导出非连续性模型',
    concept: '递弱代偿原理：存在度递弱、代偿度递增。',
    mechanism: '由递弱代偿推导出非连续性模型。',
    application: '理解系统演化与断点。',
  },
]

/** Chinese numeral digits one through nine. */
const CN: Readonly<Record<string, number>> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

/**
 * Convert a Chinese lesson ordinal (一～十三) to its number.
 * @param token - a Chinese numeral token of the form 一～九、十、十一～十九.
 * @returns the integer value.
 */
export function chineseToNumber(token: string): number {
  if (token === '十') return 10
  if (token.startsWith('十')) return 10 + CN[token[1]!]!
  return CN[token]!
}

/**
 * Parse a「第 N 课」request into its lesson number.
 * @param text - the request text.
 * @returns the lesson number, or `undefined` when the text does not name one.
 */
export function parseLessonNumber(text: string): number | undefined {
  const match = /第([0-9]+|[一二三四五六七八九十]+)课/.exec(text)
  if (match === null) return undefined
  const token = match[1]!
  const number = /^[0-9]+$/.test(token) ? Number(token) : chineseToNumber(token)
  return Number.isInteger(number) && number > 0 ? number : undefined
}

/**
 * Render one lesson as the three-layer answer.
 * @param lesson - the lesson to render.
 * @returns the「概念 → 机制 → 应用」conclusion with its citation.
 */
export function renderLesson(lesson: Lesson): string {
  return `【概念】${lesson.concept}\n【机制】${lesson.mechanism}\n【应用】${lesson.application}\n（引用：第${lesson.number}课《${lesson.title}》）`
}

/**
 * Render the courseware overview as the three-layer answer.
 * @param overview - the overview to render.
 * @returns the「概念 → 机制 → 应用」conclusion.
 */
export function renderOverview(overview: CoursewareOverview): string {
  return `【概念】${overview.concept}\n【机制】${overview.mechanism}\n【应用】${overview.application}`
}

/** Deterministic courseware executor producing three-layer answers. */
export class CoursewareWorker implements Worker {
  constructor(
    private readonly lessons: readonly Lesson[] = COURSEWARE_LESSONS,
    private readonly overview: CoursewareOverview = COURSEWARE_OVERVIEW,
  ) {}

  /**
   * Answer one request from the courseware. A「第 N 课」request returns that
   * lesson; any other request returns the「第一性原理」overview. An
   * out-of-range lesson number reports how many lessons exist.
   * @param input - the round context, including the triggering text.
   * @returns a `ready` report whose conclusion is the three-layer answer.
   */
  async run(input: WorkerInput): Promise<WorkerResult> {
    const number = parseLessonNumber(input.text)
    if (number === undefined) {
      return { kind: 'ready', conclusion: renderOverview(this.overview) }
    }
    if (number > this.lessons.length) {
      return { kind: 'ready', conclusion: `本课表共 ${this.lessons.length} 课，没有第 ${number} 课。` }
    }
    return { kind: 'ready', conclusion: renderLesson(this.lessons[number - 1]!) }
  }
}
