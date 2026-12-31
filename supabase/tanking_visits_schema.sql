-- =============================================================================
-- ConcreteCare ERP — Tanking Visit Calendar, Multi-Truck Pours & Delivery Gate
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.tanking_visits (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_id                     uuid NOT NULL REFERENCES public.obras(id) ON DELETE CASCADE,
  visit_type                  text NOT NULL DEFAULT 'betonagem'
                                CHECK (visit_type IN ('betonagem', 'juntas', 'assistencia')),
  status                      text NOT NULL DEFAULT 'pendente_confirmacao'
                                CHECK (status IN ('pendente_confirmacao', 'confirmado', 'em_curso', 'concluido', 'cancelado')),
  requested_by                text NOT NULL DEFAULT 'internal'
                                CHECK (requested_by IN ('client', 'internal')),
  requested_by_name           text,
  requested_by_email          text,
  assigned_employee_id        uuid REFERENCES public.employees(id) ON DELETE SET NULL,

  scheduled_start             timestamptz NOT NULL,
  scheduled_end               timestamptz,
  predicted_element           text,
  predicted_activity          text,
  predicted_qty               numeric(12,3),
  predicted_unit              text DEFAULT 'm3',
  notes                       text,

  -- Billing & Technical Assistance Tracking
  is_offered                  boolean NOT NULL DEFAULT false,
  billable_unit_price         numeric(12,2) NOT NULL DEFAULT 0,
  auto_id                     uuid REFERENCES public.measurement_autos(id) ON DELETE SET NULL,

  -- Dual Google Calendar Sync (Assigned Technician + Shared Operations Calendar)
  google_tech_event_id        text,
  google_tech_calendar_email  text,
  google_ops_event_id         text,
  google_ops_calendar_id      text,

  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tanking_visits_obra ON public.tanking_visits (obra_id, scheduled_start);
CREATE INDEX IF NOT EXISTS idx_tanking_visits_start ON public.tanking_visits (scheduled_start);
CREATE INDEX IF NOT EXISTS idx_tanking_visits_emp ON public.tanking_visits (assigned_employee_id);

-- Link pours, field logs, indirect costs & expenses to a specific Tanking visit
ALTER TABLE public.concrete_pours
  ADD COLUMN IF NOT EXISTS visit_id uuid REFERENCES public.tanking_visits(id) ON DELETE SET NULL;

ALTER TABLE public.concrete_pours
  ADD COLUMN IF NOT EXISTS structural_element text;

ALTER TABLE public.concrete_pours
  ADD COLUMN IF NOT EXISTS mixing_started_at timestamptz;

ALTER TABLE public.concrete_pours
  ADD COLUMN IF NOT EXISTS mixing_finished_at timestamptz;

ALTER TABLE public.field_work_logs
  ADD COLUMN IF NOT EXISTS visit_id uuid REFERENCES public.tanking_visits(id) ON DELETE SET NULL;

ALTER TABLE public.field_work_logs
  ADD COLUMN IF NOT EXISTS structural_element text;

ALTER TABLE public.obra_indirect_costs
  ADD COLUMN IF NOT EXISTS visit_id uuid REFERENCES public.tanking_visits(id) ON DELETE SET NULL;

ALTER TABLE public.obra_indirect_costs
  ADD COLUMN IF NOT EXISTS cost_category text;

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS visit_id uuid REFERENCES public.tanking_visits(id) ON DELETE SET NULL;

-- Direct obra link on transport_guides for fast Client Portal delivery confirmation
ALTER TABLE public.transport_guides
  ADD COLUMN IF NOT EXISTS obra_id uuid REFERENCES public.obras(id) ON DELETE SET NULL;

-- Backfill transport_guides.obra_id from stock_movements where missing
UPDATE public.transport_guides tg
SET obra_id = sm.obra_id
FROM (
  SELECT DISTINCT ON (guide_id) guide_id, obra_id
  FROM public.stock_movements
  WHERE guide_id IS NOT NULL AND obra_id IS NOT NULL
) sm
WHERE tg.id = sm.guide_id AND tg.obra_id IS NULL;

-- Shared Google Operations / Castings Calendar settings (configurable in ERP Settings)
INSERT INTO public.system_settings (key, value_json, description)
VALUES
  ('google_castings_calendar_id', '""'::jsonb, 'ID ou email do Google Calendar partilhado de Operações / Betonagens'),
  ('google_castings_delegate_email', '""'::jsonb, 'Email @concretecare.pt usado para sincronizar o calendário partilhado de betonagens')
ON CONFLICT (key) DO NOTHING;

-- Row Level Security for tanking_visits
ALTER TABLE public.tanking_visits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tanking_visits_service_all" ON public.tanking_visits;
CREATE POLICY "tanking_visits_service_all" ON public.tanking_visits
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "tanking_visits_office_all" ON public.tanking_visits;
CREATE POLICY "tanking_visits_office_all" ON public.tanking_visits
  FOR ALL USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());

DROP POLICY IF EXISTS "tanking_visits_field_select" ON public.tanking_visits;
CREATE POLICY "tanking_visits_field_select" ON public.tanking_visits
  FOR SELECT USING (
    assigned_employee_id = public.current_employee_id()
    OR public.is_allocated_to_obra(obra_id)
  );

DROP POLICY IF EXISTS "tanking_visits_field_update" ON public.tanking_visits;
CREATE POLICY "tanking_visits_field_update" ON public.tanking_visits
  FOR UPDATE USING (
    assigned_employee_id = public.current_employee_id()
    OR public.is_allocated_to_obra(obra_id)
  ) WITH CHECK (
    assigned_employee_id = public.current_employee_id()
    OR public.is_allocated_to_obra(obra_id)
  );

NOTIFY pgrst, 'reload schema';
