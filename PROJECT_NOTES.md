# PROJECT NOTES — Live Arabic Translation PWA

Last verified: 2026-12-25, commit 47cee53 (npm run verify passed: lint, typecheck shared+server+web, 36 server + 52 web tests, tsup + Vite/PWA build; GitHub Pages workflow deployed web/dist to https://OsamaSla.github.io/live-arabic-bible-pwa/ with 404.html SPA fallback; dummy root index.html removed)

## 1. What this is (product, users, live URLs, repo, external services)

- Product: mobile-first, RTL Arabic PWA for live Bible-teaching speech → Arabic captions + synthesized Arabic speech.
- Speaker flow: `/host` (setup → studio → ended); listener flow: `/join?room=CODE` (QR or 6-char code) or `/join` code entry. No install and no listener account.
- Host controls: speaker language auto/en/de/he/fr, dialect msa/gulf/egyptian/levantine/maghrebi, QR + copy join link, live captions, mic meter, wake lock, pause/resume, end session, glossary editor.
- Listener flow: lobby with session lookup → pick mode → tap "انضم الآن" to unlock audio → live captions/audio → switch modes → ended screen. Captions RTL; Arabic-only UI.
- Non-goals: no conference scheduling, no recording, no transcript archive, no listener accounts, no video. Lightweight "scan QR, listen in browser" is the intended scope.
- Status: built and demonstrated locally in mock mode (`PROVIDER_MODE=mock`); **not published** — no Firebase project or Cloud Run service exists. Remote `origin` added (github.com/OsamaSla/live-arabic-bible-pwa.git). GitHub Pages workflow (`/.github/workflows/pages.yml`) deployed the app to `https://OsamaSla.github.io/live-arabic-bible-pwa/` (project pages subpath; root URL 404s by design). SPA fallback: workflow step `cp web/dist/index.html web/dist/404.html` so deep routes (e.g. `/host`) render the app shell via 404.html. `VITE_BASE=/live-arabic-bible-pwa/` env var controls the subpath build; set it to `/` for root-domain hosting. Router fix: `web/src/App.tsx` sets `BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/+$/, '')}` so routes match under the subpath (previously the subpath URL showed the NotFound page). Pages build passes optional `VITE_API_URL` + `VITE_FIREBASE_*` from repo variables; without `VITE_API_URL` the deployed site is static (host "ابدأ الجلسة الآن" fails because there is no backend).
- External services intended (none configured here): OpenAI-compatible STT/MT/TTS, Deepgram STT, ElevenLabs TTS, Firebase Auth + Firestore + Hosting, Cloud Run.
- Local URLs used in demo: web `http://localhost:5173` (`/`, `/host`, `/join`), relay `http://localhost:8080` (`/healthz`, `/api/config`, `/api/sessions`, `/ws`).
- Setup, exact deploy commands, provider matrix, scaling/LiveKit trade-offs live in `README.md`; do not duplicate them here.

### Demo evidence committed in docs/demo

- `01-landing.png` — RTL landing page with host/listener links.
- `02-host-setup-glossary.png` — host setup with two glossary entries before starting.
- `03-host-studio-live.png` — live studio: QR invite, code `M3GET9`, captions, mic meter.
- `04-host-studio-glossary-pending.png` — studio with `Berean` added and pending ("غير مطبَّق") until apply.
- `05-listener-lobby.png` — listener lobby for `M3GET9` with mode choices.
- `06-listener-live-captions.png` — listener live view with RTL captions and mode segmented control.
- `07-listener-audio-only.png` — listener in "صوت فقط" mode.
- Demo walked host start → glossary add/apply → listener join → caption display → mode switch → end session; screenshots came from real Chrome via browser tools.

## 2. Stack & versions + surprising config flags

- Node 24.18.0 / npm 11.16.0 locally; `package.json` requires Node >=20; CI and Docker use Node 22. npm workspaces: `shared`, `server`, `web`.
- `shared`: source-first `@assembly/shared` (`main`/`types` point at `src/index.ts`), bundled by tsup/Vite; no build step and no deps.
- `server`: `ws` 8, `zod` 3, `jose` 5; tsup → single `server/dist/index.js` (109.54 KB after glossary); vitest + tsx.
- `server/src/index.ts` handles SIGTERM/SIGINT with graceful shutdown and a 10 s forced-exit guard.
- `web`: Vite 5.4, React 18, react-router-dom 7, TypeScript 5.7, `firebase` 11 (lazy dynamic imports in `web/src/lib/firebase.ts`), qrcode, Fontsource Noto Sans/Kufi Arabic.
- `vite-plugin-pwa` 0.21: generateSW, autoUpdate, clientsClaim/skipWaiting, `devOptions.enabled=false`; manifest is `lang=ar`, `dir=rtl`, standalone portrait, `start_url=/`, theme `#0b1220`, icons 192/512 + maskable.
- `server/package.json` dev script: `tsx watch --env-file-if-exists=.env src/index.ts`; root `npm run dev` starts server + web concurrently.
- `PROVIDER_MODE=auto|mock|live`; auto picks STT deepgram→openai→browser, MT gemini→openai→mock, TTS elevenlabs (needs key + voice ID)→openai→browser (`server/src/providers/select.ts`). `live` throws `ConfigError` on any missing required key. `demoMode` is true if any stage is mock. Missing `OPENAI_API_KEY` never blocks startup; free stack (browser STT + Gemini MT + browser TTS) is available with no keys at all.
- Provider enums (server config): `STT_PROVIDER=auto|browser|mock|openai|deepgram`, `MT_PROVIDER=auto|gemini|openai|mock`, `TTS_PROVIDER=auto|browser|mock|openai|elevenlabs`.
- Browser STT: host runs `SpeechRecognition` locally and sends final text via WS `{type:'transcript', text, language?}`; relay pipeline skips upstream STT when `stt.name === 'browser'` (see `TranslationPipeline.clientSTT`). HostCommand includes `transcript`; `RoomManager.pushHostTranscript` routes it to `TranslationPipeline.pushTranscript`.
- Browser TTS: listeners run `speechSynthesis` locally; relay pipeline skips server TTS and audio fan-out when `tts.name === 'browser'` (see `TranslationPipeline.clientTTS`). `room-state` carries `clientStt`/`clientTts` flags so UI can badge mode.
- Gemini MT (`server/src/providers/mt/gemini.ts`): REST `generateContent` with `GEMINI_API_KEY`; enabled via `MT_PROVIDER=gemini` or auto-preferred when key is set.
- Defaults: `OPENAI_MT_MODEL=gpt-4o-mini`, `OPENAI_TTS_MODEL=gpt-4o-mini-tts`, `OPENAI_TTS_VOICE=alloy`, `OPENAI_STT_MODEL=whisper-1`, `DEEPGRAM_STT_MODEL=nova-2`, `ELEVENLABS_TTS_MODEL=eleven_flash_v2_5`, `TTS_MAX_CHARS=600`, `PROVIDER_TIMEOUT_MS=20000`.
- `VAN_DYKE_DATA_PATH` is loaded even in mock mode (bad path fails startup).
- `web/src/env.ts`: all four Firebase `VITE_FIREBASE_*` vars must be present together or config is null with Arabic `firebaseIssue`; malformed `VITE_API_URL` is cleared with `apiIssue`; empty `VITE_API_URL` = same origin in prod, `http://localhost:8080` in dev.
- `web/src/styles/app.css` is the full RTL design system (navy/teal/amber tokens); no CSS framework. Font sizes persist under `lat.fontSize` (host max 40, listener max 44).
- PWA manifest/service worker live in `web/vite.config.ts`; icons are generated by `scripts/generate-icons.mjs` into `web/public/icons/`.
- CI (`.github/workflows/ci.yml`): push to `main` + PRs, concurrency cancel-in-progress, Node 22, `npm ci`, then lint, typecheck, test, build with optional `VITE_*` repository variables. No deployment job.

## 3. Repo map (where the real logic lives)

- `shared/src/index.ts`: all wire contracts (`ServerEvent`, `HostCommand`, `ListenerCommand`), sample rates (in 16 kHz, out 24 kHz), close codes, `GLOSSARY_LIMITS`, mode/language/dialect lists, room-code normalization/URL helpers.
- `server/src/app.ts`: HTTP server, CORS/origin gate, `/healthz`, `/api/config`, `POST /api/sessions` (rate-limited, optional Firebase ID-token check), `GET /api/sessions/:code`, `createRelay().start()/stop()`.
- `server/src/transport/wsRelay.ts`: `/ws` upgrade/origin check, ping/pong liveness, per-connection rate/message guards, binary-vs-JSON routing, error-then-close.
- `server/src/rooms/RoomManager.ts`: room creation/join/host reconnect/grace timer, listener map, 30-caption history, mode handling, audio fan-out, glossary store/broadcast, end/tombstone.
- `server/src/validation.ts`: zod schemas for settings, `glossaryEntrySchema`, `glossarySchema` (max entries + case-insensitive duplicate check), create session, host/listener commands.
- `server/src/pipeline/TranslationPipeline.ts`: ordered segment queue; caption emitted before TTS; TTS skipped when queued segments > `maxBacklog`; recent 4 translation-context pairs kept.
- `server/src/providers/**`: OpenAI STT (chunked WAV + `UtteranceEndpointer`), Deepgram streaming STT, OpenAI-compatible MT, OpenAI/ElevenLabs TTS, mocks. `mt/openai.ts` holds Van Dyke policy, `scriptureGuidanceMessage`, `glossaryGuidanceMessage`.
- `server/src/scripture/**`: 18-verse starter corpus (`van-dyke-verses.json`), multilingual book/alias table (`books.ts`), reference extraction + corpus lookup (`vanDyke.ts`).
- `server/test/**`: `relay.test.ts` (10), `pipeline.test.ts` (6), `vad.test.ts` (7), `scripture.test.ts` (13).
- `web/src/pages/HostPage.tsx` (1082 lines): setup/studio/ended phases, mic capture, glossary state, QR, wake lock, Firestore mirror calls, font and LS handling.
- `web/src/pages/JoinPage.tsx` (633 lines): lobby → joining → live/ended; tap-to-listen unlock; mode switch; reconnect/fatal-close handling.
- `web/src/lib/audio/{capture,resampler,player,pcm}.ts`: 40 ms mic frames, AudioWorklet + ScriptProcessor fallback, resampling to 16 kHz, PCM encode/decode, RMS dB, jitter-buffered playback.
- `web/src/lib/{socket,backoff,api,firebase,glossary,mode,room,format,errors}.ts`: reconnect logic, REST wrapper, lazy Firebase, pure helpers.
- `web/src/components/`: `CaptionsFeed`, `GlossaryEditor`, `ModePicker`, `Pickers`, `QrPanel`, `RoomCodeForm`, `Banner`, `icons`.
- `web/test/**`: env (7), glossary (4), backoff (10), socket (10), resampler (8), room (13); pure-node vitest, no DOM.
- Root: `Dockerfile`, `.dockerignore`, `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `.github/workflows/ci.yml`; demo images under `docs/demo/`.

## 4. Commands that work here (+ OS/sandbox quirks)

- Environment: Windows, PowerShell, cwd `D:\PROJECTS\Live Arabic Translation PWA`; git identity configured (`Osama <osama@example.com>`), `init.defaultBranch=master`, `core.autocrlf=true` (git warns LF→CRLF on staging).
- Repo was initialized locally on `main`; **never push**, create a remote, or deploy until the user explicitly approves publishing.
- `npm run verify` = lint → typecheck → test → build. Last run passed: server 36 tests (4 files), web 52 tests (6 files), tsup bundle 109.54 KB, Vite build + PWA precache 37 entries (1591.71 KiB). Re-run after any code change.
- Individual checks: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`; workspace-level `npm run <script> -w <server|web>`.
- Demo start used two background shells: `$env:PROVIDER_MODE='mock'; npm run dev:server` and `npm run dev:web` (equivalently set `PROVIDER_MODE=mock` in `server/.env` and run root `npm run dev`).
- Ports: relay 8080 (`0.0.0.0`), Vite dev 5173 (`strictPort`), Vite preview 4173, Firebase emulators (auth 9099, firestore 8085, hosting 5000).
- Use `http://localhost:5173`, not `127.0.0.1:5173`: in the local demo Vite listened only on `::1:5173` (`Get-NetTCPConnection`) and `127.0.0.1:5173` refused connections.
- `npm run icons` regenerates PWA icons via `scripts/generate-icons.mjs`.
- Docker CLI, Firebase CLI, and gcloud were not installed; deploy commands in README are unexecuted. Root Dockerfile was validated only by simulating workspace `npm ci` + server build in a temp copy (no `docker build`).
- Local browser demo used real Chrome via browser tools after injecting a fake `navigator.mediaDevices.getUserMedia` (AudioContext oscillator → MediaStreamDestination) because OS mic prompts cannot be clicked by automation; page mic permission state was `prompt`.
- In Code Mode browser evaluate, `setTimeout` is unavailable; use tool calls for waits (the earlier inline timeout threw `ReferenceError`).
- Local commit trail (oldest→newest): `759ad7e` scaffold → `51ea023` shared → `4be6844` server API/rooms/transport → `66d3416` server providers/pipeline/Van Dyke → `363960d` server tests → `d45e26d` web shell/client → `c16d9fe` web glossary → `a33de2b` web pages → `7212b9b` web tests → `6d568d5` deploy config → docs/notes commit.

## 5. Data model, cloud resources, deploy pipeline (+ what is manual)

- Transport: WebSocket only for live data. Host → server PCM16 LE mono 16 kHz; listeners get JSON events + PCM16 LE mono 24 kHz in 4096-byte chunks.
- Caption history: last 30 in memory, replayed via `room-state`; each listener socket keeps its own mode; `captions_only` listeners are skipped by `broadcastAudio`; listener audio path is also gated client-side by `modeHasAudio`.
- Rooms are **in-memory only** (`RoomManager`): max 200 rooms, 500 listeners/room, 180 min TTL, 45 s host grace, ended tombstones 5 min, 30 s sweep interval. Relay restart/deploy drops active rooms.
- `room-ended` reasons: `host-ended`, `host-timeout`, `expired`, `server-shutdown`; server sends it before closing host (1000) / listeners (4010).
- Firestore doc `sessions/{code}` is an optional metadata mirror written from the host browser when Firebase config exists and the host is signed in (Google or anonymous/guest). Mirror failure is non-fatal.
- Mirror fields on create: `code, hostUid, hostName, status, sourceLang, dialect, createdAt, expiresAt, listenerCount`; updates only `sourceLang, dialect, status, endedAt`. Rules: public get, deny list/delete, signed-in owner create/update, deny everything else.
- Glossary is intentionally **not** in Firestore, server logs, or disk; it lives on the room + host localStorage (`lat.host.glossary`) and is broadcast via WS.
- Listener secrets: none. Host secret: 256-bit random `hostToken` from `POST /api/sessions`; WS `role=host&token=...` must match via timing-safe compare. Never persist/log it.
- WS close codes: 4001 replaced, 4002 bad request, 4003 room full, 4004 not found, 4005 host auth failed, 4008 rate limited, 4010 room ended.
- Protocol events server→client: `hello`, `room-state` (settings, listeners, audio format, history, glossary, demoMode, hostName), `caption`, `status`, `settings`, `glossary`, `listener-count`, `mode-ack`, `room-ended`, `error`.
- Host commands: `update-settings`, `update-glossary`, `end-session`; listener commands: `set-mode`, `leave`. Listener receives `mode-ack` only as confirmation; invalid listener `update-glossary` → `bad_command`.
- Cloud Run (manual, per README): root `Dockerfile` (node:22-alpine build/runtime; runtime `npm ci --omit=dev` for server+shared; `USER node`; `EXPOSE 8080`; `CMD node server/dist/index.js`). Build stage needs lockfile + workspace manifests + shared/server sources.
- Cloud Run flags that matter: `--max-instances 1` (rooms are process-local), `--min-instances 1` for warm latency (0 is cheaper), `--timeout 3600` for WebSocket duration, `--set-env-vars "^@^..."` because `ALLOWED_ORIGINS` contains commas.
- Firebase Hosting (manual): `hosting.public=web/dist`, predeploy `npm run build -w @assembly/web`; SPA rewrite `** → /index.html`; cache headers for assets/icons/audio-worklet/sw/registerSW/manifest/index.
- `.firebaserc` default is placeholder `YOUR_FIREBASE_PROJECT_ID`; run `firebase use PROJECT_ID` or replace it. Build-time web env must be in `web/.env.production` (ignored by git) or CI/repository variables.
- Deploy order: relay → put URL + Firebase web config in `web/.env.production` → rules/indexes → hosting. If the relay sets `FIREBASE_PROJECT_ID`, web Firebase config must match or the host page disables starting.
- Manual steps not handled by CI: all Cloud Run/Firebase deploys, enabling Anonymous/Google auth providers, creating Firestore DB, secrets, custom-domain authorized origins, updating `ALLOWED_ORIGINS`.

## 6. Conventions (i18n, styling, errors, platform differences)

- Code comments/commits/docs in English; user-facing UI and error copy in Arabic; `<html lang="ar" dir="rtl">`.
- Host/studio terms: "قاموس المصطلحات والأسماء" (glossary), "تطبيق القاموس على الترجمة" (apply), states "غير مطبَّق" / "القاموس مطبَّق على الترجمة". Listener modes: "صوت + نص", "صوت فقط", "نص فقط". Lobby button: "انضم الآن".
- API errors use `{ error: { code, message } }`; WS errors use `{ type: 'error', code, message }`. `ApiError` has HTTP status/code Arabic messages; UI banners render them.
- Keep `shared/src/index.ts` dependency-free. Limits referenced by both UI and server should come from shared constants when possible.
- Glossary: trimmed, non-empty, ≤30 entries, term ≤60 chars, Arabic ≤80 chars, duplicate terms (case-insensitive) rejected. Validation errors leave the current room glossary untouched.
- Never log or persist audio, transcripts, provider API keys, or `hostToken`. Never add transcript/audio/glossary data to Firestore clients.
- Listener mode functions: `modeHasAudio` = audio_captions/audio_only; `modeHasCaptions` = audio_captions/captions_only (`web/src/lib/mode.ts`).
- Host localStorage keys: `lat.host.name`, `lat.host.sourceLang`, `lat.host.dialect`, `lat.fontSize`, `lat.host.glossary`; listener: `lat.listenerMode`, `lat.fontSize`. All are best-effort (privacy mode may throw).
- Server ESLint override allows `any` in `server/test/**/*.ts` (protocol harness); web has no such override. Unused vars/args must start with `_`.
- Web unit tests are pure Node (`vitest`, no jsdom/testing-library); React components are verified by typecheck/lint/build plus the manual browser demo, not component tests.

## 7. Verified gotchas (with evidence)

- **Glossary broadcast path**: `server/test/relay.test.ts` ("stores a custom glossary, broadcasts live updates and validates terms") proves POST `/api/sessions` returns glossary via GET info, `room-state` carries it for host+listener, host `update-glossary` sends `{type:'glossary'}` to both, invalid updates leave room state unchanged, listeners get `bad_command`, and create with invalid glossary is 400.
- **Glossary prompt guidance**: `server/test/scripture.test.ts` proves entries are emitted as JSON-quoted vocabulary pairs, injection-style terms are quoted as vocabulary not instructions, and Van Dyke still wins for Scripture.
- **Glossary web helpers**: `web/test/glossary.test.ts` initially failed because `cleanGlossary` caps lengths; test now expects truncated strings. 4 tests pass.
- **Listener glossary event**: `JoinPage` ignores `glossary` via `default: break` (no listener glossary UI). Late joiners still get the applied glossary in `room-state`. Do not add UI unless requested.
- **Bible reference extraction** handles en/de/fr aliases and colon/verse-word/chapter forms; `verseKey` throws for unknown books. Reference extraction deliberately needs digits (STT must normalize spoken numbers).
- **Mock demo specifics**: `MockSttProvider` ignores audio content and emits one canned phrase per 3.2 s (51200 samples @16 kHz = 80 frames × 640 samples) from 14 en/de/he/fr phrases. `MockTtsProvider` renders a soft pentatonic word-chime (not speech). `streamPhrase(host)` in tests sends exactly 80 PCM_FRAME frames to trigger one phrase.
- **Server test harness**: `startRelay()` starts the real HTTP/WS relay on ephemeral ports with `PROVIDER_MODE=mock`; `Client` helpers `waitFor`, `waitBinary`, `waitClose` inspect frames. New server tests should extend `relay.test.ts` instead of mocking sockets.
- **Host reconnect grace**: when host WS drops, listeners get `status: host-disconnected` + `graceSeconds`; server sends `room-ended` (`host-timeout`) after grace. Host reconnect within grace resumes with same hostToken; `joinHost` recreates pipeline only if absent.
- **Firestore rules vs glossary**: create `hasOnly` fields do NOT include `glossary`; mirroring glossary would fail rules. Keep it out by design.
- **Firestore auth coupling**: mirror needs a signed-in host; auth-optional mode still signs in only if the user clicks Google/guest. If server requires auth and web has no complete Firebase config, HostPage disables start (`authRequiredButMissing`).
- **Backoff/close logic**: defaults base 600 ms, cap 8000 ms, equal-jitter window [half, full]; fatal close codes 4002/4003/4004/4005/4001/4010 do not reconnect; 1000 is intentional close; everything else retries. Host outgoing audio is dropped when `bufferedAmount > 256 KiB`. Evidence: `web/src/lib/backoff.ts`, `socket.ts`, `web/test/{backoff,socket}.test.ts`.
- **Listener playback**: `PcmPlayer` prebuffers 120 ms, schedules gaplessly on AudioContext clock, resyncs if lead exceeds 4 s; resume must happen in the lobby tap gesture (`JoinPage` calls `player.resume()`).
- **Mic capture errors**: `MicCapture` maps permission/device/busy/insecure-context errors to Arabic messages; requires secure context (HTTPS or localhost) and uses echoCancellation/noiseSuppression/autoGainControl. 40 ms frames by default.
- **PWA build-only**: service worker/precache only generated by `vite build` (devOptions disabled). `navigateFallbackDenylist` includes `/api/`, `/ws`, `/audio-worklet/`; keep if adding offline rules. `web/dist` must be rebuilt after changes.
- **CORS/WS origin**: both REST and WS check `Origin` against `ALLOWED_ORIGINS`; wrong/missing origin gives 403 (`origin_not_allowed` / upgrade rejected) even if auth is otherwise valid.
- **Docker build context**: root `.dockerignore` excludes `web`, docs, coverage, `.env*`; Dockerfile only copies shared + server manifests/sources. If server ever imports web code the image breaks.
- **CI does not deploy**: GitHub workflow only verifies; do not imply a push deploys anything (and do not push without approval).
- **PowerShell/console unicode**: reading UTF-8 JSON in Windows PowerShell console garbles Arabic output; files are valid UTF-8. Use dedicated read tools when checking Arabic text.
- **QR on localhost**: QR encodes current origin, so a QR generated at `http://localhost:5173` will not work on a phone; use same-machine tab/link or deploy HTTPS.

## 8. Known issues / cleanup candidates (do not "fix" accidentally)

- Local demo dev servers were left running (relay 8080, Vite 5173) for the user to inspect; restart with demo commands if gone. Not part of repo state.
- Actual audible output on a physical device was not verified by automation; demo confirmed UI/state, caption flow, mode switching and build/tests. Manual phone/desktop audio check is still worthwhile.
- README gcloud `--set-env-vars "^@^..."` delimiter form and `--set-secrets` invocation have not been executed here (no gcloud); verify on first real deploy. Same for `firebase deploy` predeploy path.
- No Docker CLI locally, so image was never built/run; only npm build steps in a temp sandbox were simulated.
- No component/DOM tests exist for React pages/components; UI has browser-demo evidence + screenshots, not an automated e2e suite.
- README status banner ("verified locally, not yet published") and `Last verified` line here should be updated once real publishing happens.
- Van Dyke corpus is only 18 starter verses; more verses require `VAN_DYKE_DATA_PATH` or editing JSON. Check starter text/licensing before production.
- Single-process state means no HA and Cloud Run `max-instances` must stay 1; horizontal scaling/LiveKit is documented only, not implemented.
- PWA offline mode caches app shell only; live audio/captions need network. No offline queue or recording by design.
- Git `core.autocrlf=true` produces CRLF in working tree; avoid mass line-ending normalization commits.

## 9. Definition of done (checks before claiming success)

- [ ] `npm run verify` from repo root passes (lint, typecheck, all server+web tests, server tsup build, Vite/PWA build).
- [ ] For UI/flow changes: demo in mock mode (host setup → studio → listener join/live/modes → glossary apply → end session) and refresh `docs/demo` screenshots if relevant.
- [ ] Verify no regression in listener audio unlock, mode switching, host mic meter, or glossary apply states.
- [ ] No secrets in tracked files (`git status --short` clean except intended changes; `.env` ignored; `.env.example` values blank).
- [ ] Update this file's affected sections and bump `Last verified` date/commit; keep ~150–250 lines; do not store secrets.
- [ ] Commit granularly locally (`git commit`); **do not `git push`, create remotes, or run Firebase/gcloud deploy** until the user explicitly approves publishing.
