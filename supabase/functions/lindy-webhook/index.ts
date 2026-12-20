// =========================================================================
// ConcreteCare ERP — Lindy AI Full-ERP Webhook API (v3.0 — Supabase)
// =========================================================================
// 100% backwards-compatible with GAS 8_Api_LindyWebhook.js (all 12 legacy
// actions, GET + POST, body auth.secret OR x-lindy-secret / Bearer header)
// PLUS full read/write ERP access across CRM, Quotes, Proposals, Obras,
// Field Reports, Warehouse/Tools Inventory, Transport Guides, Finance & HR.
// =========================================================================

const API_VERSION = "2026-12-20.v3-supabase-full-erp";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-lindy-secret"
};

const READ_ONLY_ACTIONS = new Set([
  "ping", "listActions", "getCatalog", "getDashboardSummary",
  "findClient", "findContact", "findProcess", "listProcesses",
  "getQuote", "listQuotes", "getProposal", "listProposals",
  "listObras", "getObra", "listDailyReports", "listSiteInspections",
  "listLocations", "getJobsiteInventory", "listTransportGuides",
  "listInvoices", "listExpenses", "listEmployees", "listLeaveRequests",
  "queryTable"
]);

const WRITE_ACTIONS = new Set([
  "createClient", "updateClient",
  "createContact", "updateContact",
  "createProcess", "updateProcess",
  "createRFQWithDraftQuote", "updateDraftQuote", "renameQuote", "updateQuoteStatus",
  "createProposalFromQuote", "updateProposalStatus",
  "updateObra", "allocateTeam",
  "createTransportGuide",
  "createInvoice", "updateInvoiceStatus",
  "createExpense",
  "updateLeaveRequest"
]);

const ALLOWED_QUERY_TABLES = new Set([
  "clients", "contacts", "processes", "quotes", "quote_lines",
  "proposals", "proposal_lines", "obras", "obra_allocations", "obra_zones",
  "daily_site_reports", "site_inspections", "locations", "resources",
  "transport_guides", "stock_movements", "invoices", "expenses",
  "employees", "leave_requests", "activities", "work_types", "zones", "suppliers"
]);

const ALL_ACTIONS = [...READ_ONLY_ACTIONS, ...WRITE_ACTIONS];

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

