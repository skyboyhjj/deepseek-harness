/**
 * Runtime adapter wiring the DeepSeek LLM runtime to a superagent text
 * generator. Only this module touches `@deepseek-ai/dsh-llm` types, so the
 * worker and its tests stay free of the runtime dependency.
 * @module @deepseek-ai/dsh-superagent
 */

import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { TextGenerator } from './llm-worker.ts'

/** One model request's fixed routing and model identity. */
export interface LlmModelOptions {
  readonly provider: string
  readonly model: string
}

/** A stream function extracted from the runtime's `LlmRuntime.stream`. */
export type LlmStream = (options: GenerateOptions) => AsyncIterable<StreamChunk>

/**
 * Wrap a model stream into a text generator. System messages are mapped to the
 * request's system slot; user messages become the ordered conversation. A
 * terminal `error` or `aborted` finish rejects.
 * @param stream - the runtime stream function.
 * @param options - the fixed provider and model.
 * @returns a text generator suitable for {@link LLMWorker}.
 */
export function llmTextGenerator(stream: LlmStream, options: LlmModelOptions): TextGenerator {
  return async (messages) => {
    const system = messages.find(message => message.role === 'system')?.content
    const userMessages = messages
      .filter(message => message.role === 'user')
      .map(message => ({ role: 'user' as const, content: [{ type: 'text' as const, text: message.content }] }))
    const parts: string[] = []
    for await (const chunk of stream({
      provider: options.provider,
      model: options.model,
      ...(system === undefined ? {} : { system }),
      messages: userMessages,
    })) {
      if (chunk.type === 'text-delta') parts.push(chunk.text)
      else if (chunk.type === 'finish' && (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted')) {
        const { failure } = chunk.reason
        throw new Error(`model stream finished with ${chunk.reason.kind}: ${failure.code} ${failure.message}`)
      }
    }
    return parts.join('')
  }
}
