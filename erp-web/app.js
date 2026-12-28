// ConcreteCare ERP — Wave 2A Standalone Web App (Exact GAS Kanban Identity + Live Supabase)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { initCrmAndWarehouseModules } from "./modules-crm.js";
import { initWave2dModules } from "./modules-wave2d.js";
import { initFinanceAndAdminModules } from "./modules-finance.js";
import { initInteractiveTools } from "./modules-tools.js";
import { initQuoteAndProposalBuilders } from "./modules-builders.js";
import { initOpsModules } from "./modules-ops.js";
import { initSprint3Modules } from "./modules-sprint3.js";
import { initEmmaCopilot } from "./modules-emma.js";

// Redirect public Client Portal links (/?portal=PRJ-...) straight to portal.html
if (new URLSearchParams(location.search).has("portal")) {
  location.replace("./portal.html" + location.search);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (id) => document.getElementById(id);

// =============================================================================
// CUSTOM ERP MODAL SYSTEM (Replaces all native browser alert/confirm/prompt)
// =============================================================================
const _noticeQueue = [];
let _noticeActive = false;

function _pumpNoticeQueue() {
  if (_noticeActive || !_noticeQueue.length) return;
  const item = _noticeQueue.shift();
  const dlg = $("dlg-erp-notice");
  if (!dlg) { item.resolve(item.mode === "confirm" ? false : null); return; }
  _noticeActive = true;

  const iconWrap = $("erp-notice-icon-wrap");
  const iconEl = $("erp-notice-icon");
  const titleEl = $("erp-notice-title");
  const msgEl = $("erp-notice-msg");
  const inpEl = $("erp-notice-input");
  const cancelBtn = $("erp-notice-cancel");
  const okBtn = $("erp-notice-ok");
  const closeBtn = $("erp-notice-close");
  const formEl = $("form-erp-notice");

  const rawMsg = String(item.message ?? "");
  const isSuccess = rawMsg.trim().startsWith("✓");
  const isError = /^erro\b|não foi possível|falha/i.test(rawMsg.trim());
  const isDestructive = item.mode === "confirm" && /apagar|eliminar|remover/i.test(rawMsg);

  let tone = item.tone || (isSuccess ? "success" : (isError ? "error" : (item.mode === "prompt" ? "info" : "warn")));
  if (isDestructive) tone = "error";

  const toneMeta = {
    warn:    { icon: "warning",        title: "Aviso" },
    error:   { icon: "error",          title: isDestructive ? "Confirmar Eliminação" : "Erro" },
    success: { icon: "check_circle",   title: "Sucesso" },
    info:    { icon: "edit_note",      title: "Introduzir Valor" }
  };
  const meta = toneMeta[tone] || toneMeta.warn;

  iconWrap.className = `erp-notice-icon ${tone}`;
  iconEl.textContent = meta.icon;
  titleEl.textContent = item.title || (item.mode === "confirm" && !isDestructive ? "Confirmar Ação" : meta.title);
  msgEl.textContent = rawMsg.replace(/^✓\s*/, "");

  inpEl.hidden = item.mode !== "prompt";
  inpEl.value = item.mode === "prompt" ? String(item.defaultValue ?? "") : "";
  cancelBtn.hidden = item.mode === "alert";

  okBtn.className = isDestructive ? "btn-primary" : (tone === "success" ? "btn-primary" : "btn-dark");
  okBtn.style.background = isDestructive ? "#dc2626" : (tone === "success" ? "#15803d" : "");
  okBtn.style.borderColor = isDestructive ? "#dc2626" : (tone === "success" ? "#15803d" : "");
  okBtn.textContent = item.mode === "confirm" ? (isDestructive ? "Apagar" : "Confirmar") : (item.mode === "prompt" ? "Confirmar" : "OK");

  let settled = false;
  const finish = (accepted) => {
    if (settled) return;
    settled = true;
    formEl.removeEventListener("submit", onSubmit);
    cancelBtn.removeEventListener("click", onCancel);
    closeBtn.removeEventListener("click", onCancel);
    dlg.removeEventListener("close", onDialogClose);
    if (dlg.open) dlg.close();
    _noticeActive = false;
    if (item.mode === "confirm") item.resolve(Boolean(accepted));
    else if (item.mode === "prompt") item.resolve(accepted ? inpEl.value : null);
    else item.resolve();
    _pumpNoticeQueue();
  };

  const onSubmit = (e) => { e.preventDefault(); finish(true); };
  const onCancel = () => finish(false);
  const onDialogClose = () => finish(false);

  formEl.addEventListener("submit", onSubmit);
  cancelBtn.addEventListener("click", onCancel);
  closeBtn.addEventListener("click", onCancel);
  dlg.addEventListener("close", onDialogClose);

  dlg.showModal();
  if (item.mode === "prompt") {
    inpEl.focus();
    inpEl.select();
  } else {
    okBtn.focus();
  }
}

window.erpAlert = (message, title = null) =>
  new Promise((resolve) => { _noticeQueue.push({ mode: "alert", message, title, resolve }); _pumpNoticeQueue(); });
window.erpConfirm = (message, title = null) =>
  new Promise((resolve) => { _noticeQueue.push({ mode: "confirm", message, title, resolve }); _pumpNoticeQueue(); });
window.erpPrompt = (message, defaultValue = "", title = null) =>
  new Promise((resolve) => { _noticeQueue.push({ mode: "prompt", message, defaultValue, title, resolve }); _pumpNoticeQueue(); });
window.alert = (msg) => { window.erpAlert(msg); };

const KANBAN_COLS = [
  { key: "prep", title: "1. Em preparação", color: "#6c757d", statuses: ["adjudicada", "auto_inicial", "fatura_inicial", "em_preparacao"] },
  { key: "plan", title: "2. Planeado",      color: "#0d9488", statuses: ["planeada"] },
  { key: "exec", title: "3. Em Execução",   color: "#0056b3", statuses: ["em_execucao", "autos_e_entregas"] },
  { key: "tpe",  title: "4. Termo p/ Executar", color: "#f97316", statuses: ["termo_entrega_pendente"] },
  { key: "tenv", title: "5. Termo Enviado", color: "#7c3aed", statuses: ["termo_entrega_enviado", "faturas_por_emitir", "faturado_aguarda_pagamento", "faturado_vencido"] },
  { key: "tass", title: "6. Termo Assinado", color: "#16a34a", statuses: ["termo_entrega_assinado"] }
];

const state = {
  user: null,
  employee: null,
  employees: [],
  zonesLookup: [],
  obras: [],
  allocations: [],
  zones: [],
  punches: [],
  diarios: [],
  stock: [],
  activeObraId: null,
  listView: false
};

const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fmtDateTime = (iso) => {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("pt-PT", {
      timeZone: "Europe/Lisbon", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"
    }).format(new Date(iso));
  } catch { return iso; }
};

