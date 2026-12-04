# Quo Web

Quo in the browser. **Local by default, cloud when you choose.**

- **Free, no account:** local models run in the browser (wllama: llama.cpp → WebAssembly, WebGPU or multi-threaded CPU). Unlimited, offline, nothing leaves the device.
- **Quo Pro (subscription):** monthly credits for cloud models (frontier + open), plus Pro features.
- **Credit packs:** one-off top-ups.

Separate from the mobile app's Premium (no shared entitlement).

## Develop

```bash
npm install
npm run dev         # app + API on http://localhost:5173 (embedded database, simulated services)
npm run typecheck   # app and server
npm test
npm run build       # dist/, also used by the desktop app
```

## Hosting

The app is static (`dist/`) and must be served with cross-origin isolation headers; the API in `server/` is plain Web `Request → Response` handlers (`server/routes.ts`), so the same code runs everywhere:

| Where | Entry point |
|---|---|
| Dev server | `vite.config.ts` (via `server/node.ts`) |
| Vercel (now) | `api/index.ts`, with `vercel.json` rewriting `/api/*` to it |
| Your own server | `npm run build && npm start` (`server/serve.ts`: app + API on `HOST`:`PORT`, default every interface, 3000) |
| A static host with no API (a Hugging Face Space, say) | `npm run build:standalone` → `dist-standalone/` (`src/standalone.ts`): offline models and your own API keys work; cloud models, sign-in, Quo Sync and pictures say they're in the full app, and Quo's server is never called. Serve it with the same cross-origin isolation headers for multi-threaded models |

**Environment** (`server/env.ts`):

