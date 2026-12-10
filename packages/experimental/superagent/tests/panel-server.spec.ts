import { afterEach, describe, expect, it } from 'vitest'
import type { Server } from 'node:http'
import { createPanelServer, SuperagentEngine } from '../src/index.ts'

const servers: Server[] = []

function snapshot() {
  return new SuperagentEngine().snapshot()
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('expected a tcp address')
  return `http://127.0.0.1:${address.port}`
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => (
    new Promise<void>((resolve, reject) => server.close(error => { if (error !== undefined) reject(error); else resolve() }))
  )))
})

describe('createPanelServer', () => {
  it('serves the management panel HTML', async () => {
    const server = createPanelServer({ snapshot })
    servers.push(server)
    const url = await listen(server)

    const response = await fetch(url)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(await response.text()).toContain('Super-agent 管理面板')
  })

  it('reads the snapshot afresh on each request', async () => {
    let calls = 0
    const server = createPanelServer({ snapshot: () => { calls += 1; return snapshot() } })
    servers.push(server)
    const url = await listen(server)

    await fetch(url)
    await fetch(url)
    expect(calls).toBe(2)
  })

  it('injects the auto-refresh meta tag when configured', async () => {
    const server = createPanelServer({ snapshot, refreshSeconds: 5 })
    servers.push(server)
    const url = await listen(server)

    const html = await (await fetch(url)).text()
    expect(html).toContain('<meta http-equiv="refresh" content="5">')
  })

  it('omits the auto-refresh tag by default', async () => {
    const server = createPanelServer({ snapshot })
    servers.push(server)
    const url = await listen(server)

    const html = await (await fetch(url)).text()
    expect(html).not.toContain('http-equiv="refresh"')
  })
})
