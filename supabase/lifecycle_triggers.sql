-- =============================================================================
-- ConcreteCare ERP — Authoritative PostgreSQL Lifecycle State Machine Triggers
-- Replaces scattered GAS sheet-sync transitions in 6_Mod_Comercial.js,
-- 2_Mod_Financeiro.js, 3_Mod_Obras.js & 4_Mod_Armazem.js.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. PROCESS CREATED -> Auto-enter Pipeline Orçamentação ("Não Iniciadas")
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_process_defaults()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.kanban_status IS NULL OR trim(NEW.kanban_status) = '' THEN
    NEW.kanban_status := 'Não Iniciadas';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_process_defaults ON public.processes;
CREATE TRIGGER tr_process_defaults
BEFORE INSERT ON public.processes
FOR EACH ROW EXECUTE FUNCTION public.trg_process_defaults();

-- -----------------------------------------------------------------------------
-- 2. QUOTE CREATED / UPDATED -> Move Process & Card across Pipeline Orçamentação
--    Creating a Quote moves "Não Iniciadas" -> "Em Estudo orçamental"
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_quote_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_stage text;
BEGIN
  -- On INSERT, default new quotes into "em_estudo" if still draft/not started
  IF TG_OP = 'INSERT' AND NEW.status IN ('nao_iniciada', 'rascunho') THEN
    NEW.status := 'em_estudo';
  END IF;

  v_stage := CASE NEW.status
    WHEN 'nao_iniciada'       THEN 'Não Iniciadas'
    WHEN 'em_estudo'          THEN 'Em Estudo orçamental'
    WHEN 'em_revisao'         THEN 'Em Revisão'
    WHEN 'pendente_aprovacao' THEN 'Em Aprovação Interna'
    WHEN 'aprovado_tecnico'   THEN 'Aprovados'
    ELSE NULL
  END;

  IF NEW.process_id IS NOT NULL AND v_stage IS NOT NULL THEN
    UPDATE public.processes
       SET kanban_status = v_stage
     WHERE id = NEW.process_id
       AND kanban_status IS DISTINCT FROM v_stage;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_quote_lifecycle ON public.quotes;
CREATE TRIGGER tr_quote_lifecycle
BEFORE INSERT OR UPDATE OF status ON public.quotes
FOR EACH ROW EXECUTE FUNCTION public.trg_quote_lifecycle();

-- -----------------------------------------------------------------------------
-- 3. PROPOSAL CREATED / UPDATED -> Sync Kanban Stage + Auto-Create OBRA on Adjudicadas
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_proposal_before()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Keep status and kanban_stage synchronized both ways
  IF TG_OP = 'INSERT' THEN
    IF NEW.kanban_stage IS NULL THEN
      NEW.kanban_stage := CASE NEW.status
        WHEN 'aguardar_proposta'   THEN 'A aguardar proposta'
        WHEN 'rascunho'            THEN 'Em Estudo Comercial'
        WHEN 'em_estudo_comercial' THEN 'Em Estudo Comercial'
        WHEN 'aguardar_aprovacao'  THEN 'Em Estudo Comercial'
        WHEN 'enviada'             THEN 'Enviadas'
        WHEN 'eminente'            THEN 'Eminentes'
        WHEN 'adjudicada'          THEN 'Adjudicadas'
        WHEN 'rejeitada'           THEN 'Rejeitadas'
        ELSE NEW.kanban_stage
      END;
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.kanban_stage IS NOT DISTINCT FROM OLD.kanban_stage THEN
    NEW.kanban_stage := CASE NEW.status
      WHEN 'aguardar_proposta'   THEN 'A aguardar proposta'
      WHEN 'rascunho'            THEN 'Em Estudo Comercial'
      WHEN 'em_estudo_comercial' THEN 'Em Estudo Comercial'
      WHEN 'aguardar_aprovacao'  THEN 'Em Estudo Comercial'
      WHEN 'enviada'             THEN 'Enviadas'
      WHEN 'eminente'            THEN 'Eminentes'
      WHEN 'adjudicada'          THEN 'Adjudicadas'
      WHEN 'rejeitada'           THEN 'Rejeitadas'
      ELSE NEW.kanban_stage
    END;
  ELSIF NEW.kanban_stage IS DISTINCT FROM OLD.kanban_stage AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    NEW.status := CASE NEW.kanban_stage
      WHEN 'A aguardar proposta' THEN 'aguardar_proposta'::public.proposal_status
      WHEN 'Em Estudo Comercial' THEN 'em_estudo_comercial'::public.proposal_status
      WHEN 'Enviadas'            THEN 'enviada'::public.proposal_status
      WHEN 'Eminentes'           THEN 'eminente'::public.proposal_status
      WHEN 'Adjudicadas'         THEN 'adjudicada'::public.proposal_status
      WHEN 'Rejeitadas'          THEN 'rejeitada'::public.proposal_status
      ELSE NEW.status
    END;
  END IF;

  IF NEW.status = 'enviada' AND NEW.sent_at IS NULL THEN
    NEW.sent_at := now();
  END IF;

  IF NEW.status = 'adjudicada' THEN
    IF NEW.adjudicated_at IS NULL THEN
      NEW.adjudicated_at := now();
    END IF;
    NEW.adjudication_locked := true;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_proposal_before ON public.proposals;
