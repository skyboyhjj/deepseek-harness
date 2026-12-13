/**
 * MS-MEM memory backend: an independent sqlite file (R-11), never the ticket
 * layer's JSON snapshot. MEM-1 opens the append-only `mem_raw` table.
 * @module @deepseek-ai/dsh-superagent
 */

import Database from 'better-sqlite3'

/** A live `better-sqlite3` database handle. */
export type MemDb = Database.Database

/** Open the memory sqlite file and create the append-only `mem_raw` table. */
export function openMemDb(memPath: string): MemDb {
  const db = new Database(memPath)
  db.pragma('journal_mode = WAL')
  db.exec(`CREATE TABLE IF NOT EXISTS mem_raw (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id TEXT NOT NULL,
    origin TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`)
  return db
}

/** Append one raw record; the only write verb on `mem_raw` (R-8). */
export function appendNote(db: MemDb, ticketId: string, origin: string, body: string): void {
  db.prepare('INSERT INTO mem_raw (ticket_id, origin, body) VALUES (?, ?, ?)').run(ticketId, origin, body)
}
