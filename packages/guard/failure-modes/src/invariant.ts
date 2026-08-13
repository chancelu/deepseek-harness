/**
 * @file Runtime invariants for the failure-mode guard plugin.
 */

/**
 * Assert that a detector configuration is valid.
 * Throws at load time if misconfigured (fail-loud contract).
 */
export function validateConfig(config: {
  maxStepsPerTurn?: number
  maxTokensPerTurn?: number
  tokenGrowthThreshold?: number
}): void {
  if (config.maxStepsPerTurn !== undefined && (!Number.isInteger(config.maxStepsPerTurn) || config.maxStepsPerTurn < 1)) {
    throw new Error(`failure-mode-guard: maxStepsPerTurn must be an integer >= 1, got ${config.maxStepsPerTurn}`)
  }
  if (config.maxTokensPerTurn !== undefined && (!Number.isInteger(config.maxTokensPerTurn) || config.maxTokensPerTurn < 1)) {
    throw new Error(`failure-mode-guard: maxTokensPerTurn must be an integer >= 1, got ${config.maxTokensPerTurn}`)
  }
  if (config.tokenGrowthThreshold !== undefined && (typeof config.tokenGrowthThreshold !== 'number' || config.tokenGrowthThreshold <= 1)) {
    throw new Error(`failure-mode-guard: tokenGrowthThreshold must be a number > 1, got ${config.tokenGrowthThreshold}`)
  }
}
