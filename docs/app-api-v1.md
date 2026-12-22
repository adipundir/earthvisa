# Earth Visa app API, v1 (the contract)

Status: authoritative for the iOS app 1.0 and the server on branch `app/v1`.
Both sides build against THIS file. If the code and this file disagree, one of
them is a bug; fix the code or change this file in the same commit.

Product in one line: an Atlys-style visa service. Pick a destination, see the
price and the usual decision time, apply for one or more travellers (passport
scan, photo, documents), pay once, Earth Visa operators file it, the app tracks
it and delivers the visa PDF. Honest copy: estimates are estimates, nothing is
guaranteed, the government decides.

## 0. Conventions

- **Base URL**: `https://earthvisa.in` (apex). Never `www` (it 301s to the apex,
  which turns POSTs into GETs). DEBUG builds may override with `-evAPI <url>`.
- **Auth**: `Authorization: Bearer <session token>`. 32 random bytes,
  base64url, 180 days, stored hashed. Unchanged.
- **JSON** everywhere, camelCase keys in API bodies. Form answers keep the
  form's own snake_case paths.
- **Errors**: `{ "error": "<human sentence>", "code": "<machine code>", ...extras }`.
  - `401 unauthenticated` → the token is dead; client clears it.
  - `503 unavailable` (or a more specific `*_unavailable`) → transient/server;
    client keeps the token and offers retry.
  - Canonical codes are listed per endpoint and collected in section 12.
- **Money**: integer minor units + ISO currency (`"INR"`). Never floats.
- **Dates**: calendar dates `YYYY-MM-DD`; instants ISO-8601 UTC with `Z`.
- **Caching**: every `/api/*` response that depends on the token sends
  `Cache-Control: no-store` (including 401/404). Public catalog responses may be
  cached (`/api/corridors`, `/api/auth/methods`).
- **Idempotency**: `POST /api/checkouts` and `POST /api/applications` accept an
  `Idempotency-Key` header (UUID). Same key + same account + same endpoint within
  24 h returns the first response. Uses the existing `idempotency_keys` table.

## 1. Auth

| Method/path | Body | 200 | Errors |
|---|---|---|---|
| `GET /api/auth/methods` (public) | - | `{apple: true, email: bool, phone: bool}` | - |
| `POST /api/auth/apple` | `{identityToken, rawNonce?, authorizationCode?, fullName?, email?}` (`rawNonce` required when the token carries a `nonce`, which must be its SHA-256 hex) | `{token, account}` | 400 `bad_request`; 401 `apple_invalid`; 503 |
| `POST /api/auth/email/start` | `{email}` | `{ok: true}` | 400 `invalid_email`; 429 `rate_limited` `{retryAfter}`; 503 `email_unavailable` |
| `POST /api/auth/email/verify` | `{email, code}` | `{token, account}` (account created on first verify) | 400 `invalid_email`, `code_incorrect` `{attemptsRemaining}`, `code_expired` (also: already used, or burned by 5 wrong tries); 429 `rate_limited` `{retryAfter}` (address locked, or too many wrong codes from this network) |
| `POST /api/auth/email/link` (token) | `{email, code}` | `{account}` | 409 `email_taken`; same code errors |
| `POST /api/auth/phone/{start,verify,link}` | unchanged | unchanged (`link` now returns `{account}`) | `503 phone_unavailable` when SMS is not configured |
| `GET /api/auth/me` (token) | - | `{account}` | 401 |
| `PATCH /api/auth/me` (token) | `{displayName?: string\|null}` (trimmed, inner spaces collapsed, max 120; empty or null clears) | `{account}` | 400 `invalid_display_name` |
| `POST /api/auth/signout` | token optional; header `X-Device-Token` optional | `{ok: true}` | - |
| `DELETE /api/auth/sessions` (token) | - | `{ok: true, revoked: n}`: every session of the account (this one included) and every push device are revoked | 401; 503 |
| `DELETE /api/auth/account` (token) | - | `{ok: true}` | 401; 503 |

`account` = `{id, email|null, emailVerified: bool, phone|null, displayName|null, createdAt}`.

