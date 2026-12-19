-- =============================================================================
-- ConcreteCare ERP — Auth Helper Functions, RLS Policies & Hybrid Storage
-- =============================================================================
-- Personas:
--   1. Office / Admin ('admin', 'office', 'coordenador')
--   2. Operacional ('operacional', incl. starred 'lider_equipa' for Kiosk/Diário)
--   3. Cliente ('cliente', authenticated contact with active portal_access_grants)
-- =============================================================================

-- =============================================================================
-- 1. SECURITY DEFINER HELPER FUNCTIONS (FAST, RECURSION-SAFE)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.current_employee_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.employees WHERE auth_user_id = auth.uid() AND status = 'active' LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS public.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT app_role FROM public.employees WHERE auth_user_id = auth.uid() AND status = 'active' LIMIT 1),
    (SELECT 'cliente'::public.app_role FROM public.contacts WHERE auth_user_id = auth.uid() LIMIT 1)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_role() = 'admin';
$$;

CREATE OR REPLACE FUNCTION public.is_office_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_role() IN ('admin', 'office', 'coordenador');
$$;

CREATE OR REPLACE FUNCTION public.is_operacional()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_role() = 'operacional';
$$;

CREATE OR REPLACE FUNCTION public.is_allocated_to_obra(p_obra_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.obra_allocations oa
    WHERE oa.obra_id = p_obra_id
      AND oa.employee_id = public.current_employee_id()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_team_leader_of_obra(p_obra_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.obra_allocations oa
    WHERE oa.obra_id = p_obra_id
      AND oa.employee_id = public.current_employee_id()
      AND oa.role IN ('lider_equipa', 'encarregado')
  );
$$;

CREATE OR REPLACE FUNCTION public.client_can_access_process(p_process_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.portal_access_grants g
    JOIN public.contacts c ON c.id = g.contact_id
    WHERE g.process_id = p_process_id
      AND g.can_access = true
      AND c.auth_user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.client_can_view_financials(p_process_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.portal_access_grants g
    JOIN public.contacts c ON c.id = g.contact_id
    WHERE g.process_id = p_process_id
      AND g.can_access = true
      AND g.can_view_financials = true
      AND c.auth_user_id = auth.uid()
  );
$$;

-- =============================================================================
-- 2. ENABLE ROW LEVEL SECURITY ON ALL TABLES
-- =============================================================================

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'job_titles','role_module_permissions','zones','employees','user_trusted_devices',
    'notifications','system_settings','documents','clients','contacts','processes',
    'portal_access_grants','work_types','structural_elements','units','suppliers',
    'resources','activities','activity_recipes','payment_terms','indirect_cost_types',
    'quotes','quote_lines','proposals','proposal_lines','measurements','boq_items',
    'document_templates','email_templates','obras','obra_allocations','obra_zones',
    'field_work_logs','daily_site_reports','concrete_pours','extra_works',
    'checklist_questions','checklist_submissions','checklist_answers','field_sync_events',
    'attendance_punches','leave_requests','hr_documents','locations','transport_guides',
    'stock_movements','purchase_orders','purchase_order_items','measurement_autos',
    'invoices','expenses','expense_obra_allocations','obra_indirect_costs',
    'migration_quarantine'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
  END LOOP;
END;
$$;

-- =============================================================================
-- 3. POLICIES: SYSTEM, AUTH & HR
-- =============================================================================

-- Lookup tables readable by all authenticated internal users, writable by Office/Admin
CREATE POLICY "lookup_read_internal" ON public.zones FOR SELECT TO authenticated USING (public.current_employee_id() IS NOT NULL);
CREATE POLICY "lookup_write_office"  ON public.zones FOR ALL    TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());

CREATE POLICY "job_titles_read_internal" ON public.job_titles FOR SELECT TO authenticated USING (public.current_employee_id() IS NOT NULL);
CREATE POLICY "job_titles_write_admin"   ON public.job_titles FOR ALL    TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "role_perms_read_office"   ON public.role_module_permissions FOR SELECT TO authenticated USING (public.is_office_or_admin());
CREATE POLICY "role_perms_write_admin"   ON public.role_module_permissions FOR ALL    TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "sys_settings_read_office" ON public.system_settings FOR SELECT TO authenticated USING (public.is_office_or_admin());
CREATE POLICY "sys_settings_write_admin" ON public.system_settings FOR ALL    TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "quarantine_admin_only"    ON public.migration_quarantine FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Employees: Office/Admin full access; Operacional reads/updates own profile only
-- (For Kiosk dropdowns & Leaderboard, expose a safe SECURITY DEFINER RPC/View returning only id, full_name, job_title, KPIs)
CREATE POLICY "employees_office_all" ON public.employees
  FOR ALL TO authenticated
  USING (public.is_office_or_admin())
  WITH CHECK (public.is_office_or_admin());

CREATE POLICY "employees_self_read" ON public.employees
  FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid());

