-- =============================================================================
-- ConcreteCare ERP — Emma Corporate Knowledge Base & Email RFQ Schema (v1.0)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.emma_knowledge_base (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                      text NOT NULL UNIQUE,
  title                     text NOT NULL,
  category                  text NOT NULL CHECK (category IN (
    'company_profile', 'technical_sop', 'product_datasheet',
    'commercial_policy', 'rfq_rules', 'faq_sales'
  )),
  content_md                text NOT NULL,
  is_financial_confidential boolean NOT NULL DEFAULT false,
  applies_to                text[] NOT NULL DEFAULT ARRAY['all']::text[],
  priority                  smallint NOT NULL DEFAULT 50,
  is_active                 boolean NOT NULL DEFAULT true,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.emma_email_rfq_log (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gmail_thread_id   text NOT NULL UNIQUE,
  gmail_message_id  text,
  inbox_email       text NOT NULL DEFAULT 'luis@concretecare.pt',
  from_name         text,
  from_email        text,
  subject           text,
  is_rfq            boolean NOT NULL DEFAULT false,
  is_high_interest  boolean NOT NULL DEFAULT false,
  interest_score    smallint NOT NULL DEFAULT 0,
  work_type         text,
  priority          text,
  decision_reason   text,
  extracted_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
  process_id        uuid REFERENCES public.processes(id) ON DELETE SET NULL,
  quote_id          uuid REFERENCES public.quotes(id) ON DELETE SET NULL,
  whatsapp_notified boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_emma_kb_active_prio
  ON public.emma_knowledge_base(is_active, priority, category);
CREATE INDEX IF NOT EXISTS idx_emma_rfq_created
  ON public.emma_email_rfq_log(created_at DESC);

DROP TRIGGER IF EXISTS trg_emma_kb_updated_at ON public.emma_knowledge_base;
CREATE TRIGGER trg_emma_kb_updated_at
  BEFORE UPDATE ON public.emma_knowledge_base
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.emma_knowledge_base ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emma_email_rfq_log  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS emma_kb_admin_all ON public.emma_knowledge_base;
CREATE POLICY emma_kb_admin_all ON public.emma_knowledge_base
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.employees
      WHERE auth_user_id = auth.uid() AND app_role = 'admin' AND status = 'active'
    )
  );

DROP POLICY IF EXISTS emma_rfq_log_office_select ON public.emma_email_rfq_log;
CREATE POLICY emma_rfq_log_office_select ON public.emma_email_rfq_log
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.employees
      WHERE auth_user_id = auth.uid() AND app_role IN ('admin', 'office', 'coordenador') AND status = 'active'
    )
  );