async function sb(path: string, opts: { method?: string; body?: unknown; prefer?: string } = {}) {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const r = await fetch(`${url}/rest/v1/${path}`, {
    method: opts.method || "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(opts.prefer ? { Prefer: opts.prefer } : {})
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`DB ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

function normText(v: unknown) {
  return String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function normNif(v: unknown) {
  const s = String(v || "").trim().toUpperCase().replace(/[\s.\-]/g, "");
  return s.startsWith("PT") && /^\d+$/.test(s.slice(2)) ? s.slice(2) : s;
}

function extractSecret(req: Request, body: any, url: URL): string {
  const hdr = req.headers.get("x-lindy-secret") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (hdr) return hdr;
  if (typeof body?.auth === "string") return body.auth.trim();
  if (body?.auth?.secret) return String(body.auth.secret).trim();
  if (body?.secret) return String(body.secret).trim();
  const qp = url.searchParams.get("secret");
  return qp ? qp.trim() : "";
}

function mergeParams(body: any): any {
  const out: any = { ...(body || {}) };
  if (body?.params && typeof body.params === "object") Object.assign(out, body.params);
  if (body?.data && typeof body.data === "object" && !Array.isArray(body.data)) Object.assign(out, body.data);
  return out;
}

async function resolveOrCreateClient(clientData: any) {
  const id = clientData?.id || clientData?.clientId;
  if (id) {
    const rows = await sb(`clients?id=eq.${encodeURIComponent(id)}&limit=1`);
    if (rows?.[0]) return rows[0];
  }
  const nif = normNif(clientData?.nif);
  if (nif) {
    const rows = await sb(`clients?nif=eq.${encodeURIComponent(nif)}&limit=1`);
    if (rows?.[0]) return rows[0];
  }
  const name = String(clientData?.name || clientData?.nome || "").trim();
  if (!name) return null;
  const byName = await sb(`clients?name=ilike.${encodeURIComponent(name)}&limit=1`);
  if (byName?.[0]) return byName[0];

  const code = `CLI-${Date.now().toString().slice(-5)}`;
  const created = await sb("clients", {
    method: "POST",
    prefer: "return=representation",
    body: [{
      client_code: code,
      name,
      nif: nif || null,
      email: clientData?.email || null,
      phone: clientData?.phone || clientData?.telefone || null,
      city: clientData?.city || clientData?.localidade || null,
      address: clientData?.address || clientData?.morada || null,
      client_type: clientData?.clientType || clientData?.tipo || "Empresa",
      notes: clientData?.notes || null
    }]
  });
  return created?.[0] || null;
}

async function resolveOrCreateContact(contactData: any, clientId: string | null) {
  const id = contactData?.id || contactData?.contactId;
  if (id) {
    const rows = await sb(`contacts?id=eq.${encodeURIComponent(id)}&limit=1`);
    if (rows?.[0]) return rows[0];
  }
  const email = String(contactData?.email || "").trim().toLowerCase();
  if (email) {
    const rows = await sb(`contacts?email=ilike.${encodeURIComponent(email)}&limit=1`);
    if (rows?.[0]) return rows[0];
  }
  const fullName = String(contactData?.full_name || contactData?.fullName || contactData?.name || contactData?.nome || "").trim();
  if (!fullName && !email) return null;

  const code = `CNT-${Date.now().toString().slice(-5)}`;
  const created = await sb("contacts", {
    method: "POST",
    prefer: "return=representation",
    body: [{
      contact_code: code,
      full_name: fullName || email,
      email: email || null,
      phone: contactData?.phone || contactData?.telemovel || contactData?.telefone || null,
      job_role: contactData?.job_role || contactData?.role || contactData?.cargo || null,
      client_id: clientId || null
    }]
  });
  return created?.[0] || null;
}

async function lookupWorkTypeId(workTypeName: string | undefined): Promise<string | null> {
  if (!workTypeName) return null;
  const rows = await sb(`work_types?name=ilike.${encodeURIComponent(workTypeName.trim())}&limit=1`);
  return rows?.[0]?.id || null;
}

async function enrichQuoteLines(rawLines: any[]) {
  if (!Array.isArray(rawLines) || !rawLines.length) return [];
  const acts = await sb("activities?select=id,activity_code,name,unit,cost_direct_total,pvp_base&is_active=eq.true&limit=1000");
  const byId = new Map<string, any>();
  const byCode = new Map<string, any>();
  const byName = new Map<string, any>();
  for (const a of acts || []) {
    byId.set(a.id, a);
    if (a.activity_code) byCode.set(normText(a.activity_code), a);
    if (a.name) byName.set(normText(a.name), a);
  }
  return rawLines.map((l: any, i: number) => {
    const rawName = String(l.activityName || l.atividade || l.name || "Atividade").trim();
    const matched = (l.activityId && byId.get(l.activityId))
      || (l.activityCode && byCode.get(normText(l.activityCode)))
      || byCode.get(normText(rawName.split(" - ")[0]))
      || byName.get(normText(rawName));
    return {
      sort_order: i + 1,
      activity_id: matched?.id || l.activityId || null,
      activity_name: matched?.name || rawName,
      structural_element: l.structuralElement || l.elemento || null,
      unit: l.unit || l.unidade || matched?.unit || "m2",
      quantity: Number(l.quantity ?? l.qtd ?? 0),
      unit_cost: Number(l.unitCost ?? matched?.cost_direct_total ?? 0),
      unit_pvp: Number(l.unitPvp ?? matched?.pvp_base ?? 0)
    };
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST" && req.method !== "GET") {
    return json({ ok: false, success: false, error: "METHOD_NOT_ALLOWED" }, 405);
  }

  try {
    const url = new URL(req.url);
    let body: any = {};
    if (req.method === "GET") {
      for (const [k, v] of url.searchParams.entries()) body[k] = v;
      if (body.payload) {
        try { body = JSON.parse(body.payload); } catch { return json({ ok: false, error: "INVALID_JSON" }, 400); }
      }
      if (!body.action && !body.catalog) body.action = "ping";
    } else {
      const text = await req.text();
      if (text) {
        try { body = JSON.parse(text); } catch { return json({ ok: false, error: "INVALID_JSON" }, 400); }
      }
    }

    const rawAction = String(body.action || (body.catalog ? "getCatalog" : "") || "").trim();
    const action = rawAction === "catalog" ? "getCatalog" : rawAction;
    if (!action || (!READ_ONLY_ACTIONS.has(action) && !WRITE_ACTIONS.has(action))) {
      return json({ ok: false, success: false, error: "UNKNOWN_ACTION", action, supported: ALL_ACTIONS }, 400);
    }
    if (req.method === "GET" && WRITE_ACTIONS.has(action)) {
      return json({ ok: false, success: false, error: "METHOD_NOT_ALLOWED", message: `Write action '${action}' requires POST.` }, 405);
    }

    const expected = (Deno.env.get("LINDY_WEBHOOK_SECRET") || "").trim();
    const provided = extractSecret(req, body, url);
    if (action !== "ping" && action !== "listActions") {
      if (!expected || provided !== expected) {
        return json({ ok: false, success: false, error: "UNAUTHORIZED", action }, 401);
      }
    } else if (provided && expected && provided !== expected) {
      return json({ ok: false, success: false, error: "UNAUTHORIZED", action }, 401);
    }

    const p = mergeParams(body);

    // =========================================================================
    // 1. SYSTEM & DISCOVERY
    // =========================================================================
    if (action === "ping" || action === "listActions") {
      return json({
        ok: true, success: true, action,
        service: "concretecare-lindy-webhook",
        version: API_VERSION,
        readActions: [...READ_ONLY_ACTIONS],
        writeActions: [...WRITE_ACTIONS],
        queryableTables: [...ALLOWED_QUERY_TABLES],
        timestamp: new Date().toISOString()
      });
    }

    if (action === "getCatalog") {
      const [workTypes, activities, zones, locations] = await Promise.all([
        sb("work_types?select=id,code,name&is_active=eq.true&order=sort_order"),
        sb("activities?select=id,activity_code,work_type_id,name,unit,cost_direct_total,pvp_base&is_active=eq.true&order=activity_code&limit=500"),
        sb("zones?select=id,name&is_active=eq.true&order=name"),
        sb("locations?select=id,location_code,name,location_type,obra_id&status=eq.active&order=name")
      ]);
      return json({
        ok: true, success: true, action,
        canonicalElements: ["Fundações", "Muros", "Lajes", "Piscinas", "Fossos", "Tetos", "Colunas"],
        workTypes, activities, zones, locations
      });
    }

    if (action === "getDashboardSummary") {
      const [procs, quotes, props, obras, invs, guides] = await Promise.all([
        sb("processes?select=id,phase,priority,kanban_status"),
        sb("quotes?select=id,status,total_pvp"),
        sb("proposals?select=id,status,total_value"),
        sb("obras?select=id,operational_status,progress_pct,total_contract_value"),
        sb("invoices?select=id,status,amount_total,due_date"),
        sb("transport_guides?select=id,status")
      ]);
      return json({
        ok: true, success: true, action,
        summary: {
          processes: { total: procs.length, byPhase: countBy(procs, "phase") },
          quotes: { total: quotes.length, byStatus: countBy(quotes, "status"), totalPvp: sumBy(quotes, "total_pvp") },
          proposals: { total: props.length, byStatus: countBy(props, "status"), totalValue: sumBy(props, "total_value") },
          obras: { total: obras.length, byStatus: countBy(obras, "operational_status"), contractValue: sumBy(obras, "total_contract_value") },
          invoices: { total: invs.length, byStatus: countBy(invs, "status"), totalBilled: sumBy(invs, "amount_total") },
          transportGuides: { total: guides.length, inTransit: guides.filter((g: any) => g.status === "em_transito").length }
        }
      });
    }

    // =========================================================================
    // 2. CRM — CLIENTS, CONTACTS, PROCESSES
    // =========================================================================
    if (action === "findClient") {
      const q = encodeURIComponent(`%${String(p.query || p.name || p.nome || p.nif || "").trim()}%`);
      const rows = await sb(`clients?select=id,client_code,name,nif,email,phone,city,client_type&or=(name.ilike.${q},nif.ilike.${q},email.ilike.${q})&limit=25`);
      return json({ ok: true, success: true, action, clients: rows });
    }

    if (action === "createClient") {
      const row = await resolveOrCreateClient(p);
      if (!row) return json({ ok: false, error: "MISSING_CLIENT_NAME" }, 400);
      return json({ ok: true, success: true, action, client: row });
    }

    if (action === "updateClient") {
      const id = String(p.id || p.clientId || "").trim();
      if (!id) return json({ ok: false, error: "MISSING_CLIENT_ID" }, 400);
      const patch: any = {};
      for (const k of ["name", "nif", "email", "phone", "city", "address", "postal_code", "client_type", "notes"]) {
        if (p[k] !== undefined) patch[k] = p[k];
      }
      const rows = await sb(`clients?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=representation", body: patch });
      return json({ ok: true, success: true, action, client: rows?.[0] || null });
    }

    if (action === "findContact") {
      const q = encodeURIComponent(`%${String(p.query || p.email || p.name || p.nome || "").trim()}%`);
      const rows = await sb(`contacts?select=id,contact_code,full_name,email,phone,job_role,client_id,clients(name)&or=(full_name.ilike.${q},email.ilike.${q},phone.ilike.${q})&limit=25`);
      return json({ ok: true, success: true, action, contacts: rows });
    }

    if (action === "createContact") {
      const row = await resolveOrCreateContact(p, p.clientId || p.client_id || null);
      if (!row) return json({ ok: false, error: "MISSING_CONTACT_INFO" }, 400);
      return json({ ok: true, success: true, action, contact: row });
    }

    if (action === "updateContact") {
      const id = String(p.id || p.contactId || "").trim();
      if (!id) return json({ ok: false, error: "MISSING_CONTACT_ID" }, 400);
      const patch: any = {};
      for (const k of ["full_name", "email", "phone", "job_role", "client_id", "salutation"]) {
        if (p[k] !== undefined) patch[k] = p[k];
      }
      const rows = await sb(`contacts?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=representation", body: patch });
      return json({ ok: true, success: true, action, contact: rows?.[0] || null });
    }

    if (action === "findProcess") {
      const q = encodeURIComponent(`%${String(p.query || p.name || p.nome || p.processCode || "").trim()}%`);
      const rows = await sb(`processes?select=id,process_code,name,city,address,phase,priority,kanban_status,client_id,clients(name)&or=(name.ilike.${q},process_code.ilike.${q},city.ilike.${q})&limit=25`);
      return json({ ok: true, success: true, action, processes: rows });
    }

    if (action === "listProcesses") {
      const limit = Math.min(100, Number(p.limit || 30));
      const phaseFilter = p.phase ? `&phase=eq.${encodeURIComponent(p.phase)}` : "";
      const rows = await sb(`processes?select=id,process_code,name,city,phase,priority,kanban_status,created_at,clients(name)&order=created_at.desc&limit=${limit}${phaseFilter}`);
      return json({ ok: true, success: true, action, processes: rows });
    }

    if (action === "createProcess") {
      const name = String(p.name || p.projectName || p.nome || "").trim();
      if (!name) return json({ ok: false, error: "MISSING_PROCESS_NAME" }, 400);
      const client = p.client ? await resolveOrCreateClient(p.client) : null;
      const clientId = p.clientId || p.client_id || client?.id || null;
      const contact = p.contact ? await resolveOrCreateContact(p.contact, clientId) : null;
      const prjCode = `PRJ-${Date.now().toString().slice(-5)}`;
      const rows = await sb("processes", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          process_code: prjCode,
          name,
          client_id: clientId,
          primary_contact_id: p.contactId || contact?.id || null,
          city: p.city || p.localidade || null,
          address: p.address || p.morada || null,
          priority: p.priority || "P2",
          source: p.source || "Lindy AI",
          notes: p.notes || null
        }]
      });
      return json({ ok: true, success: true, action, process: rows?.[0], client, contact });
    }

    if (action === "updateProcess") {
      const id = String(p.id || p.processId || "").trim();
      if (!id) return json({ ok: false, error: "MISSING_PROCESS_ID" }, 400);
      const patch: any = {};
      for (const k of ["name", "city", "address", "phase", "priority", "kanban_status", "notes", "client_id", "primary_contact_id"]) {
        if (p[k] !== undefined) patch[k] = p[k];
      }
      const rows = await sb(`processes?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=representation", body: patch });
      return json({ ok: true, success: true, action, process: rows?.[0] || null });
    }

    // =========================================================================
    // 3. COMMERCIAL — QUOTES & PROPOSALS
    // =========================================================================
    if (action === "listQuotes") {
      const filter = p.processId ? `&process_id=eq.${encodeURIComponent(p.processId)}` : (p.status ? `&status=eq.${encodeURIComponent(p.status)}` : "");
      const rows = await sb(`quotes?select=id,quote_code,quote_name,project_name,status,total_pvp,total_direct_cost,process_id,created_at&order=created_at.desc&limit=50${filter}`);
      return json({ ok: true, success: true, action, quotes: rows });
    }

    if (action === "getQuote") {
      const qKey = String(p.quoteId || p.quoteNumber || p.id || "").trim();
      const isUuid = /^[0-9a-f-]{36}$/i.test(qKey);
      const qRows = await sb(`quotes?${isUuid ? "id" : "quote_code"}=eq.${encodeURIComponent(qKey)}&limit=1`);
      const q = qRows?.[0] || null;
      const lines = q ? await sb(`quote_lines?quote_id=eq.${q.id}&order=sort_order`) : [];
      return json({ ok: true, success: true, action, quote: q, lines });
    }

    if (action === "createRFQWithDraftQuote") {
      const clientObj = p.client ? await resolveOrCreateClient(p.client) : null;
      const clientId = p.clientId || clientObj?.id || null;
      const contactObj = p.contact ? await resolveOrCreateContact(p.contact, clientId) : null;

      const projBlock = p.project || {};
      const projName = String(projBlock.name || projBlock.nome || p.projectName || p.name || "").trim();
      const existingProcId = projBlock.id || projBlock.projectId || p.processId || null;
      if (!projName && !existingProcId) return json({ ok: false, error: "MISSING_PROJECT_NAME" }, 400);

      let proc: any = null;
      if (existingProcId) {
        const pr = await sb(`processes?id=eq.${encodeURIComponent(existingProcId)}&limit=1`);
        proc = pr?.[0] || null;
      }
      if (!proc) {
        const prjCode = `PRJ-${Date.now().toString().slice(-5)}`;
        const procRows = await sb("processes", {
          method: "POST",
          prefer: "return=representation",
          body: [{
            process_code: prjCode,
            name: projName,
            client_id: clientId,
            primary_contact_id: contactObj?.id || null,
            city: projBlock.city || projBlock.localidade || p.city || null,
            address: projBlock.address || projBlock.morada || p.address || null,
            priority: projBlock.priority || p.priority || "P2",
            source: "Lindy AI (Email RFQ)",
            email_thread_id: p.emailThreadId || null,
            notes: projBlock.notes || p.notes || null
          }]
        });
        proc = procRows[0];
      }

      const dq = p.draftQuote || p;
      const workTypeId = await lookupWorkTypeId(dq.workType);
      const yr = new Date().getFullYear().toString().slice(-2);
      const quoteCode = `O-${yr}${Date.now().toString().slice(-4)}.A.1`;
      const enrichedLines = await enrichQuoteLines(dq.linhas || dq.lines || []);
      const totalPvp = enrichedLines.reduce((s, l) => s + l.quantity * l.unit_pvp, 0);
      const totalCost = enrichedLines.reduce((s, l) => s + l.quantity * l.unit_cost, 0);

      const qRows = await sb("quotes", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          quote_code: quoteCode,
          process_id: proc.id,
          client_id: clientId || proc.client_id || null,
          work_type_id: workTypeId,
          project_name: proc.name,
          city: proc.city || null,
          quote_name: dq.quoteName || dq.nomeOrcamento || `Orçamento ${proc.name}`,
          status: "em_estudo",
          total_direct_cost: Number(totalCost.toFixed(2)),
          total_pvp: Number(totalPvp.toFixed(2))
        }]
      });
      const quote = qRows[0];

      if (enrichedLines.length) {
        await sb("quote_lines", {
          method: "POST",
          body: enrichedLines.map((l) => ({ ...l, quote_id: quote.id }))
        });
      }

      return json({ ok: true, success: true, action, client: clientObj, contact: contactObj, process: proc, quote, linesCount: enrichedLines.length });
    }

    if (action === "updateDraftQuote") {
      const qKey = String(p.quoteId || p.quoteNumber || p.draftQuote?.quoteNumber || "").trim();
      if (!qKey) return json({ ok: false, error: "MISSING_QUOTE_ID" }, 400);
      const isUuid = /^[0-9a-f-]{36}$/i.test(qKey);
      const qRows = await sb(`quotes?${isUuid ? "id" : "quote_code"}=eq.${encodeURIComponent(qKey)}&limit=1`);
      const q = qRows?.[0];
      if (!q) return json({ ok: false, error: "QUOTE_NOT_FOUND" }, 404);

      const rawLines = p.lines || p.linhas || p.draftQuote?.lines || p.draftQuote?.linhas;
      if (Array.isArray(rawLines)) {
        const enriched = await enrichQuoteLines(rawLines);
        await sb(`quote_lines?quote_id=eq.${q.id}`, { method: "DELETE" });
        if (enriched.length) {
          await sb("quote_lines", { method: "POST", body: enriched.map((l) => ({ ...l, quote_id: q.id })) });
        }
        const totalPvp = enriched.reduce((s, l) => s + l.quantity * l.unit_pvp, 0);
        const totalCost = enriched.reduce((s, l) => s + l.quantity * l.unit_cost, 0);
        await sb(`quotes?id=eq.${q.id}`, { method: "PATCH", body: { total_pvp: Number(totalPvp.toFixed(2)), total_direct_cost: Number(totalCost.toFixed(2)) } });
      }
      return json({ ok: true, success: true, action, quoteId: q.id, quoteCode: q.quote_code });
    }

    if (action === "renameQuote") {
      const qKey = String(p.quoteId || p.quoteNumber || "").trim();
      const name = String(p.quoteName || p.nomeOrcamento || p.name || "").trim();
      if (!qKey || !name) return json({ ok: false, error: "MISSING_FIELDS" }, 400);
      const isUuid = /^[0-9a-f-]{36}$/i.test(qKey);
      await sb(`quotes?${isUuid ? "id" : "quote_code"}=eq.${encodeURIComponent(qKey)}`, { method: "PATCH", body: { quote_name: name } });
      return json({ ok: true, success: true, action, quoteKey: qKey, quoteName: name });
    }

    if (action === "updateQuoteStatus") {
      const id = String(p.quoteId || p.id || "").trim();
      const status = String(p.status || "").trim();
      if (!id || !status) return json({ ok: false, error: "MISSING_FIELDS" }, 400);
      const rows = await sb(`quotes?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=representation", body: { status } });
      return json({ ok: true, success: true, action, quote: rows?.[0] || null });
    }

    if (action === "listProposals") {
      const filter = p.status ? `&status=eq.${encodeURIComponent(p.status)}` : (p.processId ? `&process_id=eq.${encodeURIComponent(p.processId)}` : "");
      const rows = await sb(`proposals?select=id,proposal_code,project_name,status,total_value,process_id,quote_id,created_at,clients(name)&order=created_at.desc&limit=50${filter}`);
      return json({ ok: true, success: true, action, proposals: rows });
    }

    if (action === "getProposal") {
      const pKey = String(p.proposalId || p.proposalCode || p.id || "").trim();
      const isUuid = /^[0-9a-f-]{36}$/i.test(pKey);
      const pRows = await sb(`proposals?${isUuid ? "id" : "proposal_code"}=eq.${encodeURIComponent(pKey)}&limit=1`);
      const prop = pRows?.[0] || null;
      const lines = prop ? await sb(`proposal_lines?proposal_id=eq.${prop.id}&order=sort_order`) : [];
      return json({ ok: true, success: true, action, proposal: prop, lines });
    }

    if (action === "createProposalFromQuote") {
      const quoteId = String(p.quoteId || "").trim();
      if (!quoteId) return json({ ok: false, error: "MISSING_QUOTE_ID" }, 400);
      const [qRows, qLines] = await Promise.all([
        sb(`quotes?id=eq.${encodeURIComponent(quoteId)}&limit=1`),
        sb(`quote_lines?quote_id=eq.${encodeURIComponent(quoteId)}&order=sort_order`)
      ]);
      const q = qRows?.[0];
      if (!q) return json({ ok: false, error: "QUOTE_NOT_FOUND" }, 404);
      const code = `PC-${new Date().getFullYear().toString().slice(-2)}${Date.now().toString().slice(-4)}`;
      const pRows = await sb("proposals", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          proposal_code: code,
          process_id: q.process_id,
          quote_id: q.id,
          client_id: q.client_id,
          project_name: q.project_name,
          status: "enviadas",
          total_value: Math.max(1800, Number(q.total_pvp || 0)),
          payment_terms: p.paymentTerms || "40% Adjudicação / 40% Curso / 20% Conclusão"
        }]
      });
      const prop = pRows[0];
      if (qLines?.length) {
        await sb("proposal_lines", {
          method: "POST",
          body: qLines.map((l: any, i: number) => ({
            proposal_id: prop.id,
            sort_order: i + 1,
            activity_id: l.activity_id,
            activity_name: l.activity_name,
            structural_element: l.structural_element,
            unit: l.unit,
            quantity: l.quantity,
            unit_pvp: l.unit_pvp
          }))
        });
      }
      return json({ ok: true, success: true, action, proposal: prop });
    }

    if (action === "updateProposalStatus") {
      const id = String(p.proposalId || p.id || "").trim();
      const status = String(p.status || "").trim();
      if (!id || !status) return json({ ok: false, error: "MISSING_FIELDS" }, 400);
      const rows = await sb(`proposals?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=representation", body: { status } });
      return json({ ok: true, success: true, action, proposal: rows?.[0] || null });
    }

    // =========================================================================
    // 4. PRODUCTION — OBRAS, TEAM, DAILY REPORTS, INSPECTIONS
    // =========================================================================
    if (action === "listObras") {
      const filter = p.status ? `&operational_status=eq.${encodeURIComponent(p.status)}` : "";
      const rows = await sb(`obras?select=id,obra_code,project_name,city,operational_status,admin_pipeline_status,progress_pct,planned_start_date,planned_end_date,total_contract_value,clients(name)&order=created_at.desc&limit=50${filter}`);
      return json({ ok: true, success: true, action, obras: rows });
    }

    if (action === "getObra") {
      const key = String(p.obraId || p.obraCode || p.id || "").trim();
      const isUuid = /^[0-9a-f-]{36}$/i.test(key);
      const oRows = await sb(`obras?select=*,clients(name,nif,email,phone)&${isUuid ? "id" : "obra_code"}=eq.${encodeURIComponent(key)}&limit=1`);
      const obra = oRows?.[0] || null;
      if (!obra) return json({ ok: false, error: "OBRA_NOT_FOUND" }, 404);
      const [team, zones, reports, invoices] = await Promise.all([
        sb(`obra_allocations?select=id,role,employees(id,full_name,app_role)&obra_id=eq.${obra.id}`),
        sb(`obra_zones?obra_id=eq.${obra.id}&order=created_at`),
        sb(`daily_site_reports?select=id,report_date,occurrences,weather_morning,weather_afternoon,submitted_by_id&obra_id=eq.${obra.id}&order=report_date.desc&limit=10`),
        sb(`invoices?select=id,invoice_number,status,amount_total,due_date&obra_id=eq.${obra.id}&order=created_at.desc`)
      ]);
      return json({ ok: true, success: true, action, obra, team, zones, recentDailyReports: reports, invoices });
    }

    if (action === "updateObra") {
      const id = String(p.obraId || p.id || "").trim();
      if (!id) return json({ ok: false, error: "MISSING_OBRA_ID" }, 400);
      const patch: any = {};
      for (const k of ["operational_status", "admin_pipeline_status", "planned_start_date", "planned_end_date", "progress_pct", "notes"]) {
        if (p[k] !== undefined) patch[k] = p[k];
      }
      const rows = await sb(`obras?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=representation", body: patch });
      return json({ ok: true, success: true, action, obra: rows?.[0] || null });
    }

    if (action === "allocateTeam") {
      const obraId = String(p.obraId || "").trim();
      const employeeId = String(p.employeeId || "").trim();
      if (!obraId || !employeeId) return json({ ok: false, error: "MISSING_FIELDS" }, 400);
      const rows = await sb("obra_allocations", {
        method: "POST",
        prefer: "return=representation",
        body: [{ obra_id: obraId, employee_id: employeeId, role: p.role || "operacional" }]
      });
      return json({ ok: true, success: true, action, allocation: rows?.[0] });
    }

    if (action === "listDailyReports") {
      const filter = p.obraId ? `&obra_id=eq.${encodeURIComponent(p.obraId)}` : "";
      const rows = await sb(`daily_site_reports?select=id,obra_id,report_date,occurrences,weather_morning,weather_afternoon,obras(obra_code,project_name)&order=report_date.desc&limit=30${filter}`);
      return json({ ok: true, success: true, action, reports: rows });
    }

    if (action === "listSiteInspections") {
      const filter = p.processId ? `&process_id=eq.${encodeURIComponent(p.processId)}` : "";
      const rows = await sb(`site_inspections?select=*&order=created_at.desc&limit=30${filter}`);
      return json({ ok: true, success: true, action, inspections: rows });
    }

    // =========================================================================
    // 5. WAREHOUSE, TOOLS INVENTORY & TRANSPORT GUIDES
    // =========================================================================
    if (action === "listLocations") {
      const rows = await sb("locations?select=id,location_code,location_type,name,status,obra_id,discharge_address&order=name");
      return json({ ok: true, success: true, action, locations: rows });
    }

    if (action === "getJobsiteInventory") {
      // Computes live net stock of materials AND tools at a job-site (by obraId or locationId) or across all jobsites
      const obraId = p.obraId || null;
      const locationId = p.locationId || null;
      const onlyTools = Boolean(p.onlyTools);
      let targetLocId = locationId;
      if (!targetLocId && obraId) {
        const loc = await sb(`locations?obra_id=eq.${encodeURIComponent(obraId)}&limit=1`);
        targetLocId = loc?.[0]?.id || null;
      }
      const movs = await sb(
        `stock_movements?select=resource_id,quantity,origin_location_id,destination_location_id,obra_id,resources(name,unit,category),dest:destination_location_id(name,location_type,obra_id),orig:origin_location_id(name)&limit=2000`
      );
      const balances = new Map<string, { locationName: string; resourceId: string; name: string; unit: string; category: string; qty: number }>();
      for (const m of movs || []) {
        const cat = String(m.resources?.category || "");
        if (onlyTools && cat !== "tool" && cat !== "equipment") continue;
        if (m.destination_location_id && (!targetLocId || m.destination_location_id === targetLocId)) {
          const k = `${m.destination_location_id}|${m.resource_id}`;
          const cur = balances.get(k) || { locationName: m.dest?.name || "—", resourceId: m.resource_id, name: m.resources?.name || "—", unit: m.resources?.unit || "un", category: cat, qty: 0 };
          cur.qty += Number(m.quantity || 0);
          balances.set(k, cur);
        }
        if (m.origin_location_id && (!targetLocId || m.origin_location_id === targetLocId)) {
          const k = `${m.origin_location_id}|${m.resource_id}`;
          const cur = balances.get(k) || { locationName: m.orig?.name || "—", resourceId: m.resource_id, name: m.resources?.name || "—", unit: m.resources?.unit || "un", category: cat, qty: 0 };
          cur.qty -= Number(m.quantity || 0);
          balances.set(k, cur);
        }
      }
      const items = Array.from(balances.values()).filter((x) => Math.abs(x.qty) > 0.001).map((x) => ({ ...x, qty: Number(x.qty.toFixed(2)) }));
      return json({
        ok: true, success: true, action,
        tools: items.filter((x) => x.category === "tool" || x.category === "equipment"),
        materials: items.filter((x) => x.category !== "tool" && x.category !== "equipment")
      });
    }

    if (action === "listTransportGuides") {
      const rows = await sb("transport_guides?select=id,guide_code,status,dispatched_at,dispatched_by_name,transported_by_name,origin:origin_location_id(name),destination:destination_location_id(name)&order=dispatched_at.desc&limit=40");
      return json({ ok: true, success: true, action, guides: rows });
    }

    if (action === "createTransportGuide") {
      const originId = String(p.originLocationId || "").trim();
      const destId = String(p.destinationLocationId || "").trim();
      const items = Array.isArray(p.items) ? p.items : [];
      if (!originId || !destId || !items.length) return json({ ok: false, error: "MISSING_GUIDE_FIELDS" }, 400);
      const code = `GT-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}`;
      const gRows = await sb("transport_guides", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          guide_code: code,
          origin_location_id: originId,
          destination_location_id: destId,
          dispatched_by_name: p.dispatchedBy || "Lindy AI",
          transported_by_name: p.driver || null,
          status: "em_transito"
        }]
      });
      const guide = gRows[0];
      await sb("stock_movements", {
        method: "POST",
        body: items.map((it: any) => ({
          movement_type: "transferencia",
          guide_id: guide.id,
          obra_id: p.obraId || null,
          origin_location_id: originId,
          destination_location_id: destId,
          resource_id: it.resourceId,
          quantity: Number(it.quantity || 0),
          is_confirmed: false
        }))
      });
      return json({ ok: true, success: true, action, guide });
    }

    // =========================================================================
    // 6. FINANCE — INVOICES & EXPENSES
    // =========================================================================
    if (action === "listInvoices") {
      const filter = p.status ? `&status=eq.${encodeURIComponent(p.status)}` : (p.obraId ? `&obra_id=eq.${encodeURIComponent(p.obraId)}` : "");
      const rows = await sb(`invoices?select=id,invoice_number,obra_id,status,amount_subtotal,amount_total,issue_date,due_date,obras(obra_code,project_name)&order=created_at.desc&limit=50${filter}`);
      return json({ ok: true, success: true, action, invoices: rows });
    }

    if (action === "createInvoice") {
      if (!p.obraId || !p.amountTotal) return json({ ok: false, error: "MISSING_INVOICE_FIELDS" }, 400);
      const rows = await sb("invoices", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          obra_id: p.obraId,
          invoice_number: p.invoiceNumber || `FT-${Date.now().toString().slice(-5)}`,
          amount_subtotal: Number(p.amountSubtotal || p.amountTotal),
          amount_total: Number(p.amountTotal),
          issue_date: p.issueDate || new Date().toISOString().slice(0, 10),
          due_date: p.dueDate || null,
          status: p.status || "emitida",
          notes: p.notes || null
        }]
      });
      return json({ ok: true, success: true, action, invoice: rows?.[0] });
    }

    if (action === "updateInvoiceStatus") {
      const id = String(p.invoiceId || p.id || "").trim();
      const status = String(p.status || "").trim();
      if (!id || !status) return json({ ok: false, error: "MISSING_FIELDS" }, 400);
      const rows = await sb(`invoices?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=representation", body: { status } });
      return json({ ok: true, success: true, action, invoice: rows?.[0] || null });
    }

    if (action === "listExpenses") {
      const filter = p.obraId ? `&obra_id=eq.${encodeURIComponent(p.obraId)}` : "";
      const rows = await sb(`expenses?select=id,obra_id,category,description,amount,expense_date,status,obras(obra_code,project_name)&order=expense_date.desc&limit=50${filter}`);
      return json({ ok: true, success: true, action, expenses: rows });
    }

    if (action === "createExpense") {
      if (!p.amount || !p.description) return json({ ok: false, error: "MISSING_EXPENSE_FIELDS" }, 400);
      const rows = await sb("expenses", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          obra_id: p.obraId || null,
          category: p.category || "outros",
          description: p.description,
          amount: Number(p.amount),
          expense_date: p.expenseDate || new Date().toISOString().slice(0, 10),
          status: "pendente"
        }]
      });
      return json({ ok: true, success: true, action, expense: rows?.[0] });
    }

    // =========================================================================
    // 7. HR — EMPLOYEES & LEAVE REQUESTS
    // =========================================================================
    if (action === "listEmployees") {
      const rows = await sb("employees?select=id,full_name,email,phone,app_role,is_active,kpi_atp_score&order=full_name");
      return json({ ok: true, success: true, action, employees: rows });
    }

    if (action === "listLeaveRequests") {
      const filter = p.status ? `&status=eq.${encodeURIComponent(p.status)}` : "";
      const rows = await sb(`leave_requests?select=id,employee_id,leave_type,start_date,end_date,status,notes,employees(full_name)&order=created_at.desc&limit=50${filter}`);
      return json({ ok: true, success: true, action, leaveRequests: rows });
    }

    if (action === "updateLeaveRequest") {
      const id = String(p.leaveRequestId || p.id || "").trim();
      const status = String(p.status || "").trim();
      if (!id || !status) return json({ ok: false, error: "MISSING_FIELDS" }, 400);
      const rows = await sb(`leave_requests?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=representation", body: { status } });
      return json({ ok: true, success: true, action, leaveRequest: rows?.[0] || null });
    }

    // =========================================================================
    // 8. UNIVERSAL READ-ONLY TABLE QUERY (AI COPILOT FLEXIBILITY)
    // =========================================================================
    if (action === "queryTable") {
      const table = String(p.table || "").trim();
      if (!ALLOWED_QUERY_TABLES.has(table)) {
        return json({ ok: false, error: "TABLE_NOT_ALLOWED", allowed: [...ALLOWED_QUERY_TABLES] }, 400);
      }
      const select = encodeURIComponent(String(p.select || "*"));
      const limit = Math.min(100, Math.max(1, Number(p.limit || 25)));
      const order = p.order ? `&order=${encodeURIComponent(String(p.order))}` : "";
      let filters = "";
      if (p.filters && typeof p.filters === "object") {
        for (const [col, val] of Object.entries(p.filters)) {
          if (/^[a-z0-9_]+$/i.test(col)) {
            filters += `&${col}=${encodeURIComponent(String(val))}`;
          }
        }
      }
      const rows = await sb(`${table}?select=${select}&limit=${limit}${order}${filters}`);
      return json({ ok: true, success: true, action, table, count: rows?.length || 0, rows });
    }

    return json({ ok: false, success: false, error: "UNKNOWN_ACTION", action }, 400);
  } catch (err: any) {
    return json({ ok: false, success: false, error: "SERVER_ERROR", message: err?.message || String(err) }, 500);
  }
});

function countBy(arr: any[], key: string) {
  const out: Record<string, number> = {};
  for (const r of arr || []) { const k = String(r[key] || "other"); out[k] = (out[k] || 0) + 1; }
  return out;
}

function sumBy(arr: any[], key: string) {
  return Number((arr || []).reduce((s, r) => s + Number(r[key] || 0), 0).toFixed(2));
}
