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
    paymentTerms: []
  };

  async function loadFinanceData() {
    const [movRes, itemRes, locRes, ccRes, invRes, expRes, empRes, zRes, wtRes, ptRes] = await Promise.all([
      supabase.from("stock_movements").select("id,movement_type,quantity,recorded_at,notes,resources(resource_code,name,unit),origin:locations!stock_movements_origin_location_id_fkey(name),dest:locations!stock_movements_destination_location_id_fkey(name)").order("recorded_at", { ascending: false }).limit(200),
      supabase.from("resources").select("id,resource_code,name,unit").eq("is_active", true).order("name").limit(400),
      supabase.from("locations").select("id,name,location_type").order("name").limit(200),
      supabase.from("v_obra_financial_summary").select("*").order("obra_code", { ascending: false }).limit(200),
      supabase.from("invoices").select("id,invoice_code,description,amount,issued_at,due_at,paid_at,status,obras(obra_code,project_name)").order("issued_at", { ascending: false }).limit(200),
      supabase.from("expenses").select("id,invoice_date,supplier_name,expense_type,total_amount,notes,receipt_doc_id,employees!expenses_submitted_by_id_fkey(full_name),documents(id,file_name,drive_web_view_url)").order("invoice_date", { ascending: false }).limit(200),
      supabase.from("employees").select("id,full_name,email,auth_user_id,app_role,status").order("full_name"),
      supabase.from("zones").select("id,name,is_active").order("name"),
      supabase.from("work_types").select("id,code,name,sort_order,is_active").order("sort_order"),
      supabase.from("payment_terms").select("id,code,short_label,long_clause_text").order("code")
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

  // ==================== 6. CONFIGURAÇÕES ====================
  function renderConfig() {
    $("cfg-zones-list").innerHTML = f.zones.map((z) => `<span class="pipe-pc-pill">${esc(z.name)}</span>`).join("") || `<span class="muted">—</span>`;
    $("cfg-wt-list").innerHTML = f.workTypes.map((wt) => `<div class="alloc-row"><strong>${esc(wt.code)}</strong><span>${esc(wt.name)}</span></div>`).join("") || `<span class="muted">—</span>`;
    $("cfg-pay-tbody").innerHTML = f.paymentTerms.map((pt) => `<tr>
      <th><code>${esc(pt.code)}</code></th>
      <td data-label="Resumo"><strong>${esc(pt.short_label)}</strong></td>
      <td data-label="Cláusula" style="white-space:normal;max-width:520px;">${esc(pt.long_clause_text)}</td>
    </tr>`).join("") || `<tr><td colspan="3" class="muted">Sem condições de pagamento.</td></tr>`;
  }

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
