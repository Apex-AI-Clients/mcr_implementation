# MCR Partners × Apex AI — Document Upload Portal

> Claude Code instruction file. Read this before writing any code in this project.

---

## Project Overview

A two-sided B2B web application built on Next.js 16 App Router. **MCR staff** manage clients and track document completeness via an admin panel. **Clients** upload financial documents via a password-protected portal. An **AI layer** (Claude Sonnet) classifies each upload, identifies financial years, and scores completeness.

Authentication is Supabase Auth (email + password) for **both** sides:

- **Admins** — pre-created in Supabase, sign in at `/admin/login`.
- **Clients** — invited by an admin via `supabase.auth.admin.inviteUserByEmail()`. Supabase sends the invite email from its built-in SMTP. The client clicks it, lands on `/portal/set-password`, sets a password, and is dropped into the portal. On future visits they sign in at `/portal/login` with their email + password.

Role separation is enforced via `auth.users.app_metadata.role` — clients are tagged `role: 'client'`, admins have no `role` or `role !== 'client'`. The proxy (`src/proxy.ts`) redirects mismatched users to the correct side. There is no automated reminder system in the current build.

The portal must feel premium and non-technical — MCR's word is "exclusive".

---

## Project Structure

Do not invent file paths. Every file lives exactly here:

```
mcr_implementation/
├── CLAUDE.md
├── .env                          # Never commit. Keys listed in .env.example
├── .env.example                  # Committed. All keys, no values
├── next.config.ts
├── tailwind.config.ts
├── tsconfig.json
├── vitest.config.ts
├── supabase/
│   ├── config.toml
│   └── migrations/
│       ├── 0001_initial_schema.sql
│       ├── 0002_portal_overhaul.sql
│       └── 0003_supabase_auth_clients.sql
├── .claude/
│   └── skills/
│       ├── new-migration/SKILL.md
│       ├── seed-client/SKILL.md
│       ├── classify-doc/SKILL.md
│       ├── smoke-test/SKILL.md
│       └── type-audit/SKILL.md
└── src/
    ├── app/
    │   ├── layout.tsx                        # Root layout
    │   ├── globals.css
    │   ├── (admin)/                          # Route group — MCR staff only
    │   │   ├── layout.tsx                    # Admin shell: sidebar, auth guard
    │   │   └── admin/
    │   │       ├── login/page.tsx            # Admin email + password sign-in
    │   │       ├── page.tsx                  # Dashboard overview
    │   │       └── clients/
    │   │           ├── page.tsx              # Client list + invite form
    │   │           └── [id]/
    │   │               └── page.tsx          # Client detail: docs + accountant
    │   ├── (portal)/                         # Route group — client session required
    │   │   ├── layout.tsx                    # Portal shell: branding only
    │   │   └── portal/
    │   │       ├── page.tsx                  # Session-gated upload wizard
    │   │       ├── login/page.tsx            # Client email + password sign-in
    │   │       ├── set-password/page.tsx     # First-visit password setup (post-invite)
    │   │       └── settings/page.tsx         # Account info (email view + password change)
    │   └── api/
    │       ├── admin/
    │       │   └── clients/
    │       │       ├── route.ts              # GET list, POST invite via Supabase Auth
    │       │       └── [id]/route.ts         # GET detail, PATCH update
    │       ├── portal/
    │       │   ├── me/route.ts               # GET — session-scoped client profile
    │       │   ├── upload/route.ts           # POST — receive file, store
    │       │   ├── accountant-details/route.ts
    │       │   └── ato-admin-confirm/route.ts
    │       ├── auth/
    │       │   └── callback/route.ts         # Exchange Supabase PKCE code → session
    │       └── classify-document/
    │           └── route.ts                  # POST — server-only Claude API call
    ├── components/
    │   ├── ui/                               # Primitive, reusable
    │   │   ├── Button.tsx
    │   │   ├── Badge.tsx
    │   │   ├── Card.tsx
    │   │   ├── Input.tsx
    │   │   ├── Progress.tsx
    │   │   └── Spinner.tsx
    │   ├── admin/
    │   │   ├── ClientTable.tsx               # Sortable client list
    │   │   ├── ClientsPageClient.tsx
    │   │   ├── InviteClientForm.tsx          # Add client + send Supabase invite
    │   │   ├── DocumentStatusGrid.tsx        # Doc checklist per client
    │   │   └── CompletenessBar.tsx           # Visual progress bar
    │   └── portal/
    │       ├── PortalHeader.tsx              # Branded header, settings, sign-out
    │       ├── PortalStepper.tsx             # Vertical step nav
    │       ├── CategoryUploadSection.tsx     # Drop zone for one doc category
    │       ├── AccountantDetailsForm.tsx
    │       └── ATOAdminConfirmation.tsx
    ├── lib/
    │   ├── supabase/
    │   │   ├── client.ts                     # Browser Supabase client (singleton)
    │   │   └── server.ts                     # Server Supabase clients (service role + SSR auth)
    │   ├── auth/
    │   │   └── portal.ts                     # getPortalClient(): session → clients row
    │   ├── ai/
    │   │   ├── classify.ts                   # Orchestrates the classification pipeline
    │   │   └── prompts.ts                    # ALL Claude prompt templates
    │   ├── storage/
    │   │   └── upload.ts                     # Supabase Storage helpers
    │   ├── ocr/
    │   │   └── extract.ts                    # pdf-parse + Tesseract.js pipeline
    │   ├── constants.ts                      # Document categories, size limits
    │   └── utils.ts                          # cn(), formatBytes(), formatDate()
    ├── types/
    │   ├── database.ts                       # Supabase generated types (auto-generated)
    │   └── app.ts                            # Application-level interfaces
    └── proxy.ts                              # Next.js proxy: admin + portal auth guards
```

