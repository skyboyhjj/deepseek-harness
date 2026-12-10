/**
 * Management panel HTTP server: serves the {@link renderPanel} HTML on every
 * request, reading the latest snapshot from an injected provider so the page
 * reflects live state. An auto-refresh meta tag is injected when configured.
 * @module @deepseek-ai/dsh-superagent
 */

import { createServer, type Server } from 'node:http'
import { renderPanel, type PanelConfig } from './panel.ts'
import type { SuperagentSnapshot } from './types.ts'

/** Supplies the current engine snapshot on demand. */
export type SnapshotProvider = () => SuperagentSnapshot

/** Deployment-varying wiring for the management panel server. */
export interface PanelServerOptions {
  /** Reads the latest snapshot on every request. */
  readonly snapshot: SnapshotProvider
  /** Display defaults for the rendered panel. */
  readonly config?: PanelConfig
  /** Auto-refresh interval in seconds; absent disables auto-refresh. */
  readonly refreshSeconds?: number
}

/** Create an HTTP server that renders the management panel on every request. */
export function createPanelServer(options: PanelServerOptions): Server {
  return createServer((_request, response) => {
    const html = renderPanel(options.snapshot(), options.config)
    const body = options.refreshSeconds === undefined ? html : injectRefresh(html, options.refreshSeconds)
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(body)
  })
}

/** Inject an auto-refresh meta tag into the HTML head. */
function injectRefresh(html: string, seconds: number): string {
  return html.replace('<head>', `<head><meta http-equiv="refresh" content="${seconds}">`)
}
