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

      case "field_colab_headers": {
        const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const sh = ss.getSheetByName("DB-Colaboradores");
        const hdrs = sh ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map((h) => String(h || "").trim()) : [];
        return fieldJsonResponse_({ ok: true, headers: hdrs });
      }

      case "field_login":
        return fieldJsonResponse_(handleFieldLogin_(body));

      case "field_send_2sv":
        return fieldJsonResponse_(handleFieldSend2SV_(body));

      case "field_verify_2sv":
        return fieldJsonResponse_(handleFieldVerify2SV_(body));

      case "field_change_pin":
        return fieldJsonResponse_(handleFieldChangePin_(body));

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
// 1. AUTHENTICATION (ALPHANUMERIC PIN + 2SV ON NEW DEVICES)
// =========================================================================
function maskEmail_(email) {
  const s = String(email || "").trim();
  const parts = s.split("@");
  if (parts.length !== 2) return s;
  const local = parts[0];
  const masked = local.length <= 2 ? (local[0] + "*") : (local[0] + "***" + local[local.length - 1]);
  return masked + "@" + parts[1];
}

function isStrongAlphanumericPin_(pin) {
  const s = String(pin || "").trim();
  return s.length >= 6 && /[a-zA-Z]/.test(s) && /\d/.test(s);
}

function handleFieldChangePin_(body) {
  const nome = String(body.nome || "").trim();
  const currentPin = String(body.currentPin || "").trim();
  const newPin = String(body.newPin || "").trim();

  if (!nome || !currentPin || !newPin) {
    return { ok: false, success: false, message: "Preencha todos os campos." };
  }
  if (!isStrongAlphanumericPin_(newPin)) {
    return { ok: false, success: false, message: "O novo PIN deve ter pelo menos 6 caracteres com letras e números." };
  }
  if (newPin === currentPin) {
    return { ok: false, success: false, message: "O novo PIN deve ser diferente do PIN atual." };
  }

  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const sheet = ss.getSheetByName("DB-Colaboradores");
  if (!sheet || sheet.getLastRow() < 2) {
    return { ok: false, success: false, message: "Base de dados de colaboradores indisponível." };
  }

  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][1] || "").trim() === nome) {
      const dbPin = String(data[i][3] || "").trim();
      if (dbPin !== "" && dbPin !== currentPin) {
        return { ok: false, success: false, message: "PIN atual incorreto." };
      }
      sheet.getRange(i + 1, 4).setValue(newPin); // Col D: Pin
      return { ok: true, success: true, message: "PIN atualizado com sucesso!" };
    }
  }
  return { ok: false, success: false, message: "Colaborador não encontrado." };
}

function maskPhone_(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 4) return digits;
  return "***" + digits.slice(-3);
}

/**
 * Sends a 6-digit 2SV code via your existing Meta WhatsApp Cloud API.
 * - First tries an approved Meta Authentication template (ScriptProperty WHATSAPP_2SV_TEMPLATE, default "codigo_verificacao_2sv").
 * - Falls back to a direct text message (works if the worker messaged your WhatsApp within 24h).
 * - Returns { ok: true } if Meta accepts the message, or { ok: false, error } so Email fallback runs automatically.
 */
