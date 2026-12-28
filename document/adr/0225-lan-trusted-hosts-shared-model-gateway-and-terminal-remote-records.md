# 0225. LAN trusted hosts: shared model gateway, explicit device pairing, and Terminal remote records

- **Status:** Proposed — design proposal only; no LAN trusted-host or model-gateway distribution code is committed by this ADR
- **Date:** 2026-12-28
- **Deciders:** Zeta owner (question and remote-solution request, 2026-12-28); implementation and final trust choices await owner acceptance
- **Links:** [0195](0195-remote-ssh-managed-tunnel-and-host-registry.md), [0201](0201-remote-endpoint-device-auth.md), [0002](0002-four-data-store-boundaries.md), [0139](0139-standalone-first-serve-optional.md), [auth broker/gateway](../../docs/auth-broker-gateway.md), [serve web](../../docs/zeta-serve-web.md), [remote host design](../remote-host-design.md)

## Context

The owner wants one PC to hold all provider keys/model configuration while other
work PCs on the LAN run **Zeta locally** — their own sessions, tools, files and
workspace — without copying provider credentials to every machine and without
turning every use into an SSH remote desktop.

What already exists in this tree:

- Provider credentials and model configuration live on one machine: non-secret
  model roles/overrides in `models.yml`, provider keys/OAuth rows in the
  credential store (`agent.db`). `auth-broker` owns the canonical vault and
  refreshes OAuth; `auth-gateway` makes provider requests without giving its
  clients the provider credentials. Direct broker snapshots expose API keys
  and access tokens and are **trusted-client only** ([auth broker/gateway](../../docs/auth-broker-gateway.md)).
- `auth-gateway serve --clients=<file>` already admits per-client bearer tokens
  (SHA-256 digests) scoped to model and account allowlists. The gateway token
  itself is unscoped and stays on the gateway host.
- `zetacode serve` already has explicit device pairing (60 s single-use code,
  `zdt_` per-device tokens hashed at rest, per-device revocation), optional TOTP
  write step-up, and LAN/TLS gates; plaintext beyond loopback requires an
  explicit opt-out ([serve web](../../docs/zeta-serve-web.md)).
- ADR-0201 S1 stores remote endpoint records (`kind: ssh|serve`, host/port,
  TLS SPKI fingerprint) in the existing `ssh.json` registry and keeps explicit
  registration; automatic mDNS/LAN scanning is off by default. S2 adds pairing
  fingerprint display/recording and a per-device `inherit|required` 2FA policy
  but is not yet accepted/merged; fingerprint re-check on reconnect is still a
  hardening item.
- ADR-0195 makes a remote `zetacode serve` own remote-agent sessions; Terminal
  Remote SSH uses the bundled `zetacode remote` registry. Direct SSH terminal
  profiles (REQ-287) are ordinary shell connections and do not own Zeta
  sessions or credentials.
- No component named `RFA` exists in this tree; a remote auth/forwarding
  mechanism, if the owner has one in mind, must plug into the same device-token
  and pairing boundary rather than bypass it.

## Decision

1. **Keep Zeta runtime local on every trusted PC.** LAN sharing is a
   credential/model plane, not a remote desktop or remote-agent attach. Each
   PC runs its own Zeta session, tools, workspace and memory. Using a remote
   Zeta runtime remains a separate, explicit Remote Host action
   (`zetacode remote`/ADR-0195). Provider requests may leave a PC through the
   trusted host's gateway; sessions and local workspace do not.

2. **One credential host; clients use the auth gateway, never the broker vault.**
   The machine that owns the keys runs the existing `auth-broker` and
   `auth-gateway serve` behind TLS with per-device gateway client tokens
   (`--clients` allowlists). Other LAN PCs receive a gateway URL and a
   per-device client token, and route model requests through `/v1/*`; they
   never receive provider keys, OAuth tokens, `.env`, or a raw broker snapshot,
   and provider keys are not copied or synced through `models.yml`. The model
   control page may display the host's granted model catalog/usage but must
   not expose credentials. Per-client model/account allowlists stay enforced
   at the gateway.

3. **Trust is explicit pairing, not LAN auto-authentication.** Discovery may
   advertise `{hostId, name, endpoint(s), TLS SPKI fingerprint, capabilities}`
   behind an explicit LAN-discovery opt-in, but discovering a host never grants
   access. A device must confirm the host identity/fingerprint and complete a
   one-time pairing (code/QR plus, when policy requires, desktop approval or
   TOTP step-up). Pairing issues a revocable per-device credential stored in
   the device's credential store; the device record holds non-secret identity
   and policy only. Reconnect checks the pinned TLS fingerprint; mismatch,
   401/403, missing pairing or plaintext LAN fails closed. Per-device 2FA uses
   the ADR-0201 `inherit|required` policy. LAN exposure requires TLS and
   authentication (`--no-auth` is never a LAN option). For untrusted networks,
   use SSH forwarding/Tailscale/WireGuard rather than opening a listener.
   The existing registry (`ssh.json` serve records) is extended for these
   non-secret trusted-host records; no second host registry is introduced.
   Any external auth helper ("RFA" or similar) must terminate at this same
   device identity/token/2FA boundary; no path skips pairing.

