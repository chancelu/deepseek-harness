/**
 * @file LLM Provider Router — multi-provider fallback for streaming calls.
 *
 * Mounts on the `llm/stream` waterfall. When the primary provider fails with
 * a configured error code, the router transparently switches to the next
 * provider in the chain until one succeeds or the chain is exhausted.
 *
 * Design principles:
 * - **Transparent**: callers see a single stream; routing is invisible.
 * - **Non-recursive**: a Symbol marker prevents the router from intercepting
 *   its own fallback calls.
 * - **Observable**: every attempt (success or failure) is logged via
 *   `llm-router/attempt` session events.
 *
 * @module @deepseek-ai/dsh-llm-router
 */

import type { Context } from '@deepseek-ai/cordis'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { LlmRouterConfig, ProviderRoute, ProviderAttempt } from './types.js'
import { ROUTED_MARKER } from './types.js'

export const name = 'llm-router'
export const inject = ['llm']

// ------------------------------------------------------------------
// Default configuration
// ------------------------------------------------------------------

const DEFAULT_CONFIG: LlmRouterConfig = {
  enabled: true,
  strategy: 'fallback',
  routes: [],
}

/** Default error codes that trigger provider fallback. */
const DEFAULT_FALLBACK_CODES: readonly string[] = Object.freeze([
  'TIMEOUT',
  'RATE_LIMIT',
  'SERVER',
  'TRANSPORT',
])

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

/**
 * Build the fallback chain for one requested provider.
 *
 * For `fallback` strategy, the chain starts with the requested provider,
 * then continues with remaining routes sorted by priority.
 */
function buildChain(
  requestedProvider: string,
  routes: ProviderRoute[],
  strategy: 'fallback' | 'round-robin',
  roundRobinCursor: Map<string, number>,
): ProviderRoute[] {
  if (routes.length === 0) return []

  const sorted = [...routes].sort((a, b) => a.priority - b.priority)

  if (strategy === 'fallback') {
    const requestedIndex = sorted.findIndex((r) => r.provider === requestedProvider)
    if (requestedIndex === -1) {
      // Requested provider not in config — try it first, then configured routes.
      return [
        { provider: requestedProvider, priority: 0, timeoutMs: 0, fallbackOn: [...DEFAULT_FALLBACK_CODES] },
        ...sorted,
      ]
    }
    return sorted.slice(requestedIndex)
  }

  // Round-robin: rotate starting position.
  const cursor = roundRobinCursor.get('global') ?? 0
  const rotated = [...sorted.slice(cursor), ...sorted.slice(0, cursor)]
  roundRobinCursor.set('global', (cursor + 1) % sorted.length)
  return rotated
}

/**
 * Determine whether a failure code should trigger fallback for a route.
 */
function shouldFallback(code: string, route: ProviderRoute): boolean {
  const codes = route.fallbackOn.length > 0 ? route.fallbackOn : [...DEFAULT_FALLBACK_CODES]
  return codes.includes(code)
}

/**
 * Attempt one provider stream. Collects all chunks; if the stream ends with
 * a retryable error, returns failure without emitting that error.
 *
 * @param stream - The provider's chunk stream.
 * @param route - Route configuration for fallback criteria.
 * @param ctx - Cordis context for logging.
 * @param emit - Callback to yield chunks for successful streams.
 * @returns Attempt result.
 */
async function tryProvider(
  stream: AsyncIterable<StreamChunk>,
  route: ProviderRoute,
  ctx: Context,
  emit: (chunk: StreamChunk) => void,
): Promise<ProviderAttempt> {
  let failureCode: string | undefined
  let failureMessage: string | undefined

  try {
    for await (const chunk of stream) {
      if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
        failureCode = chunk.reason.failure.code
        failureMessage = chunk.reason.failure.message

        if (shouldFallback(failureCode, route)) {
          // Retryable error — don't emit, return failure for next provider.
          ctx.logger.info(
            'llm-router: provider "%s" failed with %s, will fallback',
            route.provider,
            failureCode,
          )
          return {
            provider: route.provider,
            success: false,
            failureCode,
            failureMessage,
          }
        }
      }

      emit(chunk)
    }

    // Stream completed.
    return {
      provider: route.provider,
      success: failureCode === undefined,
      failureCode,
      failureMessage,
    }
  } catch (error: unknown) {
    // Thrown errors (middleware / consumer) propagate.
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger.warn('llm-router: stream threw for "%s": %s', route.provider, message)
    throw error
  }
}

// ------------------------------------------------------------------
// Plugin
// ------------------------------------------------------------------

/**
 * Register the LLM router on the Cordis context.
 *
 * @param ctx - Cordis context (requires `llm` service).
 * @param config - Router configuration.
 */
export function apply(ctx: Context, config?: Partial<LlmRouterConfig>): void {
  const cfg: LlmRouterConfig = {
    ...DEFAULT_CONFIG,
    ...config,
    routes: config?.routes ?? DEFAULT_CONFIG.routes,
  }

  if (!cfg.enabled || cfg.routes.length === 0) {
    return
  }

  // Round-robin cursor (global across all calls).
  const roundRobinCursor = new Map<string, number>()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(ctx as any).on('llm/stream', async function* (
    options: GenerateOptions,
    next: () => AsyncIterable<StreamChunk>,
  ): AsyncIterable<StreamChunk> {
    // Prevent recursive routing.
    if ((options as any)[ROUTED_MARKER]) {
      yield* next()
      return
    }

    const chain = buildChain(options.provider, cfg.routes, cfg.strategy, roundRobinCursor)
    if (chain.length <= 1) {
      yield* next()
      return
    }

    const attempts: ProviderAttempt[] = []

    for (let i = 0; i < chain.length; i++) {
      const route = chain[i]
      const isFirst = i === 0

      const streamOptions = isFirst
        ? options
        : { ...options, provider: route.provider }

      if (!isFirst) {
        ;(streamOptions as any)[ROUTED_MARKER] = true
      }

      const stream = isFirst ? next() : ctx.llm.stream(streamOptions)

      ctx.logger.info(
        'llm-router: trying provider "%s" (%d/%d)',
        route.provider,
        i + 1,
        chain.length,
      )

      const buffered: StreamChunk[] = []
      const result = await tryProvider(
        stream,
        route,
        ctx,
        (chunk) => buffered.push(chunk),
      )

      attempts.push(result)

      // Emit session event for observability.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(ctx as any).agents?.session?.append?.('llm-router/attempt', {
        provider: result.provider,
        success: result.success,
        failureCode: result.failureCode,
        failureMessage: result.failureMessage,
      })

      if (result.success) {
        // Success — yield all buffered chunks and we're done.
        for (const chunk of buffered) {
          yield chunk
        }
        ctx.logger.info('llm-router: provider "%s" succeeded', route.provider)
        return
      }

      // Failure. If there are more providers, continue; otherwise yield the
      // last error so the caller sees it.
      if (i < chain.length - 1) {
        ctx.logger.info(
          'llm-router: provider "%s" failed (%s), falling back...',
          route.provider,
          result.failureCode,
        )
        continue
      }

      // All providers exhausted — yield the last error.
      ctx.logger.warn(
        'llm-router: all providers exhausted, last error from "%s": %s',
        route.provider,
        result.failureCode,
      )
      for (const chunk of buffered) {
        yield chunk
      }
    }
  })
}

export type { LlmRouterConfig, ProviderRoute } from './types.js'
