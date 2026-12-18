// =========================================================================
// 🚀 CONCRETECARE ERP — OFFLINE FIELD PWA SYNC API (v1)
// =========================================================================
// Headless JSON API for the standalone ConcreteCare Terreno PWA (/field-pwa).
// - All actions start with "field_" and are routed from 1_Router.js.
// - Write events use durable event_id idempotency via "DB-FieldSync_Log"
//   so flaky job-site retries NEVER create duplicate punches, tasks, or photos.
// - Supports offline TASK_START -> TASK_FINISH chaining via client_task_id.
// =========================================================================

const FIELD_SYNC_API_VERSION = "2026-12-18.v1";
const FIELD_SYNC_LOG_SHEET = "DB-FieldSync_Log";

/**
 * Optional: Run once in Apps Script editor to set a shared API secret
 * that matches FIELD_SYNC_SECRET in Cloudflare Pages environment variables.
 */
function setFieldSyncSecret(secret) {
  PropertiesService.getScriptProperties().setProperty("FIELD_SYNC_SECRET", String(secret || "").trim());
  return { ok: true };
}

function getFieldSyncSecret_() {
  try {
    return (PropertiesService.getScriptProperties().getProperty("FIELD_SYNC_SECRET") || "").trim();
  } catch (e) {
    return "";
  }
}

function fieldJsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Main entrypoint for both GET and POST requests where action starts with "field_"
 */
function handleFieldSyncRequest(e) {
  let action = "";
  try {
    let body = {};
    if (e && e.postData && e.postData.contents) {
      try {
        body = JSON.parse(e.postData.contents);
      } catch (parseErr) {
        return fieldJsonResponse_({ ok: false, error: "INVALID_JSON", message: parseErr.message });
      }
    }
    const params = (e && e.parameter) ? e.parameter : {};
    action = String(body.action || params.action || "").trim();

    // Shared-secret check (enforced whenever FIELD_SYNC_SECRET is configured in ScriptProperties)
    const configuredSecret = getFieldSyncSecret_();
    if (configuredSecret) {
      const providedSecret = String(body.apiSecret || params.apiSecret || "").trim();
      if (providedSecret !== configuredSecret) {
        return fieldJsonResponse_({ ok: false, error: "UNAUTHORIZED", action: action, message: "Invalid API secret." });
      }
    }

    switch (action) {
      case "field_ping":
        return fieldJsonResponse_({
          ok: true,
          version: FIELD_SYNC_API_VERSION,
          serverTime: new Date().toISOString()
        });

      case "field_names":
        return fieldJsonResponse_({
          ok: true,
          names: typeof getAuthDropdownNomes === "function" ? getAuthDropdownNomes() : [],
          serverTime: new Date().toISOString()
        });

      case "field_login":
        return fieldJsonResponse_(handleFieldLogin_(body));

      case "field_bootstrap":
        return fieldJsonResponse_(handleFieldBootstrap_(body, params));

      case "field_push":
        return fieldJsonResponse_(handleFieldPushEvent_(body));

      default:
        return fieldJsonResponse_({
          ok: false,
          error: "UNKNOWN_ACTION",
          action: action,
          message: "Unsupported field sync action: " + action
        });
    }
  } catch (err) {
    return fieldJsonResponse_({
      ok: false,
      action: action,
      error: "SERVER_ERROR",
      message: (err && err.message) ? err.message : String(err)
    });
  }
}

// =========================================================================
// 1. AUTHENTICATION
// =========================================================================
function handleFieldLogin_(body) {
  const nome = String(body.nome || "").trim();
  const pin = String(body.pin || "").trim();
  const deviceId = String(body.deviceId || "").trim();

  if (!nome) {
    return { ok: false, success: false, message: "Selecione o seu nome." };
  }

  const res = validarLoginColaborador(nome, pin, deviceId);
  if (!res || !res.success) {
    return {
      ok: false,
      success: false,
      message: (res && res.message) ? res.message : "Credenciais inválidas."
    };
  }

  return {
    ok: true,
    success: true,
    user: {
      nome: res.nome,
      cargo: res.cargo,
      email: res.email,
      zona: res.zona,
      isLeader: Boolean(res.isLeader),
      financialCloak: Boolean(res.financialCloak),
      method: res.method || "pin"
    },
    serverTime: new Date().toISOString()
  };
}