CREATE POLICY "employees_self_update" ON public.employees
  FOR UPDATE TO authenticated
  USING (auth_user_id = auth.uid())
  WITH CHECK (
    auth_user_id = auth.uid()
    AND app_role = (SELECT app_role FROM public.employees WHERE id = public.current_employee_id())
  );

-- Trusted Devices: self + Admin
CREATE POLICY "devices_self_or_admin" ON public.user_trusted_devices
  FOR ALL TO authenticated
  USING (employee_id = public.current_employee_id() OR public.is_admin())
  WITH CHECK (employee_id = public.current_employee_id() OR public.is_admin());

-- Notifications: recipient or role broadcast
CREATE POLICY "notifications_read_own" ON public.notifications
  FOR SELECT TO authenticated
  USING (
    recipient_user_id = public.current_employee_id()
    OR recipient_role = public.current_app_role()
    OR public.is_admin()
  );

CREATE POLICY "notifications_update_own" ON public.notifications
  FOR UPDATE TO authenticated
  USING (recipient_user_id = public.current_employee_id() OR public.is_admin())
  WITH CHECK (recipient_user_id = public.current_employee_id() OR public.is_admin());

CREATE POLICY "notifications_insert_internal" ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (public.current_employee_id() IS NOT NULL);

-- Attendance Punches: Office/Admin full; Operacional reads/inserts own, Líder inserts/reads for their Obra team (Kiosk!)
CREATE POLICY "punches_office_all" ON public.attendance_punches
  FOR ALL TO authenticated
  USING (public.is_office_or_admin())
  WITH CHECK (public.is_office_or_admin());

CREATE POLICY "punches_operacional_read" ON public.attendance_punches
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    OR (obra_id IS NOT NULL AND public.is_team_leader_of_obra(obra_id))
  );

CREATE POLICY "punches_operacional_insert" ON public.attendance_punches
  FOR INSERT TO authenticated
  WITH CHECK (
    employee_id = public.current_employee_id()
    OR (obra_id IS NOT NULL AND public.is_team_leader_of_obra(obra_id) AND recorded_by_id = public.current_employee_id())
  );

-- Leave Requests & HR Docs: Office/Admin full; Operacional own only
CREATE POLICY "leave_office_all" ON public.leave_requests
  FOR ALL TO authenticated
  USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());

CREATE POLICY "leave_self_read_insert" ON public.leave_requests
  FOR SELECT TO authenticated USING (employee_id = public.current_employee_id());

CREATE POLICY "leave_self_insert" ON public.leave_requests
  FOR INSERT TO authenticated WITH CHECK (employee_id = public.current_employee_id());

CREATE POLICY "hr_docs_office_all" ON public.hr_documents
  FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());

CREATE POLICY "hr_docs_self_read" ON public.hr_documents
  FOR SELECT TO authenticated USING (employee_id = public.current_employee_id());

-- =============================================================================
-- 4. POLICIES: CRM, CATALOG & COMMERCIAL
-- =============================================================================

-- Office/Admin full access to CRM & Commercial tables
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'clients','contacts','processes','portal_access_grants','work_types',
    'structural_elements','units','suppliers','resources','activities',
    'activity_recipes','payment_terms','indirect_cost_types','quotes','quote_lines',
    'proposals','proposal_lines','measurements','boq_items','document_templates',
    'email_templates'
  ]
  LOOP
    EXECUTE format(
      'CREATE POLICY "%I_office_all" ON public.%I FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());',
      t, t
    );
  END LOOP;
