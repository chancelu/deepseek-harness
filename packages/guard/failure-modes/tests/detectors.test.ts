/**
 * @file Unit tests for failure-mode detectors.
 */

import { describe, it, expect } from 'vitest'
import type { TurnState, OneShottingConfig, PrematureVictoryConfig, UnverifiedDoneConfig } from '../src/types.js'
import { createTurnState, recordStepEnd, recordToolCall, recordAssistantMessage } from '../src/tracker.js'
import { detectOneShotting, detectPrematureVictory, detectUnverifiedDone, runAllDetectors } from '../src/detectors.js'

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

function makeOneShottingConfig(overrides?: Partial<OneShottingConfig>): OneShottingConfig {
  return {
    enabled: true,
    maxStepsPerTurn: 5,
    maxTokensPerTurn: 10000,
    tokenGrowthThreshold: 1.5,
    action: 'force_checkpoint',
    ...overrides,
  }
}

function makePrematureVictoryConfig(overrides?: Partial<PrematureVictoryConfig>): PrematureVictoryConfig {
  return {
    enabled: true,
    victoryKeywords: ['done', 'completed'],
    errorIndicators: ['error', 'failed'],
    action: 'require_retry',
    ...overrides,
  }
}

function makeUnverifiedDoneConfig(overrides?: Partial<UnverifiedDoneConfig>): UnverifiedDoneConfig {
  return {
    enabled: true,
    verificationTools: ['test', 'lint'],
    completionKeywords: ['done', 'complete'],
    action: 'require_verification',
    ...overrides,
  }
}

// ------------------------------------------------------------------
// One-shotting detector
// ------------------------------------------------------------------

describe('detectOneShotting', () => {
  it('does not trigger on a short turn', () => {
    const state = createTurnState()
    recordStepEnd(state, 100)
    recordStepEnd(state, 200)

    const result = detectOneShotting(state, makeOneShottingConfig())
    expect(result.triggered).toBe(false)
  })

  it('triggers when step count exceeds maxStepsPerTurn', () => {
    const state = createTurnState()
    for (let i = 0; i < 5; i++) {
      recordStepEnd(state, 100)
    }

    const result = detectOneShotting(state, makeOneShottingConfig({ maxStepsPerTurn: 5 }))
    expect(result.triggered).toBe(true)
    expect(result.detector).toBe('one-shotting')
    expect(result.metadata.stepCount).toBe(5)
  })

  it('triggers on runaway token growth', () => {
    const state = createTurnState()
    // Simulate 3 consecutive steps with >150% growth.
    recordStepEnd(state, 100)
    recordStepEnd(state, 160)
    recordStepEnd(state, 260)
    recordStepEnd(state, 420)

    const result = detectOneShotting(state, makeOneShottingConfig())
    expect(result.triggered).toBe(true)
    expect(result.metadata.tokenHistory).toEqual([100, 160, 260, 420])
  })

  it('does not trigger when disabled', () => {
    const state = createTurnState()
    for (let i = 0; i < 100; i++) {
      recordStepEnd(state, 100)
    }

    const result = detectOneShotting(state, makeOneShottingConfig({ enabled: false }))
    expect(result.triggered).toBe(false)
  })
})

// ------------------------------------------------------------------
// Premature victory detector
// ------------------------------------------------------------------

