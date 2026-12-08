import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  chineseToNumber,
  COURSEWARE_LESSONS,
  COURSEWARE_OVERVIEW,
  CoursewareWorker,
  parseLessonNumber,
  renderLesson,
  renderOverview,
} from '../src/index.ts'
import type { AssignmentId, TicketId } from '../src/index.ts'

function input(text: string) {
  return {
    ticketId: brandString<TicketId>('tkt-1'),
    assignmentId: brandString<AssignmentId>('asg-1'),
    workdir: 'work/tkt-1',
    text,
  }
}

describe('chineseToNumber', () => {
  it('converts single digits, ten, and teens', () => {
    expect(chineseToNumber('一')).toBe(1)
    expect(chineseToNumber('十')).toBe(10)
    expect(chineseToNumber('十三')).toBe(13)
  })
})

describe('parseLessonNumber', () => {
  it('parses Chinese and Arabic lesson ordinals', () => {
    expect(parseLessonNumber('带我从第一课开始')).toBe(1)
    expect(parseLessonNumber('讲第10课')).toBe(10)
    expect(parseLessonNumber('讲第十三课')).toBe(13)
  })

  it('returns undefined when the text names no lesson', () => {
    expect(parseLessonNumber('第一性原理是怎么一回事')).toBeUndefined()
    expect(parseLessonNumber('讲第0课')).toBeUndefined()
  })
})

describe('renderLesson and renderOverview', () => {
  it('renders the three layers with a citation', () => {
    const lesson = COURSEWARE_LESSONS[0]!
    const text = renderLesson(lesson)
    expect(text).toContain('【概念】')
    expect(text).toContain('【机制】')
    expect(text).toContain('【应用】')
    expect(text).toContain('第1课《刻意练习三步骤：业余选手与高手的本质区别》')
  })

  it('renders the overview as three layers', () => {
    const text = renderOverview(COURSEWARE_OVERVIEW)
    expect(text).toContain('【概念】')
    expect(text).toContain('【机制】')
    expect(text).toContain('【应用】')
    expect(text).toContain('第12课')
  })
})

describe('CoursewareWorker', () => {
  it('answers the first-principles question with the overview', async () => {
    const worker = new CoursewareWorker()
    const result = await worker.run(input('第一性原理是怎么一回事'))
    expect(result.kind).toBe('ready')
    expect(result.conclusion).toContain('第一性原理是从不可再简化的基本假设')
    expect(result.conclusion).toContain('双轮驱动')
  })

  it('answers a lesson request with that lesson', async () => {
    const worker = new CoursewareWorker()
    const result = await worker.run(input('带我从第一课开始'))
    expect(result.conclusion).toContain('【概念】高手与业余的本质区别')
    expect(result.conclusion).toContain('第1课《刻意练习三步骤：业余选手与高手的本质区别》')
  })

  it('reports an out-of-range lesson number', async () => {
    const worker = new CoursewareWorker()
    const result = await worker.run(input('讲第99课'))
    expect(result.conclusion).toContain('共 13 课')
    expect(result.conclusion).toContain('没有第 99 课')
  })
})