// =========================================================================
// 2. BOOTSTRAP (OFFLINE CACHE SNAPSHOT)
// =========================================================================
function handleFieldBootstrap_(body, params) {
  const nome = String(body.nome || params.nome || "").trim();
  const email = String(body.email || params.email || "").trim();

  if (!nome && !email) {
    return { ok: false, error: "MISSING_USER", message: "Nome ou email obrigatório para sincronizar." };
  }

  // 1. Assiduidade current status + active obras list for Ponto dropdown
  let userStatus = { status: "Saída", obra: "" };
  try {
    if (typeof getUserStatus === "function" && nome) {
      userStatus = getUserStatus(nome) || userStatus;
    }
  } catch (e) {}

  // 2. Field App Data (obras + playlist tasks)
  let fieldData = { success: false, playlist: [], obras: [] };
  try {
    if (typeof getFieldAppData === "function" && email) {
      fieldData = getFieldAppData(email) || fieldData;
    }
  } catch (e) {}

  // 3. Worker Dashboard Jobs (todayJobs + upcomingJobs)
  let dashboardJobs = { todayJobs: [], upcomingJobs: [], microTasks: [], isLeader: false };
  try {
    if (typeof getWorkerDashboardJobs === "function" && nome) {
      const dj = getWorkerDashboardJobs(nome);
      if (dj && dj.success !== false) {
        dashboardJobs = {
          todayJobs: dj.todayJobs || [],
          upcomingJobs: dj.upcomingJobs || [],
          microTasks: dj.microTasks || [],
          isLeader: Boolean(dj.isLeader)
        };
      }
    }
  } catch (e) {}

  // 3b. Smart Gate (Programmed Today + Assigned Jobs ONLY)
  let smartGate = { programmedToday: null, assignedJobs: [] };
  try {
    if (typeof getSmartGateJobData === "function" && nome) {
      const sg = getSmartGateJobData(nome);
      if (sg && sg.success !== false) {
        smartGate = {
          programmedToday: sg.programmedToday || null,
          assignedJobs: sg.assignedJobs || []
        };
      }
    }
  } catch (e) {}

  // 4. Active Obras list + Accurate Address/GPS Enrichment from DB-Projetos (Process Form Google Maps integration)
  let allActiveObras = [];
  let projLocMap = {};
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);

    // 4a. Read accurate street address & lat/lng from DB-Projetos
    const projSheet = ss.getSheetByName("DB-Projetos");
    if (projSheet && projSheet.getLastRow() > 1) {
      const pData = projSheet.getDataRange().getValues();
      for (let i = 1; i < pData.length; i++) {
        const pId = String(pData[i][0] || "").trim();
        const pName = String(pData[i][1] || "").trim();
        const pMorada = String(pData[i][3] || "").trim();
        const pLocalidade = String(pData[i][4] || "").trim();
        const pLat = String(pData[i][21] || "").trim();
        const pLng = String(pData[i][22] || "").trim();
        const rawCol23 = String(pData[i][23] || "").trim();
        const pMapsUrl = /^https?:\/\//i.test(rawCol23) ? rawCol23 : "";
        const pGps = (pLat && pLng && !isNaN(Number(pLat)) && !isNaN(Number(pLng))) ? (pLat + ", " + pLng) : "";
        const entry = { morada: pMorada, localidade: pLocalidade, gps: pGps, mapsUrl: pMapsUrl };
        if (pName) projLocMap[pName.toLowerCase()] = entry;
        if (pId) projLocMap[pId.toLowerCase()] = entry;
      }
    }

    const obrasSheet = ss.getSheetByName("DB-Obras");
    if (obrasSheet && obrasSheet.getLastRow() > 1) {
      const oData = obrasSheet.getDataRange().getValues();
      for (let i = 1; i < oData.length; i++) {
        const status = String(oData[i][19] || oData[i][20] || "").trim();
        if (status !== "Concluída" && status !== "Terminada" && status !== "Cancelada") {
          const oId = String(oData[i][5] || "").trim();
          const proj = String(oData[i][3] || "").trim();
          const pMatch = projLocMap[proj.toLowerCase()] || projLocMap[oId.toLowerCase()] || null;
          if (oId || proj) {
            allActiveObras.push({
              id: oId,
              nome: proj,
              label: oId ? (oId + " - " + proj) : proj,
              morada: (pMatch && pMatch.morada) || "",
              gps: (pMatch && pMatch.gps) || String(oData[i][20] || "").trim(),
              mapsUrl: (pMatch && pMatch.mapsUrl) || ""
            });
          }
        }
      }
    }
  } catch (e) {}

  // Enrich job objects with accurate full address & GPS from DB-Projetos
  const enrichJobLocation = (job) => {
    if (!job) return job;
    const pName = String(job.projeto || job.nome || "").trim().toLowerCase();
    const oId = String(job.obraId || job.id || "").trim().toLowerCase();
    const match = projLocMap[pName] || projLocMap[oId];
    if (match) {
      if (match.morada) job.morada = match.morada;
      if (match.localidade) job.localidade = match.localidade;
      if (match.gps) job.gps = match.gps;
      if (match.mapsUrl) job.mapsUrl = match.mapsUrl;
    }
    return job;
  };

  (dashboardJobs.todayJobs || []).forEach(enrichJobLocation);
  (dashboardJobs.upcomingJobs || []).forEach(enrichJobLocation);
  if (smartGate.programmedToday) enrichJobLocation(smartGate.programmedToday);
  (smartGate.assignedJobs || []).forEach(enrichJobLocation);

  // 5. Starred Team Leader Info ("Líder de Equipa" in DB-Alocacoes) + Clock-Out Alerts for Diário de Obra
  let leaderInfo = { isStarredLeader: false, leaderJobs: [], leaderTeamByObra: {}, leaderAlerts: [] };
  try {
    if (nome) {
      leaderInfo = getStarredLeaderInfo_(nome, allActiveObras);
    }
  } catch (e) {}

  return {
    ok: true,
    version: FIELD_SYNC_API_VERSION,
    serverTime: new Date().toISOString(),
    userStatus: userStatus,
    obras: fieldData.obras || [],
    allActiveObras: allActiveObras,
    playlist: fieldData.playlist || [],
    todayJobs: dashboardJobs.todayJobs || [],
    upcomingJobs: dashboardJobs.upcomingJobs || [],
    smartGate: smartGate,
    isLeader: leaderInfo.isStarredLeader,
    isStarredLeader: leaderInfo.isStarredLeader,
    leaderJobs: leaderInfo.leaderJobs,
    leaderTeamByObra: leaderInfo.leaderTeamByObra,
    leaderAlerts: leaderInfo.leaderAlerts
  };
}