describe('detectPrematureVictory', () => {
  it('does not trigger when all tools succeed', () => {
    const state = createTurnState()
    recordToolCall(state, 'write_file', 'File written successfully', ['error'])
    recordAssistantMessage(state, 'All done!')

    const result = detectPrematureVictory(state, makePrematureVictoryConfig())
    expect(result.triggered).toBe(false)
  })

  it('triggers when a tool failed but assistant claims completion', () => {
    const state = createTurnState()
    recordToolCall(state, 'write_file', 'Error: permission denied', ['error'])
    recordAssistantMessage(state, 'The task is completed.')

    const result = detectPrematureVictory(state, makePrematureVictoryConfig())
    expect(result.triggered).toBe(true)
    expect(result.detector).toBe('premature-victory')
    expect(result.metadata.failedTools).toEqual(['write_file'])
  })

  it('does not trigger on error without victory claim', () => {
    const state = createTurnState()
    recordToolCall(state, 'write_file', 'Error: permission denied', ['error'])
    recordAssistantMessage(state, 'I encountered an error, let me retry.')

    const result = detectPrematureVictory(state, makePrematureVictoryConfig())
    expect(result.triggered).toBe(false)
  })

  it('handles multiple failed tools', () => {
    const state = createTurnState()
    recordToolCall(state, 'test', 'Assertion failed', ['error'])
    recordToolCall(state, 'lint', 'Syntax error on line 42', ['error'])
    recordAssistantMessage(state, 'Done and done.')

    const result = detectPrematureVictory(state, makePrematureVictoryConfig())
    expect(result.triggered).toBe(true)
    expect(result.metadata.failedTools).toEqual(['test', 'lint'])
  })
})

// ------------------------------------------------------------------
// Unverified done detector
// ------------------------------------------------------------------

describe('detectUnverifiedDone', () => {
  it('does not trigger when no files were changed', () => {
    const state = createTurnState()
    recordAssistantMessage(state, 'The task is done.')

    const result = detectUnverifiedDone(state, makeUnverifiedDoneConfig())
    expect(result.triggered).toBe(false)
  })

  it('does not trigger when verification tools were run', () => {
    const state = createTurnState()
    recordToolCall(state, 'write_file', 'Modified src/index.ts', ['error'])
    recordToolCall(state, 'test', 'All tests passed', ['error'])
    recordAssistantMessage(state, 'Done!')

    const result = detectUnverifiedDone(state, makeUnverifiedDoneConfig())
    expect(result.triggered).toBe(false)
  })

  it('triggers when files changed but no verification run', () => {
    const state = createTurnState()
    recordToolCall(state, 'write_file', 'Written to src/index.ts', ['error'])
    recordAssistantMessage(state, 'Task complete.')

    const result = detectUnverifiedDone(state, makeUnverifiedDoneConfig())
    expect(result.triggered).toBe(true)
    expect(result.detector).toBe('unverified-done')
    expect(result.metadata.modifiedFiles).toContain('src/index.ts')
  })

  it('does not trigger without completion keyword', () => {
    const state = createTurnState()
    recordToolCall(state, 'write_file', 'Written to src/index.ts', ['error'])
    recordAssistantMessage(state, 'I will now run the tests.')

    const result = detectUnverifiedDone(state, makeUnverifiedDoneConfig())
    expect(result.triggered).toBe(false)
  })
})

// ------------------------------------------------------------------
// Orchestration: runAllDetectors
// ------------------------------------------------------------------

describe('runAllDetectors', () => {
  it('returns the first triggered detector in priority order', () => {
    const state = createTurnState()
    // Trigger both one-shotting (too many steps) and premature-victory.
    for (let i = 0; i < 10; i++) {
      recordStepEnd(state, 100)
    }
    recordToolCall(state, 'write_file', 'Error: failed', ['error'])
    recordAssistantMessage(state, 'Done!')

    const result = runAllDetectors(state, {
      oneShotting: makeOneShottingConfig({ maxStepsPerTurn: 5 }),
      prematureVictory: makePrematureVictoryConfig(),
      unverifiedDone: makeUnverifiedDoneConfig(),
    })

    // One-shotting is checked first in priority order.
    expect(result.triggered).toBe(true)
    expect(result.detector).toBe('one-shotting')
  })

  it('returns no-trigger when everything is clean', () => {
    const state = createTurnState()
    recordStepEnd(state, 100)
    recordToolCall(state, 'read_file', 'File contents here', ['error'])
    recordAssistantMessage(state, 'I will analyze this next.')

    const result = runAllDetectors(state, {
      oneShotting: makeOneShottingConfig(),
      prematureVictory: makePrematureVictoryConfig(),
      unverifiedDone: makeUnverifiedDoneConfig(),
    })

    expect(result.triggered).toBe(false)
  })
})
