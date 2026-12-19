// ConcreteCare ERP — Wave 2D Modules (Batch 1)
// Performance Global (KPIs Comerciais + Produção), Engenharia & Master Data (BOM/Resources/Suppliers), Recursos Humanos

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

export function initWave2dModules(supabase, coreState) {
  const w = {
    activities: [],
    recipes: [],
    resources: [],
    suppliers: [],
    employees: [],
    leaves: [],
    proposals: [],
    loaded: false
  };

  async function loadWave2dData() {
    const [actRes, recpRes, resRes, supRes, empRes, lvRes, propRes] = await Promise.all([
      supabase.from("activities").select("id,activity_code,name,unit,cost_direct_total,pvp_base,margin_pct,work_types(code,name)").eq("is_active", true).order("activity_code"),
      supabase.from("activity_recipes").select("id,activity_id,qty_per_unit,resources(resource_code,name,unit,unit_cost,category)").limit(2000),
      supabase.from("resources").select("id,resource_code,category,name,unit,unit_cost,brand_notes,suppliers(name)").eq("is_active", true).order("name"),
      supabase.from("suppliers").select("id,supplier_code,name,nif,email,phone,payment_conditions").eq("is_active", true).order("name"),
      supabase.from("employees").select("id,employee_number,full_name,email,phone,app_role,status,medical_exam_expiry,id_doc_expiry,residence_permit_expiry,job_titles(name)").order("full_name"),
      supabase.from("leave_requests").select("id,absence_date,end_date,reason,hr_status,coord_status,employees!leave_requests_employee_id_fkey(full_name)").order("absence_date", { ascending: false }).limit(100),
      supabase.from("proposals").select("id,proposal_code,status,kanban_stage,total_value,clients(name),processes(clients(name))").limit(500)
    ]);

    w.activities = actRes.data || [];
    w.recipes = recpRes.data || [];
    w.resources = resRes.data || [];
    w.suppliers = supRes.data || [];
    w.employees = empRes.data || [];
    w.leaves = lvRes.data || [];
    w.proposals = propRes.data || [];
    w.loaded = true;

    renderKpis();
    renderEngAtiv();
    renderEngRec();
    renderEngForn();
    renderRh();
  }

  // ==================== 1. KPIs COMERCIAIS & PRODUÇÃO ====================
  function renderKpis() {
    const props = w.proposals;
    const sent = props.filter((p) => p.kanban_stage === "Enviadas" || p.status === "enviada");
    const won = props.filter((p) => p.kanban_stage === "Adjudicadas" || p.status === "adjudicada");
    const lost = props.filter((p) => p.kanban_stage === "Rejeitadas" || p.status === "rejeitada");
    const decided = won.length + lost.length;
    const winRate = decided > 0 ? Math.round((won.length / decided) * 100) : 0;
    const openPipeVal = props
      .filter((p) => p.kanban_stage && ["Enviadas", "Eminentes", "Em Estudo Comercial", "A aguardar proposta"].includes(p.kanban_stage))
      .reduce((s, p) => s + Number(p.total_value || 0), 0);
    const wonVal = won.reduce((s, p) => s + Number(p.total_value || 0), 0);

    $("kpi-comercial-ribbon").innerHTML = `
      <article class="dash-kpi" style="--k-col:#28a745"><span>Win Rate</span><strong>${winRate}%</strong><small>${won.length} ganhas / ${lost.length} rejeitadas</small></article>
      <article class="dash-kpi" style="--k-col:#007bff"><span>Pipeline Aberto</span><strong>${fmtEur(openPipeVal)}</strong><small>${sent.length} enviadas</small></article>
      <article class="dash-kpi" style="--k-col:#16a34a"><span>Adjudicado</span><strong>${fmtEur(wonVal)}</strong><small>${won.length} propostas</small></article>
      <article class="dash-kpi" style="--k-col:#dc3545"><span>Rejeitadas</span><strong>${lost.length}</strong><small style="color:#b91c1c;">Cartões perdidos</small></article>
    `;

    const obras = coreState.obras || [];
    const activeObras = obras.filter((o) => !["concluida", "pago", "cancelada"].includes(o.status));
    const doneObras = obras.filter((o) => ["concluida", "pago"].includes(o.status));
    const avgProg = activeObras.length
      ? Math.round(activeObras.reduce((s, o) => s + Number(o.progress_pct || 0), 0) / activeObras.length)
      : 0;

    $("kpi-producao-ribbon").innerHTML = `
      <article class="dash-kpi" style="--k-col:#17a2b8"><span>Obras Ativas</span><strong>${activeObras.length}</strong><small>Em curso / preparação</small></article>
      <article class="dash-kpi" style="--k-col:#28a745"><span>Obras Concluídas</span><strong>${doneObras.length}</strong><small>Histórico fechado</small></article>
      <article class="dash-kpi" style="--k-col:#6f42c1"><span>Progresso Médio</span><strong>${avgProg}%</strong><small>Obras ativas</small></article>
      <article class="dash-kpi" style="--k-col:#f59e0b"><span>Total Obras</span><strong>${obras.length}</strong><small>Base Supabase</small></article>
    `;

    const byCli = new Map();
    for (const p of props) {
      const cli = p.clients?.name || p.processes?.clients?.name || "Sem cliente";
      if (!byCli.has(cli)) byCli.set(cli, { cli, count: 0, sentVal: 0, wonVal: 0 });
      const row = byCli.get(cli);
      row.count++;
      if (p.kanban_stage === "Enviadas" || p.status === "enviada") row.sentVal += Number(p.total_value || 0);
      if (p.kanban_stage === "Adjudicadas" || p.status === "adjudicada") row.wonVal += Number(p.total_value || 0);
    }
    const top = Array.from(byCli.values())
      .filter((r) => r.cli !== "Sem cliente")
      .sort((a, b) => (b.sentVal + b.wonVal) - (a.sentVal + a.wonVal))
      .slice(0, 15);

    $("kpi-top-clients-tbody").innerHTML = top.map((r) => `<tr>
      <th>${esc(r.cli)}</th>
      <td data-label="Propostas">${r.count}</td>
      <td data-label="Enviadas (€)"><strong>${fmtEur(r.sentVal)}</strong></td>
      <td data-label="Adjudicadas (€)" style="color:#15803d;font-weight:700;">${fmtEur(r.wonVal)}</td>
    </tr>`).join("") || `<tr><td colspan="4" class="muted">Sem dados comerciais.</td></tr>`;
  }

  // ==================== 2. ENGENHARIA & MASTER DATA ====================
  function renderEngAtiv() {
    if ($("badge-eng-ativ")) $("badge-eng-ativ").textContent = String(w.activities.length);
    const q = ($("eng-ativ-search")?.value || "").trim().toLowerCase();
    const rows = w.activities.filter((a) => !q || `${a.activity_code} ${a.name} ${a.work_types?.name || ""}`.toLowerCase().includes(q));
    const recipeCounts = w.recipes.reduce((m, r) => ((m[r.activity_id] = (m[r.activity_id] || 0) + 1), m), {});

    $("eng-ativ-tbody").innerHTML = rows.slice(0, 250).map((a) => `<tr>
      <td data-label="Work Type"><span class="badge badge-neutral">${esc(a.work_types?.code || a.work_types?.name || "—")}</span></td>
      <th><code>${esc(a.activity_code || "—")}</code></th>
      <td data-label="Atividade" title="${esc(a.name)}">${esc(a.name)}</td>
      <td data-label="Unid.">${esc(a.unit)}</td>
      <td data-label="Custo Direto" style="color:#15803d;font-weight:700;">${fmtEur(a.cost_direct_total)}</td>
      <td data-label="PVP Base" style="color:#0056b3;font-weight:700;">${fmtEur(a.pvp_base)}</td>
      <td data-label="Ações">
        <button type="button" class="btn-secondary" style="padding:3px 8px;font-size:12px;" data-view-bom="${a.id}">BOM (${recipeCounts[a.id] || 0})</button>
      </td>
    </tr>`).join("") || `<tr><td colspan="7" class="muted">Sem atividades.</td></tr>`;
  }

  function renderEngRec() {
    if ($("badge-eng-rec")) $("badge-eng-rec").textContent = String(w.resources.length);
    const q = ($("eng-rec-search")?.value || "").trim().toLowerCase();
    const rows = w.resources.filter((r) => !q || `${r.resource_code || ""} ${r.name} ${r.category} ${r.suppliers?.name || ""}`.toLowerCase().includes(q));

    $("eng-rec-tbody").innerHTML = rows.slice(0, 250).map((r) => `<tr>
      <th><code>${esc(r.resource_code || "—")}</code></th>
      <td data-label="Categoria"><span class="badge badge-neutral">${esc(r.category)}</span></td>
      <td data-label="Recurso" title="${esc(r.name)}">${esc(r.name)}</td>
      <td data-label="Fornecedor">${esc(r.suppliers?.name || "—")}</td>
      <td data-label="Unid.">${esc(r.unit)}</td>
      <td data-label="Custo Base (€)" style="color:#15803d;font-weight:700;">${fmtEur(r.unit_cost)}</td>
      <td data-label="Ações">
        <button type="button" class="icon-action icon-edit" data-edit-res="${r.id}" title="Editar"><span class="material-symbols-outlined">edit</span></button>
      </td>
    </tr>`).join("") || `<tr><td colspan="7" class="muted">Sem recursos.</td></tr>`;
  }

  function renderEngForn() {
    if ($("badge-eng-forn")) $("badge-eng-forn").textContent = String(w.suppliers.length);
    const q = ($("eng-forn-search")?.value || "").trim().toLowerCase();
    const rows = w.suppliers.filter((s) => !q || `${s.name} ${s.nif || ""} ${s.email || ""}`.toLowerCase().includes(q));

    $("eng-forn-tbody").innerHTML = rows.map((s) => `<tr>
      <th><code>${esc(s.supplier_code || "—")}</code></th>
      <td data-label="Fornecedor"><strong>${esc(s.name)}</strong></td>
      <td data-label="NIF">${esc(s.nif || "—")}</td>
      <td data-label="Email">${esc(s.email || "—")}</td>
      <td data-label="Telefone">${esc(s.phone || "—")}</td>
      <td data-label="Cond. Pagamento">${esc(s.payment_conditions || "—")}</td>
    </tr>`).join("") || `<tr><td colspan="6" class="muted">Sem fornecedores.</td></tr>`;
  }

  // ==================== 3. RECURSOS HUMANOS ====================
  function renderRh() {
    const activeEmps = w.employees.filter((e) => e.status === "active");
    const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(new Date());
    const punchesToday = (coreState.punches || []).filter((p) => p.recorded_at?.slice(0, 10) === todayStr);
    const presentNames = new Set(punchesToday.filter((p) => p.event_type === "entrada").map((p) => p.employees?.full_name).filter(Boolean));
    const gpsAlertsToday = punchesToday.filter((p) => p.gps_status === "fora_do_raio").length;
    const missing = Math.max(0, activeEmps.length - presentNames.size);

    $("rh-kpi-ribbon").innerHTML = `
      <article class="dash-kpi" style="--k-col:#28a745"><span>Ponto Hoje</span><strong>${presentNames.size} / ${activeEmps.length}</strong><small>Colaboradores ativos</small></article>
      <article class="dash-kpi" style="--k-col:#dc3545"><span>Em Falta</span><strong>${missing}</strong><small style="color:#b91c1c;">Sem entrada hoje</small></article>
      <article class="dash-kpi" style="--k-col:#ffc107"><span>Alertas GPS Hoje</span><strong>${gpsAlertsToday}</strong><small style="color:#856404;">Fora de raio</small></article>
      <article class="dash-kpi" style="--k-col:#0056b3"><span>Total Registos RH</span><strong>${w.employees.length}</strong><small>${activeEmps.length} ativos</small></article>
    `;

    // Expiry alerts (within 60 days or already expired)
    const now = Date.now();
    const horizon = now + 60 * 86400000;
    const expiries = [];
    for (const e of activeEmps) {
      [
        ["Exame Médico", e.medical_exam_expiry],
        ["Documento ID", e.id_doc_expiry],
        ["Autorização Residência", e.residence_permit_expiry]
      ].forEach(([label, dt]) => {
        if (!dt) return;
        const ts = new Date(dt).getTime();
        if (!isNaN(ts) && ts <= horizon) {
          expiries.push({ emp: e.full_name, doc: label, date: dt, expired: ts < now });
        }
      });
    }
    expiries.sort((a, b) => a.date.localeCompare(b.date));
    $("rh-expiries-tbody").innerHTML = expiries.map((x) => `<tr>
      <th>${esc(x.emp)}</th>
      <td data-label="Documento">${esc(x.doc)}</td>
      <td data-label="Expira em"><span class="badge ${x.expired ? "badge-danger" : "badge-warn"}">${fmtDate(x.date)}</span></td>
    </tr>`).join("") || `<tr><td colspan="3" class="muted">Sem documentos a expirar nos próximos 60 dias.</td></tr>`;

    // Leave requests
    $("rh-leaves-tbody").innerHTML = w.leaves.map((l) => {
      const pending = !l.hr_status || l.hr_status === "pendente";
      return `<tr>
        <th>${esc(l.employees?.full_name || "—")}</th>
        <td data-label="Data">${fmtDate(l.absence_date)}${l.end_date && l.end_date !== l.absence_date ? " → " + fmtDate(l.end_date) : ""}</td>
        <td data-label="Motivo">${esc(l.reason || "—")}</td>
        <td data-label="Estado RH"><span class="badge ${l.hr_status === "aprovado" ? "badge-ok" : l.hr_status === "rejeitado" ? "badge-danger" : "badge-warn"}">${esc(l.hr_status || "pendente")}</span></td>
        <td data-label="Ações">
          ${pending
            ? `<button type="button" class="btn-secondary" style="padding:2px 7px;font-size:11px;" data-leave-act="aprovado:${l.id}">✓</button>
               <button type="button" class="btn-secondary" style="padding:2px 7px;font-size:11px;color:#dc3545;" data-leave-act="rejeitado:${l.id}">✕</button>`
            : `<span class="muted">—</span>`}
        </td>
      </tr>`;
    }).join("") || `<tr><td colspan="5" class="muted">Sem pedidos de ausência registados.</td></tr>`;

    renderRhEmployees();
  }

  function renderRhEmployees() {
    const q = ($("rh-emp-search")?.value || "").trim().toLowerCase();
    const filter = $("rh-emp-filter")?.value || "active";
    const rows = w.employees.filter((e) => {
      if (filter === "active" && e.status !== "active") return false;
      if (!q) return true;
      return `${e.full_name} ${e.email || ""} ${e.phone || ""} ${e.app_role}`.toLowerCase().includes(q);
    });

    $("rh-emp-tbody").innerHTML = rows.map((e) => `<tr>
      <td>${e.employee_number ?? "—"}</td>
      <th>${esc(e.full_name)}</th>
      <td data-label="Cargo / Perfil">${esc(e.job_titles?.name || "—")} <span class="badge badge-neutral">${esc(e.app_role)}</span></td>
      <td data-label="Email">${esc(e.email || "—")}</td>
      <td data-label="Telefone">${esc(e.phone || "—")}</td>
      <td data-label="Estado"><span class="badge ${e.status === "active" ? "badge-ok" : "badge-neutral"}">${esc(e.status)}</span></td>
      <td data-label="Ações">
        <button type="button" class="icon-action icon-edit" data-edit-emp="${e.id}" title="Editar"><span class="material-symbols-outlined">edit</span></button>
      </td>
    </tr>`).join("") || `<tr><td colspan="7" class="muted">Sem colaboradores.</td></tr>`;
  }

  // ==================== EVENT BINDINGS ====================
  $("btn-kpis-refresh")?.addEventListener("click", loadWave2dData);
  $("btn-eng-refresh")?.addEventListener("click", loadWave2dData);
  $("btn-rh-refresh")?.addEventListener("click", loadWave2dData);

  $("eng-ativ-search")?.addEventListener("input", renderEngAtiv);
  $("eng-rec-search")?.addEventListener("input", renderEngRec);
  $("eng-forn-search")?.addEventListener("input", renderEngForn);
  $("rh-emp-search")?.addEventListener("input", renderRhEmployees);
  $("rh-emp-filter")?.addEventListener("change", renderRhEmployees);

  document.querySelectorAll("[data-eng-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.engTab;
      document.querySelectorAll("[data-eng-tab]").forEach((b) => {
        const active = b.dataset.engTab === tab;
        b.className = "pipe-tab" + (active ? " active-orc" : "");
        b.setAttribute("aria-selected", String(active));
      });
      $("eng-panel-ativ").hidden = tab !== "ativ";
      $("eng-panel-rec").hidden = tab !== "rec";
      $("eng-panel-forn").hidden = tab !== "forn";
    });
  });

  // View BOM modal
  $("eng-ativ-tbody")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-view-bom]");
    if (!btn) return;
    const act = w.activities.find((a) => a.id === btn.dataset.viewBom);
    const items = w.recipes.filter((r) => r.activity_id === btn.dataset.viewBom);
    $("dlg-bom-title").textContent = `BOM — ${act?.activity_code || ""} ${act?.name || ""}`;
    $("dlg-bom-body").innerHTML = items.length
      ? `<table class="data-table"><thead><tr><th>Recurso</th><th>Categoria</th><th>Qtd / ${esc(act?.unit || "un")}</th><th>Custo Unit.</th></tr></thead><tbody>` +
        items.map((it) => `<tr>
          <th>${esc(it.resources?.name || "—")}</th>
          <td>${esc(it.resources?.category || "—")}</td>
          <td><strong>${it.qty_per_unit} ${esc(it.resources?.unit || "")}</strong></td>
          <td>${fmtEur(it.resources?.unit_cost)}</td>
        </tr>`).join("") + `</tbody></table>`
      : `<p class="muted">Esta atividade não tem receita (BOM) configurada.</p>`;
    $("dlg-bom").showModal();
  });

  // Edit Resource modal
  $("eng-rec-tbody")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-edit-res]");
    if (!btn) return;
    const r = w.resources.find((x) => x.id === btn.dataset.editRes);
    if (!r) return;
    $("dlg-er-title").textContent = `Editar Recurso — ${r.resource_code || ""}`;
    $("er-id").value = r.id;
    $("er-name").value = r.name || "";
    $("er-unit").value = r.unit || "";
    $("er-cost").value = r.unit_cost ?? 0;
    $("er-brand").value = r.brand_notes || "";
    $("dlg-edit-resource").showModal();
  });

  $("form-edit-resource")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await supabase.from("resources").update({
      name: $("er-name").value.trim(),
      unit: $("er-unit").value.trim(),
      unit_cost: Number($("er-cost").value || 0),
      brand_notes: $("er-brand").value.trim() || null
    }).eq("id", $("er-id").value);
    if (error) { alert("Erro: " + error.message); return; }
    $("dlg-edit-resource").close();
    await loadWave2dData();
  });

  // Leave Approve / Reject
  $("rh-leaves-tbody")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-leave-act]");
    if (!btn) return;
    const [status, id] = btn.dataset.leaveAct.split(":");
    const { error } = await supabase.from("leave_requests").update({ hr_status: status }).eq("id", id);
    if (error) { alert("Erro: " + error.message); return; }
    await loadWave2dData();
  });

  // Edit Employee modal
  $("rh-emp-tbody")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-edit-emp]");
    if (!btn) return;
    const emp = w.employees.find((x) => x.id === btn.dataset.editEmp);
    if (!emp) return;
    $("dlg-ee-title").textContent = `Colaborador — ${emp.full_name}`;
    $("ee-id").value = emp.id;
    $("ee-name").value = emp.full_name || "";
    $("ee-email").value = emp.email || "";
    $("ee-phone").value = emp.phone || "";
    $("ee-role").value = emp.app_role || "operacional";
    $("ee-status").value = emp.status || "active";
    $("ee-med").value = emp.medical_exam_expiry ? String(emp.medical_exam_expiry).slice(0, 10) : "";
    $("ee-idexp").value = emp.id_doc_expiry ? String(emp.id_doc_expiry).slice(0, 10) : "";
    $("dlg-edit-emp").showModal();
  });

  $("form-edit-emp")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await supabase.from("employees").update({
      full_name: $("ee-name").value.trim(),
      email: $("ee-email").value.trim() || null,
      phone: $("ee-phone").value.trim() || null,
      app_role: $("ee-role").value,
      status: $("ee-status").value,
      medical_exam_expiry: $("ee-med").value || null,
      id_doc_expiry: $("ee-idexp").value || null
    }).eq("id", $("ee-id").value);
    if (error) { alert("Erro: " + error.message); return; }
    $("dlg-edit-emp").close();
    await loadWave2dData();
  });

  return { loadWave2dData };
}
