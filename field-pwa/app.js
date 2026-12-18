// ConcreteCare Terreno — Offline-First Field PWA Controller (v1)
import {
  kvGet,
  kvSet,
  kvDelete,
  generateUUID,
  hashPin,
  enqueueOutboxEvent,
  getAllOutboxEvents,
  clearSyncedOutboxEvents,
  compressImageFile
} from "./db.js";
import { SyncAdapter, syncOutbox } from "./sync.js";

// --- App State ---
const state = {
  session: null,      // { user, pin, pinHash, loggedInAt }
  bootstrap: null,    // { userStatus, obras, allActiveObras, playlist, todayJobs, upcomingJobs, smartGate, lastSyncedAt }
  activeTask: null,   // { client_task_id, obraId, obraNome, atividade, zona, startedAt }
  activeTab: "ponto",
  missionFilter: "hoje",
  smartGateMode: "auto", // "auto" | "other"
  pendingStartTask: null,
  pendingPunch: null, // { evento, obra, alocacao, openObrasAfter, gpsPromise }
  cameraStream: null,
  finishMode: "Concluída", // "Concluída" | "Suspensa"
  tempPhotos: {
    diario: "",
    startAntes: "",
    finishDepois: ""
  },
  chronoTimer: null
};

// --- DOM Helpers ---
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function formatShortTime(isoStr) {
  if (!isoStr) return "—";
  try {
    return new Date(isoStr).toLocaleString("pt-PT", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    return isoStr;
  }
}

function getCurrentGPS(timeoutMs = 7000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      return resolve({ lat: 0, lng: 0 });
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve({ lat: 0, lng: 0 }),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60000 }
    );
  });
}

async function getOrCreateDeviceId() {
  let id = await kvGet("deviceId");
  if (!id) {
    id = "pwa-" + generateUUID();
    await kvSet("deviceId", id);
  }
  return id;
}

