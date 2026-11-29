-- ============================================================
-- 0068 — key_figure_snapshots: one stored key-figures result per client
-- ============================================================
--
-- The user's root-cause plan, Stage 2 (28 Nov 2026): the key-figures engine's
-- whole result for a client (src/lib/keyFigures/engine.ts: every key figure ×
-- period with its lines, status, who chose it and the possible lines, and the
-- prediction's inputs) is stored, versioned, and worked out again ONLY when
-- its inputs change: a document (added, re-read, removed, a source or scanned
-- figure chosen), a staff choice (a line chosen or dismissed), the names on
-- file, or the engine version. `inputs_hash` fingerprints all of them;
-- `input_parts` keeps each part's fingerprint, so `reason` says which changed.
--
-- One CURRENT row per client (is_current); every earlier result is kept as
-- history (the release diff and the answer-key bank compare against them).
-- `invariants` (Stage 4) and `ai_check` (Stage 5) stay null until then.
--
-- Labels and amounts as printed, our side only; nothing here is sent anywhere.
-- Service role only: RLS on, no policies. New table; nothing existing changes.
--
-- ── Preflight ──────────────────────────────────────────────────────────────
--   SELECT to_regclass('public.key_figure_snapshots');   -- null

CREATE TABLE IF NOT EXISTS public.key_figure_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  -- src/lib/keyFigures/engine.ts ENGINE_VERSION, e.g. 'key-figures-2026-11-29.1'.
  engine_version text NOT NULL CHECK (length(engine_version) BETWEEN 1 AND 80),
  -- sha256 (hex) of every input part below.
  inputs_hash text NOT NULL CHECK (inputs_hash ~ '^[0-9a-f]{64}$'),
  -- { "documents": <hash>, "choices": <hash>, "names": <hash>, "engine": <version> }
  input_parts jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Why it was worked out: 'first', or the parts that changed ('documents', 'choices', 'names', 'engine').
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  computed_at timestamptz NOT NULL DEFAULT now(),
  is_current boolean NOT NULL DEFAULT true,
  -- The engine's KeyFigures result.
  result jsonb NOT NULL,
  -- Stage 4: the consistency checks; Stage 5: the independent AI check.
  invariants jsonb,
  ai_check jsonb
);

-- One current result per client; a second request that worked the same inputs out loses the insert.
CREATE UNIQUE INDEX IF NOT EXISTS key_figure_snapshots_one_current ON public.key_figure_snapshots (client_id) WHERE is_current;
CREATE INDEX IF NOT EXISTS key_figure_snapshots_history ON public.key_figure_snapshots (client_id, computed_at DESC);

ALTER TABLE public.key_figure_snapshots ENABLE ROW LEVEL SECURITY;

-- ── Verify ─────────────────────────────────────────────────────────────────
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'public.key_figure_snapshots'::regclass;   -- true
--   SELECT count(*) FROM public.key_figure_snapshots;   -- 0 until a client's statements are next read or opened