Rules:
- Email codes: 6 digits, 10 min, 5 attempts, hashed, rate limit 5/email/h and
  20/IP/h (only allowed requests count). Sent with the shared email sender
  (section 9), subject `Your Earth Visa code: 123456`. A new code replaces the
  previous one. IPv6 clients are rate-limited per /64.
- Wrong codes are also counted in a log that a new code does not reset: 30
  wrong codes for one address in 24h lock it (start, verify and link all answer
  429 `rate_limited`, even for the right code) until the oldest counted failure
  is 24h old; 30 wrong codes from one IP (/64) in an hour refuse further
  verifies from it for the hour. Operator reset:
  `DELETE FROM auth_email_failures WHERE email = '<address>'`.
- `emailVerified` is true only for an address proved by an email code or by
  Apple's signed `email_verified` claim. Only verified addresses identify an
  account (one account per verified address) and only they receive mail.
  First Apple sign-in whose verified address already has an email-code
  account attaches to that account.
- **Review login**: if `REVIEW_EMAIL` and `REVIEW_CODE` (6 digits) are both set,
  `email/start` for exactly that address sends nothing, skips the per-address
  limit, and arms `REVIEW_CODE`; `email/verify` then accepts exactly that code
  (normal 10 min / 5 attempts; a correct code is not used up, so several
  reviewers can sign in). Asking again while the code is live does not reset
  its attempts. 10 wrong codes in 24h lock the review address (the right code
  is refused too) until 24h pass or an operator runs
  `DELETE FROM auth_email_failures WHERE email = '<review address>'` and
  `DELETE FROM auth_email_codes WHERE email = '<review address>'`. Keep
  `REVIEW_EMAIL` unguessable and out of every repo, and unset both when no
  review is in progress. For App Review only. One without the other refuses
  start.
- **Dev**: outside production, `email/start` also logs the code to the server
  console, and succeeds without an email transport.
- Apple: if `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (and
  `APPLE_TOKEN_ENC_KEY`, 32 bytes base64) are set, the server exchanges
  `authorizationCode` for a refresh token (AES-256-GCM encrypted) and
  `DELETE /api/auth/account` revokes it at Apple. Absent config = no exchange;
  partial config refuses start. Exchange failure never fails the sign-in.
- Filing no longer requires a phone. It requires a signed-in account; contact
  details are collected in the form.
- Account deletion (one statement) also: deletes devices, queues every stored
  document object in `storage_deletions` (deleted inline best effort, then by
  the cron sweep), deletes pending outbox rows of the notification topics for
  that account.
- Signout with `X-Device-Token` also deletes that device, only when it belongs
  to the session's account.

## 2. Catalog

`GET /api/corridors?residence=IND` (public; `residence` optional, default all)

```json
{ "corridors": [ {
  "id": "uuid", "residenceIso3": "IND", "destinationIso3": "VNM",
  "visaProductId": "vnm-evisa-90d-single", "visaType": "e-Visa",
  "displayName": "Vietnam e-Visa, 90 days, single entry",
  "channel": "eta" | "e_visa" | "embassy" | "vfs",
  "govtFeePaidBy": "applicant" | "earthvisa",
  "govtFeeMinor": 260000, "serviceFeeMinor": 99900, "currency": "INR",
  "processingDaysMin": 3, "processingDaysMax": 5, "processingDaysP50": 4,
  "maxStayDays": 90, "validityDays": 90, "entries": "single" | "multiple" | null,
  "refusalRateBp": null,
  "documents": [ {"kind": "passport_bio_page", "label": "Passport bio page", "required": true, "help": null},
                 {"kind": "photograph", "label": "Photo", "required": true, "help": "White background"} ]
} ] }
```

Only open corridors with a published form are listed. Any field may be `null`
when the data does not publish it; the app omits what is null, never invents.
Prices are per traveller and are what the checkout charges.

## 3. Applications (token)

One application = one traveller. Travellers on one trip share a `groupId`.

| Method/path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/applications` | - | `{applications: ApplicationSummary[]}` newest first | 401 |
| `POST /api/applications` | `{residenceIso3, destinationIso3, visaProductId, intendedEntryAt?, groupId?}` | 201 `{application}` | 400 `invalid_*`; 404 `group_not_found`; 409 `group_mismatch` (other corridor); 422 `corridor_unavailable`; 429 `application_limit` (50 open applications, or 50 started in 24h) |
| `GET /api/applications/:id` | - | `{application}` | 404 `not_found` |
| `PATCH /api/applications/:id` | `{answers: {...}}` top-level sections, each REPLACES that section | `{application}` | 400 `invalid_answers`; 409 `not_editable`; 413 `answers_too_large` |
| `POST /api/applications/:id/validate` | - | `{ok: true}` | 422 `incomplete` `{fields: FieldError[]}` |
| `POST /api/applications/:id/withdraw` | `{reason?}` | `{application}` | 409 `not_withdrawable` |
| `POST /api/applications/:id/respond` | `{message?}` | `{application}` (blocked → previous state) | 409 `not_blocked` |
| `POST /api/applications/:id/documents` | `{kind, requirementId?, contentType, byteSize, filename?}` | 201 `{document, upload: UploadTicket}` | 409 `not_editable`; 422 `unsupported_type` `{allowed}`, `too_large` `{maxBytes}`, `too_small` `{minBytes}`, `document_limit` (40 per application), `storage_limit` (1 GB of documents per account); 429 `rate_limited` (120 tickets per account per hour); 503 `storage_unavailable` |
| `POST /api/applications/:id/documents/:docId/complete` | - | `{document}` | 422 `upload_missing`, `upload_mismatch` (size/type sniff) |
| `GET /api/applications/:id/documents/:docId/url` | - | `{url, expiresAt}` (signed GET, 5 min) | 404; 409 `not_uploaded` |
| `DELETE /api/applications/:id/documents/:docId` | - | 204 | 409 `not_editable` |

