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

// --- Curated Dropdown Lists (Zero Typos) ---
const NATIONALITIES_PT = [
  "Portuguesa", "Brasileira", "Angolana", "Cabo-verdiana", "Guineense (Guiné-Bissau)",
  "Moçambicana", "São-tomense", "Timorense",
  "Alemã", "Argentina", "Australiana", "Austríaca", "Bangladesa", "Belga", "Bielorrussa",
  "Boliviana", "Bósnia", "Búlgara", "Canadiana", "Chilena", "Chinesa", "Colombiana",
  "Coreana", "Croata", "Cubana", "Dinamarquesa", "Egípcia", "Equatoriana", "Eslovaca",
  "Eslovena", "Espanhola", "Estónia", "Filipina", "Finlandesa", "Francesa", "Ganesa",
  "Georgiana", "Grega", "Holandesa", "Húngara", "Indiana", "Indonésia", "Iraniana",
  "Irlandesa", "Italiana", "Japonesa", "Letã", "Lituana", "Luxemburguesa", "Marroquina",
  "Mexicana", "Moldava", "Nepalesa", "Nigeriana", "Norte-americana", "Norueguesa",
  "Paquistanesa", "Paraguaia", "Peruana", "Polaca", "Reino Unido (Britânica)", "Romena",
  "Russa", "Senegalesa", "Sérvia", "Sueca", "Suíça", "Tunisina", "Turca", "Ucraniana",
  "Uruguaia", "Venezuelana", "Vietnamita", "Outra"
];

const LANGUAGES_PT = [
  "Português", "Espanhol", "Inglês", "Francês", "Crioulo Cabo-verdiano", "Crioulo da Guiné-Bissau",
  "Alemão", "Árabe", "Bengali", "Búlgaro", "Chinês (Mandarim)", "Coreano", "Croata",
  "Grego", "Hindi", "Holandês", "Húngaro", "Italiano", "Japonês", "Moldavo", "Nepalês",
  "Polaco", "Romeno", "Russo", "Sérvio", "Turco", "Ucraniano", "Urdu", "Vietnamita", "Outro"
];

