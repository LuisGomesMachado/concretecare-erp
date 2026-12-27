-- =============================================================================
-- ConcreteCare ERP — Emma AI Agent Schema (v1.0)
-- =============================================================================
-- Tables:
--   1. emma_authorized_phones     (WhatsApp phone whitelist + role + prefs)
--   2. emma_conversations         (Thread state + Gemini previous_interaction_id)
--   3. emma_messages              (History + WhatsApp wamid idempotency)
--   4. emma_pending_confirmations (Two-step confirmation gate for writes)
--   5. emma_audit_log             (Full audit trail of every ERP action)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.emma_authorized_phones (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164            text NOT NULL UNIQUE, -- digits only, e.g. '351911805231'
  employee_id           uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  display_name          text NOT NULL,
  app_role              public.app_role NOT NULL DEFAULT 'operacional',
  financial_cloak       boolean NOT NULL DEFAULT true,
  voice_replies_enabled boolean NOT NULL DEFAULT true,
  preferred_language    text NOT NULL DEFAULT 'PT',
  is_active             boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.emma_conversations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel             text NOT NULL CHECK (channel IN ('whatsapp', 'erp_web', 'email')),
  external_key        text NOT NULL, -- e.g. '351911805231' or employee UUID
  employee_id         uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  last_interaction_id text,
  last_interaction_at timestamptz,
  metadata            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel, external_key)
);

CREATE TABLE IF NOT EXISTS public.emma_messages (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id       uuid NOT NULL REFERENCES public.emma_conversations(id) ON DELETE CASCADE,
  direction             text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  channel_message_id    text UNIQUE,
  input_type            text NOT NULL DEFAULT 'text',
  content_text          text,
  media_mime_type       text,
  tool_calls            jsonb NOT NULL DEFAULT '[]'::jsonb,
  gemini_interaction_id text,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.emma_pending_confirmations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES public.emma_conversations(id) ON DELETE CASCADE,
  employee_id      uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  action_name      text NOT NULL,
  action_params    jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary_text     text NOT NULL,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled', 'expired', 'executed')),
  expires_at       timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  resolved_at      timestamptz,
  execution_result jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.emma_audit_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid REFERENCES public.emma_conversations(id) ON DELETE SET NULL,
  employee_id     uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  channel         text NOT NULL,
  action_name     text NOT NULL,
  is_write        boolean NOT NULL DEFAULT false,
  params          jsonb NOT NULL DEFAULT '{}'::jsonb,
  ok              boolean NOT NULL DEFAULT true,
  error_message   text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_emma_messages_conv_created
  ON public.emma_messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_emma_pending_conv_status
  ON public.emma_pending_confirmations(conversation_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_emma_audit_created
  ON public.emma_audit_log(created_at DESC);

-- updated_at triggers (uses existing public.set_updated_at())
DROP TRIGGER IF EXISTS trg_emma_authorized_phones_updated_at ON public.emma_authorized_phones;
CREATE TRIGGER trg_emma_authorized_phones_updated_at
  BEFORE UPDATE ON public.emma_authorized_phones
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_emma_conversations_updated_at ON public.emma_conversations;
CREATE TRIGGER trg_emma_conversations_updated_at
  BEFORE UPDATE ON public.emma_conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Row Level Security
ALTER TABLE public.emma_authorized_phones     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emma_conversations         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emma_messages              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emma_pending_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emma_audit_log             ENABLE ROW LEVEL SECURITY;

-- Policies for authenticated ERP users (service_role bypasses RLS automatically)
DROP POLICY IF EXISTS emma_conv_self_select ON public.emma_conversations;
CREATE POLICY emma_conv_self_select ON public.emma_conversations
  FOR SELECT TO authenticated
  USING (
    employee_id IN (SELECT id FROM public.employees WHERE auth_user_id = auth.uid())
  );

DROP POLICY IF EXISTS emma_msg_self_select ON public.emma_messages;
CREATE POLICY emma_msg_self_select ON public.emma_messages
  FOR SELECT TO authenticated
  USING (
    conversation_id IN (
      SELECT id FROM public.emma_conversations
      WHERE employee_id IN (SELECT id FROM public.employees WHERE auth_user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS emma_phones_admin_all ON public.emma_authorized_phones;
CREATE POLICY emma_phones_admin_all ON public.emma_authorized_phones
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.employees
      WHERE auth_user_id = auth.uid() AND app_role = 'admin' AND status = 'active'
    )
  );

-- Seed Luis Machado (Admin) from public.employees
INSERT INTO public.emma_authorized_phones (
  phone_e164, employee_id, display_name, app_role, financial_cloak, voice_replies_enabled, preferred_language, is_active
)
SELECT
  '351911805231',
  e.id,
  e.full_name,
  e.app_role,
  false,
  true,
  'PT',
  true
FROM public.employees e
WHERE e.email = 'luis@concretecare.pt'
ON CONFLICT (phone_e164) DO UPDATE SET
  employee_id = EXCLUDED.employee_id,
  display_name = EXCLUDED.display_name,
  app_role = EXCLUDED.app_role,
  financial_cloak = false,
  is_active = true;
