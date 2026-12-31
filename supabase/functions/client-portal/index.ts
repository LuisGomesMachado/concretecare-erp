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

    let procs = await sb(`processes?process_code=ilike.${encodeURIComponent(code)}&select=id,process_code,name,city,address,phase,created_at,client_id,clients(name,nif,email)&limit=1`);
    let proc = procs?.[0];
    if (!proc) {
      // Also accept Proposal Codes (PC-XXXXX) from email / PDF Adjudicar Proposta links
      const propHit = await sb(`proposals?proposal_code=ilike.${encodeURIComponent(code)}&select=process_id&limit=1`);
      if (propHit?.[0]?.process_id) {
        procs = await sb(`processes?id=eq.${encodeURIComponent(propHit[0].process_id)}&select=id,process_code,name,city,address,phase,created_at,client_id,clients(name,nif,email)&limit=1`);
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
      const approverName = String(body.approverName || contact?.full_name || email).trim();
      const selectedPayCode = String(body.selectedPaymentTermCode || "").trim();
      const selectedPayLabel = String(body.selectedPaymentTermLabel || selectedPayCode).trim();
      const selectedPayText = String(body.selectedPaymentTermText || "").trim();

      const lowPay = `${selectedPayLabel} ${selectedPayText}`.toLowerCase();
      const needsUpfront = /adjudica|sinal|pronto|50%|30%|15%|20%|entrada/.test(lowPay);
      const finInstruction = selectedPayLabel
        ? (needsUpfront
            ? `💰 Ação Financeira: Emitir fatura/auto inicial de adjudicação (${selectedPayLabel})`
            : `📋 Condição confirmada: ${selectedPayLabel} — Avançar para Preparação de Obra`)
        : `📋 Adjudicada no Portal por ${approverName}`;

      const patchBody: Record<string, unknown> = {
        status: "adjudicada",
        kanban_stage: "Adjudicadas",
        adjudicated_at: new Date().toISOString(),
        adjudicated_by_name: approverName,
        action_note: finInstruction
      };
      if (selectedPayCode) patchBody.payment_term_codes = [selectedPayCode];
      if (selectedPayText) patchBody.payment_terms_text = selectedPayText;

      await sb(`proposals?id=eq.${encodeURIComponent(proposalId)}&process_id=eq.${proc.id}`, {
        method: "PATCH",
        body: patchBody
      });

      // Notify Financial Manager (office & admin) with the client's selected payment condition & next action
      await sb("notifications", {
        method: "POST",
        body: [
          {
            recipient_role: "admin",
            title: `🏆 Proposta Adjudicada — ${proc.name}`,
            message: `${approverName} adjudicou a proposta no Portal do Cliente. ${finInstruction}.`,
            action_route: "obras"
          },
          {
            recipient_role: "office",
            title: `💰 Nova Adjudicação — ${proc.name}`,
            message: `${approverName} selecionou: ${selectedPayLabel || "condição da proposta"}. ${finInstruction}.`,
            action_route: "financeiro"
          }
        ]
      }).catch(() => {});

      return json({ ok: true, message: "Proposta adjudicada com sucesso! A nossa equipa técnica e financeira foi notificada com a condição de pagamento escolhida." });
    }

    // ACTION: Client confirms receipt of Transport Guide (Guia de Transporte) -> 50% remaining invoice + Em Execução
    if (action === "confirm_delivery") {
      const guideId = String(body.guideId || "").trim();
      const obraId = String(body.obraId || "").trim();
      const receiverName = String(body.receiverName || contact?.full_name || email).trim();
      if (!guideId || !obraId) return json({ ok: false, error: "MISSING_GUIDE_OR_OBRA" }, 400);

      // Verify obra belongs to this process
      const obHit = await sb(`obras?id=eq.${encodeURIComponent(obraId)}&process_id=eq.${proc.id}&select=id,obra_code,project_name,status,proposals(id,proposal_code,total_value)&limit=1`);
      const ob = obHit?.[0];
      if (!ob) return json({ ok: false, error: "Obra não encontrada neste processo." }, 404);

      const nowIso = new Date().toISOString();
      await sb(`transport_guides?id=eq.${encodeURIComponent(guideId)}`, {
        method: "PATCH",
        body: { status: "recebido", received_by_name: receiverName, received_at: nowIso }
      });
      await sb(`stock_movements?guide_id=eq.${encodeURIComponent(guideId)}`, {
        method: "PATCH",
        body: { is_confirmed: true }
      }).catch(() => {});

      if (["adjudicada", "em_preparacao", "planeada"].includes(ob.status)) {
        await sb(`obras?id=eq.${encodeURIComponent(obraId)}`, {
          method: "PATCH",
          body: { status: "em_execucao", logistics_status: "concluido", actual_start_date: nowIso.slice(0, 10) }
        });

        const totalVal = Number(ob.proposals?.total_value || 0);
        const halfVal = totalVal > 0 ? Number((totalVal * 0.5).toFixed(2)) : 0;
        const invCode = `FAT-50-${String(ob.obra_code || "OB").replace(/^OBRA-|^OBR-/i, "")}`;
        const existingInv = await sb(`invoices?invoice_code=eq.${encodeURIComponent(invCode)}&select=id&limit=1`).catch(() => []);
        if (!existingInv?.length && halfVal > 0) {
          await sb("invoices", {
            method: "POST",
            body: {
              invoice_code: invCode,
              obra_id: obraId,
              description: `Restantes 50% — Materiais Rececionados em Obra (${ob.project_name})`,
              amount: halfVal,
              issued_at: nowIso.slice(0, 10),
              status: "pendente_toconline"
            }
          }).catch(() => {});
        }

        await sb("notifications", {
          method: "POST",
          body: [
            {
              recipient_role: "office",
              title: `💰 Emitir Fatura 50% Restantes — ${ob.project_name}`,
              message: `${receiverName} confirmou a receção de materiais no Portal do Cliente. Emitir fatura dos restantes 50%${halfVal > 0 ? ` (${halfVal.toFixed(2)} € s/ IVA)` : ""}. Obra movida para Em Execução.`,
              action_route: "financeiro"
            },
            {
              recipient_role: "admin",
              title: `🚀 Materiais Confirmados (Em Execução) — ${ob.project_name}`,
              message: `${receiverName} confirmou a receção da Guia de Transporte no Portal. Obra em Execução.`,
              action_route: "obras"
            }
          ]
        }).catch(() => {});
      }

      return json({ ok: true, message: "Receção de materiais confirmada com sucesso! A nossa equipa técnica e financeira foi notificada e a obra passou para Em Execução." });
    }

    // ACTION: Client books a Tanking Visit / Casting (with 48h notice check, pending confirmation)
    if (action === "book_visit") {
      const obraId = String(body.obraId || "").trim();
      const visitType = String(body.visitType || "betonagem").trim();
      const scheduledStart = String(body.scheduledStart || "").trim();
      const predictedElement = String(body.predictedElement || "").trim();
      const predictedQty = body.predictedQty ? Number(body.predictedQty) : null;
      const predictedUnit = String(body.predictedUnit || (visitType === "betonagem" ? "m3" : "ml")).trim();
      const notes = String(body.notes || "").trim();
      if (!obraId || !scheduledStart) return json({ ok: false, error: "Indique a obra, data e hora pretendidas." }, 400);

      const obHit = await sb(`obras?id=eq.${encodeURIComponent(obraId)}&process_id=eq.${proc.id}&select=id,obra_code,project_name&limit=1`);
      const ob = obHit?.[0];
      if (!ob) return json({ ok: false, error: "Obra não encontrada neste processo." }, 404);

      const startDt = new Date(scheduledStart);
      if (isNaN(startDt.getTime())) return json({ ok: false, error: "Data/hora inválida." }, 400);
      const hoursAhead = (startDt.getTime() - Date.now()) / 3600000;
      const shortNotice = hoursAhead < 48;
      const endIso = new Date(startDt.getTime() + 3 * 3600 * 1000).toISOString();
      const requesterName = contact?.full_name || proc.clients?.name || email;

      await sb("tanking_visits", {
        method: "POST",
        body: {
          obra_id: obraId,
          visit_type: ["betonagem", "juntas", "assistencia"].includes(visitType) ? visitType : "betonagem",
          status: "pendente_confirmacao",
          requested_by: "client",
          requested_by_name: requesterName,
          requested_by_email: email,
          scheduled_start: startDt.toISOString(),
          scheduled_end: endIso,
          predicted_element: predictedElement || null,
          predicted_qty: predictedQty,
          predicted_unit: predictedUnit,
          notes: shortNotice ? `[⚠️ AVISO <48h] ${notes}`.trim() : (notes || null)
        }
      });

      const typeLbl = visitType === "betonagem" ? "Betonagem" : visitType === "juntas" ? "Instalação de Juntas" : "Assistência Técnica";
      await sb("notifications", {
        method: "POST",
        body: [
          {
            recipient_role: "admin",
            title: `📅 Pedido de ${typeLbl} — ${ob.project_name}${shortNotice ? " (⚠️ <48h)" : ""}`,
            message: `${requesterName} pediu agendamento para ${startDt.toLocaleString("pt-PT")} (${predictedElement || "Elemento N/D"}${predictedQty ? `, ~${predictedQty} ${predictedUnit}` : ""}). Pendente de confirmação e sincronização Google Calendar.`,
            action_route: "obras"
          },
          {
            recipient_role: "office",
            title: `📅 Pedido de ${typeLbl} — ${ob.project_name}`,
            message: `Novo pedido de visita via Portal do Cliente por ${requesterName}.`,
            action_route: "obras"
          }
        ]
      }).catch(() => {});

      return json({
        ok: true,
        shortNotice,
        message: shortNotice
          ? "Pedido de agendamento submetido (com aviso de antecedência inferior a 48h). A equipa ConcreteCare irá confirmar a disponibilidade brevemente."
          : "Pedido de agendamento submetido com sucesso! Ficará confirmado assim que a equipa ConcreteCare aprovar e sincronizar o calendário."
      });
    }

    // ACTION: Client invites a colleague to THIS process's Client Portal
    if (action === "invite_user") {
      const inviteName = String(body.inviteName || "").trim();
      const inviteEmail = String(body.inviteEmail || "").trim().toLowerCase();
      const inviteRole = String(body.inviteRole || "").trim() || "Equipa do Cliente";
      // Security: a non-financial user can NEVER grant financial visibility
      const inviteFin = canViewFinancials ? Boolean(body.inviteFinancials) : false;

      if (!inviteName || !inviteEmail || !inviteEmail.includes("@")) {
        return json({ ok: false, error: "Indique o nome e um email válido do utilizador a convidar." }, 400);
      }

      const existing = await sb(`contacts?client_id=eq.${encodeURIComponent(proc.client_id)}&email=ilike.${encodeURIComponent(inviteEmail)}&select=id,full_name,email&limit=1`).catch(() => []);
      let targetContactId = existing?.[0]?.id || null;
      if (!targetContactId) {
        const created = await sb("contacts", {
          method: "POST",
          body: {
            client_id: proc.client_id,
            full_name: inviteName,
            email: inviteEmail,
            job_role: inviteRole
          }
        });
        targetContactId = created?.[0]?.id || null;
        if (!targetContactId) {
          const refetched = await sb(`contacts?client_id=eq.${encodeURIComponent(proc.client_id)}&email=ilike.${encodeURIComponent(inviteEmail)}&select=id&limit=1`);
          targetContactId = refetched?.[0]?.id || null;
        }
      }
      if (!targetContactId) return json({ ok: false, error: "Não foi possível registar o contacto." }, 500);

      // Upsert portal_access_grants for this process
      const existingGrant = await sb(`portal_access_grants?process_id=eq.${encodeURIComponent(proc.id)}&contact_id=eq.${encodeURIComponent(targetContactId)}&select=id&limit=1`).catch(() => []);
      if (existingGrant?.[0]?.id) {
        await sb(`portal_access_grants?id=eq.${encodeURIComponent(existingGrant[0].id)}`, {
          method: "PATCH",
          body: { can_access: true, can_view_financials: inviteFin }
        });
      } else {
        await sb("portal_access_grants", {
          method: "POST",
          body: {
            process_id: proc.id,
            contact_id: targetContactId,
            entity_role: "cliente",
            can_access: true,
            can_view_financials: inviteFin
          }
        });
      }

      await sb("notifications", {
        method: "POST",
        body: [{
          recipient_role: "office",
          title: `👥 Novo Utilizador Convidado no Portal — ${proc.name}`,
          message: `${contact?.full_name || email} convidou ${inviteName} (${inviteEmail}) para o Portal do processo ${proc.process_code}.`,
          action_route: "crm"
        }]
      }).catch(() => {});

      return json({
        ok: true,
        inviteEmail,
        portalLink: `https://concretecare-erp.luis-229.workers.dev/portal.html?portal=${encodeURIComponent(proc.process_code)}`,
        message: `${inviteName} (${inviteEmail}) foi autorizado(a) no Portal! Partilhe o link de acesso e o código ${proc.process_code}.`
      });
    }

    // ACTION: Toggle access for an invited colleague (financial users only; cannot lock self out)
    if (action === "toggle_user_access") {
      if (!canViewFinancials) return json({ ok: false, error: "Apenas utilizadores com perfil Completo (€) podem gerir acessos." }, 403);
      const targetContactId = String(body.contactId || "").trim();
      const nextAccess = Boolean(body.canAccess);
      if (!targetContactId) return json({ ok: false, error: "MISSING_CONTACT_ID" }, 400);
      if (contact && contact.id === targetContactId && !nextAccess) {
        return json({ ok: false, error: "Não pode remover o seu próprio acesso ao Portal." }, 400);
      }

      const existingGrant = await sb(`portal_access_grants?process_id=eq.${encodeURIComponent(proc.id)}&contact_id=eq.${encodeURIComponent(targetContactId)}&select=id&limit=1`).catch(() => []);
      if (existingGrant?.[0]?.id) {
        await sb(`portal_access_grants?id=eq.${encodeURIComponent(existingGrant[0].id)}`, {
          method: "PATCH",
          body: { can_access: nextAccess }
        });
      } else {
        await sb("portal_access_grants", {
          method: "POST",
          body: {
            process_id: proc.id,
            contact_id: targetContactId,
            entity_role: "cliente",
            can_access: nextAccess,
            can_view_financials: false
          }
        });
      }
      return json({ ok: true, message: nextAccess ? "Acesso reativado." : "Acesso revogado." });
    }

    const [obras, proposals, quotes, vistorias, payTerms, clientContacts, processGrants] = await Promise.all([
      sb(`obras?process_id=eq.${proc.id}&select=id,obra_code,project_name,status,progress_pct,planned_start_date,planned_end_date,proposal_id,created_at`),
      sb(`proposals?process_id=eq.${proc.id}&select=id,proposal_code,proposal_name,status,kanban_stage,total_value,valid_until,created_at,sent_at,adjudicated_at,adjudicated_by_name,payment_term_codes,payment_terms_text,notes,documents(drive_url)&order=created_at.desc`),
      sb(`quotes?process_id=eq.${proc.id}&select=id,quote_code,quote_name,status,work_type_id,work_types(name),created_at,updated_at&order=created_at.asc`),
      sb(`checklist_submissions?process_id=eq.${proc.id}&phase=eq.vistoria&select=id,recorded_at,notes&order=recorded_at.asc`),
      sb(`payment_terms?select=code,short_label,long_clause_text&order=code.asc`),
      sb(`contacts?client_id=eq.${proc.client_id}&select=id,full_name,email,job_role&order=full_name.asc`).catch(() => []),
      sb(`portal_access_grants?process_id=eq.${proc.id}&select=contact_id,can_access,can_view_financials`).catch(() => [])
    ]);

    const grantMap = new Map<string, any>();
    for (const g of processGrants || []) grantMap.set(g.contact_id, g);
    const portalUsers = (clientContacts || [])
      .filter((c: any) => c.email)
      .map((c: any) => {
        const g = grantMap.get(c.id);
        return {
          contact_id: c.id,
          full_name: c.full_name,
          email: c.email,
          job_role: c.job_role || "Contacto",
          can_access: g ? Boolean(g.can_access) : true,
          can_view_financials: g ? Boolean(g.can_view_financials) : true,
          is_self: Boolean(contact && contact.id === c.id)
        };
      });

    const obraIds = (obras || []).map((o: any) => o.id);
    const [diarios, obraZones, tankingVisits, transportGuides, concretePours, fieldLogs] = obraIds.length
      ? await Promise.all([
          sb(`daily_site_reports?obra_id=in.(${obraIds.join(",")})&select=report_date,weather_morning,weather_afternoon,occurrences&order=report_date.desc&limit=25`),
          sb(`obra_zones?obra_id=in.(${obraIds.join(",")})&select=id,obra_id,activity_name,area_name,unit,planned_qty,executed_qty,progress_pct,planned_start_date,planned_end_date&order=planned_start_date.asc`),
          sb(`tanking_visits?obra_id=in.(${obraIds.join(",")})&select=id,obra_id,visit_type,status,scheduled_start,scheduled_end,predicted_element,predicted_qty,predicted_unit,notes,requested_by,created_at&order=scheduled_start.asc`).catch(() => []),
          sb(`transport_guides?obra_id=in.(${obraIds.join(",")})&select=id,obra_id,guide_code,status,dispatched_at,received_at,received_by_name,transported_by_name&order=dispatched_at.desc`).catch(() => []),
          sb(`concrete_pours?obra_id=in.(${obraIds.join(",")})&select=id,obra_id,volume_m3,structural_element,area_name,activity_name,truck_plate,concrete_type,arrival_time,additive_used,additive_time,discharge_start_time,discharge_end_time,discharge_type,temperature_c,slump_cm,specimens_count,recorded_at&order=recorded_at.desc&limit=100`).catch(() => []),
          sb(`field_work_logs?obra_id=in.(${obraIds.join(",")})&select=id,obra_id,activity_name,structural_element,area_name,qty_produced,work_date&order=work_date.desc`).catch(() => [])
        ])
      : [[], [], [], [], [], []];

    // Aggregate Hired vs Executed by Activity + Structural Element
    const primaryProposalId = obras?.[0]?.proposal_id || proposals?.[0]?.id || null;
    let rawHired: any[] = [];
    if (primaryProposalId) {
      rawHired = await sb(`proposal_lines?proposal_id=eq.${encodeURIComponent(primaryProposalId)}&select=activity_name,structural_element,quantity,unit&order=sort_order.asc`).catch(() => []);
    }
    if (!rawHired.length && quotes?.length) {
      const latestQuoteId = quotes[quotes.length - 1].id;
      rawHired = await sb(`quote_lines?quote_id=eq.${encodeURIComponent(latestQuoteId)}&select=activity_name,structural_element,quantity,unit&order=sort_order.asc`).catch(() => []);
    }

    const aggMap = new Map<string, { activity_name: string; structural_element: string; unit: string; hired_qty: number; executed_qty: number }>();
    for (const h of rawHired || []) {
      const act = String(h.activity_name || "").trim();
      const elem = String(h.structural_element || "Geral").trim();
      const unit = String(h.unit || "un").trim();
      const key = `${act.toLowerCase()}|${elem.toLowerCase()}`;
      if (!aggMap.has(key)) {
        aggMap.set(key, { activity_name: act, structural_element: elem, unit, hired_qty: 0, executed_qty: 0 });
      }
      aggMap.get(key)!.hired_qty += Number(h.quantity || 0);
    }

    // Add executed concrete pours (matches Aditivo lines by element, or first Aditivo line)
    for (const p of concretePours || []) {
      const vol = Number(p.volume_m3 || 0);
      if (!vol) continue;
      const elem = String(p.structural_element || p.area_name || "").trim().toLowerCase();
      let matched = Array.from(aggMap.values()).find((x) => /aditivo|beton/i.test(x.activity_name) && elem && x.structural_element.toLowerCase() === elem);
      if (!matched) matched = Array.from(aggMap.values()).find((x) => /aditivo|beton/i.test(x.activity_name));
      if (matched) matched.executed_qty += vol;
    }

    // Add executed field_work_logs (joints MWS/EPEL/EPEM and other activities)
    for (const fl of fieldLogs || []) {
      const qty = Number(fl.qty_produced || 0);
      if (!qty) continue;
      const actLow = String(fl.activity_name || "").trim().toLowerCase();
      const elemLow = String(fl.structural_element || fl.area_name || "").trim().toLowerCase();
      let matched = Array.from(aggMap.values()).find((x) => x.activity_name.toLowerCase() === actLow && elemLow && x.structural_element.toLowerCase() === elemLow);
      if (!matched) matched = Array.from(aggMap.values()).find((x) => x.activity_name.toLowerCase() === actLow);
      if (matched) matched.executed_qty += qty;
    }

    const hiredAggregated = Array.from(aggMap.values()).map((x) => ({
      ...x,
      hired_qty: Number(x.hired_qty.toFixed(2)),
      executed_qty: Number(x.executed_qty.toFixed(2)),
      pct: x.hired_qty > 0 ? Math.min(100, Math.round((x.executed_qty / x.hired_qty) * 100)) : 0
    }));

    const latestWt = quotes?.[quotes.length - 1]?.work_types?.name || "";
    const isTanking =
      String(latestWt).toLowerCase().includes("tanking") ||
      hiredAggregated.some((h) => /\b(aditivo|mws|epel|epem|tanking)\b/i.test(h.activity_name));

    const portalPayload = {
      ok: true,
      viewerName: contact?.full_name || proc.clients?.name || email,
      canViewFinancials,
      workTypeName: latestWt || (isTanking ? "Tanking" : ""),
      isTanking,
      process: {
        process_code: proc.process_code,
        name: proc.name,
        city: proc.city,
        address: proc.address,
        phase: proc.phase,
        created_at: proc.created_at,
        client: proc.clients?.name
      },
      quotes: quotes || [],
      vistorias: vistorias || [],
      obras: obras || [],
      obraZones: obraZones || [],
      tankingVisits: tankingVisits || [],
      transportGuides: transportGuides || [],
      hiredAggregated,
      poursSummary: {
        totalM3: Number((concretePours || []).reduce((s: number, p: any) => s + Number(p.volume_m3 || 0), 0).toFixed(2)),
        trucksCount: (concretePours || []).length
      },
      concretePours: concretePours || [],
      diarios: diarios || [],
      portalUsers,
      proposals: canViewFinancials ? (proposals || []) : [],
      paymentTerms: payTerms || []
    };

    // ACTION: Client-scoped Emma Assistant (strictly restricted to THIS client's sanitized portalPayload)
    if (action === "emma_chat") {
      const userMessage = String(body.message || "").trim();
      const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
      if (!userMessage) return json({ ok: false, error: "Escreva uma mensagem para a Emma." }, 400);

      const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
      if (!apiKey) return json({ ok: false, error: "Assistente Emma temporariamente indisponível." }, 503);

      // Build strictly sanitized client context (NEVER includes internal costs, margins, salaries, or other clients)
      const safeContext = {
        cliente: portalPayload.process.client,
        utilizador: portalPayload.viewerName,
        processo: portalPayload.process,
        tipo_obra: portalPayload.workTypeName || "Geral",
        obras: (portalPayload.obras || []).map((o: any) => ({
          codigo: o.obra_code,
          nome: o.project_name,
          estado: o.status,
          progresso_pct: o.progress_pct,
          inicio_previsto: o.planned_start_date,
          fim_previsto: o.planned_end_date
        })),
        contratado_vs_executado: portalPayload.hiredAggregated,
        resumo_betonagens: portalPayload.poursSummary,
        ultimos_camioes: (portalPayload.concretePours || []).slice(0, 25).map((p: any) => ({
          data_hora: p.recorded_at,
          matricula: p.truck_plate,
          elemento: p.structural_element || p.area_name,
          volume_m3: p.volume_m3,
          tipo_betao: p.concrete_type,
          aditivo: p.additive_used,
          hora_aditivo: p.additive_time,
          inicio_descarga: p.discharge_start_time,
          temp_c: p.temperature_c,
          slump_cm: p.slump_cm,
          provetes: p.specimens_count
        })),
        visitas_agendadas: (portalPayload.tankingVisits || []).map((v: any) => ({
          tipo: v.visit_type,
          estado: v.status,
          data_hora: v.scheduled_start,
          elemento: v.predicted_element,
          qtd_prevista: v.predicted_qty,
          unidade: v.predicted_unit,
          notas: v.notes
        })),
        guias_transporte: (portalPayload.transportGuides || []).map((g: any) => ({
          codigo: g.guide_code,
          estado: g.status,
          expedida_em: g.dispatched_at,
          recebida_em: g.received_at,
          recebida_por: g.received_by_name
        })),
        diarios_recentes: (portalPayload.diarios || []).slice(0, 10),
        propostas: canViewFinancials
          ? (portalPayload.proposals || []).map((p: any) => ({
              codigo: p.proposal_code,
              nome: p.proposal_name,
              estado: p.status,
              valor_sem_iva: p.total_value,
              condicoes_pagamento: p.payment_terms_text
            }))
          : "Acesso financeiro restrito para este utilizador."
      };

      const systemInstruction = [
        "És a Emma, a assistente virtual do Portal do Cliente da ConcreteCare.",
        "SEGURANÇA E ISOLAMENTO OBRIGATÓRIO:",
        "- Responde APENAS sobre o processo e obras fornecidos no contexto JSON abaixo (este cliente específico).",
        "- NUNCA inventes dados nem respondas sobre outros clientes, outras obras, custos internos, margens, salários ou processos internos da ConcreteCare.",
        !canViewFinancials ? "- Este contacto NÃO tem permissão financeira: recusa educadamente qualquer pergunta sobre valores, preços ou faturação." : "",
        "- Se o cliente quiser agendar uma betonagem ou visita de juntas, orienta-o para o separador 'Execução & Agendamento' (lembrando a recomendação de 48h de antecedência).",
        "- Se o cliente perguntar sobre confirmação de materiais entregues, orienta-o para o botão 'Confirmar Receção na Obra' caso exista uma guia em trânsito.",
        "- Responde no mesmo idioma do cliente (por defeito Português de Portugal), de forma cordial, clara, profissional e concisa.",
        "",
        "DADOS EXCLUSIVOS DESTE CLIENTE (JSON):",
        JSON.stringify(safeContext)
      ].filter(Boolean).join("\n");

      const convLines = history
        .map((m: any) => `${m.role === "assistant" ? "Emma" : "Cliente"}: ${String(m.text || "").slice(0, 800)}`)
        .join("\n");
      const promptInput = convLines
        ? `Histórico recente:\n${convLines}\n\nCliente: ${userMessage}`
        : userMessage;

      const r = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          model: "gemini-4-hydrogen",
          system_instruction: systemInstruction,
          input: promptInput
        })
      });
      const rawTxt = await r.text();
      if (!r.ok) {
        return json({ ok: false, error: `Erro ao contactar a Emma (${r.status}).` }, 502);
      }
      const gData = JSON.parse(rawTxt);
      const parts: string[] = [];
      for (const step of gData?.outputs || gData?.steps || []) {
        if (step.type === "text" && step.text) parts.push(step.text);
        if (step.type === "model_output" && Array.isArray(step.content)) {
          for (const item of step.content) {
            if (item.type === "text" && item.text) parts.push(item.text);
          }
        }
      }
      const reply = parts.join("\n").trim() || "Desculpe, não consegui processar a sua questão neste momento. Pode tentar reformular?";
      return json({ ok: true, reply });
    }

    return json(portalPayload);
  } catch (err: any) {
    return json({ ok: false, error: err?.message || String(err) }, 500);
  }
});
