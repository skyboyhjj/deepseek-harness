/**
 * 桥的 conversation 快照表 DDL 与建表入口。
 * conv_snapshot（会话真相）+ conv_message（树节点）是桥旁挂表，replace 整体快照，
 * 不进迁移层 memory.ts；DDL 归桥包。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'

/** conv_snapshot：会话真相快照，PK(source, session_id) 使 replace = 按此 upsert。 */
const CONV_SNAPSHOT_DDL = `
  CREATE TABLE IF NOT EXISTS conv_snapshot (
    source         TEXT NOT NULL,
    session_id     TEXT NOT NULL,
    title          TEXT,
    created_at     INTEGER,
    current_msg_id TEXT,
    tree_complete  INTEGER NOT NULL DEFAULT 1,
    origin         TEXT NOT NULL DEFAULT 'derived',
    confidence_cap REAL NOT NULL DEFAULT 0.5,
    updated_at     TEXT,
    PRIMARY KEY (source, session_id)
  )
`

/** conv_message：树节点，local_id 为桥发号（非外来 id），foreign_id 保留外来 id 与树边。 */
const CONV_MESSAGE_DDL = `
  CREATE TABLE IF NOT EXISTS conv_message (
    source            TEXT NOT NULL,
    session_id        TEXT NOT NULL,
    local_id          TEXT NOT NULL,
    foreign_id        TEXT NOT NULL,
    parent_foreign_id TEXT,
    role              TEXT NOT NULL,
    body              TEXT NOT NULL,
    think             TEXT,
    timestamp         INTEGER,
    PRIMARY KEY (source, session_id, local_id),
    FOREIGN KEY (source, session_id) REFERENCES conv_snapshot(source, session_id)
  );
  CREATE INDEX IF NOT EXISTS idx_conv_msg_foreign ON conv_message(source, foreign_id)
`

/** bridge_tombstone：墓碑标记，PK(source, session_id)；只记已擦身份，不抄正文。 */
const BRIDGE_TOMBSTONE_DDL = `
  CREATE TABLE IF NOT EXISTS bridge_tombstone (
    source      TEXT NOT NULL,
    session_id  TEXT NOT NULL,
    reason      TEXT NOT NULL,
    compliance  INTEGER NOT NULL DEFAULT 0,
    erased_at   TEXT NOT NULL,
    PRIMARY KEY (source, session_id)
  )
`

/** 建桥的快照表 + 墓碑表（幂等）；自编排入口在导入前调用，不挂 import 副作用。 */
export function ensureBridgeSchema(db: MemDb): void {
  db.exec(CONV_SNAPSHOT_DDL)
  db.exec(CONV_MESSAGE_DDL)
  db.exec(BRIDGE_TOMBSTONE_DDL)
}