CREATE TRIGGER tr_proposal_before
BEFORE INSERT OR UPDATE OF status, kanban_stage ON public.proposals
FOR EACH ROW EXECUTE FUNCTION public.trg_proposal_before();

CREATE OR REPLACE FUNCTION public.trg_proposal_adjudicated_after()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_proc       record;
  v_client_id  uuid;
  v_obra_code  text;
  v_base_num   text;
BEGIN
  -- Only fire when transitioning into adjudicada
  IF NEW.status <> 'adjudicada' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'adjudicada' THEN
    RETURN NEW;
  END IF;

  IF NEW.process_id IS NOT NULL THEN
    SELECT * INTO v_proc FROM public.processes WHERE id = NEW.process_id;
    UPDATE public.processes
       SET phase = 'em_obra'
     WHERE id = NEW.process_id
       AND phase <> 'em_obra';
  END IF;

  v_client_id := COALESCE(NEW.client_id, v_proc.client_id);

  -- Auto-create OBRA in Pipeline Administrativo (1. Adjudicadas) if not already created
  IF v_client_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.obras WHERE proposal_id = NEW.id
  ) THEN
    v_base_num := regexp_replace(split_part(COALESCE(NEW.proposal_code, ''), ' - ', 1), '^PC-', '', 'i');
    IF v_base_num = '' THEN
      v_obra_code := 'OBRA-' || to_char(now(), 'YYMMDDHH24MISS');
    ELSE
      v_obra_code := 'OBRA-' || v_base_num;
    END IF;

    IF EXISTS (SELECT 1 FROM public.obras WHERE obra_code = v_obra_code) THEN
      v_obra_code := v_obra_code || '-' || substr(replace(NEW.id::text, '-', ''), 1, 4);
    END IF;

    INSERT INTO public.obras (
      obra_code,
      process_id,
      proposal_id,
      client_id,
      project_name,
      priority,
      zone_id,
      district,
      city,
      address,
      latitude,
      longitude,
      status,
      adjudicated_at
    ) VALUES (
      v_obra_code,
      NEW.process_id,
      NEW.id,
      v_client_id,
      COALESCE(NULLIF(trim(NEW.project_name), ''), v_proc.name, NEW.proposal_name, NEW.proposal_code),
      COALESCE(NEW.priority, v_proc.priority, 'P2'::public.priority_level),
      v_proc.zone_id,
      v_proc.district,
      COALESCE(NULLIF(trim(NEW.city), ''), v_proc.city),
      v_proc.address,
      v_proc.latitude,
      v_proc.longitude,
      'adjudicada'::public.obra_status,
      current_date
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_proposal_adjudicated_after ON public.proposals;
CREATE TRIGGER tr_proposal_adjudicated_after
AFTER INSERT OR UPDATE OF status ON public.proposals
FOR EACH ROW EXECUTE FUNCTION public.trg_proposal_adjudicated_after();

-- -----------------------------------------------------------------------------
-- 4. INVOICE ISSUED / PAID / OVERDUE -> Auto-advance Obra in Pipeline Administrativo
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_invoice_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_obra_status   public.obra_status;
  v_obra_progress numeric;
  v_unpaid_count  integer;
BEGIN
  SELECT status, progress_pct INTO v_obra_status, v_obra_progress
    FROM public.obras
   WHERE id = NEW.obra_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- Initial invoice issued on Adjudicada / Proposta Auto -> 3. Fatura Inicial
  IF TG_OP = 'INSERT' AND v_obra_status IN ('adjudicada', 'auto_inicial') AND NEW.status <> 'anulado' THEN
    UPDATE public.obras SET status = 'fatura_inicial' WHERE id = NEW.obra_id;
    RETURN NEW;
  END IF;

  -- Final invoice issued on Faturas p/ Emitir -> 11. Faturas Enviadas
  IF TG_OP = 'INSERT' AND v_obra_status = 'faturas_por_emitir' AND NEW.status <> 'anulado' THEN
    UPDATE public.obras SET status = 'faturado_aguarda_pagamento' WHERE id = NEW.obra_id;
    RETURN NEW;
  END IF;

  -- Invoice became overdue -> 12. Faturas Vencidas
  IF NEW.status = 'vencido' AND v_obra_status = 'faturado_aguarda_pagamento' THEN
    UPDATE public.obras SET status = 'faturado_vencido' WHERE id = NEW.obra_id;
    RETURN NEW;
  END IF;

  -- Invoice marked PAID
  IF NEW.status = 'pago' THEN
    IF v_obra_status = 'fatura_inicial' THEN
      -- Paid initial invoice -> 4. Enviado a Produção (appears in Obras -> 1. Em preparação)
      UPDATE public.obras SET status = 'em_preparacao' WHERE id = NEW.obra_id;
    ELSIF v_obra_status IN ('faturado_aguarda_pagamento', 'faturado_vencido') THEN
      SELECT count(*) INTO v_unpaid_count
        FROM public.invoices
       WHERE obra_id = NEW.obra_id
         AND status NOT IN ('pago', 'anulado');
      IF v_unpaid_count = 0 AND COALESCE(v_obra_progress, 0) >= 100 THEN
        UPDATE public.obras SET status = 'pago' WHERE id = NEW.obra_id;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_invoice_lifecycle ON public.invoices;
CREATE TRIGGER tr_invoice_lifecycle
AFTER INSERT OR UPDATE OF status ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.trg_invoice_lifecycle();

-- -----------------------------------------------------------------------------
-- 5. TEAM ALLOCATED -> Move Obra "1. Em preparação" -> "2. Planeado"
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_allocation_plans_obra()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.obras
     SET status = 'planeada',
         planning_status = 'concluido'
   WHERE id = NEW.obra_id
     AND status = 'em_preparacao';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_allocation_plans_obra ON public.obra_allocations;
CREATE TRIGGER tr_allocation_plans_obra
AFTER INSERT ON public.obra_allocations
FOR EACH ROW EXECUTE FUNCTION public.trg_allocation_plans_obra();

-- -----------------------------------------------------------------------------
-- 6. FIRST DIÁRIO DE OBRA (Terreno PWA) -> Move Obra -> "3. Em Execução"
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_diario_starts_obra()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.obras
     SET status = 'em_execucao',
         actual_start_date = COALESCE(actual_start_date, NEW.report_date)
   WHERE id = NEW.obra_id
     AND status IN ('em_preparacao', 'planeada');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_diario_starts_obra ON public.daily_site_reports;
CREATE TRIGGER tr_diario_starts_obra
AFTER INSERT ON public.daily_site_reports
FOR EACH ROW EXECUTE FUNCTION public.trg_diario_starts_obra();

-- -----------------------------------------------------------------------------
-- 7. OBRA PROGRESS 100% -> Move "3. Em Execução" -> "4. Termo p/ Executar"
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_obra_progress_complete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.progress_pct >= 100 AND NEW.status = 'em_execucao' THEN
    NEW.status := 'termo_entrega_pendente';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_obra_progress_complete ON public.obras;
CREATE TRIGGER tr_obra_progress_complete
BEFORE UPDATE OF progress_pct ON public.obras
FOR EACH ROW EXECUTE FUNCTION public.trg_obra_progress_complete();

-- -----------------------------------------------------------------------------
-- 8. TRANSPORT GUIDE RECEIVED -> Auto-confirm linked Stock Movements
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_guide_received_confirms_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'recebido' AND (OLD.status IS DISTINCT FROM 'recebido') THEN
    UPDATE public.stock_movements
       SET is_confirmed = true
     WHERE guide_id = NEW.id
       AND is_confirmed = false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_guide_received_confirms_stock ON public.transport_guides;
CREATE TRIGGER tr_guide_received_confirms_stock
AFTER UPDATE OF status ON public.transport_guides
FOR EACH ROW EXECUTE FUNCTION public.trg_guide_received_confirms_stock();