const statusBadge = (st) => {
  const s = String(st || "");
  if (["concluida", "pago", "valido", "remoto_sede", "termo_entrega_assinado"].includes(s)) return `<span class="badge badge-ok">${esc(s)}</span>`;
  if (["em_execucao", "planeada", "em_preparacao", "obra_sem_gps"].includes(s)) return `<span class="badge badge-warn">${esc(s)}</span>`;
  if (["fora_do_raio", "sem_sinal_gps", "faturado_vencido", "cancelada"].includes(s)) return `<span class="badge badge-danger">${esc(s)}</span>`;
  return `<span class="badge badge-neutral">${esc(s)}</span>`;
};

// =============================================================================
// 1. AUTHENTICATION
// =============================================================================

async function initAuth() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) await enterErp(session.user);
  supabase.auth.onAuthStateChange(async (_evt, sess) => {
    if (sess?.user && !state.user) await enterErp(sess.user);
    else if (!sess) {
      state.user = null;
      $("app-shell").hidden = true;
      $("view-login").hidden = false;
    }
  });
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = $("login-error");
  errEl.hidden = true;
  $("btn-login").disabled = true;
  $("btn-login").textContent = "A entrar...";
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: $("login-email").value.trim(),
      password: $("login-password").value
    });
    if (error) throw error;
    await enterErp(data.user);
  } catch (err) {
    errEl.textContent = err.message || "Credenciais inválidas.";
    errEl.hidden = false;
  } finally {
    $("btn-login").disabled = false;
    $("btn-login").textContent = "Entrar no ERP";
  }
});

$("btn-logout").addEventListener("click", async () => { await supabase.auth.signOut(); });

async function enterErp(user) {
  state.user = user;
  const { data: emps } = await supabase.from("employees").select("id,full_name,app_role").eq("auth_user_id", user.id).limit(1);
  state.employee = emps?.[0] || null;
  $("topbar-user-name").textContent = state.employee ? state.employee.full_name : user.email;
  $("view-login").hidden = true;
  $("app-shell").hidden = false;
  await loadAllData();
  await handleDeepLinkWindow();
}