Editable states: answers and applicant documents may change in `draft`,
`collecting` and `blocked`. Withdraw allowed in `draft`, `collecting`, `ready`
(after payment and before filing: full refund is initiated).

`FieldError` = `{path: "/applicant/surname" (JSON pointer), message, rule}`.

`UploadTicket` = `{url, method: "PUT", headers: {k: v}, expiresAt}`. The client
PUTs the exact bytes with exactly those headers, then calls `.../complete`.

`ApplicationSummary`:
```json
{ "id": "uuid", "referenceCode": "EV-K7M2-Q9RT", "groupId": "uuid",
  "state": "draft|collecting|ready|submitted|in_progress|blocked|approved|refused|outcome_unknown|withdrawn",
  "attemptNo": 1, "corridor": CorridorSummary,
  "travellerName": "Aditya Pundir" | null,
  "quotedGovtFeeMinor": 260000, "quotedServiceFeeMinor": 99900, "quotedCurrency": "INR",
  "payment": {"state": "unpaid|pending|paid|refund_pending|refunded", "amountMinor": 359900, "refundAmountMinor": 0, "currency": "INR", "paidAt": null, "checkoutId": null},
  "actionRequired": {"message": "...", "requestedAt": "...", "documentKinds": ["bank_statement"]} | null,
  "intendedEntryAt": "2026-12-20" | null, "documentCount": 2,
  "submittedAt": null, "decidedAt": null, "createdAt": "...", "updatedAt": "..." }
```

`Application` = summary + `{answers, form: FormVersionRef, documents: DocumentRecord[], outcomeDocuments: DocumentRecord[], events: StatusEventRecord[]}`.

`DocumentRecord` = `{id, kind, requirementId|null, origin: "applicant"|"operator", filename|null, contentType, byteSize, status: "awaiting_upload"|"uploaded"|"rejected", scanState, uploadedAt|null, createdAt}`.

`StatusEventRecord` unchanged: `{id, kind, fromState, toState, actorType, summary, detail, at}`.
Operator requests show as `kind: "contact"` events with `detail: {message, documentKinds}`.

State machine:
```
draft → collecting (first PATCH)
collecting → ready            (checkout paid; or total 0)
ready → submitted → in_progress → approved | refused | outcome_unknown   (operator)
ready | submitted | in_progress → blocked (operator asks for something)
blocked → previous state      (applicant: POST /respond)
draft | collecting | ready → withdrawn (applicant)   any → withdrawn (operator)
```