---

## Environment Variables

All required. Never expose server-only vars to the browser.

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=            # https://[ref].supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY= # anon/public key (browser-safe)
SUPABASE_SERVICE_ROLE_KEY=           # service_role key — SERVER ONLY

# AI
OPENROUTER_API_KEY=                  # SERVER ONLY, only in src/lib/ai/openrouterClient.ts; set in Vercel by the account owner
AI_SUMMARIES_ENABLED=                # "true" turns the AI summaries + label suggestions on; default off
OPENROUTER_SUMMARY_MODEL=            # optional, anthropic/… (default anthropic/claude-sonnet-5.5)
OPENROUTER_LABEL_MODEL=              # optional, anthropic/… (default anthropic/claude-haiku-5.5)
OPENROUTER_SCAN_MODEL=               # optional, anthropic/… (default anthropic/claude-sonnet-5.5): reads scanned statement pages
OPENROUTER_ICA_MODEL=                # optional, anthropic/… (default anthropic/claude-sonnet-5.5): proposes readings of unmatched ATO account windows
ICA_AI_PROPOSALS=                    # kill switch: "off" stops ATO account windows going to Claude (on whenever OPENROUTER_API_KEY is set)
OPENROUTER_CHECK_MODEL=              # optional, anthropic/… (default anthropic/claude-sonnet-5.5): the independent key-figure check
KEY_FIGURE_AI_CHECK=                 # kill switch: "off" stops the independent key-figure check (on whenever OPENROUTER_API_KEY is set)

# Email
RESEND_API_KEY=                      # SERVER ONLY
RESEND_FROM_EMAIL=
ALERT_EMAIL=                         # developer alerts: an ATO account file that did not verify (ids, dates, counts only)

# App
NEXT_PUBLIC_APP_URL=                 # https://your-domain.vercel.app (no trailing slash)
NEXT_PUBLIC_CVL_ENABLED=             # "true" shows the CVL workspace; unset hides it everywhere (/cvl answers 404). Build-time: redeploy after changing
```

**Non-negotiable security rules:**
- `SUPABASE_SERVICE_ROLE_KEY` must never appear in `src/components/` or `src/app/(portal)/`.
- `OPENROUTER_API_KEY` must only appear in `src/lib/ai/openrouterClient.ts`.
- All file downloads use `createSignedUrl()` with ≤ 300s expiry — never `getPublicUrl()`.
- Client sessions are enforced server-side via `getPortalClient()` (see `src/lib/auth/portal.ts`). Never trust a `client_id` that comes from the request body.
- Admins must never reach client routes and vice-versa — enforced by `proxy.ts` using `app_metadata.role`.

---

## Supabase Dashboard Configuration

The invite flow requires three dashboard settings to be correct. Set these once per project:

1. **Site URL** (`Authentication → URL Configuration → Site URL`) — set to `NEXT_PUBLIC_APP_URL`.
2. **Redirect URLs** — add `${NEXT_PUBLIC_APP_URL}/api/auth/callback` to the allow list. Also add `http://localhost:3000/api/auth/callback` for local dev.
3. **Email templates** — customise the "Invite user" email at `Authentication → Email Templates → Invite user` if you want MCR branding; the default Supabase template also works.

