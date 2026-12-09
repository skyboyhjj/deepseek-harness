import { describe, expect, it } from 'vitest'
import {
  fromGithubComment,
  fromGithubIssue,
  SourceAdapter,
  SuperagentEngine,
  threadKeyOf,
  type SourceMessage,
} from '../src/index.ts'

describe('fromGithubIssue', () => {
  it('normalizes an issue into a repo#number thread with an issue source', () => {
    const message = fromGithubIssue('skyboyhjj/ThinkingLearning', {
      number: 42,
      title: '第一性原理是什么',
      body: '请用课件解释',
      user: { login: 'alice' },
      createdAt: '2026-12-08T10:00:00Z',
    })

    expect(message.chatId).toBe('skyboyhjj/ThinkingLearning')
    expect(message.threadId).toBe('42')
    expect(threadKeyOf(message)).toBe('skyboyhjj/ThinkingLearning#42')
    expect(message.source).toBe('issue')
    expect(message.addressed).toBe(true)
    expect(message.direct).toBe(false)
    expect(message.text).toBe('第一性原理是什么\n请用课件解释')
    expect(message.occurredAt).toBe(Date.parse('2026-12-08T10:00:00Z'))
  })

  it('omits a null body from the normalized text', () => {
    const message = fromGithubIssue('repo/name', {
      number: 1,
      title: '标题',
      body: null,
      user: { login: 'a' },
      createdAt: '2026-12-08T10:00:00Z',
    })
    expect(message.text).toBe('标题')
  })
})

describe('fromGithubComment', () => {
  it('normalizes a comment onto its issue thread, defaulting to an issue source', () => {
    const message = fromGithubComment('skyboyhjj/ThinkingLearning', 42, {
      id: 7,
      body: '继续讲第一课',
      user: { login: 'bob' },
      createdAt: '2026-12-08T10:05:00Z',
    })

    expect(message.messageId).toBe('comment-7')
    expect(message.chatId).toBe('skyboyhjj/ThinkingLearning')
    expect(message.threadId).toBe('42')
    expect(message.source).toBe('issue')
    expect(message.text).toBe('继续讲第一课')
    expect(message.occurredAt).toBe(Date.parse('2026-12-08T10:05:00Z'))
  })

  it('marks a pull-request comment with a pr-comment source', () => {
    const message = fromGithubComment('repo/name', 9, {
      id: 3,
      body: 'x',
      user: { login: 'a' },
      createdAt: '2026-12-08T10:05:00Z',
    }, 'pr-comment')
    expect(message.source).toBe('pr-comment')
  })
})

describe('SourceAdapter source kind', () => {
  it('archives a GitHub message under its declared source kind', () => {
    const engine = new SuperagentEngine()
    const adapter = new SourceAdapter(engine.forSources())
    const { trigger } = adapter.ingest(fromGithubIssue('repo/name', {
      number: 1,
      title: 't',
      body: null,
      user: { login: 'a' },
      createdAt: '2026-12-08T10:00:00Z',
    }))
    expect(trigger.source).toBe('issue')
  })

  it('defaults a message without a source to group-message', () => {
    const engine = new SuperagentEngine()
    const adapter = new SourceAdapter(engine.forSources())
    const message: SourceMessage = {
      messageId: 'm',
      senderId: 's',
      self: false,
      chatId: 'c',
      direct: false,
      text: 'hi',
      addressed: true,
      occurredAt: 0,
      destination: 'c',
    }
    const { trigger } = adapter.ingest(message)
    expect(trigger.source).toBe('group-message')
  })
})
