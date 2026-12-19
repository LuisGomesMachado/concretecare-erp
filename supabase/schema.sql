-- =============================================================================
-- ConcreteCare ERP — Production PostgreSQL / Supabase Schema (v1.0)
-- =============================================================================
-- Normalized from 13 Google Spreadsheets (~50 tabs) into 8 clean domains:
--   1. Auth, Users, Roles, Devices & System
--   2. Hybrid Document & Media Registry (Google Drive + Supabase Storage)
--   3. CRM (Clients, Contacts, Processes)
--   4. Engineering & Master Catalog (Activities, Resources, Recipes/BOM)
--   5. Commercial (Quotes, Proposals, Measurements, BOQ, Templates)
--   6. Operations / Obras (Jobs, Allocations, Zones, Logs, Diário, Betonagens,
--      Extra Works, Unified Checklists, Offline Field Sync)
--   7. HR & Assiduidade (Punches, Leave Requests, Compliance Docs)
--   8. Warehouse & Procurement (Suppliers, Locations, Guias, Movements, POs)
--   9. Finance & Costing (Autos, Invoices, Expenses, Indirect Costs)
--  10. Views (Kanban Pipeline, Live Stock Balances, Obra Financial Summary)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- =============================================================================
-- 0. SHARED TRIGGER FUNCTIONS & ENUMS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- User / Access Enums
CREATE TYPE public.app_role AS ENUM ('admin', 'office', 'coordenador', 'operacional', 'cliente');
CREATE TYPE public.employee_status AS ENUM ('active', 'inactive', 'terminated');
CREATE TYPE public.storage_provider AS ENUM ('google_drive', 'supabase_storage');

-- CRM & Commercial Enums
CREATE TYPE public.process_phase AS ENUM ('em_projeto', 'em_obra', 'concluido', 'cancelado');
CREATE TYPE public.priority_level AS ENUM ('P0', 'P1', 'P2', 'P3');

CREATE TYPE public.quote_status AS ENUM (
  'nao_iniciada',
  'rascunho',
  'em_estudo',
  'em_revisao',
  'pendente_aprovacao',
  'aprovado_tecnico',
  'envio_suspenso',
  'arquivado'
);

CREATE TYPE public.proposal_status AS ENUM (
  'aguardar_proposta',
  'rascunho',
  'em_estudo_comercial',
  'aguardar_aprovacao',
  'enviada',
  'eminente',
  'adjudicada',
  'caducada',
  'rejeitada',
  'perdida',
  'anulada'
);

-- Engineering / Catalog Enums
CREATE TYPE public.resource_category AS ENUM (
  'consumable_material',
  'tool',
  'equipment',
  'labor',
  'vehicle',
  'subcontract',
  'other'
);

CREATE TYPE public.indirect_calc_type AS ENUM ('fixed', 'per_day', 'per_km', 'per_night', 'per_meal', 'percentage');

-- Operations / Obras Enums
CREATE TYPE public.obra_status AS ENUM (
  'adjudicada',
  'auto_inicial',
  'fatura_inicial',
  'em_preparacao',
  'planeada',
  'em_execucao',
  'autos_e_entregas',
  'termo_entrega_pendente',
  'termo_entrega_enviado',
  'termo_entrega_assinado',
  'faturas_por_emitir',
  'faturado_aguarda_pagamento',
  'faturado_vencido',
  'concluida',
  'pago',
  'garantia',
  'cancelada'
);

CREATE TYPE public.sub_status AS ENUM ('pendente', 'em_curso', 'parcial', 'concluido', 'na');
CREATE TYPE public.task_status AS ENUM ('por_iniciar', 'em_curso', 'suspensa', 'concluida', 'falta');
CREATE TYPE public.allocation_role AS ENUM ('lider_equipa', 'encarregado', 'operacional');
CREATE TYPE public.checklist_phase AS ENUM ('comercial', 'vistoria', 'preparacao', 'execucao', 'entrega');
CREATE TYPE public.weather_condition AS ENUM ('sol', 'nublado', 'chuva', 'vento', 'nevoeiro', 'outro');

-- HR & Attendance Enums
CREATE TYPE public.punch_event_type AS ENUM ('entrada', 'saida');
CREATE TYPE public.gps_validation_status AS ENUM ('valido', 'remoto_sede', 'fora_do_raio', 'sem_sinal_gps', 'obra_sem_gps', 'kiosk');
CREATE TYPE public.leave_approval_status AS ENUM ('pendente', 'notificado', 'aprovado', 'rejeitado');
CREATE TYPE public.leave_payroll_decision AS ENUM ('pendente', 'falta_justificada', 'descontar_dia', 'ferias', 'cancelado');

-- Warehouse & Procurement Enums
CREATE TYPE public.location_type AS ENUM ('warehouse', 'van', 'job_site', 'external');
CREATE TYPE public.location_status AS ENUM ('active', 'inactive', 'closed');
CREATE TYPE public.guide_status AS ENUM ('em_transito', 'recebido', 'cancelado');
CREATE TYPE public.movement_type AS ENUM (
  'initial_stock',
  'purchase',
  'transfer',
  'site_consumption',
  'adjustment_in',
  'adjustment_out'
);
CREATE TYPE public.purchase_order_status AS ENUM ('pendente', 'aprovado_enviado', 'recebido_parcial', 'recebido', 'cancelado');

-- Finance Enums
CREATE TYPE public.billing_procedure AS ENUM ('fatura_direta', 'auto_medicao_cliente', 'misto');
CREATE TYPE public.invoice_status AS ENUM ('pendente_toconline', 'aguardando_pagamento', 'vencido', 'pago', 'anulado');
CREATE TYPE public.sync_event_status AS ENUM ('ok', 'error', 'duplicate');

-- =============================================================================
-- 1. AUTH, USERS, ROLES, DEVICES & SYSTEM CONFIG
-- =============================================================================

CREATE TABLE public.job_titles (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code              text UNIQUE,
  name              text NOT NULL UNIQUE,
  is_team_leader    boolean NOT NULL DEFAULT false,
  default_app_role  public.app_role NOT NULL DEFAULT 'operacional',
  financial_cloak   boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.role_module_permissions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_title_id      uuid NOT NULL REFERENCES public.job_titles(id) ON DELETE CASCADE,
  module_key        text NOT NULL,
  can_access        boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_title_id, module_key)
);