function sendWhatsApp2SVCode_(phoneNumber, workerName, code) {
  try {
    let cleanPhone = String(phoneNumber || "").replace(/\D/g, "");
    if (!cleanPhone || cleanPhone.length < 9) return { ok: false, error: "NO_PHONE" };
    if (cleanPhone.length === 9) cleanPhone = "351" + cleanPhone;

    const props = PropertiesService.getScriptProperties();
    const token = (props.getProperty("WHATSAPP_META_TOKEN") || "").trim() ||
      "EAAUBuUZBBE74BSqK9yh17NGQKMbSoBJaWyGxhMVHROQR4BQ4SedITZB5R0buRyJZCnn36CcqbSJjvjxmw3p7HudsYqYtBs5tWQavCrrjzrMnGZCYoYGd4tDRJZB2bZAV30ZAKd5hut6d5E67ThemlZBETBSA57w3LQGu63lkDFZAJhWD9E7ZAbkY4bj5JdZATokHEZAGnrg4Tyuh9mgsWtXRbgYNjU7mZBQnr82R4oGipMJqpozBKgEJURn8rGZAFzgSSJ05b1EZCnFhRFo1ejToGTVpPHaJAZDZD";
    const phoneNumberId = (props.getProperty("WHATSAPP_PHONE_NUMBER_ID") || "").trim() || "991537684045567";
    const templateName = (props.getProperty("WHATSAPP_2SV_TEMPLATE") || "").trim() || "codigo_verificacao_2sv";

    const url = `https://graph.facebook.com/v17.0/${phoneNumberId}/messages`;

    // Attempt 1: Official Meta Authentication Template ("Copy code")
    const templatePayload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanPhone,
      type: "template",
      template: {
        name: templateName,
        language: { code: "pt_PT" },
        components: [
          { type: "body", parameters: [{ type: "text", text: String(code) }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: String(code) }] }
        ]
      }
    };

    const resp1 = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + token },
      payload: JSON.stringify(templatePayload),
      muteHttpExceptions: true
    });
    if (resp1.getResponseCode() >= 200 && resp1.getResponseCode() < 300) {
      return { ok: true, channel: "whatsapp_template" };
    }

    // Attempt 1b: Body-only Authentication template (in case Meta template has no URL button param)
    const templateBodyOnly = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanPhone,
      type: "template",
      template: {
        name: templateName,
        language: { code: "pt_PT" },
        components: [
          { type: "body", parameters: [{ type: "text", text: String(code) }] }
        ]
      }
    };
    const resp1b = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + token },
      payload: JSON.stringify(templateBodyOnly),
      muteHttpExceptions: true
    });
    if (resp1b.getResponseCode() >= 200 && resp1b.getResponseCode() < 300) {
      return { ok: true, channel: "whatsapp_template_body" };
    }

    // Attempt 2: Direct text message (succeeds if worker interacted with ConcreteCare WhatsApp in last 24h)
    const textPayload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanPhone,
      type: "text",
      text: {
        preview_url: false,
        body: `ConcreteCare Terreno — Olá ${workerName}, o seu código de verificação (2SV) é: *${code}* (válido 10 min).`
      }
    };
    const resp2 = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + token },
      payload: JSON.stringify(textPayload),
      muteHttpExceptions: true
    });
    if (resp2.getResponseCode() >= 200 && resp2.getResponseCode() < 300) {
      return { ok: true, channel: "whatsapp_text" };
    }

    return { ok: false, error: resp1.getContentText() };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function handleFieldLogin_(body) {
  const nome = String(body.nome || "").trim();
  const pin = String(body.pin || "").trim();
  const deviceId = String(body.deviceId || "").trim();

  if (!nome || !pin) {
    return { ok: false, success: false, message: "Selecione o seu nome e introduza o PIN." };
  }

  // Check if this deviceId is ALREADY trusted in DB-Colaboradores Col J [9] BEFORE validarLoginColaborador updates it
  let alreadyTrustedDevice = false;
  let userEmail = "";
  let userPhone = "";
  let userRowIndex = -1;
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB-Colaboradores");
    if (sheet && sheet.getLastRow() > 1) {
      const data = sheet.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][1] || "").trim() === nome) {
          userRowIndex = i + 1;
          userEmail = String(data[i][4] || "").trim();
          userPhone = String(data[i][6] || "").trim(); // Col G [6]: Phone
          const savedDevice = String(data[i][9] || "").trim();
          alreadyTrustedDevice = Boolean(deviceId && savedDevice && savedDevice === deviceId);
          break;
        }
      }
    }
  } catch (e) {}

  // ALWAYS pass empty deviceId so validarLoginColaborador strictly verifies pin === dbPin
  // (deviceId is ONLY used to skip 2SV on trusted phones, NEVER to bypass PIN validation!)
  const res = validarLoginColaborador(nome, pin, "");
  if (!res || !res.success) {
    return {
      ok: false,
      success: false,
      message: "❌ PIN incorreto. Verifique e tente novamente."
    };
  }

  const userObj = {
    nome: res.nome,
    cargo: res.cargo,
    email: res.email,
    zona: res.zona,
    isLeader: Boolean(res.isLeader),
    financialCloak: Boolean(res.financialCloak),
    mustChangePin: !isStrongAlphanumericPin_(pin),
    method: res.method || "pin"
  };

  // Trigger 2-Step Verification (2SV) if logging in from a NEW device and worker has WhatsApp Phone OR Email
  const hasValidPhone = String(userPhone || "").replace(/\D/g, "").length >= 9;
  const hasValidEmail = Boolean(userEmail && userEmail.includes("@") && userEmail.includes("."));
  if (!alreadyTrustedDevice && deviceId && (hasValidPhone || hasValidEmail)) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const cacheKey = "FIELD_2SV_" + Utilities.base64EncodeWebSafe(nome + "::" + deviceId).slice(0, 80);
    CacheService.getScriptCache().put(cacheKey, JSON.stringify({
      code: code,
      user: userObj,
      rowIndex: userRowIndex,
      phone: userPhone,
      email: userEmail
    }), 600); // 10 minutes TTL

    // If the worker has BOTH WhatsApp phone and Email, let them CHOOSE which channel to use!
    if (hasValidPhone && hasValidEmail) {
      return {
        ok: true,
        success: true,
        requires2SV: true,
        chooseChannel: true,
        hasPhone: true,
        hasEmail: true,
        maskedPhone: maskPhone_(userPhone),
        maskedEmail: maskEmail_(userEmail),
        message: "Escolha como pretende receber o código de verificação (2SV):"
      };
    }

    // Otherwise, send immediately via the single available channel
    const autoChannel = hasValidPhone ? "whatsapp" : "email";
    return dispatch2SVCode_(cacheKey, nome, userPhone, userEmail, code, autoChannel, hasValidPhone, hasValidEmail);
  }

  // If no email on file yet, trust the device directly so user isn't locked out
  if (!alreadyTrustedDevice && deviceId && userRowIndex >= 2) {
    try {
      SpreadsheetApp.openById(DB_SPREADSHEET_ID).getSheetByName("DB-Colaboradores").getRange(userRowIndex, 10).setValue(deviceId);
    } catch (e) {}
  }

  return {
    ok: true,
    success: true,
    requires2SV: false,
    user: userObj,
    serverTime: new Date().toISOString()
  };
}

