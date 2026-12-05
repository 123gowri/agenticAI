# Deploy AgentFlow AI

This guide deploys the API to Render and the Next.js frontend to Vercel. The app uses MongoDB Atlas for persistent data.

## Project layout and commands

- The repository root is an npm workspace with a root `package-lock.json`.
- Backend/API: `apps/api`
  - Build: `npm run build --workspace @agentflow/api`
  - Start: `npm run start --workspace @agentflow/api`
- Frontend: `apps/web`
  - Build: `npm run build` from `apps/web`
  - Start locally/self-hosted: `npm run start` from `apps/web` (Vercel runs the Next.js app for you)
- The frontend reads `NEXT_PUBLIC_API_URL` in `apps/web/src/lib/api.ts`.
- The API reads and validates its settings in `apps/api/src/config.ts`; CORS allows the exact origin in `WEB_ORIGIN`.
- On Render, the API uses Render's `PORT` when `API_PORT` is not set and binds to `0.0.0.0`.

## Before you push

1. Open PowerShell in the project root. This project is already initialized on `main` and tracks `origin/main`.
2. Confirm `.env` is ignored and `.env.example` is not:

   ```powershell
   git check-ignore -v .env
   git check-ignore -q .env.example
   if ($LASTEXITCODE -eq 0) { throw ".env.example must remain trackable." }
   ```

   `.env` should show the matching ignore rule; `.env.example` should not be ignored. Do not stage or push `.env`, `.env.local`, OAuth credentials, database connection strings, or API keys. The project source was scanned for common hardcoded credential formats; no high-confidence credential literals were found. If a secret has ever been committed, removing it from the latest commit is not enough: rotate it.
3. Review, commit, and push changes:

   ```powershell
   git add .
   git status --short
   git diff --cached --name-only
   git commit -m "Prepare AgentFlow AI for deployment"
   git push origin main
   ```

   Review the staged filenames before committing; no real environment or credential files should appear. If Git reports there is nothing to commit, continue with `git push origin main`. If setting up a different/new clone, create a private GitHub repository, run `git init`, add the GitHub URL with `git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPOSITORY.git`, then push with `git push -u origin main`. If `origin` already exists, update it with `git remote set-url origin ...` instead.

## 1. Deploy the API on Render

1. In Render, choose **New → Web Service**, connect GitHub, and select the repository and `main` branch.
2. Configure the service:

   | Setting | Value |
   | --- | --- |
   | Runtime | Node |
   | Root Directory | Leave blank (repository root) |
   | Build Command | `npm ci && npm run build --workspace @agentflow/api` |
   | Start Command | `npm run start --workspace @agentflow/api` |
   | Health Check Path | `/health` |

   Set Render's `NODE_VERSION` to `22.22.0` (or another tested supported release at least 20.9). `NODE_VERSION` selects Render's Node runtime; it is not read by the application. The API listens on Render's assigned `PORT` and binds to `0.0.0.0`.
3. Add these environment variables in **Render → Environment**. Enter secret values directly in Render; never put production values in Git.

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `WEB_ORIGIN` | Your Vercel production URL, e.g. `https://your-project.vercel.app` (no trailing slash) |
   | `MONGODB_URI` | MongoDB Atlas connection string for the production database |
   | `JWT_SECRET` | New, unique random secret of at least 32 characters |
   | `TOKEN_ENCRYPTION_KEY` | 64 hexadecimal characters (32 random bytes); keep this stable after connecting integrations |
   | `OPENROUTER_API_KEY` | OpenRouter key (needed for AI workflow generation and summarization) |
   | `OPENROUTER_MODEL` | Optional; defaults to `google/gemini-2.0-flash-001` |
   | `OPENROUTER_BASE_URL` | Optional; defaults to `https://openrouter.ai/api/v1` |
   | `GOOGLE_CLIENT_ID` | Optional; needed for Google integrations |
   | `GOOGLE_CLIENT_SECRET` | Optional; needed for Google integrations |
   | `GOOGLE_REDIRECT_URI` | `https://YOUR-RENDER-SERVICE.onrender.com/api/integrations/google/callback` |
   | `MONGODB_DNS_SERVERS` | Optional; leave unset unless your network requires a DNS override |

   Do not set `API_PORT`; Render provides `PORT`. `API_PORT` remains the local development override.

   Generate secrets locally in PowerShell instead of sharing them in chat or source code:

   ```powershell
   # JWT_SECRET: random 48-byte hex string
   $bytes = New-Object byte[] 48
   [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   -join ($bytes | ForEach-Object { $_.ToString("x2") })

   # TOKEN_ENCRYPTION_KEY: random 32-byte hex string
   $bytes = New-Object byte[] 32
   [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   -join ($bytes | ForEach-Object { $_.ToString("x2") })
   ```

