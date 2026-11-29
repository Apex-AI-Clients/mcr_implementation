# MCR CRM — Change set: message, debt bands, ingestion

Follows `CRM_BUILD.md`. Save at the repo root alongside it and work through the
stages in order.

Client feedback, 4 September. Three field changes and the first real lead sources.

---

## Stage 2.5 — Message and debt bands

Paste:

```
Read CRM_CHANGES.md Stage 2.5, then CRM_BUILD.md for the design rules.

Two field changes to the existing CRM. Both touch types, mock data, table,
record, filters and CSV. Work through the checklist at the end and stop there.
Do not start Stage 4 or 5.
```

### Message

A free-text field the lead fills in on the capture form. Often empty.

```ts
// src/types/leads.ts — add to Lead
/** What the lead wrote on the capture form. Their words, not ours. */
message: string | null
```

**Table.** New column after State. Truncate to a single line with `truncate` and a
`title` attribute carrying the full text. Empty renders as a muted `—`, never a
blank cell — a blank cell reads as a rendering bug.

Give the column a `max-w-[16rem]` so a long message can't push Stage and Source off
screen. This is the one column allowed to lose information in the row; the record
has it in full.

**Record.** Full text in its own block above the activity timeline, headed
"Their message". Preserve line breaks with `whitespace-pre-wrap`. When null, omit
the block entirely rather than showing an empty heading.

**Read-only.** Do not add inline editing. This is the lead's own words and the only
verbatim record of what they asked for; staff commentary goes in notes. If the
client later insists on editing, add it then — but the default is immutable.

**Search.** Add message to `matchesSearch` in `filter.ts`. Searching what people
wrote is more useful than searching their phone number.

**CSV.** New column, after State, matching table order.

**Add lead dialog.** Optional textarea, three rows, placeholder "Anything they told
you". Saved to `message`, not as an activity — activities are things staff did.

### see CRM_ADDENDUM.md section 2.
### Debt bands

Replace the exact amount with a band. The client's capture forms offer ranges, and
an exact figure typed from a range is a fiction.

```ts
// src/types/leads.ts
export type DebtBand = 'under_100k' | '100k_250k' | '250k_500k' | '500k_plus'

// on Lead — replaces debtAmount entirely
/** Null when the source form didn't ask. Editable on the record. */
debtBand: DebtBand | null
```

```ts
// src/lib/leads/constants.ts
export const DEBT_BAND_META: Record<DebtBand, { label: string; short: string; order: number }> = {
  under_100k: { label: 'Under $100k',   short: '<100k',   order: 1 },
  '100k_250k': { label: '$100k – $250k', short: '100–250k', order: 2 },
  '250k_500k': { label: '$250k – $500k', short: '250–500k', order: 3 },
  '500k_plus': { label: '$500k+',        short: '500k+',   order: 4 },
}

/** Display and sort order. Never sort bands alphabetically — that puts
 *  $100k–$250k above $500k+. */
export const ALL_DEBT_BANDS: DebtBand[] = (Object.keys(DEBT_BAND_META) as DebtBand[])
  .sort((a, b) => DEBT_BAND_META[a].order - DEBT_BAND_META[b].order)
```

**Delete** `formatDebt` and `parseDebtInput` from `format.ts`, and their tests. No
money parsing survives this change. Replace with a `debtBandLabel(band)` helper that
returns `—` for null.

**Editable.** The client asked for this explicitly. A select on the record showing
the four bands plus "Not given". `InlineField` is text-only, so add a sibling
`InlineSelect` in `LeadRecordClient.tsx` following the same begin/save/cancel shape
and dispatching the existing `UPDATE_LEAD` action. Reuse the select primitive built
for `StageSelect`.

Changing the band is a data correction, not a follow-up action — it must **not**
reset `lastActionAt`, and must not write an activity. Only the four composer types
and stage changes touch the clock.

**Table.** The Debt column shows `short`. Right-align it — bands read as a scale and
should line up.

**Filter.** Add a debt band filter to `LeadFilterState`, `EMPTY_FILTERS`,
`hasActiveFilters` and `filterLeads`, following the existing stage/state/source
pattern exactly. Ordered by `order`, with "Any debt" first and a "Not given" option
that matches nulls. He will want to chase the big ones first.

**Add lead dialog.** Debt becomes a select, not a text input. Still required for
manual entry — if a human is typing the lead in, they know roughly what it is.

**Mock data.** `mock.ts` currently uses `dollars(s.debt)`. Map the existing figures
onto bands, and leave three or four leads with `debtBand: null` so the empty state
is visible on load. Keep the spread across all four bands.

**CSV.** Emit the full `label`, not the key. Someone opening this in Excel should
see `$100k – $250k`.

### Stage 2.5 checks

- [ ] `npm run type-check` and `npm run lint` clean
- [ ] `npm run test` passes; money-parsing tests deleted, band sort order tested
- [ ] No reference to `debtAmount`, `formatDebt` or `parseDebtInput` remains
- [ ] Long message doesn't break table layout at 1280px or below
- [ ] Null message and null band both render `—`, not blank
- [ ] Editing a band does not clear a follow-up flag
- [ ] Band filter combines correctly with the other filters
- [ ] Both themes checked

---

## Stage 4 — Persistence (unchanged, do this before Stage 5)

As specified in `CRM_BUILD.md`, with the schema updated for this change set:

```sql
message      text,                    -- nullable
debt_band    text check (debt_band in
               ('under_100k','100k_250k','250k_500k','500k_plus')),  -- nullable
```

Real leads cannot arrive before this stage exists. Anything ingested into the
in-memory store disappears on the next deploy.

---

## Stage 5 — Lead ingestion

Paste only after Stage 4 is merged:

```
Read CRM_CHANGES.md Stage 5.

Build the inbound lead endpoint. Split the work: mapping and validation are pure
and unit tested; persistence is a thin layer over the Stage 4 queries. Source is
stamped server-side from the route param and never read from the payload.
```

### The endpoint

`src/app/api/webhooks/leads/[source]/route.ts`

- `GET` handles Meta's verification handshake: compare `hub.verify_token` against
  the env secret and echo `hub.challenge` back as **plain text**. Return 403 on
  mismatch. If this handshake fails the subscription never activates, and Meta's
  error message won't tell you why.
- `POST` receives leads. Authenticate with a shared secret header for `website` and
  `google_form`; verify Meta's `X-Hub-Signature-256` HMAC for `facebook`.
- `source` comes from the route param, validated against `LeadSource`. Never from
  the body — otherwise anyone who finds the URL can post leads claiming to be
  Facebook ads.

### Mapping

`src/lib/leads/ingest.ts`, pure and unit tested against fixture payloads committed
under `src/lib/leads/__tests__/fixtures/`.

- Normalise phone with the existing `normalisePhone`
- Map free-text state to the `AuState` union; reject unrecognised values rather than
  storing junk
- Map the form's range answer to `DebtBand`; unmapped or absent → null, never a guess
- Trim message; empty string → null
- Facebook's standard fields are `full_name`, `email`, `phone_number`. Debt, state
  and message are custom questions whose keys depend on how the form was built — the
  mapping table must be config, not hardcoded, because it will differ between the
  test form and Gabby's real one.

### Facebook's two-step retrieval

The webhook payload contains a `leadgen_id` and `page_id`, not the lead. Fetch the
field values with `GET /{leadgen_id}?access_token={page_token}`. Store the
`leadgen_id` as the idempotency key.

### Rules that will save you

