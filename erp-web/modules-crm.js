// ConcreteCare ERP — Wave 2B & 2C Live Modules
// Dashboard, Entidades (Clients), Contactos, Processos, Commercial Pipeline Kanban & Guias de Transporte

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fmtEur = (v) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(Number(v || 0));
const fmtDate = (iso) => {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(iso));
  } catch { return String(iso).slice(0, 10); }
};

const ORC_COLS = [
  { id: "Não Iniciadas",        title: "Não Iniciadas",                color: "#6c757d" },
  { id: "Em Estudo orçamental", title: "Em Estudo Orçamental",         color: "#17a2b8" },
  { id: "Em Revisão",           title: "Em Revisão",                   color: "#6f42c1" },
  { id: "Em Aprovação Interna", title: "A aguardar Aprovação Interna", color: "#fd7e14" },
  { id: "Aprovados",            title: "Aprovados",                    color: "#28a745" }
];

const COM_COLS = [
  { id: "A aguardar proposta", title: "A aguardar Proposta", color: "#6f42c1" },
  { id: "Em Estudo Comercial", title: "Em Estudo Comercial", color: "#17a2b8" },
  { id: "Enviadas",            title: "Enviadas",            color: "#0d6efd" },
  { id: "Eminentes",           title: "Eminentes",           color: "#ffc107" },
  { id: "Adjudicadas",         title: "Adjudicadas",         color: "#28a745" },
  { id: "Rejeitadas",          title: "Rejeitadas",          color: "#dc3545" }
];

const QUOTE_STATUS_TO_STAGE = {
  nao_iniciada: "Não Iniciadas",
  em_estudo: "Em Estudo orçamental",
  em_revisao: "Em Revisão",
  pendente_aprovacao: "Em Aprovação Interna",
  aprovado_tecnico: "Aprovados"
};
const STAGE_TO_QUOTE_STATUS = {
  "Não Iniciadas": "nao_iniciada",
  "Em Estudo orçamental": "em_estudo",
  "Em Revisão": "em_revisao",
  "Em Aprovação Interna": "pendente_aprovacao",
  "Aprovados": "aprovado_tecnico"
};
const STAGE_TO_PROP_STATUS = {
  "A aguardar proposta": "aguardar_proposta",
  "Em Estudo Comercial": "em_estudo_comercial",
  "Enviadas": "enviada",
  "Eminentes": "eminente",
  "Adjudicadas": "adjudicada",
  "Rejeitadas": "rejeitada"
};
const normKey = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

