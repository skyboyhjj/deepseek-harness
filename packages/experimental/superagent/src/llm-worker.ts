/**
 * LLM-backed executor: the M5 worker answers through a real model call while
 * keeping the deterministic courseware as the grounded context. It depends on
 * an injected text generator, so tests drive a deterministic stub and the
 * runtime adapter wires `@deepseek-ai/dsh-llm`.
 * @module @deepseek-ai/dsh-superagent
 */

import type { CoursewareOverview, Lesson } from './courseware.ts'
import { COURSEWARE_LESSONS, COURSEWARE_OVERVIEW, parseLessonNumber } from './courseware.ts'
import type { Worker, WorkerInput, WorkerResult } from './worker.ts'

/** One prompt message for the injected text generator. */
export interface LlmMessage {
  readonly role: 'system' | 'user'
  readonly content: string
}

/** Generates text from an ordered prompt; the runtime adapter wires the real model. */
export type TextGenerator = (messages: readonly LlmMessage[]) => Promise<string>

/**
 * Build the system prompt: the three-layer answer contract plus the courseware
 * overview and lesson list as grounded context.
 * @param overview - the courseware overview.
 * @param lessons - the courseware lessons.
 * @returns the assembled system prompt text.
 */
export function buildSystemPrompt(overview: CoursewareOverview, lessons: readonly Lesson[]): string {
  const catalog = lessons.map(lesson => `${lesson.number}. ${lesson.title}：${lesson.concept}`).join('\n')
  return [
    '你是《第一性原理》课程的答疑助手。',
    '请严格按三层结构回答，每层各成一段：',
    '【概念】用一句话讲清核心概念；',
    '【机制】说明它的运作机制或方法论；',
    '【应用】给出一个真实的应用案例。',
    `课程总览：\n【概念】${overview.concept}\n【机制】${overview.mechanism}\n【应用】${overview.application}`,
    `课程目录：\n${catalog}`,
  ].join('\n\n')
}

/** LLM-backed executor producing three-layer answers. */
export class LLMWorker implements Worker {
  constructor(
    private readonly generate: TextGenerator,
    private readonly lessons: readonly Lesson[] = COURSEWARE_LESSONS,
    private readonly overview: CoursewareOverview = COURSEWARE_OVERVIEW,
  ) {}

  /**
   * Answer one request through the model. A「第 N 课」request names its lesson;
   * any other request answers the「第一性原理」topic. The courseware context is
   * supplied in the system prompt, so the model answers with grounded detail.
   * A generator failure propagates to the caller, which may fall back to a
   * deterministic worker.
   * @param input - the round context, including the triggering text.
   * @returns a `ready` report whose conclusion is the model's answer.
   */
  async run(input: WorkerInput): Promise<WorkerResult> {
    const number = parseLessonNumber(input.text)
    const userContent = number !== undefined && number <= this.lessons.length
      ? `${input.text}\n（请围绕第 ${number} 课《${this.lessons[number - 1]!.title}》展开）`
      : input.text
    const conclusion = await this.generate([
      { role: 'system', content: buildSystemPrompt(this.overview, this.lessons) },
      { role: 'user', content: userContent },
    ])
    return { kind: 'ready', conclusion }
  }
}