/**
 * Resolves jobs where userName is explicitly starred ("Líder de Equipa" in DB-Alocacoes),
 * builds the full team list per job (including the leader), and generates clock-out alerts
 * whenever a crew member clocks out today and hasn't had a Diário submitted yet today.
 */
function getStarredLeaderInfo_(userName, allActiveObras) {
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const normId = (val) => String(val || "").trim().toUpperCase().replace(/^(OBRA-|OBR-|PC-)/i, "");
  const normName = (val) => String(val || "").trim().toLowerCase();

  // Map collaborator IDs <-> Names & check Admin/Office role
  const idToName = {};
  const nameToId = {};
  const nameToEmail = {};
  let isAdminUser = false;
  const colabSheet = ss.getSheetByName("DB-Colaboradores");
  if (colabSheet && colabSheet.getLastRow() > 1) {
    const cData = colabSheet.getDataRange().getValues();
    for (let i = 1; i < cData.length; i++) {
      const cId = String(cData[i][0] || "").trim();
      const cName = String(cData[i][1] || "").trim();
      const cCargo = String(cData[i][2] || "").trim().toLowerCase();
      const cEmail = String(cData[i][4] || "").trim();
      if (cId && cName) {
        idToName[cId] = cName;
        nameToId[normName(cName)] = cId;
      }
      if (cName && cEmail) nameToEmail[normName(cName)] = cEmail;
      if (normName(cName) === normName(userName)) {
        isAdminUser = cCargo.includes("admin") || cCargo.includes("dire") || cCargo.includes("coord");
      }
    }
  }

  const resolveName = (raw) => {
    const s = String(raw || "").trim();
    return idToName[s] || s;
  };

  // Build active obra label map
  const obraByNormId = {};
  (allActiveObras || []).forEach((o) => {
    if (o.id) obraByNormId[normId(o.id)] = o;
  });

  // Parse DB-Alocacoes: group teams by normalized obraId and identify starred "Líder de Equipa"
  const teamByObraNormId = {};
  const starredObraNormIds = {};
  const alocSheet = ss.getSheetByName("DB-Alocacoes");
  if (alocSheet && alocSheet.getLastRow() > 1) {
    const aData = alocSheet.getDataRange().getValues();
    for (let i = 1; i < aData.length; i++) {
      const oNorm = normId(aData[i][0]);
      if (!oNorm || !obraByNormId[oNorm]) continue;
      const wName = resolveName(aData[i][2]);
      const role = String(aData[i][3] || "").trim();
      if (!wName) continue;
      const isStarred = role === "Líder de Equipa";

      if (!teamByObraNormId[oNorm]) teamByObraNormId[oNorm] = [];
      if (!teamByObraNormId[oNorm].some((m) => normName(m.nome) === normName(wName))) {
        teamByObraNormId[oNorm].push({ nome: wName, isLeader: isStarred });
      }
      if (isStarred && normName(wName) === normName(userName)) {
        starredObraNormIds[oNorm] = true;
      }
    }
  }

  const leaderObraNormIds = Object.keys(starredObraNormIds);
  const isStarredLeader = leaderObraNormIds.length > 0 || isAdminUser;

  if (!isStarredLeader) {
    return { isStarredLeader: false, leaderJobs: [], leaderTeamByObra: {}, leaderAlerts: [] };
  }

  // If Admin with no explicit starred jobs, show all active obras that have teams; otherwise strictly starred jobs
  const targetNormIds = leaderObraNormIds.length > 0
    ? leaderObraNormIds
    : Object.keys(obraByNormId);

  const todayStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy");

  // Check today's punches in DB-Registos
  const punchesToday = {}; // normName -> { in: bool, out: bool, outTime: string, obra: string }
  const regSheet = ss.getSheetByName("DB-Registos");
  if (regSheet && regSheet.getLastRow() > 1) {
    const rData = regSheet.getDataRange().getValues();
    for (let i = Math.max(1, rData.length - 400); i < rData.length; i++) {
      const ts = rData[i][0];
      let dObj = (ts instanceof Date) ? ts : new Date(ts);
      if (isNaN(dObj.getTime())) continue;
      if (Utilities.formatDate(dObj, "Europe/Lisbon", "dd/MM/yyyy") !== todayStr) continue;
      const wKey = normName(rData[i][1]);
      const obraVal = String(rData[i][3] || "").trim();
      const evt = String(rData[i][4] || "").trim();
      if (!punchesToday[wKey]) punchesToday[wKey] = { in: false, out: false, outTime: "", obra: obraVal };
      if (evt === "Entrada") {
        punchesToday[wKey].in = true;
        punchesToday[wKey].obra = obraVal;
      } else if (evt === "Saída") {
        punchesToday[wKey].out = true;
        punchesToday[wKey].outTime = Utilities.formatDate(dObj, "Europe/Lisbon", "HH:mm");
        punchesToday[wKey].obra = obraVal;
      }
    }
  }

  // Check if a Diário was already submitted today for each obra
  const diarioSubmittedToday = {};
  const diarioSheet = ss.getSheetByName("DB-Diario_Obra");
  if (diarioSheet && diarioSheet.getLastRow() > 1) {
    const dData = diarioSheet.getDataRange().getValues();
    for (let i = Math.max(1, dData.length - 100); i < dData.length; i++) {
      const ts = dData[i][0];
      let dObj = (ts instanceof Date) ? ts : new Date(ts);
      if (isNaN(dObj.getTime())) continue;
      if (Utilities.formatDate(dObj, "Europe/Lisbon", "dd/MM/yyyy") !== todayStr) continue;
      const oFull = String(dData[i][1] || "").trim();
      if (oFull) diarioSubmittedToday[oFull.toLowerCase()] = true;
    }
  }

  const leaderJobs = [];
  const leaderTeamByObra = {};
  const leaderAlerts = [];

  targetNormIds.forEach((oNorm) => {
    const obra = obraByNormId[oNorm];
    if (!obra) return;
    leaderJobs.push({ obraId: obra.id, projeto: obra.nome, label: obra.label });

    const team = (teamByObraNormId[oNorm] || []).slice();
    // Ensure the leader himself is always included in the team list
    if (!team.some((m) => normName(m.nome) === normName(userName))) {
      team.unshift({ nome: userName, isLeader: true });
    }

    const hasDiarioToday = Boolean(diarioSubmittedToday[obra.label.toLowerCase()]);

    leaderTeamByObra[obra.label] = team.map((m) => {
      const p = punchesToday[normName(m.nome)] || { in: false, out: false, outTime: "" };
      if (p.out && !hasDiarioToday && normName(m.nome) !== normName(userName)) {
        leaderAlerts.push({
          id: `${obra.id}_${m.nome}_${p.outTime}`,
          workerName: m.nome,
          obraLabel: obra.label,
          clockOutTime: p.outTime,
          message: `${m.nome} registou Saída (${p.outTime}) em ${obra.label}. Preencha a atividade diária de toda a equipa no Diário de Obra.`
        });
      }
      return {
        nome: m.nome,
        isLeader: m.isLeader,
        clockedInToday: p.in,
        clockedOutToday: p.out,
        clockOutTime: p.outTime
      };
    });
  });

  return {
    isStarredLeader: true,
    leaderJobs: leaderJobs,
    leaderTeamByObra: leaderTeamByObra,
    leaderAlerts: leaderAlerts
  };
}