// --- Fallback for <dialog closedby="any"> on Safari ---
function installDialogLightDismissFallback() {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

// --- Service Worker Registration (with automatic update reload) ---
function registerSW() {
  if ("serviceWorker" in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
}

// --- Status Banner & Outbox Badge ---
async function updateStatusBanner() {
  const bar = $("status-bar");
  const text = $("status-text");
  const btn = $("status-sync-btn");
  const badge = $("nav-pending-badge");

  const events = await getAllOutboxEvents();
  const pending = events.filter((e) => e.status === "pending" || e.status === "failed");
  const syncing = events.filter((e) => e.status === "syncing");

  if (pending.length > 0) {
    badge.textContent = String(pending.length);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }

  if (!navigator.onLine) {
    bar.dataset.state = "offline";
    text.textContent = pending.length > 0
      ? `🔴 Modo Offline • ${pending.length} registo(s) guardados no telemóvel`
      : "🔴 Modo Offline • Pode continuar a trabalhar";
    btn.hidden = true;
  } else if (syncing.length > 0) {
    bar.dataset.state = "syncing";
    text.textContent = `🟡 A sincronizar (${pending.length + syncing.length} pendentes)...`;
    btn.hidden = true;
  } else if (pending.length > 0) {
    bar.dataset.state = "pending";
    text.textContent = `🟡 Online • ${pending.length} registo(s) por enviar`;
    btn.hidden = false;
  } else {
    bar.dataset.state = "online";
    text.textContent = "🟢 Online • Tudo sincronizado";
    btn.hidden = true;
  }
}

// --- Login Flow (Online + Offline Cached Unlock) ---
async function loadCollaboratorNames() {
  const select = $("login-nome");
  let names = (await kvGet("names")) || [];

  const renderNames = (list) => {
    select.innerHTML = `<option value="">Selecione o seu nome...</option>` +
      list.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("");
  };

  if (names.length > 0) {
    renderNames(names);
  }

  if (navigator.onLine) {
    try {
      const res = await SyncAdapter.fetchNames();
      if (res && res.ok && Array.isArray(res.names) && res.names.length > 0) {
        names = res.names;
        await kvSet("names", names);
        renderNames(names);
      }
    } catch {
      if (names.length === 0) {
        select.innerHTML = `<option value="">Sem rede — ligue-se uma vez para carregar nomes</option>`;
      }
    }
  } else if (names.length === 0) {
    select.innerHTML = `<option value="">Sem rede — ligue-se uma vez para carregar nomes</option>`;
  }
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const errEl = $("login-error");
  errEl.hidden = true;

  const nome = $("login-nome").value.trim();
  const pin = $("login-pin").value.trim();
  if (!nome || !pin) {
    errEl.textContent = "Selecione o colaborador e introduza o PIN.";
    errEl.hidden = false;
    (!nome ? $("login-nome") : $("login-pin")).focus();
    return;
  }

  const btn = $("login-submit-btn");
  btn.disabled = true;
  btn.textContent = "A validar...";

  try {
    const pinHash = await hashPin(nome, pin);
    const deviceId = await getOrCreateDeviceId();

    if (navigator.onLine) {
      const res = await SyncAdapter.login(nome, pin, deviceId);
      if (!res || !res.ok || !res.user) {
        throw new Error((res && res.message) || "PIN incorreto.");
      }
      state.session = { user: res.user, pin, pinHash, loggedInAt: new Date().toISOString() };
      await kvSet("session", state.session);
      await enterApp(true);
    } else {
      // Offline unlock against last saved session
      const saved = await kvGet("session");
      if (saved && saved.user && saved.user.nome === nome && saved.pinHash === pinHash) {
        state.session = saved;
        await enterApp(false);
      } else {
        throw new Error("Sem ligação à internet. Só é possível entrar offline com o último utilizador validado neste telemóvel.");
      }
    }
  } catch (err) {
    errEl.textContent = err.message || "Falha no login.";
    errEl.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar no Terreno";
  }
}

async function enterApp(fetchFresh) {
  $("view-login").hidden = true;
  $("app-shell").hidden = false;
  $("header-user").textContent = `${state.session.user.nome} • ${state.session.user.cargo || "Operacional"}`;

  state.bootstrap = (await kvGet("bootstrap")) || {
    userStatus: { status: "Saída", obra: "" },
    obras: [],
    allActiveObras: [],
    playlist: [],
    todayJobs: [],
    upcomingJobs: [],
    lastSyncedAt: null
  };
  state.activeTask = await kvGet("activeTask");

  renderAll();
  if (fetchFresh && navigator.onLine) {
    await refreshBootstrap();
    await triggerSync();
  }
}

async function refreshBootstrap() {
  if (!navigator.onLine || !state.session?.user) return;
  const btn = $("btn-refresh-data");
  btn.disabled = true;
  btn.textContent = "↻ ...";
  try {
    const res = await SyncAdapter.bootstrap(state.session.user);
    if (res && res.ok) {
      state.bootstrap = {
        userStatus: res.userStatus || { status: "Saída", obra: "" },
        obras: res.obras || [],
        allActiveObras: res.allActiveObras || [],
        playlist: res.playlist || [],
        todayJobs: res.todayJobs || [],
        upcomingJobs: res.upcomingJobs || [],
        smartGate: res.smartGate || { programmedToday: null, assignedJobs: [] },
        isStarredLeader: Boolean(res.isStarredLeader),
        leaderJobs: res.leaderJobs || [],
        leaderTeamByObra: res.leaderTeamByObra || {},
        leaderAlerts: res.leaderAlerts || [],
        lastSyncedAt: new Date().toISOString()
      };
      state.smartGateMode = "auto";
      await kvSet("bootstrap", state.bootstrap);
      renderAll();
    }
  } catch {
    // Keep cached bootstrap when offline/flaky
  } finally {
    btn.disabled = false;
    btn.textContent = "↻ Dados";
  }
}

// --- Render Functions ---
function renderAll() {
  renderPonto();
  renderObras();
  renderDiarioObras();
  renderOutbox();
  updateStatusBanner();
}

function parseLocationAndMapsUrl(job) {
  let morada = String(job?.morada || "").trim();
  let localidade = String(job?.localidade || "").trim();
  let embeddedUrl = String(job?.mapsUrl || "").trim();

  const splitPipe = (str) => {
    if (!str.includes("|||")) return str;
    const parts = str.split("|||").map((p) => p.trim()).filter(Boolean);
    const urlPart = parts.find((p) => /^https?:\/\//i.test(p));
    if (urlPart && !embeddedUrl) embeddedUrl = urlPart;
    return parts.filter((p) => !/^https?:\/\//i.test(p)).join(" • ");
  };

  morada = splitPipe(morada);
  localidade = splitPipe(localidade);
  if (/^https?:\/\//i.test(morada)) { if (!embeddedUrl) embeddedUrl = morada; morada = ""; }
  if (/^https?:\/\//i.test(localidade)) { if (!embeddedUrl) embeddedUrl = localidade; localidade = ""; }

  // Prefer accurate full street address (morada); append localidade only if not already contained
  let label = morada || localidade;
  if (morada && localidade && !morada.toLowerCase().includes(localidade.toLowerCase())) {
    label = `${morada}, ${localidade}`;
  }

  // Look up exact GPS coordinates from job, obras, or allActiveObras
  let gps = String(job?.gps || "").trim();
  if (!gps && job?.obraId) {
    const oid = String(job.obraId).trim();
    const matchObra = (state.bootstrap?.obras || []).find((o) => String(o.id || "").trim() === oid)
      || (state.bootstrap?.allActiveObras || []).find((o) => String(o.id || "").trim() === oid);
    if (matchObra) {
      if (matchObra.gps) gps = String(matchObra.gps).trim();
      if (!embeddedUrl && matchObra.mapsUrl) embeddedUrl = String(matchObra.mapsUrl).trim();
      if (!label && matchObra.morada) label = String(matchObra.morada).trim();
    }
  }

  // Extract exact lat,lng if present (e.g. "38.7223, -9.1393")
  const coordMatch = gps.match(/(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  let mapsUrl = "";
  if (coordMatch) {
    const coords = `${coordMatch[1]},${coordMatch[2]}`;
    mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(coords)}`;
  } else if (embeddedUrl) {
    mapsUrl = embeddedUrl;
  } else if (label) {
    mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(label)}`;
  }

  return { label: label || "Ver localização", mapsUrl };
}

function getSmartGateData() {
  const sg = state.bootstrap?.smartGate;
  if (sg && (sg.programmedToday || (Array.isArray(sg.assignedJobs) && sg.assignedJobs.length > 0))) {
    return sg;
  }
  // Offline fallback from cached todayJobs / obras
  const map = new Map();
  (state.bootstrap?.todayJobs || []).forEach((j) => {
    const label = j.obraId ? `${j.obraId} - ${j.projeto}` : j.projeto;
    if (label && !map.has(label)) {
      map.set(label, { obraId: j.obraId || "", projeto: j.projeto || label, label, morada: j.morada || "", localidade: j.localidade || "", isToday: true });
    }
  });
  (state.bootstrap?.obras || []).forEach((o) => {
    const nome = o.nome || o.projeto || "";
    const label = o.id ? `${o.id} - ${nome}` : nome;
    if (label && !map.has(label)) {
      map.set(label, { obraId: o.id || "", projeto: nome, label, morada: "", localidade: "", isToday: false });
    }
  });
  const assignedJobs = Array.from(map.values());
  const programmedToday = assignedJobs.find((j) => j.isToday) || null;
  return { programmedToday, assignedJobs };
}

function getAssignedObraLabels() {
  const sg = getSmartGateData();
  const labels = (sg.assignedJobs || []).map((j) => j.label).filter(Boolean);
  // Office/Admin (financialCloak === false) can still pick from all active obras if needed
  if (state.session?.user && state.session.user.financialCloak === false) {
    (state.bootstrap?.allActiveObras || []).forEach((o) => {
      if (o.label && !labels.includes(o.label)) labels.push(o.label);
    });
  }
  return labels;
}

function getObraOptions() {
  const assigned = getAssignedObraLabels();
  if (assigned.length > 0) return assigned;
  return ["Estaleiro / Sede"];
}

function renderPonto() {
  const st = state.bootstrap?.userStatus || { status: "Saída", obra: "" };
  const isIn = st.status === "Entrada";
  const sg = getSmartGateData();

  const panelIn = $("ponto-clocked-in-panel");
  const panelProg = $("smartgate-programmed-panel");
  const panelOther = $("smartgate-other-panel");

  if (isIn) {
    panelIn.hidden = false;
    panelProg.hidden = true;
    panelOther.hidden = true;
    $("ponto-current-obra").textContent = st.obra || "Em Serviço";
    return;
  }

  panelIn.hidden = true;

  if (sg.programmedToday && state.smartGateMode !== "other") {
    panelProg.hidden = false;
    panelOther.hidden = true;
    $("smartgate-job-title").textContent = sg.programmedToday.label;
    const { label: loc } = parseLocationAndMapsUrl(sg.programmedToday);
    const locEl = $("smartgate-job-loc");
    if (loc) {
      locEl.textContent = `📍 ${loc}`;
      locEl.hidden = false;
    } else {
      locEl.hidden = true;
    }
    return;
  }

  // State C: Different Location OR No Job Programmed Today (Assigned Jobs ONLY)
  panelProg.hidden = true;
  panelOther.hidden = false;
  $("btn-smartgate-back").hidden = !sg.programmedToday;

  const assignedLabels = getAssignedObraLabels();
  const select = $("ponto-obra");
  const prev = select.value;

  if (assignedLabels.length > 0) {
    $("smartgate-other-lead").textContent = sg.programmedToday
      ? "Selecione outra obra a que está atribuído:"
      : "Não tem obra programada especificamente para hoje. Selecione uma obra a que está atribuído:";
    select.innerHTML = assignedLabels.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("");
    if (prev && assignedLabels.includes(prev)) select.value = prev;
    $("btn-consult-only").hidden = true;
  } else {
    $("smartgate-other-lead").textContent = "Não tem obras atribuídas de momento. Pode registar entrada no Estaleiro / Sede ou apenas consultar:";
    select.innerHTML = `<option value="Estaleiro / Sede">Estaleiro / Sede</option>`;
    $("btn-consult-only").hidden = false;
  }
}

function renderObras() {
  // Active Task Banner + Chronometer
  const activeCard = $("active-task-card");
  if (state.activeTask) {
    activeCard.hidden = false;
    $("active-task-title").textContent = state.activeTask.atividade;
    $("active-task-meta").textContent = `${state.activeTask.obraNome} • Zona: ${state.activeTask.zona || "Geral"}`;
    startChronoLoop();
  } else {
    activeCard.hidden = true;
    stopChronoLoop();
  }

  // Missions (Today vs Upcoming)
  const listEl = $("missions-list");
  const jobs = state.missionFilter === "hoje"
    ? (state.bootstrap?.todayJobs || [])
    : (state.bootstrap?.upcomingJobs || []);

  if (jobs.length === 0) {
    listEl.innerHTML = `<p class="muted">Sem missões agendadas nesta categoria.</p>`;
  } else {
    listEl.innerHTML = jobs.map((j) => {
      const { label: locLabel, mapsUrl } = parseLocationAndMapsUrl(j);
      return `
      <div class="item-card">
        <div class="item-card-head">
          <h3 class="item-title">${escapeHtml(j.obraId ? `${j.obraId} — ${j.projeto}` : j.projeto)}</h3>
          <span class="badge badge-info">${escapeHtml(j.papel || "Operacional")}</span>
        </div>
        ${(locLabel || mapsUrl) ? `
          <div class="location-row">
            <p class="location-text">📍 ${escapeHtml(locLabel || "Localização da obra")}</p>
            ${mapsUrl ? `<a class="go-maps-btn" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir direções no Google Maps">🧭 Ir</a>` : ""}
          </div>
        ` : ""}
        ${j.start ? `<p class="item-meta">📅 ${formatShortTime(j.start)}</p>` : ""}
      </div>
    `;
    }).join("");
  }

  // Playlist Tasks
  const plEl = $("playlist-container");
  const playlist = state.bootstrap?.playlist || [];
  if (playlist.length === 0) {
    plEl.innerHTML = `<p class="muted">Nenhuma tarefa atribuída. Prima "↻ Dados" quando tiver rede.</p>`;
  } else {
    plEl.innerHTML = playlist.map((t, idx) => {
      const done = t.estado === "Concluída" || Number(t.perc) >= 100;
      const badgeClass = done ? "badge-ok" : (t.estado === "Em Curso" ? "badge-warn" : "badge-info");
      return `
        <div class="item-card">
          <div class="item-card-head">
            <div>
              <h3 class="item-title">${escapeHtml(t.atividade)}</h3>
              <p class="item-meta">${escapeHtml(t.obraNome)} • Zona: ${escapeHtml(t.zona || "Geral")}</p>
              ${t.qty ? `<p class="item-meta">Qtd: ${escapeHtml(t.qty)} ${escapeHtml(t.un || "")}</p>` : ""}
            </div>
            <span class="badge ${badgeClass}">${escapeHtml(t.estado || "Por Iniciar")} (${Math.round(t.perc || 0)}%)</span>
          </div>
          <button type="button" class="btn btn-primary" data-start-task-idx="${idx}" ${state.activeTask ? "disabled" : ""}>
            ${state.activeTask ? "Termine a tarefa ativa primeiro" : "▶ Iniciar Tarefa"}
          </button>
        </div>
      `;
    }).join("");
  }
}

function isCurrentUserStarredLeader() {
  return Boolean(state.bootstrap?.isStarredLeader);
}

function renderLeaderNavigationAndAlerts() {
  const isLeader = isCurrentUserStarredLeader();
  const nav = $("bottom-nav");
  const diarioNavBtn = $("nav-btn-diario");
  const diarioBadge = $("nav-diario-badge");
  const alertBanner = $("leader-alert-banner");

  diarioNavBtn.hidden = !isLeader;
  nav.dataset.hasDiario = isLeader ? "true" : "false";

  if (!isLeader && state.activeTab === "diario") {
    switchTab("ponto");
  }

  const alerts = isLeader ? (state.bootstrap?.leaderAlerts || []) : [];
  if (alerts.length > 0) {
    diarioBadge.textContent = String(alerts.length);
    diarioBadge.hidden = false;
    $("leader-alert-banner-text").textContent = alerts.length === 1
      ? `🔔 ${alerts[0].workerName} registou Saída (${alerts[0].clockOutTime}) — preencher Diário de Obra`
      : `🔔 ${alerts.length} membros da equipa registaram Saída — preencher Diário de Obra`;
    alertBanner.hidden = state.activeTab === "diario";
  } else {
    diarioBadge.hidden = true;
    alertBanner.hidden = true;
  }
}

function renderDiarioTeamList() {
  const obraLabel = $("diario-obra").value;
  const teamContainer = $("diario-team-list");
  const teamMap = state.bootstrap?.leaderTeamByObra || {};
  let team = teamMap[obraLabel] || [];
  if (team.length === 0 && state.session?.user?.nome) {
    team = [{ nome: state.session.user.nome, isLeader: true, clockedInToday: false, clockedOutToday: false, clockOutTime: "" }];
  }

  teamContainer.innerHTML = team.map((m, i) => {
    const statusBadge = m.clockedOutToday
      ? `<span class="badge badge-warn">Saiu ${escapeHtml(m.clockOutTime || "")}</span>`
      : (m.clockedInToday ? `<span class="badge badge-ok">Em Obra</span>` : `<span class="badge badge-info">Equipa</span>`);
    const leaderStar = m.isLeader ? " ⭐" : "";
    return `
      <div class="team-member-row">
        <div class="team-member-head">
          <span class="team-member-name">${escapeHtml(m.nome)}${leaderStar}</span>
          ${statusBadge}
        </div>
        <input
          type="text"
          class="team-activity-input"
          data-worker-name="${escapeHtml(m.nome)}"
          id="team-act-${i}"
          placeholder="Atividade diária de ${escapeHtml(m.nome)}..."
        >
      </div>
    `;
  }).join("");
}

function renderDiarioObras() {
  renderLeaderNavigationAndAlerts();
  if (!isCurrentUserStarredLeader()) return;

  // Alerts inside Diário tab
  const alerts = state.bootstrap?.leaderAlerts || [];
  const alertsBox = $("diario-alerts-box");
  if (alerts.length > 0) {
    alertsBox.hidden = false;
    $("diario-alerts-list").innerHTML = alerts.map((a) => `
      <p class="item-meta" style="color:#92400e; font-weight:700; margin:0.35rem 0;">
        • ${escapeHtml(a.message)}
      </p>
    `).join("");
  } else {
    alertsBox.hidden = true;
  }

  const select = $("diario-obra");
  const prev = select.value;
  const leaderJobs = (state.bootstrap?.leaderJobs || []).map((j) => j.label).filter(Boolean);
  const options = leaderJobs.length > 0 ? leaderJobs : getObraOptions();
  select.innerHTML = options.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("");
  if (prev && options.includes(prev)) select.value = prev;

  renderDiarioTeamList();
}

async function renderOutbox() {
  $("last-sync-info").textContent = `Última atualização de obras: ${formatShortTime(state.bootstrap?.lastSyncedAt)}`;
  const events = await getAllOutboxEvents();
  const listEl = $("outbox-list");

  if (events.length === 0) {
    listEl.innerHTML = `<p class="muted">Sem registos na fila. Tudo limpo!</p>`;
    return;
  }

  const labels = {
    PUNCH: "⏱️ Assiduidade",
    TASK_START: "▶ Início Tarefa",
    TASK_FINISH: "✓ Fim Tarefa",
    DIARIO: "📋 Diário de Obra"
  };

  listEl.innerHTML = [...events].reverse().map((evt) => {
    const badgeClass = evt.status === "synced" ? "badge-ok"
      : evt.status === "failed" ? "badge-danger"
      : "badge-warn";
    const statusLabel = evt.status === "synced" ? "Enviado"
      : evt.status === "syncing" ? "A enviar..."
      : evt.status === "failed" ? "Erro (vai tentar)"
      : "Pendente Offline";
    const summary = evt.payload?.evento
      ? `${evt.payload.evento} — ${evt.payload.obra}`
      : (evt.payload?.atividade ? `${evt.payload.atividade} (${evt.payload.obraName || ""})` : (evt.payload?.obraFull || ""));

    return `
      <div class="item-card">
        <div class="item-card-head">
          <h3 class="item-title">${labels[evt.type] || evt.type}</h3>
          <span class="badge ${badgeClass}">${statusLabel}</span>
        </div>
        <p class="item-meta">${escapeHtml(summary)}</p>
        <p class="item-meta">Registado: ${formatShortTime(evt.recorded_at)}</p>
        ${evt.lastError ? `<p class="form-error" style="margin-top:0.4rem;">${escapeHtml(evt.lastError)}</p>` : ""}
      </div>
    `;
  }).join("");
}

// --- Chronometer ---
function startChronoLoop() {
  stopChronoLoop();
  const tick = () => {
    if (!state.activeTask) return;
    const elapsed = Date.now() - new Date(state.activeTask.startedAt).getTime();
    $("active-task-chrono").textContent = formatDuration(elapsed);
  };
  tick();
  state.chronoTimer = setInterval(tick, 1000);
}

function stopChronoLoop() {
  if (state.chronoTimer) {
    clearInterval(state.chronoTimer);
    state.chronoTimer = null;
  }
}

// --- Actions: Punch (Assiduidade + Smart Gate + Mandatory Pre-17h Reason + Live Camera Selfie) ---
function stopCameraStream() {
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach((track) => track.stop());
    state.cameraStream = null;
  }
  const video = $("selfie-video");
  if (video) video.srcObject = null;
}

function initiatePunchFlow(evento, customObra = null, openObrasAfter = false) {
  const obra = customObra || (evento === "Saída"
    ? (state.bootstrap?.userStatus?.obra || "Estaleiro / Sede")
    : $("ponto-obra").value);

  state.pendingPunch = {
    evento,
    obra,
    alocacao: "",
    openObrasAfter
  };

  // Early exit rule: if clocking out BEFORE 17:00, require mandatory Nota de Saída
  if (evento === "Saída" && new Date().getHours() < 17) {
    $("early-exit-reason").value = "";
    $("early-exit-error").hidden = true;
    $("dialog-early-exit").showModal();
    return;
  }

  // Otherwise (Clock-In, or Clock-Out at/after 17:00) go straight to Live GPS + Selfie Camera
  openSelfieCameraForPunch();
}

async function openSelfieCameraForPunch() {
  if (!state.pendingPunch) return;
  const { evento, obra } = state.pendingPunch;

  const dialog = $("dialog-selfie-camera");
  const video = $("selfie-video");
  const gpsStatus = $("selfie-gps-status");
  const errEl = $("selfie-camera-error");
  const captureBtn = $("btn-selfie-capture");

  $("dialog-selfie-title").textContent = evento === "Entrada" ? "Selfie de Entrada" : "Selfie de Saída";
  $("dialog-selfie-desc").textContent = `${evento} — ${obra}`;
  errEl.hidden = true;
  captureBtn.disabled = true;
  gpsStatus.textContent = "📍 A obter localização GPS...";

  // Start GPS collection immediately in parallel with camera
  state.pendingPunch.gpsPromise = getCurrentGPS(8000).then((coords) => {
    if (coords.lat || coords.lng) {
      gpsStatus.textContent = `📍 GPS capturado (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`;
    } else {
      gpsStatus.textContent = "⚠️ GPS indisponível (será registado sem coordenadas)";
    }
    return coords;
  });

  dialog.showModal();

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    errEl.textContent = "Câmara não disponível neste navegador. É necessária câmara em direto para registar ponto.";
    errEl.hidden = false;
    return;
  }

  try {
    stopCameraStream();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 960 } },
      audio: false
    });
    state.cameraStream = stream;
    video.srcObject = stream;
    await video.play();
    captureBtn.disabled = false;
  } catch (camErr) {
    errEl.textContent = "Não foi possível abrir a câmara frontal. Autorize o acesso à câmara para registar o ponto.";
    errEl.hidden = false;
  }
}

async function captureSelfieAndSubmitPunch() {
  if (!state.pendingPunch || !state.cameraStream) return;
  const captureBtn = $("btn-selfie-capture");
  captureBtn.disabled = true;
  captureBtn.textContent = "A guardar...";

  try {
    const video = $("selfie-video");
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const maxDim = 960;
    let w = vw;
    let h = vh;
    if (w > maxDim || h > maxDim) {
      if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
      else { w = Math.round((w * maxDim) / h); h = maxDim; }
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, w, h);
    const selfieBase64 = canvas.toDataURL("image/jpeg", 0.72);

    const punch = state.pendingPunch;
    const gps = await (punch.gpsPromise || Promise.resolve({ lat: 0, lng: 0 }));

    stopCameraStream();
    $("dialog-selfie-camera").close();

    await enqueueOutboxEvent("PUNCH", {
      nome: state.session.user.nome,
      pin: state.session.pin,
      obra: punch.obra,
      evento: punch.evento,
      lat: gps.lat,
      lng: gps.lng,
      alocacao: punch.alocacao || "",
      fotoBase64: selfieBase64
    });

    // Optimistic local state update
    state.bootstrap.userStatus = {
      status: punch.evento,
      obra: punch.evento === "Entrada" ? punch.obra : ""
    };
    state.smartGateMode = "auto";
    await kvSet("bootstrap", state.bootstrap);

    const feedback = $("ponto-feedback");
    feedback.textContent = navigator.onLine
      ? `✅ ${punch.evento} em "${punch.obra}" registada com selfie e GPS! A sincronizar...`
      : `🔴 ${punch.evento} em "${punch.obra}" guardada offline com selfie e GPS!`;
    feedback.hidden = false;

    const shouldOpenObras = punch.openObrasAfter && punch.evento === "Entrada";
    state.pendingPunch = null;

    renderAll();
    triggerSync();

    if (shouldOpenObras) {
      setTimeout(() => switchTab("obras"), 600);
    }
  } finally {
    captureBtn.disabled = false;
    captureBtn.textContent = "📸 Tirar Selfie";
  }
}

// --- Actions: Start / Finish Task ---
function openStartTaskDialog(idx) {
  const task = (state.bootstrap?.playlist || [])[idx];
  if (!task) return;
  state.pendingStartTask = task;
  state.tempPhotos.startAntes = "";
  $("start-foto-input").value = "";
  $("start-foto-preview").hidden = true;
  $("dialog-start-desc").textContent = `${task.atividade} — ${task.obraNome} (${task.zona || "Geral"})`;
  $("dialog-start-task").showModal();
}

async function onStartDialogClose() {
  const dialog = $("dialog-start-task");
  const choice = dialog.returnValue;
  dialog.returnValue = ""; // Reset per modern-web-guidance dialog rule
  if (choice !== "confirm" || !state.pendingStartTask) return;

  const task = state.pendingStartTask;
  const clientTaskId = generateUUID();
  const startedAt = new Date().toISOString();

  await enqueueOutboxEvent("TASK_START", {
    client_task_id: clientTaskId,
    obraId: task.obraId,
    obraName: task.obraNome,
    nome: state.session.user.nome,
    cargo: state.session.user.cargo || "Operacional",
    area: task.zona || "Geral",
    atividade: task.atividade,
    fotoAntes: state.tempPhotos.startAntes || ""
  });

  state.activeTask = {
    client_task_id: clientTaskId,
    obraId: task.obraId,
    obraNome: task.obraNome,
    atividade: task.atividade,
    zona: task.zona || "Geral",
    startedAt
  };
  await kvSet("activeTask", state.activeTask);

  task.estado = "Em Curso";
  await kvSet("bootstrap", state.bootstrap);

  renderAll();
  triggerSync();
}

function openFinishTaskDialog(mode) {
  if (!state.activeTask) return;
  state.finishMode = mode;
  state.tempPhotos.finishDepois = "";
  $("finish-foto-input").value = "";
  $("finish-foto-preview").hidden = true;
  $("finish-notas-input").value = "";

  const isSuspend = mode === "Suspensa";
  $("dialog-finish-title").textContent = isSuspend ? "Suspender Tarefa" : "Concluir Tarefa";
  $("dialog-finish-desc").textContent = `${state.activeTask.atividade} — ${state.activeTask.obraNome}`;
  $("finish-perc-input").value = isSuspend ? "50" : "100";
  $("finish-perc-val").textContent = isSuspend ? "50%" : "100%";
  $("finish-confirm-btn").textContent = isSuspend ? "Suspender" : "Concluir";
  $("finish-confirm-btn").className = `btn ${isSuspend ? "btn-warn" : "btn-success"}`;

  $("dialog-finish-task").showModal();
}

async function onFinishDialogClose() {
  const dialog = $("dialog-finish-task");
  const choice = dialog.returnValue;
  dialog.returnValue = ""; // Reset per modern-web-guidance dialog rule
  if (choice !== "confirm" || !state.activeTask) return;

  const t = state.activeTask;
  const perc = Number($("finish-perc-input").value) || 0;
  const notas = $("finish-notas-input").value.trim();

  await enqueueOutboxEvent("TASK_FINISH", {
    client_task_id: t.client_task_id,
    obraId: t.obraId,
    obraName: t.obraNome,
    nome: state.session.user.nome,
    cargo: state.session.user.cargo || "Operacional",
    area: t.zona,
    atividade: t.atividade,
    estado: state.finishMode,
    percentagem: perc,
    notas,
    fotoDepois: state.tempPhotos.finishDepois || ""
  });

  // Optimistic update on playlist
  const match = (state.bootstrap?.playlist || []).find(
    (p) => p.obraId === t.obraId && p.atividade === t.atividade && (p.zona || "Geral") === t.zona
  );
  if (match) {
    match.estado = state.finishMode;
    match.perc = perc;
    await kvSet("bootstrap", state.bootstrap);
  }

  state.activeTask = null;
  await kvDelete("activeTask");

  renderAll();
  triggerSync();
}

// --- Actions: Diário de Obra ---
async function handleDiarioSubmit(e) {
  e.preventDefault();
  const feedback = $("diario-feedback");
  feedback.hidden = true;

  const obraFull = $("diario-obra").value;
  const ocorrencias = $("diario-ocorrencias").value.trim();
  if (!obraFull || !ocorrencias) {
    (!obraFull ? $("diario-obra") : $("diario-ocorrencias")).focus();
    return;
  }

  const obraId = obraFull.includes(" - ") ? obraFull.split(" - ")[0].trim() : "";
  const obraName = obraFull.includes(" - ") ? obraFull.split(" - ").slice(1).join(" - ").trim() : obraFull;

  // Collect daily activity per team member (entire team + leader)
  const equipaAtividades = [];
  document.querySelectorAll(".team-activity-input").forEach((inp) => {
    const worker = inp.dataset.workerName;
    const val = inp.value.trim();
    if (worker) {
      equipaAtividades.push({ nome: worker, atividade: val || "Conforme registo geral do Diário" });
    }
  });

  await enqueueOutboxEvent("DIARIO", {
    obraId,
    obraName,
    obraFull,
    nome: state.session.user.nome,
    tempoManha: $("diario-tempo-manha").value,
    tempoTarde: $("diario-tempo-tarde").value,
    ocorrencias,
    motivoParagem: $("diario-paragem").value.trim(),
    equipaAtividades,
    atividades: equipaAtividades,
    materiais: [],
    fotoBase64: state.tempPhotos.diario || ""
  });

  // Clear local clock-out alerts for this obra now that Diário is submitted
  if (Array.isArray(state.bootstrap?.leaderAlerts)) {
    state.bootstrap.leaderAlerts = state.bootstrap.leaderAlerts.filter((a) => a.obraLabel !== obraFull);
    await kvSet("bootstrap", state.bootstrap);
  }

  $("diario-ocorrencias").value = "";
  $("diario-paragem").value = "";
  $("diario-foto").value = "";
  $("diario-foto-preview").hidden = true;
  state.tempPhotos.diario = "";
  document.querySelectorAll(".team-activity-input").forEach((inp) => { inp.value = ""; });

  feedback.textContent = navigator.onLine
    ? "✅ Diário de Obra guardado! A sincronizar..."
    : "🔴 Diário de Obra guardado offline! Será enviado assim que houver rede.";
  feedback.hidden = false;

  renderAll();
  triggerSync();
}

// --- Sync Trigger ---
async function triggerSync() {
  await syncOutbox(async () => {
    await updateStatusBanner();
    await renderOutbox();
  });
  await updateStatusBanner();
  await renderOutbox();
}

// --- Photo Compression Bindings ---
function bindPhotoInput(inputId, previewId, tempKey) {
  $(inputId).addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) {
      state.tempPhotos[tempKey] = "";
      $(previewId).hidden = true;
      return;
    }
    try {
      const compressed = await compressImageFile(file);
      state.tempPhotos[tempKey] = compressed;
      $(previewId).src = compressed;
      $(previewId).hidden = false;
    } catch {
      state.tempPhotos[tempKey] = "";
      $(previewId).hidden = true;
    }
  });
}

