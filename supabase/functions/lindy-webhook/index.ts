// ConcreteCare ERP — Lindy AI RFQ Webhook (Supabase Edge Function)
// Ports all 12 actions from 8_Api_LindyWebhook.js with shared-secret auth.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-lindy-secret"
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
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
    const expected = Deno.env.get("LINDY_WEBHOOK_SECRET") || "";
    const provided = req.headers.get("x-lindy-secret") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!expected || provided !== expected) {
      return json({ ok: false, error: "UNAUTHORIZED" }, 401);
    }

    const body = await req.json();
    const action = String(body.action || "").trim();

    if (action === "ping") {
      return json({ ok: true, service: "concretecare-lindy-webhook", timestamp: new Date().toISOString() });
    }

    if (action === "getCatalog") {
      const [workTypes, activities, zones] = await Promise.all([
        sb("work_types?select=id,code,name&is_active=eq.true&order=sort_order"),
        sb("activities?select=id,activity_code,work_type_id,name,unit,cost_direct_total,pvp_base&is_active=eq.true&order=activity_code&limit=500"),
        sb("zones?select=id,name&is_active=eq.true&order=name")
      ]);
      return json({ ok: true, workTypes, activities, zones });
    }

    if (action === "findClient") {
      const q = encodeURIComponent(`%${String(body.query || "").trim()}%`);
      const rows = await sb(`clients?select=id,client_code,name,nif,email,phone,city&or=(name.ilike.${q},nif.ilike.${q},email.ilike.${q})&limit=20`);
      return json({ ok: true, clients: rows });
    }

    if (action === "findContact") {
      const q = encodeURIComponent(`%${String(body.query || "").trim()}%`);
      const rows = await sb(`contacts?select=id,contact_code,full_name,email,phone,job_role,client_id,clients(name)&or=(full_name.ilike.${q},email.ilike.${q},phone.ilike.${q})&limit=20`);
      return json({ ok: true, contacts: rows });
    }

    if (action === "findProcess") {
      const q = encodeURIComponent(`%${String(body.query || "").trim()}%`);
      const rows = await sb(`processes?select=id,process_code,name,city,phase,priority,kanban_status,clients(name)&or=(name.ilike.${q},process_code.ilike.${q})&limit=20`);
      return json({ ok: true, processes: rows });
    }

    if (action === "listProcesses") {
      const limit = Math.min(100, Number(body.limit || 30));
      const rows = await sb(`processes?select=id,process_code,name,city,phase,priority,kanban_status,created_at,clients(name)&order=created_at.desc&limit=${limit}`);
      return json({ ok: true, processes: rows });
    }

    if (action === "listQuotes") {
      const filter = body.processId ? `&process_id=eq.${encodeURIComponent(body.processId)}` : "";
      const rows = await sb(`quotes?select=id,quote_code,quote_name,status,total_pvp,process_id,created_at&order=created_at.desc&limit=50${filter}`);
      return json({ ok: true, quotes: rows });
    }

    if (action === "getQuote") {
      const [qRows, lines] = await Promise.all([
        sb(`quotes?id=eq.${encodeURIComponent(body.quoteId)}&limit=1`),
        sb(`quote_lines?quote_id=eq.${encodeURIComponent(body.quoteId)}&order=sort_order`)
      ]);
      return json({ ok: true, quote: qRows?.[0] || null, lines });
    }

    if (action === "getProposal") {
      const [pRows, lines] = await Promise.all([
        sb(`proposals?id=eq.${encodeURIComponent(body.proposalId)}&limit=1`),
        sb(`proposal_lines?proposal_id=eq.${encodeURIComponent(body.proposalId)}&order=sort_order`)
      ]);
      return json({ ok: true, proposal: pRows?.[0] || null, lines });
    }

    if (action === "createRFQWithDraftQuote") {
      const projName = String(body.projectName || body.name || "").trim();
      if (!projName) return json({ ok: false, error: "MISSING_PROJECT_NAME" }, 400);

      const prjCode = `PRJ-${Date.now().toString().slice(-5)}`;
      const procRows = await sb("processes", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          process_code: prjCode,
          name: projName,
          client_id: body.clientId || null,
          city: body.city || null,
          address: body.address || null,
          priority: body.priority || "P2",
          source: "Lindy AI (Email RFQ)",
          email_thread_id: body.emailThreadId || null,
          notes: body.notes || null
        }]
      });
      const proc = procRows[0];

      const yr = new Date().getFullYear().toString().slice(-2);
      const quoteCode = `O-${yr}${Date.now().toString().slice(-4)}.A.1`;
      const qRows = await sb("quotes", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          quote_code: quoteCode,
          process_id: proc.id,
          client_id: body.clientId || null,
          project_name: projName,
          city: body.city || null,
          quote_name: body.quoteName || `Orçamento ${projName}`,
          status: "em_estudo"
        }]
      });
      const quote = qRows[0];

      if (Array.isArray(body.lines) && body.lines.length) {
        await sb("quote_lines", {
          method: "POST",
          body: body.lines.map((l: any, i: number) => ({
            quote_id: quote.id,
            sort_order: i + 1,
            activity_id: l.activityId || null,
            activity_name: String(l.activityName || "Atividade"),
            structural_element: l.structuralElement || null,
            unit: l.unit || "m2",
            quantity: Number(l.quantity || 0),
            unit_cost: Number(l.unitCost || 0),
            unit_pvp: Number(l.unitPvp || 0)
          }))
        });
      }

      return json({ ok: true, process: proc, quote });
    }

    if (action === "updateDraftQuote") {
      const qid = String(body.quoteId || "").trim();
      if (!qid) return json({ ok: false, error: "MISSING_QUOTE_ID" }, 400);
      if (Array.isArray(body.lines)) {
        await sb(`quote_lines?quote_id=eq.${encodeURIComponent(qid)}`, { method: "DELETE" });
        if (body.lines.length) {
          await sb("quote_lines", {
            method: "POST",
            body: body.lines.map((l: any, i: number) => ({
              quote_id: qid,
              sort_order: i + 1,
              activity_id: l.activityId || null,
              activity_name: String(l.activityName || "Atividade"),
              structural_element: l.structuralElement || null,
              unit: l.unit || "m2",
              quantity: Number(l.quantity || 0),
              unit_cost: Number(l.unitCost || 0),
              unit_pvp: Number(l.unitPvp || 0)
            }))
          });
        }
      }
      return json({ ok: true, quoteId: qid });
    }

    if (action === "renameQuote") {
      const qid = String(body.quoteId || "").trim();
      const name = String(body.quoteName || "").trim();
      if (!qid || !name) return json({ ok: false, error: "MISSING_FIELDS" }, 400);
      await sb(`quotes?id=eq.${encodeURIComponent(qid)}`, { method: "PATCH", body: { quote_name: name } });
      return json({ ok: true, quoteId: qid, quoteName: name });
    }

    return json({ ok: false, error: "UNKNOWN_ACTION", action }, 400);
  } catch (err: any) {
    return json({ ok: false, error: "SERVER_ERROR", message: err?.message || String(err) }, 500);
  }
});