let _deepLinkHandled = false;
async function handleDeepLinkWindow() {
  if (_deepLinkHandled) return;
  const params = new URLSearchParams(location.search);
  const openQuoteId = params.get("openQuote");
  const newQuote = params.get("newQuote") === "1";
  const openProposalId = params.get("openProposal");
  const newProposal = params.get("newProposal") === "1";
  if (!openQuoteId && !newQuote && !openProposalId && !newProposal) return;
  _deepLinkHandled = true;

  let pid = params.get("processId") || null;
  if (!pid && openQuoteId) {
    const { data: q } = await supabase.from("quotes").select("process_id").eq("id", openQuoteId).maybeSingle();
    pid = q?.process_id || null;
  }
  if (!pid && openProposalId) {
    const { data: pr } = await supabase.from("proposals").select("process_id").eq("id", openProposalId).maybeSingle();
    pid = pr?.process_id || null;
  }

  let proc = null;
  if (pid) {
    const { data } = await supabase.from("processes").select("id,name,client_id,city").eq("id", pid).maybeSingle();
    proc = data;
  }

  if (openQuoteId || newQuote) {
    $("dlg-quote-builder")?.classList.add("standalone-window");
    await window.openQuoteBuilder?.({
      processId: pid,
      quoteId: openQuoteId || null,
      processName: proc?.name || "",
      clientId: proc?.client_id || null,
      city: proc?.city || ""
    });
    if ($("qb-title")?.textContent) document.title = `${$("qb-title").textContent} — ConcreteCare ERP`;
  } else if (openProposalId || newProposal) {
    $("dlg-proposal-builder")?.classList.add("standalone-window");
    await window.openProposalBuilder?.({
      processId: pid,
      proposalId: openProposalId || null,
      processName: proc?.name || "",
      clientId: proc?.client_id || null,
      city: proc?.city || ""
    });
    if ($("pb-title")?.textContent) document.title = `${$("pb-title").textContent} — ConcreteCare ERP`;
  }
}

// =============================================================================
// 2. DATA LOADING
// =============================================================================

async function loadAllData() {
  const btn = $("btn-refresh");
  btn.disabled = true;
  btn.textContent = "↻ A carregar...";
  try {
    const [empRes, znLookRes, obRes, alRes, znRes, pnRes, drRes, stRes] = await Promise.all([
      supabase.from("employees").select("id,full_name,app_role,status").eq("status", "active").order("full_name"),
      supabase.from("zones").select("id,name").order("name"),
      supabase.from("obras").select("id,obra_code,project_name,status,progress_pct,city,address,latitude,longitude,notes,client_id,proposal_id,zone_id,planned_start_date,planned_end_date,actual_start_date,clients(name),zones(name)").order("obra_code", { ascending: false }),
      supabase.from("obra_allocations").select("id,obra_id,employee_id,role,start_date,end_date,employees(full_name)"),
      supabase.from("obra_zones").select("id,obra_id,activity_name,area_name,planned_qty,unit,progress_pct,planned_start_date,planned_end_date,employees(full_name)"),
      supabase.from("attendance_punches").select("id,event_type,gps_status,distance_meters,is_flagged,is_hq_or_remote,daily_allocation,recorded_at,employees!attendance_punches_employee_id_fkey(full_name),obras(obra_code,project_name),documents(storage_bucket,storage_path)").order("recorded_at", { ascending: false }).limit(200),
      supabase.from("daily_site_reports").select("id,report_date,weather_morning,weather_afternoon,occurrences,activities_summary,materials_summary,recorded_at,obras(obra_code,project_name),employees(full_name)").order("recorded_at", { ascending: false }).limit(50),
      supabase.from("v_stock_balances").select("location_name,resource_code,resource_name,resource_category,unit,qty_on_hand").order("location_name")
    ]);

    state.employees = empRes.data || [];
    state.zonesLookup = znLookRes.data || [];
    state.obras = obRes.data || [];
    state.allocations = alRes.data || [];
    state.zones = znRes.data || [];
    state.punches = pnRes.data || [];
    state.diarios = drRes.data || [];
    state.stock = stRes.data || [];

    // Populate filter dropdowns
    const encSel = $("filter-encarregado");
    const curEnc = encSel.value;
    encSel.innerHTML = `<option value="">Todos os Encarregados</option>` +
      state.employees.map((e) => `<option value="${e.id}">${esc(e.full_name)}</option>`).join("");
    encSel.value = curEnc;

    const regSel = $("filter-regiao");
    const curReg = regSel.value;
    regSel.innerHTML = `<option value="">Todas as Regiões</option>` +
      state.zonesLookup.map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join("");
    regSel.value = curReg;

    // Update topbar bell badge (GPS alerts in last 7d)
    const weekAgo = Date.now() - 7 * 86400000;
    const alerts = state.punches.filter((p) => p.is_flagged && new Date(p.recorded_at).getTime() >= weekAgo).length;
    $("bell-count").textContent = String(alerts);

    renderObras();
    renderPunches();
    renderDiarios();
    renderStock();
    await Promise.all([crmModules.loadCrmData(), wave2dModules.loadWave2dData(), finModules.loadFinanceData(), sprint3Modules.renderSisoQueue()]);
  } finally {
    btn.disabled = false;
    btn.textContent = "↻ Atualizar";
  }
}