// --- Navigation ---
function switchTab(tabName) {
  if (tabName === "diario" && !isCurrentUserStarredLeader()) {
    tabName = "ponto";
  }
  state.activeTab = tabName;
  for (const name of ["ponto", "obras", "diario", "sync"]) {
    $(`tab-${name}`).hidden = name !== tabName;
  }
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    if (btn.dataset.tab === tabName) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  });
  renderLeaderNavigationAndAlerts();
  if (tabName === "sync") renderOutbox();
}

// --- Init ---
async function init() {
  registerSW();
  installDialogLightDismissFallback();

  // Bind Login
  $("login-form").addEventListener("submit", handleLoginSubmit);

  // Bind Header
  $("btn-refresh-data").addEventListener("click", async () => {
    await refreshBootstrap();
    await triggerSync();
  });
  $("btn-logout").addEventListener("click", async () => {
    state.session = null;
    $("app-shell").hidden = true;
    $("view-login").hidden = false;
    $("login-pin").value = "";
    stopChronoLoop();
  });

  // Bind Bottom Nav
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Bind Ponto + Smart Gate + Early Exit + Live Selfie Camera
  $("btn-smartgate-yes").addEventListener("click", () => {
    const sg = getSmartGateData();
    if (sg.programmedToday) {
      initiatePunchFlow("Entrada", sg.programmedToday.label, true);
    }
  });
  $("btn-smartgate-other").addEventListener("click", () => {
    state.smartGateMode = "other";
    renderPonto();
  });
  $("btn-smartgate-back").addEventListener("click", () => {
    state.smartGateMode = "auto";
    renderPonto();
  });
  $("btn-punch-in").addEventListener("click", () => initiatePunchFlow("Entrada", null, true));
  $("btn-punch-out").addEventListener("click", () => initiatePunchFlow("Saída", null, false));
  $("btn-consult-only").addEventListener("click", () => switchTab("obras"));

  // Early Exit (<17:00) mandatory reason modal
  $("btn-early-exit-cancel").addEventListener("click", () => {
    state.pendingPunch = null;
    $("dialog-early-exit").close();
  });
  $("form-early-exit").addEventListener("submit", (e) => {
    e.preventDefault();
    const reason = $("early-exit-reason").value.trim();
    const errEl = $("early-exit-error");
    if (reason.length < 3) {
      errEl.textContent = "Por favor indique o motivo da saída antecipada.";
      errEl.hidden = false;
      $("early-exit-reason").focus();
      return;
    }
    errEl.hidden = true;
    if (state.pendingPunch) {
      state.pendingPunch.alocacao = `Saída Antecipada: ${reason}`;
    }
    $("dialog-early-exit").close();
    openSelfieCameraForPunch();
  });

  // Live Selfie Camera modal (no gallery upload allowed)
  $("btn-selfie-capture").addEventListener("click", captureSelfieAndSubmitPunch);
  $("btn-selfie-cancel").addEventListener("click", () => {
    stopCameraStream();
    state.pendingPunch = null;
    $("dialog-selfie-camera").close();
  });
  $("dialog-selfie-camera").addEventListener("close", () => {
    stopCameraStream();
  });

  // Bind Obras
  $("subtab-hoje").addEventListener("click", () => {
    state.missionFilter = "hoje";
    $("subtab-hoje").setAttribute("aria-pressed", "true");
    $("subtab-proximos").setAttribute("aria-pressed", "false");
    renderObras();
  });
  $("subtab-proximos").addEventListener("click", () => {
    state.missionFilter = "proximos";
    $("subtab-hoje").setAttribute("aria-pressed", "false");
    $("subtab-proximos").setAttribute("aria-pressed", "true");
    renderObras();
  });
  $("playlist-container").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-start-task-idx]");
    if (btn) openStartTaskDialog(Number(btn.dataset.startTaskIdx));
  });
  $("btn-suspend-active-task").addEventListener("click", () => openFinishTaskDialog("Suspensa"));
  $("btn-finish-active-task").addEventListener("click", () => openFinishTaskDialog("Concluída"));
  $("dialog-start-task").addEventListener("close", onStartDialogClose);
  $("dialog-finish-task").addEventListener("close", onFinishDialogClose);
  $("finish-perc-input").addEventListener("input", (e) => {
    $("finish-perc-val").textContent = `${e.target.value}%`;
  });
  bindPhotoInput("start-foto-input", "start-foto-preview", "startAntes");
  bindPhotoInput("finish-foto-input", "finish-foto-preview", "finishDepois");

  // Bind Diário (Starred Team Leader)
  $("diario-form").addEventListener("submit", handleDiarioSubmit);
  $("diario-obra").addEventListener("change", renderDiarioTeamList);
  $("leader-alert-banner").addEventListener("click", () => switchTab("diario"));
  bindPhotoInput("diario-foto", "diario-foto-preview", "diario");

  // Bind Sync Tab & Status Bar
  $("btn-sync-now").addEventListener("click", triggerSync);
  $("status-sync-btn").addEventListener("click", triggerSync);
  $("btn-clear-synced").addEventListener("click", async () => {
    await clearSyncedOutboxEvents();
    await renderOutbox();
    await updateStatusBanner();
  });

  // Connectivity Listeners + Periodic Auto-Sync
  window.addEventListener("online", async () => {
    await updateStatusBanner();
    await triggerSync();
    await refreshBootstrap();
  });
  window.addEventListener("offline", updateStatusBanner);
  setInterval(() => {
    if (navigator.onLine && state.session) {
      triggerSync();
      if (isCurrentUserStarredLeader()) refreshBootstrap();
    }
  }, 60000);

  // Restore saved session automatically if present
  await loadCollaboratorNames();
  const savedSession = await kvGet("session");
  if (savedSession && savedSession.user) {
    state.session = savedSession;
    await enterApp(navigator.onLine);
  } else {
    await updateStatusBanner();
  }
}

init();
