# ترجمة مباشرة — Live Arabic Translation PWA

A mobile-first, RTL Arabic PWA that turns live Bible teaching spoken in **English, German, Hebrew or French** into **Arabic captions and Arabic speech** in near real time. The speaker opens `/host`; listeners scan a QR code or enter a 6-character room code at `/join?room=CODE` — no app install and no account required.

> **Status:** published. Web app (GitHub Pages): https://osamasla.github.io/live-arabic-bible-pwa/ ; relay (Cloud Run, `us-central1`): https://assembly-relay-647392481764.us-central1.run.app . Firebase is not configured (Firestore mirror disabled); the Pages workflow supplies `VITE_API_URL` automatically.

## Demo

The walkthrough below was captured from the local relay in `PROVIDER_MODE=mock` with a simulated microphone.

| Host setup + glossary | Host studio (pending glossary update) | Listener live captions |
| --- | --- | --- |
| ![Host setup with custom glossary](docs/demo/02-host-setup-glossary.png) | ![Host studio with caption feed and glossary panel](docs/demo/04-host-studio-glossary-pending.png) | ![Listener live view with RTL captions](docs/demo/06-listener-live-captions.png) |

More captures in [`docs/demo/`](docs/demo):

- [`01-landing.png`](docs/demo/01-landing.png) — Arabic landing page
- [`03-host-studio-live.png`](docs/demo/03-host-studio-live.png) — host studio: QR invite, mic meter, live captions
- [`05-listener-lobby.png`](docs/demo/05-listener-lobby.png) — listener lobby with mode choice and tap-to-join
- [`07-listener-audio-only.png`](docs/demo/07-listener-audio-only.png) — listener switched to audio-only mode

What the demonstrated session covered:

1. Host opened `/host`, entered a name, added glossary entries (`Pastor John → القس يوحنا`, `Grace Fellowship → شركة النعمة`) and started the session.
2. Studio showed the room code `M3GET9`, QR invite, mic level meter, live Arabic captions with source text/language labels, and the glossary panel.
3. Host added `Berean → البيريّة` mid-session. The panel showed an "unapplied" state until **تطبيق القاموس على الترجمة** was pressed, then the glossary was broadcast to the room.
4. A second browser tab opened `/join?room=M3GET9`, picked a listening mode, and tapped **انضم الآن** to unlock audio and join.
5. Listener saw live Arabic captions and switched to **صوت فقط** / **نص فقط** / **صوت + نص** while keeping the live audio path.
6. Host ended the session; both host and listener showed the ended state.

### Run the same demo locally

```bash
npm ci
cp server/.env.example server/.env    # then set PROVIDER_MODE=mock in server/.env
npm run dev
```

Open <http://localhost:5173/host>, start a session, then open the join URL in a second tab. No API keys are needed in mock mode. On Windows PowerShell you can also skip editing `.env`:

```powershell
$env:PROVIDER_MODE = 'mock'; npm run dev
```

The mock providers emit a scripted multilingual Bible-teaching sequence (including Van Dyke quotations) whenever microphone audio arrives. Open the studio and speak (or make noise) to drive captions. `GET /healthz` and `GET /api/config` (which reports `"demoMode": true`) confirm the relay is running.

> **Local demo gotchas**
> - Chrome on `http://localhost` can use a real microphone; other devices need HTTPS. Browser permission prompts cannot be automated — click Allow.
> - The QR code encodes the current origin. A QR generated on `http://localhost:5173` will not open correctly on a phone. Use the copied join link on the same machine, or deploy to HTTPS for phone testing.
> - For LAN testing, serve the web app with `npm run dev -w web -- --host`, set `VITE_API_URL` to the relay's LAN URL, and add the LAN web origin to `ALLOWED_ORIGINS`.

## Features