$("btn-refresh").addEventListener("click", loadAllData);

// =============================================================================
// 3. RENDERERS (EXACT 6-COLUMN KANBAN + TABLES)
// =============================================================================

function getFilteredActiveObras() {
  const q = $("obras-search").value.trim().toLowerCase();
  const encId = $("filter-encarregado").value;
  const regId = $("filter-regiao").value;

  return state.obras.filter((o) => {
    if (["concluida", "pago", "cancelada"].includes(o.status)) return false;
    if (regId && o.zone_id !== regId) return false;
    if (encId && !state.allocations.some((a) => a.obra_id === o.id && a.employee_id === encId)) return false;
    if (q && !`${o.obra_code} ${o.project_name} ${o.clients?.name || ""}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderObras() {
  const filtered = getFilteredActiveObras();

  // Render 6-Column Kanban
  $("obras-kanban").innerHTML = KANBAN_COLS.map((col) => {
    const cards = filtered.filter((o) => col.statuses.includes(o.status));
    const cardsHtml = cards.map((o) => {
      const team = state.allocations.filter((a) => a.obra_id === o.id);
      const leader = team.find((a) => a.role === "lider_equipa") || team[0];
      const teamTxt = team.length
        ? `${leader && leader.role === "lider_equipa" ? "⭐ " : ""}${esc(team.map((a) => a.employees?.full_name?.split(" ")[0]).filter(Boolean).join(" / "))}`
        : `<span class="obra-meta-empty">Sem Equipa</span>`;
      const startDt = o.actual_start_date || o.planned_start_date || "-";
      const pct = Math.round(Number(o.progress_pct || 0));
      const isPrep = col.key === "prep";

      return `<article class="obra-card">
        <span class="obra-code-pill">${esc(o.obra_code)}</span>
        <p class="obra-client" title="${esc(o.clients?.name || "")}">${esc(o.clients?.name || "Sem cliente")}</p>
        <h3 class="obra-title" title="${esc(o.project_name)}">${esc(o.project_name)}</h3>
        <div class="obra-meta">
          <span class="obra-meta-team" title="${esc(team.map((a) => a.employees?.full_name).join(", "))}">${teamTxt}</span>
          <span class="obra-meta-date">Início: ${esc(startDt)}</span>
        </div>
        <div class="obra-prog-row">
          <span>Progresso Execução</span>
          <strong>${pct}%</strong>
        </div>
        <div class="obra-prog-track"><div class="obra-prog-fill" style="width:${pct}%"></div></div>
        <div class="obra-actions-4">
          <button type="button" class="qbtn qbtn-blue" data-open-obra="${o.id}" data-open-tab="timeline"><span class="material-symbols-outlined">timeline</span>Timeline</button>
          <button type="button" class="qbtn qbtn-purple" data-open-obra="${o.id}" data-open-tab="atividades"><span class="material-symbols-outlined">checklist</span>Atividades</button>
          <button type="button" class="qbtn qbtn-green" data-open-obra="${o.id}" data-open-tab="financeiro"><span class="material-symbols-outlined">account_balance</span>Financeiro</button>
          <button type="button" class="qbtn qbtn-gray" data-open-obra="${o.id}" data-open-tab="editar"><span class="material-symbols-outlined">edit_square</span>Editar</button>
        </div>
        ${isPrep ? `<button type="button" class="btn-preparar" data-open-obra="${o.id}" data-open-tab="preparacao"><span class="material-symbols-outlined">build</span>Preparar Planeamento</button>` : ""}
      </article>`;
    }).join("");

    return `<section class="kanban-col" style="--col-color:${col.color}">
      <header class="kanban-col-head">
        <span>${col.title}</span>
        <span class="kanban-col-count">(${cards.length})</span>
      </header>
      <div class="kanban-cards">${cardsHtml}</div>
    </section>`;
  }).join("");

  // Also keep optional list view synced
  $("obras-tbody").innerHTML = filtered.map((o) => {
    const team = state.allocations.filter((a) => a.obra_id === o.id);
    const teamHtml = team.length
      ? team.map((a) => `${a.role === "lider_equipa" ? "⭐ " : ""}${esc(a.employees?.full_name || "")}`).join(", ")
      : `<span class="muted">Sem equipa</span>`;
    return `<tr>
      <th>${esc(o.obra_code)}</th>
      <td data-label="Projeto"><strong>${esc(o.project_name)}</strong></td>
      <td data-label="Cliente">${esc(o.clients?.name || "—")}</td>
      <td data-label="Estado">${statusBadge(o.status)}</td>
      <td data-label="Progresso">${Math.round(Number(o.progress_pct || 0))}%</td>
      <td data-label="Equipa">${teamHtml}</td>
      <td data-label="Ação"><button type="button" class="btn-secondary" data-open-obra="${o.id}">Gerir</button></td>
    </tr>`;
  }).join("");
}

function renderPunches() {
  const q = $("punches-search").value.trim().toLowerCase();
  const filter = $("punches-filter").value;
  const filtered = state.punches.filter((p) => {
    if (filter === "flagged" && !p.is_flagged) return false;
    if (!q) return true;
    return `${p.employees?.full_name || ""} ${p.obras?.obra_code || ""} ${p.obras?.project_name || ""}`.toLowerCase().includes(q);
  });

  $("punches-tbody").innerHTML = filtered.map((p) => {
    const local = p.is_hq_or_remote ? "Estaleiro / Sede" : (p.obras ? `${p.obras.obra_code} - ${p.obras.project_name}` : "—");
    const dist = p.distance_meters != null ? (p.distance_meters >= 1000 ? `${(p.distance_meters / 1000).toFixed(1)} km` : `${p.distance_meters} m`) : "—";
    const photoBtn = p.documents?.storage_path
      ? `<button type="button" class="btn-secondary" data-view-storage="${esc(p.documents.storage_bucket)}|${esc(p.documents.storage_path)}">📷 Ver</button>`
      : `<span class="muted">—</span>`;
    const noteHtml = p.daily_allocation
      ? `<span style="font-size:12px;color:#b45309;font-weight:600;">${esc(p.daily_allocation)}</span>`
      : `<span class="muted">—</span>`;
    return `<tr>
      <th>${fmtDateTime(p.recorded_at)}</th>
      <td data-label="Colaborador">${esc(p.employees?.full_name || "—")}</td>
      <td data-label="Evento">${p.event_type === "entrada" ? "🟢 Entrada" : "🔴 Saída"}</td>
      <td data-label="Obra / Local">${esc(local)}</td>
      <td data-label="GPS">${statusBadge(p.gps_status)}</td>
      <td data-label="Distância">${dist}</td>
      <td data-label="Justificação">${noteHtml}</td>
      <td data-label="Selfie">${photoBtn}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="7" class="muted">Sem registos de ponto.</td></tr>`;
}

function renderDiarios() {
  if (!state.diarios.length) {
    $("diarios-list").innerHTML = `<article class="card"><p class="muted">Ainda sem Diários de Obra submetidos via Supabase.</p></article>`;
    return;
  }
  $("diarios-list").innerHTML = state.diarios.map((d) => {
    const acts = Array.isArray(d.activities_summary) ? d.activities_summary : [];
    const mats = Array.isArray(d.materials_summary) ? d.materials_summary : [];
    return `<article class="card stack-sm">
      <div style="display:flex;justify-content:space-between;gap:0.5rem;">
        <strong style="color:#0056b3;">${esc(d.obras?.obra_code || "")} — ${esc(d.obras?.project_name || "Obra")}</strong>
        <span class="badge badge-neutral">${esc(d.report_date)}</span>
      </div>
      <p class="muted">Submetido por ${esc(d.employees?.full_name || "—")} • ☀️ ${esc(d.weather_morning)} / ${esc(d.weather_afternoon)}</p>
      <p style="margin:0;"><strong>Atividades (${acts.length}):</strong> ${acts.map((a) => `${esc(a.atividade || a.name)} (${a.progresso ?? a.perc ?? 0}%)`).join(", ") || "—"}</p>
      <p style="margin:0;"><strong>Consumos (${mats.length}):</strong> ${mats.map((m) => `${esc(m.name)}: ${m.qty} ${esc(m.unit || "")}`).join(", ") || "—"}</p>
      ${d.occurrences ? `<p class="muted">Notas: ${esc(d.occurrences)}</p>` : ""}
    </article>`;
  }).join("");
}

function renderStock() {
  const q = $("stock-search").value.trim().toLowerCase();
  const filtered = state.stock.filter((s) =>
    !q || `${s.location_name} ${s.resource_code} ${s.resource_name}`.toLowerCase().includes(q)
  );
  $("stock-tbody").innerHTML = filtered.map((s) => `<tr>
    <th>${esc(s.location_name)}</th>
    <td data-label="Código"><code>${esc(s.resource_code)}</code></td>
    <td data-label="Recurso">${esc(s.resource_name)}</td>
    <td data-label="Categoria">${esc(s.resource_category)}</td>
    <td data-label="Saldo"><strong>${Number(s.qty_on_hand)} ${esc(s.unit)}</strong></td>
  </tr>`).join("") || `<tr><td colspan="5" class="muted">Sem saldos encontrados.</td></tr>`;
}

// =============================================================================
// 4. NATIVE <dialog> MODAL
// =============================================================================

const dlgObra = $("dlg-obra");
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const isOutside = (e, d) => {
    const r = d.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOut = false;
  dlgObra.addEventListener("pointerdown", (e) => { pressedOut = isOutside(e, dlgObra); });
  dlgObra.addEventListener("pointerup", (e) => { if (pressedOut && isOutside(e, dlgObra)) dlgObra.close(); });
}
dlgObra.addEventListener("close", () => { dlgObra.returnValue = ""; });

function switchObraModalTab(tab) {
  ["editar", "preparacao", "atividades", "betonagem", "termo", "financeiro", "timeline"].forEach((t) => {
    const panel = $(`obra-tab-${t}`);
    if (panel) panel.hidden = t !== tab;
  });
  document.querySelectorAll("[data-obra-tab]").forEach((b) => {
    const active = b.dataset.obraTab === tab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
}

document.querySelectorAll("[data-obra-tab]").forEach((b) => {
  b.addEventListener("click", () => switchObraModalTab(b.dataset.obraTab));
});

// Universal backdrop-click-to-close fallback for all <dialog> modals
document.querySelectorAll("dialog").forEach((dlg) => {
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
});

async function openObraDialog(obraId, initialTab = "editar") {
  const obra = state.obras.find((o) => o.id === obraId);
  if (!obra) return;
  state.activeObraId = obraId;
  $("dlg-obra-title").textContent = `${obra.obra_code} — ${obra.project_name}`;
  $("dlg-obra-sub").textContent = `${obra.clients?.name || "Sem cliente"}${obra.city ? " • " + obra.city : ""}`;
  if ($("dlg-obra-name")) $("dlg-obra-name").value = obra.project_name || "";
  if ($("dlg-obra-city")) $("dlg-obra-city").value = obra.city || "";
  if ($("dlg-obra-address")) $("dlg-obra-address").value = obra.address || "";
  if ($("dlg-obra-gps")) $("dlg-obra-gps").value = (obra.latitude != null && obra.longitude != null) ? `${obra.latitude}, ${obra.longitude}` : "";
  if ($("dlg-obra-notes")) $("dlg-obra-notes").value = obra.notes || "";
  $("dlg-obra-status").value = obra.status;
  $("dlg-obra-progress").value = Math.round(Number(obra.progress_pct || 0));
  $("alloc-emp").innerHTML = state.employees.map((e) => `<option value="${e.id}">${esc(e.full_name)}</option>`).join("");
  renderObraDialogSublists();
  switchObraModalTab(initialTab);
  dlgObra.showModal();
  window.loadObraOpsTabs?.(obraId);

  // Load live Financial + Unified Timeline tabs in background
  const eur = (v) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(Number(v || 0));
  const [finSumRes, invRes, autoRes, diarioRes, punchRes] = await Promise.all([
    supabase.from("v_obra_financial_summary").select("*").eq("obra_id", obraId).maybeSingle(),
    supabase.from("invoices").select("invoice_code,description,amount,issued_at,status").eq("obra_id", obraId).order("issued_at", { ascending: false }),
    supabase.from("measurement_autos").select("auto_code,auto_number,net_value,created_at").eq("obra_id", obraId).order("created_at", { ascending: false }),
    supabase.from("daily_site_reports").select("report_date,occurrences,weather_morning,weather_afternoon,employees!daily_site_reports_submitted_by_id_fkey(full_name)").eq("obra_id", obraId).order("report_date", { ascending: false }).limit(20),
    supabase.from("attendance_punches").select("event_type,recorded_at,employees!attendance_punches_employee_id_fkey(full_name)").eq("obra_id", obraId).order("recorded_at", { ascending: false }).limit(15)
  ]);

  const fs = finSumRes.data || {};
  const rev = Number(fs.contracted_value || 0);
  const cost = Number(fs.total_expenses || 0) + Number(fs.actual_indirect_costs || 0);
  $("dlg-obra-fin-kpis").innerHTML = `
    <div class="card"><strong>Adjudicado</strong><div style="font-size:1.25rem;color:#0056b3;font-weight:800;">${eur(rev)}</div></div>
    <div class="card"><strong>Faturado / Pago</strong><div style="font-size:1.1rem;color:#15803d;font-weight:800;">${eur(fs.total_invoiced)} / ${eur(fs.total_paid)}</div></div>
    <div class="card"><strong>Despesas Alocadas</strong><div style="font-size:1.1rem;color:#b91c1c;font-weight:800;">${eur(cost)}</div></div>
    <div class="card"><strong>Margem Estimada</strong><div style="font-size:1.1rem;font-weight:800;">${rev > 0 ? Math.round(((rev - cost) / rev) * 100) + "%" : "—"}</div></div>
  `;
  const finItems = [
    ...(invRes.data || []).map((i) => `<div class="alloc-row"><span>🧾 <strong>${esc(i.invoice_code)}</strong> — ${esc(i.description)}</span><span><strong>${eur(i.amount)}</strong> <span class="badge ${i.status === "pago" ? "badge-ok" : "badge-warn"}">${esc(i.status)}</span></span></div>`),
    ...(autoRes.data || []).map((a) => `<div class="alloc-row"><span>📋 <strong>${esc(a.auto_code)}</strong> (Auto #${a.auto_number})</span><strong>${eur(a.net_value)}</strong></div>`)
  ];
  $("dlg-obra-fin-inv").innerHTML = finItems.join("") || `<p class="muted">Sem faturas ou autos emitidos para esta obra.</p>`;

  const timelineItems = [
    ...(diarioRes.data || []).map((d) => ({
      ts: d.report_date || "",
      html: `<div class="card"><div style="display:flex;justify-content:space-between;margin-bottom:4px;"><strong>📋 Diário • ${esc(d.report_date)}</strong><span class="muted">${esc(d.employees?.full_name || "")} • ${esc(d.weather_morning || "sol")}/${esc(d.weather_afternoon || "sol")}</span></div><div style="font-size:0.86rem;">${esc(d.occurrences || "Trabalhos registados sem ocorrências.")}</div></div>`
    })),
    ...(punchRes.data || []).map((p) => ({
      ts: String(p.recorded_at || "").slice(0, 10),
      html: `<div class="alloc-row"><span>⏱ <strong>${esc(p.employees?.full_name || "Colaborador")}</strong> — ${p.event_type === "entrada" ? "Entrada em Obra" : "Saída de Obra"}</span><span class="muted">${fmtDateTime(p.recorded_at)}</span></div>`
    }))
  ].sort((a, b) => b.ts.localeCompare(a.ts));
  $("dlg-obra-timeline").innerHTML = timelineItems.map((x) => x.html).join("") || `<p class="muted">Sem diários ou registos de ponto ainda para esta obra.</p>`;
}

function renderObraDialogSublists() {
  const oid = state.activeObraId;
  const allocs = state.allocations.filter((a) => a.obra_id === oid);
  $("dlg-alloc-list").innerHTML = allocs.map((a) => `
    <div class="alloc-row">
      <span>${a.role === "lider_equipa" ? "⭐ " : ""}<strong>${esc(a.employees?.full_name || "")}</strong> <small class="muted">(${esc(a.role)})</small></span>
      <button type="button" class="btn-danger-sm" data-del-alloc="${a.id}">Remover</button>
    </div>
  `).join("") || `<p class="muted">Nenhum colaborador alocado.</p>`;
}

$("btn-save-obra").addEventListener("click", async () => {
  if (!state.activeObraId) return;
  const status = $("dlg-obra-status").value;
  const progress_pct = Math.max(0, Math.min(100, Number($("dlg-obra-progress").value || 0)));
  let latitude = null, longitude = null;
  const gpsRaw = ($("dlg-obra-gps")?.value || "").trim();
  if (gpsRaw.includes(",")) {
    const [la, lo] = gpsRaw.split(",").map((v) => parseFloat(v.trim()));
    if (isFinite(la) && isFinite(lo)) { latitude = la; longitude = lo; }
  }
  const patch = {
    status,
    progress_pct,
    project_name: ($("dlg-obra-name")?.value || "").trim() || undefined,
    city: ($("dlg-obra-city")?.value || "").trim() || null,
    address: ($("dlg-obra-address")?.value || "").trim() || null,
    notes: ($("dlg-obra-notes")?.value || "").trim() || null,
    ...(latitude !== null ? { latitude, longitude } : {})
  };
  const { error } = await supabase.from("obras").update(patch).eq("id", state.activeObraId);
  if (error) { alert("Erro ao guardar: " + error.message); return; }
  await loadAllData();
  dlgObra.close();
});

$("btn-obra-emit-inv")?.addEventListener("click", () => {
  const oid = state.activeObraId;
  dlgObra.close();
  $("form-new-invoice").reset();
  $("inv-issued").value = new Date().toISOString().slice(0, 10);
  $("inv-obra").innerHTML = (state.obras || []).map((o) => `<option value="${o.id}">${esc(o.obra_code)} — ${esc(o.project_name)}</option>`).join("");
  if (oid) $("inv-obra").value = oid;
  $("dlg-new-invoice").showModal();
});

$("btn-obra-emit-auto")?.addEventListener("click", () => {
  const oid = state.activeObraId;
  dlgObra.close();
  $("form-auto-medicao").reset();
  $("am-obra").innerHTML = (state.obras || []).map((o) => `<option value="${o.id}">${esc(o.obra_code)} — ${esc(o.project_name)}</option>`).join("");
  if (oid) $("am-obra").value = oid;
  $("dlg-auto-medicao").showModal();
});

$("form-add-alloc").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.activeObraId) return;
  const { error } = await supabase.from("obra_allocations").insert([{
    obra_id: state.activeObraId,
    employee_id: $("alloc-emp").value,
    role: $("alloc-role").value
  }]);
  if (error) { alert("Erro ao alocar: " + error.message); return; }
  await loadAllData();
  renderObraDialogSublists();
});

