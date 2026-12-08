/**
 * Role-based access views over the engine. Callers receive only a `Pick` of
 * the methods their role needs, never the full engine surface. The concrete
 * engine returns itself typed as one of these picks through its accessors.
 * @module @deepseek-ai/dsh-superagent
 */

import type { SuperagentEngine } from './engine.ts'

/** Source adapters ingest triggers and executor reports. */
export type EngineForSources = Pick<SuperagentEngine, 'recordTrigger' | 'recordReport'>

/** The routing main session evaluates, opens tickets, and dispatches work. */
export type EngineForMainSession = Pick<
  SuperagentEngine,
  'recordEval' | 'createTicket' | 'dispatchAssignment' | 'completeTicket' | 'deliverDirect' | 'ticket'
>

/** Executors report their status after one simulated round. */
export type EngineForWorker = Pick<SuperagentEngine, 'recordReport'>

/** Humans wake dormant work and permanently close tickets. */
export type EngineForPeople = Pick<SuperagentEngine, 'wakeTicket' | 'closeTicket'>

/** Operators set policy and inspect engine state. */
export type EngineForSetting = Pick<SuperagentEngine, 'setPolicyVersion' | 'snapshot'>
