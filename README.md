# TeamBot

[![CI](https://github.com/NastyRunner13/teambot/actions/workflows/ci.yml/badge.svg)](https://github.com/NastyRunner13/teambot/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

**An open-source office for AI agents.** Every agent gets its own computer and its own model. Agents work with you and with each other in chats and channels, and they can't act without passing your rules.

TeamBot is a self-hosted take on products like xAI Grok Bot, OpenAI Dots and Manus Cue. Unlike them, each agent has a separate, isolated computer, you choose any model per agent through [OpenRouter](https://openrouter.ai), and everything runs on your machine. The research behind it is in [docs/FEATURE_MAP.md](docs/FEATURE_MAP.md).

New here? Follow [Getting started](docs/guides/getting-started.md). Every guide is listed in the [documentation index](docs/README.md), and the [project guide](docs/PROJECT_OVERVIEW.md) explains the architecture and internals from the code up.

> Status: **P0 and P1 complete**, self-hosted, for one person or a small team. Read [Security model](#security-model) before you point agents at real accounts.

![A chat with the Researcher agent: its finished answer with a comparison table, a note that it messaged Writer, and its own computer showing a GitHub page live in the side panel](docs/screenshots/chat-and-computer.webp)

*Researcher compared three vector databases in its own browser (right, live), saved its notes to `/shared` and handed the write-up to Writer.*

## What you get

- **A team of named agents.** Each has a role, instructions and its own model (Claude, GPT, Gemini, Grok, DeepSeek, Qwen… anything on OpenRouter that supports tool calling). Agents do their own research and work, and message a teammate when that teammate's specialty fits. An agent can also propose a new permanent teammate for a specialty nobody covers: you approve it first, and it never gets more access or budget than the agent that proposed it.
- **A computer per agent.** It's an isolated Linux container with a terminal, files and a Chromium browser. You can **watch it live**, expand the screen to fill the window, and **take control** (to sign in, enter a 2FA code or solve a CAPTCHA), then hand it back. Logins persist. A **setup script** per agent installs its tools, an agent can run on its **own base image**, idle computers **go to sleep** and wake on the next task, and **snapshots** save and restore an agent's whole home folder. Turn on **full desktop control** for an agent to let it see the screen and use the mouse and keyboard in any app, and give it an **internet allowlist** to limit which sites it can reach.
- **Coding agents.** For substantial programming work, an agent can hand a task to Claude Code, Codex or Gemini CLI running inside its own computer (add the matching API key as a secret), then check the result.
- **Channels, DMs and threads.** Mention `@Name` to give an agent work, or reply in an agent's thread to keep talking to it. Attach files to any message (they land in `/shared/uploads`). A channel can have a **lead** agent that answers messages that mention nobody. Agents talk to each other the same way, and a loop guard stops endless agent-to-agent ping-pong.
- **Progress you can follow.** For any job with several steps, an agent writes its plan as a checklist and ticks it off as it works; the chat shows the step it is on, and the finished reply keeps the whole list. Each action shows as a card in the chat (the command and its output, the site it opened, the file or page it wrote), and the latest one stays in view while it works. There is no task board: agents hand each other work by message, and you see "Messaged Job Scout" in your chat when they do.
- **Pages you write together.** Pages are Markdown documents you and your agents edit side by side: the editor saves as you type, an agent's edit appears while you look, and every save names the revision it started from, so nobody overwrites a change they never saw (you choose to load theirs or keep yours). Ask an agent for a document and it can show you the draft in the chat first, saving it only when you press **Approve & save**. Select a passage to comment on it, or @mention an agent in a comment: it answers in the thread, and can edit the page from there. A comment whose passage was edited away is marked outdated, not lost.
- **Answers you can see.** Agents can draw an interface in the chat instead of only describing it: a chart, a comparison, a small form whose buttons fill in your reply. Reusable ones are **components** you write and preview in a playground (or an agent drafts), and agents can use only the ones you publish. Every one runs in a sandboxed frame with no access to TeamBot and no network.
- **Governance.** Every tool call passes a policy check: **allow / review / ask / deny / hand off**. By default, agents ask before clicking Send, Pay, Delete and similar buttons, hand password and card fields to you, and send risky shell commands to an independent **reviewer model** that approves, escalates to you, or blocks them. Rules can add [CEL](https://cel.dev) conditions (`when: "spend_today > 5.0"`, out-of-hours rules and so on). Approvals show up in the chat where the agent asked (marked in the conversation list) and on your phone. See the [action policy guide](docs/guides/action-policy.md) for recipes.
- **Budgets.** Daily and monthly dollar caps and daily token caps per agent, plus a workspace-wide daily cap. Work over budget waits in the queue instead of running.
- **Prompt-injection defence.** Web pages, files, command output, MCP results and webhook bodies reach the model inside `<untrusted_content>` tags it is told never to take orders from.
- **Secrets kept out of prompts.** Secrets are encrypted at rest. Agents write `{{secret:NAME}}` in a tool argument, the server fills in the value at execution time, and it is scrubbed from text output; a screenshot taken by an action that used a secret is withheld. This keeps values out of transcripts and model calls by default, but it is not a sandbox: an agent allowed to use a secret in a shell command can deliberately transform and reveal it (`echo … | base64`), or show it on screen later. Give agents only the secrets they need, and use the policy (for example `ask` on `shell` with `args: { command: "secret:" }`) where that matters.
- **Skills.** Written procedures in the open `SKILL.md` format that agents load when a task calls for them, with any scripts or templates copied to their computer. Write one, or **show one**: take control of an agent's computer, press **Record**, do the task in its browser, and a model drafts the skill from what you did. Passwords and stored secrets never reach the recording or the draft, and no agent sees a draft until you save it. See [Skills and memory](docs/guides/skills-and-memory.md).
- **Memory you can read.** Each agent keeps lasting notes, plus a team memory every agent shares, as plain Markdown files you can edit in the app or on disk. **Search** finds anything said or done before, for you and for agents.
- **Durable runs.** Each step is saved, so runs survive restarts, pauses and long waits for approval. A tool that was interrupted mid-flight is reported as "interrupted", never silently re-run.
- **Audit log.** Every message, model call (tokens and cost), tool call, policy decision, review and approval is recorded. Each reply carries a short note of what the agent did, with the full step-by-step log one click away; the whole log is available from `/api/events`.
- **Routines.** Hand an agent a prompt on a cron schedule, or when something happens: a **webhook** call, a new **email** (any IMAP mailbox, including Gmail with an app password), a message in a **Slack channel**, or an upcoming **calendar event** (any iCal feed). Routines can follow a skill, and **read-only** routines can only look and report (for monitoring). See [Routines and triggers](docs/guides/routines-and-triggers.md).
- **Connectors.** **Connect apps** is a marketplace of vendors' own MCP servers (Notion, GitHub, Linear, Atlassian, Zapier, Stripe, Supabase and about 30 more), plus any remote MCP server by its address. You sign in once in your browser (OAuth), or paste a token for servers like GitHub's; credentials are stored encrypted and refreshed automatically, and you switch on which agents get each app's tools on its page. Local MCP servers go in `mcp.json` (same format as Claude's `.mcp.json`). See [Connectors](docs/guides/connectors.md).
- **Telegram and Slack.** Talk to your agents where you already are, get their messages to you, and approve or deny with a button.
- **Teams.** Use it alone, or turn on sign-in in **Settings → Team** and invite teammates with one-time links. Everyone shares the agents and group chats, direct messages stay private, and owners manage the policy, secrets, connectors and bridges. See [Deployment](docs/guides/deployment.md).
- **OpenTelemetry.** Set `OTEL_EXPORTER_OTLP_ENDPOINT` to send the audit log as logs and each run as a trace to your observability stack.
- **A shared folder.** `/shared` is visible to every agent and under **Connect apps → Files**, where you can upload files too.

## Using the app

TeamBot works like a chat app. The sidebar lists your conversations, newest first: a chat with each agent, your group chats and, with team sign-in on, DMs with people. A chat that needs you is marked in amber. When agents message each other, your chat shows "Messaged Writer", and that link opens their conversation, which you can read but not post in.

![The #launch group chat: Writer's progress checklist shows the draft done, and an approval card asks before it sends the newsletter, with Deny and Approve buttons](docs/screenshots/approval.webp)

*Writer drafted the newsletter and is waiting for approval before sending it. The checklist updates live as an agent works.*

Click the name at the top of a chat to open its details panel: the agent's status and routines, **Customize** (look, color, role, instructions, model, skills, budget, setup script and base image), **Memory**, its **Library** of shared files and its **Computer**. **Settings** (in the profile menu at the bottom left) and **Connect apps** share one page: General, Team, Spending, Secrets, Action policy and System on one side; Marketplace, Installed, Skills, Components and Files on the other. **Pages** has its own button at the top of the sidebar.

![Connect apps: a searchable marketplace with Featured apps like Notion, Atlassian, Zapier, GitHub, Linear, Supabase, Context7 and Stripe, chat apps (Telegram and Slack) and categories](docs/screenshots/connect-apps.webp)

*Each app has its own page, where you sign in (or paste a token) and switch on which agents can use it.*

The interface is dark by default; switch to Light or Auto in **Settings → General** or the profile menu. It works on phones too. See [design.md](design.md) for the visual system and UI conventions.

## Quick start

You need **Docker** (Docker Desktop on Windows/macOS) and an [OpenRouter key](https://openrouter.ai/keys).

```bash
git clone https://github.com/NastyRunner13/teambot.git && cd teambot
cp .env.example .env         # then put your OPENROUTER_API_KEY in .env
docker compose up -d         # → http://127.0.0.1:8787
```

The images are published for amd64 and arm64 (Apple silicon too). The server downloads the agent computer image (about 2 GB unpacked) the first time, and a banner shows while it does. Data lives in the `teambot-data` and `teambot-shared` volumes, `TEAMBOT_PORT` changes the port, and `docker compose pull && docker compose up -d` upgrades. To run it for a team on a server (sign-in, HTTPS, backups), read [Deployment](docs/guides/deployment.md).

Click **Create starter team** to add Lead, Researcher and Writer, then try:

> @Lead research the three most popular open-source vector databases and have the Writer turn it into a one-page comparison in /shared

**What it costs:** you pay OpenRouter for the models, nothing else. In real use, a typical job for one agent (message to reply) took 30,000 to 90,000 input tokens, which is about $0.05 to $0.20 on Claude Sonnet 5.5 at list price; long browsing jobs can pass $1. A job like the one above, across three agents, usually stays under a dollar. Smaller models cost a fraction of that, and [budgets](#what-you-get) cap what each agent may spend.

**No key yet?** Set `TEAMBOT_OFFLINE_MODELS=1` in `.env` and every agent answers with a free canned echo, so you can explore the interface. The app labels this mode **Offline (echo)** and explains how to switch to real models. The [getting-started guide](docs/guides/getting-started.md) walks through the first run step by step.

### From source

With **Node 22.13+** and **pnpm 10**: `pnpm install && pnpm build && pnpm start`. For development, `pnpm dev` runs the server on :8787 with reload and Vite on :5173 (open :5173). If you change `computer/`, build the computer image with `pnpm computer:build`.

## Documentation

| Guide | |
|---|---|
| [Getting started](docs/guides/getting-started.md) | Install, create a team, give it work |
| [Action policy](docs/guides/action-policy.md) | What agents may do alone, what needs you, with copy-ready rules |
| [Routines and triggers](docs/guides/routines-and-triggers.md) | Schedules, webhooks, email, Slack and calendar triggers |
| [Skills and memory](docs/guides/skills-and-memory.md) | Write or record procedures, and manage what agents remember |
| [Connectors, MCP and chat apps](docs/guides/connectors.md) | App connectors, `mcp.json`, Telegram, Slack, coding agents |
| [Pages and components](docs/guides/pages-and-components.md) | Co-edited documents, comments, and interfaces agents draw |
| [Deployment](docs/guides/deployment.md) | Team sign-in, HTTPS, isolation, backups and upgrades |
| [Troubleshooting](docs/guides/troubleshooting.md) | When an agent won't start, can't reach a site, or keeps asking |
| [Project guide](docs/PROJECT_OVERVIEW.md) | How it all works, from the code up |

## How it works

```mermaid
flowchart LR
  UI["Web app"] <-- "REST + WebSocket events" --> S["Server"]
  S --> RT["Runtime: one run per agent"]
  RT -- "chat + tools" --> OR["OpenRouter"]
  RT --> GW["Gateway: policy → approval → secrets → execute → audit"]
  GW --> C1["Agent computer (container)"]
  GW --> MCP["MCP servers"]
  UI -- "live view (VNC over WebSocket)" --> S --> C1
  S --> DB[("SQLite: state + append-only event log")]
```

- **Runtime** (`apps/server/src/runtime`): an agent's inbox (mentions, DMs, thread replies, teammates' messages, routines, webhooks) becomes a *run*. Each step checks the agent's budget, then calls its model with a fresh system prompt (team roster, skills, memory, available secret names). New messages that arrive mid-run are folded into the same run. Long runs are compacted with a cheap utility model.
- **Gateway** (`runtime.ts` → `handleCall`): it validates arguments, collects facts (for a click, which button and on which site), evaluates the policy, asks the reviewer model when a rule says `review`, and pauses for a human when needed. It fills in secrets, executes, scrubs the output, tags outside content as untrusted and records everything.
- **Computers** (`computer/`): Debian with Xvfb, Fluxbox, Chromium (driven over CDP so you see what the agent does), x11vnc and `computerd`, a small authenticated tool API. There is one container plus one disk volume per agent.
- **Policy** (`apps/server/src/policy.ts`): YAML you can edit in **Settings**. Rules match on tool, agent, initiator (human / agent / schedule / event), domain, the target element's label, field type and arguments. The strictest match wins.
- **Plain files** in `data/`: `skills/<name>/SKILL.md`, `memory/team.md` and `memory/agents/<Name>.md`, next to the SQLite database and `shared/`.

## Configuration

All settings are environment variables (see [.env.example](.env.example)):

| Variable | Default | |
|---|---|---|
| `OPENROUTER_API_KEY` | (none) | Required unless `TEAMBOT_OFFLINE_MODELS=1`. |
| `TEAMBOT_DEFAULT_MODEL` | `anthropic/claude-sonnet-5.5` | Model for new agents. |
| `TEAMBOT_UTILITY_MODEL` | `openai/gpt-6-luna` | Cheap model used to summarize long runs. |
| `TEAMBOT_REVIEWER_MODEL` | the utility model | Model that judges actions sent to it by `review` policy rules. |
| `TEAMBOT_USER_NAME` | `Owner` | Your name in a new workspace (change it later in **Settings → General**). |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | |
| `TEAMBOT_DATA_DIR` | `./data` | SQLite DB, master key, `shared/`, `skills/`, `memory/`. |
| `TEAMBOT_COMPUTER_IMAGE` | `ghcr.io/nastyrunner13/teambot-computer:<version>` | Image for agent computers (an agent can also have its own on its **Customize** page). The server downloads TeamBot's published image when it's missing. |
| `TEAMBOT_VERSION` | `latest` | Docker Compose only: the release to run, e.g. `0.1.0`. |
| `TEAMBOT_SANDBOX_RUNTIME` | (runc) | Set `runsc` to run computers under gVisor (Linux hosts). |
| `TEAMBOT_COMPUTER_MEMORY_MB` / `_CPUS` | `2048` / `2` | Per-agent limits. |
| `TEAMBOT_COMPUTER_IDLE_MINUTES` | `30` | Stop a computer nobody has used for this long (`0` keeps them running). |
| `TEAMBOT_MAX_STEPS_PER_RUN` | `40` | Model calls per run before the agent stops and asks. Saying "continue" picks up with everything it did so far. |
| `TEAMBOT_MAX_CONCURRENT_RUNS` | `4` | Agents working at the same time. |
| `TEAMBOT_COMPACT_AT_TOKENS` | `60000` | Transcript size at which a run's older steps are summarized by the utility model. |
| `TEAMBOT_MAX_AGENT_DEPTH` | `6` | Agent-to-agent hops allowed without a human. |
| `TEAMBOT_MAX_HANDOFFS_PER_RUN` | `4` | Teammates one run may hand work to (`ask_agent`, or @mentioning agents in a group chat). |
| `TEAMBOT_OFFLINE_MODELS` | (off) | `1` makes every agent answer with a canned echo, for trying the app without a key or cost. |
| `TEAMBOT_GENERATIVE_UI` | (on) | `0` stops agents from drawing interfaces they write themselves; published components still work. |
| `TEAMBOT_MASTER_KEY` | auto-generated | 32-byte base64 key for secrets (otherwise `data/master.key`). |
| `TEAMBOT_PUBLIC_URL` | (none) | The address people open TeamBot at when it isn't this machine, e.g. `https://teambot.example.com`. Used for connector sign-in callbacks and secure cookies, and needed to open TeamBot at a domain name while sign-in is off. |
| `TEAMBOT_MCP_CONFIG` | `mcp.json` | Where to read local MCP servers from. |
| `TEAMBOT_EGRESS_PORTS` | `18800-18999` | Ports for the per-agent egress proxies (agents with an internet allowlist). `TEAMBOT_EGRESS_BIND` / `TEAMBOT_EGRESS_HOST` set where the proxy listens and how computers reach it; the defaults work on the host and in Docker Compose. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | (off) | OTLP/HTTP endpoint for logs and traces. `OTEL_EXPORTER_OTLP_HEADERS` and `OTEL_SERVICE_NAME` work as usual. |

Budgets (per agent on its **Customize** page, and a workspace cap in **Settings**) are stored in the database, not in environment variables.

## Security model

Be clear-eyed about what TeamBot does and doesn't protect against. To report a vulnerability, see [SECURITY.md](SECURITY.md).

- **Sign-in is off until you turn it on.** A personal workspace has no login and binds to `127.0.0.1`: whoever can open the page acts as you. Before anyone else can reach it, turn on team sign-in in **Settings → Team** and put TeamBot behind HTTPS (a reverse proxy) with `TEAMBOT_PUBLIC_URL` set. Passwords are stored as scrypt hashes, sessions are HttpOnly SameSite cookies, invite links work once, repeated failed sign-ins are paused, and the server refuses changes that a browser says came from another site. The server warns at startup if it listens beyond this machine without sign-in.
- **Teammates share the agents.** Any member can give any agent work, and agents' work logs are visible to the whole team. Only direct messages between a person and others are private. Members can't change the policy, secrets, connectors, bridges, the workspace spending cap or the team.
- **The server controls Docker,** which makes it privileged on the host.
- **Per-agent isolation is a container boundary.** Agents can't see each other's disks or logins. For a stronger boundary on Linux, install gVisor and set `TEAMBOT_SANDBOX_RUNTIME=runsc`. Chromium runs with `--no-sandbox` *inside* the container.
- **Agents have open internet access unless you restrict them.** Give an agent an allowlist on its **Customize** page and its computer is firewalled so it can only connect through its own egress proxy, which lets through the listed domains and refuses the rest. Beyond that, the policy is your guardrail: it reliably catches clicks on buttons labelled Send, Pay, Delete and so on, and password fields, and the reviewer model looks at risky shell commands and team-memory changes, but neither can understand every action. Keep agents away from accounts where a mistake is expensive.
- **Connector and bridge tokens** (OAuth tokens, bot tokens, mailbox passwords, private calendar URLs) are stored as reserved secrets: encrypted like other secrets, never shown to agents and not usable in `{{secret:...}}`. Connector tools count as external actions, so by default every call asks you first.
- **Interfaces agents draw run sandboxed.** They render in frames without the app's origin (no cookies, no storage, no access to the page), whose content policy blocks network requests; scripts and styles may come only from three public CDNs. The server also refuses changes from such frames. Text a frame offers for your reply waits in the message box until you send it.
- **Untrusted content is tagged, not neutralised.** Tool output from outside the team is wrapped in `<untrusted_content>` and the model is told to treat it as data. That lowers the risk of prompt injection; it does not remove it. The policy and the reviewer are the backstop.
- **Webhooks** are protected by a per-routine secret token. TeamBot still listens on `127.0.0.1`, so an outside service needs a tunnel or proxy that you control to reach `/api/hooks/...`.
- **Setup scripts** are written by you and run with the agent's sudo rights on its own computer, outside the policy check.
- **Secrets** are AES-256-GCM encrypted with a key in `data/master.key` (keep it safe), and they never enter model context.

## Project layout

```
apps/server     Fastify API, runtime, policy, vault, Docker computers, MCP (TypeScript, run with tsx)
apps/web        React + Vite web app
packages/shared Types shared by server and web
computer/       The agent computer image and computerd (its tool API)
docs/           Guides, the project guide, the feature map / roadmap and research (start at docs/README.md)
```

## Tests

```bash
pnpm test                                                  # unit + runtime tests (scripted model, fake computer)
TEAMBOT_DOCKER_TESTS=1 pnpm --filter @teambot/server test  # plus an end-to-end run on a real agent computer
```

CI runs `pnpm typecheck`, `pnpm test` and `pnpm build` on every pull request and push to `main`, and builds both Docker images when their inputs change. Pushing a `v*` tag that matches `package.json` publishes a GitHub Release with the source and the built web app.

## Roadmap

What has changed so far is in the [changelog](CHANGELOG.md). For what's next, see [docs/FEATURE_MAP.md](docs/FEATURE_MAP.md). P0 and P1 are done; next is P2: agents talking to outside agents (A2A), agent identities, a plugin marketplace (skills, apps and agent templates) with vetting, SSO and finer roles.

## Contributing

Contributions are welcome! Please see [CONTRIBUTING.md](CONTRIBUTING.md) for local development setup, architectural invariants, coding conventions, and PR guidelines, and follow the [code of conduct](CODE_OF_CONDUCT.md). Questions and ideas go in [Discussions](https://github.com/NastyRunner13/teambot/discussions); security problems go through [private reporting](SECURITY.md), never public issues.

## License

[Apache-2.0](LICENSE)
