# External-agent dispatch research

Internal research note for [ADR-0214](../adr/0214-external-agent-dispatch-in-1-5-44.md) and [ADR-0215](../adr/0215-terminal-acp-catalog-and-thin-fetch.md).

## Owner perimeter

- First-class ACP agents: Codex, Claude, OpenCode, Antigravity.
- Optional first-class ACP: OMP.
- Adapters/limited: Pi, DeepSeek Harness, Gemini CLI.
- ORCA and CC Switch are hosts/managers, not agents; DSH Go is not an agent.
- No vendoring, no implicit `npx`; installation is an explicit user action.
- Credentials stay in `AuthStorage` / `auth-broker` / `auth-gateway` by reference; launches inject only that agent's private env, never `os.Environ()`.

## CC Switch / Zed ACP notes (reference only)

CC Switch demonstrates process-level environment replacement and routing proxies (MIT); Zeta retains the reference-based broker model and never copies keys into each CLI's config. Zed's ACP Registry `agent.json` shape (command/args/env/authMethods) informs the Zeta catalog fields, while `packages/utils/src/acp/` supplies the client connection (ADR-0126 boundary).

## Settings self-detect audit (1.5.44)

Settings the AI can safely detect/propose with explicit consent: installed agent detection, per-agent default model/auth method, private env references, default cwd policy, and external-agent enablement. Settings that stay user-only because they cannot be safely probed: OS credential login prompts, vendor installer execution, auth-gateway bearer tokens, and consent revocation confirmation.