// =========================================================================
// 3. IDEMPOTENT OFFLINE EVENT SYNC
// =========================================================================
function getOrCreateFieldSyncLogSheet_() {
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(FIELD_SYNC_LOG_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(FIELD_SYNC_LOG_SHEET);
    sheet.appendRow([
      "Event_ID",
      "Event_Type",
      "User_Name",
      "Recorded_At",
      "Synced_At",
      "Client_Task_ID",
      "Server_Row_Index",
      "Status",
      "Result_JSON"
    ]);
  }
  return sheet;
}

function findSyncedEvent_(sheet, eventId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const data = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  for (let i = data.length - 1; i >= 0; i--) {
    if (String(data[i][0]).trim() === eventId) {
      let parsed = {};
      try { parsed = JSON.parse(data[i][8] || "{}"); } catch (e) {}
      return {
        row: i + 2,
        eventId: data[i][0],
        serverRowIndex: data[i][6],
        status: data[i][7],
        result: parsed
      };
    }
  }
  return null;
}

function resolveClientTaskRowIndex_(sheet, clientTaskId) {
  if (!clientTaskId) return null;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const data = sheet.getRange(2, 6, lastRow - 1, 2).getValues();
  for (let i = data.length - 1; i >= 0; i--) {
    if (String(data[i][0]).trim() === String(clientTaskId).trim()) {
      const idx = parseInt(data[i][1], 10);
      if (!isNaN(idx) && idx > 0) return idx;
    }
  }
  return null;
}

