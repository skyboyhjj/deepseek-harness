/**
 * 验收测试辅助：in-memory db（openMemDb + ensureBridgeSchema）+ canonical fixture 构造。
 * 不内联 DDL——真实建表唯一来源是 ensureBridgeSchema，避免 schema 双写漂移。
 */
import { openMemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import type { ConvertedConversation } from '@deepseek-ai/dsh-deepseek-chat-import-router'
import { ensureBridgeSchema } from '../src/index.ts'

/** 建 in-memory 记忆库 + 桥 schema（真实 ensureBridgeSchema，无内联 DDL）。 */
export function makeTestDb(): MemDb {
  const db = openMemDb(':memory:')
  ensureBridgeSchema(db)
  return db
}

/** 造一棵最小 v3 树：u1 -> a1 -> u2（含一个 think 节点，验证 think 不进投影）。 */
export function makeCanonicalV3(sessionId = 'sess-1'): ConvertedConversation {
  return {
    title: '测试会话',
    createdAt: 1700000000000,
    events: [],
    sessionId,
    currentMessageId: 'm3',
    source: 'deepseek-v3',
    treeComplete: true,
    tree: [
      { id: 'm1', parentId: null, role: 'USER', text: '你好', think: null, timestamp: 1700000000001 },
      { id: 'm2', parentId: 'm1', role: 'ASSISTANT', text: '你好呀', think: '用户在打招呼', timestamp: 1700000000002 },
      { id: 'm3', parentId: 'm2', role: 'USER', text: '讲个笑话', think: null, timestamp: 1700000000003 },
    ],
  }
}

/** legacy 单链降级：currentMessageId 缺失 → null，treeComplete=false。 */
export function makeCanonicalLegacy(sessionId = 'sess-legacy'): ConvertedConversation {
  return {
    title: null,
    createdAt: 1700000000000,
    events: [],
    sessionId,
    currentMessageId: null,
    source: 'deepseek-legacy',
    treeComplete: false,
    tree: [
      { id: 'l1', parentId: null, role: 'USER', text: 'legacy 问题', think: null, timestamp: null },
      { id: 'l2', parentId: 'l1', role: 'ASSISTANT', text: 'legacy 回答', think: null, timestamp: null },
    ],
  }
}