function populateSelectWithValue(selectEl, optionsList, currentVal) {
  if (!selectEl) return;
  const val = String(currentVal || "").trim();
  const items = optionsList.slice();
  if (val && !items.includes(val)) items.unshift(val);
  selectEl.innerHTML = `<option value="">Selecionar...</option>` +
    items.map((opt) => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`).join("");
  selectEl.value = val;
}

// --- App State ---
const state = {
  session: null,         // { user, pin, pinHash, loggedInAt }
  pending2SV: null,      // { nome, pin, pinHash, deviceId }
  pendingForcePin: null, // { user, currentPin }
  bootstrap: null,       // { userStatus, obras, allActiveObras, playlist, todayJobs, upcomingJobs, smartGate, lastSyncedAt }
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
    finishDepois: "",
    fotoPerfil: "",
    docFrente: "",
    docVerso: "",
    docAr: "",
    docEm: ""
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
      if (!res || !res.ok) {
        throw new Error((res && res.message) || "PIN incorreto.");
      }
      if (res.requires2SV) {
        state.pending2SV = {
          nome,
          pin,
          pinHash,
          deviceId,
          hasPhone: Boolean(res.hasPhone),
          hasEmail: Boolean(res.hasEmail),
          maskedPhone: res.maskedPhone || "",
          maskedEmail: res.maskedEmail || ""
        };
        $("login-form").hidden = true;
        $("login-2sv-form").hidden = false;
        $("login-2sv-error").hidden = true;
        $("login-2sv-code").value = "";

        if (res.chooseChannel) {
          $("login-2sv-info").textContent = "Escolha como pretende receber o código 2SV:";
          $("btn-2sv-whatsapp").textContent = `💬 Receber por WhatsApp (${res.maskedPhone || ""})`;
          $("btn-2sv-email").textContent = `✉️ Receber por Email (${res.maskedEmail || ""})`;
          $("login-2sv-channel-picker").hidden = false;
          $("login-2sv-code-section").hidden = true;
          $("btn-2sv-cancel-picker").hidden = false;
        } else {
          $("login-2sv-info").textContent = res.message || `Código 2SV enviado.`;
          $("login-2sv-channel-picker").hidden = true;
          $("login-2sv-code-section").hidden = false;
          $("btn-2sv-cancel-picker").hidden = true;
          $("btn-2sv-switch-channel").hidden = !(res.hasPhone && res.hasEmail);
          $("login-2sv-code").focus();
        }
        return;
      }
      if (!res.user) {
        throw new Error((res && res.message) || "PIN incorreto.");
      }
      if (res.user.mustChangePin) {
        openForcePinChange(res.user, pin);
        return;
      }
      state.session = { user: res.user, pin, pinHash, loggedInAt: new Date().toISOString() };
      await kvSet("session", state.session);
      await enterApp(true);
    } else {
      // Offline unlock against last verified user credentials (requires typing the real PIN!)
      const saved = (await kvGet("session")) || (await kvGet("offlineCreds"));
      if (saved && saved.user && saved.user.nome === nome && saved.pinHash === pinHash) {
        state.session = saved;
        await kvSet("session", state.session);
        await enterApp(false);
      } else {
        throw new Error("Sem ligação à internet ou PIN incorreto. Só é possível entrar offline com o último utilizador validado neste telemóvel.");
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

async function request2SVChannel(channel) {
  if (!state.pending2SV) return;
  const errEl = $("login-2sv-error");
  errEl.hidden = true;
  const btnWa = $("btn-2sv-whatsapp");
  const btnEm = $("btn-2sv-email");
  btnWa.disabled = true;
  btnEm.disabled = true;
  $("login-2sv-info").textContent = channel === "whatsapp" ? "💬 A enviar código por WhatsApp..." : "✉️ A enviar código por Email...";

  try {
    const { nome, deviceId } = state.pending2SV;
    const res = await SyncAdapter.send2SV(nome, deviceId, channel);
    if (!res || !res.ok) {
      throw new Error((res && res.message) || "Erro ao enviar código 2SV.");
    }
    $("login-2sv-info").textContent = res.message;
    $("login-2sv-channel-picker").hidden = true;
    $("btn-2sv-cancel-picker").hidden = true;
    $("login-2sv-code-section").hidden = false;
    $("btn-2sv-switch-channel").hidden = !(state.pending2SV.hasPhone && state.pending2SV.hasEmail);
    $("login-2sv-code").value = "";
    $("login-2sv-code").focus();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
    $("login-2sv-info").textContent = "Escolha como pretende receber o código 2SV:";
  } finally {
    btnWa.disabled = false;
    btnEm.disabled = false;
  }
}

async function handle2SVSubmit(e) {
  e.preventDefault();
  if (!state.pending2SV) return;
  const errEl = $("login-2sv-error");
  errEl.hidden = true;

  const code = $("login-2sv-code").value.trim();
  if (!/^\d{6}$/.test(code)) {
    errEl.textContent = "Introduza os 6 dígitos enviados para o seu email.";
    errEl.hidden = false;
    $("login-2sv-code").focus();
    return;
  }

  const btn = $("btn-2sv-verify");
  btn.disabled = true;
  btn.textContent = "A verificar...";

  try {
    const { nome, pin, pinHash, deviceId } = state.pending2SV;
    const res = await SyncAdapter.verify2SV(nome, deviceId, code);
    if (!res || !res.ok || !res.user) {
      throw new Error((res && res.message) || "Código 2SV inválido.");
    }
    state.pending2SV = null;
    $("login-2sv-form").hidden = true;
    if (res.user.mustChangePin) {
      openForcePinChange(res.user, pin);
      return;
    }
    state.session = { user: res.user, pin, pinHash, loggedInAt: new Date().toISOString() };
    $("login-form").hidden = false;
    await kvSet("session", state.session);
    await enterApp(true);
  } catch (err) {
    errEl.textContent = err.message || "Falha na verificação 2SV.";
    errEl.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "✓ Confirmar";
  }
}

function isStrongAlphanumericPin(pin) {
  const s = String(pin || "").trim();
  return s.length >= 6 && /[a-zA-Z]/.test(s) && /\d/.test(s);
}

function openForcePinChange(user, currentPin) {
  state.pendingForcePin = { user, currentPin };
  $("app-shell").hidden = true;
  $("view-login").hidden = false;
  $("login-form").hidden = true;
  $("login-2sv-form").hidden = true;
  $("login-force-pin-form").hidden = false;
  $("force-pin-new").value = "";
  $("force-pin-confirm").value = "";
  $("force-pin-error").hidden = true;
  $("force-pin-new").focus();
}

async function handleForcePinSubmit(e) {
  e.preventDefault();
  if (!state.pendingForcePin) return;
  const errEl = $("force-pin-error");
  errEl.hidden = true;

  const newPin = $("force-pin-new").value.trim();
  const confirmPin = $("force-pin-confirm").value.trim();
  const { user, currentPin } = state.pendingForcePin;

  if (!isStrongAlphanumericPin(newPin)) {
    errEl.textContent = "❌ O novo PIN deve ter pelo menos 6 caracteres com letras e números.";
    errEl.hidden = false;
    $("force-pin-new").focus();
    return;
  }
  if (newPin !== confirmPin) {
    errEl.textContent = "❌ Os dois campos de PIN não coincidem.";
    errEl.hidden = false;
    $("force-pin-confirm").focus();
    return;
  }
  if (newPin === currentPin) {
    errEl.textContent = "❌ Escolha um PIN diferente do PIN atual.";
    errEl.hidden = false;
    $("force-pin-new").focus();
    return;
  }

  const btn = $("btn-force-pin-save");
  btn.disabled = true;
  btn.textContent = "A guardar novo PIN...";

  try {
    const res = await SyncAdapter.changePin(user.nome, currentPin, newPin);
    if (!res || !res.ok) {
      throw new Error((res && res.message) || "Erro ao guardar novo PIN.");
    }
    user.mustChangePin = false;
    const newPinHash = await hashPin(user.nome, newPin);
    state.session = { user, pin: newPin, pinHash: newPinHash, loggedInAt: new Date().toISOString() };
    state.pendingForcePin = null;
    $("login-force-pin-form").hidden = true;
    $("login-form").hidden = false;
    await kvSet("session", state.session);
    await enterApp(true);
  } catch (err) {
    errEl.textContent = err.message || "Falha ao atualizar PIN.";
    errEl.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "🔒 Guardar Novo PIN e Entrar";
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
        leaderDiarioByObra: res.leaderDiarioByObra || {},
        schedulePace: res.schedulePace || { overallStatus: "ON_TRACK", summary: "", details: [] },
        profile: res.profile || null,
        leaderboard: res.leaderboard || [],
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
  renderPerfil();
  renderOutbox();
  updateStatusBanner();
}

function renderPaceBanner(elId) {
  const el = $(elId);
  if (!el) return;
  const pace = state.bootstrap?.schedulePace;
  if (!pace || !pace.summary) {
    el.hidden = true;
    return;
  }
  el.dataset.pace = pace.overallStatus || "ON_TRACK";
  el.textContent = pace.summary;
  el.hidden = false;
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
    renderPaceBanner("smartgate-pace-banner");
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
  renderPaceBanner("obras-pace-banner");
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
    const leaderJobIds = new Set((state.bootstrap?.leaderJobs || []).map((lj) => String(lj.obraId || "").trim().toLowerCase()));
    listEl.innerHTML = jobs.map((j) => {
      const { label: locLabel, mapsUrl } = parseLocationAndMapsUrl(j);
      const isLeaderOnJob = (j.obraId && leaderJobIds.has(String(j.obraId).trim().toLowerCase())) || j.papel === "Líder de Equipa";
      return `
      <div class="item-card">
        <div class="item-card-head">
          <h3 class="item-title">${escapeHtml(j.obraId ? `${j.obraId} — ${j.projeto}` : j.projeto)}</h3>
          ${isLeaderOnJob ? `<span class="badge badge-warn">⭐ Líder de Equipa</span>` : ""}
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

function renderDiarioActivitiesAndProducts() {
  const obraLabel = $("diario-obra").value;
  const diarioMap = state.bootstrap?.leaderDiarioByObra || {};
  const info = diarioMap[obraLabel] || { activities: [], products: [] };
  const activities = info.activities || [];
  const products = info.products || [];

  // 1. Planned Activities Progress (like Office Progress Modal)
  const actContainer = $("diario-activities-list");
  if (activities.length === 0) {
    actContainer.innerHTML = `<p class="muted">Sem atividades planeadas encontradas para esta obra.</p>`;
  } else {
    actContainer.innerHTML = activities.map((t, i) => {
      const p = t.pace || { status: "ON_TRACK", dailyTargetQty: 0, expectedQty: 0, shortfallQty: 0, aheadQty: 0, tomorrowTargetQty: 0 };
      let paceHtml = "";
      if (p.status === "BEHIND") {
        paceHtml = `<p class="form-error" style="margin:0.35rem 0 0; font-size:0.8rem;">⚠️ Em atraso: faltam ${p.shortfallQty} ${escapeHtml(t.un)} (amanhã: ${p.tomorrowTargetQty} ${escapeHtml(t.un)} = pendente + programado)</p>`;
      } else if (p.status === "AHEAD") {
        paceHtml = `<p class="form-success" style="margin:0.35rem 0 0; font-size:0.8rem;">🚀 Adiantado em +${p.aheadQty} ${escapeHtml(t.un)} face ao rendimento previsto!</p>`;
      } else if (p.dailyTargetQty > 0) {
        paceHtml = `<p class="item-meta" style="margin-top:0.25rem;">🎯 Meta diária (TEO/Receita): <strong>${p.dailyTargetQty} ${escapeHtml(t.un)}/dia</strong></p>`;
      }
      const dateStr = (t.startDate || t.endDate) ? `📅 ${escapeHtml(t.startDate || "")} → ${escapeHtml(t.endDate || "")}` : "";
      return `
        <div class="team-member-row diario-act-card" data-act-idx="${i}">
          <div class="team-member-head">
            <span class="team-member-name">#${i + 1} ${escapeHtml(t.atividade)}</span>
            <span class="badge ${t.progresso >= 100 ? "badge-ok" : t.progresso > 0 ? "badge-warn" : "badge-info"}">${escapeHtml(t.qty)} ${escapeHtml(t.un)}</span>
          </div>
          <p class="item-meta">📍 ${escapeHtml(t.area)} • 👤 ${escapeHtml(t.responsavel || "Equipa")}</p>
          ${dateStr ? `<p class="item-meta">${dateStr}</p>` : ""}
          <div class="diario-act-slider-row">
            <input type="range" class="diario-act-range" data-act-idx="${i}" min="0" max="100" step="5" value="${Math.round(t.progresso || 0)}" style="accent-color: var(--brand-dark); min-height: 44px;">
            <strong class="diario-act-pct-label" id="diario-act-pct-${i}">${Math.round(t.progresso || 0)}%</strong>
          </div>
          <p class="item-meta" id="diario-act-qty-${i}">Executado acumulado: <strong>${t.actualQty || 0} / ${t.qty} ${escapeHtml(t.un)}</strong></p>
          <select class="diario-act-status" data-act-idx="${i}" style="margin-top:0.35rem; min-height:42px;">
            <option value="Por Iniciar" ${t.estado === "Por Iniciar" ? "selected" : ""}>⏳ Por Iniciar</option>
            <option value="Em Curso" ${t.estado === "Em Curso" ? "selected" : ""}>⚡ Em Curso</option>
            <option value="Concluída" ${t.estado === "Concluída" ? "selected" : ""}>✅ Concluída</option>
          </select>
          <input type="text" class="diario-act-obs" data-act-idx="${i}" value="${escapeHtml(t.obs || "")}" placeholder="Observações da atividade..." style="margin-top:0.4rem; min-height:42px;">
          <div id="diario-act-pace-${i}">${paceHtml}</div>
        </div>
      `;
    }).join("");

    // Live slider feedback + live pace warning recalculation
    actContainer.querySelectorAll(".diario-act-range").forEach((slider) => {
      slider.addEventListener("input", (e) => {
        const idx = Number(e.target.dataset.actIdx);
        const pct = Number(e.target.value) || 0;
        const t = activities[idx];
        if (!t) return;
        const execQty = Math.round(((t.qty || 0) * (pct / 100)) * 10) / 10;
        $(`diario-act-pct-${idx}`).textContent = `${pct}%`;
        $(`diario-act-qty-${idx}`).innerHTML = `Executado acumulado: <strong>${execQty} / ${t.qty} ${escapeHtml(t.un)}</strong>`;
        const statusSel = actContainer.querySelector(`.diario-act-status[data-act-idx="${idx}"]`);
        if (statusSel) {
          if (pct >= 100) statusSel.value = "Concluída";
          else if (pct > 0) statusSel.value = "Em Curso";
        }
        const expected = t.pace?.expectedQty || 0;
        const daily = t.pace?.dailyTargetQty || 0;
        const paceEl = $(`diario-act-pace-${idx}`);
        if (paceEl && expected > 0) {
          const diff = Math.round((execQty - expected) * 10) / 10;
          if (pct < 100 && diff < -0.5) {
            const miss = Math.abs(diff);
            const tom = Math.round(Math.min((t.qty || 0) - execQty, miss + daily) * 10) / 10;
            paceEl.innerHTML = `<p class="form-error" style="margin:0.35rem 0 0; font-size:0.8rem;">⚠️ Em atraso: faltam ${miss} ${escapeHtml(t.un)} (amanhã: ${tom} ${escapeHtml(t.un)} = pendente + programado)</p>`;
          } else if (diff > 0.5) {
            paceEl.innerHTML = `<p class="form-success" style="margin:0.35rem 0 0; font-size:0.8rem;">🚀 Adiantado em +${diff} ${escapeHtml(t.un)} face ao plano!</p>`;
          } else {
            paceEl.innerHTML = `<p class="item-meta" style="margin-top:0.25rem;">✅ No prazo (esperado: ${expected} ${escapeHtml(t.un)})</p>`;
          }
        }
      });
    });
  }

  // 2. Daily Product Consumption (Planned BOM + Extra Products)
  const prodContainer = $("diario-products-list");
  if (products.length === 0) {
    prodContainer.innerHTML = `<p class="muted">Sem produtos BOM pré-carregados. Use "+ Adicionar Outro Produto" para registar consumos.</p>`;
  } else {
    prodContainer.innerHTML = products.map((p, idx) => {
      const lowWarn = p.remainingQty <= 0 ? `<span class="badge badge-danger">Sem saldo previsto</span>` : `<span class="badge badge-info">Restam ${p.remainingQty} ${escapeHtml(p.unit)}</span>`;
      return `
        <div class="team-member-row diario-prod-row" data-prod-id="${escapeHtml(p.id)}" data-prod-name="${escapeHtml(p.name)}" data-prod-unit="${escapeHtml(p.unit)}">
          <div class="team-member-head">
            <span class="team-member-name">${escapeHtml(p.name)}</span>
            ${lowWarn}
          </div>
          <div class="product-row-grid">
            <span class="item-meta">Previsto: ${p.plannedQty} ${escapeHtml(p.unit)} • Usado: ${p.usedSoFar}</span>
            <input type="text" inputmode="decimal" class="diario-prod-qty" id="prod-qty-${idx}" placeholder="Hoje (${escapeHtml(p.unit)})" style="min-height:42px;">
          </div>
        </div>
      `;
    }).join("");
  }
}

function appendExtraProductRow() {
  const prodContainer = $("diario-products-list");
  const placeholder = prodContainer.querySelector("p.muted");
  if (placeholder) placeholder.remove();
  const row = document.createElement("div");
  row.className = "team-member-row diario-prod-extra-row";
  row.innerHTML = `
    <div class="product-row-grid">
      <input type="text" class="diario-extra-prod-name" placeholder="Nome do produto usado..." style="min-height:42px;">
      <input type="text" inputmode="decimal" class="diario-extra-prod-qty" placeholder="Qtd hoje" style="min-height:42px;">
    </div>
  `;
  prodContainer.appendChild(row);
}

function toDriveThumbnailUrl(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  if (s.startsWith("data:image")) return s;
  if (s.includes("drive.google.com")) {
    const m = s.match(/[-\w]{25,}/);
    if (m) return `https://drive.google.com/thumbnail?id=${m[0]}&sz=w600`;
  }
  return s;
}

function setDocPhotoPreview(imgId, emptyId, urlOrData) {
  const img = $(imgId);
  const empty = $(emptyId);
  const src = toDriveThumbnailUrl(urlOrData);
  if (src) {
    img.src = src;
    img.hidden = false;
    if (empty) empty.hidden = true;
  } else {
    img.removeAttribute("src");
    img.hidden = true;
    if (empty) empty.hidden = false;
  }
}

function renderPerfil() {
  const p = state.bootstrap?.profile || state.session?.user || {};
  $("perfil-heading").textContent = p.nome || "Colaborador";
  $("perfil-cargo").textContent = [p.cargo, p.zona].filter(Boolean).join(" • ") || "Operacional";
  $("perfil-meta").textContent = [p.id ? `ID: ${p.id}` : "", p.status ? `Estado: ${p.status}` : "", p.dataContratacao ? `Admissão: ${p.dataContratacao}` : ""].filter(Boolean).join(" • ");

  // Profile Avatar Photo (Col N)
  const avatarSrc = toDriveThumbnailUrl(state.tempPhotos.fotoPerfil || p.fotoUrl);
  $("perfil-avatar-img").src = avatarSrc || "/icon.svg";

  // 5 KPI Cards (Cols AL-AP)
  $("kpi-atp").textContent = p.rankGlobal || "N/A";
  $("kpi-assid").textContent = p.kpiAssiduidade || "N/A";
  $("kpi-perf").textContent = p.kpiPerformance || "N/A";
  $("kpi-qual").textContent = p.kpiQualidade || "N/A";
  $("kpi-fiab").textContent = p.kpiFiabilidade || "N/A";

  // Accordion 1: Personal & Access
  $("perfil-email").value = p.email || "";
  $("perfil-telefone").value = p.telefone || "";
  $("perfil-aniversario").value = p.aniversario || "";
  populateSelectWithValue($("perfil-nacionalidade"), NATIONALITIES_PT, p.nacionalidade);
  $("perfil-estado-civil").value = p.estadoCivil || "";
  populateSelectWithValue($("perfil-idioma"), LANGUAGES_PT, p.idioma);
  $("perfil-readonly-info").textContent = [
    p.consentimentoGps ? `RGPD GPS: ${p.consentimentoGps}` : "",
    p.dataContratacao ? `Data Contratação: ${p.dataContratacao}` : ""
  ].filter(Boolean).join(" • ");

  // Accordion 3: Documents & ID (with real photos!)
  $("perfil-doc-tipo").value = p.docIdTipo || "";
  $("perfil-doc-num").value = p.docIdNumero || "";
  $("perfil-doc-val").value = p.docIdValidade || "";
  setDocPhotoPreview("doc-frente-img", "doc-frente-empty", state.tempPhotos.docFrente || p.fotoDocFrenteUrl);
  setDocPhotoPreview("doc-verso-img", "doc-verso-empty", state.tempPhotos.docVerso || p.fotoDocVersoUrl);
  $("perfil-nif").value = p.docNif || "";
  $("perfil-niss").value = p.docNiss || "";
  $("perfil-ar-num").value = p.docArNumero || "";
  $("perfil-ar-val").value = p.docArValidade || "";
  setDocPhotoPreview("doc-ar-img", "doc-ar-empty", state.tempPhotos.docAr || p.docArFicheiroUrl);

  // Accordion 4: Health, Emergency & Medical Exam
  $("perfil-emerg-nome").value = p.contactoEmergencia || "";
  $("perfil-emerg-tel").value = p.telefoneEmergencia || "";
  $("perfil-sangue").value = p.tipoSanguineo || "";
  $("perfil-em-val").value = p.docEmValidade || "";
  $("perfil-alergias").value = p.alergias || "";
  setDocPhotoPreview("doc-em-img", "doc-em-empty", state.tempPhotos.docEm || p.docEmFicheiroUrl);

  // Accordion 5: EPI / Uniform Sizes (dropdowns)
  populateSelectWithValue($("perfil-camisa"), ["XS", "S", "M", "L", "XL", "XXL", "3XL"], p.tamanhoCamisa);
  populateSelectWithValue($("perfil-calca"), ["2XS", "XS", "S", "M", "L", "XL", "XXL", "3XL"], p.tamanhoCalca);
  populateSelectWithValue($("perfil-calcado"), ["36", "37", "38", "39", "40", "41", "42", "43", "44", "45", "46"], p.tamanhoCalcado);

  // Team Ranking Banner + Expandable Full Leaderboard
  const lbEl = $("perfil-leaderboard");
  const lb = state.bootstrap?.leaderboard || [];
  const myNameLow = String(p.nome || "").toLowerCase();
  const myEntry = lb.find((item) => item.nome.toLowerCase() === myNameLow);
  const myPosEl = $("team-rank-my-pos");
  const podiumEl = $("team-rank-podium");

  if (lb.length === 0) {
    myPosEl.textContent = "N/A";
    podiumEl.textContent = "Toque para ver";
    lbEl.innerHTML = `<p class="muted">Ranking ainda sem pontuações calculadas.</p>`;
  } else {
    myPosEl.textContent = myEntry
      ? `#${myEntry.position}/${lb.length}`
      : `${lb.length} eq.`;
    podiumEl.textContent = "Ver classificação ▾";

    lbEl.innerHTML = lb.map((item) => {
      const isMe = item.nome.toLowerCase() === myNameLow;
      const medal = item.position === 1 ? "🥇" : item.position === 2 ? "🥈" : item.position === 3 ? "🥉" : `#${item.position}`;
      return `
        <div class="leaderboard-row ${isMe ? "is-me" : ""}">
          <div>
            <span>${medal} ${escapeHtml(item.nome)}${isMe ? " (Tu)" : ""}</span>
            <div class="item-meta">${escapeHtml(item.cargo)} • Assid: ${escapeHtml(item.kpiAssiduidade)} • Perf: ${escapeHtml(item.kpiPerformance)}</div>
          </div>
          <span class="badge badge-warn">ATP ${escapeHtml(item.rankGlobal)}</span>
        </div>
      `;
    }).join("");
  }
}

async function handlePerfilSubmit(e) {
  e.preventDefault();
  const feedback = $("perfil-feedback");
  const btn = $("perfil-submit-btn");
  feedback.hidden = true;

  const val = (id) => ($(id) ? String($(id).value || "").trim() : "");
  const newPin = val("perfil-new-pin");
  if (newPin && !isStrongAlphanumericPin(newPin)) {
    feedback.className = "form-error";
    feedback.textContent = "❌ O novo PIN deve ser alfanumérico (mín. 6 caracteres, com letras e números).";
    feedback.hidden = false;
    feedback.scrollIntoView({ behavior: "smooth", block: "nearest" });
    $("perfil-new-pin")?.focus();
    return;
  }

  btn.disabled = true;
  btn.textContent = "A guardar...";

  try {
    feedback.className = "form-success";
    const payload = {
      rowIndex: state.bootstrap?.profile?.rowIndex || -1,
      nome: state.session.user.nome,
      email: val("perfil-email"),
      telefone: val("perfil-telefone"),
      aniversario: val("perfil-aniversario"),
      nacionalidade: val("perfil-nacionalidade"),
      estadoCivil: val("perfil-estado-civil"),
      idioma: val("perfil-idioma"),
      docIdTipo: val("perfil-doc-tipo"),
      docIdNumero: val("perfil-doc-num"),
      docIdValidade: val("perfil-doc-val"),
      docNif: val("perfil-nif"),
      docNiss: val("perfil-niss"),
      docArNumero: val("perfil-ar-num"),
      docArValidade: val("perfil-ar-val"),
      tipoSanguineo: val("perfil-sangue"),
      alergias: val("perfil-alergias"),
      contactoEmergencia: val("perfil-emerg-nome"),
      telefoneEmergencia: val("perfil-emerg-tel"),
      docEmValidade: val("perfil-em-val"),
      tamanhoCamisa: val("perfil-camisa"),
      tamanhoCalca: val("perfil-calca"),
      tamanhoCalcado: val("perfil-calcado")
    };
    if (newPin) payload.pin = newPin;
    if (state.tempPhotos.fotoPerfil) payload.fotoPerfilBase64 = state.tempPhotos.fotoPerfil;
    if (state.tempPhotos.docFrente) payload.fotoDocFrenteBase64 = state.tempPhotos.docFrente;
    if (state.tempPhotos.docVerso) payload.fotoDocVersoBase64 = state.tempPhotos.docVerso;
    if (state.tempPhotos.docAr) payload.docArFicheiroBase64 = state.tempPhotos.docAr;
    if (state.tempPhotos.docEm) payload.docEmFicheiroBase64 = state.tempPhotos.docEm;

    await enqueueOutboxEvent("PROFILE_UPDATE", payload);

    // Optimistic local profile update
    if (state.bootstrap?.profile) {
      Object.assign(state.bootstrap.profile, {
        email: payload.email,
        telefone: payload.telefone,
        aniversario: payload.aniversario,
        nacionalidade: payload.nacionalidade,
        estadoCivil: payload.estadoCivil,
        idioma: payload.idioma,
        docIdTipo: payload.docIdTipo,
        docIdNumero: payload.docIdNumero,
        docIdValidade: payload.docIdValidade,
        docNif: payload.docNif,
        docNiss: payload.docNiss,
        docArNumero: payload.docArNumero,
        docArValidade: payload.docArValidade,
        tipoSanguineo: payload.tipoSanguineo,
        alergias: payload.alergias,
        contactoEmergencia: payload.contactoEmergencia,
        telefoneEmergencia: payload.telefoneEmergencia,
        docEmValidade: payload.docEmValidade,
        tamanhoCamisa: payload.tamanhoCamisa,
        tamanhoCalca: payload.tamanhoCalca,
        tamanhoCalcado: payload.tamanhoCalcado
      });
      if (state.tempPhotos.fotoPerfil) state.bootstrap.profile.fotoUrl = state.tempPhotos.fotoPerfil;
      if (state.tempPhotos.docFrente) state.bootstrap.profile.fotoDocFrenteUrl = state.tempPhotos.docFrente;
      if (state.tempPhotos.docVerso) state.bootstrap.profile.fotoDocVersoUrl = state.tempPhotos.docVerso;
      if (state.tempPhotos.docAr) state.bootstrap.profile.docArFicheiroUrl = state.tempPhotos.docAr;
      if (state.tempPhotos.docEm) state.bootstrap.profile.docEmFicheiroUrl = state.tempPhotos.docEm;
      await kvSet("bootstrap", state.bootstrap);
    }
    if (newPin) {
      state.session.pin = newPin;
      state.session.pinHash = await hashPin(state.session.user.nome, newPin);
      if (state.session.user) state.session.user.mustChangePin = false;
      await kvSet("session", state.session);
      $("perfil-new-pin").value = "";
    }

    // Clear pending upload buffers once queued
    state.tempPhotos.fotoPerfil = "";
    state.tempPhotos.docFrente = "";
    state.tempPhotos.docVerso = "";
    state.tempPhotos.docAr = "";
    state.tempPhotos.docEm = "";

    feedback.textContent = navigator.onLine
      ? "✅ Perfil atualizado! A sincronizar com o servidor..."
      : "🔴 Alterações guardadas offline! Serão enviadas quando houver rede.";
    feedback.hidden = false;
    feedback.scrollIntoView({ behavior: "smooth", block: "nearest" });
    await renderOutbox();
    await updateStatusBanner();
    triggerSync();
  } catch (err) {
    feedback.className = "form-error";
    feedback.textContent = "❌ Erro ao guardar perfil: " + (err.message || err);
    feedback.hidden = false;
    feedback.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } finally {
    btn.disabled = false;
    btn.textContent = "💾 Guardar Todas as Alterações";
  }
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

  renderDiarioActivitiesAndProducts();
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
    DIARIO: "📋 Diário de Obra",
    PROFILE_UPDATE: "👤 Atualizar Perfil"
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

function getLisbonHourMin() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Lisbon",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === "hour")?.value || 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value || 0);
  return { h, m };
}

function calcHaversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function initiatePunchFlow(evento, customObra = null, openObrasAfter = false) {
  const obra = customObra || (evento === "Saída"
    ? (state.bootstrap?.userStatus?.obra || "Estaleiro / Sede")
    : $("ponto-obra").value);

  state.pendingPunch = {
    evento,
    obra,
    alocacao: "",
    justificationKind: null,
    openObrasAfter
  };

  const { h, m } = getLisbonHourMin();

  // Late Clock-In rule: after 08:10 requires mandatory justification
  if (evento === "Entrada" && (h > 8 || (h === 8 && m > 10))) {
    state.pendingPunch.justificationKind = "late_in";
    $("dialog-early-exit-title").textContent = "Chegada Tardia (após as 08:10)";
    if ($("dialog-early-exit-desc")) $("dialog-early-exit-desc").textContent = "Como está a registar entrada após as 08:10, é obrigatório indicar o motivo do atraso.";
    if ($("early-exit-reason-label")) $("early-exit-reason-label").innerHTML = 'Motivo do Atraso <span aria-hidden="true">*</span>';
    $("early-exit-reason").placeholder = "Ex: Trânsito, deslocação de material, consulta médica...";
    $("early-exit-reason").value = "";
    $("early-exit-error").hidden = true;
    $("dialog-early-exit").showModal();
    return;
  }

  // Early Exit rule: if clocking out BEFORE 17:00, require mandatory Nota de Saída
  if (evento === "Saída" && h < 17) {
    state.pendingPunch.justificationKind = "early_out";
    $("dialog-early-exit-title").textContent = "Saída Antecipada (antes das 17:00)";
    if ($("dialog-early-exit-desc")) $("dialog-early-exit-desc").textContent = "Como está a sair antes das 17:00, é obrigatório indicar o motivo da saída.";
    if ($("early-exit-reason-label")) $("early-exit-reason-label").innerHTML = 'Motivo de Saída <span aria-hidden="true">*</span>';
    $("early-exit-reason").placeholder = "Ex: Obra concluída, deslocação a outra obra, consulta médica...";
    $("early-exit-reason").value = "";
    $("early-exit-error").hidden = true;
    $("dialog-early-exit").showModal();
    return;
  }

  // Otherwise go straight to Live GPS + Selfie Camera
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
  gpsStatus.style.color = "";
  gpsStatus.textContent = "📍 A obter localização GPS...";

  // Find target jobsite GPS pin (300m geofence)
  const allJobs = [...(state.bootstrap?.obras || []), ...(state.bootstrap?.todayJobs || [])];
  const matchedObra = allJobs.find((j) => j.label === obra || j.projeto === obra || (j.pcRef && obra.includes(j.pcRef)));

  // Start GPS collection immediately in parallel with camera
  state.pendingPunch.gpsPromise = getCurrentGPS(8000).then((coords) => {
    if (coords.lat || coords.lng) {
      if (matchedObra && matchedObra.lat != null && matchedObra.lng != null) {
        const dist = calcHaversineMeters(coords.lat, coords.lng, Number(matchedObra.lat), Number(matchedObra.lng));
        if (dist > 300) {
          gpsStatus.style.color = "#dc2626";
          gpsStatus.textContent = `⚠️ FORA DO RAIO (${dist} m da obra — limite 300 m). Este registo irá afetar a sua assiduidade!`;
        } else {
          gpsStatus.style.color = "#15803d";
          gpsStatus.textContent = `✅ Dentro do raio da obra (${dist} m / 300 m)`;
        }
      } else {
        gpsStatus.textContent = `📍 GPS capturado (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`;
      }
    } else {
      gpsStatus.style.color = "#d97706";
      gpsStatus.textContent = "⚠️ GPS indisponível (será sinalizado na assiduidade)";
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
  const diarioInfo = (state.bootstrap?.leaderDiarioByObra || {})[obraFull] || { pcRef: "", activities: [] };

  // 1. Collect Planned Activities Progress (feeds saveAtividadesProgressoBackend + Financial Modal)
  const activitiesProgress = (diarioInfo.activities || []).map((t, i) => {
    const slider = document.querySelector(`.diario-act-range[data-act-idx="${i}"]`);
    const statusSel = document.querySelector(`.diario-act-status[data-act-idx="${i}"]`);
    const obsInp = document.querySelector(`.diario-act-obs[data-act-idx="${i}"]`);
    const newProg = slider ? Number(slider.value) : (t.progresso || 0);
    const newStatus = statusSel ? statusSel.value : t.estado;
    const newObs = obsInp ? obsInp.value.trim() : (t.obs || "");
    // Update optimistic cache
    t.progresso = newProg;
    t.estado = newStatus;
    t.obs = newObs;
    t.actualQty = Math.round(((t.qty || 0) * (newProg / 100)) * 10) / 10;
    return {
      atividade: t.atividade,
      area: t.area,
      responsavel: t.responsavel,
      qty: t.qty,
      un: t.un,
      progresso: newProg,
      estado: newStatus,
      obs: newObs,
      startDate: t.startDate,
      endDate: t.endDate
    };
  });

  // 2. Collect Daily Product Consumption (Planned BOM + Extra Products -> feeds DB-Movements + Financial Modal)
  const materiais = [];
  document.querySelectorAll(".diario-prod-row").forEach((row) => {
    const qtyVal = parseFloat(String(row.querySelector(".diario-prod-qty")?.value || "").replace(",", ".")) || 0;
    if (qtyVal > 0) {
      materiais.push({
        id: row.dataset.prodId || "BOM",
        name: row.dataset.prodName || "",
        unit: row.dataset.prodUnit || "un",
        qty: qtyVal
      });
    }
  });
  document.querySelectorAll(".diario-prod-extra-row").forEach((row) => {
    const nameVal = (row.querySelector(".diario-extra-prod-name")?.value || "").trim();
    const qtyVal = parseFloat(String(row.querySelector(".diario-extra-prod-qty")?.value || "").replace(",", ".")) || 0;
    if (nameVal && qtyVal > 0) {
      materiais.push({ id: "EXTRA", name: nameVal, unit: "un", qty: qtyVal });
    }
  });

  await enqueueOutboxEvent("DIARIO", {
    obraId,
    pcRef: diarioInfo.pcRef || "",
    obraName,
    obraFull,
    nome: state.session.user.nome,
    tempoManha: $("diario-tempo-manha").value,
    tempoTarde: $("diario-tempo-tarde").value,
    ocorrencias,
    motivoParagem: $("diario-paragem").value.trim(),
    activitiesProgress,
    atividades: activitiesProgress,
    materiais,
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
  for (const name of ["ponto", "obras", "diario", "perfil", "sync"]) {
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

  // Bind Login + 2SV + Forced First-Sign-In PIN Change
  $("login-form").addEventListener("submit", handleLoginSubmit);
  $("login-2sv-form").addEventListener("submit", handle2SVSubmit);
  $("login-force-pin-form").addEventListener("submit", handleForcePinSubmit);
  $("btn-force-pin-back").addEventListener("click", async () => {
    state.pendingForcePin = null;
    await kvDelete("session");
    $("login-force-pin-form").hidden = true;
    $("login-form").hidden = false;
    $("login-pin").value = "";
  });
  $("btn-2sv-whatsapp").addEventListener("click", () => request2SVChannel("whatsapp"));
  $("btn-2sv-email").addEventListener("click", () => request2SVChannel("email"));
  $("btn-2sv-switch-channel").addEventListener("click", () => {
    $("login-2sv-code-section").hidden = true;
    $("login-2sv-channel-picker").hidden = false;
    $("btn-2sv-cancel-picker").hidden = false;
    $("login-2sv-error").hidden = true;
    $("login-2sv-info").textContent = "Escolha como pretende receber o código 2SV:";
  });
  const reset2SVToLogin = () => {
    state.pending2SV = null;
    $("login-2sv-form").hidden = true;
    $("login-form").hidden = false;
  };
  $("btn-2sv-back").addEventListener("click", reset2SVToLogin);
  $("btn-2sv-cancel-picker").addEventListener("click", reset2SVToLogin);

  // Bind Header
  $("btn-refresh-data").addEventListener("click", async () => {
    await refreshBootstrap();
    await triggerSync();
  });
  $("btn-logout").addEventListener("click", async () => {
    if (state.session) {
      // Keep hashed credentials only for offline PIN-verified unlock, but end the active session
      await kvSet("offlineCreds", state.session);
    }
    await kvDelete("session");
    state.session = null;
    $("app-shell").hidden = true;
    $("view-login").hidden = false;
    $("login-form").hidden = false;
    $("login-2sv-form").hidden = true;
    $("login-force-pin-form").hidden = true;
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

  // Late Clock-In (>08:10) & Early Exit (<17:00) mandatory justification modal
  $("btn-early-exit-cancel").addEventListener("click", () => {
    state.pendingPunch = null;
    $("dialog-early-exit").close();
  });
  $("form-early-exit").addEventListener("submit", (e) => {
    e.preventDefault();
    const reason = $("early-exit-reason").value.trim();
    const errEl = $("early-exit-error");
    const isLate = state.pendingPunch?.justificationKind === "late_in";
    if (reason.length < 3) {
      errEl.textContent = isLate
        ? "Por favor indique o motivo do atraso."
        : "Por favor indique o motivo da saída antecipada.";
      errEl.hidden = false;
      $("early-exit-reason").focus();
      return;
    }
    errEl.hidden = true;
    if (state.pendingPunch) {
      state.pendingPunch.alocacao = isLate ? `Chegada Tardia: ${reason}` : `Saída Antecipada: ${reason}`;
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

  // Bind Diário (Starred Team Leader) + Perfil (Accordion + Drive Photos)
  $("diario-form").addEventListener("submit", handleDiarioSubmit);
  $("diario-obra").addEventListener("change", renderDiarioActivitiesAndProducts);
  $("btn-add-extra-product").addEventListener("click", appendExtraProductRow);
  $("leader-alert-banner").addEventListener("click", () => switchTab("diario"));
  $("perfil-form").addEventListener("submit", handlePerfilSubmit);
  $("btn-toggle-leaderboard").addEventListener("click", () => {
    const drawer = $("team-rank-drawer");
    const btn = $("btn-toggle-leaderboard");
    const isOpen = !drawer.hidden;
    drawer.hidden = isOpen;
    btn.setAttribute("aria-expanded", String(!isOpen));
  });
  bindPhotoInput("diario-foto", "diario-foto-preview", "diario");

  // Bind Profile Avatar + Document Photo Inputs (ID Front/Back, AR, Medical Exam)
  const bindProfileDocPhoto = (inputId, imgId, emptyId, tempKey) => {
    $(inputId).addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const compressed = await compressImageFile(file);
        state.tempPhotos[tempKey] = compressed;
        if (emptyId) {
          setDocPhotoPreview(imgId, emptyId, compressed);
        } else {
          $(imgId).src = compressed;
        }
      } catch {}
    });
  };
  bindProfileDocPhoto("perfil-foto-input", "perfil-avatar-img", null, "fotoPerfil");
  bindProfileDocPhoto("doc-frente-input", "doc-frente-img", "doc-frente-empty", "docFrente");
  bindProfileDocPhoto("doc-verso-input", "doc-verso-img", "doc-verso-empty", "docVerso");
  bindProfileDocPhoto("doc-ar-input", "doc-ar-img", "doc-ar-empty", "docAr");
  bindProfileDocPhoto("doc-em-input", "doc-em-img", "doc-em-empty", "docEm");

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
    if (navigator.onLine && savedSession.pin && !isStrongAlphanumericPin(savedSession.pin)) {
      // Force fresh login so the server strictly verifies the current PIN before prompting for a new one
      await kvDelete("session");
      await updateStatusBanner();
    } else {
      state.session = savedSession;
      await enterApp(navigator.onLine);
    }
  } else {
    await updateStatusBanner();
  }
}

init();