## 4. Checkouts and payments (token)

| Method/path | Body | Success | Errors |
|---|---|---|---|
| `POST /api/checkouts` | `{applicationIds: [uuid, ...]}` (1 to 9, distinct) | 201 `{checkout}` | 400 `bad_request` (malformed ids, mixed currencies); 404 `not_found` `{applicationIds}` (not yours or missing); 422 `incomplete` `{applications: [{applicationId, fields: FieldError[]}]}`; 409 `not_payable` `{applicationIds}`; 503 `payments_unavailable` |
| `GET /api/checkouts/:id` | - | `{checkout}` | 404 `not_found` |
| `POST /api/checkouts/:id/razorpay/verify` (pay token, no session) | `{t, razorpay_order_id, razorpay_payment_id, razorpay_signature}` or `{t, failed: true, reason?}` | `{checkout}` | 400 `bad_request`, `invalid_signature`; 404 `not_found` (bad token); 409 `payment_not_captured` `{paymentStatus}`; 503 `payments_unavailable` |
| `POST /api/webhooks/razorpay` (Razorpay) | raw event | `{ok: true}` | 400 `invalid_signature`; 503 |

`checkout` = `{id, state: "pending"|"paid"|"failed"|"expired", amountMinor, currency, items: [{applicationId, travellerName, govtFeeMinor, serviceFeeMinor}], payUrl|null, expiresAt}`.

- All applications must be the caller's, in `draft`/`collecting`, valid against
  their form (same validation as `/validate`), and not already paid.
- Price per item = the application's quoted fees. The government fee is charged
  only when the corridor's `govtFeePaidBy` is `earthvisa` (we pay the
  government); for `applicant` the item's `govtFeeMinor` is 0 and only the
  service fee is charged.
- Total 0 → checkout is created `paid` immediately and applications move to `ready`.
- Otherwise `payUrl` = `https://earthvisa.in/pay/<checkoutId>?t=<payToken>`
  (`payToken`: HMAC-signed, not the session token; the link works for 30 min,
  i.e. while the checkout is `pending` and before `expiresAt`). `GET` returns
  the same `payUrl` while that holds, else `null`. The app opens it in an
  in-app WKWebView sheet. The page runs Razorpay Checkout (UPI shown first, then
  cards, netbanking, wallets).
- On success the page verifies, then navigates to
  `earthvisa://checkout/<id>?status=paid`. Failure/cancel →
  `status=failed|cancelled`; `status=pending` when the page could not confirm
  the payment (network) and the server will learn it from the webhook. The app
  intercepts the `earthvisa` scheme, closes the sheet, and `GET`s the checkout
  (truth = server), whatever `status` said. In a plain browser the page shows
  the outcome and a "Return to the app" link.
- A new checkout for an application expires any older unpaid checkout holding
  it and voids its pending payment. `failed` and `expired` are not terminal: a
  payment the customer completes later on that order still lands (and
  supersedes the newer unpaid checkout). If the applications no longer need it
  (paid elsewhere, withdrawn), the checkout still reads `paid` and the money is
  refunded in full automatically.
- Webhook `POST /api/webhooks/razorpay` (`X-Razorpay-Signature`, HMAC-SHA256 of
  the raw body with `RAZORPAY_WEBHOOK_SECRET`) handles `payment.captured`,
  `order.paid`, `payment.authorized` (captured if the account uses manual
  capture), `payment.failed`, `refund.processed`, `refund.failed`. Idempotent;
  unknown events and foreign orders are acknowledged with 200.
- Paid → each application `collecting → ready` (status events `payment` +
  `transition`, actor `system`), `payments` row `captured` (one per application,
  `collection_mode earthvisa_collects`, `provider_ref <order_id>:<application_id>`,
  `checkout_id`), ledger groups `charge` and `capture` (each sums to 0; cash
  captured = checkout amount), outbox `application.paid` + `application.ready`
  `{accountId, applicationId, referenceCode, checkoutId}`.