For production, switch `Authentication → Email → SMTP Settings` to a real provider (Resend, SendGrid, SES) because the built-in Supabase SMTP has strict per-hour limits.

---

## Development Commands

```bash
npm run dev                                         # Start dev server (localhost:3000)
npm run type-check                                  # tsc --noEmit — MUST pass before marking any task complete
npm run lint                                        # ESLint — zero warnings in new files
npm run build                                       # Full production build
npm run test                                        # Vitest unit tests
npm run test:e2e                                    # Playwright end-to-end
```

Supabase CLI:
```bash
npx supabase start                                  # Start local stack
npx supabase db reset                               # Apply all migrations fresh
npx supabase migration new <name>                   # New migration file
npx supabase gen types typescript --local > src/types/database.ts  # Regenerate types
```

**Rule:** After every migration, regenerate types and commit both files together.

---

## Document Categories — Canonical Reference

Source of truth: `src/lib/constants.ts` (`DOCUMENT_CATEGORIES` / `CATEGORY_META`). Never use ad-hoc strings. The six categories are `current_financials`, `historical_financials`, `integrated_client_account`, `director_penalty_notices`, `trust_deed`, and `company_licences`. See `constants.ts` for the full metadata (accepted MIME types, labels, required vs optional).

---

## API Route Map

| Route | Method | Auth | Purpose |
|---|---|---|---|
| `/api/admin/clients` | GET | Admin session | List all clients with doc counts |
| `/api/admin/clients` | POST | Admin session | Create client row + invite via Supabase Auth |
| `/api/admin/clients/[id]` | GET | Admin session | Single client with all docs |
| `/api/admin/clients/[id]` | PATCH | Admin session | Update client status |
| `/api/portal/me` | GET | Client session | Return current client profile, docs, accountant, ATO flag |
| `/api/portal/upload` | POST | Client session | Store file to Supabase Storage |
| `/api/portal/accountant-details` | GET / POST | Client session | Read / upsert current accountant info |
| `/api/portal/ato-admin-confirm` | POST | Client session | Mark ATO admin step complete |
| `/api/auth/callback` | GET | None | Exchange Supabase PKCE code for session cookie |
| `/api/classify-document` | POST | `x-internal-secret` header | Extract text → Claude API → return classification JSON |

---

## Key Rules

### Security
1. `SUPABASE_SERVICE_ROLE_KEY` — server-only. Zero tolerance elsewhere.
2. `OPENROUTER_API_KEY` — only in `src/lib/ai/openrouterClient.ts`. All AI calls go through its `askClaude()`.
3. File downloads: always `createSignedUrl()`, expiry ≤ 300s. Never `getPublicUrl()`.
4. Portal API routes resolve the client via `getPortalClient()` — they never accept a `client_id` from the request.
5. RLS enabled on every table.
6. The admin invite flow must (a) call `supabase.auth.admin.inviteUserByEmail`, (b) stamp `app_metadata.role = 'client'` on the new auth user, (c) insert the `clients` row with `auth_user_id` set. If (c) fails, the auth user is deleted to keep state consistent.

### Code Patterns
7. Service-role Supabase client (`getSupabaseServerClient`) for data operations in API routes; SSR auth client (`getSupabaseAuthClient`) only for reading the session. Browser client only for client-side auth + real-time.
8. All DB calls typed using generated `database.ts` types.
9. API routes return `{ error: string }` with correct HTTP status on failure.
10. File uploads stored at `documents/{client_id}/{uuid}.{ext}` in Supabase Storage.