**Idempotency.** Meta retries on any non-200 and people double-submit forms. Unique
constraint on `(source, external_id)`, on `lead_submissions` since migration 0020
(it used to sit on `leads`, which only held the *first* enquiry's id, so a retried
repeat enquiry was appended twice). Second delivery is a no-op returning 200.

**Known email.** Still one lead per email — stage, follow-up and conversion stay on
one record — but a repeat enquiry is no longer reduced to a timeline note. It is
stored in full and the lead row takes its newest details. See **Repeat enquiries**
below. *(Superseded 2026-09-29: this used to append a note and discard everything
else the enquiry carried.)*

**Malformed payloads.** Never drop silently. Write the raw body and the parse error
to `lead_intake_log`, return 200 so Meta stops retrying, and surface the failure on
the lead sources settings screen. Otherwise a form change stops the lead flow and
nobody notices for a fortnight.

**Logging.** Log the source, external id and outcome. Do not log full payloads
outside `lead_intake_log` — they carry names, phone numbers and financial position.

### Stage 5 checks

- [ ] GET handshake returns the challenge as plain text; 403 on a bad token
- [ ] Bad or missing secret returns 401 and writes nothing
- [ ] Same `leadgen_id` twice creates one lead
- [ ] Known email is recorded as a submission on the same lead, never a second lead (see Repeat enquiries)
- [ ] Unmapped state rejected; unmapped debt range stored as null
- [ ] Malformed payload logged, 200 returned
- [ ] Source cannot be overridden from the body
- [ ] Fixture tests for both Facebook and WordPress payload shapes

---

## Repeat enquiries (migration 0020)

Added 2026-09-29 at Gabby's request. Code: `supabase/migrations/0020_lead_submissions.sql`,
`src/lib/leads/ingestStore.ts`, `src/lib/leads/enquiries.ts`.

### The rules

- **One lead per email.** `leads_email_lower_key` is a unique index on
  `lower(email)`. A known email never creates a second lead, whichever path it
  arrives by.
- **Every enquiry is kept.** `lead_submissions` holds one row per enquiry received,
  with every field it carried and when (`received_at`). Nothing an earlier form said
  is lost. A trigger gives every new lead its first submission — ingest, Add lead,
  anything later.
- **The lead row shows the newest details**, merged by group. A blank never wipes a
  known value:

  | Group | Replaced when |
  |---|---|
  | `name`, `phone` | non-blank (ingest requires both) |
  | `debt_min` + `debt_max` | either is set. A null max alone means "or more", not blank |
  | `state` + `meta_state_raw` + `meta_state_options` | any is set. The CHECK forbids state and options together |
  | `entity_type`, `message`, `preferred_call_time` | each on its own, when non-blank |
  | `source`, `external_id`, `meta_*` | never — first touch (see Attribution) |

  So on a repeat lead, "Their message" on the record is the latest message anyone
  gave, which may be from an older enquiry. The Enquiries list shows which said what.
- **Stage and conversion are never touched.** A lead that is converted
  (`converted_client_id` set) or closed (`converted`, `non_proceeding`,
  `do_not_contact`) keeps its row exactly as it is. The enquiry is still stored,
  with `after_close = true`, and `reenquired_after_close_at` is set. That shows the
  "New enquiry after conversion/closure" marker in the table and on the record.
- **The marker clears on any stage change** (a trigger on `leads`), or hides when
  someone presses **Dismiss** on the record. Dismiss records who
  (`reenquiry_dismissed_by`, taken from the session) and when, and writes **no
  activity** — it is not a logged action, so it does not reset the follow-up clock.
  The next enquiry brings the marker back.
- **The timeline note is still added** on every repeat enquiry, so the follow-up
  clock resets exactly as it did before.
- **Retries are no-ops**, first enquiry or repeat, because `(source, external_id)` is
  unique on `lead_submissions`.
- **All of it happens in one transaction**, in `ingest_lead_submission()`, which
  locks on the email first. Two deliveries for the same new email arriving together
  produce one lead with two enquiries, not two leads. Execute is granted to
  `service_role` only; anon and authenticated cannot call it through `/rpc`.
- **Add lead with a known email** is merged, not refused (changed 2026-10-16). The
  route falls back to `ingest_lead_submission` with source `manual`, so the lead
  takes the new details by the merge rules above, the earlier ones stay in
  **Lead history**, and a timeline note says who added them again. The opening
  note goes on the existing lead. It answers 200 `{ id, merged: true }`; the UI
  drops its optimistic row and offers **Open lead**.
- The record's Enquiries section is now headed **Lead history**.

### What the table and record show

- **"Last enquiry"** column (was "Date"): `leads.last_enquiry_at`. The default sort,
  the debt sort's tie-break and the date filter all use it, so a lead who enquired
  again this week is at the top and inside "Last 7 days".
- **"N enquiries"** under the date when there is more than one, with the latest
  enquiry's source and date on hover.
- **Enquiries** section on the record: every enquiry newest first, each with date
  and time, source (campaign, ad and form where known) and every field, with values
  that differ from the enquiry before highlighted. Blanks show as "Not given" and
  are never highlighted.
- **Export**: "Last enquiry" and "Enquiries" columns after "Date added".

### Attribution: first touch on the row, every touch in submissions

The leads row keeps the attribution of the enquiry that **created** the lead:
`source`, `external_id` and every `meta_*` column. A partner report for August then
does not change when the same person enquires again in September. Every touch is in
`lead_submissions`, so the dashboard can derive any view without another migration:

```sql
-- First touch: the lead row itself.
select source, meta_campaign_name, count(*) as leads
from leads group by 1, 2;

-- Every touch: enquiries per campaign (a person counted once per enquiry).
select source, meta_campaign_name, count(*) as enquiries,
       count(distinct lead_id) as leads
from lead_submissions group by 1, 2;

-- Last touch: the newest submission per lead.
select distinct on (lead_id) lead_id, source, meta_campaign_name, received_at
from lead_submissions
order by lead_id, received_at desc;
```

**Not yet confirmed by Gabby.** To switch the row to latest touch, change
`ROW_ATTRIBUTION` in `src/lib/leads/ingestStore.ts` to `'latest_touch'`. The
function then replaces `source`, `external_id` and every `meta_*` together, blanks
included — a website repeat after a Facebook ad leaves no ad on the row. It applies
to enquiries from then on. Rows already stored keep what they have; rewrite them
from `lead_submissions` if that matters.

The table's **Source filter** matches the row's source, i.e. first touch. A lead
that first came from Facebook and later from the website is found under Facebook
only.

**Correcting the source by hand** (added 2026-10-01). The Source cell in the lead
table is click-to-edit, like the debt (`SourceInput`). It changes only the row's
`source`: `lead_submissions` keeps each enquiry's source as delivered, and
`external_id` and the `meta_*` columns stay as they came in. The partner beside
"Facebook" ("Facebook · EPIC DM") is shown only while the source is Facebook. No
activity is written, so the follow-up clock is untouched. Google Form is offered only
to a lead that already has it. If `ROW_ATTRIBUTION` is ever switched to
`'latest_touch'`, a later enquiry overwrites a hand-corrected source.

### Existing data

The migration backfilled one submission per lead that existed at the time, copied
from its row, with `received_at = created_at`. Every existing lead starts at
`enquiry_count = 1` and `last_enquiry_at = created_at`.

**Earlier repeat enquiries are not counted.** Before this change they were stored
only as "New enquiry from the … form" timeline notes. Those notes are left as they
are and not parsed back into submissions, so a lead that enquired three times before
the migration shows as one enquiry. Accepted.

### Tests