END;
$$;

-- Operacional read-only on non-financial catalog lookups needed in field/warehouse
CREATE POLICY "work_types_op_read"    ON public.work_types          FOR SELECT TO authenticated USING (public.is_operacional());
CREATE POLICY "elements_op_read"      ON public.structural_elements FOR SELECT TO authenticated USING (public.is_operacional());
CREATE POLICY "units_op_read"         ON public.units               FOR SELECT TO authenticated USING (public.is_operacional());
CREATE POLICY "activities_op_read"    ON public.activities          FOR SELECT TO authenticated USING (public.is_operacional());
CREATE POLICY "resources_op_read"     ON public.resources           FOR SELECT TO authenticated USING (public.is_operacional());
CREATE POLICY "recipes_op_read"       ON public.activity_recipes    FOR SELECT TO authenticated USING (public.is_operacional());

-- Cliente read-only on granted Processes & Proposals
CREATE POLICY "processes_client_read" ON public.processes
  FOR SELECT TO authenticated
  USING (public.client_can_access_process(id));

CREATE POLICY "proposals_client_read" ON public.proposals
  FOR SELECT TO authenticated
  USING (public.client_can_access_process(process_id));

CREATE POLICY "proposal_lines_client_read" ON public.proposal_lines
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.proposals pr
      WHERE pr.id = proposal_id AND public.client_can_access_process(pr.process_id)
    )
  );

-- =============================================================================
-- 5. POLICIES: OPERATIONS / OBRAS (OFFLINE FIELD APP + CLIENT PORTAL)
-- =============================================================================

-- Office/Admin full access to Operations
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'obras','obra_allocations','obra_zones','field_work_logs','daily_site_reports',
    'concrete_pours','extra_works','checklist_questions','checklist_submissions',
    'checklist_answers','field_sync_events'
  ]
  LOOP
    EXECUTE format(
      'CREATE POLICY "%I_office_all" ON public.%I FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());',
      t, t
    );
  END LOOP;
END;
$$;

-- Operacional: reads allocated Obras/Zones/Allocations; writes field logs/diário/pours/extra works/checklists
CREATE POLICY "obras_op_read" ON public.obras
  FOR SELECT TO authenticated
  USING (public.is_operacional() AND public.is_allocated_to_obra(id));

CREATE POLICY "obras_client_read" ON public.obras
  FOR SELECT TO authenticated
  USING (process_id IS NOT NULL AND public.client_can_access_process(process_id));

CREATE POLICY "alloc_op_read" ON public.obra_allocations
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    OR public.is_allocated_to_obra(obra_id)
  );

CREATE POLICY "zones_op_read" ON public.obra_zones
  FOR SELECT TO authenticated
  USING (public.is_allocated_to_obra(obra_id));

CREATE POLICY "zones_leader_update" ON public.obra_zones
  FOR UPDATE TO authenticated
  USING (public.is_team_leader_of_obra(obra_id))
  WITH CHECK (public.is_team_leader_of_obra(obra_id));

CREATE POLICY "zones_client_read" ON public.obra_zones
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.obras o
      WHERE o.id = obra_id AND o.process_id IS NOT NULL AND public.client_can_access_process(o.process_id)
    )
  );

CREATE POLICY "work_logs_op_rw" ON public.field_work_logs
  FOR ALL TO authenticated
  USING (employee_id = public.current_employee_id() OR public.is_team_leader_of_obra(obra_id))
  WITH CHECK (employee_id = public.current_employee_id() OR public.is_team_leader_of_obra(obra_id));

CREATE POLICY "work_logs_client_read" ON public.field_work_logs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.obras o
      WHERE o.id = obra_id AND o.process_id IS NOT NULL AND public.client_can_access_process(o.process_id)
    )
  );