- Refunds: `refunds` rows in state `pending` (written by withdraw, by an
  operator recording a refusal, or by an unneeded payment) are sent by `processRefunds()` (`src/lib/payments/refunds.ts`,
  run by `POST /api/cron/outbox` and after payments) with
  `X-Refund-Idempotency: <refund id>`; settled on Razorpay's response or the
  `refund.processed` webhook. The payment becomes `refunded` once refunds cover it
  in full. A refusal refunds the Earth Visa fee only, so after it the payment reads
  `refund_pending` and then `paid` again, with `payment.refundAmountMinor` (pending +
  succeeded refunds) equal to the service fee; `refunded` always means the whole
  amount came back.
- Config: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`,
  all or none (partial = refuse start). Absent → 503 `payments_unavailable`
  (except total-0 checkouts). A `rzp_test_` key with `NODE_ENV=production` is
  refused unless `PAYMENTS_ALLOW_TEST_KEYS=1` (staging). `PAYMENTS_BASE_URL`
  overrides the pay link origin (default: the apex in production, the request
  origin elsewhere).
- Dev: `PAYMENTS_PROVIDER=test` (refused when `NODE_ENV=production`) renders a
  pay page with "Pay (test)" and "Fail (test)" buttons that drive the same
  verify path with a test signature.

## 5. Devices and notifications (token)

| Method/path | Body | Success |
|---|---|---|
| `POST /api/devices` | `{token: "<hex APNs token>", platform: "ios", environment: "sandbox"|"production", bundleId}` | 204 (400 `bad_request`) |
| `DELETE /api/devices/:token` | - | 204; 404 `not_found` when this account has no such device |

Call `POST /api/devices` on every launch with push permission. A token
already registered to another account moves to the caller. `bundleId` is the
APNs topic; `environment` picks the APNs host (sandbox for Xcode builds).
Tokens APNs reports dead (410, BadDeviceToken) are deleted server side.

Push payload: `{"aps": {"alert": {"title", "body"}, "sound": "default", "thread-id": "<applicationId|enquiryId>"}, "route": "application:<id>" | "enquiry:<id>"}`.
The app opens `route` on tap (same vocabulary as DEBUG `-evRoute`).

## 6. Enquiries

Unchanged from today (`/api/enquiries`, `/:id`, `/:id/messages`), plus: operator
replies come from the ops API and set state `replied`; outbox `enquiry.replied`.

## 7. Ops API (operators)

Web console at `/ops` (noindex, `Disallow: /ops` in robots, not in sitemap).
JSON API at `/api/ops/*`. Auth: cookie `ev_ops` (HttpOnly, Secure in prod,
SameSite=Lax, 12 h, session stored hashed in `ops_sessions`) from email-code
sign-in restricted to `OPS_EMAILS` (comma list, case-insensitive), OR
`Authorization: Bearer $OPS_API_TOKEN` when that env is set (>= 32 chars;
automation and UI tests). A bearer header, when present, decides alone (a bad
bearer is 401 even with a valid cookie). Removing an address from `OPS_EMAILS`
ends its live sessions. Operators are rows in `operators` (not `accounts`); the
token acts as one `kind: "api"` operator. `status_events.actor_id`,
`access_log.operator_id` and `refunds.initiated_by` hold the operator id.
Neither env set = every `/api/ops` route answers 503 `unavailable`; set but
malformed = the server refuses to start. No credentials = 401 `unauthenticated`.
Every response is `Cache-Control: no-store`.

Every read of applicant data writes `access_log` BEFORE the data is returned:
`list` (one row per listed application or enquiry), `read` (detail),
`download` (each signed document URL handed out).

| Method/path | Body | Result |
|---|---|---|
| `POST /api/ops/auth/start` | `{email}` | `{ok: true}` always (sends only to allowlisted; 5 codes/email/h) |
| `POST /api/ops/auth/verify` | `{email, code}` | sets cookie, `{ok: true}`; 400 `code_incorrect` `{attemptsRemaining}`, `code_expired` (also for addresses off the list), `bad_request` |
| `POST /api/ops/auth/signout` | - | clears cookie, deletes the session |
| `GET /api/ops/applications?state=a,b&q=` | - | `{applications: [ApplicationSummary + {accountId, accountEmail, governmentReference}]}`; `state` = comma list, omitted = all; `q` matches reference, traveller name, account email |
| `GET /api/ops/applications/:id` | - | `{application}`: Application + the operator fields; every `uploaded` document in `documents` and `outcomeDocuments` carries `url` + `urlExpiresAt` (signed GET, 5 min) |
| `GET /api/ops/applications/:id/documents/:docId` | - | 302 to a fresh signed GET (console previews; logs a `download`); 404 unless uploaded and of this application |
| `POST /api/ops/applications/:id/transition` | `{to, note?, governmentReference?, message?, documentKinds?}` | `{application}`; 400 `message_required` (`to=blocked` without `message`), `bad_request`; 409 `invalid_transition` `{state}` |
| `POST /api/ops/applications/:id/outcome-documents` | `{kind: "visa"|"refusal_letter"|"receipt"|"other", filename, contentType, byteSize}` | 201 `{document, upload}`; 409 `not_editable` (state not submitted/in_progress/approved/refused/outcome_unknown); 422 like section 3 |
| `PUT /api/ops/applications/:id/outcome-documents/:docId/content` | raw bytes | 204; the console's upload path (server forwards to the signed URL, so the bucket needs no browser CORS); 422 `upload_mismatch` on size |
| `POST /api/ops/applications/:id/outcome-documents/:docId/complete` | - | `{document}` (size + magic bytes checked, then outbox `application.outcome_ready`; idempotent); 422 `upload_missing`, `upload_mismatch` (row `rejected`, object deleted) |
| `GET /api/ops/enquiries?state=a,b` | - | `{enquiries}` (+ `accountId`, `accountEmail`); default `new,in_progress` |
| `GET /api/ops/enquiries/:id` | - | `{enquiry}` with `messages` and `answers` |
| `POST /api/ops/enquiries/:id/messages` | `{body, close?: bool}` | `{enquiry}` (state `replied`, or `closed` with `close`); empty `body` only with `close` (closes, sends nothing); 400 `message_required`, `message_too_long` (4000) |
| `GET /api/ops/corridors?q=` | - | `{corridors}`: all corridors incl. closed, every column camelCased + `hasPublishedForm`, `liveApplications` |
| `PATCH /api/ops/corridors/:id` | `{isOpen?, closedReason?, govtFeeMinor?, serviceFeeMinor?, processingDaysP50?}` | `{corridor}`; opening clears `closedReason` unless one is sent; fees 0..100000000 minor units; p50 0..365 or null |

Transitions allowed for operators: `ready→submitted`, `submitted→in_progress`,
`ready|submitted|in_progress→blocked`, `submitted|in_progress→approved|refused|outcome_unknown`,
`any non-final→withdrawn`. Each is one statement: conditional UPDATE, a
`transition` status event (actor `operator`, `detail: {note?, governmentReference?}`;
the applicant can see the note), outbox rows. `submitted` sets `submittedAt`
(and `governmentReference` when given); decisions set `decidedAt`. `blocked`
also writes a `contact` event `detail: {message, documentKinds}` (the app's
`actionRequired`). Withdrawing from `ready` with a captured payment inserts a
pending `refunds` row for the full amount (`withdrawn_before_filing`); later
withdrawals are settled by hand. `refused` with a captured payment inserts a
pending `refunds` row for the service fee only (`refusal`, once per payment,
skipped when the service fee is 0); the government fee is not refunded. Its
`application.transition` payload then carries `serviceFeeRefundMinor`, and the
applicant push says the Earth Visa fee is being refunded. Outbox payloads (all carry `accountId`,
`applicationId`, `referenceCode`, `destinationIso3`, `corridorName`):
`application.transition` `{from, to, actor: "operator"}`,
`application.action_required` `{message, documentKinds}`,
`application.outcome_ready` `{documentId, kind}` (when an outcome document
completes); `enquiry.replied` `{accountId, enquiryId, referenceCode, messageId, state}`.

## 8. Forms (data, pinned per application)

JSON Schema (draft 2020-12) + UI schema. Answers are nested objects addressed by
dotted `path` in the UI schema and JSON pointers in errors.

Well-known paths every e-visa form uses (the app enhances these natively):
- `applicant.surname`, `applicant.given_names`, `applicant.sex` (`M|F|X`),
  `applicant.date_of_birth`, `applicant.place_of_birth`,
  `applicant.nationality_iso3`, `applicant.country_of_residence_iso3`,
  `applicant.passport_number`, `applicant.passport_issue_date`,
  `applicant.passport_expiry_date`, `applicant.passport_place_of_issue`
- `contact.email`, `contact.phone_e164`
- `travel.arrival_date`, `travel.departure_date`, `travel.purpose`
- `documents.<kind>` = `{document_id: uuid, filename?, content_type?}` - the app
  writes this after `complete` succeeds; `photograph` and `passport_bio_page`
  are well-known kinds.

UI schema:
```json
{ "version": 2, "submit_label": "...",
  "steps": [ { "id": "trip", "title": "...", "subtitle": "...", "scope": "trip" | "traveller",
      "blocks": [ {"kind": "notice", "tone": "info"|"warn", "text": "..."},
                  {"kind": "fields", "fields": [ {
                     "path": "applicant.surname", "label": "Surname",
                     "widget": "text|name|date|country|choice|boolean|integer|money|document|fixed",
                     "optional": false, "help": "...", "warn": "...", "placeholder": "...",
                     "options": [{"value": "M", "label": "Male"}],
                     "visibleWhen": {"path": "stay.type", "equals": "hotel"},
                     "prefill": "account.email" | "trip.arrival_date",
                     "document": {"kind": "photograph", "accept": ["image/jpeg", "image/png", "application/pdf"]} } ] } ] } ] }
```
- `scope: "trip"` steps are answered once per group and copied into every
  traveller's answers; `"traveller"` (default) steps are per person.
- Unknown widgets render as read-only text; unknown block kinds are skipped.

## 9. Server internals shared between slices

- **Email**: `src/lib/email/send.ts` exports `sendEmail({to, subject, text, html?})`
  (transport: Resend if `RESEND_API_KEY` + `EMAIL_FROM`, else Gmail API if
  `GMAIL_*` + `EMAIL_FROM`, else throws `EmailUnavailableError`),
  `isEmailConfigured()`. `src/lib/email/template.ts` `renderEmail({heading,
  paragraphs, action?, code?})` gives the branded `{html, text}`. Earthling
  mail is sent through `sendEmail`.
- **Storage**: `src/lib/filing/storage.ts` exports `ObjectRef = {bucket, key}`
  (stored as `documents.s3_bucket` / `s3_key`; bucket `"local"` = local driver),
  `newObjectRef(applicationId, ext)`, `signUpload(ref, {contentType, byteSize, origin?})`
  -> `UploadTicket`, `signDownload(ref, {filename?, contentType?, origin?, ttlSeconds?})`
  -> `{url, expiresAt}` (attachment, default 300 s), `statObject(ref)` ->
  `{byteSize, contentType}|null`, `readHead(ref, n)`, `deleteObject(ref)` (idempotent),
  `verifyUploadedObject(ref, {contentType, byteSize})` -> `"ok"|"missing"|"mismatch"`
  (size + magic bytes), `checkUploadRequest(contentType, byteSize)`,
  `StorageUnavailableError` (503 `storage_unavailable`), `UploadRejectedError`.
  `origin` (pass `new URL(req.url).origin`) only matters to the local driver.
  Drivers: `gcs` (prod; existing KMS + V4 signing; `STORAGE_DRIVER=gcs` or implied by
  the `GCS_DOCS_*` vars) and `local` (dev only: `STORAGE_DRIVER=local`, files in
  `<repo>/.data/uploads`, HMAC tokens (`STORAGE_LOCAL_SECRET` or a key generated next
  to the files) served by `/api/dev/storage/[token]` (PUT, GET); refused when
  `NODE_ENV=production`, and the server refuses to start with it). Removing a document
  row queues its object in `storage_deletions` in the same statement.
- **Validation**: `src/lib/filing/validate.ts` exports `validateAnswers(form, answers)`
  and `validateApplication(accountId, applicationId): Promise<FieldError[]>` (`[]` =
  valid; checks the pinned form's JSON Schema and that every
  `documents.<kind>.document_id` is an uploaded applicant document of that kind on
  that application). `/validate` and the checkout both use it.
- **Outbox**: rows `{topic, payload, application_id?, dedupe_key?}`. Payload
  always includes `accountId` (operator-only topics `enquiry.created` /
  `enquiry.message` may omit it). Ids: `applicationId` or `enquiryId`.
  `application.transition` payload: `{from, to, actor: "operator"|"applicant"}`
  (`applicant` moves are not announced; `to: blocked` is announced by
  `application.action_required`). `application.outcome_ready`: `{documentId,
  kind}`. Topics: `application.ready`, `application.paid`,
  `application.transition`, `application.action_required`,
  `application.outcome_ready`, `enquiry.created`, `enquiry.message`,
  `enquiry.replied`. Processor `src/lib/notify/outbox.ts` (email + APNs):
  claims with `FOR UPDATE SKIP LOCKED`, sends email first (an email failure
  retries with backoff, max 10 attempts), then push (push failures are noted
  in `last_error`, not retried). Other slices call `kickOutbox()` via
  `after()`; the guarantee is `POST /api/cron/outbox`.
- **Cron**: `POST /api/cron/outbox` (`Authorization: Bearer $CRON_SECRET`,
  >= 32 chars; absent = 503, wrong = 401). Each call: outbox batch,
  `processRefunds()` (payments), stored-file deletion sweep
  (`storage_deletions`), housekeeping (expired or burned codes, expired
  sessions, rate-limit rows older than 24 h, published outbox rows older than
  30 days). Schedule it every minute on the apex host.
- **Stored-file deletion queue**: table `storage_deletions (bucket,
  object_key, reason)` unique on (bucket, object_key), created by
  `init-auth-db.mjs`. Insert in the same statement as the row delete
  (`ON CONFLICT DO NOTHING`); `drainStorageDeletions()` in
  `src/lib/auth/deletion.ts` calls `deleteObject` and removes the row.
- **APNs**: `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`
  (default `in.earthvisa.app`). Absent = no push, email still sent. Partial =
  refuses start.
- **Ops alerts**: `OPS_NOTIFY_EMAIL` receives `application.ready` (paid, ready
  to file), `enquiry.created` and `enquiry.message`: reference code and a
  console link only, no applicant details.

## 10. Universal links

`/.well-known/apple-app-site-association` (200, `application/json`, no
redirect, `Cache-Control: public, max-age=86400`) with `applinks` for appID
`66886UQDD3.in.earthvisa.app` (`components` format), paths `/passport/*/*`
and `/visa/*`. `webcredentials` same appID.

## 11. Copy rules (both sides)

No "guaranteed", "approved for sure", approval odds or delivery promises.
Decision times are "usually decided by <date>". No em or en dashes in any
user-visible string. Green means visa-free only. Brand red only on actions.

## 12. Error codes

`bad_request`, `unauthenticated`, `not_found`, `invalid_email`, `invalid_phone`,
`invalid_answers`, `invalid_residence`, `invalid_destination`,
`invalid_visa_product`, `invalid_entry_date`, `invalid_display_name`,
`code_incorrect`, `code_expired`, `rate_limited`, `apple_invalid`,
`email_taken`, `phone_taken`, `corridor_unavailable`, `group_not_found`,
`group_mismatch`, `application_limit`, `document_limit`, `storage_limit`,
`not_editable`, `not_withdrawable`, `not_blocked`,
`not_payable`, `not_uploaded`, `incomplete`, `unsupported_type`, `too_large`,
`too_small`, `upload_missing`, `upload_mismatch`, `answers_too_large`,
`invalid_transition`, `message_required`, `message_too_long`,
`unavailable`, `email_unavailable`, `phone_unavailable`, `payments_unavailable`,
`storage_unavailable`.
