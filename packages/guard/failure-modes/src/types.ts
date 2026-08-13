/**
 * @file Core types for the failure-mode guard plugin.
 */

/** Severity of a guard intervention. */
export type InterventionSeverity = 'warn' | 'block'

/** Action taken when a failure mode is detected. */
export type FailureAction =
  | 'warn'
  | 'stop'
  | 'force_checkpoint'
  | 'reject'
  | 'require_retry'
  | 'require_verification'

/**
 * Configuration for the one-shotting detector.
 */
export interface OneShottingConfig {
  /** Whether this detector is active. */
  enabled: boolean
  /** Maximum steps allowed in a single turn before triggering. */
  maxStepsPerTurn: number
  /** Maximum tokens consumed in a single turn before triggering. */
  maxTokensPerTurn: number
  /** Token growth ratio threshold (e.g. 1.5 = 150%). */
  tokenGrowthThreshold: number
  /** Action to take when triggered. */
  action: Extract<FailureAction, 'warn' | 'stop' | 'force_checkpoint'>
}

/**
 * Configuration for the premature-victory detector.
 */
export interface PrematureVictoryConfig {
  /** Whether this detector is active. */
  enabled: boolean
  /** Keywords in assistant message that indicate a completion claim. */
  victoryKeywords: string[]
  /** Substrings in tool results that indicate an error. */
  errorIndicators: string[]
  /** Action to take when triggered. */
  action: Extract<FailureAction, 'warn' | 'reject' | 'require_retry'>
}

/**
 * Configuration for the unverified-done detector.
 */
export interface UnverifiedDoneConfig {
  /** Whether this detector is active. */
  enabled: boolean
  /** Tool names that count as verification steps. */
  verificationTools: string[]
  /** Keywords in assistant message that indicate task completion. */
  completionKeywords: string[]
  /** Action to take when triggered. */
  action: Extract<FailureAction, 'warn' | 'require_verification'>
}

/**
 * Top-level plugin configuration.
 */
export interface GuardFailureModesConfig {
  /** Master switch for the plugin. */
  enabled: boolean
  oneShotting: OneShottingConfig
  prematureVictory: PrematureVictoryConfig
  unverifiedDone: UnverifiedDoneConfig
}

/**
 * Record of a single tool call within a turn.
 */
export interface ToolCallRecord {
  /** Name of the tool that was invoked. */
  toolName: string
  /** Serialized result string (for pattern matching). */
  result: string
  /** Whether the result contains an error indicator. */
  hasError: boolean
}

/**
 * Mutable state tracked for the current turn.
 */
export interface TurnState {
  /** Number of steps completed so far in this turn. */
  stepCount: number
  /** Token count per step (for growth analysis). */
  tokenHistory: number[]
  /** All tool calls observed in this turn. */
  toolCalls: ToolCallRecord[]
  /** All assistant message contents in this turn. */
  assistantMessages: string[]
  /** Paths of files modified (extracted from tool results). */
  fileChanges: string[]
}

/**
 * Result of running a detector.
 */
export interface DetectionResult {
  /** Whether the detector fired. */
  triggered: boolean
  /** Detector that produced this result. */
  detector: string
  /** Human-readable reason. */
  reason: string
  /** Recommended severity. */
  severity: InterventionSeverity
  /** Recommended action. */
  action: FailureAction
  /** Structured metadata for logging. */
  metadata: Record<string, unknown>
}
