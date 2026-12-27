-- =============================================================================
-- ConcreteCare ERP — Emma Foreman Mode (Phase B: Automated Daily Schedule)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.emma_foreman_config (
  id                  integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled             boolean NOT NULL DEFAULT true,
  test_mode_only      boolean NOT NULL DEFAULT true,
  test_phone_e164     text NOT NULL DEFAULT '351911805231',
  briefing_time       text NOT NULL DEFAULT '07:50',
  wrapup_time         text NOT NULL DEFAULT '16:50',
  digest_time         text NOT NULL DEFAULT '18:00',
  terreno_app_url     text NOT NULL DEFAULT 'https://concretecare-terreno.luis-229.workers.dev',
  updated_at          timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.emma_foreman_config (id, enabled, test_mode_only, test_phone_e164)
VALUES (1, true, true, '351911805231')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.emma_daily_checkins (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_date             date NOT NULL,
  employee_id           uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  obra_id               uuid REFERENCES public.obras(id) ON DELETE SET NULL,
  briefing_sent_at      timestamptz,
  wrapup_nudge_sent_at  timestamptz,
  next_day_sent_at      timestamptz,
  digest_sent_at        timestamptz,
  delivery_format       text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (work_date, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_emma_daily_checkins_date ON public.emma_daily_checkins (work_date);

ALTER TABLE public.emma_foreman_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emma_daily_checkins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "emma_foreman_config_service_all" ON public.emma_foreman_config;
CREATE POLICY "emma_foreman_config_service_all" ON public.emma_foreman_config
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "emma_daily_checkins_service_all" ON public.emma_daily_checkins;
CREATE POLICY "emma_daily_checkins_service_all" ON public.emma_daily_checkins
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

NOTIFY pgrst, 'reload schema';
