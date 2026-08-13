# dsh-guard-failure-modes

Agent failure-mode detectors for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

Implements three Harness Engineering guardrails based on empirical agent failure patterns:

1. **One-shotting detector** — catches agents that try to do everything in one turn
2. **Premature victory detector** — catches agents that claim success despite tool errors
3. **Unverified done detector** — catches agents that finish without running tests/lint

## Install

```bash
# From source (inside dsh repo)
cp -r packages/guard-failure-modes /path/to/deepseek-harness/packages/
cd /path/to/deepseek-harness
pnpm install
pnpm run build
```

## Configure

Add to your `cordis.patch.yml`:

```yaml
guard-failure-modes:
  enabled: true
  oneShotting:
    enabled: true
    maxStepsPerTurn: 20
    maxTokensPerTurn: 50000
    tokenGrowthThreshold: 1.5
    action: force_checkpoint
  prematureVictory:
    enabled: true
    victoryKeywords: [done, completed, finished, 已完成]
    errorIndicators: [error, failed, timeout, 失败, 超时]
    action: require_retry
  unverifiedDone:
    enabled: true
    verificationTools: [test, lint, typecheck, check]
    completionKeywords: [done, complete, finished, 已完成]
    action: require_verification
```

## Architecture

```
Turn start → reset TurnState
Step end   → record tokens, run one-shotting detector
Tool result → record outcome, flag errors
Assistant msg → record claim
Turn stopping → final decision, inject feedback or block
```

All interventions are emitted as `guard/intervention` session events for observability.

## Design Principles

- **Zero loop changes** — pure event listeners, no modifications to `agent-loop`
- **Fail-open** — detector errors are swallowed, never block the agent
- **Config-driven** — all thresholds from `cordis.yml`, no hardcoded tunables
- **Model-visible** — every intervention is logged (`Model-visible ⟺ logged`)

## License

MIT
