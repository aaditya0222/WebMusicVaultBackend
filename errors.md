# Backend audit — WebMusicVault

> Full backend scan (2 deep code audits + `npm audit`), compiled Nov 2026.
> Live status below — ~~strikethrough~~ = closed, **bold** = awaiting discussion.

## Status summary

| Severity | Done | Skipped by owner | Open |
|---|---|---|---|
| Critical | #1 | — | — |
| High | #2, #3 | — | — |
| Medium | #5, #9, #10, #11, #12, #13 | #4, #6, #7, #8 | — |
| Low | #14, #15, #16, #17, #18, #19, #20, #21, #23 (22 reverted by owner) | — | — |
| Housekeeping | ~~H1, H2, H3~~ | H4, H6 (accepted) | H5 (someday) |

---

## 🔴 Critical — closed

- ~~**#1 CVE cleanup** — `npm audit fix` done: 26 → 16 vulns. Cleared: proxy-addr (critical — rate-limiter IP spoofing), body-parser, zod, follow-redirects, qs, source-map-js, ip-address.~~ Remaining 16 = nodemailer (high, runtime → item #3, ~~now upgraded, see #3~~) + file-type/node-vibrant chain (moderate, runtime, low practical risk — parked) + minimatch/eslint chain (moderate, **dev-only** — ignore). After the #3 upgrade the remaining set is file-type/node-vibrant (parked) + dev-only minimatch/eslint.

## 🟠 High

| # | Item | File(s) | Status |
|---|---|---|---|
| ~~2~~ | ~~Unbounded `songIds` array → Mongo sequential-DoS~~ | ~~`playlist.schema.ts`, `playlist.controller.ts`~~ | ✅ DONE — `.max(50)` on both songIds schemas + single batched `Song.find({ $in })` replacing the per-ID sequential loop. Response behavior unchanged; attack ceiling now 20 req/min × 1 indexed query |
| 3 | `nodemailer` — 15 pre-auth DoS/SSRF CVEs | `package.json` | ✅ **UPGRADED 8.0.11 → 10.5.0** by owner (runtime pkg, lockfile + `@types/nodemailer` 7→8 bumped by assistant; `tsc` build green). Changelog confirmed: only breaking changes are 9.0 TLS-validation (remote-content/OAuth2/proxy paths — app uses none) and 10.0 Node ≥20 (local v22 ✅; **verify Render Node ≥20**) + TS/ESM builds (CommonJS entry kept, `service:"gmail"` unaffected). **Remaining: live OTP smoke test by owner** | done* |

## 🟡 Medium

