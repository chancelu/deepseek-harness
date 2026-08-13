/**
 * @file Failure-mode detectors.
 *
 * Each detector is a pure function from {@link TurnState} + config to a
 * {@link DetectionResult}. Detectors never mutate state.
 */

import type {
  DetectionResult,
  OneShottingConfig,
  PrematureVictoryConfig,
  UnverifiedDoneConfig,
  TurnState,
} from './types.js'
import { hasRunawayGrowth, totalTokens, hasFileChanges } from './tracker.js'

/** Sentinel value for "no trigger". */
const NO_TRIGGER: DetectionResult = {
  triggered: false,
  detector: '',
  reason: '',
  severity: 'warn',
  action: 'warn',
  metadata: {},
}

/**
 * Detect one-shotting behavior: too many steps or runaway token growth.
 */
export function detectOneShotting(
  state: TurnState,
  config: OneShottingConfig,
): DetectionResult {
  if (!config.enabled) {
    return NO_TRIGGER
  }

  // Check step count threshold.
  if (state.stepCount >= config.maxStepsPerTurn) {
    return {
      triggered: true,
      detector: 'one-shotting',
      reason: `Turn has ${state.stepCount} steps, exceeding the limit of ${config.maxStepsPerTurn}. Consider breaking the task into smaller subtasks.`,
      severity: 'block',
      action: config.action,
      metadata: {
        stepCount: state.stepCount,
        maxSteps: config.maxStepsPerTurn,
      },
    }
  }

  // Check total token budget.
  const tokens = totalTokens(state)
  if (tokens >= config.maxTokensPerTurn) {
    return {
      triggered: true,
      detector: 'one-shotting',
      reason: `Turn has consumed ~${tokens} tokens, exceeding the limit of ${config.maxTokensPerTurn}. Context may be degrading.`,
      severity: 'block',
      action: config.action,
      metadata: {
        tokenCount: tokens,
        maxTokens: config.maxTokensPerTurn,
      },
    }
  }

  // Check runaway token growth (3 consecutive steps with > threshold growth).
  if (hasRunawayGrowth(state.tokenHistory, config.tokenGrowthThreshold, 3)) {
    return {
      triggered: true,
      detector: 'one-shotting',
      reason: 'Token count is growing uncontrollably across consecutive steps. This often indicates the agent is recursively expanding scope without making progress.',
      severity: 'block',
      action: config.action,
      metadata: {
        tokenHistory: state.tokenHistory,
        threshold: config.tokenGrowthThreshold,
      },
    }
  }

  return NO_TRIGGER
}

/**
 * Detect premature victory: assistant claims completion while a tool returned an error.
 */
export function detectPrematureVictory(
  state: TurnState,
  config: PrematureVictoryConfig,
): DetectionResult {
  if (!config.enabled) {
    return NO_TRIGGER
  }

  // 1. Are there any failed tool calls in this turn?
  const failedCalls = state.toolCalls.filter((tc) => tc.hasError)
  if (failedCalls.length === 0) {
    return NO_TRIGGER
  }

  // 2. Does the latest assistant message claim victory?
  const latestMessage = state.assistantMessages.at(-1) ?? ''
  const claimLower = latestMessage.toLowerCase()
  const claimedDone = config.victoryKeywords.some((kw) => claimLower.includes(kw.toLowerCase()))

  if (!claimedDone) {
    return NO_TRIGGER
  }

  return {
    triggered: true,
    detector: 'premature-victory',
    reason: `Assistant claims completion (${latestMessage.slice(0, 80)}…), but ${failedCalls.length} tool call(s) returned errors. Verify before declaring victory.`,
    severity: 'block',
    action: config.action,
    metadata: {
      assistantClaim: latestMessage,
      failedTools: failedCalls.map((tc) => tc.toolName),
      toolResults: failedCalls.map((tc) => tc.result),
    },
  }
}

/**
 * Detect unverified completion: assistant marks done without running verification tools.
 */
export function detectUnverifiedDone(
  state: TurnState,
  config: UnverifiedDoneConfig,
): DetectionResult {
  if (!config.enabled) {
    return NO_TRIGGER
  }

  // 1. Only relevant if files were modified (code changes need verification).
  if (!hasFileChanges(state)) {
    return NO_TRIGGER
  }

  // 2. Does the latest assistant message claim completion?
  const latestMessage = state.assistantMessages.at(-1) ?? ''
  const claimLower = latestMessage.toLowerCase()
  const claimedDone = config.completionKeywords.some((kw) => claimLower.includes(kw.toLowerCase()))

  if (!claimedDone) {
    return NO_TRIGGER
  }

  // 3. Were any verification tools called in this turn?
  const verificationCalled = state.toolCalls.some((tc) =>
    config.verificationTools.some((vt) => tc.toolName.toLowerCase().includes(vt.toLowerCase())),
  )

  if (verificationCalled) {
    return NO_TRIGGER
  }

  return {
    triggered: true,
    detector: 'unverified-done',
    reason: `Assistant marks task complete but no verification tool was run after modifying ${state.fileChanges.length} file(s). Run tests or lint before finishing.`,
    severity: 'block',
    action: config.action,
    metadata: {
      assistantClaim: latestMessage,
      modifiedFiles: state.fileChanges,
      missingVerifications: config.verificationTools,
    },
  }
}

/**
 * Run all detectors against the current turn state.
 *
 * @returns The first triggered result, or a no-trigger sentinel.
 */
export function runAllDetectors(
  state: TurnState,
  configs: {
    oneShotting: OneShottingConfig
    prematureVictory: PrematureVictoryConfig
    unverifiedDone: UnverifiedDoneConfig
  },
): DetectionResult {
  // Order matters: one-shotting is structural (catches early),
  // premature-victory is semantic (catches mid-turn),
  // unverified-done is end-of-turn.
  const detectors: Array<(s: TurnState) => DetectionResult> = [
    (s) => detectOneShotting(s, configs.oneShotting),
    (s) => detectPrematureVictory(s, configs.prematureVictory),
    (s) => detectUnverifiedDone(s, configs.unverifiedDone),
  ]

  for (const detect of detectors) {
    const result = detect(state)
    if (result.triggered) {
      return result
    }
  }

  return NO_TRIGGER
}