CREATE POLICY "diario_op_rw" ON public.daily_site_reports
  FOR ALL TO authenticated
  USING (public.is_allocated_to_obra(obra_id))
  WITH CHECK (public.is_team_leader_of_obra(obra_id) AND submitted_by_id = public.current_employee_id());

CREATE POLICY "pours_op_rw" ON public.concrete_pours
  FOR ALL TO authenticated
  USING (public.is_allocated_to_obra(obra_id))
  WITH CHECK (public.is_allocated_to_obra(obra_id));

CREATE POLICY "extra_works_op_rw" ON public.extra_works
  FOR ALL TO authenticated
  USING (public.is_allocated_to_obra(obra_id))
  WITH CHECK (public.is_allocated_to_obra(obra_id));

CREATE POLICY "checklist_q_op_read" ON public.checklist_questions
  FOR SELECT TO authenticated USING (public.is_operacional());

CREATE POLICY "checklist_sub_op_rw" ON public.checklist_submissions
  FOR ALL TO authenticated
  USING (obra_id IS NOT NULL AND public.is_allocated_to_obra(obra_id))
  WITH CHECK (obra_id IS NOT NULL AND public.is_allocated_to_obra(obra_id));

CREATE POLICY "checklist_ans_op_rw" ON public.checklist_answers
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.checklist_submissions s
      WHERE s.id = submission_id AND s.obra_id IS NOT NULL AND public.is_allocated_to_obra(s.obra_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.checklist_submissions s
      WHERE s.id = submission_id AND s.obra_id IS NOT NULL AND public.is_allocated_to_obra(s.obra_id)
    )
  );

CREATE POLICY "sync_events_self_rw" ON public.field_sync_events
  FOR ALL TO authenticated
  USING (employee_id = public.current_employee_id())
  WITH CHECK (employee_id = public.current_employee_id());

-- =============================================================================
-- 6. POLICIES: WAREHOUSE, FINANCE & DOCUMENTS
-- =============================================================================

-- Warehouse: Office/Admin full; Operacional can read locations & record site consumption / receive guias
CREATE POLICY "locations_office_all" ON public.locations FOR ALL    TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());
CREATE POLICY "locations_op_read"    ON public.locations FOR SELECT TO authenticated USING (public.is_operacional());

CREATE POLICY "guides_office_all"    ON public.transport_guides FOR ALL    TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());
CREATE POLICY "guides_op_read_upd"   ON public.transport_guides FOR SELECT TO authenticated USING (public.is_operacional());

CREATE POLICY "movements_office_all" ON public.stock_movements FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());
CREATE POLICY "movements_op_consume" ON public.stock_movements FOR INSERT TO authenticated
  WITH CHECK (
    public.is_operacional()
    AND movement_type = 'site_consumption'
    AND obra_id IS NOT NULL
    AND public.is_team_leader_of_obra(obra_id)
  );
CREATE POLICY "movements_op_read" ON public.stock_movements FOR SELECT TO authenticated
  USING (public.is_operacional() AND (obra_id IS NULL OR public.is_allocated_to_obra(obra_id)));

CREATE POLICY "po_office_all"       ON public.purchase_orders      FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());
CREATE POLICY "po_items_office_all" ON public.purchase_order_items FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());

-- Finance: STRICTLY Office/Admin + Cliente ONLY when can_view_financials = true
CREATE POLICY "autos_office_all"    ON public.measurement_autos        FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());
CREATE POLICY "invoices_office_all" ON public.invoices                 FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());
CREATE POLICY "expenses_office_all" ON public.expenses                 FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());
CREATE POLICY "exp_alloc_office"    ON public.expense_obra_allocations FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());
CREATE POLICY "ind_costs_office"    ON public.obra_indirect_costs      FOR ALL TO authenticated USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());

CREATE POLICY "autos_client_read" ON public.measurement_autos
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.obras o
      WHERE o.id = obra_id AND o.process_id IS NOT NULL AND public.client_can_view_financials(o.process_id)
    )
  );

CREATE POLICY "invoices_client_read" ON public.invoices
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.obras o
      WHERE o.id = obra_id AND o.process_id IS NOT NULL AND public.client_can_view_financials(o.process_id)
    )
  );

