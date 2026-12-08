/**
 * Channel connector ports: the edge that feeds external events into the router
 * and delivers replies back to their channel. Each connector shells out to a
 * real CLI (`lark-cli` or `gh`) through an injectable {@link CliRunner}, so
 * unit tests drive deterministic CLI output without a network or credentials.
 * @module @deepseek-ai/dsh-superagent
 */

import { execFile } from 'node:child_process'
import { RetryableError } from './errors.ts'
import type { SourceMessage } from './source.ts'
import type { Reply } from './types.ts'

/** One completed CLI invocation. */
export interface CliResult {
  /** Standard output captured from the command. */
  readonly stdout: string
  /** Standard error captured from the command. */
  readonly stderr: string
  /** Exit code; zero means success. */
  readonly code: number
}

/** Executes one external CLI command; injectable for tests. */
export interface CliRunner {
  /**
   * Run one command with arguments and capture its result.
   * @param command - the executable name, resolved on `PATH`.
   * @param args - the arguments to pass.
   * @returns the captured stdout, stderr, and exit code.
   */
  run(command: string, args: readonly string[]): Promise<CliResult>
}

/** Throw a retryable failure when a CLI invocation exits non-zero. */
export function requireSuccess(result: CliResult): void {
  if (result.code !== 0) throw new RetryableError(`command exited ${result.code}: ${result.stderr}`)
}

/** Real runner backed by `child_process.execFile`. */
export class NodeCliRunner implements CliRunner {
  run(command: string, args: readonly string[]): Promise<CliResult> {
    return new Promise<CliResult>((resolve, reject) => {
      execFile(command, [...args], { encoding: 'utf8' }, (error, stdout, stderr) => {
        if (error === null) {
          resolve({ stdout, stderr, code: 0 })
          return
        }
        if (typeof error.code !== 'number') {
          reject(error)
          return
        }
        resolve({ stdout, stderr, code: error.code })
      })
    })
  }
}

/** Feeds normalized channel messages into the harness from one external channel. */
export interface SourceConnector {
  /**
   * Fetch pending external events since the last poll and return them
   * normalized to the router's {@link SourceMessage}.
   * @returns the normalized messages, in arrival order.
   */
  poll(): Promise<SourceMessage[]>
}

/** Delivers one condensed reply back to its channel. */
export interface ChannelConnector {
  /**
   * Send one reply to its single destination.
   * @param reply - the reply to deliver.
   */
  send(reply: Reply): Promise<void>
}
