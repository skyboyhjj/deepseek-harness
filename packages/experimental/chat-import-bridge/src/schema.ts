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

/** bridge_tombstone：删除生命周期四终态的单一权威源（留行派），PK(source, session_id)；
 * 靠 compliance + purged_at 两列区分回收箱/已清除/合规擦除；只记已擦身份，不抄正文。 */
const BRIDGE_TOMBSTONE_DDL = `
  CREATE TABLE IF NOT EXISTS bridge_tombstone (
    source      TEXT NOT NULL,
    session_id  TEXT NOT NULL,
    reason      TEXT NOT NULL,
    compliance  INTEGER NOT NULL DEFAULT 0,
    erased_at   TEXT NOT NULL,
    deleted_at  TEXT,
    expires_at  TEXT,
    purged_at   TEXT,
    PRIMARY KEY (source, session_id)
  )
`

/** bridge_purge_audit：清除审计（只 INSERT 不 UPDATE/DELETE）；与 bridge_tombstone（拦截态）分离，不参与重导拦截。 */
const BRIDGE_PURGE_AUDIT_DDL = `
  CREATE TABLE IF NOT EXISTS bridge_purge_audit (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    source     TEXT NOT NULL,
    session_id TEXT NOT NULL,
    purged_at  TEXT NOT NULL,
    reason     TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`

/** 建桥的快照表 + 墓碑表 + 清除审计表（幂等）；自编排入口在导入前调用，不挂 import 副作用。 */
export function ensureBridgeSchema(db: MemDb): void {
  db.exec(CONV_SNAPSHOT_DDL)
  db.exec(CONV_MESSAGE_DDL)
  db.exec(BRIDGE_TOMBSTONE_DDL)
  db.exec(BRIDGE_PURGE_AUDIT_DDL)
  migrateTombstoneColumns(db)
}

/** 旧库兼容：bridge_tombstone 缺 deleted_at/expires_at/purged_at 时补列，并把旧行的 deleted_at/expires_at 回填为 erased_at。 */
function migrateTombstoneColumns(db: MemDb): void {
  const cols = db.pragma('table_info(bridge_tombstone)') as Array<{ name: string }>
  const names = new Set(cols.map((c) => c.name))
  let added = false
  if (!names.has('deleted_at')) { db.exec('ALTER TABLE bridge_tombstone ADD COLUMN deleted_at TEXT'); added = true }
  if (!names.has('expires_at')) { db.exec('ALTER TABLE bridge_tombstone ADD COLUMN expires_at TEXT'); added = true }
  if (!names.has('purged_at')) { db.exec('ALTER TABLE bridge_tombstone ADD COLUMN purged_at TEXT'); added = true }
  if (added) {
    // 仅补列时回填一次：旧行（无 deleted_at）的 deleted_at/expires_at 取 erased_at；purged_at 留 NULL（视为在箱）。
    db.prepare('UPDATE bridge_tombstone SET deleted_at = COALESCE(deleted_at, erased_at), expires_at = COALESCE(expires_at, erased_at)').run()
  }
}