// =============================================================================
// 5. NAVIGATION & EVENTS
// =============================================================================

document.querySelectorAll(".rail-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".rail-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.dataset.view;
    if (target === "coming-soon" && btn.dataset.label) {
      $("coming-soon-title").textContent = btn.dataset.label;
    }
    document.querySelectorAll(".view-section").forEach((sec) => { sec.hidden = sec.id !== `sec-${target}`; });
  });
});

$("btn-toggle-view").addEventListener("click", () => {
  state.listView = !state.listView;
  $("obras-kanban").hidden = state.listView;
  $("obras-list-wrap").hidden = !state.listView;
});

$("btn-quick-punch").addEventListener("click", () => {
  document.querySelector('.rail-btn[data-view="assiduidade"]')?.click();
});

$("filter-encarregado").addEventListener("change", renderObras);
$("filter-regiao").addEventListener("change", renderObras);
$("obras-search").addEventListener("input", renderObras);
$("punches-search").addEventListener("input", renderPunches);
$("punches-filter").addEventListener("change", renderPunches);
$("stock-search").addEventListener("input", renderStock);

document.addEventListener("click", async (e) => {
  const openBtn = e.target.closest("[data-open-obra]");
  if (openBtn) {
    if (openBtn.dataset.openTab === "preparacao" && window.openPreparacaoWizard) {
      return window.openPreparacaoWizard(openBtn.dataset.openObra);
    }
    return openObraDialog(openBtn.dataset.openObra, openBtn.dataset.openTab || "editar");
  }

  const delBtn = e.target.closest("[data-del-alloc]");
  if (delBtn) {
    const { error } = await supabase.from("obra_allocations").delete().eq("id", delBtn.dataset.delAlloc);
    if (error) { alert(error.message); return; }
    await loadAllData();
    renderObraDialogSublists();
    return;
  }

  const storageBtn = e.target.closest("[data-view-storage]");
  if (storageBtn) {
    const [bucket, path] = storageBtn.dataset.viewStorage.split("|");
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 300);
    if (error || !data?.signedUrl) { alert("Erro ao abrir foto: " + (error?.message || "")); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  }
});

