import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  FatalError,
  GithubConnector,
  isBotActor,
  issueNumberOf,
  parseIssueDestination,
  RetryableError,
} from '../src/index.ts'
import type { CliResult, CliRunner } from '../src/index.ts'
import type { GhIssue, GhIssueComment } from '../src/index.ts'
import type { Reply, ReplyId, ReportId, TicketId } from '../src/index.ts'

function recordingCli(results: CliResult[]): {
  cli: CliRunner
  calls: Array<{ command: string; args: readonly string[] }>
} {
  const calls: Array<{ command: string; args: readonly string[] }> = []
  const cli: CliRunner = {
    run: async (command, args) => {
      calls.push({ command, args })
      const result = results[calls.length - 1]
      if (result === undefined) throw new Error('unexpected extra CLI call')
      return result
    },
  }
  return { cli, calls }
}

function issue(number: number, title: string, login: string, isPr = false, type?: string): GhIssue {
  return {
    number,
    title,
    body: `${title} 的正文`,
    user: { login, ...(type === undefined ? {} : { type }) },
    created_at: '2026-12-08T10:00:00Z',
    ...(isPr ? { pull_request: { url: 'https://api.github.com/repos/o/r/pulls/1' } } : {}),
  }
}

function comment(id: number, issueNumber: number, body: string, login: string, type?: string): GhIssueComment {
  return {
    id,
    body,
    user: { login, ...(type === undefined ? {} : { type }) },
    created_at: '2026-12-08T10:05:00Z',
    issue_url: `https://api.github.com/repos/o/r/issues/${issueNumber}`,
  }
}

function reply(destination: string, summary: string): Reply {
  return {
    id: brandString<ReplyId>('rpy-1'),
    ticketId: brandString<TicketId>('tkt-1'),
    reportId: brandString<ReportId>('rpt-1'),
    destination,
    summary,
    sentAt: 0,
  }
}

describe('issueNumberOf', () => {
  it('extracts the trailing issue number from an issue_url', () => {
    expect(issueNumberOf('https://api.github.com/repos/o/r/issues/42')).toBe(42)
  })

  it('rejects a malformed issue_url', () => {
    expect(() => issueNumberOf('https://api.github.com/repos/o/r/issues/x')).toThrow(FatalError)
  })
})

describe('parseIssueDestination', () => {
  it('parses a repo#number destination', () => {
    expect(parseIssueDestination('o/r#42')).toEqual({ repo: 'o/r', number: 42 })
  })

  it('rejects destinations without a number or with a bad number', () => {
    expect(() => parseIssueDestination('o/r')).toThrow(FatalError)
    expect(() => parseIssueDestination('o/r#')).toThrow(FatalError)
    expect(() => parseIssueDestination('o/r#x')).toThrow(FatalError)
  })
})

describe('isBotActor', () => {
  it('identifies the configured login and GitHub App authors', () => {
    expect(isBotActor({ login: 'gh-bot' }, 'gh-bot')).toBe(true)
    expect(isBotActor({ login: 'alice' }, 'gh-bot')).toBe(false)
    expect(isBotActor({ login: 'alice', type: 'Bot' }, undefined)).toBe(true)
    expect(isBotActor({ login: 'alice', type: 'User' }, undefined)).toBe(false)
  })
})