4. Before deploying, update MongoDB Atlas **Network Access** to allow connections from Render. Prefer allowlisting the outbound IP ranges shown for your Render service. Avoid `0.0.0.0/0` for a production database.
5. Create the service and wait for the deploy to finish. Copy its public URL, then open `https://YOUR-RENDER-SERVICE.onrender.com/health`. It should return:

   ```json
   { "status": "ok", "database": "connected" }
   ```

   If it does not, check the Render logs and confirm the environment variables and Atlas network access.

## 2. Deploy the frontend on Vercel

1. In Vercel, choose **Add New → Project**, import the same GitHub repository, and configure:

   | Setting | Value |
   | --- | --- |
   | Framework Preset | Next.js |
   | Root Directory | `apps/web` |
   | Build Command | `npm run build` (default) |
   | Install Command | Default automatic install for the npm workspace |

   Keep the root `package.json` and `package-lock.json` in the repository; Vercel uses these to install the npm workspace dependencies.
2. Add this environment variable for the **Production** environment:

   | Variable | Value |
   | --- | --- |
   | `NEXT_PUBLIC_API_URL` | `https://YOUR-RENDER-SERVICE.onrender.com` (no trailing slash and no `/api`) |

   This value is embedded in the frontend at build time. Redeploy after changing it.
3. Deploy and copy the Vercel production URL, e.g. `https://your-project.vercel.app`.

## 3. Connect the deployed services

1. In Render, set `WEB_ORIGIN` to the exact Vercel production URL (scheme included, no trailing slash), save it, and redeploy/restart the API.
2. If using Google integrations, in Google Cloud Console add the Render callback URL from `GOOGLE_REDIRECT_URI` to the OAuth client's **Authorized redirect URIs**. Keep the local callback too if you still develop locally. Confirm `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set in Render, then reconnect Google in AgentFlow.
3. Test the Vercel site: register or sign in, create a workflow, and confirm the dashboard loads data from the Render API. Test AI generation, Gmail/Sheets, Slack, and Discord only after configuring their respective production credentials.

## Operational notes

- Keep the API to **one Render instance**. Gmail and schedule polling plus the workflow queue run in-process; multiple API instances can process the same trigger more than once.
- Use an always-on Render instance for dependable Gmail polling and scheduled workflows. Free services can sleep, so triggers and queued/running jobs are not guaranteed to run on time. Missed schedule intervals are skipped.
- Keep the same `TOKEN_ENCRYPTION_KEY` across deployments. Changing it makes previously stored integration credentials unreadable.
- MongoDB data persists independently of Render deploys. Workflow jobs in the in-process queue are not durable and can be lost when the API restarts.
- Vercel preview URLs are different origins and are not allowed by the production API's exact `WEB_ORIGIN` setting. Test with the production domain, or configure a separate staging API and matching staging origin.
- If database credentials have been exposed, rotate the MongoDB database user's password before going live and update `MONGODB_URI` in Render.
- For future code updates, commit and push to the connected Git branch; Render and Vercel can deploy automatically.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Render deploy fails during startup | Confirm `MONGODB_URI`, `JWT_SECRET` (32+ characters), and `TOKEN_ENCRYPTION_KEY` (64 hex characters) are set. |
| Render `/health` returns 503 | Check MongoDB Atlas credentials, database user permissions, and Atlas Network Access for Render. |
| Frontend loads but API requests fail | Confirm `NEXT_PUBLIC_API_URL` is the Render base URL and `WEB_ORIGIN` exactly matches the Vercel production origin. Redeploy after either change. |
| Google OAuth returns a redirect error | The Google Cloud authorized redirect URI must exactly match `GOOGLE_REDIRECT_URI`. |
| AI workflow generation fails | Add a valid `OPENROUTER_API_KEY` to Render and redeploy/restart the API. |

## Official platform guides

- [Render web services](https://render.com/docs/web-services)
- [Vercel monorepos](https://vercel.com/docs/monorepos)
- [Next.js on Vercel](https://vercel.com/docs/frameworks/full-stack/nextjs)
