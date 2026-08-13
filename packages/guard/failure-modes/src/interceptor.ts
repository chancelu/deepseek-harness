/**
 * @file Turn-stopping interceptor.
 */

import type { DetectionResult } from './types.js'

/**
 * Build the feedback message that will be injected back into the agent context.
 */
export function buildFeedbackMessage(result: DetectionResult): string {
  const icon = result.severity === 'block' ? '🛑' : '⚠️'

  let actionHint = ''
  switch (result.action) {
    case 'force_checkpoint':
      actionHint = 'Please save your current progress (e.g. write a checkpoint file) and break the remaining work into smaller subtasks.'
      break
    case 'require_retry':
      actionHint = 'Please retry the failed operation and verify the result before claiming completion.'
      break
    case 'require_verification':
      actionHint = 'Please run a verification tool (test / lint / typecheck) before marking this task as done.'
      break
    case 'stop':
      actionHint = 'This turn is being stopped to prevent runaway execution.'
      break
    case 'reject':
      actionHint = 'The completion claim is rejected. Verify all tool outputs first.'
      break
    default:
      actionHint = 'Review the issue above and proceed with caution.'
  }

  return [
    `## ${icon} Guard Intervention: ${result.detector}`,
    '',
    `**Reason:** ${result.reason}`,
    '',
    `**Action required:** ${actionHint}`,
    '',
    '---',
  ].join('\n')
}

/**
 * Determine whether the turn should be stopped.
 */
export function shouldBlockTurn(result: DetectionResult): boolean {
  return result.triggered && result.severity === 'block'
}

/**
 * Determine whether feedback should be injected into the agent context.
 */
export function shouldInjectFeedback(result: DetectionResult): boolean {
  return result.triggered
}