### AI Integration
11. Claude via OpenRouter only (`askClaude()` / `askClaudeImage()` in `lib/ai/openrouterClient.ts`): provider routing restricted to Anthropic, `data_collection: 'deny'`, no fallbacks — an answer from any other provider is rejected; prompt logging off on the OpenRouter account. Claude via OpenRouter, Anthropic only, no training, no logging; Anthropic may retain requests for a limited period for safety monitoring. Approved by Gabby on 4 November 2026. Models come from `OPENROUTER_SUMMARY_MODEL` / `OPENROUTER_LABEL_MODEL` / `OPENROUTER_SCAN_MODEL` / `OPENROUTER_ICA_MODEL` / `OPENROUTER_CHECK_MODEL` (defaults in that file); every prompt lives in `lib/ai/prompts.ts`.
12. No PDF or statement content is sent to a model, with THREE exceptions. (a) Gabby-approved, 4 Nov 2026: the page image of a SCANNED statement page (a P&L, trading statement or balance sheet page with no text layer, `src/lib/scan`) may be sent to Claude to be read, only through `askClaudeImage()` in the existing OpenRouter client. Which scanned pages are statement pages is decided on our own server (Tesseract reads each page's title, `src/lib/scan/ocr.ts`), so no other scanned page leaves it. Tesseract also reads each statement page's figures a second time on our server (`src/lib/scan/reconcile.ts`); a figure is proven only when both readings agree or staff choose it (`src/lib/printed/proof.ts`): Claude via OpenRouter, Anthropic only, no training, no logging; Anthropic may retain requests for a limited period for safety monitoring. Approved by Gabby on 4 November 2026. Nothing is logged but the generation id, provider, model and token counts. (b) Anonymised ATO account rows for unmatched windows may be sent to Claude via OpenRouter (Anthropic only, no training, no logging). Approved verbally by Gabby on 16 Nov 2026 ('do what you need to do to fix it'). Only through `askClaude({ purpose: 'ica' })` from `src/lib/ica/propose.ts`: only the rows of one window the ICA engine could not match to the ATO's running balance (processed/effective date, description, debit, credit, balance), never a client name, ABN, TFN, account label or file name; any run of 8+ digits in a description is masked. A proposal is used ONLY if the ATO's balance then matches to the cent; its learned patterns hold masked wording only (migration 0057). Kill switch: `ICA_AI_PROPOSALS=off`. (c) Masked statement lines with amounts may be sent to Claude via OpenRouter (Anthropic only, no training, no logging) for the independent key-figure check. Approved verbally by Gabby on 16 Nov 2026. Only through `askClaude({ purpose: 'check' })` from `src/lib/ai/keyFigureCheck.ts`: each printed line's label and headings with every name masked by role (`src/lib/ai/maskLabels.ts`) and long digit strings and addresses masked, its amount per period, and staff's decisions as line ids; never an ABN/ACN, an address, a file name or a document. Claude works the key figures out by the written rules without our answer; it is asked twice and only figures both answers agree on are compared with the engine (`src/lib/keyFigures/aiCheck.ts`): a disagreement holds the figure ("Being prepared") and alerts the developer with line ids and masked labels only. Run after a statement upload, re-read or staff choice, never on a page load. Kill switch: `KEY_FIGURE_AI_CHECK=off`. No other statement content (no text-layer page, no other scanned page, no figures, no file) is ever sent to a model. Summaries are written only from confirmed, as-printed figures and checked by `lib/ai/checkedSummary.ts` (every dollar figure an input or the difference of two; no banned words); label suggestions send labels and headings only. The key-figure choice (Gabby's item 9b, 24 Nov 2026; masking conditions approved 26 Nov 2026) sends labels and headings only, through `src/lib/ai/keyFigureChoice.ts`, with every name masked by role from our records (`src/lib/ai/maskLabels.ts`: [client], [director n], [beneficiary n], [related company n], anyone else [person n]) and long digit strings and addresses masked; never amounts, ABN/ACN or file names. Names are restored on our side only. The AI only fills gaps: a figure the rules chose a line for is never sent; for the rest it is asked twice and a line both answers agree on is only offered to staff as a possible line, never chosen (`src/lib/printed/keyFigureDecision.ts`). Each decision is stored once per set of documents (`key_figure_decisions`, migration 0067). Log generation id, model and token counts — never content.

### AI Confidence Thresholds
| Confidence | Action | UI Badge |
|---|---|---|
| ≥ 0.85 | Auto-classify | Green |
| 0.60–0.84 | Classify + flag | Amber |
| < 0.60 | Set unknown, needs_review | Red |

### Naming
13. API route directories: kebab-case. Filename: `route.ts`.
14. Components: PascalCase filename, named export.
15. Hooks: `use` prefix, camelCase.
16. DB columns: snake_case.

### Before Marking Any Task Complete
17. `npm run type-check` → zero errors.
18. `npm run lint` → zero errors in modified files.
19. If DB schema changed: regenerate `src/types/database.ts` and commit with migration.
20. If new env var added: add to `.env.example`.

---

## Database Schema

```sql
-- clients
id uuid PK, name text, email text UNIQUE,
status text CHECK (status IN ('invited','in_progress','complete','missing_items')),
auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
ato_admin_confirmed boolean DEFAULT false, ato_admin_confirmed_at timestamptz,
created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()

-- documents
id uuid PK, client_id uuid FK→clients,
file_path text, original_filename text, file_type text, file_size_bytes bigint,
doc_category text CHECK (doc_category IN ('current_financials','historical_financials',
  'integrated_client_account','director_penalty_notices','trust_deed','company_licences')),
ai_doc_type text, ai_financial_years text[], ai_confidence float, ai_raw_response jsonb,
extracted_text text,
status text CHECK (status IN ('uploaded','processing_text','ready','rejected')),
uploaded_at timestamptz DEFAULT now()

-- accountant_details
id uuid PK, client_id uuid FK→clients UNIQUE,
company_name text, contact_person text, phone_number text, email_address text,
created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()

-- document_chunks (pgvector for RAG)
id uuid PK, document_id uuid FK, client_id uuid FK,
chunk_index int, chunk_text text, embedding vector(1536), metadata jsonb,
created_at timestamptz DEFAULT now()
```

> **Note:** the `follow_ups` table and the `clients.magic_link_token` / `link_expires_at` columns were removed in migration `0003_supabase_auth_clients.sql`. Do not re-introduce them without a product-side decision.

---

## Branding Tokens

Source of truth: `src/app/globals.css`. This is Tailwind v4 — tokens are declared
in the `@theme inline` block, not in a `tailwind.config.ts` (there isn't one).
Use the token classes only; never hardcode hex in components.

**Fixed across both themes:**

| Token | Hex | Usage |
|---|---|---|
| `accent` | `#2563EB` | CTAs, highlights, active nav |
| `success` | `#00B894` | Received docs, complete |
| `warning` | `#F39C12` | Needs attention, format warnings |
| `destructive` | `#E74C3C` | Missing docs, errors |

**Theme-aware** — driven by `--mcr-*` CSS variables; the app ships light by
default and switches on `[data-theme="dark"]`:

| Token | Dark | Light | Usage |
|---|---|---|---|
| `primary` | `#0F1322` | `#F7F8FA` | Page background |
| `surface` | `#171D2E` | `#FFFFFF` | Panels, hover fills |
| `card` | `#1C2333` | `#FFFFFF` | Cards, sidebar |
| `foreground` | `#E8ECF1` | `#0B0E16` | Body text |
| `border` | `rgba(255,255,255,.08)` | `rgba(0,0,0,.12)` | Dividers, outlines |
| `muted` | `rgba(255,255,255,.45)` | `rgba(11,14,22,.72)` | Secondary text |
| `input-bg` | `#0F1322` | `#F0F2F5` | Form fields |

Every new surface must be checked in both themes. `globals.css` also carries
light-theme overrides for the opacity-based patterns the tables use
(`border-white/8`, `bg-surface/60`, `text-foreground/50`, …) — reuse those exact
classes rather than inventing new opacity steps, or light mode will drift.

---

*MCR Partners × Apex AI — Phase 1. Prepared 10 April 2026. Auth refactor 20 April 2026.*