| # | Item | File(s) | Status |
|---|---|---|---|
| ~~5~~ | ~~JWT secrets under-validated~~ | ~~`config/env.ts`, `backend/.env`~~ | ✅ DONE — `.min(32)` on both secrets + `refine(ACCESS !== REFRESH)` + placeholder check. **Both `.env` secrets rotated to 64-char hex** → dev sessions invalidated; ⚠️ mirror the two vars in Render before next deploy |
| 6 | Refresh tokens plaintext in DB (DB leak = instant session hijack) | `user.model.ts`, `auth.services.ts` | **SKIPPED BY OWNER** — fix implemented then reverted: running system has live plaintext sessions; owner prefers no re-login churn now. To redo later: bcrypt on store in `generateAuthTokens` + `bcrypt.compare` (with legacy-hash try/catch) in `refreshAccessTokenService` — that exact diff was already written once | — |
| ~~10~~ | ~~`GET /playlist/more` dead route (shadowed by `/:playlistId`)~~ | ~~`playlist.route.ts`~~ | ✅ DONE — `/more` moved above `/:playlistId` |
| 7 | `select: false` on password/refreshToken/otp | `user.model.ts` | **SKIPPED BY OWNER** — password hash in `req.user` accepted (it's a hash; toJSON strips it from all responses — verified) |
| ~~12~~ | ~~Song delete orphans cover image in Cloudinary~~ | ~~`song.services.ts`~~ | ✅ **DONE** — conditional `deleteFile` for `coverImagePublicId` added to the delete `Promise.all` (runs in parallel with audio delete; songs without a cover skip it) |
| 4 | OAuth login CSRF (no `state`; passport-oauth2 NullStore auto-verifies) — victim silently logged into attacker's Google account | `config/passport.ts`, `auth.route.ts` | **SKIPPED BY OWNER** — owner's call: app stores no sensitive data, risk deemed acceptable ("user clicked malicious link"). Fix is known and tiny if ever revisited: ~15 lines in `auth.route.ts` — `/google` sets httpOnly `oauth_state` cookie (10 min, SameSite=Lax) + passes `state` to passport; `/callback` compares cookie vs query state before passport, mismatch → `?auth=error`. Verification = one live Google login + one forged-URL test | — |
| 8 | Redis limiter: fails OPEN on any error; INCR+PEXPIREAT non-atomic; OTP-flow `redis.get` unguarded → 500s during Redis outage | `ratelimiter.middleware.ts`, `auth.services.ts`, `otp.services.ts` | **SKIPPED BY OWNER** — Redis outages deemed too rare to prioritize now; owner will design limiters with Lua/atomicity from the start in future projects. To revisit: wrap INCR+PEXPIREAT in a Lua script, fail-CLOSED decision for security-sensitive routes, try/catch around OTP-flow `redis.get` reads | — |
| ~~9~~ | ~~No graceful shutdown — SIGTERM kills in-flight refresh-token saves → "revoked" churn after deploys~~ | ~~`server.ts`, `config/shutdown.ts`~~ | ✅ DONE — entire shutdown orchestration extracted to `config/shutdown.ts` (`gracefulShutdown(server)`): signal/crash registration, `shuttingDown` guard, 25s terror timeout, `server.close()` drain. Pool teardown = `closeConnections()` in `config/config.ts` (matched with `connectDb`). `server.ts` = 3 lines (`listen` → wire → done). Crash paths route through the same drain · build green | done |
| ~~11~~ | ~~`sortBy=relevance` on non-search listing → degenerate sort + nextCursor `undefined` → page-2 permanently empty~~ | ~~`song.services.ts`~~ | ✅ DONE — non-search branch snaps `relevance → createdAt` at the top of `getSongsOrSearchSongsService` (relevance is an Atlas score, not a stored field; the sort-on-ghost-field + dead page-2 combo is now impossible). Search branch untouched — frontend keeps sending relevance for search | done |
| ~~13~~ | ~~Malformed pagination cursors → unhandled 500s~~ | ~~`playlist.schema.ts`, `like.schema.ts`, `song.services.ts`~~ | ✅ DONE — all three casting sites now reject garbage as a clean 400: playlist cursor hex-validated at zod level; like cursor date-parsable refine at zod; song createdAt-cursor guard throws `ApiError(400)` if the date conversion yields Invalid Date (song cursor `_id` was already hex-checked). Keeda input no longer reaches the Mongo constructors | done |

## ⚪ Low — closed in one sweep

| # | Item | File(s) | Status |
|---|---|---|---|
| ~~14~~ | ~~Like-toggle race → E11000 → 500~~ | `like.controller.ts`, `AddToFav.tsx` | ✅ DONE — final design = **"code one"** (owner choice): E11000 → `ApiError(409, "Song already liked", { code: DUPLICATE_REQUEST })`; mirrored `DUPLICATE_REQUEST` added to both ErrorCode enums; frontend catch silently accepts it (keeps optimistic state, no toast, no revert). Slightly weaker end-state than silent-success (UI keeps its guess instead of server truth) but chosen for explicitness: backend 2 lines + FE 4 lines |
| ~~15~~ | ~~createPlaylist race → E11000 → 500~~ | `playlist.controller.ts` | ✅ DONE — two-layer verdict, owner's final simplified design: pre-check `findOne` → formal 409 for intentional duplicates; E11000 in catch = race (owner-scoped index ⇒ winner is the user's own concurrent click, which already returned the playlist) → **same formal 409, no re-fetch**. Both duplicate paths emit one identical truthful message; never a 500 |
| ~~16~~ | ~~Ownership denials 401 instead of 403~~ | `playlist.controller.ts` ×3 | ✅ DONE — `Forbidden` on add/remove/update; stops the frontend refresh-queue misfiring on permission denials |
| ~~17~~ | ~~Float `limit`/`count` → `$limit`/`$sample` 500~~ | `song.schema.ts` ×2, `playlist.schema.ts`, `like.schema.ts` | ✅ DONE — `.int()` on all 4 pagination params |
| ~~18~~ | ~~Upload catch: cleanup errors mask original; prod silent~~ | `song.services.ts` | ✅ DONE — cleanup in try/catch (logs, keeps original error); `ApiError` re-thrown as-is; `console.error` in ALL envs (response stays sanitized) |
| ~~19~~ | ~~Cover-size checked after audio upload~~ | `song.services.ts` | ✅ DONE — size gate runs before ANY Cloudinary upload |
| ~~20~~ | ~~sendOtp email/username enumeration~~ | `otp.services.ts`, `auth.controller.ts` | ✅ DONE — missing account returns same 200 + "If an account exists, an OTP has been sent to its email" + `sentTo: null` (no email sent). NOTE: purpose-specific 409s ("Password already set", "Email already verified") still distinguish *state* of a FOUND account — pure-existence scope honored |
| ~~21~~ | ~~Login timing oracle~~ | `auth.services.ts` | ✅ DONE — `DUMMY_BCRYPT_HASH` compare burns the same ~100ms before the identical 401 on no-such-user |
| ~~22~~ | ~~JWT algorithm not pinned~~ | `auth.middleware.ts`, `auth.services.ts` | **REVERTED BY OWNER** — implemented, judged low-marginal-value (v9 defaults already restrict; symmetric-only setup), pins removed again. Kept: `{ algorithms: ["HS256"] }` = the recorded option to re-apply anytime | — |
| ~~23~~ | ~~Username min-length: zod 2 vs model 3~~ | `user.schema.ts` | ✅ DONE — `.min(3)` aligned |

