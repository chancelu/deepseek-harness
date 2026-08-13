/**
 * @file Per-turn and per-step state tracking.
 */

import type { TurnState, ToolCallRecord } from './types.js'

let turnCounter = 0

/** Generate a fresh turn id. */
function nextTurnId(): string {
  return `turn-${++turnCounter}`
}

/**
 * Create a fresh TurnState for a new turn.
 */
export function createTurnState(): TurnState {
  return {
    turnId: nextTurnId(),
    stepCount: 0,
    tokenHistory: [],
    toolCalls: [],
    assistantMessages: [],
    fileChanges: [],
  }
}

/**
 * Increment the step counter and record token usage.
 */
export function recordStepEnd(state: TurnState, tokenCount: number): void {
  state.stepCount += 1
  state.tokenHistory.push(tokenCount)
}

/**
 * Record a tool call and its result.
 */
export function recordToolCall(
  state: TurnState,
  toolName: string,
  result: string,
  errorIndicators: string[],
): void {
  const resultLower = result.toLowerCase()
  const hasError = errorIndicators.some((ind) => resultLower.includes(ind.toLowerCase()))

  state.toolCalls.push({
    toolName,
    result,
    hasError,
  })

  // Heuristic: extract file changes from tool result text.
  const changePatterns = [/written to (.+)/i, /modified (.+)/i, /created (.+)/i]
  for (const pattern of changePatterns) {
    const match = result.match(pattern)
    if (match?.[1]) {
      state.fileChanges.push(match[1].trim())
    }
  }
}

/**
 * Record an assistant message content.
 */
export function recordAssistantMessage(state: TurnState, content: string): void {
  state.assistantMessages.push(content)
}

/**
 * Check whether token history exhibits runaway growth.
 */
export function hasRunawayGrowth(
  history: number[],
  threshold: number,
  consecutive: number,
): boolean {
  if (history.length < consecutive + 1) {
    return false
  }

  for (let i = consecutive; i < history.length; i++) {
    let runaway = true
    for (let j = 0; j < consecutive; j++) {
      const prev = history[i - j - 1]
      const curr = history[i - j]
      if (prev === 0 || curr / prev < threshold) {
        runaway = false
        break
      }
    }
    if (runaway) {
      return true
    }
  }

  return false
}

/**
 * Compute total tokens consumed in the current turn.
 */
export function totalTokens(state: TurnState): number {
  return state.tokenHistory.reduce((sum, n) => sum + n, 0)
}

/**
 * Determine whether the current turn involved file modifications.
 */
export function hasFileChanges(state: TurnState): boolean {
  return state.fileChanges.length > 0
}