| Variable | Needed | What it does |
|---|---|---|
| `QUO_ENV=production` | production | Real services only; nothing simulated |
| `DATABASE_URL` | production | Postgres (Neon on Vercel today) |
| `SESSION_SECRET` | production | Signs session cookies; long random string |
| `APP_URL` | production | Public URL, e.g. `https://app.quo.computer` |
| `OPENROUTER_API_KEY` | for cloud models | Without it, cloud models are hidden |
| `RESEND_API_KEY`, `EMAIL_FROM` | for sign-in | Emails sign-in codes; needs a verified sending domain. Without it, sign-in, paid models and Quo Sync answer `setup_required` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*` (one per product, incl. `STRIPE_PRICE_SYNC_YEARLY`) | for purchases | Stripe Managed Payments as merchant of record (a `sk_test_` key takes test cards); its webhook is `/api/stripe/webhook`. Without a key, purchases answer `setup_required` |
| `STRIPE_TEST_EMAILS` | no | With a test key in production, only these accounts (comma-separated) may buy, with test cards; everyone else sees purchases as not open yet |
| `SYNC_LIMIT_MB` | optional | Most encrypted data one account may keep (default 250) |
| `CRON_SECRET` | for Quo Sync clean-up | Lets Vercel Cron call `/api/cron/sync-cleanup` (daily, see `vercel.json`); without it that route doesn't exist and nothing is ever cleaned up. The standalone server runs the clean-up on a timer instead |
| `DEFAULT_CLOUD_MODEL`, `FREE_DAILY_MESSAGES`, `FREE_DAILY_MESSAGES_PER_IP` | optional | Free tier (defaults: GPT-6 Luna, 20 per device, 60 per IP, per day) |
| `OPEN_FREE_MODEL` | optional | The free model where the default's maker doesn't serve (`server/regions.ts`; default: Qwen4 35B) |
| `FREE_DAILY_BUDGET_CENTS` | optional | What the whole free tier (free model, its Code mode and searches, free images) may cost in a day, for everyone together (default 500, $5; 0 for no limit). Past it, free use pauses until midnight UTC with its own message (`free_budget`); paid use and offline models carry on |
| `FREE_DAILY_SEARCHES`, `FREE_DAILY_SEARCHES_PER_IP` | optional | Web searches that come with the free model (defaults: 3 per device, 10 per IP, per day; each costs about $0.007 plus the results as tokens) |

The server reports what's switched on in `/api/me` (`features`). Services that aren't set up yet **stay visible** in the app and answer `503 setup_required` with a plain message when used (sign-in, paid models, purchases, Quo Sync), so the app shows "coming soon" instead of hiding them; set the variables and they just work. The database schema is created automatically on first use.

**Vercel (the old address):** project `quoai-app` in London (`lhr1`), with the Neon integration providing `DATABASE_URL`. It keeps running for apps that have `quoai-app.vercel.app` built in (desktop 1.5.0, the Android app). Vercel won't give back variables marked sensitive, so another host's settings can't be pulled from it.

**Moving to your own host and domain:**
1. Run `npm run build && npm start` behind a reverse proxy with TLS. The server counts free use by the first `X-Forwarded-For` address, so the proxy must set that header itself and drop the visitor's.
2. Keep Neon (it's plain Postgres and works from anywhere), or move the data with `pg_dump` / `pg_restore`.
3. Set the variables above, with `APP_URL` on the new domain.
4. Point the clients at the new address: `WEB_APP_URL` in `src/platform.ts`, `API_ORIGIN` in `apps/desktop/src/protocol.js`, and `LINKS.webapp` in `website/assets/site.js`.

**Quo's own server** is a Windows machine with Apache, behind Cloudflare; the scripts that set it up and deploy to it are kept outside the repository. What the code does for any host behind a proxy:
- `server/serve.ts` serves the app and the API on `HOST`:`PORT`. Set `HOST=127.0.0.1` when only a proxy on the same machine should reach it. Paths the app doesn't have answer 404 (the app still opens there).
- Reloads without dropping a request: with `QUO_RELOAD_FILE` (and `QUO_RELOAD_ACK`) set, `serve.ts` runs a small supervisor (`server/reload.ts`) that holds the port and runs the server in a worker. Writing a new token to the reload file starts a worker with the code on disk; once it listens, the token is written to the acknowledgement file and the old worker finishes its requests (up to 120 s) and exits. A new worker that fails to start leaves the old one serving. Stopping the process drains the same way.
- The free tier counts the first `X-Forwarded-For` address, so the proxy must set it and drop the visitor's own (behind Cloudflare: take it from `CF-Connecting-IP`, trusting Cloudflare's addresses only).
- Proxies close silent requests (Cloudflare at 100 s), so chat streams send a keep-alive comment every 20 s and both image attempts fit in 90 s.
- Figures: `node --env-file=<settings> --import tsx scripts/stats.ts [days]` prints the free tier's cost per person a day, paid use, sales, how much of Pro's allowance and the trial is used, and accounts (`server/stats.ts`, from the daily totals in `server/costs.ts` and the account tables; nothing names a person).

## Local models

| Concern | Approach |
|---|---|
| Engine | wllama v3: same GGUF files as mobile, WebGPU on Chrome/Edge (needs JSPI), CPU elsewhere. Firefox is CPU-only unless JSPI is enabled. |
| Download | Own resumable downloader (`src/storage/download.worker.ts`): HTTP Range resume from bytes on disk, infinite capped-backoff retry while offline, exact-size + GGUF-magic verification, one tab per model via Web Locks, auto-resume on next visit. |
| Storage | OPFS (`models/<id>/`): not cleared by "clear cached images and files". `navigator.storage.persist()` requested on first download so the browser won't evict it. |
| Survives "clear site data" | Chromium: optional "keep models in a folder on this computer" (File System Access API) — not built yet. Other browsers: re-download or import from file. |
| Safari | Install to Dock/Home Screen (PWA) to escape the 7-day storage cap. |
| Size limit | wllama 4's main build (JSPI and relaxed SIMD: current Chrome and Edge) and its compatibility build (Safari, older browsers; hosted by the app, `src/engine/compat.ts`) read model files in pieces, so files of 2 GiB or more load (Gemma 4 E2B, 2.6 GB). Only Firefox without JSPI runs the main build with the whole file in its 4 GB of memory, so such models aren't offered there (`src/engine/wasm.ts`). The desktop app has no such limit. |
| Desktop app | `window.quoDesktop.engine` (see `src/native.ts`) switches the app to llama.cpp running natively: a larger catalog (Qwen3.5 4B and 9B, Qwen3.8 27B, Gemma 4 up to 26B A4B, Llama 3.2, Phi-4 mini) with image input, real GPU memory for recommendations, and models you already have from LM Studio or Ollama. Same `InferenceEngine` interface (`src/engine/`), so the chat code doesn't know the difference. See `apps/desktop/README.md`. |
| Images | Ask any cloud or own-key model for a picture (or `/image …` with any model): it writes the prompt, Quo's server makes the image through OpenRouter (FLUX 3 Klein; Gemini 3.1 Flash Lite Image to change one), and it shows under the reply with its prompt and a save button. A few free a day (`FREE_DAILY_IMAGES`), then credits. Kept on the device, never synced. |
| Files | Paperclip or drag and drop: PDFs (pdf.js, loaded only when used) and text files are read to text in `<document>` tags; photos are shrunk to 1024 px JPEGs for models that read images. To an offline model they stay on the device; to a cloud model or one reached with the person's own key (Claude Agent too) they go with the message (`shared/content.ts`: images as data addresses only, the newest 4 per request, only to models that read images; the server checks each). Never synced. |
| Voice | Mic button: Whisper (base, multilingual) via Transformers.js in a worker on the processor, about 8x faster than real time. ~80 MB downloaded on first use and cached. Its WebAssembly runtime ships with the app (not a CDN). Read aloud uses the system's built-in voices. |
| Offline | Service worker caches the app shell (not built yet); models already local. |
| Phones | Too memory-limited in mobile browsers; point to the native apps. |


### Recommended settings for each offline model (checked 19 Oct 2026)

Sampling follows each maker's own model card; the catalog (`src/catalog.ts`) holds the numbers and `src/engine/tuning.ts` applies them. Memory is the cost of one token of window (16-bit cache, from the model's architecture; Qwen3.5 only caches its full-attention layers). Windows are what fits a typical computer, held back further where memory is short (the window may take about 12% of the memory the model runs in, never under 8,192 tokens); in the desktop app a window that would be held back is stored in 8 bits instead, which fits about twice as many tokens (`windowFor` in `src/engine/tuning.ts`). The models themselves are tuned for far more: 262,144 tokens (Qwen3.5) and 131,072 (Gemma 4, Llama 3.2, Phi-4 mini); Qwen advises 128K or more to keep its thinking at full strength, which no ordinary computer can hold, so longer chats are summarised.

| Model | Window here | Memory per token | Without thinking (temp / top_p / top_k / presence) | With thinking | Source |
|---|---|---|---|---|---|
| Qwen3.5 4B, 9B | 32,768 | 36 KB | 0.7 / 0.8 / 20 / 1.5 | 1.0 / 0.95 / 20 / 1.5 | Qwen model card |
| Qwen3.8 27B | 32,768 | 68 KB | 0.7 / 0.8 / 20 / 1.5 | 1.0 / 0.95 / 20 / 0 | Qwen model card |
| Gemma 4 E2B (8,192 in the browser), 12B, 26B A4B | 32,768 | 8 KB, 16 KB, 20 KB | 1.0 / 0.95 / 64 | the same | Gemma model card |
| Llama 3.2 3B | 16,384 | 112 KB | 0.6 / 0.9 / 40 / min_p 0.05 | not a thinking model | Meta's generation config |
| Phi-4 mini | 16,384 | 128 KB | 0.3 / 0.95 / 40 / min_p 0.05 | not a thinking model | no vendor advice; Microsoft's examples use 0 |

- **Taken out of the desktop app:** Qwen3.5 0.8B and 2B (too small: they answer factual questions confidently and wrongly). Qwen3.5 4B is now the desktop default. The browser build still has them, with Qwen's text set for the small ones (1.0 / 1.0 / 20, presence 2.0; thinking 1.0 / 0.95 / 20 / 1.5), because nothing larger runs there. Someone who downloaded them in the desktop app is offered removal of the files in Models & storage.
- **Output length:** 4,096 tokens, or, with thinking on, as much as half the window up to 16,384, because the thinking comes out of the same budget (a reply could otherwise run out before its answer began).
- **Code mode** loads a 32,768 window (held back like any other) and uses its own careful sampling for tool calls: temperature at most 0.4, no repetition penalties (they damage code and JSON), thinking off.
- **Qwen's own coding advice** (thinking, precise tasks: 0.6 / 0.95 / 20 / presence 0) is not used: the agent runs with thinking off to keep each step quick.
- **Cloud models** are not tuned here: the provider's own defaults apply, and Thinking is described per model (`shared/thinking.ts`).
- When a model is added or updated, read its card for the recommended sampling and its `config.json` for `num_hidden_layers`, `num_key_value_heads` and `head_dim` (memory per token = full-attention layers × 2 × KV heads × head dim × 2 bytes).

## Cloud models and credits

Optional, and never chosen for the user (see below).

- **Credits** are Quo's own unit, so a provider's price change never changes what users bought. Each cloud model has a rate in credits per 1M input and output tokens (reasoning tokens bill as output); the app shows "≈ N messages left" from the user's own recent average, never raw tokens.
- **Free tier:** a daily allowance of messages on the default cloud model, counted per account or device and per IP address (`server/freeTier.ts`).
- **Guardrails:** credits are reserved before each request (at the maximum output) and settled after, so balances never go negative; rates can change without a release; history sent to cloud models is compacted to cap input cost per message.
- **Providers:** routed through Quo's API (`server/`), which counts tokens and stores no message content; zero-data-retention providers only.
- **Payments:** Stripe Managed Payments as merchant of record (handles VAT and sales tax); checkout is Stripe's own page.

## Code mode (the coding agent)

`POST /api/chat` with `agent: { tools, project, platform, instructions? }` is one step of a coding agent: the conversation so far, including the tools the model called and what they returned. The server adds the system prompt and the tool list (`shared/agentTools.ts`: the safety rules live there, so the app can't drop them), checks the conversation's shape strictly (user, assistant with tool calls, and tool results that answer a call; never a system message), only allows paid models marked `agent: true` in the catalog, and streams the reply as text plus one `tool_calls` event before `done`. Each step is billed like a message. The tools run in the desktop app (`apps/desktop/src/agent`); the loop, which calls this endpoint and the tools in turn, is `src/agent/loop.ts`. Without an OpenRouter key the sandbox stand-in plays a scripted agent (looks at the folder; "create a file" writes one; "run" runs `echo`), so the whole loop works locally. `instructions` is the project's own `AGENTS.md` or `CLAUDE.md` as the desktop app read it (`{ file, text }`; anything of another shape is dropped, and the text can't close its own fence): it goes into the prompt after the rules, as notes that can't change them. With only reading tools the prompt becomes the plan-mode prompt. Design and safety rules: `apps/desktop/README.md` → Code mode.

## Your own API keys (`src/providers/`)

Models reached with the user's own key (OpenRouter, Anthropic, OpenAI, Google, xAI, DeepSeek, Mistral, Groq, or a server they add), with no Quo account and nothing through Quo's server. Two wire formats cover them all: `openai.ts` (chat completions, which most providers copy) and `anthropic.ts` (messages, with prompt caching marked). Each adapter turns the app's OpenAI-style conversation, tool calls included, into the provider's request and its event stream back into text, reasoning, tool calls and token usage.

`transport.ts` is how a request leaves: through the desktop app's main process, which holds the key (`apps/desktop/src/providers`), or straight from the browser with the key in that browser's storage (`browserKeys.ts`, never synced; a custom server must allow CORS). `accounts.ts` is the one view of what is connected, `ownModels.ts` the models picked (kept on this device), `listing.ts` asks a provider for its models, `connect.ts` saves a key and takes it out again if the provider refuses it.

Code mode with these models uses the same tools and prompt as Quo's cloud models (`shared/agentTools.ts` and `shared/prompts.ts`, also used by the server), with the request made by `src/agent/own.ts`. A custom server's models start with Code off, since not every model can call tools. `codeSettings.ts` (Models & storage → Code) can only make Code mode stricter or choose how it starts.

**Offline models** (`src/agent/local.ts`, `capability.ts`, `support.ts`): the native engine is an OpenAI-style server, so it uses the same adapter (`engine/localTransport.ts` posts to `/engine/v1`). The model is loaded with a 32k window for Code mode, sampling is careful (low temperature, no repetition penalties, thinking off), the conversation is cut to fit, and the desktop session is compact. `capability.ts` rates models (`agent` in the catalog) and keeps the user's on/off choices; `support.ts` says whether Code mode is offered for the current model and whether to ask first.

A new provider in either format is one line in `registry.ts` and one in the desktop `registry.js` (a test compares them); set `usage` to whether it accepts `stream_options`.

## Web search and the connection

`web/support.ts` says whether a chat can search and how: *tools* (the desktop app runs `web_search` and `fetch_url`: the user's own key, offline models, and Quo's models in Code mode) or *native* (OpenRouter's `openrouter:web_search` server tool and Anthropic's search tool, which is what works in a browser, and what Quo's own chat models use through the server). Either way the model decides when to search: there is no switch in the chat, only the settings (`web/settings.ts`: allowed for online models, off for offline ones, because an offline chat with tools would lose photos, documents and thinking and stop being offline). `chat/replies.ts` `replyWithWeb` is a chat with those tools and no project, using the Code mode loop. For Quo's chat models `server/webSearch.ts` offers the server tool with a fixed engine (Exa, $0.007 a search and the results as tokens) and a cap (`max_uses`): one search a reply on the free model, from a small daily allowance of its own (counted like the free messages, under other hashed keys; held for the reply and given back if the model didn't search), and up to three on credits (held in the reservation, settled at what OpenRouter reports in `usage.server_tool_use.web_search_requests`). `done` says `web: "searched"`, `"not_needed"` or `"limit"`. What the chat shows: each search as a step while it runs ("Searching the web for …", from `event: search` on the server, OpenRouter's `reasoning.server_tool_call` records, Anthropic's `server_tool_use` blocks; `chat/searchSteps.ts`), then a Sources row under the reply (`ui/chat/Sources.tsx`): OpenRouter's `url_citation` annotations, Anthropic's results and citations, and for the desktop's own tools the pages read and results the reply links to (`pickSources`). `shared/webSources.ts` reads them all and treats them as untrusted: http(s) only, no credentials in the address, deduplicated, short titles, ten at most, drawn as text; no site icons are fetched. Sources stay on the device (not synced).

`net/status.ts` knows whether the internet is reachable (the browser's flag, then a request to Quo's own address after a failure, retried while offline; nothing else is contacted). While offline web search is off and an Offline pill shows. `net/fallback.ts` moves a chat to the offline model when a cloud model can't be used (no internet, free messages or credits gone, a refused key), as the user chose in Models & storage → Web: switch (with Undo, and the message runs again there), ask, or nothing. It only ever moves toward the offline model; when the connection returns it offers to go back.

## Context

`context/usage.ts` works out how full the model's memory is: the rules and tools that always go first plus the conversation, against the window Quo actually loads or sends (`contextWindow`), counted by the provider after a reply when it reports usage and estimated (3.5 characters a token) otherwise; the agent loop reports it live (`onContext`). `chat/summary.ts` is the other half: the model writes notes on the conversation (`summarize`), saved as a message with `summary: true` (kept on this device), and from then on `modelMessages` sends the notes in front of the first message after them instead of everything before. The messages stay on screen and in the saved chat. It runs by itself from 85% full unless turned off (`context/settings.ts`). `ui/chat/useMentions.ts` is the `@` file picker in Code mode: it only writes the path into the message, and the prompt says `@path` means "read that file first".

## Look and commands

The look is a set of colour roles per appearance in `styles/appearances.ts` (`npm run tokens` writes `styles/tokens.css`; `src/__tests__/appearances.test.ts` checks contrast and that no other stylesheet writes a colour), chosen by `theme.ts` from a mode and three switches (Black, High contrast, E-ink), each automatic until changed. Surfaces are solid; type is Atkinson Hyperlegible Next and Mono, bundled in `styles/fonts/`. `styles/motion.css` is the interface's motion (a short rise); `styles/dither.css` is the model's: what it makes dissolves in through a 2px dither and its work in progress sweeps, in indigo on the device and sky in the cloud (`ui/fresh.ts` times the newest words of a reply). All of it stops for reduced motion and in E-ink. `ui/chat/Where.tsx` shows where each reply ran, and marks the place a chat moves to the cloud or a provider and back. `chat/commands.ts` and `ui/chat/useCommands.ts` are the slash commands: the list is built from the chat's state, so only commands that apply are offered. `ui/AgentSteps.tsx` folds long runs of steps; `ui/Markdown.tsx` gives code blocks their header and copy button.

## Getting Quo onto the computer

Quo Web is the fastest way in; the install prompt and desktop app keep people coming back.

- **Install prompt** (`src/install.ts`, `ui/InstallNudge.tsx`): Chromium's `beforeinstallprompt` is captured at startup. Once Quo has answered on this computer, a one-time card offers **Install Quo** (Chrome / Edge) or the **desktop app** for this OS (other browsers, or no graphics card). "Not now" rests it for 14 days; after two, it never returns. The manifest has screenshots and a description, so Chrome shows its richer install dialog.
- **Get the app** (`ui/GetAppSheet.tsx`, sidebar): install from this browser, desktop app (direct download from the latest GitHub release), phone apps.
- **Desktop app** (`apps/desktop/`): Electron serves this build with its own Chromium, so WebGPU, JSPI and cross-origin isolation are always available. It sets `window.quoDesktop`; Quo Web then hides install/desktop prompts, says "on your computer" instead of "in your browser", and opens checkout in the system browser.
- **Offline first**: Quo Web never picks a cloud model by itself. During the first download it offers "Chat in the cloud while you wait" as an explicit choice and switches to the offline model when it's ready (`quo.cloudUntilOffline`).

## Quo Sync

End-to-end encrypted sync of chats and memories between a user's devices (Quo Web, the desktop app and the Android app). The server stores only ciphertext; the key is made from a recovery key that the user holds. The design, crypto format, protocol, limits and retention are in [SYNC.md](SYNC.md). It's part of Quo Pro, or a Sync-only plan (`sync_yearly`), and needs sign-in, so until those are set up it answers `setup_required`. The Android app signs in with a bearer token (`auth/verify` with `client: "app"`) and shares the sync engine with this app: see "One engine, two apps" in SYNC.md. `npm run test:interop` runs the phone's sync code against this server's (it needs `apps/mobile`'s dependencies installed). Users can delete their account with `POST /api/account/delete`.

## Privacy

- Local chats never leave the device. Cloud chats go through Quo's server to the provider, which counts tokens and stores no content; zero-data-retention providers only; first use of a cloud model shows that the message leaves the device.
- Privacy policy, terms (credits, expiry, refunds) and data-processing agreements updated before Pro launches.

## Build order

1. **Local core** (in progress): catalog, resumable downloads, OPFS storage, engine, chat. ✔ first version.
2. **Local polish:** chats saved in IndexedDB, markdown rendering, offline app shell (PWA, install prompt), device check and model recommendation, "keep models in a folder" (Chromium), split hosting for > 2 GiB models, export/import.
3. **Deploy** ✔ Live at https://app.quo.computer with the API and a Neon database, on Quo's own server (see Hosting).
4. **Accounts and billing:** passwordless sign-in, Stripe subscriptions + packs, credit ledger.
5. **Cloud models:** gateway proxy (OpenRouter + direct providers where cheaper), metering, model picker with "Cloud" labelling, trial credits.
6. **Done:** local documents, images (desktop) and voice input; end-to-end encrypted sync (needs sign-in and purchases switched on).
7. **Later:** sync on the phone apps (the format in SYNC.md is meant for it), memories, attachments in sync.