function dispatch2SVCode_(cacheKey, nome, userPhone, userEmail, code, channel, hasPhone, hasEmail) {
  if (channel === "whatsapp") {
    const waRes = sendWhatsApp2SVCode_(userPhone, nome, code);
    if (waRes && waRes.ok) {
      return {
        ok: true,
        success: true,
        requires2SV: true,
        chooseChannel: false,
        via: "whatsapp",
        hasPhone: hasPhone,
        hasEmail: hasEmail,
        maskedPhone: maskPhone_(userPhone),
        maskedEmail: maskEmail_(userEmail),
        message: `💬 Código de 6 dígitos enviado por WhatsApp para ${maskPhone_(userPhone)}`
      };
    }
    let metaDetail = "";
    try {
      const parsedErr = JSON.parse(waRes.error || "{}");
      metaDetail = parsedErr.error?.message || waRes.error || "";
    } catch (e) { metaDetail = waRes.error || ""; }
    return {
      ok: false,
      success: false,
      message: `Não foi possível enviar por WhatsApp (${metaDetail.slice(0, 140)}). Experimente receber por Email.`
    };
  }

  // Email channel
  try {
    MailApp.sendEmail({
      to: userEmail,
      subject: "ConcreteCare Terreno — Código de Verificação (2SV): " + code,
      body: `Olá ${nome},\n\nO seu código de verificação (2SV) para autorizar este telemóvel na app ConcreteCare Terreno é:\n\n${code}\n\nEste código é válido por 10 minutos. Após confirmar, este telemóvel ficará autorizado para trabalhar também em modo offline.\n\nConcreteCare`
    });
    return {
      ok: true,
      success: true,
      requires2SV: true,
      chooseChannel: false,
      via: "email",
      hasPhone: hasPhone,
      hasEmail: hasEmail,
      maskedPhone: maskPhone_(userPhone),
      maskedEmail: maskEmail_(userEmail),
      message: `✉️ Código de 6 dígitos enviado por Email para ${maskEmail_(userEmail)}`
    };
  } catch (mailErr) {
    return { ok: false, success: false, message: "Erro ao enviar email 2SV: " + mailErr.message };
  }
}

function handleFieldSend2SV_(body) {
  const nome = String(body.nome || "").trim();
  const deviceId = String(body.deviceId || "").trim();
  const channel = String(body.channel || "whatsapp").trim().toLowerCase();

  const cacheKey = "FIELD_2SV_" + Utilities.base64EncodeWebSafe(nome + "::" + deviceId).slice(0, 80);
  const cachedRaw = CacheService.getScriptCache().get(cacheKey);
  if (!cachedRaw) {
    return { ok: false, success: false, message: "Sessão 2SV expirada. Volte ao login e tente novamente." };
  }
  let parsed = null;
  try { parsed = JSON.parse(cachedRaw); } catch (e) {}
  if (!parsed) return { ok: false, success: false, message: "Sessão 2SV inválida." };

  const hasPhone = String(parsed.phone || "").replace(/\D/g, "").length >= 9;
  const hasEmail = Boolean(parsed.email && parsed.email.includes("@"));
  return dispatch2SVCode_(cacheKey, nome, parsed.phone, parsed.email, parsed.code, channel, hasPhone, hasEmail);
}