4. **SSH recommendation: Zeta's own SSH/Remote Host is for remote Zeta;
   Terminal SSH is for plain shells.** For remote execution or a remote-agent
   session, prefer Zeta's built-in SSH (`zetacode ssh`/`ssh_exec`) and Remote
   Host (`zetacode remote`, ADR-0195): the remote Zeta owns the session,
   tools, models and transcript, and the local UI attaches over a managed
   tunnel. Zeta Terminal's direct SSH terminal connects a plain shell block for
   a machine and does not become the remote-Zeta control plane. Terminal's
   `Remote SSH` dialog stays the display/attach bridge for remote-owned Zeta
   sessions. LAN model sharing does not need SSH; SSH/tunnels are for remote
   execution and networks that cannot trust LAN TLS.

5. **Terminal remote records are bounded, non-secret metadata; remote hosts own
   remote state.** Terminal may persist and show remote-host records
   (hostId, name, `kind: ssh|serve`, endpoint, fingerprint, remoteCwd,
   lastCwd, lastSessionId, lastConnectedAt, status/capabilities, granted model
   summary) in the existing remote/connection registry. Secrets — provider
   keys, gateway tokens, device tokens, passwords and private key contents —
   are never in Terminal records or block metadata. Remote sessions,
   transcripts, command/session history, usage and any recordings are owned by
   the remote host; the local client holds bounded last-known metadata/UI
   window only, lists remote sessions grouped by host with
   live/connecting/offline/stale markers, and never forks an offline session
   into a local copy. This extends ADR-0195's deferred host-grouped Resume and
   native remote surface rather than creating a second session store.

## Consequences

- A PC can use Zeta locally with the host's models/keys while keys stay on the
  host; usage and account limits stay attributable through the gateway.
- Pairing, TLS pinning, device revocation and 2FA become mandatory steps for
  LAN model sharing; there is no zero-configuration auto-trust path. Users
  without a trusted host keep local keys/Remote Host/SSH as before.
- Remote Host and remote model sharing are distinct: LAN model sharing does
  not require a remote Zeta runtime, and Remote Host does not copy provider
  keys to the client.
- Terminal remote records need a read model over the existing registries and
  host-grouped session listing; until that ships, Terminal only shows the
  current Remote SSH/direct SSH dialogs.

## Alternatives

- **Copy `models.yml`/`.env`/API keys to every LAN PC** — rejected: leaks
  provider credentials, violates the per-boundary credential rule (ADR-0002),
  and makes revocation/rotation impossible to audit.
- **Auto-authenticate any detected LAN Serve** — rejected: LAN presence is not
  identity; spoofed hosts or peers could receive keys/usage or inject
  sessions. Discovery is advisory; pairing is required.
- **Use SSH remote desktop for every PC to avoid key sharing** — rejected as
  the primary answer: the owner wants local Zeta on each PC; Remote Host
  already covers the remote-execution case.
- **Let LAN clients talk to `auth-broker` directly** — rejected: broker
  snapshots expose API keys/access tokens and are trusted-client only; use
  `auth-gateway` client tokens instead.
- **Make Terminal direct SSH the only remote path** — rejected: a plain shell
  block does not own sessions, credentials, practice or remote Host state and
  would duplicate the Remote Host contract.

## Open points

- What "RFA" refers to in the owner's environment and how it obtains device
  identity (if it is a separate auth/forwarding helper).
- Whether LAN host discovery ships as an opt-in mDNS beacon or explicit
  address entry only; default remains no discovery.
- TLS certificate provisioning for LAN hosts and enforcement of the ADR-0201
  endpoint fingerprint on reconnect.
- Which local Zeta settings wire a paired gateway into provider resolution
  without breaking existing `models.yml`/broker precedence.
- Terminal host-grouped remote session listing and remote-owned recording
  controls (undo ADR-0195's first-slice deferral once the transport and pairing
  are accepted).

## Links

- [ADR-0195](0195-remote-ssh-managed-tunnel-and-host-registry.md), [ADR-0201](0201-remote-endpoint-device-auth.md), [ADR-0002](0002-four-data-store-boundaries.md)
- [Auth broker and gateway](../../docs/auth-broker-gateway.md), [Serve web](../../docs/zeta-serve-web.md), [Remote host design](../remote-host-design.md)
- [Requirement REQ-288](../requirements-ledger.md)