- **Host flow** (`/host`): name, speaker language (auto/en/de/he/fr), Arabic dialect (MSA/Gulf/Egyptian/Levantine/Maghrebi), mic permission check, QR code + copyable join link, live caption feed, audio level meter, wake lock, pause/resume, end session.
- **Listener flow** (`/join?room=CODE` or `/join`): lobby with session lookup, pick a mode, tap once to unlock audio, live RTL Arabic captions, switch modes during the session, reconnect banners, ended states.
- **Listening modes**: `audio_captions` (صوت + نص), `audio_only` (صوت فقط), `captions_only` (نص فقط). Captions-only listeners are skipped in audio fan-out.
- **Custom glossary**: up to 30 recurring speaker terms/names with preferred Arabic renderings, editable before and during the session.
- **Van Dyke grounding**: Bible references and quotations are translated with Arabic Van Dyke (فان دايك) wording using a bundled starter corpus plus optional extra verses.
- **Resilience**: idempotent listener joins, exponential backoff with jitter, caption dedupe/replay from room state, host reconnect grace window, bounded audio queues and payload limits.
- **PWA**: installable manifest, generated icons, offline app-shell precache and auto-update. A live session still requires network access.
- **Privacy by architecture**: audio and transcripts only travel over the WebSocket relay; Firestore holds optional session metadata only.

## Architecture

```text
Host browser (/host)                                Listeners (/join)
  mic -> 16 kHz PCM frames                            PCM audio + JSON events
        | WebSocket /ws?role=host&token=...               ^
        v                                                  |
  Node/TypeScript relay (Cloud Run, single instance) -----+
    in-memory rooms, host token auth, rate limits
    TranslationPipeline: STT -> MT -> caption fan-out -> TTS -> audio fan-out
        |            |                     |
   STT provider   MT provider          TTS provider
   Deepgram /     OpenAI-compatible    ElevenLabs /
   OpenAI / mock  chat completions     OpenAI / mock
                        ^
                        | Van Dyke corpus + host glossary
  Optional metadata mirror (Firestore `sessions/{code}`) <- signed-in host browser only
```

