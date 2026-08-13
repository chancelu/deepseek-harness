/**
 * @file Core types for the LLM router plugin.
 */

/** Strategy for selecting the next provider after a failure. */
export type RouterStrategy = 'fallback' | 'round-robin'

/** Error codes that should trigger a provider switch. */
export type FallbackErrorCode =
  | 'TIMEOUT'
  | 'RATE_LIMIT'
  | 'SERVER'
  | 'TRANSPORT'
  | 'AUTH'
  | 'NO_ADAPTER'
  | string

/** One route in the provider fallback chain. */
export interface ProviderRoute {
  /** Provider route id (must match a registered adapter). */
  provider: string
  /** Priority order for fallback strategy (lower = tried first). */
  priority: number
  /** Per-route timeout in milliseconds (0 = use default). */
  timeoutMs: number
  /** Error codes that trigger fallback from this route. */
  fallbackOn: FallbackErrorCode[]
}

/** Top-level router configuration. */
export interface LlmRouterConfig {
  /** Master switch. */
  enabled: boolean
  /** How to select the next provider. */
  strategy: RouterStrategy
  /** Ordered provider routes. */
  routes: ProviderRoute[]
}

/** Internal marker to prevent recursive routing. */
export const ROUTED_MARKER = Symbol('llm-router: routed')

/** Result of attempting one provider stream. */
export interface ProviderAttempt {
  /** Which provider was tried. */
  provider: string
  /** Whether the stream succeeded (ended without error). */
  success: boolean
  /** Failure code if the stream errored. */
  failureCode?: string
  /** Failure message if the stream errored. */
  failureMessage?: string
}
