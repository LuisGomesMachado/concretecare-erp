// ConcreteCare ERP — Wave 2D (Batch 2): Financial Suite, Economato, Permissões & Configurações
// Centro de Custos, Financeiro/Faturação, Despesas (w/ Google Drive Vault upload), Economato, Permissões, Configurações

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

export function initFinanceAndAdminModules(supabase, coreState) {
  const f = {
    movements: [],
    items: [],
    locations: [],
    costSummary: [],
    invoices: [],
    expenses: [],
    employees: [],
    zones: [],
    workTypes: [],
    paymentTerms: [],
    elements: [],
    units: [],
    checklists: [],
    jobTitles: [],
    indirectCosts: [],
    resourceTypes: []
  };

  let activeCfgModal = null;
  let activePayEditId = null;

  async function loadFinanceData() {
    const [
      movRes, itemRes, locRes, ccRes, invRes, expRes, empRes,
      zRes, wtRes, ptRes, elRes, unRes, chkRes, jtRes, icRes, ssRes
    ] = await Promise.all([
      supabase.from("stock_movements").select("id,movement_type,quantity,recorded_at,notes,resources(resource_code,name,unit),origin:locations!stock_movements_origin_location_id_fkey(name),dest:locations!stock_movements_destination_location_id_fkey(name)").order("recorded_at", { ascending: false }).limit(200),
      supabase.from("resources").select("id,resource_code,name,unit,resource_type_label,requires_financial").eq("is_active", true).order("name").limit(400),
      supabase.from("locations").select("id,location_code,name,location_type,status,legal_entity_name,legal_nif,hq_address,discharge_address").order("name").limit(200),
      supabase.from("v_obra_financial_summary").select("*").order("obra_code", { ascending: false }).limit(200),
      supabase.from("invoices").select("id,invoice_code,description,amount,issued_at,due_at,paid_at,status,obras(obra_code,project_name)").order("issued_at", { ascending: false }).limit(200),
      supabase.from("expenses").select("id,invoice_date,supplier_name,expense_type,total_amount,notes,receipt_doc_id,employees!expenses_submitted_by_id_fkey(full_name),documents(id,file_name,drive_web_view_url)").order("invoice_date", { ascending: false }).limit(200),
      supabase.from("employees").select("id,full_name,email,auth_user_id,app_role,status").order("full_name"),
      supabase.from("zones").select("id,name,is_active").order("name"),
      supabase.from("work_types").select("id,code,name,code_range_min,code_range_max,sort_order,is_active").order("sort_order").order("code"),
      supabase.from("payment_terms").select("id,code,short_label,long_clause_text,applicable_wt_codes,default_wt_codes,is_active").order("code"),
      supabase.from("structural_elements").select("id,name,is_active").order("name"),
      supabase.from("units").select("id,symbol,name").order("symbol"),
      supabase.from("checklist_questions").select("id,question_text,answer_type,phase,work_type_id,sort_order,is_active,work_types(code,name)").order("sort_order").order("created_at"),
      supabase.from("job_titles").select("id,code,name,is_team_leader,default_app_role,financial_cloak").order("name"),
      supabase.from("indirect_cost_types").select("id,code,name,unit,unit_cost,calc_type,is_active").order("name"),
      supabase.from("system_settings").select("key,value_json").eq("key", "resource_types_catalog").maybeSingle()
    ]);

    f.movements = movRes.data || [];
    f.items = itemRes.data || [];
    f.locations = locRes.data || [];
    f.costSummary = ccRes.data || [];
    f.invoices = invRes.data || [];
    f.expenses = expRes.data || [];
    f.employees = empRes.data || [];
    f.zones = zRes.data || [];
    f.workTypes = wtRes.data || [];
    f.paymentTerms = ptRes.data || [];
    f.elements = elRes.data || [];
    f.units = unRes.data || [];
    f.checklists = chkRes.data || [];
    f.jobTitles = jtRes.data || [];
    f.indirectCosts = icRes.data || [];

    if (Array.isArray(ssRes.data?.value_json) && ssRes.data.value_json.length > 0) {
      f.resourceTypes = ssRes.data.value_json;
    } else {
      // Seed initial list from distinct resource_type_label values in public.resources
      const seen = new Map();
      let idx = 1;
      for (const it of f.items) {
        const lbl = String(it.resource_type_label || "").trim();
        if (lbl && !seen.has(lbl.toLowerCase())) {
          seen.set(lbl.toLowerCase(), {
            id: `TIP-${String(idx++).padStart(3, "0")}`,
            name: lbl,
            requires_financial: it.requires_financial !== false
          });
        }
      }
      f.resourceTypes = Array.from(seen.values());
    }

    renderEconomato();
    renderCostCenter();
    renderFinanceiro();
    renderExpenses();
    renderPermissions();
    renderConfig();
  }

  // ==================== 1. ECONOMATO (STOCK MOVEMENTS) ====================
  function renderEconomato() {
    const q = ($("econ-search")?.value || "").trim().toLowerCase();
    const rows = f.movements.filter((m) => !q || `${m.resources?.resource_code || ""} ${m.resources?.name || ""} ${m.origin?.name || ""} ${m.dest?.name || ""} ${m.notes || ""}`.toLowerCase().includes(q));
    $("econ-tbody").innerHTML = rows.map((m) => `<tr>
      <td>${fmtDate(m.recorded_at)}</td>
      <td data-label="Tipo"><span class="badge ${String(m.movement_type).includes("entrada") ? "badge-ok" : "badge-warn"}">${esc(m.movement_type)}</span></td>
      <th>${esc(m.resources?.name || "—")} <small class="muted">${esc(m.resources?.resource_code || "")}</small></th>
      <td data-label="Quantidade"><strong>${m.quantity} ${esc(m.resources?.unit || "")}</strong></td>
      <td data-label="Origem">${esc(m.origin?.name || "—")}</td>
      <td data-label="Destino">${esc(m.dest?.name || "—")}</td>
      <td data-label="Notas">${esc(m.notes || "—")}</td>
    </tr>`).join("") || `<tr><td colspan="7" class="muted">Sem movimentos de stock.</td></tr>`;
  }

  // ==================== 2. CENTRO DE CUSTOS ====================
  function renderCostCenter() {
    const sel = $("cc-obra-select");
    if (sel && sel.options.length <= 1) {
      sel.innerHTML = `<option value="">-- Todas as Obras (Resumo Global) --</option>` +
        f.costSummary.map((o) => `<option value="${o.obra_id}">${esc(o.obra_code)} — ${esc(o.project_name)} (${esc(o.client_name)})</option>`).join("");
    }
    const chosenId = sel?.value || "";
    const rows = chosenId ? f.costSummary.filter((o) => o.obra_id === chosenId) : f.costSummary;

    const totContract = rows.reduce((s, r) => s + Number(r.contracted_value || 0), 0);
    const totInv = rows.reduce((s, r) => s + Number(r.total_invoiced || 0), 0);
    const totPaid = rows.reduce((s, r) => s + Number(r.total_paid || 0), 0);
    const totExp = rows.reduce((s, r) => s + Number(r.total_expenses || 0) + Number(r.actual_indirect_costs || 0), 0);
    const marginPct = totContract > 0 ? Math.round(((totContract - totExp) / totContract) * 100) : 0;

    $("cc-kpi-ribbon").innerHTML = `
      <article class="dash-kpi" style="--k-col:#0056b3"><span>Receita Adjudicada</span><strong>${fmtEur(totContract)}</strong><small>${rows.length} obras</small></article>
      <article class="dash-kpi" style="--k-col:#17a2b8"><span>Total Faturado</span><strong>${fmtEur(totInv)}</strong><small>Pago: ${fmtEur(totPaid)}</small></article>
      <article class="dash-kpi" style="--k-col:#dc3545"><span>Custos Reais</span><strong>${fmtEur(totExp)}</strong><small style="color:#b91c1c;">Despesas + Indiretos</small></article>
      <article class="dash-kpi" style="--k-col:#16a34a"><span>Margem Real Estimada</span><strong>${marginPct}%</strong><small>${fmtEur(totContract - totExp)}</small></article>
    `;

    $("cc-tbody").innerHTML = rows.map((r) => {
      const rev = Number(r.contracted_value || 0);
      const cost = Number(r.total_expenses || 0) + Number(r.actual_indirect_costs || 0);
      const mg = rev > 0 ? Math.round(((rev - cost) / rev) * 100) : null;
      return `<tr>
        <th><code>${esc(r.obra_code)}</code></th>
        <td data-label="Projeto" title="${esc(r.project_name)}">${esc(r.project_name)}</td>
        <td data-label="Cliente">${esc(r.client_name)}</td>
        <td data-label="Adjudicado (€)"><strong>${fmtEur(rev)}</strong></td>
        <td data-label="Faturado (€)">${fmtEur(r.total_invoiced)}</td>
        <td data-label="Pago (€)" style="color:#15803d;font-weight:700;">${fmtEur(r.total_paid)}</td>
        <td data-label="Despesas (€)" style="color:#b91c1c;font-weight:700;">${fmtEur(cost)}</td>
        <td data-label="Margem Real"><span class="badge ${mg === null ? "badge-neutral" : mg >= 25 ? "badge-ok" : "badge-warn"}">${mg === null ? "—" : mg + "%"}</span></td>
      </tr>`;
    }).join("") || `<tr><td colspan="8" class="muted">Sem dados de centro de custos.</td></tr>`;
  }

  // ==================== 3. FINANCEIRO / PIPELINE ADMINISTRATIVO ====================
  const ADMIN_ZONES = [
    {
      name: "ARRANQUE (Pré-Obra)",
      bg: "#f3f0ff", border: "#d8cbf7", titleColor: "#6f42c1",
      cols: [
        { id: "adjudicada",     title: "1. Adjudicadas",        color: "#6f42c1", match: ["adjudicada"] },
        { id: "auto_inicial",   title: "2. Proposta Auto",      color: "#fd7e14", match: ["auto_inicial"] },
        { id: "fatura_inicial", title: "3. Fatura Inicial",     color: "#ffc107", match: ["fatura_inicial"] },
        { id: "em_preparacao",  title: "4. Enviado a Produção", color: "#20c997", match: ["em_preparacao"] }
      ]
    },
    {
      name: "OPERAÇÃO E AUTOS",
      bg: "#fff8e6", border: "#ffe599", titleColor: "#d97706",
      cols: [
        { id: "em_execucao",            title: "5. Em Produção",        color: "#0d6efd", match: ["em_execucao", "planeada", "garantia"] },
        { id: "termo_entrega_pendente", title: "6. Termo P/ Executar",  color: "#6c757d", match: ["termo_entrega_pendente"] },
        { id: "termo_entrega_enviado",  title: "7. Termo Enviado",      color: "#17a2b8", match: ["termo_entrega_enviado"] },
        { id: "termo_entrega_assinado", title: "8. Auto por Enviar",    color: "#6f42c1", match: ["termo_entrega_assinado"] },
        { id: "autos_e_entregas",       title: "9. Auto por Aprovar",   color: "#fd7e14", match: ["autos_e_entregas"] }
      ]
    },
    {
      name: "FATURAÇÃO E FECHO",
      bg: "#e6ffe6", border: "#c3e6cb", titleColor: "#15803d",
      cols: [
        { id: "faturas_por_emitir",         title: "10. Faturas p/ Emitir",       color: "#007bff", match: ["faturas_por_emitir"] },
        { id: "faturado_aguarda_pagamento", title: "11. Faturas Enviadas",        color: "#28a745", match: ["faturado_aguarda_pagamento"] },
        { id: "faturado_vencido",           title: "12. Faturas Vencidas",        color: "#dc3545", match: ["faturado_vencido"] },
        { id: "concluida",                  title: "13. Terminadas / Concluídas", color: "#343a40", match: ["concluida", "pago"] }
      ]
    }
  ];
  const ALL_ADMIN_COLS = ADMIN_ZONES.flatMap((z) => z.cols);

  function renderAdminKanban() {
    const board = $("admin-kanban-board");
    if (!board) return;
    const q = ($("fin-search")?.value || "").trim().toLowerCase();
    const obras = f.costSummary.filter((o) => {
      if (o.status === "cancelada") return false;
      if (!q) return true;
      return `${o.obra_code} ${o.project_name} ${o.client_name}`.toLowerCase().includes(q);
    });
    if ($("badge-fin-kanban")) $("badge-fin-kanban").textContent = String(obras.length);

    board.innerHTML = ADMIN_ZONES.map((zone) => {
      let zoneTotal = 0;
      const colsHtml = zone.cols.map((col) => {
        const cards = obras.filter((o) => col.match.includes(o.status));
        const colTotal = cards.reduce((s, o) => s + Number(o.contracted_value || 0), 0);
        if (col.id !== "concluida") zoneTotal += colTotal;

        const cardsHtml = cards.slice(0, 60).map((o) => {
          const val = Number(o.contracted_value || 0);
          const opts = ALL_ADMIN_COLS.map((c) => `<option value="${c.id}" ${c.id === col.id ? "selected" : ""}>${c.title}</option>`).join("");
          let actBtn = "";
          if (col.id === "adjudicada" || col.id === "faturas_por_emitir") {
            actBtn = `<button type="button" class="admin-act-btn admin-act-green" data-admin-invoice="${o.obra_id}">🧾 Emitir Fatura</button>`;
          } else if (col.id === "fatura_inicial") {
            actBtn = `<button type="button" class="admin-act-btn admin-act-green" data-admin-advance="${o.obra_id}:em_preparacao">✓ Pago ➔ Enviar Produção</button>`;
          } else if (col.id === "em_preparacao") {
            actBtn = `<button type="button" class="admin-act-btn admin-act-orange" data-open-obra="${o.obra_id}" data-open-tab="editar">🏗️ Preparar Planeamento</button>`;
          } else if (col.id === "faturado_aguarda_pagamento" || col.id === "faturado_vencido") {
            actBtn = `<button type="button" class="admin-act-btn admin-act-green" data-admin-advance="${o.obra_id}:pago">✓ Marcar Pago</button>`;
          }

          return `<article class="admin-card" style="--col-color:${col.color}">
            <div class="admin-card-top">
              <span class="obra-code-pill">${esc(o.obra_code)}</span>
              <div style="display:flex;gap:4px;">
                <button type="button" class="icon-action" style="color:#15803d;" data-open-obra="${o.obra_id}" data-open-tab="financeiro" title="Financeiro"><span class="material-symbols-outlined" style="font-size:17px;">account_balance</span></button>
                <button type="button" class="icon-action" style="color:#475569;" data-open-obra="${o.obra_id}" data-open-tab="timeline" title="Histórico / Diários"><span class="material-symbols-outlined" style="font-size:17px;">history</span></button>
              </div>
            </div>
            <p class="obra-client" title="${esc(o.client_name)}">${esc(o.client_name)}</p>
            <h3 class="obra-title" title="${esc(o.project_name)}">${esc(o.project_name)}</h3>
            <span class="admin-val-pill ${val > 0 ? "" : "admin-val-empty"}">${val > 0 ? fmtEur(val) : "Sem valor"}</span>
            <span class="admin-stage-lbl">Mudar estado manualmente:</span>
            <select class="admin-stage-sel" data-admin-status="${o.obra_id}">${opts}</select>
            ${actBtn}
          </article>`;
        }).join("");

        return `<section class="admin-col" style="--col-color:${col.color}">
          <div class="admin-col-title">${col.title} <span class="muted">(${cards.length})</span></div>
          <div><span class="admin-col-sum">${fmtEur(colTotal)}</span></div>
          <div class="kanban-cards">${cardsHtml}</div>
        </section>`;
      }).join("");

      return `<div class="admin-zone" style="--z-bg:${zone.bg};--z-border:${zone.border};--z-title:${zone.titleColor}">
        <div class="admin-zone-head">
          <span>ZONA: ${zone.name}</span>
          <span class="admin-zone-sum">${fmtEur(zoneTotal)}</span>
        </div>
        <div class="admin-zone-cols">${colsHtml}</div>
      </div>`;
    }).join("");
  }

  function renderFinanceiro() {
    renderAdminKanban();
    const q = ($("fin-search")?.value || "").trim().toLowerCase();
    const rows = f.invoices.filter((i) => !q || `${i.invoice_code} ${i.description} ${i.obras?.obra_code || ""} ${i.obras?.project_name || ""}`.toLowerCase().includes(q));
    if ($("badge-fin-inv")) $("badge-fin-inv").textContent = String(rows.length);
    const tot = rows.filter((i) => i.status !== "anulado").reduce((s, i) => s + Number(i.amount || 0), 0);
    const paid = rows.filter((i) => i.status === "pago").reduce((s, i) => s + Number(i.amount || 0), 0);
    const overdue = rows.filter((i) => i.status === "vencido").reduce((s, i) => s + Number(i.amount || 0), 0);

    $("fin-kpi-ribbon").innerHTML = `
      <article class="dash-kpi" style="--k-col:#0056b3"><span>Total Faturado</span><strong>${fmtEur(tot)}</strong><small>${rows.length} faturas</small></article>
      <article class="dash-kpi" style="--k-col:#16a34a"><span>Total Recebido</span><strong>${fmtEur(paid)}</strong><small>Liquidadas</small></article>
      <article class="dash-kpi" style="--k-col:#dc3545"><span>Em Atraso (Vencido)</span><strong>${fmtEur(overdue)}</strong><small style="color:#b91c1c;">Cobrança pendente</small></article>
    `;

    $("fin-tbody").innerHTML = rows.map((i) => `<tr>
      <th><code>${esc(i.invoice_code)}</code></th>
      <td data-label="Obra">${esc(i.obras?.obra_code || "—")} — ${esc(i.obras?.project_name || "")}</td>
      <td data-label="Descrição">${esc(i.description)}</td>
      <td data-label="Valor (€)"><strong>${fmtEur(i.amount)}</strong></td>
      <td data-label="Emissão">${fmtDate(i.issued_at)}</td>
      <td data-label="Vencimento">${fmtDate(i.due_at)}</td>
      <td data-label="Estado"><span class="badge ${i.status === "pago" ? "badge-ok" : i.status === "vencido" ? "badge-danger" : "badge-warn"}">${esc(i.status)}</span></td>
      <td data-label="Ações">
        ${i.status !== "pago" ? `<button type="button" class="btn-secondary" style="padding:3px 8px;font-size:12px;" data-pay-inv="${i.id}">✓ Pago</button>` : `<span class="muted">${fmtDate(i.paid_at)}</span>`}
      </td>
    </tr>`).join("") || `<tr><td colspan="8" class="muted">Sem faturas registadas. Clique em "+ Nova Fatura" para emitir a primeira.</td></tr>`;
  }

  // ==================== 4. DESPESAS (+ DRIVE VAULT) ====================
  function renderExpenses() {
    const q = ($("exp-search")?.value || "").trim().toLowerCase();
    const rows = f.expenses.filter((e) => !q || `${e.supplier_name} ${e.expense_type} ${e.notes || ""} ${e.employees?.full_name || ""}`.toLowerCase().includes(q));
    const tot = rows.reduce((s, e) => s + Number(e.total_amount || 0), 0);
    const withDoc = rows.filter((e) => e.receipt_doc_id).length;

    $("exp-kpi-ribbon").innerHTML = `
      <article class="dash-kpi" style="--k-col:#dc3545"><span>Total Despesas</span><strong>${fmtEur(tot)}</strong><small>${rows.length} registos</small></article>
      <article class="dash-kpi" style="--k-col:#0056b3"><span>Com Comprovativo Drive</span><strong>${withDoc} / ${rows.length}</strong><small>Arquivo híbrido Google Drive</small></article>
    `;

    $("exp-tbody").innerHTML = rows.map((e) => `<tr>
      <td>${fmtDate(e.invoice_date)}</td>
      <th>${esc(e.supplier_name)}</th>
      <td data-label="Categoria"><span class="badge badge-neutral">${esc(e.expense_type)}</span></td>
      <td data-label="Valor (€)"><strong>${fmtEur(e.total_amount)}</strong></td>
      <td data-label="Submetido por">${esc(e.employees?.full_name || "—")}</td>
      <td data-label="Comprovativo">
        ${e.documents?.drive_web_view_url
          ? `<a href="${esc(e.documents.drive_web_view_url)}" target="_blank" rel="noopener" class="pipe-pc-pill">📄 Drive</a>`
          : `<span class="muted">—</span>`}
      </td>
      <td data-label="Notas">${esc(e.notes || "—")}</td>
    </tr>`).join("") || `<tr><td colspan="7" class="muted">Sem despesas registadas.</td></tr>`;
  }

  // ==================== 5. PERMISSÕES ====================
  function renderPermissions() {
    const roles = ["operacional", "encarregado", "coordenacao", "comercial", "financeiro", "admin"];
    $("perm-tbody").innerHTML = f.employees.map((e) => `<tr>
      <th>${esc(e.full_name)}</th>
      <td data-label="Email">${esc(e.email || "—")}</td>
      <td data-label="Supabase Auth">${e.auth_user_id ? `<span class="badge badge-ok">✓ Ativa</span>` : `<span class="badge badge-neutral">PIN Terreno</span>`}</td>
      <td data-label="Perfil RLS">
        <select data-role-emp="${e.id}" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;">
          ${roles.map((r) => `<option value="${r}" ${e.app_role === r ? "selected" : ""}>${r}</option>`).join("")}
        </select>
      </td>
      <td data-label="Estado"><span class="badge ${e.status === "active" ? "badge-ok" : "badge-neutral"}">${esc(e.status)}</span></td>
    </tr>`).join("");
  }

  // ==================== 6. CONFIGURAÇÕES GERAIS (9-CARD FULL CRUD) ====================
  const CALC_TYPE_LABELS = {
    fixed: "Fixo",
    per_day: "Por Dia (Variável)",
    per_km: "Por Km",
    per_night: "Por Noite",
    per_meal: "Por Refeição",
    percentage: "Percentagem (%)"
  };

  const CHECKLIST_PHASE_LABELS = {
    comercial: "Comercial",
    vistoria: "Vistoria Comercial",
    preparacao: "Visita Encarregado (Prep)",
    execucao: "Execução",
    entrega: "Entrega"
  };

  const APP_ROLE_LABELS = {
    admin: "Admin",
    office: "Office",
    coordenador: "Coordenador",
    operacional: "Operacional",
    cliente: "Cliente"
  };

  function renderConfig() {
    const setCnt = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    const activeLocs = f.locations.filter((l) => (l.location_type === "warehouse" || l.location_type === "van") && l.status === "active");
    setCnt("cfg-cnt-zonas", `${f.zones.filter((z) => z.is_active !== false).length} ativas`);
    setCnt("cfg-cnt-worktypes", `${f.workTypes.filter((w) => w.is_active !== false).length} ativos`);
    setCnt("cfg-cnt-elementos", `${f.elements.filter((e) => e.is_active !== false).length} elem. · ${f.units.length} un.`);
    setCnt("cfg-cnt-checklist", `${f.checklists.filter((c) => c.is_active !== false).length} perguntas`);
    setCnt("cfg-cnt-cargos", `${f.jobTitles.length} cargos`);
    setCnt("cfg-cnt-tipos", `${f.resourceTypes.length} tipos`);
    setCnt("cfg-cnt-locais", `${activeLocs.length} ativos`);
    setCnt("cfg-cnt-custos", `${f.indirectCosts.filter((c) => c.is_active !== false).length} ativos`);
    setCnt("cfg-cnt-pagamentos", `${f.paymentTerms.filter((p) => p.is_active !== false).length} ativas`);

    const dlg = $("dlg-config");
    if (dlg?.open && activeCfgModal) {
      renderConfigModalBody(activeCfgModal);
    }
  }

  function openConfigModal(type) {
    const dlg = $("dlg-config");
    if (!dlg) return;
    activeCfgModal = type;
    activePayEditId = null;
    renderConfigModalBody(type);
    if (!dlg.open) dlg.showModal();
  }

  function renderConfigModalBody(type) {
    const titleEl = $("dlg-cfg-title");
    const subEl = $("dlg-cfg-sub");
    const body = $("dlg-cfg-body");
    if (!titleEl || !subEl || !body) return;

    if (type === "zonas") {
      titleEl.textContent = "🌍 Zonas Geográficas";
      subEl.textContent = "Zonas de operação para classificar Processos e Obras.";
      body.innerHTML = `
        <form id="cfg-form-zona" class="cfg-inline-form">
          <input type="hidden" id="cfg-zona-id" value="">
          <label>Nome da Zona *<input id="cfg-zona-name" type="text" placeholder="Ex: Norte, Sul, Lisboa" required></label>
          <div class="cfg-form-actions">
            <button type="submit" id="cfg-zona-submit" class="btn-blue">Adicionar</button>
            <button type="button" id="cfg-zona-cancel" class="btn-secondary" hidden>Cancelar</button>
          </div>
        </form>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-zonas" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-zonas" class="visually-hidden">Zonas Geográficas</caption>
            <thead><tr><th>Nome da Zona</th><th>Estado</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${f.zones.map((z) => `
                <tr class="${z.is_active === false ? "cfg-row-inactive" : ""}">
                  <th>${esc(z.name)}</th>
                  <td data-label="Estado"><span class="badge ${z.is_active !== false ? "badge-ok" : "badge-neutral"}">${z.is_active !== false ? "Ativa" : "Inativa"}</span></td>
                  <td data-label="Ações" style="text-align:right;">
                    <span class="cfg-row-actions">
                      <button type="button" class="btn-secondary" data-cfg-edit-zona="${z.id}">✏️ Editar</button>
                      <button type="button" class="btn-secondary" data-cfg-toggle-zona="${z.id}" data-active="${z.is_active !== false}">${z.is_active !== false ? "Inativar" : "Ativar"}</button>
                    </span>
                  </td>
                </tr>`).join("") || `<tr><td colspan="3" class="muted">Nenhuma zona configurada.</td></tr>`}
            </tbody>
          </table>
        </div>`;
      return;
    }

    if (type === "worktypes") {
      titleEl.textContent = "🏗️ Tipos de Obra (Work Types)";
      subEl.textContent = "Classificações globais utilizadas em Orçamentos, Propostas e Atividades.";
      body.innerHTML = `
        <form id="cfg-form-wt" class="cfg-inline-form">
          <input type="hidden" id="cfg-wt-id" value="">
          <label style="flex:0 1 90px;">Código *<input id="cfg-wt-code" type="text" placeholder="05" required></label>
          <label style="flex:2 1 180px;">Nome *<input id="cfg-wt-name" type="text" placeholder="Ex: Tanking" required></label>
          <label style="flex:0 1 95px;">Gama Mín.<input id="cfg-wt-min" type="number" placeholder="100"></label>
          <label style="flex:0 1 95px;">Gama Máx.<input id="cfg-wt-max" type="number" placeholder="199"></label>
          <label style="flex:0 1 75px;">Ordem<input id="cfg-wt-order" type="number" value="0"></label>
          <div class="cfg-form-actions">
            <button type="submit" id="cfg-wt-submit" class="btn-blue">Adicionar</button>
            <button type="button" id="cfg-wt-cancel" class="btn-secondary" hidden>Cancelar</button>
          </div>
        </form>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-wt" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-wt" class="visually-hidden">Tipos de Obra</caption>
            <thead><tr><th>Código</th><th>Nome</th><th>Gama Atividades</th><th>Ordem</th><th>Estado</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${f.workTypes.map((wt) => `
                <tr class="${wt.is_active === false ? "cfg-row-inactive" : ""}">
                  <th><code>${esc(wt.code)}</code></th>
                  <td data-label="Nome"><strong>${esc(wt.name)}</strong></td>
                  <td data-label="Gama">${wt.code_range_min != null || wt.code_range_max != null ? `${wt.code_range_min ?? "—"} – ${wt.code_range_max ?? "—"}` : "—"}</td>
                  <td data-label="Ordem">${wt.sort_order ?? 0}</td>
                  <td data-label="Estado"><span class="badge ${wt.is_active !== false ? "badge-ok" : "badge-neutral"}">${wt.is_active !== false ? "Ativo" : "Inativo"}</span></td>
                  <td data-label="Ações" style="text-align:right;">
                    <span class="cfg-row-actions">
                      <button type="button" class="btn-secondary" data-cfg-edit-wt="${wt.id}">✏️ Editar</button>
                      <button type="button" class="btn-secondary" data-cfg-toggle-wt="${wt.id}" data-active="${wt.is_active !== false}">${wt.is_active !== false ? "Inativar" : "Ativar"}</button>
                    </span>
                  </td>
                </tr>`).join("") || `<tr><td colspan="6" class="muted">Nenhum tipo de obra configurado.</td></tr>`}
            </tbody>
          </table>
        </div>`;
      return;
    }

    if (type === "elementos") {
      titleEl.textContent = "📐 Elementos Estruturais & Unidades";
      subEl.textContent = "Elementos base e unidades de medida utilizados na construção de orçamentos.";
      body.innerHTML = `
        <form id="cfg-form-elem" class="cfg-inline-form">
          <input type="hidden" id="cfg-elem-id" value="">
          <label>Nome do Elemento *<input id="cfg-elem-name" type="text" placeholder="Ex: Muros, Fundações, Lajes" required></label>
          <div class="cfg-form-actions">
            <button type="submit" id="cfg-elem-submit" class="btn-blue">Adicionar</button>
            <button type="button" id="cfg-elem-cancel" class="btn-secondary" hidden>Cancelar</button>
          </div>
        </form>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-elem" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-elem" class="visually-hidden">Elementos Estruturais</caption>
            <thead><tr><th>Elemento Estrutural</th><th>Estado</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${f.elements.map((el) => `
                <tr class="${el.is_active === false ? "cfg-row-inactive" : ""}">
                  <th>${esc(el.name)}</th>
                  <td data-label="Estado"><span class="badge ${el.is_active !== false ? "badge-ok" : "badge-neutral"}">${el.is_active !== false ? "Ativo" : "Inativo"}</span></td>
                  <td data-label="Ações" style="text-align:right;">
                    <span class="cfg-row-actions">
                      <button type="button" class="btn-secondary" data-cfg-edit-elem="${el.id}">✏️ Editar</button>
                      <button type="button" class="btn-secondary" data-cfg-toggle-elem="${el.id}" data-active="${el.is_active !== false}">${el.is_active !== false ? "Inativar" : "Ativar"}</button>
                    </span>
                  </td>
                </tr>`).join("") || `<tr><td colspan="3" class="muted">Nenhum elemento estrutural configurado.</td></tr>`}
            </tbody>
          </table>
        </div>
        <div class="cfg-section-divider">
          <h4 style="margin:0 0 8px;">📏 Unidades de Medida</h4>
          <form id="cfg-form-unit" class="cfg-inline-form">
            <label style="flex:0 1 120px;">Símbolo *<input id="cfg-unit-symbol" type="text" placeholder="m2, ml, un" required></label>
            <label>Descrição<input id="cfg-unit-name" type="text" placeholder="Ex: Metro Quadrado"></label>
            <div class="cfg-form-actions">
              <button type="submit" class="btn-blue">+ Unidade</button>
            </div>
          </form>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${f.units.map((u) => `<span class="pipe-pc-pill" style="display:inline-flex;align-items:center;gap:6px;">
              <strong>${esc(u.symbol)}</strong>${u.name ? ` <small class="muted">(${esc(u.name)})</small>` : ""}
              <button type="button" data-cfg-del-unit="${u.id}" aria-label="Remover unidade ${esc(u.symbol)}" style="background:none;border:0;color:#b91c1c;cursor:pointer;padding:0;font-weight:700;">✕</button>
            </span>`).join("") || `<span class="muted">Sem unidades configuradas.</span>`}
          </div>
        </div>`;
      return;
    }

    if (type === "checklist") {
      titleEl.textContent = "📋 Checklist Vistorias";
      subEl.textContent = "Perguntas padrão utilizadas nas vistorias comerciais e visitas de preparação.";
      const wtOpts = `<option value="">Todos (Geral)</option>` + f.workTypes.map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join("");
      const phaseOpts = Object.entries(CHECKLIST_PHASE_LABELS).map(([k, lbl]) => `<option value="${k}">${esc(lbl)}</option>`).join("");
      body.innerHTML = `
        <form id="cfg-form-chk" class="cfg-inline-form">
          <input type="hidden" id="cfg-chk-id" value="">
          <label style="flex:3 1 260px;">Pergunta *<input id="cfg-chk-text" type="text" placeholder="Ex: Existe água ativa na parede?" required></label>
          <label style="flex:1 1 150px;">Tipo de Resposta
            <select id="cfg-chk-type">
              <option value="Sim/Não">Sim/Não</option>
              <option value="Faceada/Cónica">Faceada/Cónica</option>
              <option value="Texto Livre">Texto Livre</option>
              <option value="Numérico">Numérico</option>
              <option value="Múltipla Escolha">Múltipla Escolha</option>
            </select>
          </label>
          <label id="cfg-chk-opts-wrap" style="flex:2 1 220px;" hidden>Opções (separadas por vírgula)<input id="cfg-chk-opts" type="text" placeholder="Ex: Andaimes, Plataforma, Acesso Direto"></label>
          <label style="flex:1 1 150px;">Fase<select id="cfg-chk-phase">${phaseOpts}</select></label>
          <label style="flex:1 1 140px;">Work Type<select id="cfg-chk-wt">${wtOpts}</select></label>
          <label style="flex:0 1 75px;">Ordem<input id="cfg-chk-order" type="number" value="0"></label>
          <div class="cfg-form-actions">
            <button type="submit" id="cfg-chk-submit" class="btn-blue">Adicionar</button>
            <button type="button" id="cfg-chk-cancel" class="btn-secondary" hidden>Cancelar</button>
          </div>
        </form>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-chk" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-chk" class="visually-hidden">Perguntas de Checklist</caption>
            <thead><tr><th>Pergunta</th><th>Tipo</th><th>Fase</th><th>Work Type</th><th>Estado</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${f.checklists.map((c) => `
                <tr class="${c.is_active === false ? "cfg-row-inactive" : ""}">
                  <th style="white-space:normal;max-width:300px;">${esc(c.question_text)}</th>
                  <td data-label="Tipo" style="white-space:normal;">${esc(c.answer_type || "Sim/Não")}</td>
                  <td data-label="Fase"><span class="badge badge-neutral">${esc(CHECKLIST_PHASE_LABELS[c.phase] || c.phase)}</span></td>
                  <td data-label="Work Type"><span class="badge badge-ok">${esc(c.work_types?.name || "Todos")}</span></td>
                  <td data-label="Estado"><span class="badge ${c.is_active !== false ? "badge-ok" : "badge-neutral"}">${c.is_active !== false ? "Ativa" : "Inativa"}</span></td>
                  <td data-label="Ações" style="text-align:right;">
                    <span class="cfg-row-actions">
                      <button type="button" class="btn-secondary" data-cfg-edit-chk="${c.id}">✏️</button>
                      <button type="button" class="btn-secondary" data-cfg-toggle-chk="${c.id}" data-active="${c.is_active !== false}">${c.is_active !== false ? "Inativar" : "Ativar"}</button>
                      <button type="button" class="btn-danger-sm" data-cfg-del-chk="${c.id}" title="Apagar">🗑️</button>
                    </span>
                  </td>
                </tr>`).join("") || `<tr><td colspan="6" class="muted">Nenhuma pergunta configurada.</td></tr>`}
            </tbody>
          </table>
        </div>`;
      return;
    }

    if (type === "cargos") {
      titleEl.textContent = "👥 Cargos e Funções";
      subEl.textContent = "Catálogo de cargos de Recursos Humanos, perfil por defeito e permissões de liderança.";
      const roleOpts = Object.entries(APP_ROLE_LABELS).map(([k, lbl]) => `<option value="${k}">${esc(lbl)}</option>`).join("");
      body.innerHTML = `
        <form id="cfg-form-cargo" class="cfg-inline-form">
          <input type="hidden" id="cfg-cargo-id" value="">
          <label style="flex:2 1 200px;">Nome do Cargo *<input id="cfg-cargo-name" type="text" placeholder="Ex: Técnico de Segurança" required></label>
          <label style="flex:1 1 140px;">Perfil por Defeito<select id="cfg-cargo-role">${roleOpts}</select></label>
          <label style="flex:0 1 auto;flex-direction:row;align-items:center;gap:6px;padding-bottom:8px;">
            <input id="cfg-cargo-leader" type="checkbox"> Líder de Equipa
          </label>
          <label style="flex:0 1 auto;flex-direction:row;align-items:center;gap:6px;padding-bottom:8px;">
            <input id="cfg-cargo-cloak" type="checkbox" checked> Ocultar Valores (€)
          </label>
          <div class="cfg-form-actions">
            <button type="submit" id="cfg-cargo-submit" class="btn-blue">Adicionar</button>
            <button type="button" id="cfg-cargo-cancel" class="btn-secondary" hidden>Cancelar</button>
          </div>
        </form>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-cargos" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-cargos" class="visually-hidden">Cargos e Funções</caption>
            <thead><tr><th>Código</th><th>Nome do Cargo</th><th>Perfil App</th><th>Líder</th><th>Cloak (€)</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${f.jobTitles.map((jt) => `
                <tr>
                  <td><code>${esc(jt.code || "—")}</code></td>
                  <th>${esc(jt.name)}</th>
                  <td data-label="Perfil App"><span class="badge badge-neutral">${esc(APP_ROLE_LABELS[jt.default_app_role] || jt.default_app_role)}</span></td>
                  <td data-label="Líder">${jt.is_team_leader ? `<span class="badge badge-ok">Sim</span>` : `<span class="muted">Não</span>`}</td>
                  <td data-label="Cloak">${jt.financial_cloak ? "Oculto" : "Visível"}</td>
                  <td data-label="Ações" style="text-align:right;">
                    <button type="button" class="btn-secondary" data-cfg-edit-cargo="${jt.id}">✏️ Editar</button>
                  </td>
                </tr>`).join("") || `<tr><td colspan="6" class="muted">Nenhum cargo configurado.</td></tr>`}
            </tbody>
          </table>
        </div>`;
      return;
    }

    if (type === "tipos_recurso") {
      titleEl.textContent = "📦 Tipos de Logística / Recurso";
      subEl.textContent = "Categorias de recursos e indicação se exigem controlo financeiro.";
      body.innerHTML = `
        <form id="cfg-form-tipo" class="cfg-inline-form">
          <input type="hidden" id="cfg-tipo-id" value="">
          <label style="flex:2 1 220px;">Nome do Tipo *<input id="cfg-tipo-name" type="text" placeholder="Ex: Consumível, Equipamento, Subempreitada" required></label>
          <label style="flex:1 1 180px;">Exige Financeiro?
            <select id="cfg-tipo-fin">
              <option value="true">Exige Financeiro: SIM</option>
              <option value="false">Exige Financeiro: NÃO</option>
            </select>
          </label>
          <div class="cfg-form-actions">
            <button type="submit" id="cfg-tipo-submit" class="btn-blue">Adicionar Tipo</button>
            <button type="button" id="cfg-tipo-cancel" class="btn-secondary" hidden>Cancelar</button>
          </div>
        </form>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-tipos" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-tipos" class="visually-hidden">Tipos de Logística</caption>
            <thead><tr><th>ID</th><th>Nome do Tipo</th><th>Exige Financeiro?</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${f.resourceTypes.map((t) => `
                <tr>
                  <td><code>${esc(t.id)}</code></td>
                  <th>${esc(t.name)}</th>
                  <td data-label="Exige Financeiro"><span class="badge ${t.requires_financial ? "badge-warn" : "badge-neutral"}">${t.requires_financial ? "SIM" : "NÃO"}</span></td>
                  <td data-label="Ações" style="text-align:right;">
                    <span class="cfg-row-actions">
                      <button type="button" class="btn-secondary" data-cfg-edit-tipo="${esc(t.id)}">✏️ Editar</button>
                      <button type="button" class="btn-danger-sm" data-cfg-del-tipo="${esc(t.id)}">🗑️</button>
                    </span>
                  </td>
                </tr>`).join("") || `<tr><td colspan="4" class="muted">Nenhum tipo de logística configurado.</td></tr>`}
            </tbody>
          </table>
        </div>`;
      return;
    }

    if (type === "locais") {
      titleEl.textContent = "🚚 Viaturas e Armazéns";
      subEl.textContent = "Inventário de armazéns fixos e frota automóvel (carrinhas) para Guias e Stock.";
      const locs = f.locations.filter((l) => l.location_type === "warehouse" || l.location_type === "van");
      body.innerHTML = `
        <form id="cfg-form-loc" class="cfg-inline-form">
          <input type="hidden" id="cfg-loc-id" value="">
          <label style="flex:1 1 150px;">Tipo
            <select id="cfg-loc-type">
              <option value="van">🚐 Viatura (Carrinha)</option>
              <option value="warehouse">🏢 Armazém Fixo</option>
            </select>
          </label>
          <label style="flex:2 1 220px;">Nome da Localização *<input id="cfg-loc-name" type="text" placeholder="Ex: Carrinha 01 ou Armazém Norte" required></label>
          <label style="flex:2 1 220px;">Morada / Descarga<input id="cfg-loc-addr" type="text" placeholder="Rua Terceira Idade 155 Arm 2, 2645-260 Alcabideche"></label>
          <div class="cfg-form-actions">
            <button type="submit" id="cfg-loc-submit" class="btn-blue">+ Adicionar Local</button>
            <button type="button" id="cfg-loc-cancel" class="btn-secondary" hidden>Cancelar</button>
          </div>
        </form>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-locs" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-locs" class="visually-hidden">Viaturas e Armazéns</caption>
            <thead><tr><th>Código</th><th>Tipo</th><th>Nome</th><th>Estado</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${locs.map((l) => `
                <tr class="${l.status !== "active" ? "cfg-row-inactive" : ""}">
                  <td><code>${esc(l.location_code)}</code></td>
                  <td data-label="Tipo">${l.location_type === "van" ? "🚐 Viatura" : "🏢 Armazém"}</td>
                  <th>${esc(l.name)}</th>
                  <td data-label="Estado"><span class="badge ${l.status === "active" ? "badge-ok" : "badge-neutral"}">${l.status === "active" ? "Ativo" : "Inativo"}</span></td>
                  <td data-label="Ações" style="text-align:right;">
                    <span class="cfg-row-actions">
                      <button type="button" class="btn-secondary" data-cfg-edit-loc="${l.id}">✏️ Editar</button>
                      <button type="button" class="${l.status === "active" ? "btn-danger-sm" : "btn-secondary"}" data-cfg-toggle-loc="${l.id}" data-status="${l.status}">${l.status === "active" ? "Inativar" : "Reativar"}</button>
                    </span>
                  </td>
                </tr>`).join("") || `<tr><td colspan="5" class="muted">Nenhuma viatura ou armazém encontrado.</td></tr>`}
            </tbody>
          </table>
        </div>`;
      return;
    }

    if (type === "custos_indiretos") {
      titleEl.textContent = "💸 Custos Indiretos";
      subEl.textContent = "Base de custos indiretos disponíveis para cálculo nos Orçamentos.";
      const calcOpts = Object.entries(CALC_TYPE_LABELS).map(([k, lbl]) => `<option value="${k}">${esc(lbl)}</option>`).join("");
      body.innerHTML = `
        <div class="cfg-info-banner">
          <strong>Variável (Por Dia / Noite / Refeição):</strong> Escala com a duração ou equipa da obra.<br>
          <strong>Fixo:</strong> Valor global ou por unidade independente do nº de trabalhadores.
        </div>
        <form id="cfg-form-ic" class="cfg-inline-form">
          <input type="hidden" id="cfg-ic-id" value="">
          <label style="flex:2 1 180px;">Nome *<input id="cfg-ic-name" type="text" placeholder="Ex: Hotel, Ajudas de Custo" required></label>
          <label style="flex:0 1 100px;">Unidade *<input id="cfg-ic-unit" type="text" placeholder="Noite, Km" required></label>
          <label style="flex:0 1 110px;">Custo Base (€) *<input id="cfg-ic-cost" type="number" step="0.01" placeholder="25.00" required></label>
          <label style="flex:1 1 150px;">Tipo Cálculo<select id="cfg-ic-calc">${calcOpts}</select></label>
          <div class="cfg-form-actions">
            <button type="submit" id="cfg-ic-submit" class="btn-blue">Adicionar</button>
            <button type="button" id="cfg-ic-cancel" class="btn-secondary" hidden>Cancelar</button>
          </div>
        </form>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-ic" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-ic" class="visually-hidden">Custos Indiretos</caption>
            <thead><tr><th>Nome do Custo</th><th>Unidade</th><th style="text-align:right;">Custo Base (€)</th><th>Tipo Cálculo</th><th>Estado</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${f.indirectCosts.map((c) => `
                <tr class="${c.is_active === false ? "cfg-row-inactive" : ""}">
                  <th>${esc(c.name)}</th>
                  <td data-label="Unidade"><span class="badge badge-neutral">${esc(c.unit)}</span></td>
                  <td data-label="Custo Base" style="text-align:right;"><strong>${fmtEur(c.unit_cost)}</strong></td>
                  <td data-label="Tipo">${esc(CALC_TYPE_LABELS[c.calc_type] || c.calc_type)}</td>
                  <td data-label="Estado"><span class="badge ${c.is_active !== false ? "badge-ok" : "badge-neutral"}">${c.is_active !== false ? "Ativo" : "Inativo"}</span></td>
                  <td data-label="Ações" style="text-align:right;">
                    <span class="cfg-row-actions">
                      <button type="button" class="btn-secondary" data-cfg-edit-ic="${c.id}">✏️ Editar</button>
                      <button type="button" class="btn-secondary" data-cfg-toggle-ic="${c.id}" data-active="${c.is_active !== false}">${c.is_active !== false ? "Inativar" : "Ativar"}</button>
                    </span>
                  </td>
                </tr>`).join("") || `<tr><td colspan="6" class="muted">Nenhum custo indireto configurado.</td></tr>`}
            </tbody>
          </table>
        </div>`;
      return;
    }

    if (type === "pagamentos") {
      titleEl.textContent = "💳 Condições de Pagamento";
      subEl.textContent = "Regras financeiras para Propostas Comerciais e clientes.";

      if (activePayEditId !== null) {
        const item = activePayEditId === "NEW"
          ? { id: "", code: "", short_label: "", long_clause_text: "", applicable_wt_codes: ["Todos"], default_wt_codes: [] }
          : (f.paymentTerms.find((p) => p.id === activePayEditId) || { id: "", code: "", short_label: "", long_clause_text: "", applicable_wt_codes: ["Todos"], default_wt_codes: [] });

        const appSet = new Set((item.applicable_wt_codes || []).map((s) => String(s).toLowerCase()));
        const defSet = new Set((item.default_wt_codes || []).map((s) => String(s).toLowerCase()));
        const wtNames = f.workTypes.map((w) => w.name);

        const buildChks = (cls, set) =>
          `<label><input type="checkbox" class="${cls}" value="Todos" ${set.has("todos") || set.size === 0 && cls === "cfg-pay-app" ? "checked" : ""}> Todos</label>` +
          wtNames.map((n) => `<label><input type="checkbox" class="${cls}" value="${esc(n)}" ${set.has(n.toLowerCase()) ? "checked" : ""}> ${esc(n)}</label>`).join("");

        body.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <h4 style="margin:0;">${activePayEditId === "NEW" ? "✨ Nova Condição de Pagamento" : `✏️ Editar ${esc(item.code)}`}</h4>
            <button type="button" class="btn-secondary" id="btn-cfg-pay-back">⬅ Voltar à Lista</button>
          </div>
          <form id="cfg-form-pay" class="stack">
            <input type="hidden" id="cfg-pay-id" value="${esc(item.id)}">
            <label>Opção Curta (Visível no UI) *
              <input id="cfg-pay-short" type="text" value="${esc(item.short_label)}" placeholder="Ex: 50% Adjudicação / 50% Conclusão" required>
            </label>
            <label>Texto Legal Longo (Impresso no PDF da Proposta) *
              <textarea id="cfg-pay-long" rows="4" placeholder="Ex: ➢ 50% com a adjudicação..." required>${esc(item.long_clause_text)}</textarea>
            </label>
            <div>
              <div style="font-size:0.8rem;font-weight:700;color:#475569;margin-bottom:6px;">Work Types Aplicáveis:</div>
              <div class="cfg-chk-group">${buildChks("cfg-pay-app", appSet)}</div>
            </div>
            <div>
              <div style="font-size:0.8rem;font-weight:700;color:#475569;margin-bottom:6px;">Pré-Selecionado por Defeito:</div>
              <div class="cfg-chk-group">${buildChks("cfg-pay-def", defSet)}</div>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--border);">
              <button type="button" class="btn-secondary" id="btn-cfg-pay-cancel">Cancelar</button>
              <button type="submit" class="btn-blue">💾 Guardar Condição</button>
            </div>
          </form>`;
        return;
      }

      body.innerHTML = `
        <div style="display:flex;justify-content:flex-end;margin-bottom:12px;">
          <button type="button" class="btn-blue" id="btn-cfg-pay-new">+ Nova Condição</button>
        </div>
        <div tabindex="0" role="region" aria-labelledby="cfg-cap-pay" class="table-wrapper">
          <table class="data-table">
            <caption id="cfg-cap-pay" class="visually-hidden">Condições de Pagamento</caption>
            <thead><tr><th>Código</th><th>Resumo</th><th>Cláusula</th><th>Aplicável a</th><th>Estado</th><th style="text-align:right;">Ações</th></tr></thead>
            <tbody>
              ${f.paymentTerms.map((pt) => `
                <tr class="${pt.is_active === false ? "cfg-row-inactive" : ""}">
                  <th><code>${esc(pt.code)}</code></th>
                  <td data-label="Resumo"><strong>${esc(pt.short_label)}</strong></td>
                  <td data-label="Cláusula" style="white-space:normal;max-width:340px;">${esc(pt.long_clause_text)}</td>
                  <td data-label="Aplicável a" style="white-space:normal;">${esc((pt.applicable_wt_codes || []).join(", ") || "Todos")}</td>
                  <td data-label="Estado"><span class="badge ${pt.is_active !== false ? "badge-ok" : "badge-neutral"}">${pt.is_active !== false ? "Ativa" : "Inativa"}</span></td>
                  <td data-label="Ações" style="text-align:right;">
                    <span class="cfg-row-actions">
                      <button type="button" class="btn-secondary" data-cfg-edit-pay="${pt.id}">✏️ Editar</button>
                      <button type="button" class="btn-secondary" data-cfg-toggle-pay="${pt.id}" data-active="${pt.is_active !== false}">${pt.is_active !== false ? "Inativar" : "Ativar"}</button>
                    </span>
                  </td>
                </tr>`).join("") || `<tr><td colspan="6" class="muted">Sem condições de pagamento configuradas.</td></tr>`}
            </tbody>
          </table>
        </div>`;
    }
  }

  async function saveResourceTypesCatalog(nextList) {
    const { error } = await supabase.from("system_settings").upsert({
      key: "resource_types_catalog",
      value_json: nextList,
      description: "Catálogo de Tipos de Logística / Recurso (legado DB-Tipo_Recurso)",
      updated_by: coreState.employee?.id || null
    });
    if (error) { alert("Erro ao guardar tipos de logística: " + error.message); return; }
    await loadFinanceData();
  }

  // Light-dismiss fallback for browsers without native <dialog closedby="any"> (e.g., Safari)
  const cfgDlg = $("dlg-config");
  if (cfgDlg) {
    $("btn-cfg-close")?.addEventListener("click", () => cfgDlg.close());
    $("btn-cfg-done")?.addEventListener("click", () => cfgDlg.close());
    cfgDlg.addEventListener("close", () => {
      activeCfgModal = null;
      activePayEditId = null;
    });
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      cfgDlg.addEventListener("click", (event) => {
        if (event.target !== cfgDlg) return;
        const rect = cfgDlg.getBoundingClientRect();
        const isDialogContent = (
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width
        );
        if (!isDialogContent) cfgDlg.close();
      });
    }
  }

  $("btn-cfg-refresh")?.addEventListener("click", loadFinanceData);

  $("cfg-cards-grid")?.addEventListener("click", (e) => {
    const card = e.target.closest("[data-cfg-open]");
    if (!card) return;
    openConfigModal(card.dataset.cfgOpen);
  });

  $("dlg-cfg-body")?.addEventListener("change", (e) => {
    if (e.target.id === "cfg-chk-type") {
      const wrap = $("cfg-chk-opts-wrap");
      if (wrap) wrap.hidden = e.target.value !== "Múltipla Escolha";
    }
  });

  $("dlg-cfg-body")?.addEventListener("submit", async (e) => {
    const form = e.target.closest("form");
    if (!form) return;
    e.preventDefault();

    if (form.id === "cfg-form-zona") {
      const id = $("cfg-zona-id").value;
      const name = $("cfg-zona-name").value.trim();
      if (!name) return;
      const { error } = id
        ? await supabase.from("zones").update({ name }).eq("id", id)
        : await supabase.from("zones").insert({ name, is_active: true });
      if (error) { alert("Erro ao guardar zona: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    if (form.id === "cfg-form-wt") {
      const id = $("cfg-wt-id").value;
      const payload = {
        code: $("cfg-wt-code").value.trim(),
        name: $("cfg-wt-name").value.trim(),
        code_range_min: $("cfg-wt-min").value !== "" ? Number($("cfg-wt-min").value) : null,
        code_range_max: $("cfg-wt-max").value !== "" ? Number($("cfg-wt-max").value) : null,
        sort_order: Number($("cfg-wt-order").value || 0)
      };
      const { error } = id
        ? await supabase.from("work_types").update(payload).eq("id", id)
        : await supabase.from("work_types").insert({ ...payload, is_active: true });
      if (error) { alert("Erro ao guardar Tipo de Obra: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    if (form.id === "cfg-form-elem") {
      const id = $("cfg-elem-id").value;
      const name = $("cfg-elem-name").value.trim();
      if (!name) return;
      const { error } = id
        ? await supabase.from("structural_elements").update({ name }).eq("id", id)
        : await supabase.from("structural_elements").insert({ name, is_active: true });
      if (error) { alert("Erro ao guardar elemento: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    if (form.id === "cfg-form-unit") {
      const symbol = $("cfg-unit-symbol").value.trim();
      const name = $("cfg-unit-name").value.trim() || null;
      if (!symbol) return;
      const { error } = await supabase.from("units").insert({ symbol, name });
      if (error) { alert("Erro ao adicionar unidade: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    if (form.id === "cfg-form-chk") {
      const id = $("cfg-chk-id").value;
      const baseType = $("cfg-chk-type").value;
      const customOpts = ($("cfg-chk-opts")?.value || "").trim();
      const answer_type = baseType === "Múltipla Escolha" && customOpts
        ? `Múltipla Escolha: ${customOpts}`
        : baseType;
      const payload = {
        question_text: $("cfg-chk-text").value.trim(),
        answer_type,
        phase: $("cfg-chk-phase").value,
        work_type_id: $("cfg-chk-wt").value || null,
        sort_order: Number($("cfg-chk-order").value || 0)
      };
      const { error } = id
        ? await supabase.from("checklist_questions").update(payload).eq("id", id)
        : await supabase.from("checklist_questions").insert({ ...payload, is_active: true });
      if (error) { alert("Erro ao guardar pergunta: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    if (form.id === "cfg-form-cargo") {
      const id = $("cfg-cargo-id").value;
      const name = $("cfg-cargo-name").value.trim();
      if (!name) return;
      const payload = {
        name,
        default_app_role: $("cfg-cargo-role").value,
        is_team_leader: $("cfg-cargo-leader").checked,
        financial_cloak: $("cfg-cargo-cloak").checked
      };
      const { error } = id
        ? await supabase.from("job_titles").update(payload).eq("id", id)
        : await supabase.from("job_titles").insert({ ...payload, code: `CRG-${Date.now().toString().slice(-6)}` });
      if (error) { alert("Erro ao guardar cargo: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    if (form.id === "cfg-form-tipo") {
      const editId = $("cfg-tipo-id").value;
      const name = $("cfg-tipo-name").value.trim();
      const requires_financial = $("cfg-tipo-fin").value === "true";
      if (!name) return;
      let next;
      if (editId) {
        next = f.resourceTypes.map((t) => (t.id === editId ? { ...t, name, requires_financial } : t));
      } else {
        const maxNum = f.resourceTypes.reduce((m, t) => {
          const n = parseInt(String(t.id || "").replace(/\D+/g, ""), 10);
          return !isNaN(n) && n > m ? n : m;
        }, 0);
        next = [...f.resourceTypes, { id: `TIP-${String(maxNum + 1).padStart(3, "0")}`, name, requires_financial }];
      }
      await saveResourceTypesCatalog(next);
      return;
    }

    if (form.id === "cfg-form-loc") {
      const id = $("cfg-loc-id").value;
      const location_type = $("cfg-loc-type").value;
      const name = $("cfg-loc-name").value.trim();
      const addr = $("cfg-loc-addr").value.trim() || "Rua Terceira Idade 155 Arm 2, 2645-260 Alcabideche";
      if (!name) return;
      if (id) {
        const { error } = await supabase.from("locations").update({ location_type, name, discharge_address: addr }).eq("id", id);
        if (error) { alert("Erro ao atualizar local: " + error.message); return; }
      } else {
        const prefix = location_type === "van" ? "VAN-" : "LOC-";
        const maxNum = f.locations.reduce((m, l) => {
          const code = String(l.location_code || "");
          if (!code.startsWith(prefix)) return m;
          const n = parseInt(code.slice(prefix.length), 10);
          return !isNaN(n) && n > m ? n : m;
        }, 0);
        const location_code = `${prefix}${String(maxNum + 1).padStart(3, "0")}`;
        const { error } = await supabase.from("locations").insert({
          location_code,
          location_type,
          name,
          status: "active",
          legal_entity_name: "CONCRETECARE LDA",
          legal_nif: "518 494 071",
          hq_address: "Rua Terceira Idade 155 Arm 2, 2645-260 Alcabideche",
          discharge_address: addr
        });
        if (error) { alert("Erro ao criar local: " + error.message); return; }
      }
      await loadFinanceData();
      return;
    }

    if (form.id === "cfg-form-ic") {
      const id = $("cfg-ic-id").value;
      const payload = {
        name: $("cfg-ic-name").value.trim(),
        unit: $("cfg-ic-unit").value.trim(),
        unit_cost: Number($("cfg-ic-cost").value || 0),
        calc_type: $("cfg-ic-calc").value
      };
      const { error } = id
        ? await supabase.from("indirect_cost_types").update(payload).eq("id", id)
        : await supabase.from("indirect_cost_types").insert({ ...payload, is_active: true });
      if (error) { alert("Erro ao guardar custo indireto: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    if (form.id === "cfg-form-pay") {
      const id = $("cfg-pay-id").value;
      const short_label = $("cfg-pay-short").value.trim();
      const long_clause_text = $("cfg-pay-long").value.trim();
      if (!short_label || !long_clause_text) return;
      const app = Array.from(form.querySelectorAll(".cfg-pay-app:checked")).map((c) => c.value);
      const def = Array.from(form.querySelectorAll(".cfg-pay-def:checked")).map((c) => c.value);
      const payload = {
        short_label,
        long_clause_text,
        applicable_wt_codes: app.length ? app : ["Todos"],
        default_wt_codes: def
      };
      if (id) {
        const { error } = await supabase.from("payment_terms").update(payload).eq("id", id);
        if (error) { alert("Erro ao atualizar condição: " + error.message); return; }
      } else {
        const maxNum = f.paymentTerms.reduce((m, p) => {
          const code = String(p.code || "");
          if (!code.startsWith("PAY-")) return m;
          const n = parseInt(code.slice(4), 10);
          return !isNaN(n) && n > m ? n : m;
        }, 0);
        const code = `PAY-${String(maxNum + 1).padStart(3, "0")}`;
        const { error } = await supabase.from("payment_terms").insert({ ...payload, code, is_active: true });
        if (error) { alert("Erro ao criar condição: " + error.message); return; }
      }
      activePayEditId = null;
      await loadFinanceData();
    }
  });

  $("dlg-cfg-body")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;

    // Cancel inline edit buttons
    if (btn.id === "cfg-zona-cancel" || btn.id === "cfg-wt-cancel" || btn.id === "cfg-elem-cancel" ||
        btn.id === "cfg-chk-cancel" || btn.id === "cfg-cargo-cancel" || btn.id === "cfg-tipo-cancel" ||
        btn.id === "cfg-loc-cancel" || btn.id === "cfg-ic-cancel") {
      renderConfigModalBody(activeCfgModal);
      return;
    }

    // Zonas
    if (btn.dataset.cfgEditZona) {
      const z = f.zones.find((x) => x.id === btn.dataset.cfgEditZona);
      if (!z) return;
      $("cfg-zona-id").value = z.id;
      $("cfg-zona-name").value = z.name;
      $("cfg-zona-submit").textContent = "💾 Atualizar";
      $("cfg-zona-cancel").hidden = false;
      $("cfg-zona-name").focus();
      return;
    }
    if (btn.dataset.cfgToggleZona) {
      const next = btn.dataset.active !== "true";
      const { error } = await supabase.from("zones").update({ is_active: next }).eq("id", btn.dataset.cfgToggleZona);
      if (error) { alert("Erro: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    // Work Types
    if (btn.dataset.cfgEditWt) {
      const wt = f.workTypes.find((x) => x.id === btn.dataset.cfgEditWt);
      if (!wt) return;
      $("cfg-wt-id").value = wt.id;
      $("cfg-wt-code").value = wt.code || "";
      $("cfg-wt-name").value = wt.name || "";
      $("cfg-wt-min").value = wt.code_range_min ?? "";
      $("cfg-wt-max").value = wt.code_range_max ?? "";
      $("cfg-wt-order").value = wt.sort_order ?? 0;
      $("cfg-wt-submit").textContent = "💾 Atualizar";
      $("cfg-wt-cancel").hidden = false;
      $("cfg-wt-name").focus();
      return;
    }
    if (btn.dataset.cfgToggleWt) {
      const next = btn.dataset.active !== "true";
      const { error } = await supabase.from("work_types").update({ is_active: next }).eq("id", btn.dataset.cfgToggleWt);
      if (error) { alert("Erro: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    // Elementos & Units
    if (btn.dataset.cfgEditElem) {
      const el = f.elements.find((x) => x.id === btn.dataset.cfgEditElem);
      if (!el) return;
      $("cfg-elem-id").value = el.id;
      $("cfg-elem-name").value = el.name;
      $("cfg-elem-submit").textContent = "💾 Atualizar";
      $("cfg-elem-cancel").hidden = false;
      $("cfg-elem-name").focus();
      return;
    }
    if (btn.dataset.cfgToggleElem) {
      const next = btn.dataset.active !== "true";
      const { error } = await supabase.from("structural_elements").update({ is_active: next }).eq("id", btn.dataset.cfgToggleElem);
      if (error) { alert("Erro: " + error.message); return; }
      await loadFinanceData();
      return;
    }
    if (btn.dataset.cfgDelUnit) {
      if (!confirm("Remover esta unidade de medida?")) return;
      const { error } = await supabase.from("units").delete().eq("id", btn.dataset.cfgDelUnit);
      if (error) { alert("Erro: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    // Checklist
    if (btn.dataset.cfgEditChk) {
      const c = f.checklists.find((x) => x.id === btn.dataset.cfgEditChk);
      if (!c) return;
      $("cfg-chk-id").value = c.id;
      $("cfg-chk-text").value = c.question_text || "";
      const rawType = String(c.answer_type || "Sim/Não");
      if (rawType.startsWith("Múltipla Escolha")) {
        $("cfg-chk-type").value = "Múltipla Escolha";
        $("cfg-chk-opts-wrap").hidden = false;
        $("cfg-chk-opts").value = rawType.includes(":") ? rawType.split(":").slice(1).join(":").trim() : "";
      } else {
        $("cfg-chk-type").value = rawType;
        $("cfg-chk-opts-wrap").hidden = true;
        $("cfg-chk-opts").value = "";
      }
      $("cfg-chk-phase").value = c.phase || "vistoria";
      $("cfg-chk-wt").value = c.work_type_id || "";
      $("cfg-chk-order").value = c.sort_order ?? 0;
      $("cfg-chk-submit").textContent = "💾 Atualizar";
      $("cfg-chk-cancel").hidden = false;
      $("cfg-chk-text").focus();
      return;
    }
    if (btn.dataset.cfgToggleChk) {
      const next = btn.dataset.active !== "true";
      const { error } = await supabase.from("checklist_questions").update({ is_active: next }).eq("id", btn.dataset.cfgToggleChk);
      if (error) { alert("Erro: " + error.message); return; }
      await loadFinanceData();
      return;
    }
    if (btn.dataset.cfgDelChk) {
      if (!confirm("Tem a certeza que deseja apagar esta pergunta da checklist?")) return;
      const { error } = await supabase.from("checklist_questions").delete().eq("id", btn.dataset.cfgDelChk);
      if (error) { alert("Erro ao apagar pergunta: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    // Cargos
    if (btn.dataset.cfgEditCargo) {
      const jt = f.jobTitles.find((x) => x.id === btn.dataset.cfgEditCargo);
      if (!jt) return;
      $("cfg-cargo-id").value = jt.id;
      $("cfg-cargo-name").value = jt.name || "";
      $("cfg-cargo-role").value = jt.default_app_role || "operacional";
      $("cfg-cargo-leader").checked = !!jt.is_team_leader;
      $("cfg-cargo-cloak").checked = jt.financial_cloak !== false;
      $("cfg-cargo-submit").textContent = "💾 Atualizar";
      $("cfg-cargo-cancel").hidden = false;
      $("cfg-cargo-name").focus();
      return;
    }

    // Tipos de Logística
    if (btn.dataset.cfgEditTipo) {
      const t = f.resourceTypes.find((x) => x.id === btn.dataset.cfgEditTipo);
      if (!t) return;
      $("cfg-tipo-id").value = t.id;
      $("cfg-tipo-name").value = t.name;
      $("cfg-tipo-fin").value = t.requires_financial ? "true" : "false";
      $("cfg-tipo-submit").textContent = "💾 Atualizar";
      $("cfg-tipo-cancel").hidden = false;
      $("cfg-tipo-name").focus();
      return;
    }
    if (btn.dataset.cfgDelTipo) {
      if (!confirm("Remover este Tipo de Logística?")) return;
      await saveResourceTypesCatalog(f.resourceTypes.filter((x) => x.id !== btn.dataset.cfgDelTipo));
      return;
    }

    // Locais (Viaturas e Armazéns)
    if (btn.dataset.cfgEditLoc) {
      const l = f.locations.find((x) => x.id === btn.dataset.cfgEditLoc);
      if (!l) return;
      $("cfg-loc-id").value = l.id;
      $("cfg-loc-type").value = l.location_type === "van" ? "van" : "warehouse";
      $("cfg-loc-name").value = l.name || "";
      $("cfg-loc-addr").value = l.discharge_address || l.hq_address || "";
      $("cfg-loc-submit").textContent = "💾 Atualizar";
      $("cfg-loc-cancel").hidden = false;
      $("cfg-loc-name").focus();
      return;
    }
    if (btn.dataset.cfgToggleLoc) {
      const nextStatus = btn.dataset.status === "active" ? "inactive" : "active";
      const { error } = await supabase.from("locations").update({ status: nextStatus }).eq("id", btn.dataset.cfgToggleLoc);
      if (error) { alert("Erro ao alterar estado do local: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    // Custos Indiretos
    if (btn.dataset.cfgEditIc) {
      const c = f.indirectCosts.find((x) => x.id === btn.dataset.cfgEditIc);
      if (!c) return;
      $("cfg-ic-id").value = c.id;
      $("cfg-ic-name").value = c.name || "";
      $("cfg-ic-unit").value = c.unit || "";
      $("cfg-ic-cost").value = Number(c.unit_cost || 0).toFixed(2);
      $("cfg-ic-calc").value = c.calc_type || "fixed";
      $("cfg-ic-submit").textContent = "💾 Atualizar";
      $("cfg-ic-cancel").hidden = false;
      $("cfg-ic-name").focus();
      return;
    }
    if (btn.dataset.cfgToggleIc) {
      const next = btn.dataset.active !== "true";
      const { error } = await supabase.from("indirect_cost_types").update({ is_active: next }).eq("id", btn.dataset.cfgToggleIc);
      if (error) { alert("Erro: " + error.message); return; }
      await loadFinanceData();
      return;
    }

    // Condições de Pagamento
    if (btn.id === "btn-cfg-pay-new") {
      activePayEditId = "NEW";
      renderConfigModalBody("pagamentos");
      return;
    }
    if (btn.id === "btn-cfg-pay-back" || btn.id === "btn-cfg-pay-cancel") {
      activePayEditId = null;
      renderConfigModalBody("pagamentos");
      return;
    }
    if (btn.dataset.cfgEditPay) {
      activePayEditId = btn.dataset.cfgEditPay;
      renderConfigModalBody("pagamentos");
      return;
    }
    if (btn.dataset.cfgTogglePay) {
      const next = btn.dataset.active !== "true";
      const { error } = await supabase.from("payment_terms").update({ is_active: next }).eq("id", btn.dataset.cfgTogglePay);
      if (error) { alert("Erro: " + error.message); return; }
      await loadFinanceData();
    }
  });

  // ==================== EVENTS & MODALS ====================
  $("econ-search")?.addEventListener("input", renderEconomato);
  $("cc-obra-select")?.addEventListener("change", renderCostCenter);
  $("fin-search")?.addEventListener("input", renderFinanceiro);
  $("exp-search")?.addEventListener("input", renderExpenses);
  $("btn-fin-refresh")?.addEventListener("click", loadFinanceData);

  document.querySelectorAll("[data-fin-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.finTab;
      document.querySelectorAll("[data-fin-tab]").forEach((b) => {
        const a = b.dataset.finTab === tab;
        b.className = "pipe-tab" + (a ? " active-orc" : "");
        b.setAttribute("aria-selected", String(a));
      });
      $("fin-panel-kanban").hidden = tab !== "kanban";
      $("fin-panel-faturas").hidden = tab !== "faturas";
    });
  });

  $("admin-kanban-board")?.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-admin-status]");
    if (!sel) return;
    const { error } = await supabase.from("obras").update({ status: sel.value }).eq("id", sel.dataset.adminStatus);
    if (error) { alert("Erro ao mudar estado: " + error.message); return; }
    await (coreState.refreshAll ? coreState.refreshAll() : loadFinanceData());
  });

  $("admin-kanban-board")?.addEventListener("click", async (e) => {
    const advBtn = e.target.closest("[data-admin-advance]");
    if (advBtn) {
      const [obraId, nextStatus] = advBtn.dataset.adminAdvance.split(":");
      const { error } = await supabase.from("obras").update({ status: nextStatus }).eq("id", obraId);
      if (error) { alert("Erro: " + error.message); return; }
      await (coreState.refreshAll ? coreState.refreshAll() : loadFinanceData());
      return;
    }
    const invBtn = e.target.closest("[data-admin-invoice]");
    if (invBtn) {
      $("form-new-invoice").reset();
      $("inv-issued").value = new Date().toISOString().slice(0, 10);
      $("inv-obra").innerHTML = (coreState.obras || []).map((o) => `<option value="${o.id}">${esc(o.obra_code)} — ${esc(o.project_name)}</option>`).join("");
      $("inv-obra").value = invBtn.dataset.adminInvoice;
      $("dlg-new-invoice").showModal();
    }
  });

  // Stock Movement modal
  $("btn-new-stock-mov")?.addEventListener("click", () => {
    $("form-new-stock-mov").reset();
    $("sm-item").innerHTML = f.items.map((it) => `<option value="${it.id}">${esc(it.name)} (${esc(it.resource_code || it.unit)})</option>`).join("");
    const locOpts = f.locations.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join("");
    $("sm-origin").innerHTML = `<option value="">— Fornecedor / Externo —</option>${locOpts}`;
    $("sm-dest").innerHTML = `<option value="">— Consumo / Obra —</option>${locOpts}`;
    $("dlg-new-stock-mov").showModal();
  });

  $("form-new-stock-mov")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await supabase.from("stock_movements").insert({
      movement_type: $("sm-type").value,
      resource_id: $("sm-item").value,
      quantity: Number($("sm-qty").value),
      origin_location_id: $("sm-origin").value || null,
      destination_location_id: $("sm-dest").value || null,
      notes: $("sm-notes").value.trim() || null,
      performed_by_id: coreState.employee?.id || null
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("dlg-new-stock-mov").close();
    await loadFinanceData();
  });

  // New Invoice modal
  $("btn-new-invoice")?.addEventListener("click", () => {
    $("form-new-invoice").reset();
    $("inv-issued").value = new Date().toISOString().slice(0, 10);
    $("inv-obra").innerHTML = (coreState.obras || []).map((o) => `<option value="${o.id}">${esc(o.obra_code)} — ${esc(o.project_name)}</option>`).join("");
    $("dlg-new-invoice").showModal();
  });

  $("form-new-invoice")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const status = $("inv-status").value;
    const { error } = await supabase.from("invoices").insert({
      invoice_code: $("inv-code").value.trim(),
      obra_id: $("inv-obra").value,
      description: $("inv-desc").value.trim(),
      amount: Number($("inv-amount").value),
      issued_at: $("inv-issued").value,
      due_at: $("inv-due").value || null,
      paid_at: status === "pago" ? new Date().toISOString().slice(0, 10) : null,
      status,
      created_by_id: coreState.employee?.id || null
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("dlg-new-invoice").close();
    await (coreState.refreshAll ? coreState.refreshAll() : loadFinanceData());
  });

  // Mark Invoice Paid
  $("fin-tbody")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-pay-inv]");
    if (!btn) return;
    const { error } = await supabase.from("invoices").update({
      status: "pago",
      paid_at: new Date().toISOString().slice(0, 10)
    }).eq("id", btn.dataset.payInv);
    if (error) { alert("Erro: " + error.message); return; }
    await (coreState.refreshAll ? coreState.refreshAll() : loadFinanceData());
  });

  // New Expense modal + Google Drive Vault Upload
  $("btn-new-expense")?.addEventListener("click", () => {
    $("form-new-expense").reset();
    $("exp-date").value = new Date().toISOString().slice(0, 10);
    $("exp-obra").innerHTML = `<option value="">— Despesa Geral / Sem Obra —</option>` +
      (coreState.obras || []).map((o) => `<option value="${o.id}">${esc(o.obra_code)} — ${esc(o.project_name)}</option>`).join("");
    $("dlg-new-expense").showModal();
  });

  $("form-new-expense")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("btn-save-expense");
    btn.disabled = true;
    btn.textContent = "A guardar...";
    try {
      const amount = Number($("exp-amount").value);
      const { data: expRow, error } = await supabase.from("expenses").insert({
        submitted_by_id: coreState.employee?.id || null,
        invoice_date: $("exp-date").value,
        supplier_name: $("exp-supplier").value.trim(),
        expense_type: $("exp-type").value,
        total_amount: amount,
        notes: $("exp-notes").value.trim() || null
      }).select("id").single();
      if (error) throw error;

      const obraId = $("exp-obra").value;
      if (obraId) {
        await supabase.from("expense_obra_allocations").insert({
          expense_id: expRow.id,
          obra_id: obraId,
          allocated_amount: amount
        });
      }

      const file = $("exp-file").files?.[0];
      if (file) {
        const b64 = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = reject;
          fr.readAsDataURL(file);
        });
        const monthFolder = $("exp-date").value.slice(0, 7);
        const { data: upRes, error: upErr } = await supabase.functions.invoke("drive-vault", {
          body: {
            action: "upload",
            root: "expenses_internal",
            subPath: [monthFolder],
            fileName: `${$("exp-date").value}_${$("exp-supplier").value.trim().replace(/[^a-zA-Z0-9_-]/g, "_")}_${file.name}`,
            mimeType: file.type || "application/pdf",
            fileBase64: b64,
            entityType: "expense",
            entityId: expRow.id,
            docCategory: "despesa_comprovativo"
          }
        });
        if (upErr) throw upErr;
        if (upRes?.document?.id) {
          await supabase.from("expenses").update({ receipt_doc_id: upRes.document.id }).eq("id", expRow.id);
        }
      }

      $("dlg-new-expense").close();
      await loadFinanceData();
    } catch (err) {
      alert("Erro ao guardar despesa: " + (err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = "Guardar Despesa";
    }
  });

  // Live RLS role switcher in Permissões
  $("perm-tbody")?.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-role-emp]");
    if (!sel) return;
    const { error } = await supabase.from("employees").update({ app_role: sel.value }).eq("id", sel.dataset.roleEmp);
    if (error) { alert("Erro ao atualizar perfil: " + error.message); return; }
  });

  return { loadFinanceData };
}