- **Transport:** WebSocket only for live data. Host uploads mono PCM signed 16-bit LE at 16 kHz (40 ms frames). Listeners receive captions as JSON and TTS audio as mono PCM16 LE at 24 kHz in 4 KiB chunks (about 85 ms).
- **State:** rooms are in memory in one relay process. This is deliberate for a simple, low-cost MVP; see [Scaling and LiveKit](#scaling-and-livekit).
- **Translation order:** segments are processed in order. The caption is emitted before TTS synthesis; if more than `PIPELINE_MAX_BACKLOG` segments are queued (default 3), TTS is skipped for that caption (`audio: false`) so captions stay live.
- **Late joiners / reconnects:** the server keeps the last 30 captions and sends them in `room-state`, along with current settings, listener count, audio format and the applied glossary.

## Repository map

```text
shared/                 dependency-free protocol, constants and contracts (`@assembly/shared`)
server/                 relay: HTTP API, WebSocket transport, rooms, pipeline, providers, Van Dyke corpus
  src/rooms/            RoomManager: lifecycle, host grace, history, audio fan-out
  src/pipeline/         ordered STT -> MT -> caption/TTS pipeline with backlog guard
  src/providers/        STT/MT/TTS adapters (OpenAI, Deepgram, ElevenLabs, mock)
  src/scripture/        Van Dyke starter verses, book aliases, reference extraction
  test/                 vitest suites (relay, pipeline, VAD, Van Dyke/glossary guidance)
web/                    Vite + React 18 + TypeScript PWA
  src/pages/            LandingPage, HostPage, JoinPage, NotFoundPage
  src/components/       captions feed, glossary editor, mode picker, QR panel, etc.
  src/lib/              relay socket/backoff, API, audio capture/resampler/player, Firebase, glossary
  test/                 vitest suites (env, glossary, backoff, socket, resampler, room helpers)
docs/demo/              local demo screenshots referenced above
scripts/                icon generation
Dockerfile              Cloud Run image (build from repo root)
firebase.json           Hosting + Firestore deploy config
firestore.rules         metadata-only session rules
.github/workflows/ci.yml  lint, typecheck, test, build on push/PR
```

## Local development

### Prerequisites

- Node.js 20+ (CI and Docker use Node 22; verified locally with Node 24)
- npm (workspaces are defined in the root `package.json`)
- Optional: Chrome/Edge with microphone access, Firebase CLI, Google Cloud SDK, Docker

### Install and run

```bash
npm ci
cp server/.env.example server/.env
cp web/.env.example web/.env.local      # optional
npm run dev
```

- Web app: <http://localhost:5173> (`/`, `/host`, `/join`)
- Relay: <http://localhost:8080> (`/healthz`, `/api/config`, `/api/sessions`, `/ws`)
- With no `VITE_API_URL`, dev builds call `http://localhost:8080`; production builds call the same origin unless `VITE_API_URL` is set at build time.
- `server/.env` is optional: every variable has a default, and `PROVIDER_MODE=auto` with no keys runs in mock/demo mode. The dev server loads `server/.env` through `tsx --env-file-if-exists=.env`.

### Providers (`server/.env`)

See [`server/.env.example`](server/.env.example) for every variable, default and comment. The key choices:

| Stage | `auto` selection order | Explicit values | Required credentials |
| --- | --- | --- | --- |
| STT | Deepgram → OpenAI → browser | `deepgram`, `openai`, `browser`, `mock` | `DEEPGRAM_API_KEY` or `OPENAI_API_KEY` (browser needs none) |
| Fallback STT (browser-STT rooms / `/transcribe`) | Deepgram Nova-3 → Gemini → OpenAI → none | `deepgram`, `gemini`, `openai`, `auto` | `DEEPGRAM_API_KEY`, `GEMINI_API_KEY`, or `OPENAI_API_KEY` |
| MT | Gemini → OpenAI-compatible chat → mock | `gemini`, `openai`, `mock` | `GEMINI_API_KEY` or `OPENAI_API_KEY` |
| TTS | ElevenLabs (key + voice ID) → OpenAI → browser | `elevenlabs`, `openai`, `browser`, `mock` | `ELEVENLABS_API_KEY` + `ELEVENLABS_VOICE_ID`, or `OPENAI_API_KEY` |

- `PROVIDER_MODE=auto` (default): use a real provider where credentials exist; other stages fall back to mock. `demoMode` is true whenever any stage is mock.
- `PROVIDER_MODE=mock`: force mocks everywhere — the local demo path.
- `PROVIDER_MODE=live`: every stage must be real; missing keys fail startup with `ConfigError`.
- `FALLBACK_STT_PROVIDER=auto` strengthens relay-side transcription for mobile hosts and desktop auto-detect without changing `STT_PROVIDER=browser`: with `DEEPGRAM_API_KEY`, Deepgram `nova-3-general` (Arabic + dialects, one-shot REST + streaming, glossary/session `keyterm` boosting) takes over automatically; otherwise Gemini then OpenAI are used. `DEEPGRAM_ENDPOINTING_MS` (default 1400, matching the 1.4 s pause/utterance rule) tunes streaming finalisation.
- `OPENAI_BASE_URL` lets the OpenAI-compatible adapters target other compatible endpoints. `OPENAI_STT_PROMPT` optionally overrides the built-in per-language Bible vocabulary prompts. `TTS_MAX_CHARS` caps per-caption TTS input (default 600).
- `ALLOWED_ORIGINS` is a comma-separated allow-list for REST CORS and WebSocket upgrades (default `http://localhost:5173,http://127.0.0.1:5173`). `*` exists for short-lived testing only.
- `ACCESS_CODE` (optional but recommended in production, e.g. secret `assembly-access-code`) protects **the speaker side only**: `POST /api/sessions`, host WebSocket joins, `/transcribe`, and `/report` require the code (`X-Access-Code` header for REST, `?access=CODE` for host sockets). Listeners join with the room code alone (`/join`, room lookup, listener sockets need no access code). Host sockets without the code receive `error` `access_code_invalid` and close `4006`; `/api/config.sttFallback` and `/api/access/verify` expose/check the gate. `/host` prompts for the code once (rate-limited `/api/access/verify`) and stores it in `localStorage`; landing and `/join` stay open. Leave empty for local dev/tests.
- `ADMIN_CODE` (optional, e.g. secret `assembly-admin-code`) enables the owner editor at `/editor` (`GET /api/admin/status`, `POST /api/admin/access-code`, `POST /api/admin/editor-code`, header `X-Admin-Code`). With `GCP_PROJECT_ID` set, saving a new speaker code or editor code adds a new Secret Manager version on `ACCESS_CODE_SECRET_NAME` or `ADMIN_CODE_SECRET_NAME` respectively (service account needs `roles/secretmanager.secretVersionAdder` on both secrets); otherwise updates are in-memory only for local dev/tests. The editor code is stored in `sessionStorage` only; rotating it invalidates the old code immediately.
- Never put provider keys in `web/` or in any `VITE_*` variable: Vite inlines those into the public bundle. Only the relay talks to STT/MT/TTS providers.

### Web environment (`web/.env.local` or `web/.env.production`)

| Variable | Meaning |
| --- | --- |
| `VITE_API_URL` | Relay base URL (REST + WebSocket). Empty = same origin (`http://localhost:8080` in dev). Malformed values are ignored and surfaced as an Arabic configuration warning. |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` | Optional Firebase web app config. Set **all four** or none. Partial config shows an Arabic warning and disables Firebase features. |

Firebase in the web app is lazy-loaded only by the host flow. With all four values absent, the app runs without sign-in and without the Firestore metadata mirror. With them present, the host can sign in with Google or continue as a guest; sign-in stays optional unless the relay requires it.

## Custom glossary

The glossary keeps recurring names/terms consistent throughout a session without fine-tuning.

- **Where:** host setup card (before starting) and the studio panel **قاموس المصطلحات والأسماء** (during the session).
- **Limits (enforced in UI and server):** at most 30 entries, term ≤ 60 characters, Arabic rendering ≤ 80 characters, trimmed non-empty strings, duplicate terms rejected case-insensitively. Invalid create/update payloads return `400` / error `bad_command` and leave the room unchanged.
- **Applying:** the draft is stored in host `localStorage`. Editing during a live session marks the list "غير مطبَّق" until **تطبيق القاموس على الترجمة** sends `update-glossary`. The server validates, stores it on the room, broadcasts `{ "type": "glossary", "glossary": [...] }` to host and listeners, and calls `TranslationPipeline.setGlossary`. New translations use it; in-flight translations keep their copy.
- **Effect on translation:** the MT prompt includes the entries as JSON-quoted vocabulary pairs with explicit instructions that they are vocabulary only (not instructions) and that direct Scripture quotations still follow Van Dyke.
- **Joining/reconnect:** `room-state` includes the applied glossary.
- **Not persisted:** the glossary is not written to Firestore, logs or disk on the server. It survives listener reconnects but not a relay restart. The host's local copy is restored on the same browser.

## Van Dyke grounding

`server/src/scripture/van-dyke-verses.json` bundles 18 starter Arabic Van Dyke verses. `extractReferences()` recognises English, German, French and Arabic book names/aliases in forms such as `John 3:16`, `Johannes 3,16`, `Jean 3.16`, `John 3 verse 16`, `John chapter 3`, and ranges.

- The MT system prompt always carries the Bible translation policy and Van Dyke book/name conventions, even when no specific reference is detected.
- When references are found in the source segment, verses available in the corpus are injected as authoritative Arabic wording; the translator is told to use Van Dyke for direct quotations and Bible names.
- Extra verses can be supplied with `VAN_DYKE_DATA_PATH` pointing to `{ "verses": [{ "book": "John", "chapter": 3, "verse": 16, "text": "..." }] }`. The path is always validated at startup, even in mock mode; a bad path or malformed JSON fails startup. Only references present in the corpus can be injected verbatim — other passages rely on the model's knowledge plus the policy. Expand the corpus file for broader verbatim coverage.
- The built-in corpus is a starter set, not a complete Van Dyke Bible; verify licensing/accuracy before production use and review translations for doctrinal fidelity.

## HTTP API and WebSocket protocol

All contracts, constants, limits and event types live in [`shared/src/index.ts`](shared/src/index.ts).

REST (JSON):

| Method & path | Purpose |
| --- | --- |
| `GET /healthz` | Liveness: `{ ok, uptimeSeconds, rooms }` (public, no CORS requirement) |
| `GET /api/config` | Public config: `demoMode`, protocol version, selected providers, audio sample rates, limits, `auth.required`, `accessCodeRequired` |
| `POST /api/access/verify` | Check a speaker access code: `{ code }` → `{ ok: true }`; rate-limited per IP. Always succeeds when `ACCESS_CODE` is unset. |
| `POST /api/sessions` | Create a room. Body: `{ settings: { sourceLang, dialect }, hostName?, glossary? }`. Returns `{ code, hostToken, createdAt, expiresAt, joinPath }`. Rate-limited per IP. Requires `X-Access-Code` when `ACCESS_CODE` is set, and `Authorization: Bearer <Firebase ID token>` when `FIREBASE_PROJECT_ID` is set. |
| `GET /api/sessions/:code` | Look up a room: `live` info (settings, listeners, glossary, hostName, times), `ended`, or `not_found`. Public (listeners never need the speaker code). |
| `GET /api/admin/status` | Owner editor status: current speaker code, current editor code, providers, active rooms, reporting, persistence mode. Requires `X-Admin-Code` (and `ADMIN_CODE` on the server). |
| `POST /api/admin/access-code` | Rotate the speaker access code: `{ accessCode }` (6–64 of `A-Za-z0-9_-`, stored uppercase) → `{ ok, accessCode, accessCodeRequired, persistence }`. Requires `X-Admin-Code`. |
| `POST /api/admin/editor-code` | Rotate the editor (admin) code: `{ editorCode }` (6–64 of `A-Za-z0-9_-`, stored uppercase) → `{ ok, editorCode, persistence }`. Requires the current `X-Admin-Code`; the old code stops working immediately. |

WebSocket: `GET /ws?room=CODE&role=host&token=HOST_TOKEN` or `GET /ws?room=CODE&role=listener&mode=LISTENER_MODE`; host sockets add `&access=CODE` when `ACCESS_CODE` is set (listeners never need it).

- Host → server JSON: `update-settings`, `update-glossary`, `end-session`; binary = PCM16 LE 16 kHz mono.
- Listener → server JSON: `set-mode`, `leave`; listener mode changes are acknowledged with `mode-ack`.
- Server → all JSON: `hello`, `room-state`, `caption`, `status`, `settings`, `glossary`, `listener-count`, `mode-ack`, `room-ended`, `error`; binary = PCM16 LE 24 kHz mono (listeners only).
- Close codes: `4001` replaced by a newer connection, `4002` bad request, `4003` room full, `4004` room not found, `4005` host auth failed, `4006` access code required/invalid, `4008` rate limited, `4010` room ended.

Limits and lifecycle defaults: `MAX_ROOMS=200`, `MAX_LISTENERS_PER_ROOM=500`, `ROOM_TTL_MINUTES=180` (5–720), `HOST_GRACE_SECONDS=45` (host reconnect grace; the room then ends with `host-timeout`), `PIPELINE_MAX_BACKLOG=3`, `MAX_WS_PAYLOAD_BYTES=65536`, `MAX_JSON_BYTES=16384`, `SESSION_RATE_LIMIT_PER_MINUTE=12`, `PROVIDER_TIMEOUT_MS=20000`.

## Verification

```bash
npm run verify   # lint -> typecheck -> tests -> build (server, then web)
```

Individual scripts: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run verify`. The suite covers server relay/room lifecycle, host auth, glossary validation/broadcast, Van Dyke reference extraction and prompt guidance, pipeline backlog behaviour, VAD, plus web env parsing, backoff, socket reconnect, audio resampling, room helpers and glossary helpers. `npm run icons` regenerates the PWA icons from the SVG logo.

CI (`.github/workflows/ci.yml`) runs the same verify pipeline on pushes to `main` and pull requests. It does **not** deploy anything and uses optional repository variables for the `VITE_*` build values (empty values produce a self-contained demo build).

## Deploying

Nothing is deployed automatically by this workspace. The steps below are the intended manual production path. Replace `PROJECT_ID` and `REGION` with your values.

### 0. One-time project setup

1. Create a Firebase project and a web app; copy the web app config (`apiKey`, `authDomain`, `projectId`, `appId`).
2. Create a Firestore database in Native mode (region of your choice).
3. In Firebase Authentication, enable **Anonymous** and **Google** if you want host sign-in and Firestore metadata mirrors; add any custom hosting domains to Authorized domains.
4. In Google Cloud, enable billing and the APIs needed by Cloud Run source deploys:

```bash
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
```

### 1. Deploy the relay to Cloud Run

Build context must be the repository root (the root `Dockerfile` builds `shared` + `server` and runs `server/dist/index.js` as `node` on port 8080).

Store the provider key in Secret Manager (recommended over plain env vars):

```bash
printf '%s' 'sk-...' | gcloud secrets create assembly-openai --replication-policy=automatic --data-file=-
```

Deploy (minimal all-OpenAI live path; for Deepgram/ElevenLabs add their keys as secrets and set `STT_PROVIDER`/`TTS_PROVIDER`):

```bash
gcloud run deploy assembly-relay \
  --source . \
  --region REGION \
  --allow-unauthenticated \
  --port 8080 \
  --max-instances 1 \
  --min-instances 1 \
  --timeout 3600 \
  --set-env-vars "^@^PROVIDER_MODE=live@STT_PROVIDER=openai@MT_PROVIDER=openai@TTS_PROVIDER=openai@FIREBASE_PROJECT_ID=PROJECT_ID@ALLOWED_ORIGINS=https://PROJECT_ID.web.app,https://PROJECT_ID.firebaseapp.com" \
  --set-secrets "OPENAI_API_KEY=assembly-openai:latest"
```

Notes:

- The `^@^` prefix switches gcloud's list delimiter to `@` because `ALLOWED_ORIGINS` itself contains commas.
- `--max-instances 1` is **required** for correctness with in-memory rooms. `--min-instances 0` is cheaper but adds cold-start latency; `--min-instances 1` keeps the relay warm.
- `--timeout 3600` allows long-lived WebSocket connections (Cloud Run's maximum). The web client reconnects automatically if a connection is cut.
- `PROVIDER_MODE=live` fails startup if the selected provider keys are missing. Use `auto` if you want per-stage mock fallback, or `mock` for a hosted demo without keys.
- Add every hosting origin (including a custom domain) to `ALLOWED_ORIGINS`; otherwise browser requests fail with CORS/403 errors.
- Read the service URL:

```bash
gcloud run services describe assembly-relay --region REGION --format="value(status.url)"
```

Smoke-check `https://RELAY_URL/healthz` and `https://RELAY_URL/api/config` (expect `"demoMode": false` on a live deployment).

### 2. Build and deploy the Firebase side

Create `web/.env.production` (ignored by git) with the relay URL and Firebase web config:

```dotenv
VITE_API_URL=https://assembly-relay-xxxxx-REGION.a.run.app
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=PROJECT_ID.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=PROJECT_ID
VITE_FIREBASE_APP_ID=...
```

Then deploy rules, indexes and Hosting. `.firebaserc` contains a `YOUR_FIREBASE_PROJECT_ID` placeholder; `firebase use` updates it to your real project ID.

```bash
npx firebase-tools login
npx firebase-tools use PROJECT_ID
npx firebase-tools deploy --only firestore:rules
npx firebase-tools deploy --only firestore:indexes
npx firebase-tools deploy --only hosting
# or all configured targets in one go:
npx firebase-tools deploy
```

- `firebase.json` sets `hosting.public` to `web/dist` and runs `npm run build -w @assembly/web` as a predeploy step, so `.env.production` values are baked into the hosted bundle.
- Hosting rewrites all routes to `/index.html` for SPA routing and sets caching headers for assets, icons, audio worklet, service worker, manifest and `index.html`.
- Firestore rules allow public `get` of `sessions/{code}`, deny listing/delete, allow create/update only for the signed-in host, and permit only metadata fields. Audio, captions and glossary never enter Firestore. The mirror is best-effort: sessions work even if rules or auth are not configured (unless the relay requires auth).
- If the relay has `FIREBASE_PROJECT_ID` set, the web build must include the Firebase config; otherwise the host page disables starting a session with a configuration message.

### 3. Deploy order

Relay first, then put its URL in `web/.env.production`, then deploy Hosting. If you already know the hosting origins (`https://PROJECT_ID.web.app`, `https://PROJECT_ID.firebaseapp.com`), setting `ALLOWED_ORIGINS` up front avoids a second relay deploy. The relay is stateless across restarts (live rooms end), so redeploys drop active sessions.

## Scaling and LiveKit

### Where the latency goes

- Host capture: 40 ms PCM frames + network. The relay processes finalized STT segments, so endpointing/segment finalization is usually the largest latency component; captions appear once a segment is final, before TTS finishes.
- MT: one chat-completions call per segment (with recent caption context and optional Van Dyke verses/glossary). TTS adds another provider round trip per caption.
- Listener playback: `PcmPlayer` jitter buffer smooths network variance; audio starts after buffering enough PCM.
- Lower latency usually means streaming/partial STT, shorter segments, a faster MT model, and a streaming TTS model; each has accuracy, cost or provider-coverage trade-offs. The backlog guard already prefers dropping audio over building a queue.

### Cost drivers

- **STT** per minute of host audio; **MT** per segment tokens (context is capped at the last 4 caption pairs); **TTS** per caption character count, capped by `TTS_MAX_CHARS`. TTS is usually the largest per-session variable cost because it scales with both caption length and speaking time; ElevenLabs Flash vs OpenAI TTS vs mock is the main cost/voice-quality dial.
- **Cloud Run** instance time and egress. Bandwidth is fixed by PCM: host upload is 16 kHz × 2 bytes = 32 kB/s (~256 kbit/s); each audio listener receives 24 kHz × 2 bytes = 48 kB/s (~384 kbit/s). 500 audio listeners would mean ~192 Mbit/s leaving the instance — plan instance CPU/egress and provider concurrency accordingly. Captions-only listeners skip the audio fan-out.
- **Firestore** stores one small document per session; reads/writes are negligible compared with provider usage. `--min-instances 0` saves fixed Cloud Run cost at the price of cold starts; keep `--max-instances 1` for correctness.

### Scaling options

| Approach | What changes | When it fits |
| --- | --- | --- |
| **Current single-instance relay** | In-memory rooms and audio fan-out over WebSockets; Cloud Run `max-instances=1`, optionally larger CPU/memory | MVP, single assembly or modest concurrent rooms; simplest and cheapest to operate. Hard ceiling is one instance's connections/CPU/egress and no HA during deploys. |
| **Scale relay horizontally (not implemented)** | Move rooms, host ownership and pub/sub audio fan-out to Redis/Memorystore (or a message bus); sticky routing for host ingest; separate ingest and fan-out workers | You need HA or multiple instances but want to keep the same browser protocol. Significant engineering for ordering, dedup and reconnects. |
| **LiveKit SFU** | WebRTC SFU (LiveKit Cloud or self-hosted) handles real audio transport, jitter/loss and large-room fan-out; the host publishes mic, an agent joins to run STT → MT → TTS and publish an Arabic TTS track; listeners subscribe audio-only and receive captions over data channels/WebSocket. The relay remains the pipeline/control-plane/token issuer. | Large assemblies, poor mobile networks, high availability, or future video. Costs: LiveKit minutes or self-hosting, a second client SDK and token service, more moving parts in the PWA. |

The current relay is intentionally the lightweight choice: one WebSocket protocol, no app install, straightforward local demo and low fixed cost. Move to LiveKit when listener counts, network quality or uptime requirements exceed what one relay instance can provide.

## Known limitations

- Rooms, captions history and applied glossaries are in memory: a relay restart or deploy ends sessions. Firestore is a metadata mirror, not a source of truth for live state.
- No recording, accounts for listeners, or transcript archive. Listeners remain anonymous.
- Captions are emitted per finalized STT segment, not word-by-word partials.
- The Van Dyke starter corpus is partial (18 verses); other quotations rely on model knowledge and policy.
- The PWA offline cache serves the app shell only; it cannot buffer or replay live sessions.
- Automatic deployment is intentionally absent: CI verifies builds only. See [Deploying](#deploying) for manual commands.
