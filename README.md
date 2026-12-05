# AgentFlow AI

AgentFlow AI turns a plain-language automation request into an editable workflow, executes the steps in the background, and keeps a record of each run.

This repository implements the project's MVP: a Next.js dashboard and visual editor, an Express API, MongoDB-backed application data, in-process background execution, OpenRouter-powered planning and summarization, JWT authentication, and Google Gmail/Sheets actions.

## Requirements

- Node.js 20.9 or later and npm
- A MongoDB Atlas cluster (or another MongoDB deployment)
- An OpenRouter API key for AI generation and summarization
- Optional Google Cloud OAuth credentials for Gmail triggers/actions and Google Sheets actions
- Optional Slack and Discord incoming webhooks

## Run locally (Windows PowerShell)

Run these commands from the project root.

### 1. Configure environment variables

```powershell
Copy-Item .env.example .env
notepad .env
```

Set `JWT_SECRET` to a long, unique random string and `TOKEN_ENCRYPTION_KEY` to exactly 64 hexadecimal characters. For example, generate a 32-byte encryption key in PowerShell:

```powershell
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
-join ($bytes | ForEach-Object { $_.ToString("x2") })
```

Paste that output as `TOKEN_ENCRYPTION_KEY`. Change the example `JWT_SECRET` too. Keep `.env` private; it is excluded from Git.

Set `MONGODB_URI` to your MongoDB connection string. In MongoDB Atlas, create a database user and allow your current IP under **Network Access**. Replace the username, password, cluster host, and database placeholders in the example URI. URL-encode special characters in the password (for example, `@` becomes `%40`). Never commit or share the real URI.

If your Node.js DNS resolver cannot resolve the Atlas SRV record, set `MONGODB_DNS_SERVERS` to a comma-separated DNS server address list for your network. Leave it empty when the default resolver works.

If API startup reports `bad auth`, reset the database user's password in Atlas **Database Access**, update `MONGODB_URI`, URL-encode special characters, and restart the API. This is the database user password, not the password used to sign in to Atlas.

Add your OpenRouter key to `OPENROUTER_API_KEY` to enable workflow generation and AI summary steps. The selected model can be changed with `OPENROUTER_MODEL`.

### 2. Install dependencies

```powershell
npm install
```

### 3. Start the app and API

```powershell
npm run dev
```

The dashboard is at <http://localhost:3000>. The API is at <http://localhost:4000>; its health endpoint is <http://localhost:4000/health>. Keep this terminal open while using the app. `npm run dev` starts the Next.js frontend and Express API together.

Create an account in the browser. Use the dashboard's **New workflow** button to describe an automation, review and edit its generated steps, save it, and run it. You can also build a workflow manually. Manual triggers accept input text each time you run them.

> **Storage note:** User accounts, workflows, executions, and encrypted Google integration credentials are stored in MongoDB and persist across API restarts. Workflow jobs still run in an in-process queue, so queued/running jobs are not durable and may stop if the API restarts.

## Connect Google (optional)

To run Gmail triggers, Gmail actions, and Google Sheets actions:

1. In Google Cloud Console, create or select a project and enable the Gmail API and Google Sheets API.
2. Configure the OAuth consent screen. Add your account as a test user if the app remains in testing mode.
3. Create an OAuth client ID for a **Web application**.
4. Add `http://localhost:4000/api/integrations/google/callback` as an authorized redirect URI.
5. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. Restart `npm run dev`, sign in to AgentFlow, open **Integrations**, and select **Connect Google**.

The app requests permission to read and send Gmail and edit Google Sheets. OAuth tokens are encrypted at rest using `TOKEN_ENCRYPTION_KEY`. If Google was connected before Gmail triggers were added, disconnect and reconnect Google to grant the new read permission.

To connect Slack or Discord, create an incoming webhook in the target channel, open **Integrations** in AgentFlow, and paste the webhook URL into the matching card. The URL is encrypted in MongoDB. AgentFlow accepts only HTTPS webhook URLs on Slack/Discord's official webhook hosts. Add **Send Slack message** or **Send Discord message** to a workflow; leave its message blank to send the previous step's output.

To start a Gmail-triggered workflow, add **New Gmail message**, connect it to the next step, set an optional Gmail search query (defaults to `in:inbox`), save the workflow, and activate it from the dashboard. The API checks Gmail every 30 seconds; messages already present when you activate the workflow are not replayed. Each received message's sender, subject, date, and plain-text body becomes the workflow input.