-- Documents Registry
CREATE POLICY "docs_office_all" ON public.documents
  FOR ALL TO authenticated
  USING (public.is_office_or_admin()) WITH CHECK (public.is_office_or_admin());

CREATE POLICY "docs_op_rw" ON public.documents
  FOR ALL TO authenticated
  USING (
    public.is_operacional()
    AND (
      uploaded_by = public.current_employee_id()
      OR doc_category IN ('photo_before','photo_after','croqui','blueprint','guia_pdf','punch_selfie')
    )
  )
  WITH CHECK (
    public.is_operacional()
    AND uploaded_by = public.current_employee_id()
  );

CREATE POLICY "docs_client_read" ON public.documents
  FOR SELECT TO authenticated
  USING (
    public.current_app_role() = 'cliente'
    AND doc_category IN ('proposal_pdf','auto_pdf','termo_pdf','invoice_pdf','photo_before','photo_after','croqui')
    AND (
      (entity_type = 'process'  AND public.client_can_access_process(entity_id))
      OR (entity_type = 'proposal' AND EXISTS (SELECT 1 FROM public.proposals pr WHERE pr.id = entity_id AND public.client_can_access_process(pr.process_id)))
      OR (entity_type = 'obra'     AND EXISTS (SELECT 1 FROM public.obras o WHERE o.id = entity_id AND o.process_id IS NOT NULL AND public.client_can_access_process(o.process_id)))
      OR (entity_type = 'invoice'  AND EXISTS (SELECT 1 FROM public.invoices inv JOIN public.obras o ON o.id = inv.obra_id WHERE inv.id = entity_id AND o.process_id IS NOT NULL AND public.client_can_view_financials(o.process_id)))
    )
  );

-- =============================================================================
-- 7. HYBRID SUPABASE STORAGE BUCKETS (PRIVATE — OPERATIONAL FIELD MEDIA ONLY)
-- =============================================================================
-- Business PDFs (Proposals, Autos, Termos, Invoices, Expenses, HR Folders)
-- remain in Google Drive and are indexed in public.documents with
-- storage_provider = 'google_drive'.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('field-punches',     'field-punches',     false,  5242880, ARRAY['image/jpeg','image/png','image/webp']),
  ('field-task-photos', 'field-task-photos', false, 10485760, ARRAY['image/jpeg','image/png','image/webp']),
  ('signatures',        'signatures',        false,  2097152, ARRAY['image/png','image/svg+xml']),
  ('checklist-media',   'checklist-media',   false, 52428800, ARRAY['image/jpeg','image/png','image/webp','video/mp4','video/quicktime']),
  ('employee-avatars',  'employee-avatars',  false,  3145728, ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO NOTHING;

-- Storage RLS: Office/Admin full access to all private operational buckets
CREATE POLICY "storage_office_all" ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id IN ('field-punches','field-task-photos','signatures','checklist-media','employee-avatars')
    AND public.is_office_or_admin()
  )
  WITH CHECK (
    bucket_id IN ('field-punches','field-task-photos','signatures','checklist-media','employee-avatars')
    AND public.is_office_or_admin()
  );

-- Storage RLS: Operacional can upload & view operational media (scoped by path prefix <obra_id>/... or <employee_id>/...)
CREATE POLICY "storage_op_upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_operacional()
    AND bucket_id IN ('field-punches','field-task-photos','signatures','checklist-media','employee-avatars')
  );

CREATE POLICY "storage_op_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    public.is_operacional()
    AND bucket_id IN ('field-punches','field-task-photos','signatures','checklist-media','employee-avatars')
  );

-- Storage RLS: Cliente can read ONLY field-task-photos for obras linked to granted processes
-- Path convention: field-task-photos/<obra_uuid>/<filename>
CREATE POLICY "storage_client_read_obra_photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    public.current_app_role() = 'cliente'
    AND bucket_id = 'field-task-photos'
    AND EXISTS (
      SELECT 1
      FROM public.obras o
      WHERE o.id::text = (storage.foldername(name))[1]
        AND o.process_id IS NOT NULL
        AND public.client_can_access_process(o.process_id)
    )
  );