$("btn-new-obra-manual")?.addEventListener("click", async () => {
  const [clRes, zRes] = await Promise.all([
    supabase.from("clients").select("id,name").order("name"),
    supabase.from("zones").select("id,name").order("name")
  ]);
  $("form-new-obra-manual").reset();
  $("om-client").innerHTML = `<option value="">-- Selecionar Cliente --</option>` +
    (clRes.data || []).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  $("om-zone").innerHTML = `<option value="">-- Selecionar Zona --</option>` +
    (zRes.data || []).map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join("");
  $("dlg-new-obra-manual").showModal();
});

$("form-new-obra-manual")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const prefix = $("om-type").value || "OBRA";
  const code = `${prefix}-${new Date().getFullYear().toString().slice(-2)}${Date.now().toString().slice(-3)}`;
  let latitude = null, longitude = null;
  const gpsRaw = $("om-gps").value.trim();
  if (gpsRaw.includes(",")) {
    const [la, lo] = gpsRaw.split(",").map((v) => parseFloat(v.trim()));
    if (isFinite(la) && isFinite(lo)) { latitude = la; longitude = lo; }
  }
  const { error } = await supabase.from("obras").insert({
    obra_code: code,
    client_id: $("om-client").value,
    project_name: $("om-name").value.trim(),
    zone_id: $("om-zone").value || null,
    city: $("om-city").value.trim() || null,
    status: $("om-status").value,
    progress_pct: Math.max(0, Math.min(100, Number($("om-progress").value || 0))),
    latitude,
    longitude,
    notes: $("om-notes").value.trim() || null
  });
  if (error) { alert("Erro ao criar obra: " + error.message); return; }
  $("dlg-new-obra-manual").close();
  await loadAllData();
});

state.refreshAll = loadAllData;
const crmModules = initCrmAndWarehouseModules(supabase, state);
const wave2dModules = initWave2dModules(supabase, state);
const finModules = initFinanceAndAdminModules(supabase, state);
initInteractiveTools(supabase, state);
initQuoteAndProposalBuilders(supabase, state);
initOpsModules(supabase, state);
const sprint3Modules = initSprint3Modules(supabase, state);
initEmmaCopilot(supabase, state);
initAuth();