- `src/lib/leads/__tests__/ingestStore.test.ts`: what is sent to the function and
  how its answer is read.
- `supabase/tests/ingest_lead_submission.test.ts`: the function against a real
  database. Every merge group, blanks, retries of first and repeat enquiries, an
  email with `_`, converted and closed leads, the marker, concurrent deliveries, and
  that the anon key cannot call it. Run with `npm run test:db` and the
  `SUPABASE_TEST_*` variables pointed at a **dev** project — it inserts and deletes
  synthetic rows, so never production. Skipped when they are unset.

---

## ASIC extract upload (migrations 0021, 0022)

Added 2026-09-30 at Gabby's request (23 September meeting). He buys the ASIC Current
Company Extract PDF for each new client and re-typed it; he can now upload it and
have the form fill itself. Code: `src/lib/asic/`, `src/app/api/asic/extract-pdf/`,
`src/components/asic/`, `src/lib/clients/companyDetails.ts`.

### What the upload fills, and what it never fills

> **Revised 2026-10-01** by the company / trust rework below, which replaced the
> 30 September rule that the PDF never fills the company name, ACN or ABN.

- **Fills:** registered office address, principal place of business, and the
  directors (name and date of birth, one row each).
- **Fills only into empty boxes:** company name, ACN and the company's own ABN. A box
  that already holds a value is compared instead — "✓ Matches ASIC extract" when
  equal, "ASIC: X / Form: Y — Use ASIC / Keep" when not. See the rework section.
- **Never fills the trust.** Trusts are not registered with ASIC.
- **A different ACN asks first.** If the form has a whole ACN and the extract's
  differs, nothing is filled until staff answer: "This extract is for <name>, ACN
  <acn> — not the ACN on this form." [Replace company details with the extract's] /
  [Cancel]. If the ACN is typed *after* the fill and differs, a warning shows under
  the fill banner.
- **The lead's own name is never touched.** It is labelled "Lead name" in the
  convert dialog. Directors are a separate section.
- Everything is optional and editable. Conversion never depends on an upload.
- After a fill: "Filled from ASIC extract dated <date>. Check the fields below.",
  the extract's warnings, and **Undo fill**, which restores every field the fill
  changed — the company name, ACN and ABN included.

### Where it appears

| Place | What |
|---|---|
| Convert to client dialog | Upload at the top, centred. The fields below it are the shared Company and Trust sections (see the rework section) |
| Intake company step (`CompanyDetailsForm`) | Upload after the company ABN and the trust, same sections. How a client converted before this gets them. Shows "From ASIC extract as at <date>[, edited]" under the directors |
| Lead record, Client file card | Both addresses and each director, read-only, in the Company group |
| SBR client page | Both addresses and the directors in Company and Trust Details; the client's own phone in the header |

### Privacy rules — do not relax these

- **Parsed on our own server.** The PDF is never sent to OpenRouter, Gemini or any
  other service. `src/lib/financials/extractFromPdf.ts` does send PDFs to a model;
  this feature shares no code with it.
- **Not stored.** The file is read into memory, parsed and dropped. If Gabby wants
  it kept he uploads it through the normal document flow.
- **Not logged.** The route logs one line: the outcome and the page count. No text,
  no name, no ACN, no filename (it usually names the company). Errors are logged by
  class name only. The route tests fail if any log line contains document content.
- **Never read:** the Contact Address, and Share Information / Members, which list
  shareholders with residential addresses. Parsing stops at those headings.
- **Never stored about a director:** anything but name and date of birth. No place
  of birth, address or appointment date. Extra keys are dropped on the way in.
