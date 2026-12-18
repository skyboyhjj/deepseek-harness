import { describe, expect, it } from 'vitest'
import type { ToolExecutor } from '@deepseek-ai/dsh-octop-bridge-wiring'
import { createOctopSharedMemory } from '../src/octop-shared-memory.ts'

/** 最小工具执行面 mock：构造桥只需 execute 面，不真调工具。 */
function mockTools(): ToolExecutor {
  return {
    async execute() {
      return { results: [], additionalContexts: [], concluded: false }
    },
  }
}

describe('createOctopSharedMemory', () => {
  it('构造返回 OctopBridgeClient，桥方法齐全', () => {
    const bridge = createOctopSharedMemory(mockTools())
    expect(typeof bridge.capture).toBe('function')
    expect(typeof bridge.recall).toBe('function')
    expect(typeof bridge.get).toBe('function')
    expect(typeof bridge.save).toBe('function')
  })
})
