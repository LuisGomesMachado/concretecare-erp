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

const PIPE_COLS = [
  { key: "estudo",   title: "Em Estudo / Rascunho", color: "#6c757d", statuses: ["aguardar_proposta", "rascunho", "em_estudo_comercial", "aguardar_aprovacao"] },
  { key: "enviada",  title: "Enviadas",             color: "#0056b3", statuses: ["enviada"] },
  { key: "eminente", title: "Eminentes",            color: "#f59e0b", statuses: ["eminente"] },
  { key: "adjud",    title: "Adjudicadas",          color: "#16a34a", statuses: ["adjudicada"] }
];

export function initCrmAndWarehouseModules(supabase, coreState) {
  const mod = {
    clients: [],
    contacts: [],
    processes: [],
    proposals: [],
    guides: [],
    loaded: false
  };

  async function loadCrmData() {
    const [clRes, cnRes, prRes, propRes, gdRes] = await Promise.all([
      supabase.from("clients").select("id,client_code,internal_number,name,client_class,rating,categories,nif,city,email,phone,default_payment_terms").order("internal_number", { ascending: true, nullsFirst: false }).order("name"),
      supabase.from("contacts").select("id,contact_code,client_id,full_name,job_role,email,phone,rating,clients(name)").order("full_name"),
      supabase.from("processes").select("id,process_code,client_id,name,phase,priority,city,is_urgent,created_at,clients(name),zones(name)").order("created_at", { ascending: false }),
      supabase.from("proposals").select("id,proposal_code,proposal_name,status,total_value,updated_at,processes(process_code,name,clients(name))").order("updated_at", { ascending: false }).limit(350),
      supabase.from("transport_guides").select("id,guide_code,status,dispatched_at,dispatched_by_name,received_by_name,origin:locations!transport_guides_origin_location_id_fkey(name),dest:locations!transport_guides_destination_location_id_fkey(name)").order("dispatched_at", { ascending: false }).limit(150)
    ]);

    mod.clients = clRes.data || [];
    mod.contacts = cnRes.data || [];
    mod.processes = prRes.data || [];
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
    const openProps = mod.proposals.filter((p) => ["enviada", "eminente", "em_estudo_comercial", "aguardar_aprovacao"].includes(p.status));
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

  function renderPipeline() {
    const q = ($("pipeline-search")?.value || "").trim().toLowerCase();
    const rows = mod.proposals.filter((p) => {
      if (!q) return true;
      return `${p.proposal_code} ${p.proposal_name || ""} ${p.processes?.name || ""} ${p.processes?.clients?.name || ""}`.toLowerCase().includes(q);
    });

    $("pipeline-kanban").innerHTML = PIPE_COLS.map((col) => {
      const cards = rows.filter((p) => col.statuses.includes(p.status));
      const sum = cards.reduce((s, p) => s + Number(p.total_value || 0), 0);
      const html = cards.slice(0, 60).map((p) => `
        <article class="obra-card">
          <span class="obra-code-pill">${esc(p.proposal_code)}</span>
          <p class="obra-client" title="${esc(p.processes?.clients?.name || "")}">${esc(p.processes?.clients?.name || "Sem cliente")}</p>
          <h3 class="obra-title" title="${esc(p.proposal_name || p.processes?.name || "")}">${esc(p.proposal_name || p.processes?.name || p.proposal_code)}</h3>
          <div class="obra-meta">
            <strong style="color:#15803d;">${fmtEur(p.total_value)}</strong>
            <span class="obra-meta-date">${fmtDate(p.updated_at)}</span>
          </div>
        </article>
      `).join("");

      return `<section class="kanban-col" style="--col-color:${col.color}">
        <header class="kanban-col-head">
          <span>${col.title}</span>
          <span class="kanban-col-count">(${cards.length})</span>
        </header>
        <p class="muted" style="margin:0 0 8px 4px;font-weight:700;">${fmtEur(sum)}</p>
        <div class="kanban-cards">${html}</div>
      </section>`;
    }).join("");
  }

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
