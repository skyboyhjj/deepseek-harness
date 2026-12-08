import { describe, expect, it } from 'vitest'
import { NodeCliRunner } from '../src/index.ts'

describe('NodeCliRunner', () => {
  it('captures stdout and a zero exit code on success', async () => {
    const runner = new NodeCliRunner()
    const result = await runner.run('node', ['--version'])
    expect(result.code).toBe(0)
    expect(result.stdout).toMatch(/^v\d+\.\d+\.\d+/)
  })

  it('captures a non-zero exit code without throwing', async () => {
    const runner = new NodeCliRunner()
    const result = await runner.run('node', ['-e', 'process.exit(3)'])
    expect(result.code).toBe(3)
  })

  it('rejects when the command cannot be spawned', async () => {
    const runner = new NodeCliRunner()
    await expect(runner.run('definitely-not-a-real-command-xyz', [])).rejects.toThrow()
  })
})
