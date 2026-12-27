// ConcreteCare ERP — Public Client Portal Backend (Supabase Edge Function)
// Authenticates external clients via (email + process_code or NIF) against portal_access_grants,
// enforces can_access & can_view_financials, and supports 1-click proposal adjudication.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function sb(path: string, opts: { method?: string; body?: unknown } = {}) {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const r = await fetch(`${url}/rest/v1/${path}`, {
    method: opts.method || "GET",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`DB ${r.status}: ${text.slice(0, 240)}`);
  return text ? JSON.parse(text) : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  try {
    const body = await req.json();
    const action = String(body.action || "login").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const code = String(body.processCode || "").trim();

    if (!email || !code) return json({ ok: false, error: "Indique o seu Email e o Código do Processo (PRJ-...)." }, 400);

    let procs = await sb(`processes?process_code=ilike.${encodeURIComponent(code)}&select=id,process_code,name,city,address,phase,client_id,clients(name,nif,email)&limit=1`);
    let proc = procs?.[0];
    if (!proc) {
      // Also accept Proposal Codes (PC-XXXXX) from email / PDF Adjudicar Proposta links
      const propHit = await sb(`proposals?proposal_code=ilike.${encodeURIComponent(code)}&select=process_id&limit=1`);
      if (propHit?.[0]?.process_id) {
        procs = await sb(`processes?id=eq.${encodeURIComponent(propHit[0].process_id)}&select=id,process_code,name,city,address,phase,client_id,clients(name,nif,email)&limit=1`);
        proc = procs?.[0];
      }
    }
    if (!proc) return json({ ok: false, error: "Processo ou Proposta não encontrado." }, 404);

    // Check contact match + portal_access_grants
    const contacts = await sb(`contacts?email=ilike.${encodeURIComponent(email)}&select=id,full_name,email,client_id&limit=5`);
    const contact = contacts?.[0] || null;
    const isClientEmail = String(proc.clients?.email || "").toLowerCase() === email;
    if (!contact && !isClientEmail) {
      return json({ ok: false, error: "Email não autorizado para este processo." }, 403);
    }

    let canAccess = true;
    let canViewFinancials = true;
    if (contact) {
      const grants = await sb(`portal_access_grants?process_id=eq.${proc.id}&contact_id=eq.${contact.id}&limit=1`);
      if (grants?.[0]) {
        canAccess = Boolean(grants[0].can_access);
        canViewFinancials = Boolean(grants[0].can_view_financials);
      } else if (contact.client_id !== proc.client_id && !isClientEmail) {
        return json({ ok: false, error: "Sem permissão configurada para este processo." }, 403);
      }
    }
    if (!canAccess) return json({ ok: false, error: "O seu acesso a este processo foi restringido pela ConcreteCare." }, 403);

    if (action === "adjudicate") {
      if (!canViewFinancials) return json({ ok: false, error: "Sem permissão para adjudicar." }, 403);
      const proposalId = String(body.proposalId || "").trim();
      if (!proposalId) return json({ ok: false, error: "MISSING_PROPOSAL_ID" }, 400);
      await sb(`proposals?id=eq.${encodeURIComponent(proposalId)}&process_id=eq.${proc.id}`, {
        method: "PATCH",
        body: {
          status: "adjudicada",
          kanban_stage: "Adjudicadas",
          adjudicated_by_name: contact?.full_name || email
        }
      });
      return json({ ok: true, message: "Proposta adjudicada com sucesso! A nossa equipa entrará em contacto." });
    }

    const [obras, proposals] = await Promise.all([
      sb(`obras?process_id=eq.${proc.id}&select=id,obra_code,project_name,status,progress_pct,planned_start_date,planned_end_date`),
      sb(`proposals?process_id=eq.${proc.id}&select=id,proposal_code,proposal_name,status,kanban_stage,total_value,valid_until,documents(drive_url)`)
    ]);

    const obraIds = (obras || []).map((o: any) => o.id);
    const diarios = obraIds.length
      ? await sb(`daily_site_reports?obra_id=in.(${obraIds.join(",")})&select=report_date,weather_morning,weather_afternoon,occurrences&order=report_date.desc&limit=25`)
      : [];

    return json({
      ok: true,
      viewerName: contact?.full_name || proc.clients?.name || email,
      canViewFinancials,
      process: { process_code: proc.process_code, name: proc.name, city: proc.city, phase: proc.phase, client: proc.clients?.name },
      obras: obras || [],
      diarios: diarios || [],
      proposals: canViewFinancials ? (proposals || []) : []
    });
  } catch (err: any) {
    return json({ ok: false, error: err?.message || String(err) }, 500);
  }
});