function handleFieldVerify2SV_(body) {
  const nome = String(body.nome || "").trim();
  const deviceId = String(body.deviceId || "").trim();
  const code = String(body.code || "").trim();

  if (!nome || !deviceId || !code) {
    return { ok: false, success: false, message: "Introduza o código de 6 dígitos." };
  }

  const cacheKey = "FIELD_2SV_" + Utilities.base64EncodeWebSafe(nome + "::" + deviceId).slice(0, 80);
  const cachedRaw = CacheService.getScriptCache().get(cacheKey);
  if (!cachedRaw) {
    return { ok: false, success: false, message: "Código expirado. Tente entrar novamente." };
  }

  let parsed = null;
  try { parsed = JSON.parse(cachedRaw); } catch (e) {}
  if (!parsed || String(parsed.code) !== code) {
    return { ok: false, success: false, message: "Código incorreto. Verifique o seu email." };
  }

  // Mark device as trusted in DB-Colaboradores Col J (10)
  try {
    if (parsed.rowIndex >= 2) {
      SpreadsheetApp.openById(DB_SPREADSHEET_ID).getSheetByName("DB-Colaboradores").getRange(parsed.rowIndex, 10).setValue(deviceId);
    }
    CacheService.getScriptCache().remove(cacheKey);
  } catch (e) {}

  return {
    ok: true,
    success: true,
    user: parsed.user,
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

  // 5. Starred Team Leader Info ("Líder de Equipa" in DB-Alocacoes) + Clock-Out Alerts + Activities & BOM for Diário
  let leaderInfo = { isStarredLeader: false, leaderJobs: [], leaderTeamByObra: {}, leaderAlerts: [], leaderDiarioByObra: {} };
  try {
    if (nome) {
      leaderInfo = getStarredLeaderInfo_(nome, allActiveObras);
    }
  } catch (e) {}

  // 6. Worker Profile, KPIs (Rank Global ATP, Assiduidade, Performance Téc.) & Gamification Leaderboard
  let profileData = { profile: null, leaderboard: [] };
  try {
    if (nome) {
      profileData = getWorkerProfileAndRanking_(nome);
    }
  } catch (e) {}

  // 7. Schedule Pace (On Time / Behind / Ahead based on Recipe Yield / TEO & planned dates)
  let schedulePace = { overallStatus: "ON_TRACK", summary: "", details: [] };
  try {
    const recipeYieldMap = getEngineeringYieldMap_();
    const myObraIds = new Set();
    (dashboardJobs.todayJobs || []).forEach((j) => { if (j.obraId) myObraIds.add(j.obraId); });
    if (smartGate.programmedToday && smartGate.programmedToday.obraId) myObraIds.add(smartGate.programmedToday.obraId);
    (leaderInfo.leaderJobs || []).forEach((j) => { if (j.obraId) myObraIds.add(j.obraId); });

    const paceDetails = [];
    myObraIds.forEach((oid) => {
      if (typeof getAtividadesProgressoData === "function") {
        const progRes = getAtividadesProgressoData(oid);
        if (progRes && progRes.success && Array.isArray(progRes.tasks)) {
          const enrichedTasks = computeSchedulePaceForTasks_(progRes.tasks, recipeYieldMap, oid, progRes.obraInfo?.projeto || oid);
          // Attach to leaderDiarioByObra if leader owns this obra
          const matchLeaderJob = (leaderInfo.leaderJobs || []).find((lj) => lj.obraId === oid);
          if (matchLeaderJob && leaderInfo.leaderDiarioByObra[matchLeaderJob.label]) {
            leaderInfo.leaderDiarioByObra[matchLeaderJob.label].activities = enrichedTasks;
            leaderInfo.leaderDiarioByObra[matchLeaderJob.label].obraInfo = progRes.obra || progRes.obraInfo || null;
            // Compute accurate BOM products from DB-Orcamentos_Linhas + DB_Master_Recipes + Activities + Shipped Guias
            leaderInfo.leaderDiarioByObra[matchLeaderJob.label].products = computeObraBomProducts_(
              matchLeaderJob.pcRef,
              matchLeaderJob.projeto,
              matchLeaderJob.obraId,
              enrichedTasks
            );
          }
          // Collect tasks assigned to this worker (or all tasks if leader) for pace banner
          enrichedTasks.forEach((t) => {
            const wLow = String(t.responsavel || "").toLowerCase();
            const nLow = String(nome || "").toLowerCase();
            if (wLow.includes(nLow) || wLow.includes(nLow.split(" ")[0]) || matchLeaderJob) {
              paceDetails.push(t);
            }
          });
        }
      }
    });

    const behindTasks = paceDetails.filter((t) => t.pace && t.pace.status === "BEHIND");
    const aheadTasks = paceDetails.filter((t) => t.pace && t.pace.status === "AHEAD");
    if (behindTasks.length > 0) {
      const top = behindTasks[0];
      schedulePace = {
        overallStatus: "BEHIND",
        summary: `⚠️ Em atraso em "${top.atividade}" (faltam ${top.pace.shortfallQty} ${top.un}). Amanhã terá de executar ${top.pace.tomorrowTargetQty} ${top.un} (pendente + programado).`,
        details: paceDetails
      };
    } else if (aheadTasks.length > 0) {
      const top = aheadTasks[0];
      schedulePace = {
        overallStatus: "AHEAD",
        summary: `🚀 Adiantado no plano! +${top.pace.aheadQty} ${top.un} (+${top.pace.deltaPct}%) acima do rendimento previsto em "${top.atividade}".`,
        details: paceDetails
      };
    } else if (paceDetails.length > 0) {
      schedulePace = {
        overallStatus: "ON_TRACK",
        summary: "✅ Execução dentro do prazo e rendimento previsto.",
        details: paceDetails
      };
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
    leaderAlerts: leaderInfo.leaderAlerts,
    leaderDiarioByObra: leaderInfo.leaderDiarioByObra,
    schedulePace: schedulePace,
    profile: profileData.profile,
    leaderboard: profileData.leaderboard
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
      if (!wName || /^pend\./i.test(wName) || wName.toLowerCase().includes("empresa")) continue;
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
  const leaderDiarioByObra = {};

  // Read already-consumed materials from DB-Movements for consumption tracking
  const consumedByObraProd = {}; // obraNameLower::prodId -> qty
  try {
    const invSs = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const movSheet = invSs.getSheetByName("DB-Movements");
    if (movSheet && movSheet.getLastRow() > 1) {
      const mData = movSheet.getDataRange().getValues();
      for (let i = 1; i < mData.length; i++) {
        const mType = String(mData[i][2] || "").trim().toLowerCase();
        if (mType.includes("consum") || mType.includes("aplicad")) {
          const oNameLow = String(mData[i][1] || "").trim().toLowerCase();
          const pId = String(mData[i][3] || "").trim();
          const qty = parseFloat(mData[i][5]) || 0;
          const k = `${oNameLow}::${pId}`;
          consumedByObraProd[k] = (consumedByObraProd[k] || 0) + qty;
        }
      }
    }
  } catch (e) {}

  // Map obraId -> pcRef from DB-Obras for BOM lookup
  const pcRefByNormId = {};
  try {
    const obrasSheet = ss.getSheetByName("DB-Obras");
    if (obrasSheet && obrasSheet.getLastRow() > 1) {
      const oData = obrasSheet.getDataRange().getValues();
      for (let i = 1; i < oData.length; i++) {
        const oid = normId(oData[i][5] || oData[i][0]);
        const pc = String(oData[i][4] || "").trim();
        if (oid && pc) pcRefByNormId[oid] = pc;
      }
    }
  } catch (e) {}

  targetNormIds.forEach((oNorm) => {
    const obra = obraByNormId[oNorm];
    if (!obra) return;
    const pcRef = pcRefByNormId[oNorm] || "";
    leaderJobs.push({ obraId: obra.id, projeto: obra.nome, pcRef: pcRef, label: obra.label });

    const team = (teamByObraNormId[oNorm] || []).slice();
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
          message: `${m.nome} registou Saída (${p.outTime}) em ${obra.label}. Preencha o progresso das atividades e consumos no Diário de Obra.`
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

    leaderDiarioByObra[obra.label] = {
      obraId: obra.id,
      projeto: obra.nome,
      pcRef: pcRef,
      activities: [],
      products: []
    };
  });

  return {
    isStarredLeader: true,
    leaderJobs: leaderJobs,
    leaderTeamByObra: leaderTeamByObra,
    leaderAlerts: leaderAlerts,
    leaderDiarioByObra: leaderDiarioByObra
  };
}

/**
 * Computes accurate BOM products for an Obra using the ERP's real data flow:
 * 1. DB-Propostas_Valores (pcRef -> exactQuoteId) + DB-Orcamentos_Linhas (CRM DB)
 * 2. Fallback to the Obra's planned activities (DB-Zonas_Obra)
 * 3. Cross-referenced with Engineering Recipes (DB_Master_Recipes / DB_Receitas) using accent/case-insensitive matching
 * 4. Merged with any products shipped to the Obra via DB-Movements (Guias de Transporte)
 * 5. Subtracts already-consumed quantities ("Aplicado/Consumido" in DB-Movements)
 */
function computeObraBomProducts_(pcRef, obraName, obraId, fallbackActivities) {
  const normText = (s) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  const reqs = {}; // key -> { id, name, unit, plannedQty }

  try {
    const ssCRM = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    let exactQuoteId = "";
    if (pcRef && String(pcRef).trim().toUpperCase().startsWith("PC-")) {
      try {
        const ssProp = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
        const pvSheet = ssProp.getSheetByName("DB-Propostas_Valores");
        if (pvSheet && pvSheet.getLastRow() > 1) {
          const pvData = pvSheet.getDataRange().getValues();
          for (let i = 1; i < pvData.length; i++) {
            if (String(pvData[i][0] || "").trim() === String(pcRef).trim()) {
              exactQuoteId = String(pvData[i][1] || "").trim();
              break;
            }
          }
        }
      } catch (e) {}
      if (!exactQuoteId) exactQuoteId = String(pcRef).trim().replace(/^PC-/i, "O-");
    }

    // 1. Collect quote activity lines from DB-Orcamentos_Linhas
    const quoteLines = [];
    const digits = String(pcRef || obraId || "").replace(/\D+/g, "");
    const linSheet = ssCRM.getSheetByName("DB-Orcamentos_Linhas");
    if (linSheet && linSheet.getLastRow() > 1 && (exactQuoteId || digits)) {
      const lData = linSheet.getDataRange().getValues();
      for (let i = 1; i < lData.length; i++) {
        const refCell = String(lData[i][3] || "").trim();
        const isMatch = (exactQuoteId && refCell.includes(exactQuoteId)) || (digits && digits.length >= 4 && refCell.includes(digits));
        if (isMatch) {
          const ativ = String(lData[i][11] || "").trim();
          const qtd = parseFloat(String(lData[i][13] || "0").replace(",", ".")) || 0;
          if (ativ && qtd > 0) quoteLines.push({ atividade: ativ, qty: qtd });
        }
      }
    }

    // Fallback to the Obra's planned activities if DB-Orcamentos_Linhas had no rows
    const activitySources = quoteLines.length > 0
      ? quoteLines
      : (fallbackActivities || []).filter((a) => a.atividade && (parseFloat(a.qty) || 0) > 0).map((a) => ({ atividade: a.atividade, qty: parseFloat(a.qty) || 0 }));

    // 2. Cross-reference with Engineering Recipes (DB_Master_Recipes / DB_Receitas)
    if (activitySources.length > 0) {
      const matrizSs = SpreadsheetApp.openById(TABLA_PRECIOS_ID);
      let sheetRec = matrizSs.getSheetByName("DB_Master_Recipes") || matrizSs.getSheetByName("DB_Receitas") || matrizSs.getSheetByName("Receitas");
      if (!sheetRec && typeof getBOMSheet === "function") {
        try { sheetRec = getBOMSheet(matrizSs); } catch (e) {}
      }
      if (sheetRec && sheetRec.getLastRow() > 1) {
        const recipes = sheetRec.getDataRange().getValues();
        activitySources.forEach((line) => {
          const targetNorm = normText(line.atividade);
          const targetCompact = targetNorm.replace(/\bde\b/g, "").replace(/\s+/g, " ").trim();
          recipes.forEach((r, idx) => {
            if (idx === 0) return;
            const recActNorm = normText(r[1]);
            const recActCompact = recActNorm.replace(/\bde\b/g, "").replace(/\s+/g, " ").trim();
            if (!recActNorm) return;
            const matched = recActNorm === targetNorm || recActCompact === targetCompact ||
              (targetCompact.length >= 6 && (recActCompact.includes(targetCompact) || targetCompact.includes(recActCompact)));
            if (!matched) return;

            const type = String(r[4] || "").trim().toLowerCase();
            const resId = String(r[2] || r[3] || "").trim();
            const resIdUp = resId.toUpperCase();
            // Products / Materials ONLY — exclude labor, tools, and reusable equipment
            const isToolOrEquip = type.includes("ferramenta") || type.includes("equipamento") ||
              type.includes("máquina") || type.includes("maquina") || type.includes("veículo") || type.includes("veiculo") ||
              type.includes("mão de obra") || type.includes("mao de obra") || type.includes("labor") || type.includes("equipa") ||
              /^(F-|E-|EQ-|REC-|MO-|V-)/.test(resIdUp);
            if (isToolOrEquip) return;

            const resName = String(r[3] || resId).trim();
            const unit = String(r[5] || "un").trim();
            const unitQty = parseFloat(String(r[6] || "0").replace(",", ".")) || 0;
            if (resName && unitQty > 0) {
              if (!reqs[resId]) reqs[resId] = { id: resId, name: resName, unit: unit, plannedQty: 0 };
              reqs[resId].plannedQty += (line.qty * unitQty);
            }
          });
        });
      }
    }

    // 3. Read DB-Movements for shipped (Guias) and already-consumed quantities
    const usedByIdOrName = {};
    const invSs = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const movSheet = invSs.getSheetByName("DB-Movements");
    if (movSheet && movSheet.getLastRow() > 1) {
      const mData = movSheet.getDataRange().getValues();
      const projLow = String(obraName || "").trim().toLowerCase();
      const pcLow = String(pcRef || "").trim().toLowerCase();
      const obraLow = String(obraId || "").trim().toLowerCase();

      for (let i = 1; i < mData.length; i++) {
        const colB = String(mData[i][1] || "").trim().toLowerCase();
        const colC = String(mData[i][2] || "").trim().toLowerCase();
        const itemId = String(mData[i][3] || "").trim();
        const itemName = String(mData[i][4] || "").trim();
        const qty = parseFloat(mData[i][5]) || 0;
        if (!itemName || qty <= 0) continue;

        const isConsumedRow = colC.includes("consum") || colC.includes("aplicad");
        const matchObraOrigin = (projLow && colB.includes(projLow)) || (obraLow && colB.includes(obraLow)) || (pcLow && colB.includes(pcLow));
        const matchObraDest = (projLow && colC.includes(projLow)) || (obraLow && colC.includes(obraLow)) || (pcLow && colC.includes(pcLow));

        if (isConsumedRow && matchObraOrigin) {
          if (itemId) usedByIdOrName[itemId.toLowerCase()] = (usedByIdOrName[itemId.toLowerCase()] || 0) + qty;
          usedByIdOrName[itemName.toLowerCase()] = (usedByIdOrName[itemName.toLowerCase()] || 0) + qty;
        } else if (!isConsumedRow && matchObraDest) {
          // Product shipped to this jobsite via Guia -> include only consumable products (not tools/equipment)
          if (/^(F-|E-|EQ-|REC-|MO-|V-)/.test(itemId.toUpperCase())) continue;
          const key = itemId || itemName;
          if (!reqs[key]) {
            reqs[key] = { id: itemId || "GUIA", name: itemName, unit: "un", plannedQty: 0 };
          }
          if (reqs[key].plannedQty === 0) reqs[key].plannedQty += qty;
        }
      }
    }

    return Object.values(reqs).map((item) => {
      const planned = Math.round(item.plannedQty * 100) / 100;
      const used = Math.round((usedByIdOrName[item.id.toLowerCase()] || usedByIdOrName[item.name.toLowerCase()] || 0) * 100) / 100;
      return {
        id: item.id,
        name: item.name,
        unit: item.unit || "un",
        plannedQty: planned,
        usedSoFar: used,
        remainingQty: Math.round(Math.max(0, planned - used) * 100) / 100
      };
    });
  } catch (e) {
    return [];
  }
}

/**
 * Reads Engineering Recipe labor yields (Mão de Obra hours per unit) from DB_Master_Recipes
 * so Schedule Pace compares real progress against TEO / Engineering yield targets.
 */
function getEngineeringYieldMap_() {
  const map = {};
  try {
    const matrizSs = SpreadsheetApp.openById(TABLA_PRECIOS_ID);
    const sheetRec = matrizSs.getSheetByName("DB_Master_Recipes") || matrizSs.getSheetByName("DB_Receitas") || matrizSs.getSheetByName("Receitas");
    if (!sheetRec || sheetRec.getLastRow() < 2) return map;
    const rows = sheetRec.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const actName = String(rows[i][1] || "").trim().toLowerCase();
      const type = String(rows[i][4] || "").trim().toLowerCase();
      const unitQty = parseFloat(String(rows[i][6] || "0").replace(",", ".")) || 0;
      if (actName && unitQty > 0 && (type.includes("mão de obra") || type.includes("mao de obra") || type.includes("labor") || type.includes("equipa"))) {
        map[actName] = (map[actName] || 0) + unitQty; // hours per unit
      }
    }
  } catch (e) {}
  return map;
}

function countWorkingDaysInclusive_(startDate, endDate) {
  let count = 0;
  const cur = new Date(startDate.getTime());
  cur.setHours(0, 0, 0, 0);
  const end = new Date(endDate.getTime());
  end.setHours(0, 0, 0, 0);
  while (cur <= end && count < 365) {
    const dow = cur.getDay();
    if (dow !== 0 && dow !== 6) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return Math.max(1, count);
}

function computeSchedulePaceForTasks_(tasks, recipeYieldMap, obraId, projeto) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return (tasks || []).map((t) => {
    const qty = parseFloat(t.qty) || 0;
    const rawProg = t.perc !== undefined ? t.perc : t.progresso;
    const prog = Math.max(0, Math.min(100, parseFloat(rawProg) || 0));
    const actualQty = Math.round((qty * (prog / 100)) * 10) / 10;
    const startStr = String(t.start || t.startDate || "").trim();
    const endStr = String(t.end || t.endDate || "").trim();
    const workerName = String(t.oficial || t.responsavel || "").trim();
    const notesStr = String(t.notas || t.obs || "").trim();

    let sDate = startStr ? new Date(startStr) : null;
    let eDate = endStr ? new Date(endStr) : null;
    if (sDate && isNaN(sDate.getTime())) sDate = null;
    if (eDate && isNaN(eDate.getTime())) eDate = null;

    // Determine daily target from Engineering Recipe (8h / hours_per_unit) or planned date span
    const hoursPerUnit = recipeYieldMap[String(t.atividade || "").trim().toLowerCase()] || 0;
    const totalWorkDays = (sDate && eDate && eDate >= sDate) ? countWorkingDaysInclusive_(sDate, eDate) : 1;
    let dailyTargetQty = qty > 0 ? Math.round((qty / totalWorkDays) * 10) / 10 : 0;
    if (hoursPerUnit > 0) {
      const recipeDaily = Math.round((8 / hoursPerUnit) * 10) / 10;
      if (recipeDaily > 0 && qty > 0) {
        dailyTargetQty = Math.min(qty, recipeDaily);
      }
    }

    // Expected cumulative progress by end of today
    let expectedPct = 0;
    let expectedQty = 0;
    let isPlannedToday = false;

    if (sDate && eDate) {
      sDate.setHours(0, 0, 0, 0);
      eDate.setHours(0, 0, 0, 0);
      isPlannedToday = today >= sDate && today <= eDate;
      if (today >= eDate) {
        expectedPct = 100;
        expectedQty = qty;
      } else if (today >= sDate) {
        const elapsedDays = countWorkingDaysInclusive_(sDate, today);
        expectedPct = Math.min(100, Math.round((elapsedDays / totalWorkDays) * 100));
        expectedQty = Math.round((qty * (expectedPct / 100)) * 10) / 10;
      }
    } else if (qty > 0) {
      isPlannedToday = true;
      expectedPct = 100;
      expectedQty = qty;
    }

    const deltaQty = Math.round((actualQty - expectedQty) * 10) / 10;
    const deltaPct = Math.round(prog - expectedPct);

    let status = "ON_TRACK";
    if (expectedPct > 0 && prog < 100 && (deltaPct <= -5 || deltaQty < -0.5)) {
      status = "BEHIND";
    } else if (deltaPct >= 5 || deltaQty > 0.5) {
      status = "AHEAD";
    }

    const shortfallQty = status === "BEHIND" ? Math.round(Math.abs(deltaQty) * 10) / 10 : 0;
    const aheadQty = status === "AHEAD" ? Math.round(deltaQty * 10) / 10 : 0;
    const tomorrowTargetQty = status === "BEHIND"
      ? Math.round(Math.min(qty - actualQty, shortfallQty + dailyTargetQty) * 10) / 10
      : dailyTargetQty;

    return {
      obraId: obraId,
      projeto: projeto,
      atividade: t.atividade || "",
      area: t.area || t.zona || "Zona Única",
      responsavel: workerName,
      oficial: workerName,
      qty: qty,
      un: t.un || "un",
      progresso: prog,
      perc: prog,
      actualQty: actualQty,
      estado: t.estado || (prog >= 100 ? "Concluída" : prog > 0 ? "Em Curso" : "Por Iniciar"),
      obs: notesStr,
      notas: notesStr,
      startDate: startStr,
      endDate: endStr,
      start: startStr,
      end: endStr,
      isPlannedToday: isPlannedToday,
      pace: {
        status: status,
        dailyTargetQty: dailyTargetQty,
        expectedQty: expectedQty,
        expectedPct: expectedPct,
        deltaQty: deltaQty,
        deltaPct: deltaPct,
        shortfallQty: shortfallQty,
        aheadQty: aheadQty,
        tomorrowTargetQty: tomorrowTargetQty
      }
    };
  });
}

/**
 * Reads the worker's personal profile, KPIs (Rank Global ATP, Assiduidade, Performance Téc.)
 * from DB-Colaboradores (Cols AL[37], AM[38], AN[39]), and builds the team Gamification Leaderboard.
 */
function getWorkerProfileAndRanking_(userName) {
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const sheet = ss.getSheetByName("DB-Colaboradores");
  if (!sheet || sheet.getLastRow() < 2) return { profile: null, leaderboard: [] };

  const data = sheet.getDataRange().getValues();
  const targetLow = String(userName || "").trim().toLowerCase();
  let profile = null;
  const leaderboard = [];

  for (let i = 1; i < data.length; i++) {
    const nome = String(data[i][1] || "").trim();
    if (!nome) continue;
    const cargo = String(data[i][2] || "").trim();
    const rawAtp = data[i][37];   // Col AL [37]: ATP_Pontuacao_Global
    const rawAssid = data[i][38]; // Col AM [38]: KPI_Assiduidade
    const rawPerf = data[i][39];  // Col AN [39]: KPI_Performance
    const rawQual = data[i][40];  // Col AO [40]: KPI_Qualidade
    const rawFiab = data[i][41];  // Col AP [41]: KPI_Fiabilidade

    const fmtDateCell = (val) => {
      if (!val) return "";
      if (val instanceof Date && !isNaN(val.getTime())) {
        return Utilities.formatDate(val, "Europe/Lisbon", "yyyy-MM-dd");
      }
      return String(val).trim();
    };

    const fmtKpi = (val, isPct) => {
      if (val === "" || val === null || val === undefined || String(val).trim() === "N/A") return "N/A";
      if (typeof val === "number") {
        if (isPct && val <= 1 && val > 0) return Math.round(val * 100) + "%";
        return isPct ? Math.round(val) + "%" : String(Math.round(val * 10) / 10);
      }
      return String(val).trim();
    };

    const atpNumeric = typeof rawAtp === "number" ? rawAtp : (parseFloat(String(rawAtp || "").replace(/[^0-9.-]/g, "")) || -1);
    const rankGlobal = fmtKpi(rawAtp, false);
    const kpiAssiduidade = fmtKpi(rawAssid, true);
    const kpiPerformance = fmtKpi(rawPerf, true);
    const kpiQualidade = fmtKpi(rawQual, true);
    const kpiFiabilidade = fmtKpi(rawFiab, true);

    if (atpNumeric >= 0 || rankGlobal !== "N/A") {
      leaderboard.push({
        nome: nome,
        cargo: cargo,
        rankGlobal: rankGlobal,
        atpScore: atpNumeric,
        kpiAssiduidade: kpiAssiduidade,
        kpiPerformance: kpiPerformance
      });
    }

    if (nome.toLowerCase() === targetLow) {
      profile = {
        rowIndex: i + 1,
        id: String(data[i][0] || "").trim(),
        nome: nome,
        cargo: cargo,
        email: String(data[i][4] || "").trim(),
        linkPastaDrive: String(data[i][5] || "").trim(),          // Col F [5]
        telefone: String(data[i][6] || "").trim(),                // Col G [6]
        aniversario: fmtDateCell(data[i][7]),                     // Col H [7]
        consentimentoGps: String(data[i][8] || "").trim(),        // Col I [8]
        zona: String(data[i][11] || "").trim(),                   // Col L [11]
        status: String(data[i][12] || "").trim(),                 // Col M [12]
        fotoUrl: String(data[i][13] || "").trim(),                // Col N [13]
        dataContratacao: fmtDateCell(data[i][14]),                // Col O [14]
        nacionalidade: String(data[i][15] || "").trim(),          // Col P [15]
        estadoCivil: String(data[i][16] || "").trim(),            // Col Q [16]
        idioma: String(data[i][17] || "").trim(),                 // Col R [17]
        docIdTipo: String(data[i][18] || "").trim(),              // Col S [18]
        docIdNumero: String(data[i][19] || "").trim(),            // Col T [19]
        docIdValidade: fmtDateCell(data[i][20]),                  // Col U [20]
        fotoDocFrenteUrl: String(data[i][21] || "").trim(),       // Col V [21]
        fotoDocVersoUrl: String(data[i][22] || "").trim(),        // Col W [22]
        docNif: String(data[i][23] || "").trim(),                 // Col X [23]
        docNiss: String(data[i][24] || "").trim(),                // Col Y [24]
        docArNumero: String(data[i][25] || "").trim(),            // Col Z [25]
        docArValidade: fmtDateCell(data[i][26]),                  // Col AA [26]
        docArFicheiroUrl: String(data[i][27] || "").trim(),       // Col AB [27]
        tipoSanguineo: String(data[i][28] || "").trim(),          // Col AC [28]
        alergias: String(data[i][29] || "").trim(),               // Col AD [29]
        contactoEmergencia: String(data[i][30] || "").trim(),     // Col AE [30]
        telefoneEmergencia: String(data[i][31] || "").trim(),     // Col AF [31]
        docEmValidade: fmtDateCell(data[i][32]),                  // Col AG [32]
        docEmFicheiroUrl: String(data[i][33] || "").trim(),       // Col AH [33]
        tamanhoCamisa: String(data[i][34] || "").trim(),          // Col AI [34]
        tamanhoCalca: String(data[i][35] || "").trim(),           // Col AJ [35]
        tamanhoCalcado: String(data[i][36] || "").trim(),         // Col AK [36]
        rankGlobal: rankGlobal,
        kpiAssiduidade: kpiAssiduidade,
        kpiPerformance: kpiPerformance,
        kpiQualidade: kpiQualidade,
        kpiFiabilidade: kpiFiabilidade
      };
    }
  }

  leaderboard.sort((a, b) => b.atpScore - a.atpScore);
  leaderboard.forEach((entry, idx) => { entry.position = idx + 1; });

  return { profile: profile, leaderboard: leaderboard.slice(0, 15) };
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
    } else if (type === "PROFILE_UPDATE") {
      result = typeof saveWorkerProfileBackend === "function"
        ? saveWorkerProfileBackend(payload)
        : { success: false, message: "saveWorkerProfileBackend indisponível." };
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

  // 1. Sync activity progress directly to DB-Zonas_Obra / DB-Itens_Obra / DB-Obras (Financial & Progress Modals!)
  if (payload.obraId && Array.isArray(payload.activitiesProgress) && payload.activitiesProgress.length > 0 && typeof saveAtividadesProgressoBackend === "function") {
    try {
      saveAtividadesProgressoBackend({
        obraId: payload.obraId,
        pcRef: payload.pcRef || "",
        projeto: payload.obraName || payload.obraFull || "",
        tasks: payload.activitiesProgress
      });
    } catch (e) {}
  }

  // 2. Record daily product consumption in DB-Movements (for Stock & Financial Modal cost/consumption tracking!)
  if (Array.isArray(payload.materiais) && payload.materiais.length > 0) {
    try {
      const invSs = SpreadsheetApp.openById(INVENTORY_DB_ID);
      const movSheet = invSs.getSheetByName("DB-Movements");
      if (movSheet) {
        const movRows = [];
        payload.materiais.forEach((m) => {
          const qtyUsed = parseFloat(m.qty) || 0;
          if (qtyUsed > 0) {
            movRows.push([
              safeDate,
              payload.obraName || payload.obraFull || "",
              "Aplicado/Consumido",
              m.id || "PROD",
              m.name || "",
              qtyUsed,
              payload.nome || "",
              "", "", "",
              false,
              "DIARIO-PWA-" + safeDate.getTime(),
              "Recebido",
              ""
            ]);
          }
        });
        if (movRows.length > 0) {
          const lastRow = movSheet.getLastRow();
          movSheet.getRange(lastRow + 1, 1, movRows.length, movRows[0].length).setValues(movRows);
          try { movSheet.getRange(lastRow + 1, 11, movRows.length, 1).insertCheckboxes(); } catch (ce) {}
        }
      }
    } catch (e) {}
  }

  const atividadesToSave = (Array.isArray(payload.activitiesProgress) && payload.activitiesProgress.length > 0)
    ? payload.activitiesProgress
    : ((Array.isArray(payload.equipaAtividades) && payload.equipaAtividades.length > 0)
      ? payload.equipaAtividades
      : (payload.atividades || []));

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

  return { success: true, fotoUrl: fotoUrl, message: "Diário de Obra, progresso e consumos registados com sucesso." };
}
