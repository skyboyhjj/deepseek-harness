import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { fromLarkCliMessage, LarkConnector, RetryableError } from '../src/index.ts'
import type { CliResult, CliRunner } from '../src/index.ts'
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

function listJson(rows: Array<{ id: string; content: string; type: string; sender: string; openBotId?: string }>): string {
  return JSON.stringify({
    ok: true,
    data: {
      messages: rows.map(row => ({
        message_id: row.id,
        content: row.content,
        create_time: '2026-12-08 16:00',
        msg_type: row.type,
        chat_id: 'oc_group',
        sender: {
          id: row.sender,
          ...(row.openBotId === undefined ? {} : { open_bot_id: row.openBotId }),
        },
      })),
    },
  })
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

describe('fromLarkCliMessage', () => {
  it('normalizes a text message', () => {
    const message = fromLarkCliMessage({
      message_id: 'om_1',
      content: '第一性原理是怎么一回事',
      create_time: '2026-12-08 16:00',
      msg_type: 'text',
      chat_id: 'oc_group',
      sender: { id: 'ou_alice' },
    }, 'ou_bot', true)

    expect(message).toBeDefined()
    expect(message!.messageId).toBe('om_1')
    expect(message!.senderId).toBe('ou_alice')
    expect(message!.self).toBe(false)
    expect(message!.chatId).toBe('oc_group')
    expect(message!.addressed).toBe(true)
    expect(message!.text).toBe('第一性原理是怎么一回事')
    expect(message!.source).toBe('group-message')
  })

  it('carries a non-empty thread id and drops an empty one', () => {
    const threaded = fromLarkCliMessage({
      message_id: 'om_4', content: '带我从第一课开始', create_time: '2026-12-08 16:03', msg_type: 'text', chat_id: 'oc_group', thread_id: 'omt_1',
      sender: { id: 'ou_alice' },
    }, 'ou_bot', true)
    expect(threaded!.threadId).toBe('omt_1')

    const empty = fromLarkCliMessage({
      message_id: 'om_5', content: 'x', create_time: '2026-12-08 16:04', msg_type: 'text', chat_id: 'oc_group', thread_id: '',
      sender: { id: 'ou_alice' },
    }, 'ou_bot', true)
    expect(empty!.threadId).toBeUndefined()
  })

  it('marks the bot itself as self and skips system rows', () => {
    const self = fromLarkCliMessage({
      message_id: 'om_2', content: 'hi', create_time: '2026-12-08 16:01', msg_type: 'text', chat_id: 'oc_group',
      sender: { id: 'ou_bot' },
    }, 'ou_bot', true)
    expect(self!.self).toBe(true)

    const system = fromLarkCliMessage({
      message_id: 'om_3', content: 'x joined', create_time: '2026-12-08 16:02', msg_type: 'system', chat_id: 'oc_group',
      sender: { id: '' },
    }, 'ou_bot', true)
    expect(system).toBeUndefined()
  })

  it('marks the bot itself as self via its open_bot_id when the sender id is the app id', () => {
    const self = fromLarkCliMessage({
      message_id: 'om_6', content: 'hi', create_time: '2026-12-08 16:05', msg_type: 'text', chat_id: 'oc_group',
      sender: { id: 'cli_app', open_bot_id: 'ou_bot' },
    }, 'ou_bot', true)
    expect(self!.self).toBe(true)
  })

  it('maps a quoted reply (reply_to) onto the replied message thread', () => {
    const message = fromLarkCliMessage({
      message_id: 'om_7', content: '带我从第一课开始', create_time: '2026-12-08 16:06', msg_type: 'text', chat_id: 'oc_group', reply_to: 'om_3',
      sender: { id: 'ou_alice' },
    }, 'ou_bot', true)
    expect(message!.threadId).toBe('om_3')
  })
})

describe('LarkConnector.poll', () => {
  it('fetches and normalizes fresh messages, then dedups on the next poll', async () => {
    const { cli, calls } = recordingCli([
      { stdout: listJson([
        { id: 'om_1', content: '你好', type: 'text', sender: 'ou_alice' },
        { id: 'om_2', content: '第一性原理是怎么一回事', type: 'text', sender: 'ou_alice' },
      ]), stderr: '', code: 0 },
      { stdout: listJson([
        { id: 'om_1', content: '你好', type: 'text', sender: 'ou_alice' },
        { id: 'om_2', content: '第一性原理是怎么一回事', type: 'text', sender: 'ou_alice' },
        { id: 'om_3', content: '带我从第一课开始', type: 'text', sender: 'ou_alice' },
      ]), stderr: '', code: 0 },
    ])
    const connector = new LarkConnector({ cli, chatId: 'oc_group', botOpenId: 'ou_bot' })

    const first = await connector.poll()
    expect(first.map(message => message.text)).toEqual(['你好', '第一性原理是怎么一回事'])

    const second = await connector.poll()
    expect(second.map(message => message.text)).toEqual(['带我从第一课开始'])

    expect(calls).toHaveLength(2)
    expect(calls[0]!.command).toBe('lark-cli')
    expect(calls[0]!.args).toContain('+chat-messages-list')
  })

  it('skips the bot own messages so replies are not re-ingested', async () => {
    const { cli } = recordingCli([
      { stdout: listJson([
        { id: 'om_1', content: '你好', type: 'text', sender: 'ou_alice' },
        { id: 'om_2', content: '【概念】第一性原理…', type: 'text', sender: 'cli_app', openBotId: 'ou_bot' },
      ]), stderr: '', code: 0 },
    ])
    const connector = new LarkConnector({ cli, chatId: 'oc_group', botOpenId: 'ou_bot' })

    const messages = await connector.poll()

    expect(messages.map(message => message.text)).toEqual(['你好'])
  })

  it('throws a retryable failure when the CLI exits non-zero', async () => {
    const { cli } = recordingCli([{ stdout: '', stderr: 'boom', code: 1 }])
    const connector = new LarkConnector({ cli, chatId: 'oc_group' })
    await expect(connector.poll()).rejects.toThrow(RetryableError)
  })

  it('resumes from an injected cursor, skipping already-seen messages', async () => {
    const { cli } = recordingCli([
      { stdout: listJson([
        { id: 'om_1', content: '你好', type: 'text', sender: 'ou_alice' },
        { id: 'om_2', content: '第一性原理是怎么一回事', type: 'text', sender: 'ou_alice' },
      ]), stderr: '', code: 0 },
    ])
    const connector = new LarkConnector({ cli, chatId: 'oc_group', cursor: { larkLastSeenId: 'om_1' } })

    const messages = await connector.poll()
    expect(messages.map(message => message.text)).toEqual(['第一性原理是怎么一回事'])
  })

  it('reports an empty cursor before the first poll and the last seen id after', async () => {
    const { cli } = recordingCli([
      { stdout: listJson([
        { id: 'om_1', content: '你好', type: 'text', sender: 'ou_alice' },
      ]), stderr: '', code: 0 },
    ])
    const connector = new LarkConnector({ cli, chatId: 'oc_group' })

    expect(connector.getCursor()).toEqual({})
    await connector.poll()
    expect(connector.getCursor()).toEqual({ larkLastSeenId: 'om_1' })
  })
})

describe('LarkConnector.send', () => {
  it('sends the reply summary to its destination chat', async () => {
    const { cli, calls } = recordingCli([{ stdout: '{"ok":true}', stderr: '', code: 0 }])
    const connector = new LarkConnector({ cli, chatId: 'oc_group' })

    await connector.send(reply('oc_group', '概念→机制→应用三层解答'))

    expect(calls).toHaveLength(1)
    expect(calls[0]!.command).toBe('lark-cli')
    expect(calls[0]!.args).toContain('+messages-send')
    expect(calls[0]!.args).toContain('oc_group')
    expect(calls[0]!.args).toContain('概念→机制→应用三层解答')
  })

  it('throws a retryable failure when the send exits non-zero', async () => {
    const { cli } = recordingCli([{ stdout: '', stderr: 'denied', code: 1 }])
    const connector = new LarkConnector({ cli, chatId: 'oc_group' })
    await expect(connector.send(reply('oc_group', 'x'))).rejects.toThrow(RetryableError)
  })
})

describe('LarkConnector.owns', () => {
  it('owns its chat id and rejects other destinations', () => {
    const { cli } = recordingCli([])
    const connector = new LarkConnector({ cli, chatId: 'oc_group' })

    expect(connector.owns('oc_group')).toBe(true)
    expect(connector.owns('oc_other')).toBe(false)
  })
})
