# Connecting an AI agent (MCP)

Dohoro offers a small local endpoint so an outside agent can look at workflows and prepare runs. It cannot approve anything or send anything.

**Endpoint.** `POST http://127.0.0.1:47821/api/mcp` in the desktop app (JSON-RPC 2.0, protocol version 2024-11-05, tools only). The service listens on this computer only.

**Keys.** Settings, Connected agents: create one key per agent. A key starts with `dhk_`, is shown once, works only for `/api/mcp`, and can be revoked at any time. Only a fingerprint is stored. The app's own access token also works but gives full owner access, so prefer agent keys. Send it as `Authorization: Bearer <key>`.

**Tools and permissions**

| Tool | Permission | What it does |
|---|---|---|
| `list_workflows` | read | Names, versions, step counts |
| `describe_workflow` | read | Inputs and steps of one workflow |
| `prepare_run` | prepare | Creates a run (single or CSV batch). Never starts it. Row limit applies. |
| `get_run_status` | read | Status and per-item states |
| `get_run_outputs` | read | Outputs and review decisions |
| `cancel_run` | cancel | Cancels at the next safe point |

Each permission has a global switch in Settings and a per-agent switch. A call needs both. An agent sees and cancels **only the runs it prepared**. Runs started in the app, or before this was added in 0.8.4, are invisible to agent keys.

**What an agent cannot do.** Start a run, approve a review item or email, send email, change settings, read settings or secrets, or use any other part of the app. Preparing a run for a workflow that has not been reviewed is allowed, but it cannot run until you review it and start it in the app.

**Audit log.** Every call is recorded (time, agent name, tool, allowed or denied, and the names of the arguments, never their values) in `logs/mcp-audit.log`, visible under Settings, Connected agents. Each key is limited to 120 requests a minute.

**Example (curl)**

    curl -s http://127.0.0.1:47821/api/mcp \
      -H "Authorization: Bearer dhk_..." -H "content-type: application/json" \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

**Verification status.** Tested in the automated tests with the official MCP TypeScript SDK client (connect, list and call tools) and with scripted JSON-RPC calls (authentication, scopes, audit, per-agent isolation, rate limit). **Not tested with an end-user MCP client** such as a desktop AI assistant. Untested settings taken from three vendors' documentation are in [EXTERNAL_VERIFICATION.md](EXTERNAL_VERIFICATION.md) (check MCP); any client that can send authenticated JSON-RPC over HTTP to that address should work, but this has not been confirmed.