export function initCrmAndWarehouseModules(supabase, coreState) {
  const mod = {
    clients: [],
    contacts: [],
    processes: [],
    quotes: [],
    proposals: [],
    guides: [],
    zones: [],
    jobTitles: [],
    paymentTerms: [],
    portalGrants: [],
    quickEntTarget: null,
    quickCntTarget: null,
    activePipeTab: "comercial",
    groupedPipe: [],
    loaded: false
  };

  async function loadCrmData() {
    const [clRes, cnRes, prRes, qRes, propRes, gdRes, zRes, ptRes, aclRes, jtRes] = await Promise.all([
      supabase.from("clients").select("id,client_code,internal_number,name,client_class,rating,categories,nif,address,postal_code,city,email,phone,linkedin_url,billing_close_day,payment_due_days,default_payment_terms").order("internal_number", { ascending: true, nullsFirst: false }).order("name"),
      supabase.from("contacts").select("id,contact_code,client_id,salutation,full_name,job_role,email,phone,linkedin_url,rating,clients(name)").order("full_name"),
      supabase.from("processes").select("id,process_code,client_id,primary_contact_id,site_manager_contact_id,name,country,district,zone_id,city,address,latitude,longitude,maps_url,phase,kanban_status,priority,source,is_urgent,is_suspended,promoter_name,promoter_contact,architecture_firm,architect_name,engineering_firm,engineer_name,supervision_firm,supervisor_name,notes,created_at,clients(name),zones(name)").order("created_at", { ascending: false }),
      supabase.from("quotes").select("id,quote_code,process_id,quote_name,status,option_code,revision_number,total_pvp,project_name,city,priority,sla_start_date,is_urgent,is_suspended,action_note,notes,created_at,updated_at,clients(name),work_types(name),employees!quotes_author_id_fkey(full_name),processes(process_code,name,city,priority,clients(name))").order("created_at", { ascending: false }).limit(350),
      supabase.from("proposals").select("id,proposal_code,process_id,proposal_name,status,kanban_stage,total_value,project_name,city,priority,sla_start_date,is_urgent,is_suspended,action_note,notes,created_at,updated_at,clients(name),processes(process_code,name,city,priority,clients(name))").order("created_at", { ascending: false }).limit(400),
      supabase.from("transport_guides").select("id,guide_code,status,dispatched_at,dispatched_by_name,received_by_name,origin:locations!transport_guides_origin_location_id_fkey(name),dest:locations!transport_guides_destination_location_id_fkey(name)").order("dispatched_at", { ascending: false }).limit(150),
      supabase.from("zones").select("id,name").order("name"),
      supabase.from("payment_terms").select("id,code,short_label").order("code"),
      supabase.from("portal_access_grants").select("id,process_id,contact_id,entity_role,can_access,can_view_financials").limit(1000),
      supabase.from("job_titles").select("id,name").order("name")
    ]);

    mod.clients = clRes.data || [];
    mod.contacts = cnRes.data || [];
    mod.processes = prRes.data || [];
    mod.quotes = qRes.data || [];
    mod.proposals = propRes.data || [];
    mod.guides = gdRes.data || [];
    mod.zones = zRes.data || [];
    mod.paymentTerms = ptRes.data || [];
    mod.portalGrants = aclRes.data || [];
    mod.jobTitles = jtRes.data || [];
    mod.loaded = true;
    populateGlobalDatalists();

    renderDashboard();
    renderClients();
    renderContacts();
    renderProcesses();
    renderPipeline();
    renderGuides();
    syncSentProposalsFromGmail();
  }

  function renderDashboard() {
    const activeObras = (coreState.obras || []).filter((o) => !["concluida", "pago", "cancelada"].includes(o.status));
    const openProps = mod.proposals.filter((p) => p.kanban_stage && ["Enviadas", "Eminentes", "Em Estudo Comercial", "A aguardar proposta"].includes(p.kanban_stage));
    const openPipeVal = openProps.reduce((s, p) => s + Number(p.total_value || 0), 0);
    const inTransit = mod.guides.filter((g) => g.status === "em_transito").length;

    const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(new Date());
    const present = new Set(
      (coreState.punches || [])
        .filter((p) => p.event_type === "entrada" && p.recorded_at?.slice(0, 10) === todayStr)
        .map((p) => p.employees?.full_name)
        .filter(Boolean)
    ).size;

    $("dash-kpis").innerHTML = `
      <article class="dash-kpi" style="--k-col:#0056b3"><span>Obras Ativas</span><strong>${activeObras.length}</strong></article>
      <article class="dash-kpi" style="--k-col:#16a34a"><span>Presentes Hoje</span><strong>${present}</strong></article>
      <article class="dash-kpi" style="--k-col:#6f42c1"><span>Propostas Abertas</span><strong>${openProps.length}</strong><small>${fmtEur(openPipeVal)}</small></article>
      <article class="dash-kpi" style="--k-col:#f59e0b"><span>Guias em Trânsito</span><strong>${inTransit}</strong></article>
      <article class="dash-kpi" style="--k-col:#0d9488"><span>Entidades / Processos</span><strong>${mod.clients.length} / ${mod.processes.length}</strong></article>
      <article class="dash-kpi" style="--k-col:#2b2b2b"><span>SKUs em Stock</span><strong>${(coreState.stock || []).length}</strong></article>
    `;
  }

  function renderClients() {
    const q = ($("clients-search")?.value || "").trim().toLowerCase();
    const rows = mod.clients.filter((c) => !q || `${c.internal_number ?? ""} ${c.client_code} ${c.name} ${c.nif || ""} ${c.city || ""}`.toLowerCase().includes(q));
    $("clients-tbody").innerHTML = rows.map((c) => {
      const cod = c.internal_number != null ? String(c.internal_number) : esc(c.client_code);
      const classeHtml = (c.client_class && c.client_class !== "N/A")
        ? `<span class="badge-classe">${esc(c.client_class)}</span>`
        : `<span class="muted">-</span>`;
      const ratingNum = Math.round(Number(c.rating || 0));
      const starsHtml = ratingNum > 0
        ? `<span class="stars" title="${ratingNum}/5">${"★".repeat(ratingNum)}${"☆".repeat(Math.max(0, 5 - ratingNum))}</span>`
        : `<span class="muted">-</span>`;
      const cats = Array.isArray(c.categories) && c.categories.length ? esc(c.categories.join(", ")) : `<span class="muted">-</span>`;
      return `<tr>
        <th data-value="${c.internal_number ?? 999999}">${cod}</th>
        <td data-label="Empresa"><strong>${esc(c.name)}</strong></td>
        <td data-label="Classe">${classeHtml}</td>
        <td data-label="Ranking" data-value="${ratingNum}">${starsHtml}</td>
        <td data-label="Categorias">${cats}</td>
        <td data-label="NIF">${esc(c.nif || "")}</td>
        <td data-label="Telefone">${esc(c.phone || "")}</td>
        <td data-label="Ações">
          <button type="button" class="icon-action icon-edit" data-edit-client="${c.id}" title="Editar"><span class="material-symbols-outlined">edit</span></button>
          <button type="button" class="icon-action icon-del" data-del-client="${c.id}" title="Apagar"><span class="material-symbols-outlined">delete</span></button>
        </td>
      </tr>`;
    }).join("") || `<tr><td colspan="8" class="muted">Sem entidades encontradas.</td></tr>`;
  }

  function renderContacts() {
    const q = ($("contacts-search")?.value || "").trim().toLowerCase();
    const rows = mod.contacts.filter((c) => !q || `${c.full_name} ${c.clients?.name || ""} ${c.job_role || ""} ${c.phone || ""}`.toLowerCase().includes(q));
    $("contacts-tbody").innerHTML = rows.map((c) => {
      const rNum = Math.round(Number(c.rating || 0));
      const stars = rNum > 0 ? `<span class="stars">${"★".repeat(rNum)}${"☆".repeat(Math.max(0, 5 - rNum))}</span>` : `<span class="muted">-</span>`;
      return `<tr>
        <th>${esc(c.full_name)}</th>
        <td data-label="Cargo">${esc(c.job_role || "-")}</td>
        <td data-label="Empresa">${esc(c.clients?.name || "-")}</td>
        <td data-label="Ranking" data-value="${rNum}">${stars}</td>
        <td data-label="Telemóvel">${esc(c.phone || "")}</td>
        <td data-label="Ações">
          <button type="button" class="icon-action icon-edit" data-edit-contact="${c.id}" title="Editar"><span class="material-symbols-outlined">edit</span></button>
          <button type="button" class="icon-action icon-del" data-del-contact="${c.id}" title="Apagar"><span class="material-symbols-outlined">delete</span></button>
        </td>
      </tr>`;
    }).join("") || `<tr><td colspan="6" class="muted">Sem contactos encontrados.</td></tr>`;
  }

  function renderProcesses() {
    const q = ($("processes-search")?.value || "").trim().toLowerCase();
    const rows = mod.processes.filter((p) => !q || `${p.process_code} ${p.name} ${p.clients?.name || ""} ${p.city || ""}`.toLowerCase().includes(q));
    const phaseLabel = { em_projeto: "Em projeto", em_obra: "Em obra", concluido: "Concluído", cancelado: "Cancelado" };
    const prioOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };
    $("processes-tbody").innerHTML = rows.map((p) => `<tr>
      <th data-value="${esc(p.name)}"><strong>${esc(p.name)}</strong> <small class="muted">(${esc(p.process_code)})</small>${p.is_urgent ? ' <span class="badge badge-danger">Urgente</span>' : ""}</th>
      <td data-label="Enviado Por">${esc(p.clients?.name || "-")}</td>
      <td data-label="Fase"><span class="badge ${p.phase === "em_obra" ? "badge-warn" : p.phase === "concluido" ? "badge-ok" : "badge-neutral"}">${esc(phaseLabel[p.phase] || p.phase)}</span></td>
      <td data-label="Local">${esc(p.city || p.zones?.name || "-")}</td>
      <td data-label="Prioridade" data-value="${prioOrder[p.priority] ?? 9}"><span class="badge ${p.priority === "P0" ? "badge-danger" : p.priority === "P1" ? "badge-warn" : "badge-neutral"}">${esc(p.priority)}</span></td>
      <td data-label="Ações">
        <button type="button" class="icon-action icon-edit" data-edit-process="${p.id}" title="Editar"><span class="material-symbols-outlined">edit</span></button>
        <button type="button" class="icon-action icon-del" data-del-process="${p.id}" title="Apagar"><span class="material-symbols-outlined">delete</span></button>
      </td>
    </tr>`).join("") || `<tr><td colspan="6" class="muted">Sem processos encontrados.</td></tr>`;
  }

  function buildRawPipelineCards() {
    const obras = coreState.obras || [];
    const inProdSet = new Set();
    const conclSet = new Set();
    for (const o of obras) {
      const st = String(o.status || "").toLowerCase();
      const proj = normKey(o.project_name);
      const code = String(o.obra_code || "").trim();
      const isAdj = st === "adjudicada" || st === "fatura_inicial";
      const isDone = st === "concluida" || st === "pago";
      const isCancelled = st === "cancelada";
      if (!isAdj && !isCancelled) {
        if (proj) inProdSet.add(proj);
        if (code) inProdSet.add(code);
      }
      if (isDone) {
        if (proj) conclSet.add(proj);
        if (code) conclSet.add(code);
      }
    }

    const cards = [];
    const activeProjects = new Set();

    // 1. Commercial cards (proposals with active kanban_stage)
    for (const p of mod.proposals) {
      if (!p.kanban_stage) continue;
      const proj = p.project_name || p.processes?.name || p.proposal_name || p.proposal_code;
      const cli = p.clients?.name || p.processes?.clients?.name || "Sem cliente";
      const city = p.city || p.processes?.city || "";
      const projNorm = normKey(proj);
      if (p.processes?.process_code) activeProjects.add(p.processes.process_code);
      if (projNorm) activeProjects.add(projNorm);
      cards.push({
        id: p.id,
        kind: "proposal",
        pc: p.proposal_code,
        projeto: proj,
        nomeProposta: p.proposal_name || "",
        cliente: cli,
        localidade: city,
        estado: p.kanban_stage,
        valor: Number(p.total_value || 0),
        priority: p.priority || p.processes?.priority || "P2",
        slaDate: p.sla_start_date || "",
        urgente: Boolean(p.is_urgent),
        suspenso: Boolean(p.is_suspended),
        acao: p.action_note || "",
        comentario: p.notes || "",
        inProduction: inProdSet.has(projNorm),
        isConcluida: conclSet.has(projNorm)
      });
    }

    // 2. Orçamentação cards from quotes (only quotes explicitly in active quoting stages)
    for (const q of mod.quotes) {
      const stage = QUOTE_STATUS_TO_STAGE[q.status];
      if (!stage) continue;
      // Only show quotes synced from Pipeline (have project_name or non-aprovado active stage)
      if (stage === "Aprovados" && !q.project_name) continue;
      const proj = q.project_name || q.processes?.name || q.quote_name || q.quote_code;
      const cli = q.clients?.name || q.processes?.clients?.name || "Sem cliente";
      const city = q.city || q.processes?.city || "";
      const projNorm = normKey(proj);
      if (q.processes?.process_code) activeProjects.add(q.processes.process_code);
      if (projNorm) activeProjects.add(projNorm);
      cards.push({
        id: q.id,
        kind: "quote",
        pc: q.quote_code,
        projeto: proj,
        nomeProposta: q.quote_name || "",
        cliente: cli,
        localidade: city,
        estado: stage,
        valor: Number(q.total_pvp || 0),
        priority: q.priority || q.processes?.priority || "P2",
        slaDate: q.sla_start_date || "",
        urgente: Boolean(q.is_urgent),
        suspenso: Boolean(q.is_suspended),
        acao: q.action_note || "",
        comentario: q.notes || "",
        inProduction: false,
        isConcluida: false
      });
    }

    // 3. Ghost cards from DB-Projetos (processes in Orçamentação stages without a quote/proposal yet)
    const orcStageSet = new Set(ORC_COLS.map((c) => c.id));
    for (const pr of mod.processes) {
      const ks = pr.kanban_status;
      if (!ks || !orcStageSet.has(ks)) continue;
      const projNorm = normKey(pr.name);
      if (activeProjects.has(pr.process_code) || activeProjects.has(projNorm)) continue;
      cards.push({
        id: pr.id,
        kind: "process",
        pc: pr.process_code,
        projeto: pr.name,
        nomeProposta: "",
        cliente: pr.clients?.name || "Sem cliente",
        localidade: pr.city || "",
        estado: ks,
        valor: 0,
        priority: pr.priority || "P2",
        slaDate: pr.created_at ? String(pr.created_at).slice(0, 10) : "",
        urgente: Boolean(pr.is_urgent),
        suspenso: Boolean(pr.is_suspended),
        acao: "",
        comentario: "",
        inProduction: false,
        isConcluida: false
      });
    }
    return cards;
  }

  function groupPipelineCards(rawCards) {
    const grouped = [];
    const map = {};
    for (const card of rawCards) {
      const projKey = normKey(card.projeto) || normKey(card.pc);
      const colKey = String(card.estado || "").trim();
      const gKey = `${colKey}__${projKey}`;
      if (!map[gKey]) {
        map[gKey] = {
          groupKey: gKey,
          projeto: card.projeto,
          cliente: card.cliente,
          localidade: card.localidade,
          estado: colKey,
          valor: card.valor,
          priority: card.priority,
          slaDate: card.slaDate,
          urgente: card.urgente,
          suspenso: card.suspenso,
          inProduction: card.inProduction,
          isConcluida: card.isConcluida,
          pc: card.pc,
          items: [card]
        };
        grouped.push(map[gKey]);
      } else {
        const m = map[gKey];
        m.items.push(card);
        if (card.valor > m.valor) {
          m.valor = card.valor;
          m.cliente = card.cliente;
          m.pc = card.pc;
        }
        if (card.urgente) m.urgente = true;
        if (card.suspenso) m.suspenso = true;
        if (!m.localidade && card.localidade) m.localidade = card.localidade;
        if (!m.slaDate && card.slaDate) m.slaDate = card.slaDate;
        if (card.inProduction) m.inProduction = true;
        if (card.isConcluida) m.isConcluida = true;
      }
    }
    return grouped;
  }

  function renderPipeline() {
    const q = ($("pipeline-search")?.value || "").trim().toLowerCase();
    const raw = buildRawPipelineCards().filter((c) => {
      if (!q) return true;
      return `${c.pc} ${c.projeto} ${c.cliente} ${c.localidade}`.toLowerCase().includes(q);
    });
    const grouped = groupPipelineCards(raw);
    mod.groupedPipe = grouped;

    const prioWeight = (p) => (p === "P1" ? 1 : p === "P2" ? 2 : p === "P3" ? 3 : p === "P0" ? 4 : 5);
    const filterCol = (colId, tab) => grouped.filter((x) => {
      if (colId === "Aprovados" && tab === "orcamentacao") {
        if (x.items.some((it) => String(it.pc || "").startsWith("PC-"))) return false;
        return x.estado === "Aprovados";
      }
      if (colId === "Adjudicadas" && tab === "comercial") {
        if (x.isConcluida || x.inProduction) return false;
        return x.estado === "Adjudicadas";
      }
      if (colId === "A aguardar proposta" && tab === "comercial") {
        return x.estado === "A aguardar proposta" || x.estado === "Aprovados";
      }
      return x.estado === colId;
    });

    // Update tab badge counts
    const orcTotal = ORC_COLS.reduce((s, c) => s + filterCol(c.id, "orcamentacao").length, 0);
    const comTotal = COM_COLS.reduce((s, c) => s + filterCol(c.id, "comercial").length, 0);
    if ($("badge-orcamentacao")) $("badge-orcamentacao").textContent = String(orcTotal);
    if ($("badge-comercial")) $("badge-comercial").textContent = String(comTotal);

    const cols = mod.activePipeTab === "orcamentacao" ? ORC_COLS : COM_COLS;
    const today = new Date();

    $("pipeline-kanban").innerHTML = cols.map((col) => {
      const cards = filterCol(col.id, mod.activePipeTab).sort((a, b) => {
        if (a.suspenso !== b.suspenso) return a.suspenso ? 1 : -1;
        if (a.urgente !== b.urgente) return a.urgente ? -1 : 1;
        const pw = prioWeight(a.priority) - prioWeight(b.priority);
        if (pw !== 0) return pw;
        return (b.valor || 0) - (a.valor || 0);
      });

      const sum = cards.reduce((s, x) => s + Number(x.valor || 0), 0);

      const html = cards.slice(0, 80).map((x) => {
        let slaHtml = "";
        let bgStyle = "";
        if (x.slaDate && !x.urgente && !x.suspenso) {
          const sd = new Date(x.slaDate);
          if (!isNaN(sd.getTime())) {
            const days = Math.max(0, Math.floor((today - sd) / 86400000));
            const maxOrc = x.priority === "P1" ? 4 : x.priority === "P3" ? 12 : 8;
            const maxCom = x.priority === "P1" ? 3 : x.priority === "P3" ? 9 : 6;
            const limit = mod.activePipeTab === "orcamentacao" ? maxOrc : maxOrc + maxCom;
            if (days >= limit) {
              slaHtml = `<span class="pipe-sla pipe-sla-late">SLA: 🔴 Atrasado (${days}d)</span>`;
              bgStyle = "background:#fff5f5;";
            } else if (days >= Math.floor(limit * 0.75)) {
              slaHtml = `<span class="pipe-sla pipe-sla-risk">SLA: 🟡 Risco (${days}d)</span>`;
              bgStyle = "background:#fffbeb;";
            } else {
              slaHtml = `<span class="pipe-sla pipe-sla-ok">SLA: 🟢 No Prazo (${days}d)</span>`;
              bgStyle = "background:#f4fdf8;";
            }
          }
        }
        const statusFlag = x.suspenso
          ? `<span class="badge badge-neutral">⏸️ SUSPENSO</span>`
          : x.urgente
          ? `<span class="badge badge-danger">🚨 URGENTE</span>`
          : "";
        const isStack = x.items.length > 1;
        const pcShort = String(x.pc || "").split(" - ")[0].trim();
        const cardCls = `pipe-card ${isStack ? "pipe-card-stack" : ""} ${x.urgente ? "pipe-card-urgent" : ""} ${x.suspenso ? "pipe-card-suspended" : ""}`;
        const primary = x.items[0];

        return `
          <article class="${cardCls}" style="--col-color:${col.color};${bgStyle}" ${isStack ? `data-open-stack="${esc(x.groupKey)}"` : ""}>
            <div class="pipe-card-top">
              ${statusFlag || slaHtml}
              <span class="pipe-prio pipe-prio-${esc(x.priority)}">${esc(x.priority)}</span>
            </div>
            <h3 class="pipe-title" title="${esc(x.projeto)}">${esc(x.projeto)}</h3>
            <p class="pipe-client" title="${esc(x.cliente)}">
              <span class="material-symbols-outlined">person</span>
              <span>${esc(x.cliente)}</span>
            </p>
            ${isStack ? `<div style="font-size:11px;font-weight:700;color:#0056b3;">⇄ ${x.items.length} Propostas</div>` : ""}
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              ${x.valor > 0 ? `<span class="pipe-val">${fmtEur(x.valor)}</span>` : `<span></span>`}
              ${x.localidade ? `<span class="pipe-loc"><span class="material-symbols-outlined">location_on</span>${esc(x.localidade)}</span>` : ""}
            </div>
            <div class="pipe-foot">
              <span class="pipe-pc-pill">${isStack ? `${x.items.length} Propostas` : esc(pcShort)}</span>
              ${isStack
                ? `<button type="button" class="pipe-edit-btn" data-open-stack="${esc(x.groupKey)}">VER TODAS</button>`
                : `<button type="button" class="pipe-edit-btn" data-edit-pipe="${esc(primary.kind)}:${esc(primary.id)}">✎ EDITAR</button>`}
            </div>
          </article>`;
      }).join("");

      return `<section class="kanban-col" style="--col-color:${col.color}">
        <header class="kanban-col-head">
          <span>${col.title} <span class="kanban-col-count">(${cards.length})</span></span>
          <span class="pipe-col-sum">${fmtEur(sum)}</span>
        </header>
        <div class="kanban-cards">${html || `<p class="muted" style="font-size:12px;padding:8px 4px;">Sem cartões.</p>`}</div>
      </section>`;
    }).join("");
  }

  function openPipeEditModal(kind, id) {
    const raw = buildRawPipelineCards();
    const card = raw.find((c) => c.kind === kind && c.id === id);
    if (!card) return;
    $("dlg-ep-title").textContent = `Editar — ${card.pc}`;
    $("ep-id").value = card.id;
    $("ep-kind").value = card.kind;
    $("ep-project").value = card.projeto || "";
    $("ep-stage").value = card.estado || "Enviadas";
    $("ep-priority").value = card.priority || "P2";
    $("ep-value").value = card.valor || 0;
    $("ep-city").value = card.localidade || "";
    $("ep-sla").value = card.slaDate || "";
    $("ep-urgent").checked = Boolean(card.urgente);
    $("ep-suspended").checked = Boolean(card.suspenso);
    $("ep-action").value = card.acao || "";
    $("ep-notes").value = card.comentario || "";
    $("dlg-edit-pipe").showModal();
  }

  function openBiddingStackModal(groupKey) {
    const master = mod.groupedPipe.find((g) => g.groupKey === groupKey);
    if (!master) return;
    $("dlg-bid-title").textContent = master.projeto;
    $("dlg-bid-sub").textContent = `${master.items.length} Propostas em "${master.estado}"`;
    $("dlg-bid-cards").innerHTML = master.items.map((it) => `
      <div class="bidding-card">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span class="pipe-pc-pill">${esc(String(it.pc || "").split(" - ")[0])}</span>
            <span class="pipe-prio pipe-prio-${esc(it.priority)}">${esc(it.priority)}</span>
          </div>
          <strong style="display:block;font-size:0.9rem;color:#1e293b;">${esc(it.cliente)}</strong>
          ${it.nomeProposta ? `<div class="muted" style="font-size:0.78rem;margin-top:4px;">${esc(it.nomeProposta)}</div>` : ""}
        </div>
        <div>
          <div class="pipe-val" style="font-size:1rem;margin:8px 0;">${fmtEur(it.valor)}</div>
          <button type="button" class="btn-secondary" style="width:100%;" data-bid-edit="${esc(it.kind)}:${esc(it.id)}">Ver / Editar Proposta</button>
        </div>
      </div>
    `).join("");
    $("dlg-bidding").showModal();
  }

  // Pipeline tab switching, refresh & clean Adjudicadas
  document.querySelectorAll("[data-pipe-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      mod.activePipeTab = btn.dataset.pipeTab;
      const bOrc = $("btn-pipe-orcamentacao");
      const bCom = $("btn-pipe-comercial");
      bOrc.className = "pipe-tab" + (mod.activePipeTab === "orcamentacao" ? " active-orc" : "");
      bOrc.setAttribute("aria-selected", String(mod.activePipeTab === "orcamentacao"));
      bCom.className = "pipe-tab" + (mod.activePipeTab === "comercial" ? " active-com" : "");
      bCom.setAttribute("aria-selected", String(mod.activePipeTab === "comercial"));
      renderPipeline();
      if (mod.activePipeTab === "comercial") syncSentProposalsFromGmail();
    });
  });

  let lastGmailSyncAt = 0;
  let gmailSyncRunning = false;
  async function syncSentProposalsFromGmail(force = false) {
    const now = Date.now();
    if (gmailSyncRunning || (!force && now - lastGmailSyncAt < 20000)) return;
    if (!mod.proposals.some((p) => ["em_estudo_comercial", "rascunho"].includes(p.status))) return;
    gmailSyncRunning = true;
    lastGmailSyncAt = now;
    try {
      const { data, error } = await supabase.functions.invoke("drive-vault", {
        body: { action: "sync_sent_proposals" }
      });
      if (!error && data?.ok && Array.isArray(data.moved) && data.moved.length > 0) {
        await loadCrmData();
      }
    } catch {
      // Silent background sync — never interrupt user if Gmail readonly scope isn't enabled yet
    } finally {
      gmailSyncRunning = false;
    }
  }

  // Auto-sync when returning to the ERP tab after hitting Send in Gmail, or when opening Pipeline view
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") syncSentProposalsFromGmail();
  });
  document.querySelector('[data-view="pipeline"]')?.addEventListener("click", () => {
    setTimeout(() => syncSentProposalsFromGmail(), 300);
  });

  $("btn-pipe-refresh")?.addEventListener("click", () => loadCrmData());
  $("btn-pipe-clean")?.addEventListener("click", async () => {
    const raw = buildRawPipelineCards().filter((c) => c.kind === "proposal" && c.estado === "Adjudicadas" && (c.inProduction || c.isConcluida));
    if (!raw.length) {
      alert("Nenhuma proposta adjudicada em produção pendente de limpeza.");
      return;
    }
    for (const c of raw) {
      await supabase.from("proposals").update({ kanban_stage: null }).eq("id", c.id);
    }
    await loadCrmData();
  });

  $("pipeline-kanban")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-pipe]");
    if (editBtn) {
      e.stopPropagation();
      const [kind, id] = editBtn.dataset.editPipe.split(":");
      openPipeEditModal(kind, id);
      return;
    }
    const stackEl = e.target.closest("[data-open-stack]");
    if (stackEl) {
      openBiddingStackModal(stackEl.dataset.openStack);
    }
  });

  $("dlg-bid-cards")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-bid-edit]");
    if (!btn) return;
    $("dlg-bidding").close();
    const [kind, id] = btn.dataset.bidEdit.split(":");
    openPipeEditModal(kind, id);
  });

  $("form-edit-pipe")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = $("ep-id").value;
    const kind = $("ep-kind").value;
    const stage = $("ep-stage").value;
    const common = {
      project_name: $("ep-project").value.trim(),
      priority: $("ep-priority").value,
      city: $("ep-city").value.trim() || null,
      sla_start_date: $("ep-sla").value || null,
      is_urgent: $("ep-urgent").checked,
      is_suspended: $("ep-suspended").checked,
      action_note: $("ep-action").value.trim() || null,
      notes: $("ep-notes").value.trim() || null
    };
    const val = Number($("ep-value").value || 0);
    let err;
    if (kind === "proposal") {
      ({ error: err } = await supabase.from("proposals").update({
        ...common,
        kanban_stage: stage,
        status: STAGE_TO_PROP_STATUS[stage] || "em_estudo_comercial",
        total_value: val
      }).eq("id", id));
    } else if (kind === "quote") {
      ({ error: err } = await supabase.from("quotes").update({
        ...common,
        status: STAGE_TO_QUOTE_STATUS[stage] || "em_estudo",
        total_pvp: val
      }).eq("id", id));
    } else if (kind === "process") {
      ({ error: err } = await supabase.from("processes").update({
        name: common.project_name,
        kanban_status: stage,
        priority: common.priority,
        city: common.city,
        is_urgent: common.is_urgent,
        is_suspended: common.is_suspended
      }).eq("id", id));
    }
    if (err) { alert("Erro ao guardar: " + err.message); return; }
    $("dlg-edit-pipe").close();
    await (coreState.refreshAll ? coreState.refreshAll() : loadCrmData());
  });

  function renderGuides() {
    const q = ($("guides-search")?.value || "").trim().toLowerCase();
    const rows = mod.guides.filter((g) => !q || `${g.guide_code} ${g.origin?.name || ""} ${g.dest?.name || ""}`.toLowerCase().includes(q));
    $("guides-tbody").innerHTML = rows.map((g) => {
      const isTransit = g.status === "em_transito";
      return `<tr>
        <th><code>${esc(g.guide_code)}</code></th>
        <td data-label="Data">${fmtDate(g.dispatched_at)}</td>
        <td data-label="Origem">${esc(g.origin?.name || "Stock / Compra")}</td>
        <td data-label="Destino">${esc(g.dest?.name || "—")}</td>
        <td data-label="Estado"><span class="badge ${isTransit ? "badge-warn" : "badge-ok"}">${isTransit ? "Em Trânsito" : "Recebido"}</span></td>
        <td data-label="Ação">${isTransit ? `<button type="button" class="btn-secondary" data-confirm-guide="${g.id}">✓ Receber</button>` : `<span class="muted">${esc(g.received_by_name || "Confirmada")}</span>`}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="6" class="muted">Sem guias registadas.</td></tr>`;
  }

  // Bind filters & actions
  $("clients-search")?.addEventListener("input", renderClients);
  $("contacts-search")?.addEventListener("input", renderContacts);
  $("processes-search")?.addEventListener("input", renderProcesses);
  $("pipeline-search")?.addEventListener("input", renderPipeline);
  $("guides-search")?.addEventListener("input", renderGuides);

  function populateGlobalDatalists() {
    const dlCli = $("dl-all-clients");
    if (dlCli) dlCli.innerHTML = mod.clients.map((c) => `<option value="${esc(c.name)}"></option>`).join("");
    const dlCnt = $("dl-all-contacts");
    if (dlCnt) dlCnt.innerHTML = mod.contacts.map((c) => `<option value="${esc(c.full_name)}"></option>`).join("");
  }

  function refreshPairedContactDatalist(companyName, targetIdsCsv) {
    const cli = mod.clients.find((c) => normKey(c.name) === normKey(companyName));
    const list = cli ? mod.contacts.filter((cn) => cn.client_id === cli.id) : mod.contacts;
    const opts = list.map((cn) => `<option value="${esc(cn.full_name)}"></option>`).join("");
    for (const tid of String(targetIdsCsv || "").split(",")) {
      const dl = $(`dl-${tid.trim()}`);
      if (dl) dl.innerHTML = opts;
    }
  }

  function syncProcessToggles() {
    const isPart = Boolean($("prj-is-particular")?.checked);
    if ($("prj-b2c-container")) $("prj-b2c-container").hidden = !isPart;
    if ($("prj-b2b-container")) $("prj-b2b-container").hidden = isPart;
    const isAdj = Boolean($("prj-is-adjudicada")?.checked);
    if ($("prj-adjudicada-fields")) $("prj-adjudicada-fields").hidden = !isAdj;
  }

  $("prj-is-particular")?.addEventListener("change", () => { syncProcessToggles(); renderPortalAclPanel(); });
  $("prj-is-adjudicada")?.addEventListener("change", () => { syncProcessToggles(); renderPortalAclPanel(); });

  document.querySelectorAll("[data-ent-pair]").forEach((inp) => {
    const sync = () => refreshPairedContactDatalist(inp.value, inp.dataset.entPair);
    inp.addEventListener("input", sync);
    inp.addEventListener("change", () => { sync(); renderPortalAclPanel(); });
  });

  // Inline Green + (Quick Create Company) & Blue + (Quick Create Contact)
  document.addEventListener("click", (e) => {
    const qEnt = e.target.closest("[data-quick-ent]");
    if (qEnt) {
      mod.quickEntTarget = qEnt.dataset.quickEnt;
      $("dlg-nc-title").textContent = "Nova Entidade (Rápida)";
      $("form-new-client").reset();
      $("nc-id").value = "";
      const cat = normKey(qEnt.dataset.quickCat || "");
      document.querySelectorAll(".nc-cat-cb").forEach((cb) => {
        cb.checked = Boolean(cat && normKey(cb.value) === cat);
      });
      fillPayTermsSelect("");
      $("nc-badge-proc").hidden = true;
      $("nc-badge-cont").hidden = true;
      switchCliTab("detalhes");
      dlgClient.showModal();
      return;
    }

    const qCnt = e.target.closest("[data-quick-cnt]");
    if (qCnt) {
      mod.quickCntTarget = qCnt.dataset.quickCnt;
      const explicitClientId = qCnt.dataset.quickClientId || "";
      const parentName = qCnt.dataset.quickParent ? ($(qCnt.dataset.quickParent)?.value || "") : "";
      const parentCli = explicitClientId
        ? mod.clients.find((c) => c.id === explicitClientId)
        : mod.clients.find((c) => normKey(c.name) === normKey(parentName));
      const quickRoleMap = {
        Arquiteto: "Arquiteto",
        Engenheiro: "Engenheiro Civil",
        Fiscal: "Fiscalização",
        Promotor: "Dono de Obra",
        Particular: "Dono de Obra"
      };
      const mappedRole = qCnt.dataset.quickRole ? (quickRoleMap[qCnt.dataset.quickRole] || qCnt.dataset.quickRole) : "";
      $("dlg-cnt-title").textContent = "Adicionar Novo Contacto";
      $("form-contact").reset();
      $("cnt-id").value = "";
      fillClientSelect("cnt-client", parentCli?.id || explicitClientId || "");
      fillRoleSelect("cnt-role", mappedRole);
      $("dlg-contact").showModal();
      return;
    }

    const copyBtn = e.target.closest("[data-copy-portal-link]");
    if (copyBtn) {
      navigator.clipboard?.writeText(copyBtn.dataset.copyPortalLink).then(() => {
        copyBtn.textContent = "✓ Copiado";
        setTimeout(() => { copyBtn.textContent = "🔗 Link"; }, 1400);
      });
    }
  });

  function collectProcessStakeholders() {
    const rows = [];
    const seen = new Set();
    const add = (role, entityName, contactName) => {
      const eName = String(entityName || "").trim();
      const cName = String(contactName || "").trim();
      if (!eName && !cName) return;
      const cli = mod.clients.find((c) => normKey(c.name) === normKey(eName));
      const cnt = mod.contacts.find((c) => normKey(c.full_name) === normKey(cName))
        || (cli ? mod.contacts.find((c) => c.client_id === cli.id) : null);
      const key = `${role}:${cnt?.id || cName}:${cli?.id || eName}`;
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({
        role,
        entityName: cli?.name || eName || "Particular",
        nif: cli?.nif || "",
        email: cnt?.email || cli?.email || "",
        contactId: cnt?.id || null,
        contactName: cnt?.full_name || cName || "Sem contacto específico"
      });
    };

    if ($("prj-is-particular")?.checked) {
      add("cliente", "Cliente Particular", $("prj-particular-contact")?.value);
    } else {
      if ($("prj-is-adjudicada")?.checked) {
        add("cliente", $("prj-client-name")?.value, $("prj-dir")?.value);
        if ($("prj-enc")?.value?.trim()) add("cliente", $("prj-client-name")?.value, $("prj-enc")?.value);
      }
      add("promotor", $("prj-promoter")?.value, $("prj-promoter-c")?.value);
      add("arquitetura", $("prj-arch")?.value, $("prj-arch-c")?.value);
      add("engenharia", $("prj-eng")?.value, $("prj-eng-c")?.value);
      add("fiscalizacao", $("prj-sup")?.value, $("prj-sup-c")?.value);
    }
    return rows;
  }

  function renderPortalAclPanel() {
    const tbody = $("prj-portal-acl-tbody");
    if (!tbody) return;
    const pid = $("prj-id")?.value?.trim() || "";
    const proc = mod.processes.find((p) => p.id === pid);
    const prjCode = proc?.process_code || "NOVO";
    const items = collectProcessStakeholders();
    const grantsByContact = new Map(
      mod.portalGrants.filter((g) => g.process_id === pid).map((g) => [g.contact_id, g])
    );

    // Include any additional contacts explicitly granted portal access on this process
    const existingContactIds = new Set(items.map((it) => it.contactId).filter(Boolean));
    for (const [cid, g] of grantsByContact.entries()) {
      if (existingContactIds.has(cid)) continue;
      const cnt = mod.contacts.find((c) => c.id === cid);
      if (!cnt) continue;
      const cli = mod.clients.find((cl) => cl.id === cnt.client_id);
      items.push({
        role: g.entity_role || "cliente",
        entityName: cli?.name || "Entidade",
        nif: cli?.nif || "",
        email: cnt.email || cli?.email || "",
        contactId: cnt.id,
        contactName: cnt.full_name || "Contacto"
      });
    }

    const roleLabel = {
      cliente: "Empreiteiro Geral",
      promotor: "Promotor",
      arquitetura: "Arquitetura",
      engenharia: "Engenharia",
      fiscalizacao: "Fiscalização"
    };

    tbody.innerHTML = items.map((it) => {
      const grant = it.contactId ? grantsByContact.get(it.contactId) : null;
      const canAccess = grant ? grant.can_access : true;
      const canFin = grant ? grant.can_view_financials : true;
      const portalUrl = `${window.location.origin}/portal.html?portal=${encodeURIComponent(prjCode)}`;
      return `<tr data-acl-contact="${it.contactId || ""}" data-acl-role="${it.role}">
        <th>
          <div style="font-weight:800;color:#0f172a;">${esc(it.entityName)}</div>
          <div class="muted" style="font-size:11px;font-weight:400;">${esc(it.contactName)}${it.nif ? ` • NIF: ${esc(it.nif)}` : ""}${it.email ? ` • ${esc(it.email)}` : ""}</div>
        </th>
        <td><span class="badge badge-neutral">${roleLabel[it.role] || it.role}</span></td>
        <td>
          <label style="display:inline-flex;flex-direction:row;align-items:center;gap:6px;cursor:pointer;font-weight:700;color:${canAccess ? "#15803d" : "#b91c1c"};">
            <input type="checkbox" class="acl-access-cb" ${canAccess ? "checked" : ""} ${it.contactId ? "" : "disabled"}>
            ${canAccess ? "Autorizado" : "Bloqueado"}
          </label>
        </td>
        <td>
          <select class="acl-fin-sel" style="padding:4px 8px;font-size:12px;" ${it.contactId ? "" : "disabled"}>
            <option value="true" ${canFin ? "selected" : ""}>💼 Completo (€)</option>
            <option value="false" ${!canFin ? "selected" : ""}>🏗️ Apenas Técnico</option>
          </select>
        </td>
        <td><button type="button" class="btn-secondary" style="padding:3px 8px;font-size:11px;" data-copy-portal-link="${esc(portalUrl)}">🔗 Link</button></td>
      </tr>`;
    }).join("") || `<tr><td colspan="5" class="muted">Adicione entidades/contactos acima e clique em "Atualizar Lista".</td></tr>`;
  }

  function populateAclRelatedContactsDropdown() {
    const sel = $("acl-existing-contact");
    if (!sel) return;
    const pid = $("prj-id")?.value?.trim() || "";
    const proc = mod.processes.find((p) => p.id === pid);

    // Gather all entities involved in this process (Client, Promoter, Architecture, Engineering, Supervision)
    const entityEntries = [
      { role: "cliente", name: $("prj-client-name")?.value, id: proc?.client_id },
      { role: "promotor", name: $("prj-promoter")?.value },
      { role: "arquitetura", name: $("prj-arch")?.value },
      { role: "engenharia", name: $("prj-eng")?.value },
      { role: "fiscalizacao", name: $("prj-sup")?.value }
    ];
    const entityMap = new Map(); // client_id -> { name, role }
    for (const ent of entityEntries) {
      let cli = ent.id ? mod.clients.find((c) => c.id === ent.id) : null;
      if (!cli && ent.name?.trim()) {
        const low = ent.name.trim().toLowerCase();
        cli = mod.clients.find((c) => String(c.name || "").trim().toLowerCase() === low);
      }
      if (cli && !entityMap.has(cli.id)) {
        entityMap.set(cli.id, { name: cli.name, role: ent.role });
      }
    }

    const relatedContacts = mod.contacts
      .filter((c) => entityMap.has(c.client_id))
      .sort((a, b) => String(a.full_name || "").localeCompare(String(b.full_name || "")));

    sel.innerHTML = relatedContacts.map((c) => {
      const meta = entityMap.get(c.client_id);
      const label = `${c.full_name || "Sem Nome"}${c.email ? ` (${c.email})` : " [Sem Email]"} — ${meta?.name || ""}`;
      return `<option value="${c.id}" data-role="${esc(meta?.role || "cliente")}">${esc(label)}</option>`;
    }).join("") + `<option value="__new__">+ Criar Novo Contacto...</option>`;

    const isManual = sel.value === "__new__";
    if ($("acl-manual-fields")) $("acl-manual-fields").hidden = !isManual;
  }

  $("acl-existing-contact")?.addEventListener("change", () => {
    if ($("acl-manual-fields")) $("acl-manual-fields").hidden = $("acl-existing-contact").value !== "__new__";
  });

  $("btn-acl-add-user-toggle")?.addEventListener("click", () => {
    const f = $("acl-add-user-form");
    if (!f) return;
    f.hidden = !f.hidden;
    if (!f.hidden) populateAclRelatedContactsDropdown();
  });
  $("btn-acl-new-cancel")?.addEventListener("click", () => {
    if ($("acl-add-user-form")) $("acl-add-user-form").hidden = true;
  });
  $("btn-acl-new-save")?.addEventListener("click", async () => {
    const pid = $("prj-id")?.value?.trim();
    const proc = mod.processes.find((p) => p.id === pid);
    const selectedVal = $("acl-existing-contact")?.value || "__new__";
    const canFin = $("acl-new-fin")?.value === "true";
    if (!pid) { await window.erpAlert("Guarde primeiro o Processo antes de adicionar utilizadores."); return; }

    const btn = $("btn-acl-new-save");
    btn.disabled = true;
    try {
      let contactId = null;
      let entityRole = "cliente";
      let displayLabel = "";

      if (selectedVal !== "__new__") {
        contactId = selectedVal;
        const opt = $("acl-existing-contact")?.selectedOptions?.[0];
        entityRole = opt?.dataset?.role || "cliente";
        displayLabel = opt?.textContent || "Contacto";
      } else {
        const clientId = proc?.client_id || mod.clients.find((c) => String(c.name || "").trim().toLowerCase() === String($("prj-client-name")?.value || "").trim().toLowerCase())?.id;
        const name = ($("acl-new-name")?.value || "").trim();
        const email = ($("acl-new-email")?.value || "").trim().toLowerCase();
        const jobRole = ($("acl-new-role")?.value || "").trim() || "Utilizador Portal";
        if (!clientId) { await window.erpAlert("Associe primeiro um Cliente ao Processo."); return; }
        if (!name || !email || !email.includes("@")) { await window.erpAlert("Indique um nome e email válido."); return; }

        let { data: existing } = await supabase.from("contacts").select("id").eq("client_id", clientId).ilike("email", email).maybeSingle();
        contactId = existing?.id;
        if (!contactId) {
          const { data: created, error: cErr } = await supabase.from("contacts").insert({
            client_id: clientId,
            full_name: name,
            email,
            job_role: jobRole
          }).select("id").single();
          if (cErr) throw cErr;
          contactId = created.id;
        }
        displayLabel = `${name} (${email})`;
      }

      const { error: gErr } = await supabase.from("portal_access_grants").upsert({
        process_id: pid,
        contact_id: contactId,
        entity_role: entityRole,
        can_access: true,
        can_view_financials: canFin,
        granted_by: coreState.employee?.id || null
      }, { onConflict: "process_id,contact_id" });
      if (gErr) throw gErr;

      if ($("acl-new-name")) $("acl-new-name").value = "";
      if ($("acl-new-email")) $("acl-new-email").value = "";
      if ($("acl-new-role")) $("acl-new-role").value = "";
      $("acl-add-user-form").hidden = true;
      await loadCrmData();
      renderPortalAclPanel();
      await window.erpAlert(`✓ ${displayLabel} autorizado(a) no Portal do Cliente!`);
    } catch (err) {
      await window.erpAlert("Erro ao adicionar utilizador: " + (err.message || err));
    } finally {
      btn.disabled = false;
    }
  });

  $("btn-acl-refresh")?.addEventListener("click", renderPortalAclPanel);
  $("btn-acl-save")?.addEventListener("click", async () => {
    const pid = $("prj-id")?.value?.trim();
    if (!pid) { alert("Guarde primeiro o Processo antes de gravar as permissões do Portal."); return; }
    const rows = Array.from(document.querySelectorAll("#prj-portal-acl-tbody tr[data-acl-contact]"))
      .filter((tr) => tr.dataset.aclContact)
      .map((tr) => ({
        process_id: pid,
        contact_id: tr.dataset.aclContact,
        entity_role: tr.dataset.aclRole || "cliente",
        can_access: tr.querySelector(".acl-access-cb")?.checked ?? true,
        can_view_financials: tr.querySelector(".acl-fin-sel")?.value === "true",
        granted_by: coreState.employee?.id || null
      }));
    if (!rows.length) { alert("Nenhum contacto registado encontrado nesta lista para guardar."); return; }
    const { error } = await supabase.from("portal_access_grants").upsert(rows, { onConflict: "process_id,contact_id" });
    if (error) { alert("Erro ao guardar acessos: " + error.message); return; }
    await loadCrmData();
    renderPortalAclPanel();
    alert(`✓ ${rows.length} acesso(s) ao Portal guardados com sucesso!`);
  });

  // Helper: Modal tab switchers for Entidade & Processo
  function switchCliTab(tab) {
    ["detalhes", "processos", "contactos"].forEach((t) => {
      const el = $(`cli-tab-${t}`);
      if (el) el.hidden = t !== tab;
    });
    document.querySelectorAll("[data-cli-tab]").forEach((b) => {
      const a = b.dataset.cliTab === tab;
      b.classList.toggle("active", a);
      b.setAttribute("aria-selected", String(a));
    });
  }
  document.querySelectorAll("[data-cli-tab]").forEach((b) => b.addEventListener("click", () => switchCliTab(b.dataset.cliTab)));

  function switchPrjTab(tab) {
    ["detalhes", "medicoes", "vistorias", "orcamentos", "propostas"].forEach((t) => {
      const el = $(`prj-tab-${t}`);
      if (el) el.hidden = t !== tab;
    });
    document.querySelectorAll("[data-prj-tab]").forEach((b) => {
      const a = b.dataset.prjTab === tab;
      b.classList.toggle("active", a);
      b.setAttribute("aria-selected", String(a));
    });
    if ((tab === "medicoes" || tab === "vistorias") && $("prj-id")?.value) {
      loadProcessExtraTabs($("prj-id").value);
    }
  }
  document.querySelectorAll("[data-prj-tab]").forEach((b) => b.addEventListener("click", () => switchPrjTab(b.dataset.prjTab)));

  // Sub-tabs inside Plantas & Medições
  document.querySelectorAll("[data-med-sub]").forEach((b) => {
    b.addEventListener("click", () => {
      const sub = b.dataset.medSub;
      document.querySelectorAll("[data-med-sub]").forEach((x) => {
        x.className = x.dataset.medSub === sub ? "btn-dark" : "btn-secondary";
      });
      ["boq", "prop", "pdf"].forEach((s) => {
        const el = $(`med-panel-${s}`);
        if (el) el.hidden = s !== sub;
      });
    });
  });

  async function loadProcessExtraTabs(processId) {
    if (!processId) return;
    const [boqRes, medRes, docRes, vistRes] = await Promise.all([
      supabase.from("boq_items").select("id,article_ref,description,unit,quantity,unit_price,total_price").eq("process_id", processId).order("created_at"),
      supabase.from("measurements").select("id,structural_element,description,area_m2,perimeter_ml,volume_m3").eq("process_id", processId).order("created_at"),
      supabase.from("documents").select("id,file_name,drive_web_view_url,created_at").eq("entity_type", "process").eq("entity_id", processId).order("created_at", { ascending: false }),
      supabase.from("site_inspections").select("id,inspection_date,inspector_name,findings,recommendations").eq("process_id", processId).order("inspection_date", { ascending: false })
    ]);

    const boqs = boqRes.data || [];
    $("prj-boq-tbody").innerHTML = boqs.map((b) => `<tr>
      <th>${esc(b.article_ref || "—")}</th>
      <td style="white-space:normal;max-width:340px;">${esc(b.description)}</td>
      <td>${esc(b.unit)}</td>
      <td>${Number(b.quantity || 0)}</td>
      <td>${fmtEur(b.unit_price)}</td>
      <td><strong>${fmtEur(b.total_price)}</strong></td>
      <td><button type="button" class="icon-action icon-del" data-del-boq="${b.id}" title="Apagar"><span class="material-symbols-outlined">delete</span></button></td>
    </tr>`).join("") || `<tr><td colspan="7" class="muted" style="text-align:center;padding:16px;">Nenhum mapa de quantidades carregado. Clique em Importar CSV ou + Adicionar Artigo.</td></tr>`;

    const meds = medRes.data || [];
    $("prj-med-tbody").innerHTML = meds.map((m) => `<tr>
      <th>${esc(m.structural_element || "—")}</th>
      <td>${esc(m.description || "—")}</td>
      <td>${Number(m.area_m2 || 0)}</td>
      <td>${Number(m.perimeter_ml || 0)}</td>
      <td>${Number(m.volume_m3 || 0)}</td>
    </tr>`).join("") || `<tr><td colspan="5" class="muted" style="text-align:center;padding:16px;">Sem medições registadas.</td></tr>`;

    const docs = docRes.data || [];
    $("prj-docs-list").innerHTML = docs.map((d) => `
      <div class="alloc-row">
        <span>📄 <strong>${esc(d.file_name)}</strong> <small class="muted">(${fmtDate(d.created_at)})</small></span>
        ${d.drive_web_view_url ? `<a href="${esc(d.drive_web_view_url)}" target="_blank" rel="noopener" class="pipe-pc-pill">Abrir no Drive</a>` : ""}
      </div>
    `).join("") || `<p class="muted" style="font-size:12px;">Sem plantas/PDFs carregados ainda.</p>`;

    const vists = vistRes.data || [];
    if ($("prj-badge-vist")) {
      $("prj-badge-vist").textContent = String(vists.length);
      $("prj-badge-vist").hidden = vists.length === 0;
    }
    $("prj-vist-list").innerHTML = vists.map((v) => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
          <strong>${fmtDate(v.inspection_date)}</strong>
          <span class="muted">${esc(v.inspector_name || "Técnico")}</span>
        </div>
        <div style="font-size:0.86rem;">${esc(v.findings)}</div>
        ${v.recommendations ? `<div class="muted" style="font-size:0.8rem;margin-top:4px;">💡 ${esc(v.recommendations)}</div>` : ""}
      </div>
    `).join("") || `<div class="card" style="text-align:center;padding:28px;"><div style="font-size:28px;margin-bottom:6px;">📭</div><strong>Nenhuma Vistoria Encontrada</strong><p class="muted" style="margin:4px 0 0;font-size:12px;">Clique em "+ Nova Vistoria" para iniciar o registo deste processo.</p></div>`;
  }

  // BOQ add / delete / CSV import
  $("btn-boq-add")?.addEventListener("click", () => { $("boq-add-row").hidden = false; });
  $("btn-boq-cancel-row")?.addEventListener("click", () => { $("boq-add-row").hidden = true; });
  $("btn-boq-save-row")?.addEventListener("click", async () => {
    const pid = $("prj-id")?.value?.trim();
    if (!pid) { alert("Guarde primeiro o Processo antes de adicionar artigos."); return; }
    const desc = $("boq-desc").value.trim();
    if (!desc) { alert("Indique a descrição do artigo."); return; }
    const { error } = await supabase.from("boq_items").insert({
      process_id: pid,
      article_ref: $("boq-art").value.trim() || null,
      description: desc,
      unit: $("boq-unit").value.trim() || "un",
      quantity: Number($("boq-qty").value || 0),
      unit_price: Number($("boq-price").value || 0),
      created_by: coreState.employee?.id || null
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("boq-art").value = ""; $("boq-desc").value = ""; $("boq-qty").value = "0"; $("boq-price").value = "0";
    $("boq-add-row").hidden = true;
    await loadProcessExtraTabs(pid);
  });

  $("prj-boq-tbody")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-del-boq]");
    if (!btn) return;
    await supabase.from("boq_items").delete().eq("id", btn.dataset.delBoq);
    await loadProcessExtraTabs($("prj-id").value);
  });

  $("boq-csv-file")?.addEventListener("change", async (e) => {
    const pid = $("prj-id")?.value?.trim();
    const file = e.target.files?.[0];
    if (!file) return;
    if (!pid) { alert("Guarde primeiro o Processo antes de importar o Mapa."); e.target.value = ""; return; }
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const sep = lines[i].includes(";") ? ";" : ",";
      const cols = lines[i].split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
      if (!cols[1] && !cols[0]) continue;
      rows.push({
        process_id: pid,
        article_ref: cols[0] || null,
        description: cols[1] || cols[0],
        unit: cols[2] || "un",
        quantity: parseFloat((cols[3] || "0").replace(",", ".")) || 0,
        unit_price: parseFloat((cols[4] || "0").replace(",", ".")) || 0,
        created_by: coreState.employee?.id || null
      });
    }
    if (rows.length) {
      const { error } = await supabase.from("boq_items").insert(rows);
      if (error) alert("Erro ao importar: " + error.message);
      else await loadProcessExtraTabs(pid);
    }
    e.target.value = "";
  });

  // Measurements add
  $("btn-med-add")?.addEventListener("click", () => { $("med-add-row").hidden = false; });
  $("btn-med-cancel-row")?.addEventListener("click", () => { $("med-add-row").hidden = true; });
  $("btn-med-save-row")?.addEventListener("click", async () => {
    const pid = $("prj-id")?.value?.trim();
    if (!pid) { alert("Guarde primeiro o Processo."); return; }
    const { error } = await supabase.from("measurements").insert({
      process_id: pid,
      measurement_kind: "proposal_summary",
      structural_element: $("med-elem").value.trim() || "Geral",
      description: $("med-desc").value.trim() || null,
      area_m2: Number($("med-m2").value || 0),
      perimeter_ml: Number($("med-ml").value || 0),
      created_by: coreState.employee?.id || null
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("med-elem").value = ""; $("med-desc").value = ""; $("med-m2").value = "0"; $("med-ml").value = "0";
    $("med-add-row").hidden = true;
    await loadProcessExtraTabs(pid);
  });

  // PDF upload to Google Drive via drive-vault
  $("prj-pdf-upload")?.addEventListener("change", async (e) => {
    const pid = $("prj-id")?.value?.trim();
    const file = e.target.files?.[0];
    if (!file) return;
    if (!pid) { alert("Guarde primeiro o Processo antes de carregar plantas."); e.target.value = ""; return; }
    const proc = mod.processes.find((p) => p.id === pid);
    const folderName = `${proc?.process_code || "PRJ"} - ${proc?.name || "Processo"}`.replace(/[\/\\:*?"<>|]/g, " ").trim();
    const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
    const { error } = await supabase.functions.invoke("drive-vault", {
      body: {
        action: "upload",
        root: "processes",
        subPath: [folderName, "Plantas"],
        fileName: file.name,
        mimeType: file.type || "application/pdf",
        fileBase64: b64,
        entityType: "process",
        entityId: pid,
        docCategory: "planta_pdf"
      }
    });
    if (error) alert("Erro no upload Drive: " + error.message);
    else await loadProcessExtraTabs(pid);
    e.target.value = "";
  });

  // Vistorias add
  $("btn-vist-add")?.addEventListener("click", () => {
    $("vist-date").value = new Date().toISOString().slice(0, 10);
    $("vist-inspector").value = coreState.employee?.full_name || "";
    $("vist-add-box").hidden = false;
  });
  $("btn-vist-cancel")?.addEventListener("click", () => { $("vist-add-box").hidden = true; });
  $("btn-vist-save")?.addEventListener("click", async () => {
    const pid = $("prj-id")?.value?.trim();
    if (!pid) { alert("Guarde primeiro o Processo."); return; }
    const findings = $("vist-findings").value.trim();
    if (!findings) { alert("Descreva as constatações da vistoria."); return; }
    let photoDocId = null;
    const croquisDataUrl = window.getVistoriaCroquisDataUrl?.();
    if (croquisDataUrl) {
      const proc = mod.processes.find((p) => p.id === pid);
      const folderName = `${proc?.process_code || "PRJ"} - ${proc?.name || "Processo"}`.replace(/[\/\\:*?"<>|]/g, " ").trim();
      const { data: upRes } = await supabase.functions.invoke("drive-vault", {
        body: {
          action: "upload",
          root: "processes",
          subPath: [folderName, "Vistorias"],
          fileName: `Croquis_${$("vist-date").value || new Date().toISOString().slice(0, 10)}_${Date.now().toString().slice(-4)}.png`,
          mimeType: "image/png",
          fileBase64: croquisDataUrl,
          entityType: "process",
          entityId: pid,
          docCategory: "vistoria_croquis"
        }
      });
      if (upRes?.document?.id) photoDocId = upRes.document.id;
    }
    const { error } = await supabase.from("site_inspections").insert({
      process_id: pid,
      inspection_date: $("vist-date").value || new Date().toISOString().slice(0, 10),
      inspector_name: $("vist-inspector").value.trim() || null,
      findings,
      recommendations: $("vist-recs").value.trim() || null,
      photo_doc_id: photoDocId,
      created_by: coreState.employee?.id || null
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("vist-findings").value = ""; $("vist-recs").value = "";
    window.resetVistoriaCroquis?.();
    $("vist-add-box").hidden = true;
    await loadProcessExtraTabs(pid);
  });

  function fillPayTermsSelect(selectedVal = "") {
    const el = $("nc-pay-terms");
    if (!el) return;
    el.innerHTML = `<option value="">-- Selecione a Condição Padrão --</option>` +
      mod.paymentTerms.map((pt) => `<option value="${esc(pt.short_label)}">${esc(pt.short_label)}</option>`).join("");
    if (selectedVal && !Array.from(el.options).some((o) => o.value === selectedVal)) {
      el.innerHTML += `<option value="${esc(selectedVal)}">${esc(selectedVal)}</option>`;
    }
    el.value = selectedVal || "";
  }

  const MARKET_DATA = {
    Portugal: ["Aveiro", "Beja", "Braga", "Bragança", "Castelo Branco", "Coimbra", "Évora", "Faro", "Guarda", "Leiria", "Lisboa", "Portalegre", "Porto", "Santarém", "Setúbal", "Viana do Castelo", "Vila Real", "Viseu", "Açores", "Madeira"],
    Espanha: ["Andalucía", "Aragón", "Asturias", "Baleares", "Canarias", "Cantabria", "Castilla y León", "Castilla-La Mancha", "Cataluña", "Comunidad Valenciana", "Extremadura", "Galicia", "Madrid", "Murcia", "Navarra", "País Vasco", "La Rioja"],
    "França": ["Auvergne-Rhône-Alpes", "Bourgogne-Franche-Comté", "Bretagne", "Centre-Val de Loire", "Corse", "Grand Est", "Hauts-de-France", "Île-de-France", "Normandie", "Nouvelle-Aquitaine", "Occitanie", "Pays de la Loire", "Provence-Alpes-Côte d'Azur"]
  };

  function fillCountrySelect(selectedCountry = "Portugal") {
    const el = $("prj-country");
    if (!el) return;
    const countries = Object.keys(MARKET_DATA);
    const val = String(selectedCountry || "").trim();
    if (val && !countries.includes(val)) countries.push(val);
    el.innerHTML = `<option value="">-- Selecione o País --</option>` +
      countries.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    el.value = val;
  }

  function fillDistrictSelect(country, selectedDistrict = "") {
    const el = $("prj-district");
    if (!el) return;
    const regions = [...(MARKET_DATA[country] || [])];
    const val = String(selectedDistrict || "").trim();
    if (val && !regions.includes(val)) regions.push(val);
    if (!country && !val) {
      el.innerHTML = `<option value="">-- Selecione o País Primeiro --</option>`;
      el.value = "";
      return;
    }
    el.innerHTML = `<option value="">-- Selecione o Distrito --</option>` +
      regions.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join("");
    el.value = val;
  }

  $("prj-country")?.addEventListener("change", () => {
    fillDistrictSelect($("prj-country").value, "");
  });

  function fillZoneSelect(selectedId = "") {
    const el = $("prj-zone");
    if (!el) return;
    el.innerHTML = `<option value="">-- Selecione a Zona --</option>` +
      mod.zones.map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join("");
    el.value = selectedId || "";
  }

  // Create / Edit / Delete client modal (EXACT GAS 1-TO-1)
  const dlgClient = $("dlg-new-client");
  $("btn-new-client")?.addEventListener("click", () => {
    $("dlg-nc-title").textContent = "Nova Entidade";
    $("form-new-client").reset();
    $("nc-id").value = "";
    document.querySelectorAll(".nc-cat-cb").forEach((cb) => { cb.checked = false; });
    fillPayTermsSelect("");
    $("nc-badge-proc").hidden = true;
    $("nc-badge-cont").hidden = true;
    $("nc-assoc-proc-tbody").innerHTML = `<tr><td colspan="4" class="muted">Nenhum processo associado.</td></tr>`;
    $("nc-assoc-cont-tbody").innerHTML = `<tr><td colspan="4" class="muted">Nenhum contacto associado.</td></tr>`;
    switchCliTab("detalhes");
    dlgClient.showModal();
  });
  dlgClient?.addEventListener("close", () => { dlgClient.returnValue = ""; });
  $("form-new-client")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("nc-id").value.trim();
    const cats = Array.from(document.querySelectorAll(".nc-cat-cb:checked")).map((cb) => cb.value);
    const ratingVal = Number($("nc-rating").value || 0) || null;
    const payload = {
      name: $("nc-name").value.trim(),
      client_class: $("nc-class").value || null,
      rating: ratingVal,
      internal_number: $("nc-internal").value ? Number($("nc-internal").value) : null,
      categories: cats,
      nif: $("nc-nif").value.trim() || null,
      phone: $("nc-phone").value.trim() || null,
      billing_close_day: $("nc-close-day").value ? Number($("nc-close-day").value) : null,
      payment_due_days: $("nc-due-days").value ? Number($("nc-due-days").value) : null,
      default_payment_terms: $("nc-pay-terms").value || null,
      address: $("nc-address").value.trim() || null,
      postal_code: $("nc-postal").value.trim() || null,
      city: $("nc-city").value.trim() || null,
      email: $("nc-email").value.trim() || null,
      linkedin_url: $("nc-linkedin").value.trim() || null
    };
    const { error } = editId
      ? await supabase.from("clients").update(payload).eq("id", editId)
      : await supabase.from("clients").insert([{ client_code: `CLI-${Date.now().toString().slice(-6)}`, ...payload }]);
    if (error) { alert("Erro ao guardar entidade: " + error.message); return; }
    const savedName = payload.name;
    e.target.reset();
    dlgClient.close();
    await loadCrmData();
    if (mod.quickEntTarget && $(mod.quickEntTarget)) {
      const targetEl = $(mod.quickEntTarget);
      targetEl.value = savedName;
      if (targetEl.dataset.entPair) refreshPairedContactDatalist(savedName, targetEl.dataset.entPair);
      mod.quickEntTarget = null;
      renderPortalAclPanel();
    }
  });

  // Edit/Delete client, contact, process + Confirm receipt of a transport guide
  document.addEventListener("click", async (e) => {
    const editCli = e.target.closest("[data-edit-client]");
    if (editCli) {
      const c = mod.clients.find((x) => x.id === editCli.dataset.editClient);
      if (!c) return;
      $("dlg-nc-title").textContent = `Editar Entidade (${c.internal_number ?? c.client_code})`;
      $("nc-id").value = c.id;
      $("nc-name").value = c.name || "";
      $("nc-class").value = c.client_class || "";
      $("nc-rating").value = c.rating != null ? String(Math.round(Number(c.rating))) : "0";
      $("nc-internal").value = c.internal_number ?? "";
      $("nc-nif").value = c.nif || "";
      $("nc-phone").value = c.phone || "";
      $("nc-close-day").value = c.billing_close_day ?? "";
      $("nc-due-days").value = c.payment_due_days ?? "";
      fillPayTermsSelect(c.default_payment_terms || "");
      $("nc-address").value = c.address || "";
      $("nc-postal").value = c.postal_code || "";
      $("nc-city").value = c.city || "";
      $("nc-email").value = c.email || "";
      $("nc-linkedin").value = c.linkedin_url || "";
      const catSet = new Set((c.categories || []).map((x) => normKey(x)));
      document.querySelectorAll(".nc-cat-cb").forEach((cb) => {
        cb.checked = catSet.has(normKey(cb.value));
      });

      const assocProcs = mod.processes.filter((p) => p.client_id === c.id);
      const assocConts = mod.contacts.filter((cn) => cn.client_id === c.id);
      $("nc-badge-proc").textContent = String(assocProcs.length);
      $("nc-badge-proc").hidden = assocProcs.length === 0;
      $("nc-badge-cont").textContent = String(assocConts.length);
      $("nc-badge-cont").hidden = assocConts.length === 0;
      $("nc-assoc-proc-tbody").innerHTML = assocProcs.map((p) => `<tr>
        <th>${esc(p.name)} <small class="muted">(${esc(p.process_code)})</small></th>
        <td>${esc(p.city || "—")}</td>
        <td><span class="badge badge-neutral">${esc(p.priority)}</span></td>
        <td>${esc(p.phase)}</td>
      </tr>`).join("") || `<tr><td colspan="4" class="muted">Nenhum processo associado.</td></tr>`;
      $("nc-assoc-cont-tbody").innerHTML = assocConts.map((cn) => `<tr>
        <th>${esc(cn.full_name)}</th>
        <td>${esc(cn.job_role || "—")}</td>
        <td>${esc(cn.phone || "—")}</td>
        <td>${esc(cn.email || "—")}</td>
      </tr>`).join("") || `<tr><td colspan="4" class="muted">Nenhum contacto associado.</td></tr>`;

      switchCliTab("detalhes");
      dlgClient.showModal();
      return;
    }

    const delCli = e.target.closest("[data-del-client]");
    if (delCli) {
      const c = mod.clients.find((x) => x.id === delCli.dataset.delClient);
      if (!c || !(await window.erpConfirm(`Apagar a entidade "${c.name}"?`))) return;
      const { error } = await supabase.from("clients").delete().eq("id", c.id);
      if (error) { alert("Não foi possível apagar (pode ter processos ou obras associadas): " + error.message); return; }
      await loadCrmData();
      return;
    }

    const editCnt = e.target.closest("[data-edit-contact]");
    if (editCnt) {
      const c = mod.contacts.find((x) => x.id === editCnt.dataset.editContact);
      if (!c) return;
      fillClientSelect("cnt-client", c.client_id);
      fillRoleSelect("cnt-role", c.job_role || "");
      $("dlg-cnt-title").textContent = "Editar Contacto";
      $("cnt-id").value = c.id;
      $("cnt-salutation").value = c.salutation || "";
      $("cnt-name").value = c.full_name || "";
      $("cnt-phone").value = c.phone || "";
      $("cnt-email").value = c.email || "";
      $("cnt-linkedin").value = c.linkedin_url || "";
      $("cnt-rating").value = c.rating != null ? String(Math.round(Number(c.rating))) : "0";
      $("dlg-contact").showModal();
      return;
    }

    const delCnt = e.target.closest("[data-del-contact]");
    if (delCnt) {
      const c = mod.contacts.find((x) => x.id === delCnt.dataset.delContact);
      if (!c || !(await window.erpConfirm(`Apagar o contacto "${c.full_name}"?`))) return;
      const { error } = await supabase.from("contacts").delete().eq("id", c.id);
      if (error) { alert("Erro ao apagar contacto: " + error.message); return; }
      await loadCrmData();
      return;
    }

    const editPrj = e.target.closest("[data-edit-process]");
    if (editPrj) {
      const p = mod.processes.find((x) => x.id === editPrj.dataset.editProcess);
      if (!p) return;
      fillZoneSelect(p.zone_id);
      const prjCountry = p.country || "Portugal";
      fillCountrySelect(prjCountry);
      fillDistrictSelect(prjCountry, p.district || "");
      $("dlg-prj-title").textContent = `Editar Processo (${p.process_code})`;
      $("prj-id").value = p.id;
      $("prj-name").value = p.name || "";
      $("prj-city").value = p.city || "";
      $("prj-address").value = p.address || "";
      if ($("prj-lat")) $("prj-lat").value = p.latitude != null ? String(p.latitude) : "";
      if ($("prj-lng")) $("prj-lng").value = p.longitude != null ? String(p.longitude) : "";
      if ($("prj-maps-url")) $("prj-maps-url").value = p.maps_url || "";
      $("prj-phase").value = p.phase || "em_projeto";
      $("prj-priority").value = p.priority || "P2";
      $("prj-urgent").checked = Boolean(p.is_urgent);
      $("prj-suspended").checked = Boolean(p.is_suspended);
      $("prj-source").value = p.source || "";
      $("prj-promoter").value = p.promoter_name || "";
      $("prj-promoter-c").value = p.promoter_contact || "";
      $("prj-arch").value = p.architecture_firm || "";
      $("prj-arch-c").value = p.architect_name || "";
      $("prj-eng").value = p.engineering_firm || "";
      $("prj-eng-c").value = p.engineer_name || "";
      $("prj-sup").value = p.supervision_firm || "";
      $("prj-sup-c").value = p.supervisor_name || "";
      $("prj-notes").value = p.notes || "";

      const primaryCnt = mod.contacts.find((c) => c.id === p.primary_contact_id);
      const siteMgrCnt = mod.contacts.find((c) => c.id === p.site_manager_contact_id);
      const isPart = !p.client_id && Boolean(primaryCnt) && !p.promoter_name && !p.architecture_firm;
      $("prj-is-particular").checked = isPart;
      $("prj-particular-contact").value = isPart ? (primaryCnt?.full_name || "") : "";
      $("prj-is-adjudicada").checked = Boolean(p.client_id);
      $("prj-client-name").value = p.clients?.name || "";
      $("prj-dir").value = !isPart ? (primaryCnt?.full_name || "") : "";
      $("prj-enc").value = siteMgrCnt?.full_name || "";
      syncProcessToggles();
      document.querySelectorAll("[data-ent-pair]").forEach((inp) => refreshPairedContactDatalist(inp.value, inp.dataset.entPair));

      const assocOrcs = mod.quotes.filter((q) => q.process_id === p.id);
      const assocProps = mod.proposals.filter((pr) => pr.process_id === p.id);
      $("prj-badge-orc").textContent = String(assocOrcs.length);
      $("prj-badge-orc").hidden = assocOrcs.length === 0;
      $("prj-badge-prop").textContent = String(assocProps.length);
      $("prj-badge-prop").hidden = assocProps.length === 0;
      $("prj-assoc-orc-tbody").innerHTML = renderProcessQuotesRows(assocOrcs, p.id);
      $("prj-assoc-prop-tbody").innerHTML = renderProcessProposalsRows(assocProps, p.id);

      renderPortalAclPanel();
      switchPrjTab("detalhes");
      $("dlg-process").showModal();
      return;
    }

    const delPrj = e.target.closest("[data-del-process]");
    if (delPrj) {
      const p = mod.processes.find((x) => x.id === delPrj.dataset.delProcess);
      if (!p || !(await window.erpConfirm(`Apagar o processo "${p.name}"?`))) return;
      const { error } = await supabase.from("processes").delete().eq("id", p.id);
      if (error) { alert("Não foi possível apagar (pode ter orçamentos/propostas associadas): " + error.message); return; }
      await loadCrmData();
      return;
    }

    const gBtn = e.target.closest("[data-confirm-guide]");
    if (!gBtn) return;
    const gid = gBtn.dataset.confirmGuide;
    const { error } = await supabase.from("transport_guides").update({
      status: "recebido",
      received_by_name: coreState.employee?.full_name || "Admin",
      received_at: new Date().toISOString()
    }).eq("id", gid);
    if (error) { alert("Erro ao confirmar guia: " + error.message); return; }
    await supabase.from("stock_movements").update({ is_confirmed: true }).eq("guide_id", gid);
    await loadCrmData();
  });

  function fillClientSelect(selectId, selectedId = "") {
    const el = $(selectId);
    if (!el) return;
    el.innerHTML = `<option value="">— Selecionar Empresa —</option>` +
      mod.clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
    el.value = selectedId || "";
  }

  function fillRoleSelect(selectId, selectedValue) {
    const el = $(selectId);
    if (!el) return;
    const names = mod.jobTitles.map((j) => j.name).filter(Boolean);
    const val = String(selectedValue || "").trim();
    if (val && !names.includes(val)) names.push(val);
    el.innerHTML = `<option value="">— Selecionar Cargo —</option>` +
      names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
    el.value = val;
  }

  $("btn-new-contact")?.addEventListener("click", () => {
    $("dlg-cnt-title").textContent = "Adicionar Novo Contacto";
    $("form-contact").reset();
    $("cnt-id").value = "";
    fillClientSelect("cnt-client");
    fillRoleSelect("cnt-role", "");
    $("dlg-contact").showModal();
  });
  $("dlg-contact")?.addEventListener("close", () => { $("dlg-contact").returnValue = ""; });
  $("form-contact")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("cnt-id").value.trim();
    const ratingVal = Number($("cnt-rating").value || 0) || null;
    const payload = {
      salutation: $("cnt-salutation").value || null,
      full_name: $("cnt-name").value.trim(),
      client_id: $("cnt-client").value || null,
      job_role: $("cnt-role").value.trim() || null,
      phone: $("cnt-phone").value.trim() || null,
      email: $("cnt-email").value.trim() || null,
      linkedin_url: $("cnt-linkedin").value.trim() || null,
      rating: ratingVal
    };
    const { data: savedRow, error } = editId
      ? await supabase.from("contacts").update(payload).eq("id", editId).select("id,full_name,job_role,email,phone,client_id,clients(name)").single()
      : await supabase.from("contacts").insert([{ contact_code: `CNT-${Date.now().toString().slice(-6)}`, ...payload }]).select("id,full_name,job_role,email,phone,client_id,clients(name)").single();
    if (error) { alert("Erro ao guardar contacto: " + error.message); return; }
    const savedContactName = payload.full_name;
    const targetId = mod.quickCntTarget;
    $("dlg-contact").close();
    await loadCrmData();
    if (targetId && $(targetId)) {
      if ($(targetId).tagName !== "SELECT") {
        $(targetId).value = savedContactName;
      }
      mod.quickCntTarget = null;
      renderPortalAclPanel();
    }
    window.dispatchEvent(new CustomEvent("erp:contact-saved", { detail: { contact: savedRow, targetId } }));
  });

  $("btn-new-process")?.addEventListener("click", () => {
    $("dlg-prj-title").textContent = "Criar Novo Processo";
    $("form-process").reset();
    $("prj-id").value = "";
    if ($("prj-lat")) $("prj-lat").value = "";
    if ($("prj-lng")) $("prj-lng").value = "";
    if ($("prj-maps-url")) $("prj-maps-url").value = "";
    fillZoneSelect("");
    fillCountrySelect("Portugal");
    fillDistrictSelect("Portugal", "");
    $("prj-is-particular").checked = false;
    $("prj-is-adjudicada").checked = false;
    syncProcessToggles();
    document.querySelectorAll("[data-ent-pair]").forEach((inp) => refreshPairedContactDatalist("", inp.dataset.entPair));
    $("prj-badge-orc").hidden = true;
    $("prj-badge-prop").hidden = true;
    $("prj-assoc-orc-tbody").innerHTML = `<tr><td colspan="4" class="muted">Sem orçamentos associados.</td></tr>`;
    $("prj-assoc-prop-tbody").innerHTML = `<tr><td colspan="4" class="muted">Sem propostas associadas.</td></tr>`;
    renderPortalAclPanel();
    switchPrjTab("detalhes");
    $("dlg-process").showModal();
  });
  $("dlg-process")?.addEventListener("close", () => { $("dlg-process").returnValue = ""; });
  $("form-process")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("prj-id").value.trim();
    const isPart = Boolean($("prj-is-particular")?.checked);
    const isAdj = Boolean($("prj-is-adjudicada")?.checked);
    const empCli = isAdj && !isPart
      ? mod.clients.find((c) => normKey(c.name) === normKey($("prj-client-name")?.value))
      : null;
    const primaryCntName = isPart ? $("prj-particular-contact")?.value : (isAdj ? $("prj-dir")?.value : "");
    const primaryCnt = mod.contacts.find((c) => normKey(c.full_name) === normKey(primaryCntName));
    const siteMgrCnt = isAdj && !isPart
      ? mod.contacts.find((c) => normKey(c.full_name) === normKey($("prj-enc")?.value))
      : null;

    const payload = {
      name: $("prj-name").value.trim(),
      client_id: empCli?.id || null,
      primary_contact_id: primaryCnt?.id || null,
      site_manager_contact_id: siteMgrCnt?.id || null,
      country: $("prj-country").value.trim() || "Portugal",
      zone_id: $("prj-zone").value || null,
      district: $("prj-district").value.trim() || null,
      city: $("prj-city").value.trim() || null,
      address: $("prj-address").value.trim() || null,
      latitude: $("prj-lat")?.value ? Number($("prj-lat").value) : null,
      longitude: $("prj-lng")?.value ? Number($("prj-lng").value) : null,
      maps_url: $("prj-maps-url")?.value || null,
      phase: $("prj-phase").value,
      priority: $("prj-priority").value,
      is_urgent: $("prj-urgent").checked,
      is_suspended: $("prj-suspended").checked,
      source: $("prj-source").value || null,
      promoter_name: isPart ? (primaryCntName || null) : ($("prj-promoter").value.trim() || null),
      promoter_contact: isPart ? null : ($("prj-promoter-c").value.trim() || null),
      architecture_firm: isPart ? null : ($("prj-arch").value.trim() || null),
      architect_name: isPart ? null : ($("prj-arch-c").value.trim() || null),
      engineering_firm: isPart ? null : ($("prj-eng").value.trim() || null),
      engineer_name: isPart ? null : ($("prj-eng-c").value.trim() || null),
      supervision_firm: isPart ? null : ($("prj-sup").value.trim() || null),
      supervisor_name: isPart ? null : ($("prj-sup-c").value.trim() || null),
      notes: $("prj-notes").value.trim() || null
    };
    const newCode = `PRJ-${Date.now().toString().slice(-5)}`;
    const { data: insertedRow, error } = editId
      ? await supabase.from("processes").update(payload).eq("id", editId).select("id,process_code").single()
      : await supabase.from("processes").insert([{ process_code: newCode, kanban_status: "Não Iniciadas", ...payload }]).select("id,process_code").single();
    if (error) { alert("Erro ao guardar processo: " + error.message); return; }

    // On new Process: auto-create Google Drive Process folder via drive-vault Edge Function
    if (!editId && insertedRow?.id) {
      const folderName = `${insertedRow.process_code} - ${payload.name}`.replace(/[\/\\:*?"<>|]/g, " ").trim();
      supabase.functions.invoke("drive-vault", {
        body: { action: "ensure_folder", root: "processes", subPath: [folderName] }
      }).then(({ data: fRes }) => {
        if (fRes?.folder?.id) {
          supabase.from("processes").update({
            drive_folder_id: fRes.folder.id,
            drive_folder_url: fRes.folder.webViewLink || `https://drive.google.com/drive/folders/${fRes.folder.id}`
          }).eq("id", insertedRow.id).then(() => {});
        }
      }).catch(() => {});
    }

    $("dlg-process").close();
    await (coreState.refreshAll ? coreState.refreshAll() : loadCrmData());
  });

  // Launch Technical Quote Builder & Commercial Proposal Builder from Process modal
  $("btn-open-new-quote")?.addEventListener("click", () => {
    const pid = $("prj-id")?.value?.trim();
    if (!pid) { alert("Guarde primeiro o Processo antes de criar um Orçamento."); return; }
    const p = mod.processes.find((x) => x.id === pid);
    window.openQuoteBuilder?.({ processId: pid, processName: p?.name || $("prj-name").value, clientId: p?.client_id || null, city: p?.city || "" });
  });

  $("btn-open-new-proposal")?.addEventListener("click", () => {
    const pid = $("prj-id")?.value?.trim();
    if (!pid) { alert("Guarde primeiro o Processo antes de criar uma Proposta."); return; }
    const p = mod.processes.find((x) => x.id === pid);
    window.openProposalBuilder?.({ processId: pid, processName: p?.name || $("prj-name").value, clientId: p?.client_id || null, city: p?.city || "" });
  });

  function renderProcessQuotesRows(assocOrcs, pid) {
    if (!assocOrcs.length) {
      return `<tr><td colspan="7" class="muted" style="text-align:center;padding:18px;">Nenhum orçamento criado. Clique em "+ Novo Orçamento".</td></tr>`;
    }
    const statusMap = {
      aprovado_tecnico:   { label: "Aprovado (Técnico)", bg: "#28a745", color: "#fff" },
      pendente_aprovacao: { label: "Pendente Aprovação", bg: "#ffc107", color: "#1f2937" },
      em_estudo:          { label: "Em Estudo",          bg: "#0ea5e9", color: "#fff" },
      em_revisao:         { label: "Em Revisão",         bg: "#f97316", color: "#fff" },
      rascunho:           { label: "Rascunho",           bg: "#6c757d", color: "#fff" },
      arquivado:          { label: "Arquivado",          bg: "#94a3b8", color: "#fff" }
    };
    return assocOrcs.map((q) => {
      const st = statusMap[q.status] || { label: q.status || "Rascunho", bg: "#6c757d", color: "#fff" };
      const dateRaw = q.created_at || q.updated_at;
      const dateStr = dateRaw ? new Date(dateRaw).toLocaleDateString("pt-PT") : "—";
      const author = q.employees?.full_name || "Comercial / Técnico";
      const wtName = q.work_types?.name || "N/D";
      const qName = (q.quote_name || "").trim();
      const nameHtml = qName
        ? `<button type="button" data-rename-quote="${q.id}" style="background:none;border:0;padding:0;font-weight:600;color:#1e293b;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" title="Clique para alterar o nome">${esc(qName)} <span class="material-symbols-outlined" style="font-size:14px;color:#94a3b8;">edit</span></button>`
        : `<button type="button" data-rename-quote="${q.id}" style="background:#f8fafc;border:1px dashed #cbd5e1;color:#64748b;border-radius:4px;padding:3px 8px;font-size:11px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" title="Definir nome/identificação (ex: Villa 1)"><span class="material-symbols-outlined" style="font-size:13px;">label</span> + Nome</button>`;
      const genPropBtn = q.status === "aprovado_tecnico"
        ? `<button type="button" class="btn-secondary" style="padding:4px 7px;color:#15803d;" data-quote-to-prop="${q.id}" title="Gerar Proposta Comercial"><span class="material-symbols-outlined" style="font-size:16px;vertical-align:middle;">add_shopping_cart</span></button>`
        : "";
      return `<tr>
        <td><strong style="color:#0056b3;">${esc(q.quote_code)}</strong></td>
        <td>${nameHtml}</td>
        <td><span style="background:#eef2f5;padding:3px 8px;border-radius:4px;font-size:11px;font-weight:700;color:#475569;">${esc(wtName)}</span></td>
        <td style="white-space:nowrap;">${dateStr}</td>
        <td>${esc(author)}</td>
        <td><span class="badge" style="background:${st.bg};color:${st.color};padding:4px 10px;border-radius:12px;font-weight:700;font-size:11px;white-space:nowrap;">${st.label}</span></td>
        <td style="text-align:right;white-space:nowrap;">
          <div style="display:inline-flex;gap:4px;align-items:center;">
            ${genPropBtn}
            <button type="button" class="btn-secondary" style="padding:4px 7px;" data-dup-quote="${q.id}" title="Duplicar Orçamento"><span class="material-symbols-outlined" style="font-size:16px;vertical-align:middle;">content_copy</span></button>
            <button type="button" class="btn-secondary" style="padding:4px 7px;" data-open-quote="${q.id}" title="Editar Orçamento"><span class="material-symbols-outlined" style="font-size:16px;vertical-align:middle;">edit</span></button>
            <a class="btn-secondary" style="padding:4px 7px;text-decoration:none;display:inline-flex;align-items:center;" href="?openQuote=${q.id}&processId=${pid}" target="_blank" rel="noopener" title="Abrir em nova janela"><span class="material-symbols-outlined" style="font-size:16px;">open_in_new</span></a>
            <button type="button" class="btn-secondary" style="padding:4px 7px;color:#dc3545;" data-del-quote="${q.id}" title="Apagar Orçamento"><span class="material-symbols-outlined" style="font-size:16px;vertical-align:middle;">delete</span></button>
          </div>
        </td>
      </tr>`;
    }).join("");
  }

  $("prj-assoc-orc-tbody")?.addEventListener("click", async (e) => {
    const pid = $("prj-id")?.value?.trim();
    const p = mod.processes.find((x) => x.id === pid);

    const openBtn = e.target.closest("[data-open-quote]");
    if (openBtn) {
      window.openQuoteBuilder?.({ processId: pid, quoteId: openBtn.dataset.openQuote, processName: p?.name || "", clientId: p?.client_id || null, city: p?.city || "" });
      return;
    }

    const propBtn = e.target.closest("[data-quote-to-prop]");
    if (propBtn) {
      window.openProposalBuilder?.({ processId: pid, quoteId: propBtn.dataset.quoteToProp, processName: p?.name || "", clientId: p?.client_id || null, city: p?.city || "" });
      return;
    }

    const renBtn = e.target.closest("[data-rename-quote]");
    if (renBtn) {
      const q = mod.quotes.find((x) => x.id === renBtn.dataset.renameQuote);
      if (!q) return;
      const newName = await window.erpPrompt(`Identificação / Nome para o orçamento ${q.quote_code} (ex: Villa 1, Lote B):`, q.quote_name || "", `Identificação do Orçamento`);
      if (newName === null) return;
      const { error } = await supabase.from("quotes").update({ quote_name: newName.trim() || null }).eq("id", q.id);
      if (error) { alert("Erro ao atualizar nome: " + error.message); return; }
      await loadCrmData();
      window.refreshActiveProcessModal?.();
      return;
    }

    const dupBtn = e.target.closest("[data-dup-quote]");
    if (dupBtn) {
      const qId = dupBtn.dataset.dupQuote;
      const [{ data: orig }, { data: origLines }] = await Promise.all([
        supabase.from("quotes").select("*").eq("id", qId).single(),
        supabase.from("quote_lines").select("*").eq("quote_id", qId).order("sort_order")
      ]);
      if (!orig) return;
      const sameProcQuotes = mod.quotes.filter((x) => x.process_id === orig.process_id);
      const nextRev = Math.max(Number(orig.revision_number || 1), ...sameProcQuotes.map((x) => Number(x.revision_number || 0))) + 1;
      const baseCode = String(orig.quote_code || "O-00000.00.A.1").replace(/\.\d+$/, "");
      const newCode = `${baseCode}.${nextRev}`;
      const { id: _id, created_at: _c, updated_at: _u, quote_code: _qc, ...rest } = orig;
      const { data: created, error } = await supabase
        .from("quotes")
        .insert({ ...rest, quote_code: newCode, revision_number: nextRev, status: "rascunho", author_id: coreState.employee?.id || orig.author_id })
        .select("id")
        .single();
      if (error) { alert("Erro ao duplicar orçamento: " + error.message); return; }
      if (origLines?.length) {
        const clonedLines = origLines.map(({ id: _lid, created_at: _lc, line_total_pvp: _lt, quote_id: _lqid, ...lRest }) => ({
          ...lRest,
          quote_id: created.id
        }));
        await supabase.from("quote_lines").insert(clonedLines);
      }
      await loadCrmData();
      window.refreshActiveProcessModal?.();
      return;
    }

    const delBtn = e.target.closest("[data-del-quote]");
    if (delBtn) {
      const q = mod.quotes.find((x) => x.id === delBtn.dataset.delQuote);
      if (!q || !(await window.erpConfirm(`Apagar o orçamento "${q.quote_code}"?`))) return;
      const { error } = await supabase.from("quotes").delete().eq("id", q.id);
      if (error) { alert("Não foi possível apagar o orçamento: " + error.message); return; }
      await loadCrmData();
      window.refreshActiveProcessModal?.();
    }
  });

  function renderProcessProposalsRows(assocProps, pid) {
    if (!assocProps.length) {
      return `<tr><td colspan="6" class="muted" style="text-align:center;padding:18px;">Nenhuma proposta criada. Clique em "+ Nova Proposta".</td></tr>`;
    }
    const statusMap = {
      adjudicada:          { label: "Adjudicada",                   bg: "#28a745", color: "#fff" },
      enviada:             { label: "Aprovada - Enviada ao Cliente", bg: "#ffc107", color: "#1f2937" },
      em_estudo_comercial: { label: "Em Estudo Comercial",          bg: "#0ea5e9", color: "#fff" },
      rascunho:            { label: "Rascunho",                     bg: "#6c757d", color: "#fff" },
      perdida:             { label: "Perdida",                      bg: "#dc3545", color: "#fff" },
      cancelada:           { label: "Cancelada",                    bg: "#94a3b8", color: "#fff" }
    };
    return assocProps.map((pr) => {
      const st = statusMap[pr.status] || { label: pr.kanban_stage || pr.status || "Rascunho", bg: "#6c757d", color: "#fff" };
      const dateRaw = pr.created_at || pr.updated_at;
      const dateStr = dateRaw ? new Date(dateRaw).toLocaleDateString("pt-PT") : "—";
      const pName = (pr.proposal_name || "").trim();
      const nameHtml = pName
        ? `<button type="button" data-rename-prop="${pr.id}" style="background:none;border:0;padding:0;font-weight:600;color:#1e293b;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" title="Clique para alterar o nome">${esc(pName)} <span class="material-symbols-outlined" style="font-size:14px;color:#94a3b8;">edit</span></button>`
        : `<button type="button" data-rename-prop="${pr.id}" style="background:#f8fafc;border:1px dashed #cbd5e1;color:#64748b;border-radius:4px;padding:3px 8px;font-size:11px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" title="Definir nome/identificação"><span class="material-symbols-outlined" style="font-size:13px;">label</span> + Nome</button>`;
      return `<tr>
        <td><strong style="color:#15803d;">${esc(pr.proposal_code)}</strong></td>
        <td>${nameHtml}</td>
        <td style="white-space:nowrap;">${dateStr}</td>
        <td><span class="badge" style="background:${st.bg};color:${st.color};padding:4px 10px;border-radius:12px;font-weight:700;font-size:11px;white-space:nowrap;">${esc(st.label)}</span></td>
        <td><strong>${fmtEur(pr.total_value)}</strong></td>
        <td style="text-align:right;white-space:nowrap;">
          <div style="display:inline-flex;gap:4px;align-items:center;">
            <button type="button" class="btn-secondary" style="padding:4px 7px;" data-dup-prop="${pr.id}" title="Duplicar Proposta"><span class="material-symbols-outlined" style="font-size:16px;vertical-align:middle;">content_copy</span></button>
            <button type="button" class="btn-secondary" style="padding:4px 7px;" data-open-prop="${pr.id}" title="Editar Proposta"><span class="material-symbols-outlined" style="font-size:16px;vertical-align:middle;">edit</span></button>
            <a class="btn-secondary" style="padding:4px 7px;text-decoration:none;display:inline-flex;align-items:center;" href="?openProposal=${pr.id}&processId=${pid}" target="_blank" rel="noopener" title="Abrir em nova janela"><span class="material-symbols-outlined" style="font-size:16px;">open_in_new</span></a>
            <button type="button" class="btn-secondary" style="padding:4px 7px;color:#dc3545;" data-del-prop="${pr.id}" title="Apagar Proposta"><span class="material-symbols-outlined" style="font-size:16px;vertical-align:middle;">delete</span></button>
          </div>
        </td>
      </tr>`;
    }).join("");
  }

  $("prj-assoc-prop-tbody")?.addEventListener("click", async (e) => {
    const pid = $("prj-id")?.value?.trim();
    const p = mod.processes.find((x) => x.id === pid);

    const openBtn = e.target.closest("[data-open-prop]");
    if (openBtn) {
      window.openProposalBuilder?.({ processId: pid, proposalId: openBtn.dataset.openProp, processName: p?.name || "", clientId: p?.client_id || null, city: p?.city || "" });
      return;
    }

    const renBtn = e.target.closest("[data-rename-prop]");
    if (renBtn) {
      const pr = mod.proposals.find((x) => x.id === renBtn.dataset.renameProp);
      if (!pr) return;
      const newName = await window.erpPrompt(`Identificação / Nome para a proposta ${pr.proposal_code}:`, pr.proposal_name || "", "Identificação da Proposta");
      if (newName === null) return;
      const { error } = await supabase.from("proposals").update({ proposal_name: newName.trim() || null }).eq("id", pr.id);
      if (error) { alert("Erro ao atualizar nome: " + error.message); return; }
      await loadCrmData();
      window.refreshActiveProcessModal?.();
      return;
    }

    const dupBtn = e.target.closest("[data-dup-prop]");
    if (dupBtn) {
      const prId = dupBtn.dataset.dupProp;
      const [{ data: orig }, { data: origLines }] = await Promise.all([
        supabase.from("proposals").select("*").eq("id", prId).single(),
        supabase.from("proposal_lines").select("*").eq("proposal_id", prId).order("sort_order")
      ]);
      if (!orig) return;
      const yr = new Date().getFullYear().toString().slice(-2);
      const newCode = `PC-${yr}${Date.now().toString().slice(-4)}`;
      const { id: _id, created_at: _c, updated_at: _u, proposal_code: _pc, pdf_document_id: _pdf, sent_at: _s, adjudicated_at: _a, adjudicated_by_name: _ab, adjudication_locked: _al, ...rest } = orig;
      const { data: created, error } = await supabase
        .from("proposals")
        .insert({ ...rest, proposal_code: newCode, status: "em_estudo_comercial", kanban_stage: "Em Estudo Comercial", commercial_owner_id: coreState.employee?.id || orig.commercial_owner_id })
        .select("id")
        .single();
      if (error) { alert("Erro ao duplicar proposta: " + error.message); return; }
      if (origLines?.length) {
        const clonedLines = origLines.map(({ id: _lid, line_total: _lt, proposal_id: _lpid, ...lRest }) => ({
          ...lRest,
          proposal_id: created.id
        }));
        await supabase.from("proposal_lines").insert(clonedLines);
      }
      await loadCrmData();
      window.refreshActiveProcessModal?.();
      return;
    }

    const delBtn = e.target.closest("[data-del-prop]");
    if (delBtn) {
      const pr = mod.proposals.find((x) => x.id === delBtn.dataset.delProp);
      if (!pr || !(await window.erpConfirm(`Apagar a proposta "${pr.proposal_code}"?`))) return;
      const { error } = await supabase.from("proposals").delete().eq("id", pr.id);
      if (error) { alert("Não foi possível apagar a proposta (pode ter uma obra associada): " + error.message); return; }
      await loadCrmData();
      window.refreshActiveProcessModal?.();
    }
  });

  window.refreshActiveProcessModal = () => {
    const pid = $("prj-id")?.value?.trim();
    if (!pid || !$("dlg-process")?.open) return;
    const assocOrcs = mod.quotes.filter((q) => q.process_id === pid);
    const assocProps = mod.proposals.filter((pr) => pr.process_id === pid);
    $("prj-badge-orc").textContent = String(assocOrcs.length);
    $("prj-badge-orc").hidden = assocOrcs.length === 0;
    $("prj-badge-prop").textContent = String(assocProps.length);
    $("prj-badge-prop").hidden = assocProps.length === 0;
    $("prj-assoc-orc-tbody").innerHTML = renderProcessQuotesRows(assocOrcs, pid);
    $("prj-assoc-prop-tbody").innerHTML = renderProcessProposalsRows(assocProps, pid);
  };

  // Accessible Sortable Tables (modern-web-guidance: sortable-table)
  const collator = new Intl.Collator("pt-PT", { numeric: true, sensitivity: "base" });
  const sortStatusEl = $("table-sort-status");

  function attachSortableTable(tableEl) {
    if (!tableEl) return;
    const sortBy = (button) => {
      const th = button.closest("th");
      const tbody = tableEl.tBodies[0];
      if (!th || !tbody) return;
      const direction = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
      for (const h of tableEl.tHead.rows[0].cells) h.removeAttribute("aria-sort");
      th.setAttribute("aria-sort", direction);

      const colIdx = th.cellIndex;
      const isNum = th.dataset.type === "number";
      const factor = direction === "ascending" ? 1 : -1;
      const keyed = [...tbody.rows].map((row) => {
        const cell = row.cells[colIdx];
        const raw = cell?.dataset.value ?? cell?.textContent.trim() ?? "";
        return { row, val: isNum ? Number(raw) : raw };
      });
      keyed.sort((a, b) => factor * (isNum ? (a.val - b.val) : collator.compare(a.val, b.val)));

      // Move existing <tr> nodes in place (preserves focus & DOM identity)
      for (const item of keyed) {
        if (typeof tbody.moveBefore === "function") tbody.moveBefore(item.row, null);
        else tbody.appendChild(item.row);
      }
      if (sortStatusEl) {
        sortStatusEl.textContent = `Ordenado por ${button.textContent.trim()}, ${direction}, ${keyed.length} linhas`;
      }
    };

    tableEl.addEventListener("command", (event) => {
      if (event.command === "--sort") sortBy(event.source);
    });
    if (!("commandForElement" in HTMLButtonElement.prototype)) {
      for (const btn of tableEl.tHead.querySelectorAll('button[command="--sort"]')) {
        btn.addEventListener("click", () => sortBy(btn));
      }
    }
  }

  attachSortableTable($("tbl-clients"));
  attachSortableTable($("tbl-contacts"));
  attachSortableTable($("tbl-processes"));

  return { loadCrmData, renderDashboard };
}