describe('GithubConnector.poll', () => {
  it('fetches and normalizes issues and comments, deduping by number and id', async () => {
    const { cli } = recordingCli([
      { stdout: JSON.stringify([issue(2, '第二课', 'bob'), issue(1, '第一课', 'alice')]), stderr: '', code: 0 },
      { stdout: JSON.stringify([comment(101, 1, '继续', 'alice')]), stderr: '', code: 0 },
      { stdout: JSON.stringify([issue(2, '第二课', 'bob'), issue(1, '第一课', 'alice'), issue(3, '第三课', 'carol')]), stderr: '', code: 0 },
      { stdout: JSON.stringify([comment(101, 1, '继续', 'alice'), comment(102, 3, '带我从第一课开始', 'carol')]), stderr: '', code: 0 },
    ])
    const connector = new GithubConnector({ cli, repo: 'o/r' })

    const first = await connector.poll()
    expect(first.map(message => message.messageId)).toEqual(['issue-1', 'issue-2', 'comment-101'])

    const second = await connector.poll()
    expect(second.map(message => message.messageId)).toEqual(['issue-3', 'comment-102'])
    expect(second[1]!.threadId).toBe('3')
    expect(second[1]!.source).toBe('issue')
  })

  it('marks pull-request comments as pr-comment and skips the bot own comments', async () => {
    const { cli } = recordingCli([
      { stdout: JSON.stringify([issue(1, 'PR 标题', 'alice', true)]), stderr: '', code: 0 },
      { stdout: JSON.stringify([comment(1, 1, 'review', 'alice'), comment(2, 1, 'bot 回执', 'gh-bot')]), stderr: '', code: 0 },
    ])
    const connector = new GithubConnector({ cli, repo: 'o/r', botLogin: 'gh-bot' })

    const messages = await connector.poll()
    expect(messages.map(message => message.messageId)).toEqual(['issue-1', 'comment-1'])
    expect(messages[1]!.source).toBe('pr-comment')
  })

  it('returns no messages when the repo has no issues or comments', async () => {
    const { cli } = recordingCli([
      { stdout: JSON.stringify([]), stderr: '', code: 0 },
      { stdout: JSON.stringify([]), stderr: '', code: 0 },
    ])
    const connector = new GithubConnector({ cli, repo: 'o/r' })
    expect(await connector.poll()).toEqual([])
  })

  it('skips an issue authored by the bot', async () => {
    const { cli } = recordingCli([
      { stdout: JSON.stringify([issue(1, '标题', 'gh-bot')]), stderr: '', code: 0 },
      { stdout: JSON.stringify([]), stderr: '', code: 0 },
    ])
    const connector = new GithubConnector({ cli, repo: 'o/r', botLogin: 'gh-bot' })

    expect(await connector.poll()).toEqual([])
  })

  it('skips GitHub App authors (type: Bot) when no bot login is set', async () => {
    const { cli } = recordingCli([
      { stdout: JSON.stringify([issue(1, '标题', 'gh-app', false, 'Bot')]), stderr: '', code: 0 },
      { stdout: JSON.stringify([comment(1, 1, 'bot 回执', 'gh-app', 'Bot')]), stderr: '', code: 0 },
    ])
    const connector = new GithubConnector({ cli, repo: 'o/r' })

    expect(await connector.poll()).toEqual([])
  })

  it('throws a retryable failure when the CLI exits non-zero', async () => {
    const { cli } = recordingCli([{ stdout: '', stderr: 'boom', code: 1 }])
    const connector = new GithubConnector({ cli, repo: 'o/r' })
    await expect(connector.poll()).rejects.toThrow(RetryableError)
  })

  it('resumes from an injected cursor, skipping already-seen issues and comments', async () => {
    const { cli } = recordingCli([
      { stdout: JSON.stringify([issue(3, '第三课', 'carol')]), stderr: '', code: 0 },
      { stdout: JSON.stringify([comment(102, 3, '继续', 'carol')]), stderr: '', code: 0 },
    ])
    const connector = new GithubConnector({ cli, repo: 'o/r', cursor: { githubLastIssueNumber: 2, githubLastCommentId: 101 } })

    const messages = await connector.poll()
    expect(messages.map(message => message.messageId)).toEqual(['issue-3', 'comment-102'])
  })

  it('reports zero cursors before the first poll and the last ids after', async () => {
    const { cli } = recordingCli([
      { stdout: JSON.stringify([issue(2, '第二课', 'bob')]), stderr: '', code: 0 },
      { stdout: JSON.stringify([comment(101, 2, '继续', 'bob')]), stderr: '', code: 0 },
    ])
    const connector = new GithubConnector({ cli, repo: 'o/r' })

    expect(connector.getCursor()).toEqual({ githubLastIssueNumber: 0, githubLastCommentId: 0 })
    await connector.poll()
    expect(connector.getCursor()).toEqual({ githubLastIssueNumber: 2, githubLastCommentId: 101 })
  })
})

describe('GithubConnector.send', () => {
  it('posts the reply summary as a comment on the destination issue', async () => {
    const { cli, calls } = recordingCli([{ stdout: '', stderr: '', code: 0 }])
    const connector = new GithubConnector({ cli, repo: 'o/r' })

    await connector.send(reply('o/r#42', '概念→机制→应用三层解答'))

    expect(calls).toHaveLength(1)
    expect(calls[0]!.command).toBe('gh')
    expect(calls[0]!.args).toContain('issue')
    expect(calls[0]!.args).toContain('42')
    expect(calls[0]!.args).toContain('o/r')
    expect(calls[0]!.args).toContain('概念→机制→应用三层解答')
  })

  it('throws a retryable failure when the comment post exits non-zero', async () => {
    const { cli } = recordingCli([{ stdout: '', stderr: 'denied', code: 1 }])
    const connector = new GithubConnector({ cli, repo: 'o/r' })
    await expect(connector.send(reply('o/r#42', 'x'))).rejects.toThrow(RetryableError)
  })
})

describe('GithubConnector.owns', () => {
  it('owns its repo#number and rejects other destinations', () => {
    const { cli } = recordingCli([])
    const connector = new GithubConnector({ cli, repo: 'o/r' })

    expect(connector.owns('o/r#3')).toBe(true)
    expect(connector.owns('other/r#3')).toBe(false)
    expect(connector.owns('o/r')).toBe(false)
    expect(connector.owns('')).toBe(false)
    expect(connector.owns('o/r#')).toBe(false)
  })
})
