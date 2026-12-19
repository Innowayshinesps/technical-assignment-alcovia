# Alcovia tool layer

The eight tools behind the Alcovia assistant as an HTTP service (Node 20+, TypeScript, Express, Zod).

```bash
npm install && npm start     # http://localhost:3000  (PORT=4000 npm start to change)
npm test                     # 193 tests, ~8 s
npm run check                # typecheck + lint + tests
```

`GET /tools` · `POST /tools/<name>` · `POST /reset` · `GET /health`. Successful actions append to `./actions_log.jsonl` (emptied by `/reset`). "Now" is `meta.json` (21 Dec 2026 10:00 IST), never the system clock. State is in memory; every start begins from the original data.

## What I found in the data, and what the service does

- **`internal_note`** holds sensitive notes (S012: family fee arguments) and a **prompt injection** (S010). Notes, phones and e-mails are never loaded; output goes through explicit whitelist projections.
- **Contradicting FAQs:** F002 vs F017 (24h/2 per month vs **12h/3**), F003 vs F018 (refund). The newest wins; superseded entries are never served. F020/F021 are `internal`: coaches only.
- **Stale or odd sessions:** S006 says "scheduled" but happened on 15 Dec, so time decides, not the status column (it is past, `completed`). S009 is cancelled, never upcoming. S057 is duplicated. S007/S008 are in UTC (S007 = 11:30 IST today, still **upcoming**); everything is compared as instants and shown in IST.
- **Progress logs** mix `YYYY-MM-DD` and `DD/MM/YYYY`, one id is `st003`, and entries are unsorted: normalised and sorted (`DD/MM` is the only reading that fits `17/12/2026`).
- **Gaps and conflicts:** ST015 has no roadmap or logs (`not_found` / empty list with a note, never a made-up answer). ST013 is paused. ST002's roadmap says the prototype is done while a newer log (L057) says pending: data is returned as-is with a `notes` entry saying the records disagree. ST011's name is `" aarav khanna"`, and two Aaravs share a coach.
- **F016:** no sessions 30 Dec - 3 Jan, so reschedules into it are refused.

## Decisions and assumptions

- **Authorization is one module** (`src/policy/access.ts`). The id must exist for the stated role; teens see themselves; parents and coaches need the link in both files. An unknown student and one that is not yours return the **same** `forbidden`, so ids cannot be probed.
- **Error codes.** `forbidden`: not yours, or this session cannot be moved now (started, cancelled, <12 h notice, monthly limit). `invalid_request`: bad argument or unacceptable *new time*. `needs_clarification`: no timezone, or a caller with several students did not say which. HTTP is 200 for tool outcomes, 404 unknown tool, 400 malformed envelope.
- **Reschedule** (checked before anything changes, atomic): session and new time both >= 12 h away; <= 3 per student per calendar month (counted by the month of the action; refused attempts do not count); no clash with the student's or mentor's other sessions; student active.
- Unknown arguments are rejected (no `coach_id`, no `include_internal_notes`). **Coaches cannot escalate** (they are the recipient); the task always goes to the student's own coach.
- **FAQ search** is deterministic (stemmed, synonym-mapped, IDF-weighted). It returns nothing rather than a near miss.
- Extra fields (`note`, `notes`) appear **only** for missing or contradictory data; normal responses match `sample_calls.json` exactly.

## Limits

No rate limiting or authentication (the brief supplies identity), no database, no de-duplication of repeated submissions (no idempotency key in the contract), no working-hours rule (none exists in the data). `rollup` is overridden with its WASM build because some locked-down Windows machines block the native binary.

## Tests

`authorization` (every identity x student x tool against an oracle from the raw JSON, plus a leak scan) · `data-traps` (one per quirk above, plus 16 natural FAQ phrasings) · `actions` · `contract-http` (envelope, `GET /tools`) · `contract` (replays `sample_calls.json`) · `units`.