- **No real extract in the repo.** Fixtures are synthetic ("SAMPLE TRADING PTY
  LTD", "JANE SAMPLE"). `/*.pdf` is in `.gitignore` so an extract dropped in the
  repo root for local testing cannot be staged.

### The route: `POST /api/asic/extract-pdf`

Staff session required. Multipart form data, field `file`.

| Check | Answer |
|---|---|
| No session | 401 |
| Over 4 MB (declared length, then actual size) | 413, JSON |
| Content type not `application/pdf`, or bytes not starting `%PDF-` | 415. Both are required |
| Over 60 pages, damaged, or password-protected | 422 |
| No text layer (a scan) | 422, "This PDF has no readable text. Fill the fields in by hand." No OCR |
| Not an ASIC extract; ACN or ABN fails its check digit; ABN does not belong to the ACN | 422, with a `reason` tag |
| Read | 200 `{ extract }`, `Cache-Control: no-store` |

4 MB, not 5: Vercel rejects a body over 4.5 MB before the route runs, and its answer
is not JSON. The browser checks size and type first with the same rules
(`src/lib/asic/upload.ts`).

Text extraction uses `unpdf` 1.8.1 (MIT; bundles Mozilla pdf.js, Apache-2.0). No
network calls: pdf.js only fetches when given a URL, and none are. It builds under
`next build --webpack` without `serverExternalPackages` and adds about 1.3 MB to
that one function, nothing to the client bundle.

### The parser (`src/lib/asic/parse.ts`)

Pure: text lines in, result out. `extractText.ts` is the only module that touches
the PDF. The result shape (`AsicExtract` in `types.ts`) does not depend on the
source, so a future ASIC API can return the same thing.

Layout it handles, all from a real extract:

- Section headings share a line with a column header: "Organisation Details
  Document Number".
- Document numbers on the same line as a value ("Name: JANE SAMPLE 7EBH40554"),
  including beside the **first** line of an address that carries on underneath.
- The "Principal Place Of / Business address:" label split around its own address.
- A header on every page (title plus company name, then "ACN …" with no colon) and
  a footer (date and time plus page number), which can land mid-block.
- One person as both Director and Secretary: Director blocks only, de-duplicated by
  name and date of birth.
- "Born:" carries a place and country after the date. Only the date is kept.
- A Current & Historical extract: current data only, with a warning.

**Known gap.** The headings for previous and ceased entries in a Current &
Historical extract are a guess ("Previous…", "Former…", "Ceased…", or a cease/end
date). Only a Current extract with one director has been checked against a real
file. An unrecognised heading means missing data and a warning, not wrong data.

Dates of birth are stored as ISO at the precision known: `1970-03-14`, `1970-03` or
`1970`. The form shows and accepts `DD/MM/YYYY`, `MM/YYYY` and `YYYY`, because ASIC
is consulting on showing only the year of birth from July 2027.

### Schema

**0021 `drop_open_service_policies`** — a security fix, applied first. Migrations
0004, 0005, 0009, 0010 and 0013 created "Service role full access" policies as
`FOR ALL USING (true) WITH CHECK (true)` with no `TO` clause, which applies to
everyone. The publishable key, which ships in the browser, could read and write
seven tables: `company_details`, `lodgement_analyses`, `financial_statements`,
`financial_comparisons`, `sbr_historical_cases`, `sbr_outcome_predictions`,
`financial_comparison_jobs`. The policies are dropped; the service role bypasses RLS
and every read and write goes through a service-role API route. Verified on the live
project with the publishable key, counts only: rows visible before, zero after.
**Do not write a policy without a `TO` clause or an `auth.role()` check again.**

**0022 `company_details_asic_fields`** adds to `company_details`:

| Column | Notes |
|---|---|
| `registered_office_address` text | |
| `principal_place_of_business` text | Often identical to the above; both are stored |
| `directors` jsonb NOT NULL DEFAULT `[]` | Array of `{ name, dateOfBirth }`. CHECK that it is an array; elements validated by Zod in the routes |
| `asic_extract_date` timestamptz | The extract's own date, for "as at" |
| `company_details_source` text | `asic_pdf`, `asic_pdf_edited`, `manual`, or null |

`company_details_source` is decided by the browser, which knows what the fill
contained; the routes check the enum.

- `asic_pdf`: filled from an extract and saved as filled.
- `asic_pdf_edited`: an address or a director was changed after the fill, at
  conversion or later in intake. The extract date is kept. It never goes back to
  `asic_pdf` without a new upload.
- `manual`: typed by hand.
- null: none of these fields has anything in it.

### Writing the record

`src/lib/clients/companyDetails.ts` owns the column mapping and the shared Zod
schema; both `POST /api/admin/clients` and `POST /api/portal/company-details` use
it. The portal route used to accept any JSON and now validates.

**Absent is not empty, including for directors.** An absent `directors` array leaves
the stored directors alone; `[]` removes them. Intake step 1 saves only what the
business register answered and must never send `directors`; a test proves it.

### Conversion is one request now

Found while testing this. Conversion was two browser requests: create the client,
then mark the lead converted. A page reload between them left a client file whose
lead still said "lead" and still offered to convert. `POST /api/admin/clients` now
takes `leadId` and does both: it creates the client and details, sets the lead to
`client`, links it, and writes the timeline entry with the author taken from the
session. If the lead cannot be updated the client is rolled back. "Link to existing
file" still uses the lead PATCH route, since the file already exists there.

### Tests

- `src/lib/asic/__tests__/`: the parser against synthetic text in both the simple
  layout and the real one (`fixtures/realLayout.ts`), identifiers, dates, address
  tidying, fill and source rules, and PDF to text to parse on PDFs built with pdf-lib.
- `src/app/api/asic/extract-pdf/__tests__/route.test.ts`: the route end to end on
  synthetic PDFs. Auth, size, type, magic bytes, every rejection, and no logging of
  content. `fetch` is stubbed to fail, to prove nothing leaves the server.
- `src/components/leads/__tests__/ConvertAsicExtract.test.tsx`,
  `src/components/portal/__tests__/CompanyDetailsForm.test.tsx`: what is filled and
  what is never touched, the ACN question, undo, directors, and what is sent.
- `supabase/tests/anon_rls.test.ts`: the anon key sees nothing in the seven tables.
  Read-only. Run it on its own —
  `npx vitest run --config vitest.db.config.ts supabase/tests/anon_rls.test.ts` —
  because `npm run test:db` also runs the lead-ingest test, which writes rows, and
  there is only one Supabase project.

---

## Company and trust identity (migration 0023)

Added 2026-10-01 at Gabby's request. Code: `src/lib/clients/identity.ts`,
`identityForm.ts`, `identityDisplay.ts`, `identityBackfill.ts`,
`src/lib/abr/acnAbn.ts`, `src/components/identity/`.

### The problem

`company_details` had one ABN column and the forms had one ABN field. A company
acting as trustee of a trust has two identities that never share a number:

- **the company** has an ACN, and may or may not have its own ABN. Its ABN, when it
  has one, is two check digits plus its ACN (`abnMatchesAcn` in
  `src/lib/asic/identifiers.ts`).
- **the trust** has its own ABN, and never an ACN.

A trust picked in ABN Lookup wrote the trust's ABN over the company's. Now they are
kept apart, and "does this ABN end with the ACN?" is how one is told from the other.

### Schema — 0023 `company_details_trust_abn`

| Column | Notes |
|---|---|
| `abn_number` (existing) | Now the **company's own** ABN only |
| `trust_abn_number` text | The trust's ABN |
| `entity_type` text NOT NULL DEFAULT `'company'` | `company` or `trust` (CHECK). `trust` means a company acting as trustee of a trust — the company fields are still asked |

`entity_type` was backfilled from the linked lead's `entity_type`, else `trust`
when `trust_name` was set, else `company`. It lives here as well as on `leads` on
purpose: the lead keeps what the enquiry said, and nothing writes back to it.

**No ABN was moved.** The rule for older rows (trust name set and an ABN that does
not end with the ACN → it is the trust's) is `classifyAbnForBackfill`, tested, but
the dry run on 2026-10-01 found no row it applies to, so no script was written.

### Rules (`src/lib/clients/identity.ts`)

- **Company, both entity types:** name and ACN required; the ACN must pass its check
  digit.
- **Company ABN:** optional at conversion for both entity types (a company can have
  only an ACN, with the ABN held by its trust); on the intake company step, required
  for "Company" and optional for "Trust". When given: 11
  digits, ABN checksum, and it must end with the ACN. If it doesn't, the error offers
  **[Move to trust ABN]**. The button is never shown when it would overwrite a
  different trust ABN.
- **Trust name and trust ABN:** required for "Trust", optional for "Company". A
  trust ABN, whenever one is typed, must pass the ABN checksum and must not end with
  the ACN ("That's the company's own ABN").
- Both entity types save whatever trust details were typed.
- **The entity type is never switched silently.** An extract with no ABN, a trust
  picked from the company box, or a moved ABN shows an offer to switch to Trust,
  with [Switch to "Trust"] / [Not a trustee].

### The forms

The convert dialog and the intake company step render the same
`CompanyTrustSections`:

- **Company:** entity type ("Company" / "Trust", the same labels as everywhere
  else), "Enter manually (don't search ABN Lookup)", company name (an ABN Lookup
  search), ACN, company ABN, then the Trust box, then registered office, principal
  place of business, directors, company phone and email.
- **Trust** — a box straight under the company ABN, so the two ABNs are read
  together. Always shown, and optional for a Company, where it reads "Fill it in if the company acts as trustee of a trust.": its own
  "Enter manually" checkbox, trust name (an ABN Lookup search), trust ABN. The old
  trust name field below the directors is gone.

Changed 2026-10-01 at the user's request: the first version labelled the second
option "Company acting as trustee of a trust" and showed the Trust section only for
it, saving a Company's trust fields blank.

**Company phone and email start as the lead's own** (changed 2026-10-01): the person
who enquired is in practice the company's contact. Both stay editable in the convert
dialog and on the intake company step, and show wherever the company phone and email
already did (client page, the lead's Client file card).

Each "Enter manually" checkbox affects only its own section: no name suggestions,
and for the company no ABN-by-ACN check. Validation is the same either way.

ABN Lookup picks:

| Where | Result | Fills |
|---|---|---|
| Company box | A company | Company name, company ABN, ACN |
| Company box | A trust ("The Trustee for …") | Trust name and trust ABN; the searched text is cleared; the trustee type is offered |
| Trust box | Anything | Trust name and trust ABN only |
| Intake step 1 (one name field) | A company | Company name, company ABN, ACN |
| Intake step 1 | A trust | Trust name, trust ABN and `entity_type = 'trust'` — said in the note under the field before saving. Never `abn_number` |

**The intake company step now validates.** It used to save with no required fields;
it now applies the rules above, so a record with no ACN can no longer be saved there.

### ABN Lookup by ACN (`src/lib/abr/acnAbn.ts`)

With a valid ACN, an empty company ABN and the company's manual mode off, the form
asks the register — once per ACN, debounced — whether the company has an ABN of its
own. No new endpoint: the candidate ABN(s) are worked out from the ACN (one, or two
when the checksum allows both 10 and 99) and checked with the existing
`/api/abr/abn`. A result only counts when the register's record carries the same
ACN.

| Answer | Shown |
|---|---|
| Active (or an unrecognised status) | [Use ABN 11 123 456 780] |
| Cancelled | "ABN … was cancelled on <date>." [Use it anyway] — common in insolvency work, so staff decide |
| No such ABN | "No ABN registered for this ACN (normal for trustee companies)" |
| Lookup failed | Nothing — no claim either way |

`lookupAbn` now marks a 404 as `notFound`, to tell "no such ABN" from an outage.

### Display

The lead record card, the SBR client page and the intake review all use
`identityDisplay`: Company (name, ACN, company ABN — or **"No ABN of its own"** for a
Trust) and Trust (name, ABN) as separate groups. The Trust group shows for a Trust,
and for a Company that has trust details recorded.

### Which ABN downstream code should use

Nothing downstream reads `abn_number` today — SBR, lodgement and DPN analysis,
financials, AI, email and the exports do not touch `company_details`.
`atoAbnFor(details)` (trust ABN if present, else company ABN) is written and tested
but **not used anywhere yet.** For a trading trust the ATO debt and lodgements
usually sit under the trust's ABN, but **Gabby has to confirm** this before any ATO
tool uses it (see "Confirm with the client").

### Deploy order

Apply 0023 **before** deploying this code. The forms write `entity_type` and
`trust_abn_number`, and the lead card's query names them; without the migration,
conversion and intake saves fail and the card loses its company half.

### Tests

All synthetic: ACN 123 456 780 with its own ABN 11 123 456 780, ASIC's example ACN
000 000 019, and the ATO's example ABN 51 824 753 556 for a trust. Two ABR fixtures
whose numbers failed their own checksums were replaced with ones that pass.

- `src/lib/leads/__tests__/identityScenarios.test.ts`: every combination end to end —
  PDF then ABR and ABR then PDF; a company with its own ABN; trustees with and
  without one; a trust picked from the company box; a trust ABN typed in the company
  field and moved; an ACN mismatch replaced, undone and cancelled; an extract with no
  ABN; manual mode; undo after an identity fill; the trustee offer.
- `src/lib/clients/__tests__/identity.test.ts`: validation for both entity types,
  both checksums, ABN-ends-with-ACN both ways, the move, pick routing, the saved
  shape, `atoAbnFor`.
- `src/lib/abr/__tests__/acnAbn.test.ts`, `src/lib/asic/__tests__/fill.test.ts`,
  `src/lib/clients/__tests__/identityBackfill.test.ts`, `identityDisplay.test.ts`.
- Components: `src/components/identity/__tests__/` (ABN Lookup by ACN, the review
  summary), the convert dialog, ASIC upload, intake company step and step 1 suites,
  and the lead card and client page.

---

## Client archive (migration 0024)

Added 2026-10-01. Client files are no longer destroyed from the client list. Code:
`src/lib/clients/archive.ts`, `src/lib/clients/listing.ts`,
`src/components/admin/ClientDetailView.tsx`, `ArchivedClientActions.tsx`,
`ClientTable.tsx`, `src/app/(app)/sbr/archive/`,
`src/app/api/admin/clients/[id]/archive/` and `restore/`.

### What sends a file to the Archive

| Trigger | `archived_reason` |
|---|---|
| "Archive client" on the client page, or the row / bulk action on the client list | `client_deleted` |
| Deleting a lead that was converted into the file | `lead_deleted` |

Archiving deletes nothing: documents, storage objects, and the company and
accountant details all stay. A file already in the Archive keeps the date and
reason it was first archived with.

The lead delete route deletes the leads first and then archives the files of
the leads actually deleted, so a failed delete archives nothing. If archiving
fails after the delete, the response says `archiveFailed: true` and those files
stay on the client list (the old behaviour) to be archived by hand.

### The Archive (`/sbr/archive`, "Archive" in the SBR sidebar)

- **List:** the same table, search and pagination as Clients, most recently
  archived first, with an "Archived" column (date and reason).
- **Detail** (`/sbr/archive/[id]`): the same view as the client page, read-only,
  with a banner saying when, by whom and why it was archived. Documents can be
  downloaded, not uploaded or deleted; no intake, analysis or prediction links.
- **Make client again:** back on the client list exactly as archived. A file
  archived because its lead was deleted comes back without a lead, since lead
  deletion is permanent.
- **Delete permanently:** the old hard delete (files, storage, details). Asks for
  the name. `DELETE /api/admin/clients/[id]` now refuses (409) a file that is
  not archived, so nothing is destroyed in one step from the client list.

### Where an archived file is hidden, and what still sees it

- Hidden from: the client list, the SBR dashboard and workspace-chooser numbers
  (`getCompletenessSummary`, documents included), and `GET /api/admin/clients`.
- `/clients/[id]` and its intake, financials, lodgement and prediction pages
  redirect to `/sbr/archive/[id]`; `/sbr/archive/[id]` redirects an active file
  back to `/clients/[id]`.
- The lead record's "Client file" card says "Archived" and links to the Archive.
- **An archived file still owns its email.** Converting a lead, or creating a
  client in intake, with that email answers 409 `archived: true`. The convert
  dialog points to the archived file and offers no "Link to existing file": the
  file is restored, or permanently deleted, from the Archive first.
- `PATCH /api/admin/clients/[id]` strips the archive columns, so they only change
  through the archive and restore routes, which record who and why.

### Schema — 0024 `client_archive`

| Column | Notes |
|---|---|
| `archived_at` timestamptz | null = on the client list |
| `archived_by` text | `staffAuthorName()` of whoever archived it. Display only |
| `archived_reason` text | `client_deleted` or `lead_deleted` (CHECK) |

A CHECK keeps `archived_at` and `archived_reason` set or clear together. Partial
index on `archived_at` for the Archive list. No backfill.

**Deploy order:** apply 0024 before this code. Every client list, the dashboard
and the client pages filter on `archived_at`.

### Tests

`src/lib/clients/__tests__/archive.test.ts`,
`src/app/api/admin/clients/[id]/__tests__/archive.route.test.ts` (archive,
restore, permanent delete only when archived),
`src/app/api/admin/leads/delete/__tests__/route.test.ts`, the archived-email 409
in the clients route and convert tests, `src/components/admin/__tests__/ClientTable.test.tsx`,
the client / Archive page redirects and banner, and the sidebar's active link
(`activeNavHref`).

---

## Account setup (no code — run in parallel)

### Facebook test environment

Free. Ad spend is the only thing Meta charges for, and none is needed.

1. Create a Facebook Page — "MCR CRM Test" or similar. The webhook subscribes to a
   Page, so one is required.
2. Create an app at developers.facebook.com, type Business. Leave it in
   **Development mode**.
3. Business Suite → Forms Library on that Page → create a lead form. Include the
   same questions as Gabby's real form: name, email, phone, debt range, state, and
   a free-text message. Publishing a form costs nothing.
4. Add the Webhooks product, subscribe to the `leadgen` field for that Page, point
   it at the endpoint, and complete the verification handshake.
5. Fire test submissions with the Lead Ads Testing Tool
   (developers.facebook.com/tools/lead-ads-testing).
6. Generate a long-lived Page access token and store it as an env var. Keep the
   page-id → credential mapping in config so switching to the real Page is a
   config change, not a code change.

While the app is in Development mode, `leads_retrieval` works for anyone holding an
app role, with no App Review. That's what makes the test setup immediate.

**Start now, even though the account can't be handed over:** moving to Gabby's real
Page needs App Review for `leads_retrieval` plus Business Verification on his
Business Manager. That's weeks on Meta's timeline. Verification attaches to the
business, not the login, so he can begin it before granting any access.

### WordPress site

The route depends on the form plugin. Identify it first — check the page source or
the plugin list.

| Plugin | Route |
|---|---|
| Elementor Pro Forms | Native Webhook action. No code. |
| Contact Form 7 | Snippet on the `wpcf7_mail_sent` hook |
| WPForms | Snippet on `wpforms_process_complete` (the webhook addon is paid) |
| Gravity Forms | Webhooks addon, Elite tier only — snippet is cheaper |

Whichever applies, install it as an **mu-plugin**, not an edit to the active theme's
`functions.php`. A theme update wipes `functions.php` and the lead feed dies quietly.

Put the shared secret in `wp-config.php` and read it from there. Never inline it in
the snippet, which may end up in a backup or a support ticket.

**Leave the existing email notification switched on** until the feed has been
verified over a full week. Two records beat a gap.

**Do not parse the notification emails.** It works until he edits the template, and
then it fails silently.

---

## Confirm with the client

1. **Band boundaries.** He said 100–250, 250–500, 500+. Is there an under-$100k
   option on his form, or is that a "not worth pursuing" case? The bands must match
   his forms exactly or the mapping drops leads to null.
2. **Editing the message.** He asked to edit the debt band; message is currently
   read-only, on the grounds that it's the lead's own words. Does he want to
   annotate — which is what notes are for — or actually overwrite?
3. **Which WordPress form plugin**, and who has admin on the site.
4. **His live Facebook form's exact question labels**, once he can share them. Needed
   for the mapping config regardless of when access lands.
5. **Which ABN the ATO tools should use for a trading trust.** `atoAbnFor()` takes
   the trust's ABN when there is one, else the company's — usually right for a
   trading trust, where the debt and lodgements sit under the trust. Not used
   anywhere until Gabby confirms.

---

## Edit lead (migration 0029)

Added 2026-10-16. Code: `src/components/leads/EditLeadDialog.tsx`, PATCH
`/api/admin/leads/[id]`, `supabase/migrations/0029_lead_entity_type_label.sql`.

- **Edit** button beside Delete on the record opens a form prefilled from the
  lead: name, email, phone, debt, state, business type, source, preferred call
  time, message. Only changed fields are sent; no activity, so the follow-up
  clock does not move. Lead history is not rewritten.
- Debt, state, business type and source each have a **Type my own** checkbox:
  - Debt: parsed to an exact figure (min = max), as the table's DebtInput does.
  - State: kept as given in `meta_state_raw` with no state or options set. Shown
    on the record, matches no state filter.
  - Business type: new `leads.entity_type_label`, shown instead of company or
    trust. `entity_type` is cleared so trust rules never act on a stale value.
  - Source: `source_label` (0025). `source` is left for filters and dedup.

---

## ASIC extract kept on the client file (migration 0041) — PENDING GABBY'S CONFIRMATION

Added 2026-10-29 for the CVL forms. Code: `src/app/api/admin/clients/[id]/asic-extract/`,
`src/lib/asic/readUpload.ts`, `src/lib/asic/keep.ts`,
`supabase/migrations/0041_asic_extract_dates.sql`.

- Until now the ASIC extract PDF was parse-only and never stored. From now on,
  an extract uploaded on the conversion dialog or the intake company step is
  also **kept privately on the client file** once the file exists (documents
  bucket, `{client_id}/asic/{uuid}.pdf`, signed links of 300 seconds). It is
  not an upload slot, not classified or analysed, and not counted in the
  document checklist. Permanent delete removes it with the file.
- Two dates are written from it for the CVL forms: the company's
  **registration date** (`company_details.registration_date`) and each
  director's **appointment date** (`directors[].appointedOn`, matched by name).
  Nothing else on the file changes. Intake saves keep the appointment dates.
- The database still holds only what the forms use. The parser never reads the
  shareholder, member or residential sections; only the file contains them.
- Existing clients have no kept extract: the CVL screens say "Upload the ASIC
  extract again to fill" for the two dates.
- An extract for a different ACN from the file's is refused.
- To undo if Gabby says no: stop calling `keepAsicExtract` (two call sites) and
  delete the kept files and `client_asic_extracts` rows.

---

## Scanned financial statements read by Claude (migrations 0044–0046) — GABBY-APPROVED

Approved by Gabby, 4 Nov 2026. Code: `src/lib/scan/`, `askClaudeImage()` in
`src/lib/ai/openrouterClient.ts`, `SCAN_PAGE_PROMPT` in `src/lib/ai/prompts.ts`,
`supabase/migrations/0044_scanned_statements.sql` (and 0045, 0046). CLAUDE.md rule 12.

- A PDF page with no text layer and a full-page image is a scan. Text-layer
  pages keep the exact reader and are never sent anywhere.
- Which scanned pages are statements is decided on our own server: Tesseract
  (open source) reads only the title at the top of each scanned page. Only
  profit and loss, trading statement and balance sheet pages go further;
  contents, notes, tax reconciliations, distribution and beneficiary
  statements, depreciation schedules, declarations and compilation reports
  never leave our server, and the Files read panel lists them as skipped.
- Claude reads each statement page from its **page image** (the only statement
  content ever sent to a model), every line with the section headings it sits
  under, through the existing OpenRouter client. No other page, figure or
  file is sent. Nothing is logged but ids, provider and token counts.
- **Claude via OpenRouter, Anthropic only, no training, no logging; Anthropic may retain requests for a limited period for safety monitoring. Approved by Gabby on 4 November 2026.**
  (Option A, in writing. It replaces the earlier zero-retention requirement,
  which OpenRouter cannot meet for any Claude model, and applies to every
  Claude call: scanned-page reading, AI summaries and label suggestions. If
  OpenRouter cannot honour Anthropic-only with no training, the call fails;
  it is never routed elsewhere.)
- Claude's reading is accepted as read (10 Nov 2026: the second, Tesseract
  reading of every figure was removed; on the client checked, every figure
  the two readings disagreed on was Tesseract's misread). Every printed total
  is still checked to add up, as for any statement, and staff can correct a
  scanned figure by clicking it (who and when are kept).
- At most 60 statement pages a day per client go to Claude; past that, or if
  Claude is unavailable, those pages wait ("could not be read yet") and
  nothing is guessed. A page already read is never sent again (its reading is
  kept and reused). The accountant's digital export is always exact: staff
  are prompted to ask for it.
- To undo: unset `OPENROUTER_API_KEY` (scans are then not read), or stop
  calling `readOrQueueScan` in `src/lib/printed/store.ts`.

---

## Website debt typed or picked, website form/page, lead deletion log (migration 0053)

Added 2026-11-14. Code: `src/lib/leads/ingest.ts` (`readWebsiteDebt`),
`src/app/api/webhooks/leads/[source]/route.ts`, `src/lib/leads/format.ts`
(`describeDebt`), `src/lib/leads/formHealth.ts` (`getWebsiteFormHealth`),
`src/app/api/admin/leads/delete/route.ts`,
`supabase/migrations/0053_website_debt_text_and_lead_deletions.sql`.

Why: a lead from the website's results-page form typed "200,000" in its debt
box. The webhook read every website debt as a dropdown code, matched nothing,
and stored no debt, with no warning.

- Every website form's debt is read the same way: a dropdown code or option
  first (a range, shown as before), then a typed amount ("200,000",
  "$200,000", "200k", "80000", "1.2m"). A typed amount is stored as an exact
  figure (min = max), so the debt filter, sorting and search include it, and
  the words are kept in `debt_text`. It is shown in full everywhere ("$200,000",
  never "$200k" or a bracket) with an "as typed" hint, and exported in a
  "Debt as typed" column.
- Typed text that is not one amount ("about two hundred grand") is shown
  exactly as sent, matches no debt filter, and is logged as a warning (key and
  form only, never the text). It is no longer appended to the message.
- The one overlap: a bare 1–5 or -1 is a dropdown code. On a form that posts
  `form_id=website_results` it is never read as one.
- Staff editing the debt (table or Edit dialog) replaces the typed words.
- Business type: not sent is logged as "not asked" (no warning; the results
  form does not ask); a value that cannot be read is a warning.
- Each website enquiry stores its key names (`meta_field_keys`, names only),
  its `form_id` (in `meta_form_id`) and its `page_url` (no query string), once
  the forms post them. The lead record's form warnings now cover website forms.
- `lead_deletions`: lead id, source, external id, stage, who and when, written
  before a lead is deleted. No name, email, phone or answer.
- Nothing is backfilled: existing website leads keep their stored values.

---

## ATO account (ICA) engine: the ATO's running balance is the answer key (migration 0057) — GABBY-APPROVED

Started 17 Nov 2026 (Stage 1: engine, answer keys, `ica:check`, Claude window proposals).
Code: `src/lib/ica/`, `scripts/ica/check.ts`, `scripts/figures/icaCheck.figures.ts`,
`supabase/migrations/0057_ica_learned_patterns.sql`. CLAUDE.md rule 12(b).

- Every ATO account file (the ATO's CSV, or an RBA ICA spreadsheet .xlsx: columns A–F
  from row 9, entity on row 3) is read exactly as printed. Each repeating structure
  (statement + "- GST"/"- PAYG Withholding" sub-lines; payment + allocations; refund +
  details; "General interest charge" summary + its rows) is read the way the ATO's own
  running balance proves: between consecutive printed balances the counted rows must
  equal the change, to the cent. A day that does not match tries the other readings,
  then learned patterns, then neighbouring days (up to 7). The whole file must end on
  the ATO's balance. There is no "Other adjustments / unexplained difference" line.
- A row goes into a named line (GST lodged, PAYG withholding lodged, interest,
  penalties, payments, credits, refunds) only when its description is known ATO wording;
  anything else is its own line under its exact ATO description.
- **Anonymised ATO account rows for unmatched windows may be sent to Claude via OpenRouter
  (Anthropic only, no training, no logging). Approved verbally by Gabby on 16 Nov 2026
  ('do what you need to do to fix it').** Only the window's rows (dates, description,
  debit, credit, balance); no client name, ABN, TFN, account label or file name; long digit
  runs masked. Claude's answer is used only if the ATO's balance then matches to the cent;
  the patterns it teaches (masked wording only) are kept in `ica_learned_patterns` and
  applied next time only where they make the balance match. Nothing is logged but the
  generation id, provider, model and token counts.
- Kill switch: `ICA_AI_PROPOSALS=off` (windows then stay unverified and are reported).
- `npm run ica:check -- <file.csv|.xlsx> [--sheet <rba.xlsx>]` prints the reconciliation day
  by day, the lines, late lodgements and any window that does not match, before Gabby sees a
  report. `npm run figures:check` runs every answer key (gitignored).

### Stage 2 — verified-only figures on every upload (migration 0058)

Code: `src/lib/ica/verifyStore.ts`, `src/lib/ica/view.ts`, `src/components/admin/ica/IcaParts.tsx`,
`scripts/ica/rerun.ts`, `supabase/migrations/0058_ica_verification.sql`.

- **On every upload** (the automatic run, `autoRun.ts` step 5) each ATO account file is checked against the
  ATO's own balance: learned patterns, then Claude for any window no rule matches, then the RBA ICA
  spreadsheet's H3/H4 when one for the same account is on file. The result is stored on the file's analyses
  (`ica_status`, `ica_balance`, `ica_check`, `ica_forced`). A file is re-checked when it is analysed again or
  another ATO file (a spreadsheet, say) is uploaded later.
- **Verified**: the badge "Matches the ATO's own balance: $X at <date>" (page, CSV, PDF), the composition in the
  ATO's words (each line opens on its rows, with Copy and "Download these rows (Excel)"), and "Matches Tom's
  spreadsheet: N late lodgements, D days" when a spreadsheet is on file.
- **Anything else** (not verified, or not checked yet): no calculated figure anywhere — not on the pages, the
  exports, the ATO accounts panel and its total, the dashboard, CVL, or the prediction (its ATO debt and days
  since the last payment are held; readiness says "Totals being prepared."). The rows are shown exactly as
  printed ("ATO account, as printed") with Copy and an Excel download, and "Totals being prepared". Late
  lodgements (dates only, the RBA rule) are still shown. AI summaries are written only for verified files.
- **Alert**: a row in `ica_alerts` and an email to `ALERT_EMAIL` (Resend) with the client id, document id and each
  window's dates and row count. No client name, file name or row content.
- **Spreadsheets**: the three ATO slots take "CSV or Excel"; an RBA ICA spreadsheet is read as the ATO's CSV (columns
  A–F from row 9), so every analysis reads it exactly as a CSV.
- **DPN estimate**: a statement row printed with no amount takes the net of its sub-lines (Yan-Trow showed $0 lodged
  more than 90 days late; now $307,280). No other client's figure changed (`npm run figures:check`).
- **Re-run existing files** after applying 0058: `npm run ica:rerun` (dry run, read only), then
  `ICA_RERUN_APPLY=yes npm run ica:rerun` (stores each check, alerts for any unverified file, clears stored AI summaries).

## Only proven figures: notices, financial statements, prediction, summaries (migration 0059) — GABBY-APPROVED 18 Nov 2026

Migration `0059_dpn_proof.sql` is written, **not applied**. Apply it before deploying this branch.

- **Director penalty notices** (`src/lib/dpn/proof.ts`, `proofStore.ts`, automatic run step 6): a notice's figures are
  used only when Column 3 = 4 + 5 on every row, the totals equal the rows, its fields read, and each period's Column 2
  equals the verified ATO account for that period and tax type. Periods outside the ATO export are not a mismatch
  ("Matches the ATO account for N of M periods; …"). Otherwise: rows as printed, "Totals being prepared", alert
  (`ica_alerts.document_kind = 'dpn'`).
- **Financial statements** (`src/lib/printed/proof.ts`): a scanned statement page is read twice, by Claude (page
  image, rule 12a) and by Tesseract on our server (`src/lib/scan/ocrLines.ts`, `reconcile.ts`), and the two compared
  figure by figure. A year is **proven** when every figure both readings agree on (or staff chose) and every printed
  total adds up: badge "Every total on the statements adds up". A figure they disagree on, or only one read, goes to
  staff to choose ("N scanned figures to check" on the comparison page) and its year is **held**: lines shown as
  printed, "Being prepared" for the prediction and summaries, an alert (`document_kind = 'statement'`; ids, pages and
  counts only). A text-layer PDF whose own printed totals do not add up is shown as printed with a note naming the
  line and never blocks the prediction. Figures read by Claude alone before this change show "Being prepared" until
  the file is refreshed.
- **Prediction and readiness**: inputs show the proof they come from; a held year or unproven notice waits.
- **AI summaries**: written only from proven figures.
- **Client page, "Documents"** (`src/lib/clients/documentProofs.ts`, `DocumentProofList.tsx`): each ATO file, notice and
  statement, oldest first, with what was proven ("Matches the ATO's own balance: $X at <date>", "Notice adds up · Matches
  the ATO account", "Every total on the statements adds up (FY2024, FY2025)"), "As printed: N printed totals do not add
  up", "Not used" (an empty export, or a statement whose years later reports cover), or "Being prepared". Read from the
  stored checks only; nothing is re-read when the page opens.
- **Test bank** (`src/lib/proofBank`, migration `0060_proof_bank.sql`, written, **not applied**): every proven notice and
  statement keeps its document id and the figures it proved; no copy of a file. `npm run proof:check` (also inside
  `figures:check`) reads each banked file again with the current code and fails on any changed figure. After applying
  0060, run `PROOF_BANK_JOIN=yes npm run proof:check` once. Dry run on 18 Nov 2026: 4 notices and 26 statement files
  (26 years) from 7 clients would join; all 30 read again unchanged.

### Stage 3 — the lodgement pages (18 Nov 2026)

- **Income tax and super guarantee summaries on the ICA engine** (`src/lib/analysis/atoAccount/verifiedSummary.ts`): each
  assessment, each quarter's SG charge, interest, Part 7 penalties and payments come only from the rows the ATO's own
  balance proved. Shown for every verified file (before, only when the earlier engine reached the same balance), on the
  page, in the CSV and in the AI summary. `figures:check` checks both real accounts against their answer keys on the
  new engine: all figures match.
- **Copy and search on every line**: each composition line copies what to search the ATO spreadsheet for (without
  opening it); each late lodgement, payment and assessment row copies its description and amount; each SG quarter copies
  its period as the ATO words it.
- **Excel download** on the lodgement and ATO account pages: the analysis and the rows as printed, one sheet each.
- **PDF export: no near-blank first page.** The export cut pages only at a page's top-level sections, so a short title
  followed by a long card left page one nearly empty. It now cuts inside any section taller than a page (`src/lib/pdfExport/paginate.ts`),
  on every page with Export PDF.

## Financial statements comparison: headline figures only; dashboard removed (migration 0061) — Gabby, 16 Nov 2026

Migration `0061_headline_total_meanings.sql` is written, **not applied**.

- **Comparison page** (`src/lib/printed/headline.ts`, `HeadlineFiguresTable.tsx`): one table, years side by side with the
  current period as the last column. Rows: Director loan account (Debit), Loan account director (Credit), Net profit,
  ATO related debt – ICA (the ATO's own running balance at each period's end, from the verified ATO account,
  `src/lib/ica/balanceAt.ts`), ATO related debt – Income tax payable, Total current assets, Total non-current assets,
  Total assets. Each figure keeps its ⓘ (file, page, printed line), now with "Copy this line"; a year not proven shows
  "Being prepared"; "Confirm key figures" is linked from the table. The proof badges (with any printed total that does
  not add up named under them) and "N scanned figures to check" stay above.
- **Removed** from the page and its CSV/PDF: revenue, net assets, the detailed as-printed tables, the totals review tick,
  and the AI comparison summary (its API route and prompt). Revenue and net assets are no longer key figures the
  prediction waits for (5 key figures, not 7). Prediction proof: all 13 clients identical.
- **Dashboard removed**: the home dashboard, its components, loaders and tests, and the Home menu item. `/` opens the
  SBR client list.

### 18 Nov 2026 — key figures per document, director loan on a new layout, DPN by tax type, Cards/Table (migration 0062)

Migration `0062_line_dismissals.sql` is written, **not applied** ("Not a loan account" answers).

- **Key figures per document** (`src/lib/printed/dictionary.ts`): a single-line figure gets each year's own best line
  (MBM: "Net Profit After Tax" FY2022–FY2025, "Net Profit" FY2026); in a year printing two chosen lines, only the
  better-ranked counts. A balance sheet with no "Total current / non-current assets" uses its asset section totals only
  when they add up exactly to the printed Total Assets ("From 'Total Bank' and 'Total Fixed Assets', which add up to the
  printed Total Assets"); otherwise they are possible lines. Re-run for every client: only MBM changes.
- **Director loan account (Debit) on the latest balance sheet** (`mapping.ts`): drawings are offered as a possible line
  ("Money taken out by the owner (printed under Equity)"); the prediction waits for "Use it" or "Not a loan account".
  When the confirmed lines are missing from a proven latest balance sheet and nothing there looks like a director loan
  (lines confirmed for the Credit side excluded), it counts as $0: "Not printed on the FY2026 balance sheet; printed in
  the FY2025 balance sheet as $100". Prediction proof: no client's inputs change; MBM still waits (on the drawings).
- **Messages**: "The confirmed lines aren't on the FY2026 balance sheet"; earlier years keep their figures; the
  director-loan tick no longer says "No balance sheet available" when one exists; a negative current assets total notes
  an overdrawn bank account (as printed).
- **Director penalty section**: the cards show their total, source and badge only; "By tax type" below them (Unpaid,
  Removed if acted on by the deadline, Stays with the director, Deadline, Lodged more than 90 days late since nil),
  total row equal to the cards; in the CSV too.
- **Comparison page**: "Cards" (default) or "Table", remembered in the browser; PDF and CSV follow the view.

## CVL: A10 left blank; Complete / Unlock forms (migration 0063) — 18 Nov 2026

Migration `0063_cvl_form_completions.sql` is written, **not applied**.

- **Form 507 Part A, A10** is no longer pre-filled (its date used to start from Form 509's summary date; its name never
  was): left for whoever completes it.
- **CVL file page**: "Preview" is gone from each form's row; "Complete" takes its place. A completed form shows "Completed
  on <date>", its "Fill in / Continue" button is off, its entry screen sends staff back to the file, and saving
  or resetting it is refused. "Unlock forms" (top right of the ASIC forms list, shown once any form is complete) makes
  every form editable again. "Download" stays.

## Key figures: one engine, stored results, consistency checks, independent AI check (migration 0068) — 29 Nov 2026

Migration `0068_key_figure_snapshots.sql` is written, **not applied** (apply before deploying this branch).

- **One engine** (`src/lib/keyFigures/`): the rulebook (side by section and sign, one account per person, names matched
  by name, never-automatic lines), the engine (every key figure × period, the prediction's inputs), and the stored
  result (`key_figure_snapshots`), worked out again only when a document, a staff choice, the names on file or the
  engine version changes. Every page, export and the prediction read it; a guard test fails if any module works a
  key figure out itself.
- **Consistency checks** on every result: the prediction's director loan = the comparison's latest Debit; cards = table
  = Excel; current + non-current assets = total assets; each person's account adds up to their printed lines. A failed
  check shows "Being prepared" (no error wording) and alerts the developer.
- **Independent AI check** (`src/lib/ai/keyFigureCheck.ts`, `src/lib/keyFigures/aiCheck.ts`): after a statement upload,
  re-read or staff choice (never on a page load), Claude works the key figures out from the printed lines with their
  amounts, by the same written rules, without our answer; asked twice, only figures both answers agree on are
  compared. Agree: shown. Disagree: "Being prepared" and an alert with both answers (line ids and masked labels only).
  Unavailable: the engine's figures stand, and the alert log says the check did not run. On by default; kill switch
  `KEY_FIGURE_AI_CHECK=off`; model `OPENROUTER_CHECK_MODEL` (default Sonnet 5.5).
  Masked statement lines with amounts may be sent to Claude via OpenRouter (Anthropic only, no training, no logging) for the independent key-figure check. Approved verbally by Gabby on 16 Nov 2026.
- **Release diff** (`npm run release:diff`): every client's key figures and prediction inputs before vs after the
  code, counted to one date; any change needs approval before deploy.