For recurring work, add a **Scheduled trigger**, set **Run every (minutes)** from 1 to 10080, save the workflow, and activate it. The first run occurs after one full interval; missed intervals during downtime are skipped.

For branching, add a **Condition** node after a trigger or processing step. Select an operator and optional text to compare against the previous step's output, then connect both the **True** and **False** handles. Only the selected branch runs; tasks on the other branch are marked skipped.

## Team workspaces

Open **Team workspaces** in the dashboard and create a workspace. The owner can add members by the email address on their existing AgentFlow account; invitations are managed in-app and are not emailed. Share one of your workflows with a team from its workspace card. Team members can view, edit, run, and delete workflows shared with that team. The workflow owner can stop sharing it, team owners can remove members, and deleting a team returns shared workflows to their owners. Each workflow can be shared with one team at a time.

Integrations remain personal to each account. Manual runs use the running member's integrations; scheduled and Gmail-triggered runs use the workflow owner's integrations.

## Useful commands

```powershell
npm run typecheck
npm test --workspace @agentflow/api
npm run build
```

For production builds, provide the environment variables to the deployment environment, build with `npm run build`, then run the API (`npm run start --workspace @agentflow/api`) and frontend (`npm run start --workspace @agentflow/web`) as separate processes. Each API instance uses the configured MongoDB database.

## Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `NODE_ENV` | Runtime environment | `development` |
| `API_PORT` | Express API port | `4000` |
| `WEB_ORIGIN` | Allowed browser origin and OAuth return destination | `http://localhost:3000` |
| `MONGODB_URI` | MongoDB connection string | Required |
| `MONGODB_DNS_SERVERS` | Optional DNS server addresses for MongoDB SRV lookups | System default |
| `JWT_SECRET` | Signing key for 7-day access tokens | Required; minimum 32 characters |
| `TOKEN_ENCRYPTION_KEY` | AES-256-GCM key for integration credentials | Required; 64 hexadecimal characters |
| `OPENROUTER_API_KEY` | AI workflow generation and summarization | Optional until AI features are used |
| `OPENROUTER_MODEL` | OpenRouter model identifier | `google/gemini-2.0-flash-001` |
| `OPENROUTER_BASE_URL` | OpenRouter-compatible API base URL | `https://openrouter.ai/api/v1` |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID | Optional until Google is connected |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret | Optional until Google is connected |
| `GOOGLE_REDIRECT_URI` | Authorized Google callback URL | `http://localhost:4000/api/integrations/google/callback` |

If the browser app needs to call an API hosted elsewhere, create `apps/web/.env.local` and set `NEXT_PUBLIC_API_URL` to that API's base URL. It defaults to `http://localhost:4000`.

## Appearance

Use the theme button on the sign-in page, dashboard, or workflow editor to switch between dark and light mode. Your selection is saved in this browser and reused on your next visit.

## MVP scope and workflow steps

Supported workflow nodes are manual, Gmail-new-message, and recurring schedule triggers; condition branches; AI summarization; Gmail, Slack, and Discord messages; and Google Sheets append. Workflows are validated for one trigger, valid connections, reachability, branch handles, and cycles before they can be saved or executed. Runs use an in-process queue, retry up to three times on failure, and persist per-step status and output in MongoDB. Gmail history and schedule cursors are stored in MongoDB to avoid replaying messages or schedule intervals after an API restart.

Gmail and Sheets calls require the corresponding connected Google account and valid step configuration. Slack and Discord actions require their configured incoming webhooks. AI features require an OpenRouter key. Team workspaces support existing registered accounts and shared workflows; email invitations and advanced multi-condition logic are not included.

## API overview

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`
- `GET|POST /api/workflows`, `GET|PUT|DELETE /api/workflows/:id`
- `GET|POST /api/teams`, `POST /api/teams/:id/members`, `DELETE /api/teams/:id/members/:memberId`, `DELETE /api/teams/:id`
- `PUT /api/workflows/:id/team` to share a workflow with a team or stop sharing it
- `POST /api/ai/generate-workflow`
- `POST /api/workflows/:id/execute`
- `GET /api/executions`, `GET /api/executions/:id`, `POST /api/executions/:id/retry`
- `GET /api/integrations`, `GET /api/integrations/google/connect`, `DELETE /api/integrations/google`