function handleFieldPushEvent_(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const eventId = String(body.event_id || "").trim();
    const type = String(body.type || "").trim().toUpperCase();
    const recordedAt = String(body.recorded_at || new Date().toISOString()).trim();
    const payload = body.payload || {};
    const userName = String(payload.nome || payload.colab || body.userName || "").trim();

    if (!eventId || !type) {
      return { ok: false, error: "INVALID_EVENT", message: "event_id e type são obrigatórios." };
    }

    const logSheet = getOrCreateFieldSyncLogSheet_();

    // 1. Idempotency guard: if already synced, return cached success without duplicating
    const existing = findSyncedEvent_(logSheet, eventId);
    if (existing && existing.status === "OK") {
      return {
        ok: true,
        duplicate: true,
        event_id: eventId,
        result: existing.result
      };
    }

    // 2. Dispatch by event type
    let result = null;
    let serverRowIndex = "";
    const clientTaskId = String(payload.client_task_id || "").trim();

    if (type === "PUNCH") {
      result = processOfflinePunch_(payload, recordedAt);
    } else if (type === "TASK_START") {
      result = processOfflineTaskStart_(payload, recordedAt);
      if (result && result.rowIndex) serverRowIndex = result.rowIndex;
    } else if (type === "TASK_FINISH") {
      if ((!payload.rowIndex || Number(payload.rowIndex) <= 0) && clientTaskId) {
        const resolvedIdx = resolveClientTaskRowIndex_(logSheet, clientTaskId);
        if (resolvedIdx) payload.rowIndex = resolvedIdx;
      }
      result = processOfflineTaskFinish_(payload, recordedAt);
      if (payload.rowIndex) serverRowIndex = payload.rowIndex;
    } else if (type === "DIARIO") {
      result = processOfflineDiario_(payload, recordedAt);
    } else {
      return { ok: false, event_id: eventId, error: "UNKNOWN_EVENT_TYPE", message: "Tipo desconhecido: " + type };
    }

    const isSuccess = Boolean(result && result.success !== false);
    logSheet.appendRow([
      eventId,
      type,
      userName,
      recordedAt,
      new Date().toISOString(),
      clientTaskId,
      serverRowIndex,
      isSuccess ? "OK" : "ERROR",
      JSON.stringify(result || {})
    ]);

    return {
      ok: isSuccess,
      duplicate: false,
      event_id: eventId,
      result: result
    };
  } finally {
    lock.releaseLock();
  }
}