-- Lookup: Geographic zones (Norte, Centro, Lisboa, Sul, Ilhas, etc.)
CREATE TABLE public.zones (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL UNIQUE,
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Employees (Consolidates all 42 columns of DB-Colaboradores cleanly)
CREATE TABLE public.employees (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id            uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  employee_number         integer UNIQUE,
  full_name               text NOT NULL,
  email                   text UNIQUE,
  alt_email               text,
  phone                   text,
  job_title_id            uuid REFERENCES public.job_titles(id) ON DELETE SET NULL,
  app_role                public.app_role NOT NULL DEFAULT 'operacional',
  zone_id                 uuid REFERENCES public.zones(id) ON DELETE SET NULL,
  status                  public.employee_status NOT NULL DEFAULT 'active',

  -- Security: hashed PIN for optional offline unlock (NEVER plaintext)
  pin_hash                text,
  must_change_pin         boolean NOT NULL DEFAULT true,

  -- RGPD & HR Profile
  birth_date              date,
  hire_date               date,
  nationality             text,
  marital_status          text,
  preferred_language      text NOT NULL DEFAULT 'PT',
  gps_consent_accepted_at timestamptz,
  gps_consent_source      text,

  -- Tax & Identity Documents (stored safely; file links in documents/hr_documents)
  nif                     text,
  niss                    text,
  id_doc_type             text,
  id_doc_number           text,
  id_doc_expiry           date,
  residence_permit_number text,
  residence_permit_expiry date,
  medical_exam_expiry     date,

  -- Medical & Emergency (fixes Col Q/R vs AE/AF collision!)
  blood_type              text,
  allergies               text,
  emergency_contact_name  text,
  emergency_contact_phone text,

  -- Uniform / EPI Sizes
  shirt_size              text,
  pants_size              text,
  shoe_size               text,

  -- Google Drive HR Folder Reference (Hybrid storage)
  drive_hr_folder_id      text,
  drive_hr_folder_url     text,
  profile_photo_path      text,

  -- Gamification KPIs (5 metrics from DB-Colaboradores AL–AP; can be refreshed by cron/view)
  kpi_atp_score           numeric(6,2),
  kpi_assiduidade_pct     numeric(5,2),
  kpi_performance_pct     numeric(5,2),
  kpi_qualidade_pct       numeric(5,2),
  kpi_fiabilidade_pct     numeric(5,2),

  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Multi-device trust for Offline Terreno PWA (replaces single Col J deviceId cell)
CREATE TABLE public.user_trusted_devices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id       uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  device_id         text NOT NULL,
  device_label      text,
  verified_via      text NOT NULL DEFAULT 'email', -- 'email' | 'whatsapp' | 'admin'
  verified_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at      timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz,
  UNIQUE (employee_id, device_id)
);

-- In-app notifications (replaces DB-Notificacoes)
CREATE TABLE public.notifications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id   uuid REFERENCES public.employees(id) ON DELETE CASCADE,
  recipient_role      public.app_role, -- NULL if targeted to a specific user; set for role broadcasts
  title               text NOT NULL,
  message             text NOT NULL,
  action_route        text,
  is_read             boolean NOT NULL DEFAULT false,
  read_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Singleton / Keyed System Config (replaces Config_Logistica & scattered constants)
CREATE TABLE public.system_settings (
  key                 text PRIMARY KEY,
  value_json          jsonb NOT NULL,
  description         text,
  updated_by          uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- 2. HYBRID DOCUMENT & MEDIA REGISTRY (GOOGLE DRIVE + SUPABASE STORAGE)
-- =============================================================================
-- Option B Hybrid Model:
--   - Business/Client/HR/Accountant docs -> storage_provider = 'google_drive'
--   - Operational field media (selfies, signatures, task photos) -> 'supabase_storage'

CREATE TABLE public.documents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type         text NOT NULL, -- 'employee','process','quote','proposal','obra','auto','invoice','expense','guide','punch','work_log','daily_report','pour','extra_work','checklist','measurement'
  entity_id           uuid NOT NULL,
  doc_category        text NOT NULL, -- 'proposal_pdf','auto_pdf','termo_pdf','invoice_pdf','expense_receipt','guia_pdf','hr_doc','blueprint','photo_before','photo_after','punch_selfie','signature_driver','signature_receiver','croqui','video','other'
  storage_provider    public.storage_provider NOT NULL,

  -- Google Drive coordinates (when storage_provider = 'google_drive')
  drive_file_id       text,
  drive_folder_id     text,
  drive_url           text,

  -- Supabase Storage coordinates (when storage_provider = 'supabase_storage')
  storage_bucket      text,
  storage_path        text,

  file_name           text NOT NULL,
  mime_type           text,
  file_size_bytes     bigint,
  uploaded_by         uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  metadata            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT chk_document_storage_target CHECK (
    (storage_provider = 'google_drive' AND (drive_file_id IS NOT NULL OR drive_url IS NOT NULL))
    OR
    (storage_provider = 'supabase_storage' AND storage_bucket IS NOT NULL AND storage_path IS NOT NULL)
  )
);

-- =============================================================================
-- 3. CRM DOMAIN (CLIENTS, CONTACTS, PROCESSES)
-- =============================================================================

CREATE TABLE public.clients (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_code           text NOT NULL UNIQUE, -- e.g. 'CLI-001' or '001'
  internal_number       integer UNIQUE,
  name                  text NOT NULL,
  nif                   text,
  address               text,
  postal_code           text,
  city                  text,
  country               text NOT NULL DEFAULT 'Portugal',
  email                 text,
  phone                 text,
  linkedin_url          text,
  client_class          text,
  rating                numeric(3,2) CHECK (rating IS NULL OR (rating >= 0 AND rating <= 5)),
  categories            text[] NOT NULL DEFAULT '{}',
  billing_close_day     smallint CHECK (billing_close_day IS NULL OR (billing_close_day BETWEEN 1 AND 31)),
  payment_due_days      smallint DEFAULT 30,
  default_payment_terms text,
  drive_folder_id       text,
  drive_folder_url      text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_clients_nif_unique ON public.clients (upper(regexp_replace(nif, '[^A-Za-z0-9]', '', 'g')))
  WHERE nif IS NOT NULL AND trim(nif) <> '';

CREATE TABLE public.contacts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_code        text UNIQUE, -- e.g. 'CNT-...'
  client_id           uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  auth_user_id        uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL, -- For Client Portal login
  salutation          text, -- 'Sr.', 'Sra.', 'Eng.', 'Arq.'
  full_name           text NOT NULL,
  job_role            text,
  email               text,
  secondary_emails    text[] NOT NULL DEFAULT '{}',
  phone               text,
  linkedin_url        text,
  rating              numeric(3,2) CHECK (rating IS NULL OR (rating >= 0 AND rating <= 5)),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.processes (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_code            text NOT NULL UNIQUE, -- e.g. 'PRJ-26519'
  name                    text NOT NULL,
  client_id               uuid REFERENCES public.clients(id) ON DELETE RESTRICT,
  primary_contact_id      uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  site_manager_contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,

  -- Location & GPS (single authoritative source, replacing string/lat/lng split)
  address                 text,
  city                    text,
  district                text,
  country                 text NOT NULL DEFAULT 'Portugal',
  zone_id                 uuid REFERENCES public.zones(id) ON DELETE SET NULL,
  latitude                numeric(10,7),
  longitude               numeric(10,7),
  maps_url                text,

  -- Project Stakeholders (optional FKs or names)
  promoter_name           text,
  promoter_contact        text,
  architecture_firm       text,
  architect_name          text,
  engineering_firm        text,
  engineer_name           text,
  supervision_firm        text,
  supervisor_name         text,

  -- Lifecycle & Priority
  phase                   public.process_phase NOT NULL DEFAULT 'em_projeto',
  priority                public.priority_level NOT NULL DEFAULT 'P2',
  source                  text, -- e.g. 'Lindy AI (Email RFQ)', 'Manual', 'Website'
  is_urgent               boolean NOT NULL DEFAULT false,
  is_suspended            boolean NOT NULL DEFAULT false,
  notes                   text,
  email_thread_id         text,

  -- Google Drive Process Root Folder
  drive_folder_id         text,
  drive_folder_url        text,

  created_by              uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Client Portal Access Grants (replaces PropertiesService PORTAL_ACL_* & write-only DB-Portal_Acessos)
CREATE TABLE public.portal_access_grants (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_id          uuid NOT NULL REFERENCES public.processes(id) ON DELETE CASCADE,
  contact_id          uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  entity_role         text NOT NULL DEFAULT 'cliente', -- 'cliente','promotor','fiscalizacao','arquitetura','engenharia'
  can_access          boolean NOT NULL DEFAULT true,
  can_view_financials boolean NOT NULL DEFAULT false,
  granted_by          uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (process_id, contact_id)
);

-- =============================================================================
-- 4. ENGINEERING & MASTER CATALOG
-- =============================================================================

CREATE TABLE public.work_types (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code              text NOT NULL UNIQUE, -- '01','02','03','04'
  name              text NOT NULL UNIQUE, -- 'Tanking','Seal','Repair','Restore'
  code_range_min    integer,              -- e.g. 100, 200, 300, 400
  code_range_max    integer,              -- e.g. 199, 299, 399, 499
  sort_order        smallint NOT NULL DEFAULT 0,
  is_active         boolean NOT NULL DEFAULT true
);

CREATE TABLE public.structural_elements (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL UNIQUE, -- 'Fundações','Muros','Lajes','Piscinas','Fossos','Tetos','Colunas'
  is_active         boolean NOT NULL DEFAULT true
);

CREATE TABLE public.units (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol            text NOT NULL UNIQUE, -- 'm2','m3','ml','un','kg','Lt','h','dia'
  name              text
);

CREATE TABLE public.suppliers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_code       text NOT NULL UNIQUE, -- 'FORN-...'
  name                text NOT NULL UNIQUE,
  nif                 text,
  email               text,
  phone               text,
  payment_conditions  text,
  language            text NOT NULL DEFAULT 'PT' CHECK (language IN ('PT','ES','EN')),
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Master Resources (replaces DB_Master_Resources + legacy ACU Custo Materiais/MO)
CREATE TABLE public.resources (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_code         text NOT NULL UNIQUE, -- 'P-001','F-001','REC-001'
  category              public.resource_category NOT NULL DEFAULT 'consumable_material',
  resource_type_label   text,                 -- Legacy label from DB-Tipo_Recurso
  requires_financial    boolean NOT NULL DEFAULT true,
  name                  text NOT NULL,
  unit                  text NOT NULL DEFAULT 'un',
  unit_cost             numeric(12,4) NOT NULL DEFAULT 0,
  amortized_cost        numeric(12,4) DEFAULT 0,
  supplier_id           uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  sale_unit             text,
  pack_quantity         numeric(12,4) DEFAULT 1,
  pack_price            numeric(12,2) DEFAULT 0,
  brand_notes           text,
  yield_ml              numeric(12,4) DEFAULT 0,
  yield_m2              numeric(12,4) DEFAULT 0,
  yield_m3              numeric(12,4) DEFAULT 0,
  is_active             boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- Master Activities (replaces DB_Atividades_Master, DB-Atividades, getStaticMasterCatalog)
CREATE TABLE public.activities (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_code           text NOT NULL UNIQUE, -- e.g. '101','205','500'
  system_id               text UNIQUE,          -- e.g. 'ACT-...'
  work_type_id            uuid REFERENCES public.work_types(id) ON DELETE SET NULL,
  name                    text NOT NULL,
  description             text,
  unit                    text NOT NULL DEFAULT 'm2',
  pvp_base                numeric(12,2) NOT NULL DEFAULT 0,
  cost_material_base      numeric(12,2) NOT NULL DEFAULT 0,
  cost_labor_base         numeric(12,2) NOT NULL DEFAULT 0,
  cost_equipment_base     numeric(12,2) NOT NULL DEFAULT 0,
  cost_direct_total       numeric(12,2) NOT NULL DEFAULT 0,
  margin_pct              numeric(6,2) NOT NULL DEFAULT 0,
  parent_activity_id      uuid REFERENCES public.activities(id) ON DELETE SET NULL, -- For auto-generated ML sister activities
  ml_ratio_pct            numeric(5,2),
  is_active               boolean NOT NULL DEFAULT true,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Activity BOM Recipes (replaces DB_Recipes / DB_Master_Recipes)
CREATE TABLE public.activity_recipes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_id       uuid NOT NULL REFERENCES public.activities(id) ON DELETE CASCADE,
  resource_id       uuid NOT NULL REFERENCES public.resources(id) ON DELETE RESTRICT,
  qty_per_unit      numeric(12,4) NOT NULL CHECK (qty_per_unit >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (activity_id, resource_id)
);

-- Payment Terms Master (unifies DB_Condicoes_Pagamento + Config-Pagamentos)
CREATE TABLE public.payment_terms (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                text NOT NULL UNIQUE, -- 'PAY-001'
  short_label         text NOT NULL UNIQUE,
  long_clause_text    text NOT NULL,
  applicable_wt_codes text[] NOT NULL DEFAULT '{}',
  default_wt_codes    text[] NOT NULL DEFAULT '{}',
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Indirect Costs Catalog (replaces DB-Custos_Indiretos)
CREATE TABLE public.indirect_cost_types (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code              text UNIQUE,
  name              text NOT NULL UNIQUE,
  unit              text NOT NULL DEFAULT 'un',
  unit_cost         numeric(12,2) NOT NULL DEFAULT 0,
  calc_type         public.indirect_calc_type NOT NULL DEFAULT 'fixed',
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- 5. COMMERCIAL DOMAIN (QUOTES, PROPOSALS, MEASUREMENTS, BOQ, TEMPLATES)
-- =============================================================================

-- Technical Quotes (replaces DB-Orcamentos_Valores; eliminates JSON blob as primary store)
CREATE TABLE public.quotes (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_code          text NOT NULL UNIQUE, -- e.g. 'O-26519.02.A.1'
  option_family_code  text,                 -- e.g. 'O-26519.A'
  process_id          uuid NOT NULL REFERENCES public.processes(id) ON DELETE RESTRICT,
  work_type_id        uuid REFERENCES public.work_types(id) ON DELETE SET NULL,
  option_code         text NOT NULL DEFAULT 'A',
  revision_number     smallint NOT NULL DEFAULT 1,
  quote_name          text,
  status              public.quote_status NOT NULL DEFAULT 'rascunho',

  -- Logistics & Effort Summary
  zone_id             uuid REFERENCES public.zones(id) ON DELETE SET NULL,
  out_of_district     boolean NOT NULL DEFAULT false,
  requires_hotel      boolean NOT NULL DEFAULT false,
  concrete_pours_cnt  integer NOT NULL DEFAULT 0,
  team_size           smallint DEFAULT 2,
  tee_days            numeric(8,2) DEFAULT 0,
  teo_days            numeric(8,2) DEFAULT 0,
  total_hours         numeric(10,2) DEFAULT 0,
  total_meals         integer DEFAULT 0,
  total_nights        integer DEFAULT 0,
  total_trips         integer DEFAULT 0,
  total_km            numeric(10,2) DEFAULT 0,
  logistics_json      jsonb NOT NULL DEFAULT '{}'::jsonb,

  total_cost          numeric(12,2) NOT NULL DEFAULT 0,
  total_pvp           numeric(12,2) NOT NULL DEFAULT 0,
  notes               text,
  action_note         text,
  author_id           uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Technical Quote Line Items (replaces DB-Orcamentos_Linhas)
CREATE TABLE public.quote_lines (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id            uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  sort_order          integer NOT NULL DEFAULT 0,
  article_ref         text,
  activity_id         uuid REFERENCES public.activities(id) ON DELETE SET NULL,
  activity_name       text NOT NULL, -- Snapshot for historical stability
  description         text,
  structural_element  text,
  unit                text NOT NULL DEFAULT 'm2',
  quantity            numeric(12,4) NOT NULL DEFAULT 0,
  ferc_factor         numeric(8,4) DEFAULT 1,
  estimated_hours     numeric(10,2) DEFAULT 0,
  unit_cost           numeric(12,4) NOT NULL DEFAULT 0,
  unit_pvp            numeric(12,4) NOT NULL DEFAULT 0,
  line_total_pvp      numeric(12,2) GENERATED ALWAYS AS (round(quantity * unit_pvp, 2)) STORED,
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Commercial Proposals (replaces DB-Propostas_Valores + legacy DB-Propostas)
CREATE TABLE public.proposals (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_code         text NOT NULL UNIQUE, -- e.g. 'PC-26519'
  process_id            uuid NOT NULL REFERENCES public.processes(id) ON DELETE RESTRICT,
  quote_id              uuid REFERENCES public.quotes(id) ON DELETE SET NULL,
  proposal_name         text,
  status                public.proposal_status NOT NULL DEFAULT 'rascunho',

  -- Pricing & Terms
  subtotal_value        numeric(12,2) NOT NULL DEFAULT 0,
  discount_pct          numeric(5,2) NOT NULL DEFAULT 0,
  vmo_cod500_value      numeric(12,2) NOT NULL DEFAULT 0,
  shipment_cost         numeric(12,2) NOT NULL DEFAULT 0,
  total_value           numeric(12,2) NOT NULL DEFAULT 0,
  payment_term_codes    text[] NOT NULL DEFAULT '{}', -- Replaces '|||'-delimited strings
  payment_terms_text    text,
  billing_procedure     public.billing_procedure,
  concrete_pours_cnt    integer DEFAULT 0,

  -- Commercial Workflow
  sent_at               timestamptz,
  valid_until           date,
  adjudicated_at        timestamptz,
  adjudicated_by_name   text,
  adjudication_locked   boolean NOT NULL DEFAULT false, -- Replaces PropertiesService ADJ_LOCK_*
  notes                 text,
  action_note           text,
  commercial_owner_id   uuid REFERENCES public.employees(id) ON DELETE SET NULL,

  -- PDF stored in Google Drive (referenced via documents table or quick ID)
  pdf_document_id       uuid REFERENCES public.documents(id) ON DELETE SET NULL,

  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- Proposal Line Items (replaces JSON snapshot in DB-Propostas_Valores Col S)
CREATE TABLE public.proposal_lines (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id         uuid NOT NULL REFERENCES public.proposals(id) ON DELETE CASCADE,
  quote_line_id       uuid REFERENCES public.quote_lines(id) ON DELETE SET NULL,
  sort_order          integer NOT NULL DEFAULT 0,
  activity_code       text,
  activity_id         uuid REFERENCES public.activities(id) ON DELETE SET NULL,
  activity_name       text NOT NULL,
  description         text,
  structural_element  text,
  unit                text NOT NULL DEFAULT 'm2',
  quantity            numeric(12,4) NOT NULL DEFAULT 0,
  unit_pvp            numeric(12,4) NOT NULL DEFAULT 0,
  line_total          numeric(12,2) GENERATED ALWAYS AS (round(quantity * unit_pvp, 2)) STORED
);

-- Measurements (unifies DB-Medicoes & DB-Medicoes_Proposta)
CREATE TABLE public.measurements (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_id          uuid NOT NULL REFERENCES public.processes(id) ON DELETE CASCADE,
  measurement_kind    text NOT NULL DEFAULT 'takeoff' CHECK (measurement_kind IN ('takeoff', 'proposal_summary')),
  category            text,
  structural_element  text,
  description         text,
  volume_m3           numeric(12,4) DEFAULT 0,
  area_m2             numeric(12,4) DEFAULT 0,
  perimeter_ml        numeric(12,4) DEFAULT 0,
  blueprint_doc_id    uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  created_by          uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Client BOQ / Mapa de Quantidades (replaces DB-Mapa_Quantidades)
CREATE TABLE public.boq_items (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_id          uuid NOT NULL REFERENCES public.processes(id) ON DELETE CASCADE,
  article_ref         text,
  description         text NOT NULL,
  unit                text NOT NULL DEFAULT 'un',
  quantity            numeric(12,4) NOT NULL DEFAULT 0,
  unit_price          numeric(12,4) DEFAULT 0,
  total_price         numeric(12,2) GENERATED ALWAYS AS (round(quantity * coalesce(unit_price, 0), 2)) STORED,
  created_by          uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Document & Email Templates (replaces DB-Documentos & DB-Email_Bodies)
CREATE TABLE public.document_templates (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                text NOT NULL UNIQUE,
  drive_file_id       text NOT NULL,
  trigger_type        text NOT NULL DEFAULT 'MANUAL', -- 'ALWAYS','GLOBAL','WORK_TYPE','ACTIVITY','PRODUCT','MANUAL'
  trigger_values      text[] NOT NULL DEFAULT '{}',
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.email_templates (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key        text NOT NULL UNIQUE, -- e.g. 'Tanking','portal_arranque'
  subject_template    text NOT NULL,
  body_template       text NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- 6. OPERATIONS / OBRAS DOMAIN (OFFLINE-SYNC READY)
-- =============================================================================

-- Adjudicated Construction Jobs (replaces DB-Obras; eliminates all column-drift bugs)
CREATE TABLE public.obras (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_code             text NOT NULL UNIQUE, -- e.g. 'OBRA-26519' or 'GAR-26519-01'
  legacy_obra_uid       text UNIQUE,          -- e.g. 'OBR-...'
  process_id            uuid REFERENCES public.processes(id) ON DELETE RESTRICT,
  proposal_id           uuid REFERENCES public.proposals(id) ON DELETE RESTRICT,
  parent_obra_id        uuid REFERENCES public.obras(id) ON DELETE SET NULL, -- For warranty jobs (GAR-*)
  client_id             uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  project_name          text NOT NULL,
  priority              public.priority_level NOT NULL DEFAULT 'P2',

  -- Location & GPS (overrideable per Obra; defaults from Process)
  zone_id               uuid REFERENCES public.zones(id) ON DELETE SET NULL,
  district              text,
  city                  text,
  address               text,
  latitude              numeric(10,7),
  longitude             numeric(10,7),

  -- Authoritative Status & Sub-Statuses
  status                public.obra_status NOT NULL DEFAULT 'adjudicada',
  logistics_status      public.sub_status NOT NULL DEFAULT 'pendente',
  planning_status       public.sub_status NOT NULL DEFAULT 'pendente',
  siso_company_sent_at  date,
  siso_team_sent_at     date,

  -- Dates & Progress (typed — no more Date-serial percentage hacks!)
  adjudicated_at        date,
  planned_start_date    date,
  actual_start_date     date,
  planned_end_date      date,
  actual_end_date       date,
  progress_pct          numeric(5,2) NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),

  -- Client Closeout & Rating (fixes 3-way Col W collision!)
  client_rating         smallint CHECK (client_rating IS NULL OR (client_rating BETWEEN 1 AND 5)),
  termo_entrega_doc_id  uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  notes                 text,

  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- Worker-to-Obra Allocations (replaces DB-Alocacoes + DB-Obras Cols M/N/O)
CREATE TABLE public.obra_allocations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_id           uuid NOT NULL REFERENCES public.obras(id) ON DELETE CASCADE,
  employee_id       uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  role              public.allocation_role NOT NULL DEFAULT 'operacional',
  start_date        date,
  end_date          date,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_alloc_dates CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

-- Granular Planned Zone / Activity Tasks (replaces DB-Zonas_Obra + DB-Itens_Obra)
CREATE TABLE public.obra_zones (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_id               uuid NOT NULL REFERENCES public.obras(id) ON DELETE CASCADE,
  proposal_line_id      uuid REFERENCES public.proposal_lines(id) ON DELETE SET NULL,
  activity_id           uuid REFERENCES public.activities(id) ON DELETE SET NULL,
  activity_name         text NOT NULL,
  area_name             text NOT NULL DEFAULT 'Zona Única',
  unit                  text NOT NULL DEFAULT 'm2',
  planned_qty           numeric(12,4) NOT NULL DEFAULT 0,
  executed_qty          numeric(12,4) NOT NULL DEFAULT 0,
  estimated_hours       numeric(10,2) DEFAULT 0,
  progress_pct          numeric(5,2) NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
  assigned_employee_id  uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  planned_start_date    date,
  planned_end_date      date,
  croqui_doc_id         uuid REFERENCES public.documents(id) ON DELETE SET NULL, -- Replaces raw Base64 in cell!
  initial_photo_doc_id  uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  notes                 text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- Daily Field Task Execution Logs (replaces DB-Registo_Obra — OFFLINE-SYNC READY)
CREATE TABLE public.field_work_logs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id       uuid UNIQUE, -- Idempotency key from Terreno PWA
  client_task_id        uuid UNIQUE, -- Enables offline TASK_START -> TASK_FINISH chaining!
  obra_id               uuid NOT NULL REFERENCES public.obras(id) ON DELETE CASCADE,
  obra_zone_id          uuid REFERENCES public.obra_zones(id) ON DELETE SET NULL,
  employee_id           uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  validated_by_id       uuid REFERENCES public.employees(id) ON DELETE SET NULL,

  work_date             date NOT NULL,
  area_name             text,
  activity_name         text NOT NULL,
  started_at            timestamptz,
  finished_at           timestamptz,
  duration_hours        numeric(8,2) DEFAULT 0,
  status                public.task_status NOT NULL DEFAULT 'em_curso',
  progress_pct          numeric(5,2) DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
  qty_produced          numeric(12,4) DEFAULT 0,
  volume_applied        numeric(12,4), -- Extracted from regex in Notes!
  materials_notes       text,
  notes                 text,
  photo_before_doc_id   uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  photo_after_doc_id    uuid REFERENCES public.documents(id) ON DELETE SET NULL,

  recorded_at           timestamptz NOT NULL DEFAULT now(),
  synced_at             timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- Daily Site Reports / Diário de Obra (replaces DB-Diario_Obra — actively used by PWA!)
CREATE TABLE public.daily_site_reports (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id       uuid UNIQUE,
  obra_id               uuid NOT NULL REFERENCES public.obras(id) ON DELETE CASCADE,
  report_date           date NOT NULL,
  submitted_by_id       uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  weather_morning       public.weather_condition DEFAULT 'sol',
  weather_afternoon     public.weather_condition DEFAULT 'sol',
  source                text NOT NULL DEFAULT 'pwa', -- 'pwa' | 'kiosk' | 'erp'
  activities_summary    jsonb NOT NULL DEFAULT '[]'::jsonb,
  materials_summary     jsonb NOT NULL DEFAULT '[]'::jsonb,
  occurrences           text,
  stoppage_reason       text,
  photo_doc_id          uuid REFERENCES public.documents(id) ON DELETE SET NULL,

  recorded_at           timestamptz NOT NULL DEFAULT now(),
  synced_at             timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now()
);

-- Concrete Pours / Technical Passports (replaces DB-Betonagens)
CREATE TABLE public.concrete_pours (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id       uuid UNIQUE,
  obra_id               uuid NOT NULL REFERENCES public.obras(id) ON DELETE CASCADE,
  obra_zone_id          uuid REFERENCES public.obra_zones(id) ON DELETE SET NULL,
  activity_name         text,
  area_name             text,
  recorded_by_id        uuid REFERENCES public.employees(id) ON DELETE SET NULL,

  truck_plate           text,
  volume_m3             numeric(10,3) NOT NULL CHECK (volume_m3 >= 0),
  concrete_type         text,
  departure_time        time,
  arrival_time          time,
  discharge_start_time  time,
  discharge_end_time    time,
  discharge_type        text,
  temperature_c         numeric(5,2),
  slump_cm              numeric(5,2),
  specimens_count       integer,
  samples_notes         text,
  additive_used         text,
  additive_time         time,
  guide_photo_doc_id    uuid REFERENCES public.documents(id) ON DELETE SET NULL,

  recorded_at           timestamptz NOT NULL DEFAULT now(),
  synced_at             timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now()
);

-- Field Extra Works / Scope Creep (replaces DB-Trabalhos_Extra)
CREATE TABLE public.extra_works (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id       uuid UNIQUE,
  obra_id               uuid NOT NULL REFERENCES public.obras(id) ON DELETE CASCADE,
  activity_name         text NOT NULL,
  area_name             text,
  reported_by_id        uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  extra_qty             numeric(12,4) NOT NULL DEFAULT 0,
  unit                  text DEFAULT 'un',
  notes                 text,
  photo_doc_id          uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  approved_for_billing  boolean NOT NULL DEFAULT false,

  recorded_at           timestamptz NOT NULL DEFAULT now(),
  synced_at             timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now()
);

-- Unified Checklists (replaces DB-Checklist + DB-Checklists_Obra + DB-Checklist_Obras)
CREATE TABLE public.checklist_questions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_text     text NOT NULL,
  answer_type       text NOT NULL DEFAULT 'boolean', -- 'boolean','text','number','select','photo'
  phase             public.checklist_phase NOT NULL DEFAULT 'vistoria',
  work_type_id      uuid REFERENCES public.work_types(id) ON DELETE SET NULL,
  sort_order        integer NOT NULL DEFAULT 0,
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.checklist_submissions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id   uuid UNIQUE,
  process_id        uuid REFERENCES public.processes(id) ON DELETE CASCADE,
  quote_id          uuid REFERENCES public.quotes(id) ON DELETE SET NULL,
  obra_id           uuid REFERENCES public.obras(id) ON DELETE CASCADE,
  phase             public.checklist_phase NOT NULL DEFAULT 'vistoria',
  work_type_id      uuid REFERENCES public.work_types(id) ON DELETE SET NULL,
  submitted_by_id   uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  croqui_doc_id     uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  notes             text,
  recorded_at       timestamptz NOT NULL DEFAULT now(),
  synced_at         timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_checklist_parent CHECK (process_id IS NOT NULL OR obra_id IS NOT NULL)
);

CREATE TABLE public.checklist_answers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id     uuid NOT NULL REFERENCES public.checklist_submissions(id) ON DELETE CASCADE,
  question_id       uuid REFERENCES public.checklist_questions(id) ON DELETE SET NULL,
  question_label    text NOT NULL, -- Preserves historical wording even if template edited
  answer_value      text,
  answer_json       jsonb,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Durable Offline Sync Audit & Idempotency Log (replaces DB-FieldSync_Log)
CREATE TABLE public.field_sync_events (
  event_id            uuid PRIMARY KEY, -- Client-generated UUID from IndexedDB outbox
  event_type          text NOT NULL,    -- 'PUNCH','TASK_START','TASK_FINISH','DIARIO','PROFILE_UPDATE','POUR','EXTRA_WORK'
  employee_id         uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  device_id           text,
  client_task_id      uuid,
  target_table        text,
  target_record_id    uuid,
  recorded_at         timestamptz NOT NULL,
  synced_at           timestamptz NOT NULL DEFAULT now(),
  status              public.sync_event_status NOT NULL DEFAULT 'ok',
  result_payload      jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- =============================================================================
-- 7. HR & ASSIDUIDADE DOMAIN
-- =============================================================================

-- Time-Clock Punches (replaces DB-Registos + DB-Registos_Arquivo — OFFLINE-SYNC READY)
CREATE TABLE public.attendance_punches (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id     uuid UNIQUE,
  employee_id         uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  recorded_by_id      uuid REFERENCES public.employees(id) ON DELETE SET NULL, -- Encarregado in Kiosk mode
  obra_id             uuid REFERENCES public.obras(id) ON DELETE SET NULL,     -- NULL when 'Estaleiro / Sede'
  is_hq_or_remote     boolean NOT NULL DEFAULT false,
  event_type          public.punch_event_type NOT NULL,

  -- Typed GPS & Validation (replaces emoji strings!)
  latitude            numeric(10,7),
  longitude           numeric(10,7),
  distance_meters     integer,
  gps_status          public.gps_validation_status NOT NULL DEFAULT 'valido',
  is_flagged          boolean NOT NULL DEFAULT false,
  daily_allocation    text,
  photo_doc_id        uuid REFERENCES public.documents(id) ON DELETE SET NULL,

  recorded_at         timestamptz NOT NULL, -- True device punch time
  synced_at           timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Leave / Absence Requests (replaces DB-Ausencias)
CREATE TABLE public.leave_requests (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code          text NOT NULL UNIQUE, -- 'AUS-...'
  employee_id           uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  absence_date          date NOT NULL,
  end_date              date,
  reason                text NOT NULL,
  notes                 text,
  coord_status          public.leave_approval_status NOT NULL DEFAULT 'pendente',
  hr_status             public.leave_approval_status NOT NULL DEFAULT 'pendente',
  payroll_decision      public.leave_payroll_decision NOT NULL DEFAULT 'pendente',
  justification_doc_id  uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  reviewed_by_id        uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- Employee Compliance Documents (replaces DB-Documentos_RH)
CREATE TABLE public.hr_documents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id       uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  doc_type          text NOT NULL, -- 'CC','AR','Exame Médico','Seguro','Formação SISO', etc.
  expires_at        date,
  document_id       uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- 8. WAREHOUSE & PROCUREMENT DOMAIN
-- =============================================================================

-- Warehouses, Vans & Job Sites (replaces DB-Locations)
CREATE TABLE public.locations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_code       text NOT NULL UNIQUE, -- 'LOC-001','VAN-001','JOB-12'
  location_type       public.location_type NOT NULL DEFAULT 'warehouse',
  name                text NOT NULL UNIQUE,
  status              public.location_status NOT NULL DEFAULT 'active',
  obra_id             uuid UNIQUE REFERENCES public.obras(id) ON DELETE SET NULL,
  legal_entity_name   text,
  legal_nif           text,
  hq_address          text,
  discharge_address   text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Transport Guides / Guias de Transporte Header (normalized out of flat DB-Movements!)
CREATE TABLE public.transport_guides (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guide_code                text NOT NULL UNIQUE, -- 'GT-20261219-103000'
  origin_location_id        uuid REFERENCES public.locations(id) ON DELETE RESTRICT,
  destination_location_id   uuid REFERENCES public.locations(id) ON DELETE RESTRICT,
  dispatched_by_id          uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  dispatched_by_name        text,
  transported_by_name       text,
  driver_signature_doc_id   uuid REFERENCES public.documents(id) ON DELETE SET NULL,

  received_by_name          text,
  receiver_role             text,
  receiver_signature_doc_id uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  received_at               timestamptz,

  status                    public.guide_status NOT NULL DEFAULT 'em_transito',
  pdf_document_id           uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  notes                     text,
  dispatched_at             timestamptz NOT NULL DEFAULT now(),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

-- Normalized Stock Movements Ledger (replaces DB-Movements — eliminates magic emoji locations!)
CREATE TABLE public.stock_movements (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id           uuid UNIQUE,
  movement_type             public.movement_type NOT NULL,
  guide_id                  uuid REFERENCES public.transport_guides(id) ON DELETE CASCADE,
  daily_report_id           uuid REFERENCES public.daily_site_reports(id) ON DELETE SET NULL,
  obra_id                   uuid REFERENCES public.obras(id) ON DELETE SET NULL,
  origin_location_id        uuid REFERENCES public.locations(id) ON DELETE RESTRICT,
  destination_location_id   uuid REFERENCES public.locations(id) ON DELETE RESTRICT,
  resource_id               uuid NOT NULL REFERENCES public.resources(id) ON DELETE RESTRICT,
  quantity                  numeric(12,4) NOT NULL CHECK (quantity > 0),
  unit_cost_snapshot        numeric(12,4),
  is_confirmed              boolean NOT NULL DEFAULT true, -- false while guide is 'em_transito'
  performed_by_id           uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  notes                     text,

  recorded_at               timestamptz NOT NULL DEFAULT now(),
  synced_at                 timestamptz NOT NULL DEFAULT now(),
  created_at                timestamptz NOT NULL DEFAULT now()
);

-- Purchase Orders (replaces DB-Compras — normalizes JSON items array!)
CREATE TABLE public.purchase_orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_code             text NOT NULL UNIQUE, -- 'REQ-...'
  obra_id             uuid REFERENCES public.obras(id) ON DELETE SET NULL,
  supplier_id         uuid REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  supplier_email      text,
  requested_by_id     uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  approved_by_id      uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  approved_at         timestamptz,
  status              public.purchase_order_status NOT NULL DEFAULT 'pendente',
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.purchase_order_items (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id   uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  resource_id         uuid REFERENCES public.resources(id) ON DELETE SET NULL,
  item_name           text NOT NULL,
  unit                text NOT NULL DEFAULT 'un',
  quantity            numeric(12,4) NOT NULL CHECK (quantity > 0),
  unit_price          numeric(12,4)
);

-- =============================================================================
-- 9. FINANCE & COSTING DOMAIN
-- =============================================================================

-- Measurement Certificates / Autos de Medição (replaces DB-Historico_Autos)
CREATE TABLE public.measurement_autos (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auto_code             text NOT NULL UNIQUE, -- 'AUT-...'
  obra_id               uuid NOT NULL REFERENCES public.obras(id) ON DELETE RESTRICT,
  proposal_id           uuid REFERENCES public.proposals(id) ON DELETE SET NULL,
  sequence_number       integer NOT NULL DEFAULT 1,
  issued_at             date NOT NULL DEFAULT current_date,
  gross_value           numeric(12,2) NOT NULL DEFAULT 0,
  deposit_deducted      numeric(12,2) NOT NULL DEFAULT 0,
  net_payable           numeric(12,2) NOT NULL DEFAULT 0,
  cumulative_snapshot   jsonb NOT NULL DEFAULT '[]'::jsonb,
  pdf_document_id       uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  created_by_id         uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (obra_id, sequence_number)
);

-- Single Authoritative Invoices Ledger (merges duplicate DB-Faturacao sheets!)
CREATE TABLE public.invoices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_code        text NOT NULL UNIQUE, -- 'FAT-...' or TOConline ref
  obra_id             uuid NOT NULL REFERENCES public.obras(id) ON DELETE RESTRICT,
  auto_id             uuid REFERENCES public.measurement_autos(id) ON DELETE SET NULL,
  description         text NOT NULL,
  amount              numeric(12,2) NOT NULL,
  issued_at           date NOT NULL DEFAULT current_date,
  due_at              date,
  paid_at             date,
  status              public.invoice_status NOT NULL DEFAULT 'pendente_toconline',
  pdf_document_id     uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  created_by_id       uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Expenses & Multi-Obra Allocations (promotes write-only DB-Despesas to first-class table!)
CREATE TABLE public.expenses (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submitted_by_id     uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  invoice_date        date NOT NULL,
  supplier_name       text NOT NULL,
  expense_type        text NOT NULL, -- 'Combustível','Material','Alojamento','Alimentação','Portagens','Outro'
  total_amount        numeric(12,2) NOT NULL CHECK (total_amount >= 0),
  notes               text,
  receipt_doc_id      uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  synced_to_accounting boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.expense_obra_allocations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id          uuid NOT NULL REFERENCES public.expenses(id) ON DELETE CASCADE,
  obra_id             uuid NOT NULL REFERENCES public.obras(id) ON DELETE RESTRICT,
  allocated_amount    numeric(12,2) NOT NULL CHECK (allocated_amount >= 0),
  UNIQUE (expense_id, obra_id)
);

-- Budgeted vs Actual Indirect Costs per Obra (replaces DB-Custos_Indiretos_Obra)
CREATE TABLE public.obra_indirect_costs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_id             uuid NOT NULL REFERENCES public.obras(id) ON DELETE CASCADE,
  cost_type_id        uuid REFERENCES public.indirect_cost_types(id) ON DELETE SET NULL,
  budgeted_amount     numeric(12,2) NOT NULL DEFAULT 0,
  actual_amount       numeric(12,2) NOT NULL DEFAULT 0,
  notes               text,
  recorded_at         timestamptz NOT NULL DEFAULT now(),
  recorded_by_id      uuid REFERENCES public.employees(id) ON DELETE SET NULL
);

-- Migration Quarantine Table (ensures ZERO silent data loss during Sheets -> Supabase ETL)
CREATE TABLE public.migration_quarantine (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_spreadsheet  text NOT NULL,
  source_sheet        text NOT NULL,
  source_row_number   integer,
  error_reason        text NOT NULL,
  raw_row_json        jsonb NOT NULL,
  resolved            boolean NOT NULL DEFAULT false,
  resolved_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- 10. INDEXES
-- =============================================================================

CREATE INDEX idx_employees_auth_user        ON public.employees(auth_user_id);
CREATE INDEX idx_employees_role_status      ON public.employees(app_role, status);
CREATE INDEX idx_documents_entity           ON public.documents(entity_type, entity_id);
CREATE INDEX idx_contacts_client            ON public.contacts(client_id);
CREATE INDEX idx_contacts_email_lower       ON public.contacts(lower(email));
CREATE INDEX idx_processes_client           ON public.processes(client_id);
CREATE INDEX idx_processes_phase            ON public.processes(phase);
CREATE INDEX idx_quotes_process             ON public.quotes(process_id);
CREATE INDEX idx_quotes_status              ON public.quotes(status);
CREATE INDEX idx_quote_lines_quote          ON public.quote_lines(quote_id);
CREATE INDEX idx_proposals_process          ON public.proposals(process_id);
CREATE INDEX idx_proposals_quote            ON public.proposals(quote_id);
CREATE INDEX idx_proposals_status           ON public.proposals(status);
CREATE INDEX idx_obras_client               ON public.obras(client_id);
CREATE INDEX idx_obras_process              ON public.obras(process_id);
CREATE INDEX idx_obras_status               ON public.obras(status);
CREATE INDEX idx_obra_allocations_obra      ON public.obra_allocations(obra_id);
CREATE INDEX idx_obra_allocations_employee  ON public.obra_allocations(employee_id);
CREATE INDEX idx_obra_zones_obra            ON public.obra_zones(obra_id);
CREATE INDEX idx_field_work_logs_obra_date  ON public.field_work_logs(obra_id, work_date DESC);
CREATE INDEX idx_field_work_logs_emp_date   ON public.field_work_logs(employee_id, work_date DESC);
CREATE INDEX idx_daily_reports_obra_date    ON public.daily_site_reports(obra_id, report_date DESC);
CREATE INDEX idx_attendance_emp_recorded    ON public.attendance_punches(employee_id, recorded_at DESC);
CREATE INDEX idx_attendance_obra_recorded   ON public.attendance_punches(obra_id, recorded_at DESC);
CREATE INDEX idx_stock_movements_resource   ON public.stock_movements(resource_id);
CREATE INDEX idx_stock_movements_origin     ON public.stock_movements(origin_location_id) WHERE is_confirmed = true;
CREATE INDEX idx_stock_movements_dest       ON public.stock_movements(destination_location_id) WHERE is_confirmed = true;
CREATE INDEX idx_stock_movements_obra       ON public.stock_movements(obra_id);
CREATE INDEX idx_invoices_obra_status       ON public.invoices(obra_id, status);
CREATE INDEX idx_invoices_due_unpaid        ON public.invoices(due_at) WHERE status IN ('pendente_toconline','aguardando_pagamento','vencido');
CREATE INDEX idx_notifications_recipient    ON public.notifications(recipient_user_id, is_read, created_at DESC);

-- =============================================================================
-- 11. UPDATED_AT TRIGGERS
-- =============================================================================

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'job_titles','role_module_permissions','employees','clients','contacts',
    'processes','portal_access_grants','suppliers','resources','activities',
    'activity_recipes','payment_terms','indirect_cost_types','quotes',
    'proposals','obras','obra_allocations','obra_zones','field_work_logs',
    'checklist_submissions','leave_requests','hr_documents','locations',
    'transport_guides','purchase_orders','invoices','expenses'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      t, t
    );
  END LOOP;
END;
$$;

-- =============================================================================
-- 12. AUTHORITATIVE SQL VIEWS (RETIRING DUPLICATE SHEETS)
-- =============================================================================

-- 12.1 Live Stock Balances by Location & Resource (replaces full-sheet JS scan in getStockData)
CREATE OR REPLACE VIEW public.v_stock_balances AS
WITH ledger AS (
  SELECT destination_location_id AS location_id, resource_id, quantity AS delta
  FROM public.stock_movements
  WHERE is_confirmed = true AND destination_location_id IS NOT NULL
  UNION ALL
  SELECT origin_location_id AS location_id, resource_id, -quantity AS delta
  FROM public.stock_movements
  WHERE is_confirmed = true AND origin_location_id IS NOT NULL
)
SELECT
  l.id          AS location_id,
  l.name        AS location_name,
  l.location_type,
  r.id          AS resource_id,
  r.resource_code,
  r.name        AS resource_name,
  r.category    AS resource_category,
  r.unit,
  round(sum(ledger.delta), 4) AS qty_on_hand
FROM ledger
JOIN public.locations l ON l.id = ledger.location_id
JOIN public.resources r ON r.id = ledger.resource_id
GROUP BY l.id, l.name, l.location_type, r.id, r.resource_code, r.name, r.category, r.unit
HAVING abs(sum(ledger.delta)) > 0.0001;

-- 12.2 Unified Commercial & Production Kanban View (replaces the out-of-sync Pipeline sheet!)
CREATE OR REPLACE VIEW public.v_kanban_pipeline AS
SELECT
  p.id              AS process_id,
  p.process_code,
  p.name            AS project_name,
  c.name            AS client_name,
  z.name            AS zone_name,
  p.city,
  p.priority,
  p.is_urgent,
  p.is_suspended,
  q.id              AS quote_id,
  q.quote_code,
  q.status          AS quote_status,
  pr.id             AS proposal_id,
  pr.proposal_code,
  pr.status         AS proposal_status,
  pr.total_value    AS proposal_value,
  o.id              AS obra_id,
  o.obra_code,
  o.status          AS obra_status,
  o.progress_pct,
  COALESCE(o.updated_at, pr.updated_at, q.updated_at, p.updated_at) AS last_activity_at
FROM public.processes p
LEFT JOIN public.clients c    ON c.id = p.client_id
LEFT JOIN public.zones z      ON z.id = p.zone_id
LEFT JOIN public.quotes q     ON q.process_id = p.id
LEFT JOIN public.proposals pr ON pr.quote_id = q.id OR (pr.quote_id IS NULL AND pr.process_id = p.id)
LEFT JOIN public.obras o      ON o.proposal_id = pr.id;

-- 12.3 Obra Financial Summary View (single source of truth for Financeiro dashboard)
CREATE OR REPLACE VIEW public.v_obra_financial_summary AS
SELECT
  o.id AS obra_id,
  o.obra_code,
  o.project_name,
  c.name AS client_name,
  o.status,
  o.progress_pct,
  COALESCE(pr.total_value, 0) AS contracted_value,
  COALESCE(inv.total_invoiced, 0) AS total_invoiced,
  COALESCE(inv.total_paid, 0) AS total_paid,
  COALESCE(inv.total_overdue, 0) AS total_overdue,
  COALESCE(exp.total_expenses, 0) AS total_expenses,
  COALESCE(ind.actual_indirect, 0) AS actual_indirect_costs
FROM public.obras o
JOIN public.clients c ON c.id = o.client_id
LEFT JOIN public.proposals pr ON pr.id = o.proposal_id
LEFT JOIN (
  SELECT
    obra_id,
    sum(amount) FILTER (WHERE status <> 'anulado') AS total_invoiced,
    sum(amount) FILTER (WHERE status = 'pago') AS total_paid,
    sum(amount) FILTER (WHERE status = 'vencido') AS total_overdue
  FROM public.invoices
  GROUP BY obra_id
) inv ON inv.obra_id = o.id
LEFT JOIN (
  SELECT obra_id, sum(allocated_amount) AS total_expenses
  FROM public.expense_obra_allocations
  GROUP BY obra_id
) exp ON exp.obra_id = o.id
LEFT JOIN (
  SELECT obra_id, sum(actual_amount) AS actual_indirect
  FROM public.obra_indirect_costs
  GROUP BY obra_id
) ind ON ind.obra_id = o.id;
