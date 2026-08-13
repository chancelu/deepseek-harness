# @deepseek-ai/dsh-llm-router

Multi-provider fallback routing for LLM streaming calls in DeepSeek Harness.

## What it does

When a provider fails with a transient error (timeout, rate limit, server error), `llm-router` automatically switches to the next configured provider — transparently, without the caller knowing.

## Install

```bash
# Inside dsh repo
cd packages/llm/llm-router
pnpm install
pnpm run build
```

## Configure

Add to your `cordis.patch.yml`:

```yaml
llm-router:
  enabled: true
  strategy: fallback  # or round-robin
  routes:
    - provider: deepseek
      priority: 1
      timeoutMs: 30000
      fallbackOn: [TIMEOUT, RATE_LIMIT, SERVER]
    - provider: openai
      priority: 2
      timeoutMs: 45000
      fallbackOn: [TIMEOUT, RATE_LIMIT, SERVER, TRANSPORT]
    - provider: anthropic
      priority: 3
      timeoutMs: 60000
      fallbackOn: [TIMEOUT, RATE_LIMIT]
```

## How it works

1. Intercepts the `llm/stream` waterfall
2. Attempts the primary provider
3. If it fails with a configured error code, buffers no chunks and tries the next provider
4. Repeats until one succeeds or the chain is exhausted
5. All attempts are logged as `llm-router/attempt` session events

## Strategies

| Strategy | Behavior |
|---|---|
| `fallback` | Start with requested provider, then lower-priority routes |
| `round-robin` | Rotate starting position across calls (load balancing) |

## Design

- **Zero loop changes**: pure `llm/stream` waterfall middleware
- **Non-recursive**: Symbol marker prevents intercepting fallback calls
- **Transparent**: caller sees a single stream; routing is invisible
- **Observable**: every attempt emitted as a session event

## License

MIT