// --- Event Processors (Preserve Offline Device Timestamp) ---

function processOfflinePunch_(payload, recordedAt) {
  const res = registerPunch(payload);
  // If recorded offline earlier, patch the timestamp cell on DB-Registos to the true offline time
  // and append a note in Alocacao if delayed by > 5 minutes.
  try {
    if (res && res.success && recordedAt) {
      const recDate = new Date(recordedAt);
      if (!isNaN(recDate.getTime())) {
        const diffMs = Math.abs(Date.now() - recDate.getTime());
        if (diffMs > 60000) {
          const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
          const sheet = ss.getSheetByName("DB-Registos");
          const lastRow = sheet.getLastRow();
          if (lastRow >= 2 && String(sheet.getRange(lastRow, 2).getValue()).trim() === String(payload.nome).trim()) {
            const offlineTs = Utilities.formatDate(recDate, "Europe/Lisbon", "MM/dd/yyyy HH:mm:ss");
            sheet.getRange(lastRow, 1).setValue(offlineTs);
            const curAloc = String(sheet.getRange(lastRow, 10).getValue() || "").trim();
            const syncTag = "[Sync Offline]";
            if (!curAloc.includes(syncTag)) {
              sheet.getRange(lastRow, 10).setValue(curAloc ? (curAloc + " " + syncTag) : syncTag);
            }
          }
        }
      }
    }
  } catch (e) {}

  // Notify the starred "Líder de Equipa" for this Obra when a crew member clocks out
  try {
    if (res && res.success && payload.evento === "Saída" && payload.obra && payload.obra !== "Estaleiro / Sede") {
      notifyStarredLeaderOfClockOut_(payload.nome, payload.obra, recordedAt);
    }
  } catch (e) {}

  return res;
}

function notifyStarredLeaderOfClockOut_(workerName, obraLabel, recordedAt) {
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const normId = (val) => String(val || "").trim().toUpperCase().replace(/^(OBRA-|OBR-|PC-)/i, "");
  const obraIdPart = String(obraLabel).includes(" - ") ? String(obraLabel).split(" - ")[0].trim() : String(obraLabel).trim();
  const targetNorm = normId(obraIdPart);
  if (!targetNorm) return;

  const idToColab = {};
  const colabSheet = ss.getSheetByName("DB-Colaboradores");
  if (colabSheet && colabSheet.getLastRow() > 1) {
    const cData = colabSheet.getDataRange().getValues();
    for (let i = 1; i < cData.length; i++) {
      const cId = String(cData[i][0] || "").trim();
      const cName = String(cData[i][1] || "").trim();
      const cEmail = String(cData[i][4] || "").trim();
      if (cId) idToColab[cId] = { nome: cName, email: cEmail };
      if (cName) idToColab[cName.toLowerCase()] = { nome: cName, email: cEmail };
    }
  }

  const alocSheet = ss.getSheetByName("DB-Alocacoes");
  if (!alocSheet || alocSheet.getLastRow() < 2) return;
  const aData = alocSheet.getDataRange().getValues();
  const recDate = recordedAt ? new Date(recordedAt) : new Date();
  const timeStr = isNaN(recDate.getTime()) ? "" : Utilities.formatDate(recDate, "Europe/Lisbon", "HH:mm");

  for (let i = 1; i < aData.length; i++) {
    if (normId(aData[i][0]) === targetNorm && String(aData[i][3] || "").trim() === "Líder de Equipa") {
      const rawLeader = String(aData[i][2] || "").trim();
      const info = idToColab[rawLeader] || idToColab[rawLeader.toLowerCase()] || { nome: rawLeader, email: "" };
      if (info.nome && info.nome.toLowerCase() !== String(workerName || "").trim().toLowerCase()) {
        if (typeof createNotification === "function") {
          createNotification(
            info.email || info.nome,
            "🔔 Saída de Equipa — Preencher Diário de Obra",
            `${workerName} registou Saída às ${timeStr} em ${obraLabel}. Preencha a atividade diária de ${workerName} e de toda a equipa no Diário de Obra.`,
            "obras"
          );
        }
      }
    }
  }
}

