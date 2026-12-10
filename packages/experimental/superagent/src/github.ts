/**
 * GitHub connector: polls a repo's issues and comments through `gh api` and
 * posts replies through `gh issue comment`. The CLI is injected, so tests
 * drive deterministic output without a network or credentials.
 * @module @deepseek-ai/dsh-superagent
 */

import { FatalError } from './errors.ts'
import { requireSuccess } from './connector.ts'
import type { ChannelConnector, CliRunner, SourceConnector } from './connector.ts'
import type { ChannelCursors } from './checkpoint.ts'
import { fromGithubComment, fromGithubIssue } from './source.ts'
import type { SourceMessage } from './source.ts'
import type { Reply } from './types.ts'

/** One issue row returned by `gh api repos/{repo}/issues`. */
export interface GhIssue {
  readonly number: number
  readonly title: string
  readonly body: string | null
  readonly user: { readonly login: string; readonly type?: string }
  readonly created_at: string
  /** Present (non-null) only for pull requests, which GH lists as issues. */
  readonly pull_request?: { readonly url: string } | null
}

/** One comment row returned by `gh api repos/{repo}/issues/comments`. */
export interface GhIssueComment {
  readonly id: number
  readonly body: string
  readonly user: { readonly login: string; readonly type?: string }
  readonly created_at: string
  readonly issue_url: string
}

/** Deployment-varying wiring for one GitHub connector. */
export interface GithubConnectorOptions {
  readonly cli: CliRunner
  /** Repository in `owner/name` form. */
  readonly repo: string
  /** The agent's GitHub login; its own issues and comments are marked self. */
  readonly botLogin?: string
  /** Poll position to resume from; absent starts from zero. */
  readonly cursor?: ChannelCursors
}

/**
 * Extract the issue number a comment's `issue_url` points at.
 * @param issueUrl - the comment's `issue_url`.
 * @returns the trailing issue number.
 */
export function issueNumberOf(issueUrl: string): number {
  const number = Number(issueUrl.slice(issueUrl.lastIndexOf('/') + 1))
  if (!Number.isInteger(number) || number <= 0) {
    throw new FatalError(`malformed GitHub issue_url: ${issueUrl}`)
  }
  return number
}

/**
 * Parse a `repo#number` reply destination.
 * @param destination - the reply address.
 * @returns the repository and issue number.
 */
export function parseIssueDestination(destination: string): { repo: string; number: number } {
  const index = destination.lastIndexOf('#')
  if (index <= 0 || index === destination.length - 1) {
    throw new FatalError(`malformed GitHub reply destination: ${destination}`)
  }
  const number = Number(destination.slice(index + 1))
  if (!Number.isInteger(number) || number <= 0) {
    throw new FatalError(`malformed GitHub reply destination: ${destination}`)
  }
  return { repo: destination.slice(0, index), number }
}

/**
 * Whether an issue/comment author is the agent itself: either the configured
 * login matches, or the author is a GitHub App installation (`type: 'Bot'`).
 * @param user - the author facts from the GitHub API.
 * @param botLogin - the agent's login, when deployed under a distinct account.
 * @returns true when the author is the agent.
 */
export function isBotActor(user: { readonly login: string; readonly type?: string }, botLogin: string | undefined): boolean {
  return (botLogin !== undefined && user.login === botLogin) || user.type === 'Bot'
}

/** Poll one GitHub repo and post comments back to its issues. */
export class GithubConnector implements SourceConnector, ChannelConnector {
  private readonly cli: CliRunner
  private readonly repo: string
  private readonly botLogin: string | undefined
  private lastIssueNumber: number
  private lastCommentId: number
  private readonly prIssues = new Set<number>()

  constructor(options: GithubConnectorOptions) {
    this.cli = options.cli
    this.repo = options.repo
    this.botLogin = options.botLogin
    this.lastIssueNumber = options.cursor?.githubLastIssueNumber ?? 0
    this.lastCommentId = options.cursor?.githubLastCommentId ?? 0
  }

  /** @returns The current poll position, for a durable checkpoint. */
  getCursor(): ChannelCursors {
    return { githubLastIssueNumber: this.lastIssueNumber, githubLastCommentId: this.lastCommentId }
  }

  /** Whether this connector owns the reply destination (its `repo#number`). */
  owns(destination: string): boolean {
    const index = destination.lastIndexOf('#')
    if (index <= 0 || index === destination.length - 1) return false
    return destination.slice(0, index) === this.repo
  }

  /**
   * Fetch issues and comments newer than the last poll and normalize them.
   * Issues and comments are deduped by their monotonic number / id; messages
   * authored by the bot itself are skipped.
   * @returns the fresh messages, in issue-number then comment-id order.
   */
  async poll(): Promise<SourceMessage[]> {
    const issues = await this.fetchIssues()
    const comments = await this.fetchComments()
    const messages: SourceMessage[] = []
    for (const issue of issues) {
      if (issue.pull_request != null) this.prIssues.add(issue.number)
      if (issue.number <= this.lastIssueNumber) continue
      const message = this.normalizeIssue(issue)
      if (!message.self) messages.push(message)
    }
    if (issues.length > 0) this.lastIssueNumber = issues[issues.length - 1]!.number
    for (const comment of comments) {
      if (comment.id <= this.lastCommentId) continue
      const message = this.normalizeComment(comment, issueNumberOf(comment.issue_url))
      if (!message.self) messages.push(message)
    }
    if (comments.length > 0) this.lastCommentId = comments[comments.length - 1]!.id
    return messages
  }

  /**
   * Post one reply as a comment on its destination issue.
   * @param reply - the reply to deliver; `reply.destination` is `repo#number`.
   */
  async send(reply: Reply): Promise<void> {
    const { repo, number } = parseIssueDestination(reply.destination)
    const result = await this.cli.run('gh', ['issue', 'comment', String(number), '--repo', repo, '--body', reply.summary])
    requireSuccess(result)
  }

  private async fetchIssues(): Promise<GhIssue[]> {
    const result = await this.cli.run('gh', ['api', `repos/${this.repo}/issues?state=all&per_page=100`])
    requireSuccess(result)
    const issues = JSON.parse(result.stdout) as GhIssue[]
    return [...issues].sort((a, b) => a.number - b.number)
  }

  private async fetchComments(): Promise<GhIssueComment[]> {
    const result = await this.cli.run('gh', ['api', `repos/${this.repo}/issues/comments?per_page=100`])
    requireSuccess(result)
    const comments = JSON.parse(result.stdout) as GhIssueComment[]
    return [...comments].sort((a, b) => a.id - b.id)
  }

  private normalizeIssue(issue: GhIssue): SourceMessage {
    const message = fromGithubIssue(this.repo, {
      number: issue.number,
      title: issue.title,
      body: issue.body,
      user: { login: issue.user.login },
      createdAt: issue.created_at,
    })
    return isBotActor(issue.user, this.botLogin) ? { ...message, self: true } : message
  }

  private normalizeComment(comment: GhIssueComment, issueNumber: number): SourceMessage {
    const source = this.prIssues.has(issueNumber) ? 'pr-comment' : 'issue'
    const message = fromGithubComment(this.repo, issueNumber, {
      id: comment.id,
      body: comment.body,
      user: { login: comment.user.login },
      createdAt: comment.created_at,
    }, source)
    return isBotActor(comment.user, this.botLogin) ? { ...message, self: true } : message
  }
}
