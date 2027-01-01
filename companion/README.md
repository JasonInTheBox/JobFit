# JobFit Local Companion Gateway (Optional)

The **JobFit Local Companion Gateway** is an optional, zero-dependency Node.js (>= 22) localhost service that keeps your long-lived cloud AI API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`) **outside the browser extension** in local process environment variables.

## Why use the Local Companion instead of Direct Browser BYOK?

Major AI providers discourage storing long-lived API keys inside browser environments. With the Local Companion:

- Your cloud API key never enters Chrome storage or IndexedDB.
- The extension authenticates to `http://127.0.0.1:43117` using a dedicated local bearer token.
- The server binds strictly to `127.0.0.1`, enforces exact `Host` and `Origin: chrome-extension://<your-extension-id>` checks, verifies the bearer token with constant-time comparison, exposes only 5 narrow JobFit endpoints (`/v1/health`, `/v1/extract-requirements`, `/v1/evaluate-requirements`, `/v1/classify-fields`, `/v1/draft-answer`), and never logs prompts, resumes, or credentials.

## Quick Start

1. Find your unpacked JobFit extension ID in `chrome://extensions` (32 lowercase letters `a-p`).
2. Generate a random 32+ character bearer token (for example in PowerShell or Node):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   ```
3. Start the companion server (PowerShell example with Gemini):
   ```powershell
   $env:JOBFIT_EXTENSION_ID = "<your-32-char-extension-id>"
   $env:JOBFIT_COMPANION_TOKEN = "<your-generated-token>"
   $env:JOBFIT_UPSTREAM_PROVIDER = "gemini"   # "gemini", "openai", or "anthropic"
   $env:GEMINI_API_KEY = "<your-gemini-key>"  # or OPENAI_API_KEY / ANTHROPIC_API_KEY
   node companion/server.mjs
   ```
4. In JobFit **Options → AI Providers**:
   - Select **Local Companion Gateway (Recommended BYOK)**.
   - Keep Endpoint URL as `http://127.0.0.1:43117`.
   - Paste your `JOBFIT_COMPANION_TOKEN` into the credential field and save it to your encrypted vault.
   - Click **Grant Endpoint Permission** and **Test Connection**.