function processOfflineTaskStart_(payload, recordedAt) {
  const res = startTaskRow(payload);
  try {
    if (res && res.success && res.rowIndex && recordedAt) {
      const recDate = new Date(recordedAt);
      if (!isNaN(recDate.getTime())) {
        const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const sheet = ss.getSheetByName("DB-Registo_Obra");
        sheet.getRange(res.rowIndex, 1).setValue(recDate);
        sheet.getRange(res.rowIndex, 4).setValue(Utilities.formatDate(recDate, "Europe/Lisbon", "dd/MM/yyyy"));
        sheet.getRange(res.rowIndex, 9).setValue(Utilities.formatDate(recDate, "Europe/Lisbon", "HH:mm"));
      }
    }
  } catch (e) {}
  return res;
}

function processOfflineTaskFinish_(payload, recordedAt) {
  if (!payload.rowIndex || Number(payload.rowIndex) <= 0) {
    // Fallback: create a completed row directly if start row wasn't found
    const startRes = startTaskRow({
      obraId: payload.obraId,
      obraName: payload.obraName,
      nome: payload.nome,
      cargo: payload.cargo || "Operacional",
      area: payload.area,
      atividade: payload.atividade,
      fotoAntes: ""
    });
    if (startRes && startRes.success && startRes.rowIndex) {
      payload.rowIndex = startRes.rowIndex;
    }
  }
  const res = finishTaskRow(payload);
  try {
    if (res && res.success && payload.rowIndex && recordedAt) {
      const recDate = new Date(recordedAt);
      if (!isNaN(recDate.getTime())) {
        const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const sheet = ss.getSheetByName("DB-Registo_Obra");
        sheet.getRange(payload.rowIndex, 10).setValue(Utilities.formatDate(recDate, "Europe/Lisbon", "HH:mm"));
      }
    }
  } catch (e) {}
  return res;
}

function processOfflineDiario_(payload, recordedAt) {
  // Supports both standard submitDiarioObra and Kiosk-style salvarDiarioESaidaKiosk
  if (payload.mode === "kiosk") {
    return salvarDiarioESaidaKiosk(payload);
  }
  const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const diarioSheet = erpSs.getSheetByName("DB-Diario_Obra");
  if (!diarioSheet) {
    return { success: false, message: "Aba DB-Diario_Obra não encontrada." };
  }

  let fotoUrl = "";
  if (payload.fotoBase64 && payload.fotoBase64.includes("base64,")) {
    fotoUrl = uploadTerrenoPhoto(payload.fotoBase64, payload.obraId || "", payload.obraName || payload.obraFull || "Obra", "DIARIO");
  }

  const recDate = recordedAt ? new Date(recordedAt) : new Date();
  const safeDate = isNaN(recDate.getTime()) ? new Date() : recDate;
  const ocorrenciasFinal = fotoUrl
    ? ((payload.ocorrencias || "") + (payload.ocorrencias ? " | " : "") + "Foto: " + fotoUrl)
    : (payload.ocorrencias || "");

  const atividadesToSave = (Array.isArray(payload.equipaAtividades) && payload.equipaAtividades.length > 0)
    ? payload.equipaAtividades
    : (payload.atividades || []);

  diarioSheet.appendRow([
    safeDate,
    payload.obraFull || payload.obraName || "",
    payload.nome || "",
    payload.tempoManha || "Sol",
    payload.tempoTarde || "Sol",
    "Sync Offline PWA",
    JSON.stringify(atividadesToSave),
    JSON.stringify(payload.materiais || []),
    ocorrenciasFinal,
    payload.motivoParagem || ""
  ]);

  return { success: true, fotoUrl: fotoUrl, message: "Diário de Obra registado com sucesso." };
}
