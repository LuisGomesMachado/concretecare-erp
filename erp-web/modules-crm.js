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
    activePipeTab: "comercial",
    groupedPipe: [],
    loaded: false
  };

  async function loadCrmData() {
    const [clRes, cnRes, prRes, qRes, propRes, gdRes] = await Promise.all([
      supabase.from("clients").select("id,client_code,internal_number,name,client_class,rating,categories,nif,city,email,phone,default_payment_terms").order("internal_number", { ascending: true, nullsFirst: false }).order("name"),
      supabase.from("contacts").select("id,contact_code,client_id,full_name,job_role,email,phone,rating,clients(name)").order("full_name"),
      supabase.from("processes").select("id,process_code,client_id,name,phase,kanban_status,priority,city,is_urgent,is_suspended,created_at,clients(name),zones(name)").order("created_at", { ascending: false }),
      supabase.from("quotes").select("id,quote_code,quote_name,status,total_pvp,project_name,city,priority,sla_start_date,is_urgent,is_suspended,action_note,notes,updated_at,clients(name),processes(process_code,name,city,priority,clients(name))").order("updated_at", { ascending: false }).limit(350),
      supabase.from("proposals").select("id,proposal_code,proposal_name,status,kanban_stage,total_value,project_name,city,priority,sla_start_date,is_urgent,is_suspended,action_note,notes,updated_at,clients(name),processes(process_code,name,city,priority,clients(name))").order("updated_at", { ascending: false }).limit(400),
      supabase.from("transport_guides").select("id,guide_code,status,dispatched_at,dispatched_by_name,received_by_name,origin:locations!transport_guides_origin_location_id_fkey(name),dest:locations!transport_guides_destination_location_id_fkey(name)").order("dispatched_at", { ascending: false }).limit(150)
    ]);

    mod.clients = clRes.data || [];
    mod.contacts = cnRes.data || [];
    mod.processes = prRes.data || [];
    mod.quotes = qRes.data || [];
    mod.proposals = propRes.data || [];
    mod.guides = gdRes.data || [];
    mod.loaded = true;

    renderDashboard();
    renderClients();
    renderContacts();
    renderProcesses();
    renderPipeline();
    renderGuides();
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
    });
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
    await loadCrmData();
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

  // Create / Edit / Delete client modal
  const dlgClient = $("dlg-new-client");
  $("btn-new-client")?.addEventListener("click", () => {
    $("dlg-nc-title").textContent = "Nova Entidade";
    $("form-new-client").reset();
    $("nc-id").value = "";
    dlgClient.showModal();
  });
  dlgClient?.addEventListener("close", () => { dlgClient.returnValue = ""; });
  $("form-new-client")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("nc-id").value.trim();
    const cats = $("nc-categories").value.split(",").map((x) => x.trim()).filter(Boolean);
    const ratingVal = $("nc-rating").value !== "" ? Number($("nc-rating").value) : null;
    const payload = {
      name: $("nc-name").value.trim(),
      client_class: $("nc-class").value || null,
      rating: ratingVal,
      categories: cats,
      nif: $("nc-nif").value.trim() || null,
      city: $("nc-city").value.trim() || null,
      email: $("nc-email").value.trim() || null,
      phone: $("nc-phone").value.trim() || null
    };
    const { error } = editId
      ? await supabase.from("clients").update(payload).eq("id", editId)
      : await supabase.from("clients").insert([{ client_code: `CLI-${Date.now().toString().slice(-6)}`, ...payload }]);
    if (error) { alert("Erro ao guardar entidade: " + error.message); return; }
    e.target.reset();
    dlgClient.close();
    await loadCrmData();
  });

  // Edit/Delete client + Confirm receipt of a transport guide
  document.addEventListener("click", async (e) => {
    const editCli = e.target.closest("[data-edit-client]");
    if (editCli) {
      const c = mod.clients.find((x) => x.id === editCli.dataset.editClient);
      if (!c) return;
      $("dlg-nc-title").textContent = `Editar Entidade (${c.internal_number ?? c.client_code})`;
      $("nc-id").value = c.id;
      $("nc-name").value = c.name || "";
      $("nc-class").value = c.client_class || "";
      $("nc-rating").value = c.rating != null ? Math.round(Number(c.rating)) : "";
      $("nc-categories").value = Array.isArray(c.categories) ? c.categories.join(", ") : "";
      $("nc-nif").value = c.nif || "";
      $("nc-phone").value = c.phone || "";
      $("nc-email").value = c.email || "";
      $("nc-city").value = c.city || "";
      dlgClient.showModal();
      return;
    }

    const delCli = e.target.closest("[data-del-client]");
    if (delCli) {
      const c = mod.clients.find((x) => x.id === delCli.dataset.delClient);
      if (!c || !confirm(`Apagar a entidade "${c.name}"?`)) return;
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
      $("dlg-cnt-title").textContent = "Editar Contacto";
      $("cnt-id").value = c.id;
      $("cnt-name").value = c.full_name || "";
      $("cnt-role").value = c.job_role || "";
      $("cnt-phone").value = c.phone || "";
      $("cnt-email").value = c.email || "";
      $("cnt-rating").value = c.rating != null ? Math.round(Number(c.rating)) : "";
      $("dlg-contact").showModal();
      return;
    }

    const delCnt = e.target.closest("[data-del-contact]");
    if (delCnt) {
      const c = mod.contacts.find((x) => x.id === delCnt.dataset.delContact);
      if (!c || !confirm(`Apagar o contacto "${c.full_name}"?`)) return;
      const { error } = await supabase.from("contacts").delete().eq("id", c.id);
      if (error) { alert("Erro ao apagar contacto: " + error.message); return; }
      await loadCrmData();
      return;
    }

    const editPrj = e.target.closest("[data-edit-process]");
    if (editPrj) {
      const p = mod.processes.find((x) => x.id === editPrj.dataset.editProcess);
      if (!p) return;
      fillClientSelect("prj-client", p.client_id);
      $("dlg-prj-title").textContent = `Editar Processo (${p.process_code})`;
      $("prj-id").value = p.id;
      $("prj-name").value = p.name || "";
      $("prj-city").value = p.city || "";
      $("prj-phase").value = p.phase || "em_projeto";
      $("prj-priority").value = p.priority || "P2";
      $("dlg-process").showModal();
      return;
    }

    const delPrj = e.target.closest("[data-del-process]");
    if (delPrj) {
      const p = mod.processes.find((x) => x.id === delPrj.dataset.delProcess);
      if (!p || !confirm(`Apagar o processo "${p.name}"?`)) return;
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

  $("btn-new-contact")?.addEventListener("click", () => {
    fillClientSelect("cnt-client");
    $("dlg-cnt-title").textContent = "Novo Contacto";
    $("form-contact").reset();
    $("cnt-id").value = "";
    $("dlg-contact").showModal();
  });
  $("dlg-contact")?.addEventListener("close", () => { $("dlg-contact").returnValue = ""; });
  $("form-contact")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("cnt-id").value.trim();
    const payload = {
      full_name: $("cnt-name").value.trim(),
      client_id: $("cnt-client").value || null,
      job_role: $("cnt-role").value.trim() || null,
      phone: $("cnt-phone").value.trim() || null,
      email: $("cnt-email").value.trim() || null,
      rating: $("cnt-rating").value !== "" ? Number($("cnt-rating").value) : null
    };
    const { error } = editId
      ? await supabase.from("contacts").update(payload).eq("id", editId)
      : await supabase.from("contacts").insert([{ contact_code: `CNT-${Date.now().toString().slice(-6)}`, ...payload }]);
    if (error) { alert("Erro ao guardar contacto: " + error.message); return; }
    $("dlg-contact").close();
    await loadCrmData();
  });

  $("btn-new-process")?.addEventListener("click", () => {
    fillClientSelect("prj-client");
    $("dlg-prj-title").textContent = "Novo Processo";
    $("form-process").reset();
    $("prj-id").value = "";
    $("dlg-process").showModal();
  });
  $("dlg-process")?.addEventListener("close", () => { $("dlg-process").returnValue = ""; });
  $("form-process")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("prj-id").value.trim();
    const payload = {
      name: $("prj-name").value.trim(),
      client_id: $("prj-client").value || null,
      city: $("prj-city").value.trim() || null,
      phase: $("prj-phase").value,
      priority: $("prj-priority").value
    };
    const { error } = editId
      ? await supabase.from("processes").update(payload).eq("id", editId)
      : await supabase.from("processes").insert([{ process_code: `PRJ-${Date.now().toString().slice(-5)}`, ...payload }]);
    if (error) { alert("Erro ao guardar processo: " + error.message); return; }
    $("dlg-process").close();
    await loadCrmData();
  });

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