## 🧹 Housekeeping

| # | Item | Status |
|---|---|---|
| ~~H1~~ | ~~Redundant `songLimiter` removed from `app.ts`~~ (kept `uploadLimiter` 10/hr — different window) | ✅ DONE |
| ~~H2~~ | ~~Stale `import { email } from "zod"` removed~~ | ✅ DONE |
| ~~H3~~ | ~~`.env.example` stale vs current `env.ts` schema~~ | ✅ DONE — regenerated with every env var (incl. previously missing `NODE_ENV`), format hints, key-generation one-liner; no real values |
| H4 | In-memory `oauthCodes` Map — multi-instance limitation | ACCEPTED (revisit if scaling) |
| H5 | Unify response envelope shapes (ApiResponse/ApiError/rateLimitResponse) | Someday/optional |
| H6 | Signed Cloudinary song URLs have no expiry | ACCEPTED (documented tradeoff) |

## ✅ Verified clean (don't re-worry)

- No IDOR (all mutating paths check ownership) · NoSQL injection clean (zod everywhere, `validate` strips unknown keys, hex-regex params) · No mass assignment · No data leaks (toJSON strips password/refreshToken/otp/otpExpiry/googleId on all paths; user projections = `{ username: 1 }`) · Error middleware sanitizes prod errors · invalidRoute ordering correct · No env fallbacks · Cloudinary audio `authenticated` · Pagination capped at 25 · Google OAuth email-verified guard · Pin logic / random songs / playlist counts correct · `src/scripts/*` import-safe · OTP purpose binding, Google-only guards, same-password no-op checks, security rate limits (earlier hardening) — all re-verified

## ⚠️ Could not verify

- Atlas Search index definition on the real cluster
- Whether frontend actually calls `GET /playlist/more` (now fixed on backend anyway)
- Runtime env values (`MAX_MUSIC_FILE_SIZE` etc.)
- `$search` wildcard behavior on exotic input

## Post-audit additions (this session, owner-requested)

- **Per-purpose OTP email copy** — `generateOtpEmail(otp, purpose)` with `OTP_PURPOSE_COPY` map (verify-email / set-password / edit-password / change-email get distinct subject/heading/intro; layout unchanged). TS union forces new purposes to define their copy.
- **`escapeHtml` in `generateWelcomeEmail`** — username was interpolated raw into HTML (markup injection into email body); now escaped. otp/resetLink/FRONTEND_URL are server-generated, left as-is.
- **Shuffle trio** (frontend-shuffle flow: fetch IDs → shuffle client-side → hydrate pages):
  - `GET /playlist/:playlistId/ids` — `songs` projection only; owner-or-public guard; private IDs not enumerable
  - `GET /song/ids` — all songs' ids (newest-first), ids-only projection; guests allowed (public content); registered above `/:id`
  - `POST /song/by-ids` — body `songIds` (1–25, hex-validated); `$in` aggregate reusing `getLikePipeline`/`getOwnerPipeline`; **returns in request order**; `authMiddlewareNotStrict` (guests shuffle the public main page — isLiked pipeline simply omitted for them, same convention as `/song` and `/pinned`)
  - `GET /like/:userId/ids` — liked song IDs, newest-first; same owner-or-owner's-favourites guard as hydrated route; `authMiddlewareNotStrict` (guests may fetch owner's); `song: { $exists: true }` filters playlist-likes
  - Route-order rule respected everywhere (`/more`, `/:userId/ids` registered above one-segment shadowers)
- **`DUPLICATE_REQUEST` wiring (like double-tap race, "code one")**: backend `POST /like/:id/toggle` E11000 → `409 { code: "DUPLICATE_REQUEST" }` (HttpError carries `code` through errorMiddleware); frontend `AddToFav.tsx` catch matches `err.response.data.code === ErrorCode.DUPLICATE_REQUEST` → silently accepts (keeps optimistic state, no toast, no revert). Interceptor has no 409 branch by design — the caller owns this code. Both ErrorCode enums stay mirrored.
- **`authMiddleware` semantics preserved**: notStrict routes that read `req.user` were audited; only `/playlist/more` (fixed public payload) is a candidate for dropping the middleware — left as-is.

## Remaining work order

1. ~~Low batch #14–#23~~ ✅ · 2. ~~H3 `.env.example` regenerate~~ ✅ · 3. `npm run lint` — final gate (build ✅ green)
2. Low batch: #14–#23 (~1 h, mostly minutes each)
3. ~~#3 nodemailer~~ ✅ upgraded by owner (build green) — **owner must: live OTP smoke test + verify Render Node ≥20 + mirror rotated JWT secrets in Render**
4. H3 `.env.example` regenerate
5. Finish: full `npm run build` (✅ already re-run green after #3/@types bump, validating all 2025-session source changes) + lint
