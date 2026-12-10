import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FileCheckpointStore,
  MemoryCheckpointStore,
  SuperagentEngine,
  SuperagentError,
  deserializeCheckpoint,
  serializeCheckpoint,
  type Checkpoint,
} from '../src/index.ts'

/** A valid empty snapshot, sourced from a fresh engine. */
function snapshot() {
  return new SuperagentEngine().snapshot()
}

/** A checkpoint around a valid snapshot, with optional cursor overrides. */
function checkpoint(overrides: Partial<Checkpoint> = {}): Checkpoint {
  return { snapshot: snapshot(), ...overrides }
}

const tempDirs: string[] = []

function tempPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-superagent-'))
  tempDirs.push(dir)
  return join(dir, 'checkpoint.json')
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('serializeCheckpoint / deserializeCheckpoint', () => {
  it('round-trips a full checkpoint through JSON', () => {
    const cp = checkpoint({ larkLastSeenId: 'om_1', githubLastIssueNumber: 3, githubLastCommentId: 7 })
    expect(deserializeCheckpoint(serializeCheckpoint(cp))).toEqual(cp)
  })

  it('round-trips a checkpoint without cursors', () => {
    const cp = checkpoint()
    expect(deserializeCheckpoint(serializeCheckpoint(cp))).toEqual(cp)
  })

  it('rejects malformed JSON', () => {
    expect(() => deserializeCheckpoint('{not json')).toThrow(SuperagentError)
  })

  it('rejects a non-object top-level value', () => {
    for (const value of ['null', '[]', '"x"', '42']) {
      expect(() => deserializeCheckpoint(value)).toThrow(SuperagentError)
    }
  })

  it('rejects a checkpoint without a snapshot', () => {
    expect(() => deserializeCheckpoint(JSON.stringify({ larkLastSeenId: 'om_1' }))).toThrow(SuperagentError)
  })

  it('rejects a malformed snapshot', () => {
    for (const value of [undefined, 5, 'x']) {
      expect(() => deserializeCheckpoint(JSON.stringify({ snapshot: value }))).toThrow(SuperagentError)
    }
  })

  it('rejects a non-string or empty larkLastSeenId', () => {
    for (const value of [7, '']) {
      expect(() => deserializeCheckpoint(JSON.stringify({ snapshot: snapshot(), larkLastSeenId: value })))
        .toThrow(SuperagentError)
    }
  })

  it('rejects an invalid githubLastIssueNumber', () => {
    for (const value of ['x', 1.5, -1]) {
      expect(() => deserializeCheckpoint(JSON.stringify({ snapshot: snapshot(), githubLastIssueNumber: value })))
        .toThrow(SuperagentError)
    }
  })

  it('rejects an invalid githubLastCommentId', () => {
    for (const value of ['x', 1.5, -1]) {
      expect(() => deserializeCheckpoint(JSON.stringify({ snapshot: snapshot(), githubLastCommentId: value })))
        .toThrow(SuperagentError)
    }
  })

  it('uses the invalid-checkpoint error code', () => {
    let code: string | undefined
    try {
      deserializeCheckpoint('null')
    } catch (error) {
      code = error instanceof SuperagentError ? error.code : undefined
    }
    expect(code).toBe('SUPERAGENT_INVALID_CHECKPOINT')
  })
})

describe('MemoryCheckpointStore', () => {
  it('returns undefined before the first save', () => {
    expect(new MemoryCheckpointStore().load()).toBeUndefined()
  })

  it('saves and loads a checkpoint', () => {
    const store = new MemoryCheckpointStore()
    const cp = checkpoint({ larkLastSeenId: 'om_1' })
    store.save(cp)
    expect(store.load()).toEqual(cp)
  })

  it('replaces the previous checkpoint on save', () => {
    const store = new MemoryCheckpointStore()
    store.save(checkpoint({ larkLastSeenId: 'a' }))
    store.save(checkpoint({ larkLastSeenId: 'b' }))
    expect(store.load()?.larkLastSeenId).toBe('b')
  })
})

describe('FileCheckpointStore', () => {
  it('returns undefined when the file does not exist', () => {
    expect(new FileCheckpointStore(tempPath()).load()).toBeUndefined()
  })

  it('saves and loads a checkpoint from a file', () => {
    const path = tempPath()
    const store = new FileCheckpointStore(path)
    const cp = checkpoint({ larkLastSeenId: 'om_1', githubLastIssueNumber: 2, githubLastCommentId: 5 })
    store.save(cp)
    expect(store.load()).toEqual(cp)
  })

  it('rejects an invalid file on load', () => {
    const path = tempPath()
    writeFileSync(path, 'not json', 'utf8')
    expect(() => new FileCheckpointStore(path).load()).toThrow(SuperagentError)
  })
})
