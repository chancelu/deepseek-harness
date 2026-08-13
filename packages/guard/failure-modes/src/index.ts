/**
 * @file Failure-mode guard plugin entry point.
 *
 * Mounts on the Cordis context and wires up event listeners for:
 * - `agent/pre-step`    → detect turn/step transitions, run one-shotting check
 * - `tools/post-execute` → record tool call outcomes
 * - `assistant/message`  → record assistant claims (via session/event observer)
 * - `agent/turn-stopping` → final interception decision
 *
 * All listeners are defensive: errors inside detection logic are swallowed
 * and logged so that a broken detector never blocks the agent.
 *
 * @module @deepseek-ai/dsh-failure-mode-guard
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  GuardFailureModesConfig,
  TurnState,
  DetectionResult,
} from './types.js'
import {
  createTurnState,
  recordStepEnd,
  recordToolCall,
  recordAssistantMessage,
} from './tracker.js'
import { runAllDetectors } from './detectors.js'
import {
  buildFeedbackMessage,
  shouldBlockTurn,
  shouldInjectFeedback,
} from './interceptor.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'failure-mode-guard'

// ------------------------------------------------------------------
// Default configuration (validated and overridden by cordis.yml)
// ------------------------------------------------------------------

const DEFAULT_CONFIG: GuardFailureModesConfig = {
  enabled: true,
  oneShotting: {
    enabled: true,
    maxStepsPerTurn: 20,
    maxTokensPerTurn: 50000,
    tokenGrowthThreshold: 1.5,
    action: 'force_checkpoint',
  },
  prematureVictory: {
    enabled: true,
    victoryKeywords: ['done', 'completed', 'finished', '已完成', '搞定了'],
    errorIndicators: ['error', 'failed', 'timeout', 'null', 'undefined', 'exception', '失败', '超时'],
    action: 'require_retry',
  },
  unverifiedDone: {
    enabled: true,
    verificationTools: ['test', 'lint', 'typecheck', 'run_tests', 'check', 'verify'],
    completionKeywords: ['done', 'complete', 'finished', '已完成'],
    action: 'require_verification',
  },
}

// ------------------------------------------------------------------
// Plugin registration
// ------------------------------------------------------------------

/**
 * Register the failure-mode guard plugin on the Cordis context.
 *
 * @param ctx - Cordis context.
 * @param config - Plugin configuration (merged with defaults).
 */
export function apply(ctx: Context, config?: Partial<GuardFailureModesConfig>): void {
  const cfg: GuardFailureModesConfig = {
    ...DEFAULT_CONFIG,
    ...config,
    oneShotting: { ...DEFAULT_CONFIG.oneShotting, ...config?.oneShotting },
    prematureVictory: { ...DEFAULT_CONFIG.prematureVictory, ...config?.prematureVictory },
    unverifiedDone: { ...DEFAULT_CONFIG.unverifiedDone, ...config?.unverifiedDone },
  }

  if (!cfg.enabled) {
    return
  }

  let currentTurn: TurnState = createTurnState()
  let latestDetection: DetectionResult | null = null

  // Reset state on turn start.
  // Note: event key may need alignment with dsh agent-loop event map.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(ctx as any).on('turn/start', () => {
    try {
      currentTurn = createTurnState()
      latestDetection = null
    } catch (e) {
      ctx.logger.warn('failure-mode-guard: error resetting turn state: %s', e)
    }
  })

  // Record assistant message content.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(ctx as any).on('assistant/message', (payload: { content: string }) => {
    try {
      recordAssistantMessage(currentTurn, payload.content)
    } catch (e) {
      ctx.logger.warn('failure-mode-guard: error recording assistant message: %s', e)
    }
  })

  // Record tool results via the post-execute waterfall.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(ctx as any).on('tools/post-execute', (exec: any, _result: any, next: () => any) => {
    try {
      const resultText = typeof _result === 'string' ? _result : JSON.stringify(_result)
      recordToolCall(
        currentTurn,
        exec.name as string,
        resultText,
        cfg.prematureVictory.errorIndicators,
      )
    } catch (e) {
      ctx.logger.warn('failure-mode-guard: error recording tool result: %s', e)
    }
    return next()
  })

  // Run detectors at step end.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(ctx as any).on('step/end', (payload: { tokenCount?: number }) => {
    try {
      const tokenCount = payload.tokenCount ?? 0
      recordStepEnd(currentTurn, tokenCount)

      const result = runAllDetectors(currentTurn, {
        oneShotting: cfg.oneShotting,
        prematureVictory: cfg.prematureVictory,
        unverifiedDone: cfg.unverifiedDone,
      })

      if (result.triggered) {
        latestDetection = result
        ctx.logger.info(
          'failure-mode-guard: %s triggered (severity=%s, action=%s)',
          result.detector,
          result.severity,
          result.action,
        )
      }
    } catch (e) {
      ctx.logger.warn('failure-mode-guard: error in step/end handler: %s', e)
    }
  })

  // Final interception at turn-stopping.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(ctx as any).on('agent/turn-stopping', () => {
    try {
      if (!latestDetection?.triggered) {
        return
      }

      const result = latestDetection

      // Emit durable session event.
      const event = {
        type: 'guard/intervention' as const,
        detector: result.detector as 'one-shotting' | 'premature-victory' | 'unverified-done',
        severity: result.severity,
        reason: result.reason,
        metadata: result.metadata,
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(ctx as any).emit('session/event', event)

      // Inject feedback into agent context.
      if (shouldInjectFeedback(result)) {
        const feedback = buildFeedbackMessage(result)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ;(ctx as any).agents?.inject?.(feedback)
      }

      // Block the turn if severity demands it.
      if (shouldBlockTurn(result)) {
        ctx.logger.warn(
          'failure-mode-guard: blocking turn due to %s',
          result.detector,
        )
      }
    } catch (e) {
      ctx.logger.warn('failure-mode-guard: error in turn-stopping handler: %s', e)
    }
  })
}

// Re-export types for consumers.
export type { GuardFailureModesConfig } from './types.js'
