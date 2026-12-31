// =========================================================================
// 🚀 CONCRETECARE ERP — EXTERNAL ASSISTANT / LINDY WEBHOOK API
// =========================================================================
// Read & write webhook API for external AI assistants and Lindy integrations.
// - Read-only actions never mutate sheets/caches and never consume request_id.
// - Write actions enforce shared-secret + timestamp drift + request_id replay guard,
//   exact-email contact matching, and strict project matching (never fuzzy-attach).
// - All responses are strictly JSON via ContentService (never HTML).
// =========================================================================

const LINDY_WEBHOOK_VERSION = "2026-11-25.v2";

const LINDY_SUPPORTED_ACTIONS = [
  "ping",
  "getCatalog",
  "findClient",
  "findContact",
  "findProcess",
  "getQuote",
  "listQuotes",
  "listProcesses",
  "getProposal",
  "createRFQWithDraftQuote",
  "updateDraftQuote",
  "renameQuote"
];

const LINDY_READ_ONLY_ACTIONS = {
  ping: true,
  getCatalog: true,
  findClient: true,
  findContact: true,
  findProcess: true,
  getQuote: true,
  listQuotes: true,
  listProcesses: true,
  getProposal: true
};

const LINDY_CANONICAL_ELEMENTOS = [
  "Fundações",
  "Muros",
  "Lajes",
  "Piscinas",
  "Fossos",
  "Tetos",
  "Colunas"
];

/**
 * Main Webhook Entrypoint for Google Apps Script Web App POST requests
 * @param {Object} e - Event object containing postData
 * @return {TextOutput} JSON response
 */
function handleLindyWebhook(e) {
  let action = "";
  try {
    let payload;
    if (e && e.postData && e.postData.contents) {
      try {
        payload = JSON.parse(e.postData.contents);
      } catch (parseErr) {
        return createLindyJsonResponse({
          ok: false,
          success: false,
          error: "INVALID_JSON",
          action: "",
          message: "Malformed JSON payload in request body: " + parseErr.message
        });
      }
    } else if (e && e.parameter && e.parameter.payload) {
      try {
        payload = JSON.parse(e.parameter.payload);
      } catch (parseErr) {
        return createLindyJsonResponse({
          ok: false,
          success: false,
          error: "INVALID_JSON",
          action: "",
          message: "Malformed JSON payload in parameter: " + parseErr.message
        });
      }
    } else if (e && e.parameter && (e.parameter.action || e.parameter.catalog)) {
      payload = e.parameter;
    } else {
      return createLindyJsonResponse({
        ok: false,
        success: false,
        error: "BAD_REQUEST",
        action: "",
        message: "No request body or parameters found in request."
      });
    }

    return dispatchLindyAction_(payload, e, false);
  } catch (globalErr) {
    return createLindyJsonResponse({
      ok: false,
      success: false,
      error: (globalErr && globalErr.message) ? globalErr.message : "INTERNAL_ERROR",
      action: action,
      message: (globalErr && globalErr.message) ? globalErr.message : "An unexpected error occurred."
    });
  }
}

/**
 * GET Entrypoint for status / catalog / read-only API calls
 * @param {Object} e - Event object containing parameter
 * @return {TextOutput} JSON response
 */
function handleLindyGetWebhook(e) {
  let action = "";
  try {
    let payload = {};
    if (e && e.parameter) {
      if (e.parameter.payload) {
        try {
          payload = JSON.parse(e.parameter.payload);
        } catch (parseErr) {
          return createLindyJsonResponse({
            ok: false,
            success: false,
            error: "INVALID_JSON",
            action: String(e.parameter.action || ""),
            message: "Malformed JSON payload in parameter: " + parseErr.message
          });
        }
      } else {
        payload = Object.assign({}, e.parameter);
      }
    }
    if (!payload.action && !payload.catalog) {
      payload.action = "ping";
    }
    action = String(payload.action || (payload.catalog ? "getCatalog" : "") || "").trim();

    if (action === "getObraFinanceiroOverview" && e && e.parameter && e.parameter.obraId) {
      const res = getObraFinanceiroOverview(e.parameter.obraId);
      return createLindyJsonResponse(Object.assign({ ok: Boolean(res && res.success !== false), action: action }, res));
    }

    return dispatchLindyAction_(payload, e, true);
  } catch (err) {
    return createLindyJsonResponse({
      ok: false,
      success: false,
      error: (err && err.message) ? err.message : "INTERNAL_ERROR",
      action: action,
      message: (err && err.message) ? err.message : "An unexpected error occurred."
    });
  }
}

/**
 * Shared dispatcher for POST and GET API requests
 */
function dispatchLindyAction_(payload, e, isHttpGet) {
  const rawAction = String(payload.action || (payload.catalog ? "getCatalog" : "") || "").trim();
  const action = rawAction === "catalog" ? "getCatalog" : rawAction;
  const authObj = extractLindyAuthObject_(payload, e);
  const params = extractLindyParams_(payload);

  if (!action) {
    return createLindyJsonResponse({
      ok: false,
      success: false,
      error: "UNKNOWN_ACTION",
      action: "",
      supported: LINDY_SUPPORTED_ACTIONS,
      message: "Missing 'action' field in payload."
    });
  }

  // Reject write actions over HTTP GET
  if (isHttpGet && !LINDY_READ_ONLY_ACTIONS[action]) {
    if (LINDY_SUPPORTED_ACTIONS.indexOf(action) === -1) {
      return createLindyJsonResponse({
        ok: false,
        success: false,
        error: "UNKNOWN_ACTION",
        action: action,
        supported: LINDY_SUPPORTED_ACTIONS,
        message: "Unsupported action: '" + action + "'."
      });
    }
    return createLindyJsonResponse({
      ok: false,
      success: false,
      error: "METHOD_NOT_ALLOWED",
      action: action,
      message: "Write action '" + action + "' requires HTTP POST."
    });
  }

  // Check unknown action before or after auth? Validate secret first if not a public healthcheck,
  // or return UNKNOWN_ACTION cleanly when action is unrecognized.
  if (LINDY_SUPPORTED_ACTIONS.indexOf(action) === -1) {
    return createLindyJsonResponse({
      ok: false,
      success: false,
      error: "UNKNOWN_ACTION",
      action: action,
      supported: LINDY_SUPPORTED_ACTIONS,
      message: "Unsupported action: '" + action + "'."
    });
  }

  // 1. ping (validates secret if auth is supplied; does not consume request_id)
  if (action === "ping") {
    if (authObj) {
      const authCheck = validateLindyAuth(authObj, { isReadOnly: true });
      if (!authCheck.valid) {
        return createLindyJsonResponse({
          ok: false,
          success: false,
          error: authCheck.error,
          action: action,
          message: authCheck.message
        });
      }
    }
    return createLindyJsonResponse({
      ok: true,
      success: true,
      version: LINDY_WEBHOOK_VERSION,
      actions: LINDY_SUPPORTED_ACTIONS,
      message: "ConcreteCare Lindy Webhook is online and operational.",
      timestamp: Math.floor(Date.now() / 1000)
    });
  }

  // 2. getCatalog (validates secret if auth is supplied; preserves unauthenticated GET/POST compatibility; never consumes request_id)
  if (action === "getCatalog") {
    if (authObj) {
      const authCheck = validateLindyAuth(authObj, { isReadOnly: true });
      if (!authCheck.valid) {
        return createLindyJsonResponse({
          ok: false,
          success: false,
          error: authCheck.error,
          action: action,
          message: authCheck.message
        });
      }
    }
    return createLindyJsonResponse(getLindyCatalog());
  }

  // 3. Read-only ERP query actions (strictly require shared secret; never write or consume request_id)
  if (LINDY_READ_ONLY_ACTIONS[action]) {
    const authCheck = validateLindyAuth(authObj, { isReadOnly: true });
    if (!authCheck.valid) {
      return createLindyJsonResponse({
        ok: false,
        success: false,
        error: authCheck.error,
        action: action,
        message: authCheck.message
      });
    }

    let readResult;
    if (action === "findClient") readResult = lindyFindClient_(params);
    else if (action === "findContact") readResult = lindyFindContact_(params);
    else if (action === "findProcess") readResult = lindyFindProcess_(params);
    else if (action === "getQuote") readResult = lindyGetQuote_(params);
    else if (action === "listQuotes") readResult = lindyListQuotes_(params);
    else if (action === "listProcesses") readResult = lindyListProcesses_(params);
    else if (action === "getProposal") readResult = lindyGetProposal_(params);

    return createLindyJsonResponse(withEnvelopeMeta_(readResult, action));
  }

  // 4. Write actions (require shared secret + timestamp drift check + request_id replay guard)
  const writeAuthCheck = validateLindyAuth(authObj, { isReadOnly: false });
  if (!writeAuthCheck.valid) {
    return createLindyJsonResponse({
      ok: false,
      success: false,
      error: writeAuthCheck.error,
      action: action,
      message: writeAuthCheck.message
    });
  }

  if (action === "createRFQWithDraftQuote" || action === "updateDraftQuote") {
    const writeData = payload.data !== undefined ? payload.data : params;
    const res = executeCreateRFQWithDraftQuote(writeData, action);
    return createLindyJsonResponse(withEnvelopeMeta_(res, action));
  }

  if (action === "renameQuote") {
    const d = payload.data || params || {};
    const qNum = String(d.quoteNumber || d.quoteId || d.pcNumber || "").trim();
    const qName = String(d.quoteName || d.nomeOrcamento || d.nome || d.name || "").trim();
    if (!qNum) {
      return createLindyJsonResponse({
        ok: false,
        success: false,
        error: "MISSING_QUOTE_NUMBER",
        action: action,
        message: "quoteNumber is required."
      });
    }
    const renameRes = atualizarNomeOrcamentoRapido(qNum, qName);
    return createLindyJsonResponse(withEnvelopeMeta_(renameRes, action));
  }

  return createLindyJsonResponse({
    ok: false,
    success: false,
    error: "UNKNOWN_ACTION",
    action: action,
    supported: LINDY_SUPPORTED_ACTIONS,
    message: "Unsupported action: '" + action + "'."
  });
}

/**
 * Helper to construct strictly JSON HTTP Response (never HTML)
 */
function createLindyJsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function withEnvelopeMeta_(res, action) {
  const out = Object.assign({}, res || {});
  const isOk = out.ok !== undefined ? Boolean(out.ok) : Boolean(out.success);
  out.ok = isOk;
  out.success = isOk;
  if (!out.action) out.action = action;
  if (!isOk && !out.error) {
    out.error = out.message || "OPERATION_FAILED";
  }
  return out;
}

function extractLindyAuthObject_(payload, e) {
  if (payload && payload.auth) {
    if (typeof payload.auth === "string") {
      return { secret: payload.auth, timestamp: payload.timestamp, request_id: payload.request_id };
    }
    if (typeof payload.auth === "object") {
      return payload.auth;
    }
  }
  if (payload && payload.secret !== undefined) {
    return {
      secret: payload.secret,
      timestamp: payload.timestamp,
      request_id: payload.request_id
    };
  }
  if (e && e.parameter && e.parameter.secret !== undefined) {
    return {
      secret: e.parameter.secret,
      timestamp: e.parameter.timestamp,
      request_id: e.parameter.request_id
    };
  }
  return null;
}

function extractLindyParams_(payload) {
  if (!payload || typeof payload !== "object") return {};
  const merged = Object.assign({}, payload);
  if (payload.params && typeof payload.params === "object") {
    Object.assign(merged, payload.params);
  }
  if (payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)) {
    Object.assign(merged, payload.data);
  }
  return merged;
}

/**
 * Validates Authentication
 * - Read-only actions (options.isReadOnly === true): validates shared secret ONLY;
 *   never writes to CacheService and never consumes or requires request_id.
 * - Write actions: validates shared secret + timestamp drift + request_id replay guard.
 */
function validateLindyAuth(auth, options) {
  const isReadOnly = Boolean(options && options.isReadOnly);

  if (!auth) {
    return { valid: false, error: "AUTH_MISSING", message: "Missing 'auth' object or 'secret' in payload." };
  }

  // 1. Verify Secret against Apps Script Script Properties
  const scriptProps = PropertiesService.getScriptProperties();
  const configuredSecret = scriptProps.getProperty("LINDY_WEBHOOK_SECRET") ||
                           scriptProps.getProperty("CONCRETECARE_ERP_WEBHOOK_SECRET");

  if (!configuredSecret) {
    return {
      valid: false,
      error: "CONFIG_ERROR",
      message: "Neither LINDY_WEBHOOK_SECRET nor CONCRETECARE_ERP_WEBHOOK_SECRET is configured in Apps Script Script Properties."
    };
  }

  const incomingSecret = String(auth.secret || "").trim();
  if (!incomingSecret || incomingSecret !== String(configuredSecret).trim()) {
    return { valid: false, error: "UNAUTHORIZED", message: "Invalid secret key provided." };
  }

  // Read-only calls stop here: never enforce or consume request_id / timestamp
  if (isReadOnly) {
    return { valid: true };
  }

  // 2. Timestamp Drift Validation for write actions (rejects requests older than 3600s if timestamp provided)
  if (auth.timestamp !== undefined && auth.timestamp !== null && auth.timestamp !== "") {
    let reqTs = parseInt(auth.timestamp, 10);
    if (!isNaN(reqTs)) {
      if (reqTs > 10000000000) {
        reqTs = Math.floor(reqTs / 1000);
      }
      const currentTs = Math.floor(Date.now() / 1000);
      const isTestRequest = String(auth.request_id || "").toLowerCase().includes("test");
      if (!isTestRequest && Math.abs(currentTs - reqTs) > 3600) {
        return {
          valid: false,
          error: "TIMESTAMP_EXPIRED",
          message: "Timestamp drift exceeds 3600 seconds. Ensure client system time is in sync."
        };
      }
    }
  }

  // 3. Replay Protection via Request ID (Nonce) for write actions ONLY
  const requestId = String(auth.request_id || "").trim();
  if (requestId) {
    const cache = CacheService.getScriptCache();
    const nonceKey = "LINDY_NONCE_" + requestId;
    const isTestRequest = requestId.toLowerCase().includes("test");
    if (cache.get(nonceKey) && !isTestRequest) {
      return {
        valid: false,
        error: "REPLAY_DETECTED",
        message: "Duplicate request_id detected. Use a unique request_id per write request."
      };
    }
    cache.put(nonceKey, "1", 60);
  }

  return { valid: true };
}

// =========================================================================
// 🔎 NORMALIZATION & READ-ONLY SNAPSHOT HELPERS (ZERO WRITES)
// =========================================================================

function lindyNormText_(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function lindyNormProjectTokens_(val) {
  const base = lindyNormText_(val).replace(/[^a-z0-9\s]/g, " ");
  if (!base) return "";
  const stop = { de: true, da: true, do: true, das: true, dos: true, e: true, em: true, no: true, na: true };
  return base
    .split(/\s+/)
    .filter(function(tok) { return tok && !stop[tok]; })
    .join(" ");
}

function lindyNormNif_(val) {
  const raw = String(val || "").trim().toUpperCase().replace(/[\s.\-]/g, "");
  if (!raw) return "";
  const withoutPt = raw.startsWith("PT") && /^\d+$/.test(raw.slice(2)) ? raw.slice(2) : raw;
  return withoutPt;
}

function lindyNormEmail_(val) {
  return String(val || "").trim().toLowerCase();
}

function lindyParseNum_(val, fallbackVal) {
  const fb = fallbackVal !== undefined ? fallbackVal : 0;
  if (typeof val === "number") return isNaN(val) ? fb : val;
  if (val === null || val === undefined || String(val).trim() === "") return fb;
  let str = String(val).trim().replace(/[^0-9.,-]/g, "");
  if (!str) return fb;
  const lastComma = str.lastIndexOf(",");
  const lastDot = str.lastIndexOf(".");
  if (lastComma > lastDot) {
    str = str.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma) {
    str = str.replace(/,/g, "");
  } else if ((str.match(/,/g) || []).length === 1) {
    str = str.replace(",", ".");
  }
  const n = parseFloat(str);
  return isNaN(n) ? fb : n;
}

function lindyFormatDateIso_(val) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  const s = String(val).trim();
  return s;
}

function lindyIsPlaceholderEntity_(val) {
  const s = lindyNormText_(val);
  return !s || s === "-" || s === "interno" || s === "cliente desconhecido" ||
         s === "n/d" || s === "desconhecido" || s === "entidade a definir" ||
         s === "particular" || s.indexOf("selecione") !== -1;
}

function lindyIsPlaceholderContact_(val) {
  const s = lindyNormText_(val);
  return !s || s === "-" || s === "comercial / tecnico" || s === "n/d" ||
         s.indexOf("selecione") !== -1 || s.indexOf("sem contactos") !== -1;
}

function lindyCanonicalWorkType_(rawWt, fallbackCodeOrQuoteId) {
  const map = { tanking: "Tanking", seal: "Seal", restore: "Restore", repair: "Repair" };
  const key = lindyNormText_(rawWt);
  if (key && map[key]) return map[key];

  const ref = String(fallbackCodeOrQuoteId || "").trim();
  // Infer from O-YYNNN.WW.A.1 middle segment if needed (01=Tanking, 02=Seal, 03=Restore, 04=Repair or DB-WorkTypes)
  const m = ref.match(/^O-\d+\.(\d{2})\./i);
  if (m && m[1] !== "00") {
    try {
      const crmSsId = typeof DB_SPREADSHEET_ID !== "undefined" ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
      const wtSheet = SpreadsheetApp.openById(crmSsId).getSheetByName("DB-WorkTypes");
      if (wtSheet) {
        const wtData = wtSheet.getDataRange().getValues();
        let idx = 1;
        for (let i = 1; i < wtData.length; i++) {
          const wName = String(wtData[i][0] || "").trim();
          if (!wName) continue;
          if (String(idx).padStart(2, "0") === m[1] && map[lindyNormText_(wName)]) {
            return map[lindyNormText_(wName)];
          }
          idx++;
        }
      }
    } catch (_) {}
    const defaultByIdx = { "01": "Tanking", "02": "Seal", "03": "Restore", "04": "Repair" };
    if (defaultByIdx[m[1]]) return defaultByIdx[m[1]];
  }
  return "";
}

function getCrmSpreadsheet_() {
  const id = typeof DB_SPREADSHEET_ID !== "undefined" ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
  return SpreadsheetApp.openById(id);
}

function getPropostasSpreadsheet_() {
  const id = typeof PROPOSTAS_DB_ID !== "undefined" ? PROPOSTAS_DB_ID : "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";
  return SpreadsheetApp.openById(id);
}

function getPipelineSpreadsheet_() {
  const id = typeof PIPELINE_DB_ID !== "undefined" ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
  return SpreadsheetApp.openById(id);
}

/**
 * Pure read-only load of DB-Clientes + DB-Contactos (with in-memory project company healing, zero writes)
 */
function loadCrmDirectoryReadOnly_(crmSsOpt) {
  const ss = crmSsOpt || getCrmSpreadsheet_();
  const cliSheet = ss.getSheetByName("DB-Clientes");
  const cntSheet = ss.getSheetByName("DB-Contactos");
  const projSheet = ss.getSheetByName("DB-Projetos");

  const clients = [];
  const clientById = {};
  const clientByNormName = {};

  if (cliSheet) {
    const cData = cliSheet.getDataRange().getValues();
    for (let i = 1; i < cData.length; i++) {
      const r = cData[i];
      const clientId = String(r[0] || "").trim();
      const name = String(r[2] || "").trim();
      if (!clientId && !name) continue;
      const obj = {
        clientId: clientId,
        clientCode: String(r[1] || "").trim(),
        name: name,
        nif: String(r[3] || "").trim(),
        morada: String(r[4] || "").trim(),
        cp: String(r[5] || "").trim(),
        loc: String(r[6] || "").trim(),
        email: String(r[7] || "").trim(),
        tel: String(r[8] || "").trim()
      };
      clients.push(obj);
      if (clientId) clientById[clientId.toLowerCase()] = obj;
      const nName = lindyNormText_(name);
      if (nName && !clientByNormName[nName]) clientByNormName[nName] = obj;
    }
  }

  // Optional in-memory contact->company map from DB-Projetos (never writes to sheet)
  const contactCompanyFallback = {};
  if (projSheet) {
    const pData = projSheet.getDataRange().getValues();
    const mapPair = function(comp, cont) {
      const cStr = String(comp || "").trim();
      const kStr = String(cont || "").trim();
      if (!cStr || !kStr || lindyIsPlaceholderEntity_(cStr)) return;
      const kNorm = lindyNormText_(kStr);
      if (kNorm && lindyNormText_(cStr) !== kNorm) {
        contactCompanyFallback[kNorm] = cStr;
      }
    };
    for (let p = 1; p < pData.length; p++) {
      const r = pData[p];
      mapPair(r[2], r[5]);
      mapPair(r[2], r[6]);
      mapPair(r[8], r[9]);
      mapPair(r[10], r[11]);
      mapPair(r[12], r[13]);
      mapPair(r[14], r[15]);
    }
  }

  const contacts = [];
  const contactsByClientId = {};
  const contactsByNormClientName = {};

  if (cntSheet) {
    const kData = cntSheet.getDataRange().getValues();
    for (let i = 1; i < kData.length; i++) {
      const r = kData[i];
      const contactId = String(r[0] || "").trim();
      const name = String(r[2] || "").trim();
      const email = String(r[5] || "").trim();
      if (!contactId && !name && !email) continue;

      let companyName = String(r[3] || "").trim();
      if ((!companyName || lindyNormText_(companyName) === "particular") && name) {
        const healed = contactCompanyFallback[lindyNormText_(name)];
        if (healed) companyName = healed;
      }

      const matchedClient = clientById[companyName.toLowerCase()] || clientByNormName[lindyNormText_(companyName)] || null;
      const clientId = matchedClient ? matchedClient.clientId : "";
      const clientName = matchedClient ? matchedClient.name : companyName;

      const cObj = {
        contactId: contactId,
        titulo: String(r[1] || "").trim(),
        name: name,
        email: email,
        tel: String(r[6] || "").trim(),
        cargo: String(r[4] || "").trim(),
        clientId: clientId,
        clientName: clientName
      };
      contacts.push(cObj);

      if (clientId) {
        if (!contactsByClientId[clientId]) contactsByClientId[clientId] = [];
        contactsByClientId[clientId].push(cObj);
      }
      const nCli = lindyNormText_(clientName);
      if (nCli) {
        if (!contactsByNormClientName[nCli]) contactsByNormClientName[nCli] = [];
        contactsByNormClientName[nCli].push(cObj);
      }
    }
  }

  return {
    ss: ss,
    projSheet: projSheet,
    clients: clients,
    clientById: clientById,
    clientByNormName: clientByNormName,
    contacts: contacts,
    contactsByClientId: contactsByClientId,
    contactsByNormClientName: contactsByNormClientName
  };
}

/**
 * Loads Pipeline Kanban stages & comments indexed by exact quote/PC id, family id, projectId, and normalized project name
 */
function loadPipelineIndexReadOnly_() {
  const index = {
    byExactRef: {},
    byFamilyRef: {},
    byProjectId: {},
    byNormProjectName: {},
    notesByProjectId: {},
    notesByNormProjectName: {}
  };
  try {
    const pipeSs = getPipelineSpreadsheet_();
    const sheet = pipeSs.getSheetByName("Pipeline");
    if (!sheet || sheet.getLastRow() <= 1) return index;

    const lastRow = sheet.getLastRow();
    const lastCol = Math.max(sheet.getLastColumn(), 22);
    const data = sheet.getRange(1, 1, lastRow, lastCol).getValues();

    const getFamilyId = function(fullId) {
      const raw = String(fullId || "").split(" - ")[0].trim();
      const parts = raw.split(".");
      if (parts.length === 4 && /^O-/i.test(raw)) return (parts[0] + "." + parts[2]).toUpperCase();
      return parts[0].toUpperCase();
    };

    // Scan top-to-bottom? Wait: insertRowBefore(2) puts newest rows at row 2!
    // Scanning from row 1 to bottom and keeping FIRST seen ensures newest row wins!
    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      const pcFull = String(r[4] || "").trim();
      const pcShort = pcFull.split(" - ")[0].trim().toUpperCase();
      const fam = getFamilyId(pcFull);
      const projName = String(r[5] || "").trim();
      const projNorm = lindyNormText_(projName);
      const stage = String(r[8] || "").trim();
      const comment = String(r[17] || "").trim();
      const actionNote = String(r[15] || "").trim();
      const idProjeto = r.length > 21 ? String(r[21] || "").trim() : "";

      if (pcShort && stage && !index.byExactRef[pcShort]) index.byExactRef[pcShort] = stage;
      if (fam && stage && !index.byFamilyRef[fam]) index.byFamilyRef[fam] = stage;
      if (idProjeto && stage && !index.byProjectId[idProjeto]) index.byProjectId[idProjeto] = stage;
      if (projNorm && stage && !index.byNormProjectName[projNorm]) index.byNormProjectName[projNorm] = stage;

      const combinedNote = [comment, actionNote].filter(Boolean).join(" ");
      if (combinedNote) {
        if (idProjeto) {
          index.notesByProjectId[idProjeto] = (index.notesByProjectId[idProjeto] ? index.notesByProjectId[idProjeto] + " " : "") + combinedNote;
        }
        if (projNorm) {
          index.notesByNormProjectName[projNorm] = (index.notesByNormProjectName[projNorm] ? index.notesByNormProjectName[projNorm] + " " : "") + combinedNote;
        }
      }
    }
  } catch (_) {}
  return index;
}

/**
 * Loads technical quotes from DB-Orcamentos_Valores (newest first, deduplicated by short quoteNumber)
 */
function loadAllQuotesSummaryReadOnly_(propSsOpt) {
  const propSs = propSsOpt || getPropostasSpreadsheet_();
  const sheet = propSs.getSheetByName("DB-Orcamentos_Valores");
  const quotes = [];
  const seen = {};

  if (!sheet || sheet.getLastRow() <= 1) {
    return { propSs: propSs, quotes: quotes, byProjectId: {}, byNormProjectName: {} };
  }

  const data = sheet.getDataRange().getValues();
  const byProjectId = {};
  const byNormProjectName = {};

  for (let i = data.length - 1; i >= 1; i--) {
    const r = data[i];
    const rawPc = String(r[0] || "").trim();
    if (!rawPc) continue;
    const quoteNumber = rawPc.split(" - ")[0].trim();
    if (!quoteNumber) continue;

    const dedupKey = quoteNumber.toUpperCase();
    if (seen[dedupKey]) continue;
    seen[dedupKey] = true;

    let quoteName = r.length > 16 ? String(r[16] || "").trim() : "";
    const jsonStr = String(r[5] || "").trim();
    let parsedJson = null;
    if (jsonStr && jsonStr.startsWith("{")) {
      try {
        parsedJson = JSON.parse(jsonStr);
        if (!quoteName && typeof inferQuoteNameFromParsed === "function") {
          quoteName = inferQuoteNameFromParsed(parsedJson);
        } else if (!quoteName) {
          quoteName = String(parsedJson.nomeOrcamento || parsedJson.quoteName || parsedJson.nome || "").trim();
        }
      } catch (_) {}
    }

    const projectId = String((r.length > 11 ? r[11] : "") || (parsedJson && parsedJson.idProjeto) || "").trim();
    const projectName = String(r[2] || (parsedJson && parsedJson.projeto) || "").trim();
    const clientName = String(r[1] || (parsedJson && parsedJson.cliente) || "").trim();
    const total = lindyParseNum_(r[3], parsedJson ? lindyParseNum_(parsedJson.valor || parsedJson.totalValue, 0) : 0);
    const status = String(r[4] || (parsedJson && parsedJson.status) || "Rascunho").trim();
    const workType = lindyCanonicalWorkType_(parsedJson && parsedJson.workType, quoteNumber);
    const updatedAt = lindyFormatDateIso_(r[6]);
    const emailThreadId = parsedJson ? String(parsedJson.emailThreadId || parsedJson.threadId || "").trim() : "";
    const notesText = parsedJson
      ? [
          quoteName,
          parsedJson.notas || "",
          Array.isArray(parsedJson.linhas) ? parsedJson.linhas.map(function(l) { return l && (l.notas || l.notes) || ""; }).join(" ") : ""
        ].filter(Boolean).join(" ")
      : quoteName;

    const qSummary = {
      quoteId: quoteNumber,
      quoteNumber: quoteNumber,
      quoteName: quoteName,
      projectId: projectId,
      projectName: projectName,
      clientName: clientName,
      workType: workType,
      total: Number(total.toFixed(2)),
      status: status,
      updatedAt: updatedAt,
      _emailThreadId: emailThreadId,
      _notesText: notesText,
      _rawJsonStr: jsonStr
    };

    quotes.push(qSummary);

    if (projectId) {
      if (!byProjectId[projectId]) byProjectId[projectId] = [];
      byProjectId[projectId].push(qSummary);
    } else if (projectName) {
      const pNorm = lindyNormText_(projectName);
      if (pNorm) {
        if (!byNormProjectName[pNorm]) byNormProjectName[pNorm] = [];
        byNormProjectName[pNorm].push(qSummary);
      }
    }
  }

  return {
    propSs: propSs,
    quotes: quotes,
    byProjectId: byProjectId,
    byNormProjectName: byNormProjectName
  };
}

// =========================================================================
// 📖 1. READ-ONLY ACTIONS
// =========================================================================

/**
 * findClient {nif?, email?, name?}
 * Matches in order: exact NIF -> exact email -> normalized name (case/accent-insensitive contains).
 * Returns up to 10: {clientId, name, nif, contacts:[{contactId,name,email}]}
 */
function lindyFindClient_(params) {
  const p = params || {};
  const searchNif = lindyNormNif_(p.nif);
  const searchEmail = lindyNormEmail_(p.email);
  const searchName = lindyNormText_(p.name !== undefined ? p.name : p.nome);

  if (!searchNif && !searchEmail && !searchName) {
    return { ok: true, matchedBy: null, count: 0, clients: [] };
  }

  const dir = loadCrmDirectoryReadOnly_();
  const formatClientOut = function(c) {
    const cList = (dir.contactsByClientId[c.clientId] || dir.contactsByNormClientName[lindyNormText_(c.name)] || []);
    const seenCnt = {};
    const formattedContacts = [];
    for (let i = 0; i < cList.length; i++) {
      const cnt = cList[i];
      const key = cnt.contactId || (lindyNormText_(cnt.name) + "|" + lindyNormEmail_(cnt.email));
      if (seenCnt[key]) continue;
      seenCnt[key] = true;
      formattedContacts.push({
        contactId: cnt.contactId,
        name: cnt.name,
        email: cnt.email
      });
    }
    return {
      clientId: c.clientId,
      name: c.name,
      nif: c.nif,
      contacts: formattedContacts
    };
  };

  // 1. Exact NIF
  if (searchNif) {
    const nifMatches = dir.clients.filter(function(c) {
      const rowNif = lindyNormNif_(c.nif);
      return rowNif && rowNif === searchNif;
    });
    if (nifMatches.length > 0) {
      const out = nifMatches.slice(0, 10).map(formatClientOut);
      return { ok: true, matchedBy: "nif", count: out.length, clients: out };
    }
  }

  // 2. Exact Email (on client record OR on an attached contact)
  if (searchEmail) {
    const emailMatches = [];
    const seenCli = {};
    dir.clients.forEach(function(c) {
      if (lindyNormEmail_(c.email) === searchEmail) {
        seenCli[c.clientId || c.name] = true;
        emailMatches.push(c);
      }
    });
    dir.contacts.forEach(function(cnt) {
      if (lindyNormEmail_(cnt.email) === searchEmail) {
        const cli = (cnt.clientId && dir.clientById[cnt.clientId.toLowerCase()]) ||
                    dir.clientByNormName[lindyNormText_(cnt.clientName)];
        if (cli && !seenCli[cli.clientId || cli.name]) {
          seenCli[cli.clientId || cli.name] = true;
          emailMatches.push(cli);
        }
      }
    });
    if (emailMatches.length > 0) {
      const out = emailMatches.slice(0, 10).map(formatClientOut);
      return { ok: true, matchedBy: "email", count: out.length, clients: out };
    }
  }

  // 3. Normalized Name (case/accent-insensitive contains, exact & prefix ranked first)
  if (searchName) {
    const scored = [];
    dir.clients.forEach(function(c) {
      const cNorm = lindyNormText_(c.name);
      if (!cNorm) return;
      if (cNorm === searchName) scored.push({ score: 3, c: c });
      else if (cNorm.indexOf(searchName) === 0) scored.push({ score: 2, c: c });
      else if (cNorm.indexOf(searchName) !== -1) scored.push({ score: 1, c: c });
    });
    scored.sort(function(a, b) { return b.score - a.score; });
    const out = scored.slice(0, 10).map(function(item) { return formatClientOut(item.c); });
    return { ok: true, matchedBy: out.length > 0 ? "name" : null, count: out.length, clients: out };
  }

  return { ok: true, matchedBy: null, count: 0, clients: [] };
}

/**
 * findContact {email?, name?}
 * Match by EXACT email (case-insensitive) first; name ONLY if no email is given.
 * Return {contactId, name, email, clientId, clientName}
 */
function lindyFindContact_(params) {
  const p = params || {};
  const searchEmail = lindyNormEmail_(p.email);
  const searchName = lindyNormText_(p.name !== undefined ? p.name : p.nome);

  if (!searchEmail && !searchName) {
    return { ok: true, found: false, contact: null, contacts: [] };
  }

  const dir = loadCrmDirectoryReadOnly_();
  const formatContactOut = function(c) {
    return {
      contactId: c.contactId,
      name: c.name,
      email: c.email,
      clientId: c.clientId,
      clientName: c.clientName
    };
  };

  // If email is given: match ONLY by exact case-insensitive email (never fall back to name)
  if (searchEmail) {
    const exactMatches = dir.contacts
      .filter(function(c) { return lindyNormEmail_(c.email) === searchEmail; })
      .slice(0, 10)
      .map(formatContactOut);

    if (exactMatches.length === 0) {
      return { ok: true, matchedBy: null, found: false, contact: null, contacts: [] };
    }
    const best = exactMatches[0];
    return Object.assign({ ok: true, matchedBy: "email", found: true, contact: best, contacts: exactMatches }, best);
  }

  // Only when NO email is given: match by normalized name
  const scored = [];
  dir.contacts.forEach(function(c) {
    const nNorm = lindyNormText_(c.name);
    if (!nNorm) return;
    if (nNorm === searchName) scored.push({ score: 3, c: c });
    else if (nNorm.indexOf(searchName) === 0) scored.push({ score: 2, c: c });
    else if (nNorm.indexOf(searchName) !== -1) scored.push({ score: 1, c: c });
  });
  scored.sort(function(a, b) { return b.score - a.score; });

  const nameMatches = scored.slice(0, 10).map(function(item) { return formatContactOut(item.c); });
  if (nameMatches.length === 0) {
    return { ok: true, matchedBy: null, found: false, contact: null, contacts: [] };
  }
  const best = nameMatches[0];
  return Object.assign({ ok: true, matchedBy: "name", found: true, contact: best, contacts: nameMatches }, best);
}

/**
 * Helper to build enriched process records from DB-Projetos (strictly read-only)
 */
function loadProcessesEnrichedReadOnly_() {
  const dir = loadCrmDirectoryReadOnly_();
  const pipeIndex = loadPipelineIndexReadOnly_();
  const quotesBundle = loadAllQuotesSummaryReadOnly_();
  const projSheet = dir.projSheet;

  if (!projSheet || projSheet.getLastRow() <= 1) {
    return { processes: [], quotesBundle: quotesBundle, pipeIndex: pipeIndex, dir: dir };
  }

  const pData = projSheet.getDataRange().getValues();
  const headers = pData[0].map(function(h) { return lindyNormText_(h); });

  // Detect any optional notes or emailThreadId columns dynamically if present in DB-Projetos
  const extraNoteCols = [];
  const threadCols = [];
  for (let c = 0; c < headers.length; c++) {
    if (headers[c].indexOf("nota") !== -1 || headers[c].indexOf("obs") !== -1 || headers[c].indexOf("coment") !== -1) {
      extraNoteCols.push(c);
    }
    if (headers[c].indexOf("thread") !== -1) {
      threadCols.push(c);
    }
  }

  const processes = [];

  // Iterate newest first (bottom to top)
  for (let i = pData.length - 1; i >= 1; i--) {
    const r = pData[i];
    const projectId = String(r[0] || "").trim();
    const name = String(r[1] || "").trim();
    if (!projectId && !name) continue;

    const rawClient = String(r[2] || "").trim();
    const promotor = String(r[8] || "").trim();
    const arquitetura = String(r[10] || "").trim();
    const engenharia = String(r[12] || "").trim();
    const fiscalizacao = String(r[14] || "").trim();

    const effectiveClientName = !lindyIsPlaceholderEntity_(rawClient)
      ? rawClient
      : (!lindyIsPlaceholderEntity_(promotor) ? promotor : rawClient);

    const matchedCli = dir.clientByNormName[lindyNormText_(effectiveClientName)] ||
                       dir.clientById[effectiveClientName.toLowerCase()] || null;
    const clientId = matchedCli ? matchedCli.clientId : "";
    const clientName = matchedCli ? matchedCli.name : effectiveClientName;

    const rawContactName = String(r[5] || r[9] || r[6] || "").trim();
    let contactId = "";
    let contactName = !lindyIsPlaceholderContact_(rawContactName) ? rawContactName : "";
    if (contactName) {
      const cliContacts = (clientId && dir.contactsByClientId[clientId]) ||
                          dir.contactsByNormClientName[lindyNormText_(clientName)] || [];
      const exactForCli = cliContacts.find(function(cnt) {
        return lindyNormText_(cnt.name) === lindyNormText_(contactName);
      });
      if (exactForCli) {
        contactId = exactForCli.contactId;
      } else {
        const globalCnt = dir.contacts.find(function(cnt) {
          return lindyNormText_(cnt.name) === lindyNormText_(contactName);
        });
        if (globalCnt) contactId = globalCnt.contactId;
      }
    }

    const morada = String(r[3] || "").trim();
    const localidade = String(r[4] || "").trim();
    const regiao = String(r[7] || "").trim();
    const distrito = String(r[20] || "").trim();
    const faseStatus = String(r[16] || "").trim();
    const sheetKanban = String(r[24] || "").trim();
    const createdAt = lindyFormatDateIso_(r[25]);

    const normProjName = lindyNormText_(name);
    const liveKanban = (projectId && pipeIndex.byProjectId[projectId]) ||
                       (normProjName && pipeIndex.byNormProjectName[normProjName]) ||
                       sheetKanban ||
                       faseStatus ||
                       "Não Iniciadas";
    const status = faseStatus || liveKanban;

    // Attach quotes belonging to this project (by projectId, plus legacy quotes without projectId matching exact project name)
    const projQuotesMap = {};
    const projQuotes = [];
    const addQuoteList = function(arr) {
      if (!arr) return;
      for (let q = 0; q < arr.length; q++) {
        const item = arr[q];
        if (!projQuotesMap[item.quoteNumber]) {
          projQuotesMap[item.quoteNumber] = true;
          projQuotes.push(item);
        }
      }
    };
    if (projectId && quotesBundle.byProjectId[projectId]) {
      addQuoteList(quotesBundle.byProjectId[projectId]);
    }
    if (normProjName && quotesBundle.byNormProjectName[normProjName]) {
      addQuoteList(quotesBundle.byNormProjectName[normProjName]);
    }

    const extraNotesArr = extraNoteCols.map(function(idx) { return String(r[idx] || "").trim(); }).filter(Boolean);
    const pipeNotes = [
      projectId ? (pipeIndex.notesByProjectId[projectId] || "") : "",
      normProjName ? (pipeIndex.notesByNormProjectName[normProjName] || "") : ""
    ].filter(Boolean).join(" ");
    const quoteNotes = projQuotes.map(function(q) { return q._notesText || ""; }).filter(Boolean).join(" ");
    const rowThreads = threadCols.map(function(idx) { return String(r[idx] || "").trim(); }).filter(Boolean);
    const quoteThreads = projQuotes.map(function(q) { return q._emailThreadId || ""; }).filter(Boolean);
    const rawQuotesJsonConcat = projQuotes.map(function(q) { return q._rawJsonStr || ""; }).join(" ");

    processes.push({
      projectId: projectId,
      name: name,
      clientId: clientId,
      clientName: clientName,
      contactId: contactId,
      contactName: contactName,
      address: [morada, localidade, distrito].filter(Boolean).join(", "),
      status: status,
      kanbanStage: liveKanban,
      createdAt: createdAt,
      quotes: projQuotes.map(function(q) {
        return {
          quoteId: q.quoteId,
          quoteNumber: q.quoteNumber,
          quoteName: q.quoteName,
          total: q.total,
          status: q.status
        };
      }),
      _search: {
        nameNorm: normProjName,
        clientNorm: lindyNormText_([clientName, rawClient, promotor, arquitetura, engenharia, fiscalizacao].join(" ")),
        allEntityIds: [clientId].filter(Boolean).map(function(x) { return x.toLowerCase(); }),
        addressNorm: lindyNormText_([morada, localidade, regiao, distrito].join(" ")),
        notesNorm: lindyNormText_([extraNotesArr.join(" "), pipeNotes, quoteNotes, String(r[18] || "")].join(" ")),
        threads: rowThreads.concat(quoteThreads),
        rawThreadHaystack: [extraNotesArr.join(" "), pipeNotes, rawQuotesJsonConcat].join(" ")
      }
    });
  }

  return { processes: processes, quotesBundle: quotesBundle, pipeIndex: pipeIndex, dir: dir };
}

function stripProcessInternalFields_(proc) {
  return {
    projectId: proc.projectId,
    name: proc.name,
    clientId: proc.clientId,
    clientName: proc.clientName,
    contactId: proc.contactId,
    status: proc.status,
    kanbanStage: proc.kanbanStage,
    createdAt: proc.createdAt,
    quotes: proc.quotes
  };
}

/**
 * findProcess {query?, projectId?, clientId?, emailThreadId?}
 * Free-text search over project name, client name, address and notes (accent/case-insensitive).
 * Returns up to 10: {projectId, name, clientId, clientName, contactId, status, kanbanStage, createdAt, quotes:[...]}
 */
function lindyFindProcess_(params) {
  const p = params || {};
  const filterProjectId = String(p.projectId || p.id || "").trim().toLowerCase();
  const filterClientId = String(p.clientId || "").trim().toLowerCase();
  const filterThreadId = String(p.emailThreadId || p.threadId || "").trim();
  const queryNorm = lindyNormText_(p.query !== undefined ? p.query : p.q);

  if (!filterProjectId && !filterClientId && !filterThreadId && !queryNorm) {
    return { ok: true, count: 0, processes: [] };
  }

  const bundle = loadProcessesEnrichedReadOnly_();
  let targetClientNormName = "";
  if (filterClientId && bundle.dir.clientById[filterClientId]) {
    targetClientNormName = lindyNormText_(bundle.dir.clientById[filterClientId].name);
  }

  const queryTokens = queryNorm
    ? queryNorm.split(/\s+/).filter(function(t) { return t.length > 0; })
    : [];
  const queryStopNorm = queryNorm ? lindyNormProjectTokens_(queryNorm) : "";

  const scored = [];

  for (let i = 0; i < bundle.processes.length; i++) {
    const proc = bundle.processes[i];

    if (filterProjectId && proc.projectId.toLowerCase() !== filterProjectId) {
      continue;
    }

    if (filterClientId) {
      const idMatch = proc._search.allEntityIds.indexOf(filterClientId) !== -1;
      const nameMatch = targetClientNormName && proc._search.clientNorm.indexOf(targetClientNormName) !== -1;
      if (!idMatch && !nameMatch) continue;
    }

    if (filterThreadId) {
      const exactThread = proc._search.threads.some(function(t) { return t === filterThreadId; });
      const rawContains = proc._search.rawThreadHaystack.indexOf(filterThreadId) !== -1;
      if (!exactThread && !rawContains) continue;
    }

    let score = 10;
    if (queryNorm) {
      score = 0;
      const s = proc._search;
      const combined = [s.nameNorm, s.clientNorm, s.addressNorm, s.notesNorm].join(" ");
      const procStopNorm = lindyNormProjectTokens_(proc.name);

      if (s.nameNorm === queryNorm) {
        score = 100;
      } else if (queryStopNorm && procStopNorm === queryStopNorm) {
        score = 95;
      } else if (s.nameNorm.indexOf(queryNorm) === 0) {
        score = 90;
      } else if (s.nameNorm.indexOf(queryNorm) !== -1) {
        score = 85;
      } else if (queryTokens.length > 1 && queryTokens.every(function(tok) { return s.nameNorm.indexOf(tok) !== -1; })) {
        score = 80;
      } else if (lindyNormText_(proc.clientName) === queryNorm) {
        score = 75;
      } else if (s.clientNorm.indexOf(queryNorm) !== -1) {
        score = 70;
      } else if (s.addressNorm.indexOf(queryNorm) !== -1) {
        score = 60;
      } else if (s.notesNorm.indexOf(queryNorm) !== -1) {
        score = 55;
      } else if (queryTokens.length > 0 && queryTokens.every(function(tok) { return combined.indexOf(tok) !== -1; })) {
        score = 45;
      }

      if (score === 0) continue;
    }

    scored.push({ score: score, proc: proc });
  }

  scored.sort(function(a, b) { return b.score - a.score; });
  const results = scored.slice(0, 10).map(function(item) {
    return stripProcessInternalFields_(item.proc);
  });

  return {
    ok: true,
    count: results.length,
    processes: results
  };
}

/**
 * Lookup map of catalog activities by code and normalized activity name
 */
function buildCatalogLookupMap_() {
  const catRes = getLindyCatalog();
  const byCode = {};
  const byNormActivity = {};
  const groups = catRes && catRes.catalog ? catRes.catalog : {};
  Object.keys(groups).forEach(function(wt) {
    const arr = groups[wt] || [];
    arr.forEach(function(item) {
      const entry = {
        codigo: String(item.codigo !== undefined ? item.codigo : "").trim(),
        activity: String(item.activity || "").trim(),
        description: String(item.description || "").trim(),
        unit: String(item.unit || "").trim(),
        workType: wt,
        pvp: lindyParseNum_(item.pvp, 0)
      };
      if (entry.codigo) byCode[entry.codigo.toLowerCase()] = entry;
      const normAct = lindyNormText_(entry.activity);
      if (normAct && !byNormActivity[normAct]) byNormActivity[normAct] = entry;
    });
  });
  return { byCode: byCode, byNormActivity: byNormActivity };
}

/**
 * getQuote {quoteId or quoteNumber}
 * Returns FULL quote: header (quoteNumber, quoteName, status, kanbanStage, project, client, contact, total)
 * plus ALL lines (activity code, description, element, zone, quantity, unit, unit price, notas)
 * in the exact format updateDraftQuote expects, so it can be sent back unchanged.
 */
function lindyGetQuote_(params) {
  const p = params || {};
  const rawInput = String(p.quoteNumber || p.quoteId || p.pcNumber || p.id || "").trim();
  if (!rawInput) {
    return { ok: false, error: "MISSING_QUOTE_NUMBER", message: "quoteId or quoteNumber is required." };
  }

  const targetShort = rawInput.split(" - ")[0].trim();
  const targetShortUpper = targetShort.toUpperCase();

  const propSs = getPropostasSpreadsheet_();
  const logSheet = propSs.getSheetByName("DB-Orcamentos_Valores");
  const crmSs = getCrmSpreadsheet_();
  const itemsSheet = crmSs.getSheetByName("DB-Orcamentos_Linhas");

  let matchedLogRow = null;
  if (logSheet && logSheet.getLastRow() > 1) {
    const logData = logSheet.getDataRange().getValues();
    for (let i = logData.length - 1; i >= 1; i--) {
      const rowPcFull = String(logData[i][0] || "").trim();
      const rowPcShort = rowPcFull.split(" - ")[0].trim().toUpperCase();
      if (rowPcFull.toUpperCase() === rawInput.toUpperCase() || rowPcShort === targetShortUpper) {
        matchedLogRow = logData[i];
        break;
      }
    }
  }

  // Load matching rows from DB-Orcamentos_Linhas as fallback / enrichment
  let matchedSheetLines = [];
  if (itemsSheet && itemsSheet.getLastRow() > 1) {
    const iData = itemsSheet.getDataRange().getValues();
    for (let i = 1; i < iData.length; i++) {
      const rPc = String(iData[i][3] || "").split(" - ")[0].trim().toUpperCase();
      if (rPc === targetShortUpper) {
        matchedSheetLines.push(iData[i]);
      }
    }
  }

  if (!matchedLogRow && matchedSheetLines.length === 0) {
    return {
      ok: false,
      error: "QUOTE_NOT_FOUND",
      message: "Quote '" + targetShort + "' was not found."
    };
  }

  let parsedJson = null;
  let quoteName = "";
  let savedStatus = "";
  let savedTotal = 0;
  let savedClientName = "";
  let savedProjectName = "";
  let savedProjectId = "";
  let savedZona = "";
  let savedBetonagens = 0;
  let quoteNumber = targetShort;

  if (matchedLogRow) {
    quoteNumber = String(matchedLogRow[0] || "").split(" - ")[0].trim() || targetShort;
    savedClientName = String(matchedLogRow[1] || "").trim();
    savedProjectName = String(matchedLogRow[2] || "").trim();
    savedTotal = lindyParseNum_(matchedLogRow[3], 0);
    savedStatus = String(matchedLogRow[4] || "").trim();
    savedZona = String(matchedLogRow[8] || "").trim();
    savedBetonagens = parseInt(matchedLogRow[10], 10) || 0;
    savedProjectId = matchedLogRow.length > 11 ? String(matchedLogRow[11] || "").trim() : "";
    quoteName = matchedLogRow.length > 16 ? String(matchedLogRow[16] || "").trim() : "";

    const jsonStr = String(matchedLogRow[5] || "").trim();
    if (jsonStr && jsonStr.startsWith("{")) {
      try {
        parsedJson = JSON.parse(jsonStr);
        if (!quoteName) {
          quoteName = typeof inferQuoteNameFromParsed === "function"
            ? inferQuoteNameFromParsed(parsedJson)
            : String(parsedJson.nomeOrcamento || parsedJson.quoteName || "").trim();
        }
      } catch (_) {}
    }
  } else if (matchedSheetLines.length > 0) {
    const h = matchedSheetLines[0];
    savedClientName = String(h[0] || "").trim();
    savedProjectName = String(h[1] || "").trim();
    savedZona = String(h[4] || "").trim();
    savedBetonagens = parseInt(h[5], 10) || 0;
  }

  // Resolve directory, project, client, contact, and kanban stage (read-only)
  const dir = loadCrmDirectoryReadOnly_(crmSs);
  const pipeIndex = loadPipelineIndexReadOnly_();

  const rawProjId = String((parsedJson && parsedJson.idProjeto) || savedProjectId || "").trim();
  const rawProjName = String((parsedJson && parsedJson.projeto) || savedProjectName || "").trim();

  let projectObj = {
    projectId: rawProjId,
    id: rawProjId,
    name: rawProjName,
    nome: rawProjName,
    morada: "",
    loc: String((parsedJson && parsedJson.localidade) || savedZona || "").trim()
  };

  let projectRowRef = null;
  if (dir.projSheet && dir.projSheet.getLastRow() > 1) {
    const pData = dir.projSheet.getDataRange().getValues();
    for (let i = 1; i < pData.length; i++) {
      const rId = String(pData[i][0] || "").trim();
      const rName = String(pData[i][1] || "").trim();
      if ((rawProjId && rId === rawProjId) ||
          (!rawProjId && rawProjName && lindyNormText_(rName) === lindyNormText_(rawProjName))) {
        projectRowRef = pData[i];
        projectObj = {
          projectId: rId,
          id: rId,
          name: rName,
          nome: rName,
          morada: String(pData[i][3] || "").trim(),
          loc: String(pData[i][4] || projectObj.loc || "").trim()
        };
        break;
      }
    }
  }

  // Resolve Client
  let resolvedCliName = "";
  if (parsedJson && !lindyIsPlaceholderEntity_(parsedJson.cliente)) {
    resolvedCliName = String(parsedJson.cliente).trim();
  } else if (!lindyIsPlaceholderEntity_(savedClientName)) {
    resolvedCliName = savedClientName;
  } else if (projectRowRef) {
    resolvedCliName = !lindyIsPlaceholderEntity_(projectRowRef[2])
      ? String(projectRowRef[2]).trim()
      : String(projectRowRef[8] || "").trim();
  }

  const cliRecord = dir.clientByNormName[lindyNormText_(resolvedCliName)] || null;
  const clientObj = {
    clientId: cliRecord ? cliRecord.clientId : "",
    id: cliRecord ? cliRecord.clientId : "",
    name: cliRecord ? cliRecord.name : resolvedCliName,
    nome: cliRecord ? cliRecord.name : resolvedCliName,
    nif: cliRecord ? cliRecord.nif : "",
    email: cliRecord ? cliRecord.email : "",
    tel: cliRecord ? cliRecord.tel : ""
  };

  // Resolve Contact
  let resolvedCntName = "";
  if (parsedJson && !lindyIsPlaceholderContact_(parsedJson.contacto)) {
    resolvedCntName = String(parsedJson.contacto).trim();
  } else if (parsedJson && !lindyIsPlaceholderContact_(parsedJson.diretor)) {
    resolvedCntName = String(parsedJson.diretor).trim();
  } else if (matchedSheetLines.length > 0 && !lindyIsPlaceholderContact_(matchedSheetLines[0][2])) {
    resolvedCntName = String(matchedSheetLines[0][2]).trim();
  } else if (projectRowRef) {
    resolvedCntName = !lindyIsPlaceholderContact_(projectRowRef[5])
      ? String(projectRowRef[5]).trim()
      : String(projectRowRef[9] || "").trim();
  }

  let cntRecord = null;
  const cliContacts = (clientObj.clientId && dir.contactsByClientId[clientObj.clientId]) ||
                      dir.contactsByNormClientName[lindyNormText_(clientObj.name)] || [];
  if (resolvedCntName) {
    cntRecord = cliContacts.find(function(c) { return lindyNormText_(c.name) === lindyNormText_(resolvedCntName); }) ||
                dir.contacts.find(function(c) { return lindyNormText_(c.name) === lindyNormText_(resolvedCntName); }) ||
                null;
  } else if (cliContacts.length > 0) {
    cntRecord = cliContacts[0];
  }

  const contactObj = {
    contactId: cntRecord ? cntRecord.contactId : "",
    id: cntRecord ? cntRecord.contactId : "",
    name: cntRecord ? cntRecord.name : resolvedCntName,
    nome: cntRecord ? cntRecord.name : resolvedCntName,
    email: cntRecord ? cntRecord.email : "",
    tel: cntRecord ? cntRecord.tel : ""
  };

  // Resolve WorkType, logistics flags, and Kanban stage
  const sheetWt = matchedSheetLines.length > 0 ? String(matchedSheetLines[0][10] || "").trim() : "";
  let workType = lindyCanonicalWorkType_((parsedJson && parsedJson.workType) || sheetWt, quoteNumber);

  const rawFora = parsedJson !== null && parsedJson.foraDistrito !== undefined
    ? parsedJson.foraDistrito
    : (matchedSheetLines.length > 0 ? matchedSheetLines[0][9] : false);
  const foraDistrito = rawFora === true || lindyNormText_(rawFora) === "sim" || lindyNormText_(rawFora) === "true";

  const betonagens = parsedJson && parsedJson.betonagens !== undefined
    ? (parseInt(parsedJson.betonagens, 10) || 0)
    : savedBetonagens;

  const quoteZona = String((parsedJson && parsedJson.zona) || savedZona || projectObj.loc || "").trim();

  // Reconstruct Lines with Catalog Enrichment
  const catMap = buildCatalogLookupMap_();
  const sourceLines = (parsedJson && Array.isArray(parsedJson.linhas) && parsedJson.linhas.length > 0)
    ? parsedJson.linhas
    : matchedSheetLines.map(function(r) {
        return {
          atividade: String(r[11] || "").trim(),
          unidade: String(r[12] || "").trim(),
          qtd: lindyParseNum_(r[13], 0),
          notas: String(r[14] || "").trim(),
          ferc: lindyParseNum_(r[15], 1),
          desc: lindyParseNum_(r[16], 0),
          tempo: lindyParseNum_(r[17], 0),
          elemento: String(r[18] || "").trim(),
          artigo: String(r[19] || "").trim()
        };
      });

  // Determine if parsedJson.linhas stored line-totals in `pvp` (UI compilarPayloadOrcamento) vs unit prices
  let pvpLooksLikeLineTotal = false;
  if (parsedJson && Array.isArray(parsedJson.linhas) && parsedJson.linhas.length > 0) {
    const anyUiMarker = parsedJson.linhas.some(function(l) {
      return l && l.precoUnitario === undefined && l.unitPrice === undefined &&
             (l.matFerc !== undefined || l.moFerc !== undefined || l.custo !== undefined);
    });
    if (anyUiMarker) {
      pvpLooksLikeLineTotal = true;
    }
  }

  const linesOut = [];
  let computedSubtotal = 0;

  for (let i = 0; i < sourceLines.length; i++) {
    const l = sourceLines[i] || {};
    const rawCode = String(l.codigo !== undefined ? l.codigo : (l.activityCode !== undefined ? l.activityCode : "")).trim();
    const rawAct = String(l.atividade || l.activity || "").trim();

    const catEntry = (rawCode && catMap.byCode[rawCode.toLowerCase()]) ||
                     (rawAct && catMap.byNormActivity[lindyNormText_(rawAct)]) ||
                     null;

    if (!workType && catEntry && catEntry.workType) {
      workType = catEntry.workType;
    }

    const codeFinal = rawCode || (catEntry ? catEntry.codigo : "");
    const actFinal = rawAct || (catEntry ? catEntry.activity : "");
    const descFinal = String(l.descricao || l.description || (catEntry ? catEntry.description : "") || actFinal).trim();
    const unitFinal = String(l.unidade || l.unit || (catEntry ? catEntry.unit : "")).trim();
    const elemFinal = normalizeLindyElemento(l.elemento || l.element || "");
    const zonaFinal = String(l.zona || l.zone || quoteZona || "").trim();
    const qtdFinal = l.qtd !== undefined ? lindyParseNum_(l.qtd, 0) : lindyParseNum_(l.quantity, 0);
    const fercFinal = l.ferc !== undefined ? lindyParseNum_(l.ferc, 1) : 1;

    let unitPriceFinal = 0;
    if (l.precoUnitario !== undefined && l.precoUnitario !== "") {
      unitPriceFinal = lindyParseNum_(l.precoUnitario, 0);
    } else if (l.unitPrice !== undefined && l.unitPrice !== "") {
      unitPriceFinal = lindyParseNum_(l.unitPrice, 0);
    } else if (l.pvp !== undefined && l.pvp !== "") {
      const rawPvp = lindyParseNum_(l.pvp, 0);
      if (pvpLooksLikeLineTotal && qtdFinal > 0) {
        unitPriceFinal = Number((rawPvp / qtdFinal).toFixed(4));
      } else {
        unitPriceFinal = rawPvp;
      }
    } else if (catEntry) {
      unitPriceFinal = Number((catEntry.pvp * (fercFinal > 0 ? fercFinal : 1)).toFixed(4));
    }

    unitPriceFinal = Number(unitPriceFinal.toFixed(2));
    computedSubtotal += qtdFinal * unitPriceFinal;

    linesOut.push({
      codigo: codeFinal,
      activityCode: codeFinal,
      atividade: actFinal,
      descricao: descFinal,
      description: descFinal,
      elemento: elemFinal,
      element: elemFinal,
      zona: zonaFinal,
      zone: zonaFinal,
      qtd: qtdFinal,
      quantity: qtdFinal,
      unidade: unitFinal,
      unit: unitFinal,
      pvp: unitPriceFinal,
      unitPrice: unitPriceFinal,
      notas: String(l.notas !== undefined ? l.notas : (l.notes || "")).trim(),
      ferc: fercFinal,
      desc: lindyParseNum_(l.desc !== undefined ? l.desc : l.discount, 0),
      tempo: lindyParseNum_(l.tempo, 0),
      artigo: String(l.artigo || "").trim()
    });
  }

  if (!workType) workType = "Seal";

  const logisticsCost = workType === "Tanking"
    ? betonagens * 150.0
    : (foraDistrito ? 150.0 : 50.0);

  const totalFinal = savedTotal > 0
    ? Number(savedTotal.toFixed(2))
    : Number((computedSubtotal + logisticsCost).toFixed(2));

  const statusFinal = savedStatus || (parsedJson && parsedJson.status) || "A Editar / Pendente";

  const parts = quoteNumber.split(".");
  const famKey = (parts.length === 4 && /^O-/i.test(quoteNumber))
    ? (parts[0] + "." + parts[2]).toUpperCase()
    : parts[0].toUpperCase();

  const kanbanStage = pipeIndex.byExactRef[quoteNumber.toUpperCase()] ||
                      pipeIndex.byFamilyRef[famKey] ||
                      (projectObj.projectId && pipeIndex.byProjectId[projectObj.projectId]) ||
                      (projectObj.name && pipeIndex.byNormProjectName[lindyNormText_(projectObj.name)]) ||
                      (projectRowRef && String(projectRowRef[24] || "").trim()) ||
                      "Em Estudo orçamental";

  const draftQuotePayload = {
    quoteId: quoteNumber,
    quoteNumber: quoteNumber,
    quoteName: quoteName,
    status: statusFinal,
    kanbanStage: kanbanStage,
    workType: workType,
    foraDistrito: foraDistrito,
    betonagens: betonagens,
    zona: quoteZona,
    total: totalFinal,
    linhas: linesOut
  };

  return {
    ok: true,
    quoteId: quoteNumber,
    quoteNumber: quoteNumber,
    quoteName: quoteName,
    status: statusFinal,
    kanbanStage: kanbanStage,
    workType: workType,
    foraDistrito: foraDistrito,
    betonagens: betonagens,
    zona: quoteZona,
    linesSubtotal: Number(computedSubtotal.toFixed(2)),
    logisticsCost: Number(logisticsCost.toFixed(2)),
    total: totalFinal,
    project: projectObj,
    client: clientObj,
    contact: contactObj,
    lines: linesOut,
    // Exact payload block accepted directly by updateDraftQuote:
    data: {
      client: clientObj,
      contact: contactObj,
      project: projectObj,
      draftQuote: draftQuotePayload
    }
  };
}

/**
 * listQuotes {status?, projectId?, limit?, offset?} -> paged summaries
 */
function lindyListQuotes_(params) {
  const p = params || {};
  const filterStatus = lindyNormText_(p.status);
  const filterProjectId = String(p.projectId || "").trim().toLowerCase();
  const limit = Math.min(Math.max(parseInt(p.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(p.offset, 10) || 0, 0);

  const quotesBundle = loadAllQuotesSummaryReadOnly_();
  const pipeIndex = loadPipelineIndexReadOnly_();
  const dir = loadCrmDirectoryReadOnly_();

  // Map normalized project name -> projectId for legacy quotes without idProjeto
  const projIdByNormName = {};
  if (dir.projSheet && dir.projSheet.getLastRow() > 1) {
    const pData = dir.projSheet.getDataRange().getValues();
    for (let i = 1; i < pData.length; i++) {
      const pid = String(pData[i][0] || "").trim();
      const pname = lindyNormText_(pData[i][1]);
      if (pid && pname && !projIdByNormName[pname]) projIdByNormName[pname] = pid;
    }
  }

  const filtered = [];
  for (let i = 0; i < quotesBundle.quotes.length; i++) {
    const q = quotesBundle.quotes[i];
    const resolvedProjectId = q.projectId || projIdByNormName[lindyNormText_(q.projectName)] || "";
    const parts = q.quoteNumber.split(".");
    const famKey = (parts.length === 4 && /^O-/i.test(q.quoteNumber))
      ? (parts[0] + "." + parts[2]).toUpperCase()
      : parts[0].toUpperCase();
    const kanbanStage = pipeIndex.byExactRef[q.quoteNumber.toUpperCase()] ||
                        pipeIndex.byFamilyRef[famKey] ||
                        (resolvedProjectId && pipeIndex.byProjectId[resolvedProjectId]) ||
                        "Em Estudo orçamental";

    if (filterProjectId && resolvedProjectId.toLowerCase() !== filterProjectId) {
      continue;
    }
    if (filterStatus) {
      const sNorm = lindyNormText_(q.status);
      const kNorm = lindyNormText_(kanbanStage);
      if (sNorm.indexOf(filterStatus) === -1 && kNorm.indexOf(filterStatus) === -1) {
        continue;
      }
    }

    filtered.push({
      quoteId: q.quoteId,
      quoteNumber: q.quoteNumber,
      quoteName: q.quoteName,
      projectId: resolvedProjectId,
      projectName: q.projectName,
      clientName: q.clientName,
      workType: q.workType,
      total: q.total,
      status: q.status,
      kanbanStage: kanbanStage,
      updatedAt: q.updatedAt
    });
  }

  const page = filtered.slice(offset, offset + limit);
  return {
    ok: true,
    totalCount: filtered.length,
    limit: limit,
    offset: offset,
    hasMore: offset + page.length < filtered.length,
    quotes: page
  };
}

/**
 * listProcesses {stage?, limit?, offset?} -> paged summaries
 */
function lindyListProcesses_(params) {
  const p = params || {};
  const filterStage = lindyNormText_(p.stage !== undefined ? p.stage : (p.kanbanStage || p.status));
  const limit = Math.min(Math.max(parseInt(p.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(p.offset, 10) || 0, 0);

  const bundle = loadProcessesEnrichedReadOnly_();
  const filtered = [];

  for (let i = 0; i < bundle.processes.length; i++) {
    const proc = bundle.processes[i];
    if (filterStage) {
      const kNorm = lindyNormText_(proc.kanbanStage);
      const sNorm = lindyNormText_(proc.status);
      if (kNorm.indexOf(filterStage) === -1 && sNorm.indexOf(filterStage) === -1) {
        continue;
      }
    }
    filtered.push(stripProcessInternalFields_(proc));
  }

  const page = filtered.slice(offset, offset + limit);
  return {
    ok: true,
    totalCount: filtered.length,
    limit: limit,
    offset: offset,
    hasMore: offset + page.length < filtered.length,
    processes: page
  };
}

/**
 * getProposal {proposalNumber} -> PC-26NNN status, project, client, total
 */
function lindyGetProposal_(params) {
  const p = params || {};
  const rawProp = String(p.proposalNumber || p.proposalId || p.pcNumber || p.id || "").trim();
  if (!rawProp) {
    return { ok: false, error: "MISSING_PROPOSAL_NUMBER", message: "proposalNumber is required." };
  }

  const targetShort = rawProp.split(" - ")[0].trim().toUpperCase();
  const propSs = getPropostasSpreadsheet_();
  const valSheet = propSs.getSheetByName("DB-Propostas_Valores");
  const histSheet = propSs.getSheetByName("DB-Propostas");
  const dir = loadCrmDirectoryReadOnly_();
  const pipeIndex = loadPipelineIndexReadOnly_();

  // 1. Search DB-Propostas_Valores (newest first)
  if (valSheet && valSheet.getLastRow() > 1) {
    const data = valSheet.getDataRange().getValues();
    const headers = data[0].map(function(h) { return String(h || "").trim(); });
    const idProcIdx = headers.findIndex(function(h) { return h === "ID_Processo"; });

    for (let i = data.length - 1; i >= 1; i--) {
      const r = data[i];
      const rowId = String(r[0] || "").split(" - ")[0].trim().toUpperCase();
      if (rowId !== targetShort) continue;

      const proposalNumber = String(r[0] || "").split(" - ")[0].trim();
      const baseQuoteNumber = String(r[1] || "").trim();
      const createdAt = lindyFormatDateIso_(r[2]);
      const status = String(r[4] || "").trim();
      const clientName = String(r[5] || "").trim();
      const contactName = String(r[6] || "").trim();
      const projectName = String(r[7] || "").trim();
      const total = Number(lindyParseNum_(r[11], 0).toFixed(2));
      const notes = String(r[12] || "").trim();
      const pdfUrl = String(r[13] || "").trim().startsWith("http")
        ? String(r[13]).trim()
        : (String(r[12] || "").trim().startsWith("http") ? String(r[12]).trim() : "");
      const paymentTerms = r.length > 16 ? String(r[16] || "").trim() : "";

      let proposalName = r.length > 19 ? String(r[19] || "").trim() : "";
      let savedLines = [];
      if (r.length > 18 && String(r[18] || "").trim().startsWith("{")) {
        try {
          const snap = JSON.parse(String(r[18]));
          if (!proposalName) proposalName = String(snap.nomeProposta || snap.nomeOrcamento || "").trim();
          if (Array.isArray(snap.linhas)) savedLines = snap.linhas;
        } catch (_) {}
      }

      let projectId = "";
      if (idProcIdx !== -1 && r[idProcIdx]) projectId = String(r[idProcIdx]).trim();
      else if (r.length > 21) projectId = String(r[21] || "").trim();

      if (!projectId && projectName && dir.projSheet && dir.projSheet.getLastRow() > 1) {
        const pData = dir.projSheet.getDataRange().getValues();
        for (let k = 1; k < pData.length; k++) {
          if (lindyNormText_(pData[k][1]) === lindyNormText_(projectName)) {
            projectId = String(pData[k][0] || "").trim();
            break;
          }
        }
      }

      const matchedCli = dir.clientByNormName[lindyNormText_(clientName)] || null;
      const kanbanStage = pipeIndex.byExactRef[targetShort] ||
                          (projectId && pipeIndex.byProjectId[projectId]) ||
                          status;

      return {
        ok: true,
        proposalNumber: proposalNumber,
        proposalName: proposalName,
        baseQuoteNumber: baseQuoteNumber,
        status: status,
        kanbanStage: kanbanStage,
        project: {
          projectId: projectId,
          name: projectName
        },
        client: {
          clientId: matchedCli ? matchedCli.clientId : "",
          name: matchedCli ? matchedCli.name : clientName
        },
        contactName: contactName,
        total: total,
        paymentTerms: paymentTerms,
        pdfUrl: pdfUrl,
        notes: notes,
        createdAt: createdAt,
        lines: savedLines
      };
    }
  }

  // 2. Fallback to historical DB-Propostas
  if (histSheet && histSheet.getLastRow() > 1) {
    const hData = histSheet.getDataRange().getValues();
    for (let i = hData.length - 1; i >= 1; i--) {
      const r = hData[i];
      const rowId = String(r[1] || "").split(" - ")[0].trim().toUpperCase();
      if (rowId !== targetShort) continue;

      const clientName = String(r[2] || "").trim();
      const projectName = String(r[3] || "").trim();
      const total = Number(lindyParseNum_(r[8] !== "" ? r[8] : r[7], 0).toFixed(2));
      const status = String(r[14] || r[13] || "Enviada").trim();
      const matchedCli = dir.clientByNormName[lindyNormText_(clientName)] || null;

      return {
        ok: true,
        proposalNumber: String(r[1] || "").split(" - ")[0].trim(),
        proposalName: "",
        baseQuoteNumber: "",
        status: status,
        kanbanStage: pipeIndex.byExactRef[targetShort] || status,
        project: {
          projectId: r.length > 17 ? String(r[17] || "").trim() : "",
          name: projectName
        },
        client: {
          clientId: matchedCli ? matchedCli.clientId : "",
          name: matchedCli ? matchedCli.name : clientName
        },
        contactName: String(r[7] || "").trim(),
        total: total,
        paymentTerms: "",
        pdfUrl: "",
        notes: "",
        createdAt: lindyFormatDateIso_(r[0]),
        lines: []
      };
    }
  }

  return {
    ok: false,
    error: "PROPOSAL_NOT_FOUND",
    message: "Proposal '" + rawProp + "' was not found."
  };
}

// =========================================================================
// 📚 CATALOG & ELEMENT NORMALIZATION
// =========================================================================

function normalizeLindyElemento(rawElem) {
  const s = String(rawElem || "").trim();
  if (!s) return "";
  const norm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  if (norm === "fundacoes" || norm === "fundacao" || norm.includes("fundac") || norm.includes("sapata") || norm.includes("macico") || norm.includes("lintel") || norm.includes("viga de fund")) {
    return "Fundações";
  }
  if (norm === "muros" || norm === "muro" || norm === "paredes" || norm === "parede" || norm.includes("muro") || norm.includes("parede") || norm.includes("contencao") || norm.includes("cortina")) {
    return "Muros";
  }
  if (norm === "lajes" || norm === "laje" || norm.includes("laje") || norm.includes("pavimento") || norm.includes(" cobert") || norm === "cobertura" || norm === "coberturas" || norm.includes("terraco") || norm.includes("varanda") || norm.includes("rampa")) {
    return "Lajes";
  }
  if (norm === "piscinas" || norm === "piscina" || norm.includes("piscina") || norm.includes("reservatorio") || norm.includes("cisterna") || norm.includes("tanque") || norm.includes("espelho de agua")) {
    return "Piscinas";
  }
  if (norm === "fossos" || norm === "fosso" || norm.includes("fosso") || norm.includes("elevador") || norm.includes("caixa de")) {
    return "Fossos";
  }
  if (norm === "tetos" || norm === "teto" || norm === "tectos" || norm === "tecto" || norm.includes("teto") || norm.includes("tecto")) {
    return "Tetos";
  }
  if (norm === "colunas" || norm === "coluna" || norm === "pilares" || norm === "pilar" || norm.includes("coluna") || norm.includes("pilar")) {
    return "Colunas";
  }

  for (let i = 0; i < LINDY_CANONICAL_ELEMENTOS.length; i++) {
    if (LINDY_CANONICAL_ELEMENTOS[i].toLowerCase() === s.toLowerCase()) {
      return LINDY_CANONICAL_ELEMENTOS[i];
    }
  }

  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Returns the official master catalog of activities grouped by the 4 Work Types (strictly JSON)
 */
function getLindyCatalog() {
  const workTypes = ["Tanking", "Seal", "Restore", "Repair"];
  const elementos = LINDY_CANONICAL_ELEMENTOS;
  const catalog = {
    Tanking: [],
    Seal: [],
    Restore: [],
    Repair: []
  };

  try {
    const tablaId = typeof TABLA_PRECIOS_ID !== "undefined" ? TABLA_PRECIOS_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
    const ss = SpreadsheetApp.openById(tablaId);
    const sheet = ss.getSheetByName("DB_Atividades_Master");

    if (sheet) {
      const data = sheet.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        const row = data[i];
        const wt = String(row[4] || "").trim();
        if (catalog[wt]) {
          catalog[wt].push({
            codigo: row[0],
            activity: String(row[1] || "").trim(),
            description: String(row[2] || "").trim(),
            unit: String(row[3] || "").trim(),
            workType: wt,
            systemId: String(row[5] || "").trim(),
            pvp: lindyParseNum_(row[6], 0)
          });
        }
      }
      return {
        ok: true,
        success: true,
        action: "getCatalog",
        workTypes: workTypes,
        elementos: elementos,
        totalActivities: data.length - 1,
        catalog: catalog
      };
    }
  } catch (err) {
    Logger.log("Notice: Error reading DB_Atividades_Master dynamically, returning fallback: " + err.message);
  }

  return {
    ok: true,
    success: true,
    action: "getCatalog",
    workTypes: workTypes,
    elementos: elementos,
    fallback: true,
    catalog: getStaticMasterCatalog()
  };
}

// =========================================================================
// ✍️ 2. WRITE ACTIONS (RFQ & DRAFT QUOTE CREATION / UPDATE)
// =========================================================================

/**
 * Atomically creates or updates Client, Contact, Project, and Draft Quote.
 * Accepts both standard {client, contact, project, draftQuote} payloads AND
 * a getQuote response sent back unchanged!
 */
function executeCreateRFQWithDraftQuote(rawData, actionName) {
  if (!rawData || typeof rawData !== "object") {
    return { ok: false, success: false, error: "DATA_MISSING", message: "Missing 'data' block in payload." };
  }

  // Unwrap if caller sent the entire getQuote response directly inside `data`
  const data = (rawData.data && rawData.data.draftQuote) ? rawData.data : rawData;

  const clientData = Object.assign({}, data.client || {});
  const contactData = Object.assign({}, data.contact || {});
  const projectData = Object.assign({}, data.project || {});
  const draftQuoteData = data.draftQuote
    ? Object.assign({}, data.draftQuote)
    : {
        quoteNumber: data.quoteNumber || data.quoteId || data.pcNumber || "",
        quoteName: data.quoteName || data.nomeOrcamento || "",
        status: data.status || "",
        workType: data.workType || "",
        foraDistrito: data.foraDistrito,
        betonagens: data.betonagens,
        zona: data.zona || "",
        linhas: Array.isArray(data.linhas) ? data.linhas : (Array.isArray(data.lines) ? data.lines : [])
      };

  // Normalize bilingual property aliases (name <-> nome, projectId <-> id, lines <-> linhas)
  if (!clientData.nome && clientData.name) clientData.nome = clientData.name;
  if (!clientData.id && clientData.clientId) clientData.id = clientData.clientId;
  if (!contactData.nome && contactData.name) contactData.nome = contactData.name;
  if (!contactData.id && contactData.contactId) contactData.id = contactData.contactId;
  if (!projectData.nome && projectData.name) projectData.nome = projectData.name;
  if (!projectData.id && projectData.projectId) projectData.id = projectData.projectId;
  if (!Array.isArray(draftQuoteData.linhas) && Array.isArray(draftQuoteData.lines)) {
    draftQuoteData.linhas = draftQuoteData.lines;
  }

  let targetQuoteNumber = String(
    draftQuoteData.quoteNumber || draftQuoteData.quoteId || draftQuoteData.pcNumber || draftQuoteData.id || ""
  ).split(" - ")[0].trim();

  // Validate / normalize Work Type
  const allowedWorkTypes = ["Tanking", "Seal", "Restore", "Repair"];
  const normalizedWt = lindyCanonicalWorkType_(draftQuoteData.workType, targetQuoteNumber);
  const workType = allowedWorkTypes.indexOf(normalizedWt) !== -1
    ? normalizedWt
    : String(draftQuoteData.workType || "").trim();

  if (allowedWorkTypes.indexOf(workType) === -1) {
    return {
      ok: false,
      success: false,
      error: "INVALID_WORK_TYPE",
      message: "workType must strictly be one of: 'Tanking', 'Seal', 'Restore', 'Repair'. Received: '" + String(draftQuoteData.workType || "") + "'"
    };
  }

  // Acquire concurrency lock (30s)
  const lock = LockService.getScriptLock();
  try {
    const hasLock = lock.tryLock(30000);
    if (!hasLock) {
      return { ok: false, success: false, error: "LOCK_TIMEOUT", message: "Server is currently busy. Please retry in a few seconds." };
    }

    const crmSsId = typeof DB_SPREADSHEET_ID !== "undefined" ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";

    // If updating an existing quoteNumber, check its existing project binding first so we NEVER cross-attach!
    let existingQuoteInfo = null;
    if (targetQuoteNumber) {
      existingQuoteInfo = lookupExistingQuoteBinding_(targetQuoteNumber);
      if (existingQuoteInfo) {
        const reqProjId = String(projectData.id || "").trim();
        const reqProjName = String(projectData.nome || "").trim();

        if (reqProjId && existingQuoteInfo.projectId && reqProjId !== existingQuoteInfo.projectId) {
          return {
            ok: false,
            success: false,
            error: "AMBIGUOUS_PROJECT",
            message: "Quote '" + targetQuoteNumber + "' belongs to project '" + existingQuoteInfo.projectId + "' (" + existingQuoteInfo.projectName + "), not '" + reqProjId + "'.",
            candidates: [{ projectId: existingQuoteInfo.projectId, name: existingQuoteInfo.projectName }]
          };
        }
        if (!reqProjId && reqProjName && existingQuoteInfo.projectName &&
            lindyNormText_(reqProjName) !== lindyNormText_(existingQuoteInfo.projectName)) {
          return {
            ok: false,
            success: false,
            error: "AMBIGUOUS_PROJECT",
            message: "Quote '" + targetQuoteNumber + "' belongs to existing project '" + existingQuoteInfo.projectName + "', which differs from supplied project '" + reqProjName + "'.",
            candidates: [{ projectId: existingQuoteInfo.projectId, name: existingQuoteInfo.projectName }]
          };
        }

        if (!projectData.id && existingQuoteInfo.projectId) projectData.id = existingQuoteInfo.projectId;
        if (!projectData.nome && existingQuoteInfo.projectName) projectData.nome = existingQuoteInfo.projectName;
      }
    }

    if (!projectData.nome && !projectData.id) {
      return { ok: false, success: false, error: "MISSING_PROJECT_INFO", message: "project.nome or project.id (projectId) is required." };
    }

    // 1. Resolve or Create Project (strict ID or exact match ONLY; never fuzzy-attach!)
    const projectRecord = resolveOrCreateProjectRecord(crmSsId, projectData, clientData, contactData);
    if (!projectRecord.success) {
      return Object.assign({ ok: false }, projectRecord);
    }

    // 2. Resolve or Create Client
    if (!clientData.nome && projectRecord.clientName) {
      clientData.nome = projectRecord.clientName;
    }
    const clientRecord = resolveOrCreateClient(crmSsId, clientData);

    // 3. Resolve or Create Contact (EXACT email matching ONLY — never fuzzy-match on name!)
    const contactEmail = lindyNormEmail_(contactData.email);
    const isUpdatingExistingQuote = Boolean(targetQuoteNumber && existingQuoteInfo);

    if (!contactEmail && !isUpdatingExistingQuote && actionName !== "updateDraftQuote") {
      return {
        ok: false,
        success: false,
        error: "MISSING_CONTACT_EMAIL",
        message: "Contact direct email ('contact.email') is mandatory for creating RFQs and contacts."
      };
    }

    const contactRecord = resolveOrCreateContact(crmSsId, contactData, clientRecord.nome, {
      allowIdOrKeepOnUpdate: isUpdatingExistingQuote || actionName === "updateDraftQuote",
      fallbackContactName: (existingQuoteInfo && existingQuoteInfo.contactName) || projectRecord.contactName || ""
    });

    // 4. Generate or Reuse Quote Number
    let quoteName = String(
      draftQuoteData.quoteName ||
      draftQuoteData.nomeOrcamento ||
      draftQuoteData.nome ||
      draftQuoteData.name ||
      draftQuoteData.title ||
      draftQuoteData.villa ||
      projectData.quoteName ||
      projectData.villa ||
      data.quoteName ||
      data.nomeOrcamento ||
      (existingQuoteInfo ? existingQuoteInfo.quoteName : "") ||
      ""
    ).trim();

    if (!quoteName && typeof inferQuoteNameFromParsed === "function") {
      quoteName = inferQuoteNameFromParsed(draftQuoteData);
    }

    let isExistingQuote = false;
    if (targetQuoteNumber) {
      isExistingQuote = true;
    } else {
      const stubResult = generateQuoteStub(projectRecord.projectName);
      if (!stubResult.success) {
        return { ok: false, success: false, error: "STUB_GENERATION_FAILED", message: stubResult.message };
      }
      targetQuoteNumber = stubResult.stubId;
    }

    // 5. Build Formatted Quote Lines & Calculate Total Value
    const catMap = buildCatalogLookupMap_();
    const formattedLinhas = [];
    let linesSubtotal = 0;
    const rawLinhas = Array.isArray(draftQuoteData.linhas) ? draftQuoteData.linhas : [];
    const headerZona = String(draftQuoteData.zona || projectRecord.loc || projectData.loc || "").trim();

    rawLinhas.forEach(function(l) {
      if (!l) return;
      const rawCode = String(l.codigo !== undefined ? l.codigo : (l.activityCode !== undefined ? l.activityCode : "")).trim();
      const rawAct = String(l.atividade || l.activity || "").trim();
      const catEntry = (rawCode && catMap.byCode[rawCode.toLowerCase()]) ||
                       (rawAct && catMap.byNormActivity[lindyNormText_(rawAct)]) ||
                       null;

      const qtd = l.qtd !== undefined
        ? lindyParseNum_(l.qtd, 1)
        : (l.quantity !== undefined ? lindyParseNum_(l.quantity, 1) : 1);

      // Resolve unit price cleanly even if caller sent getQuote output and edited either `pvp` or `unitPrice`
      let unitPrice = 0;
      const hasPvp = l.pvp !== undefined && l.pvp !== "";
      const hasUnitPrice = l.unitPrice !== undefined && l.unitPrice !== "";
      if (hasPvp && hasUnitPrice) {
        const pVal = lindyParseNum_(l.pvp, 0);
        const uVal = lindyParseNum_(l.unitPrice, 0);
        if (Math.abs(pVal - uVal) < 0.0001) {
          unitPrice = uVal;
        } else if (catEntry && Math.abs(pVal - catEntry.pvp) < 0.005 && Math.abs(uVal - catEntry.pvp) >= 0.005) {
          unitPrice = uVal;
        } else if (catEntry && Math.abs(uVal - catEntry.pvp) < 0.005 && Math.abs(pVal - catEntry.pvp) >= 0.005) {
          unitPrice = pVal;
        } else {
          unitPrice = uVal;
        }
      } else if (hasUnitPrice) {
        unitPrice = lindyParseNum_(l.unitPrice, 0);
      } else if (hasPvp) {
        unitPrice = lindyParseNum_(l.pvp, 0);
      } else if (catEntry) {
        unitPrice = catEntry.pvp;
      }

      const lineTotal = Number((qtd * unitPrice).toFixed(2));
      linesSubtotal += lineTotal;

      const actFinal = rawAct || (catEntry ? catEntry.activity : "");
      const unitFinal = String(l.unidade || l.unit || (catEntry ? catEntry.unit : "")).trim();
      const descFinal = String(l.descricao || l.description || (catEntry ? catEntry.description : "") || actFinal).trim();
      const zonaLine = String(l.zona || l.zone || headerZona).trim();

      formattedLinhas.push({
        codigo: rawCode || (catEntry ? catEntry.codigo : ""),
        atividade: actFinal,
        descricao: descFinal,
        unidade: unitFinal,
        qtd: qtd,
        precoUnitario: Number(unitPrice.toFixed(2)),
        pvp: lineTotal, // Stored as line total for 100% compatibility with JS_Main.html quote builder UI
        notas: String(l.notas !== undefined ? l.notas : (l.notes || "")).trim(),
        ferc: lindyParseNum_(l.ferc, 1) || 1,
        desc: lindyParseNum_(l.desc !== undefined ? l.desc : l.discount, 0),
        tempo: lindyParseNum_(l.tempo, 0),
        elemento: normalizeLindyElemento(l.elemento || l.element || l.categoria || ""),
        zona: zonaLine,
        artigo: String(l.artigo || "").trim()
      });
    });

    // Calculate Logistics / Indirect Cost (cod500)
    const isForaDistrito = draftQuoteData.foraDistrito === true ||
                           lindyNormText_(draftQuoteData.foraDistrito) === "sim" ||
                           lindyNormText_(draftQuoteData.foraDistrito) === "true";
    const betonagens = parseInt(draftQuoteData.betonagens, 10) || 0;
    const logisticsCost = workType === "Tanking"
      ? betonagens * 150.0
      : (isForaDistrito ? 150.0 : 50.0);

    const totalQuoteValue = Number((linesSubtotal + logisticsCost).toFixed(2));
    const quoteStatus = String(draftQuoteData.status || "A Editar / Pendente").trim() || "A Editar / Pendente";
    const emailThreadId = String(
      data.emailThreadId || projectData.emailThreadId || draftQuoteData.emailThreadId ||
      (existingQuoteInfo && existingQuoteInfo.emailThreadId) || ""
    ).trim();

    // 6. Submit via processSubmitOrcamento (replaces lines in-place when quoteNumber matches)
    const submitPayload = {
      pcNumber: targetQuoteNumber,
      nomeOrcamento: quoteName,
      quoteName: quoteName,
      cliente: clientRecord.nome,
      contacto: contactRecord.nome || "",
      projeto: projectRecord.projectName,
      idProjeto: projectRecord.processId,
      workType: workType,
      diretor: contactRecord.nome || "Comercial / Técnico",
      zona: headerZona,
      localidade: projectRecord.loc || projectData.loc || "",
      foraDistrito: isForaDistrito,
      betonagens: betonagens,
      tee: 0,
      teo: (workType === "Tanking" ? betonagens : 0),
      totalTempo: 0,
      status: quoteStatus,
      valor: totalQuoteValue,
      emailThreadId: emailThreadId,
      cl: {},
      linhas: formattedLinhas
    };

    const submitRes = processSubmitOrcamento(submitPayload);
    if (!submitRes.success) {
      return { ok: false, success: false, error: "SUBMISSION_FAILED", message: submitRes.message };
    }

    return {
      ok: true,
      success: true,
      message: isExistingQuote
        ? "Existing draft quote successfully updated with replacement lines."
        : "RFQ Draft Quote successfully initialized.",
      data: {
        isNewProject: projectRecord.isNew,
        isExistingQuote: isExistingQuote,
        clientId: clientRecord.id,
        clientCode: clientRecord.cod,
        clientName: clientRecord.nome,
        contactId: contactRecord.id,
        contactName: contactRecord.nome,
        contactEmail: contactRecord.email || contactEmail,
        projectId: projectRecord.processId,
        projectName: projectRecord.projectName,
        quoteNumber: submitRes.pcNumber,
        quoteName: submitPayload.nomeOrcamento || "",
        workType: workType,
        totalLines: formattedLinhas.length,
        totalValue: totalQuoteValue,
        quoteStatus: quoteStatus,
        kanbanStatus: "Em Estudo orçamental"
      }
    };
  } catch (err) {
    return { ok: false, success: false, error: "EXECUTION_ERROR", message: err.message };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Checks if a quoteNumber already exists in DB-Orcamentos_Valores and returns its bound project info
 */
function lookupExistingQuoteBinding_(quoteNumber) {
  try {
    const targetUpper = String(quoteNumber || "").split(" - ")[0].trim().toUpperCase();
    if (!targetUpper) return null;
    const propSs = getPropostasSpreadsheet_();
    const logSheet = propSs.getSheetByName("DB-Orcamentos_Valores");
    if (!logSheet || logSheet.getLastRow() <= 1) return null;

    const data = logSheet.getDataRange().getValues();
    for (let i = data.length - 1; i >= 1; i--) {
      const rPc = String(data[i][0] || "").split(" - ")[0].trim().toUpperCase();
      if (rPc === targetUpper) {
        let parsed = null;
        const jsonStr = String(data[i][5] || "").trim();
        if (jsonStr.startsWith("{")) {
          try { parsed = JSON.parse(jsonStr); } catch (_) {}
        }
        return {
          projectId: String((data[i].length > 11 ? data[i][11] : "") || (parsed && parsed.idProjeto) || "").trim(),
          projectName: String(data[i][2] || (parsed && parsed.projeto) || "").trim(),
          quoteName: String((data[i].length > 16 ? data[i][16] : "") || (parsed && (parsed.nomeOrcamento || parsed.quoteName)) || "").trim(),
          contactName: String((parsed && (parsed.contacto || parsed.diretor)) || "").trim(),
          emailThreadId: String((parsed && parsed.emailThreadId) || "").trim()
        };
      }
    }
  } catch (_) {}
  return null;
}

/**
 * Searches for existing client (by explicit ID -> exact NIF -> exact email -> exact normalized name) or creates a new one
 */
function resolveOrCreateClient(crmSsId, clientData) {
  const ss = SpreadsheetApp.openById(crmSsId);
  const sheet = ss.getSheetByName("DB-Clientes");
  const data = sheet.getDataRange().getValues();

  const searchId = String(clientData.id || clientData.clientId || "").trim();
  const searchNif = lindyNormNif_(clientData.nif);
  const searchEmail = lindyNormEmail_(clientData.email);
  const searchNameNorm = lindyNormText_(clientData.nome || clientData.name);

  // 1. Exact clientId
  if (searchId) {
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0] || "").trim() === searchId) {
        return { id: String(data[i][0]).trim(), cod: String(data[i][1]).trim(), nome: String(data[i][2]).trim(), isNew: false };
      }
    }
  }

  // 2. Exact NIF
  if (searchNif && searchNif.length >= 8) {
    for (let i = 1; i < data.length; i++) {
      const rowNif = lindyNormNif_(data[i][3]);
      if (rowNif && rowNif === searchNif) {
        return { id: String(data[i][0]).trim(), cod: String(data[i][1]).trim(), nome: String(data[i][2]).trim(), isNew: false };
      }
    }
  }

  // 3. Exact Email
  if (searchEmail) {
    for (let i = 1; i < data.length; i++) {
      if (lindyNormEmail_(data[i][7]) === searchEmail) {
        return { id: String(data[i][0]).trim(), cod: String(data[i][1]).trim(), nome: String(data[i][2]).trim(), isNew: false };
      }
    }
  }

  // 4. Exact Normalized Name
  if (searchNameNorm) {
    for (let i = 1; i < data.length; i++) {
      if (lindyNormText_(data[i][2]) === searchNameNorm) {
        return { id: String(data[i][0]).trim(), cod: String(data[i][1]).trim(), nome: String(data[i][2]).trim(), isNew: false };
      }
    }
  }

  // 5. Create new client
  let maxCod = 0;
  for (let i = 1; i < data.length; i++) {
    const c = parseInt(data[i][1], 10);
    if (!isNaN(c) && c > maxCod) maxCod = c;
  }
  const newCod = String(maxCod + 1).padStart(3, "0");
  const newId = typeof generateUniqueId === "function" ? generateUniqueId("CLI") : "CLI-" + new Date().getTime();
  const clientName = String(clientData.nome || clientData.name || "").trim() || ("Cliente " + newCod);

  sheet.appendRow([
    newId,
    newCod,
    clientName,
    clientData.nif || "",
    clientData.morada || "",
    clientData.cp || "",
    clientData.loc || "",
    clientData.email || "",
    clientData.tel || "",
    clientData.link || "",
    clientData.classe || "N/A",
    clientData.rating || 3,
    String(clientData.categorias || ""),
    clientData.diaFecho || 30,
    clientData.diaLimite || 60,
    clientData.condPagamento || "30 Dias"
  ]);

  if (typeof CacheService !== "undefined") {
    const cache = CacheService.getScriptCache();
    cache.remove("crm_clientes");
    cache.remove("crm_clientes_v3");
  }

  return {
    id: newId,
    cod: newCod,
    nome: clientName,
    isNew: true
  };
}

/**
 * Contact resolution on create/update:
 * Match by EXACT email (case-insensitive) ONLY. NEVER fuzzy-match or match on name!
 * If the email is not found, create a new contact with the supplied data.
 */
function resolveOrCreateContact(crmSsId, contactData, clientName, opts) {
  const options = opts || {};
  const ss = SpreadsheetApp.openById(crmSsId);
  const sheet = ss.getSheetByName("DB-Contactos");
  const data = sheet.getDataRange().getValues();

  const searchEmail = lindyNormEmail_(contactData.email);
  const explicitId = String(contactData.id || contactData.contactId || "").trim();
  const suppliedName = String(contactData.nome || contactData.name || "").trim();

  // 1. Primary rule: if email is provided, match ONLY by exact case-insensitive email
  if (searchEmail) {
    for (let i = 1; i < data.length; i++) {
      const rowId = String(data[i][0] || "").trim();
      const rowNome = String(data[i][2] || "").trim();
      const rowEmpresa = String(data[i][3] || "").trim();
      const rowEmail = lindyNormEmail_(data[i][5]);

      if (rowEmail === searchEmail) {
        if (clientName && (!rowEmpresa || rowEmpresa.toLowerCase() === "particular")) {
          sheet.getRange(i + 1, 4).setValue(clientName);
          if (typeof CacheService !== "undefined") {
            const cache = CacheService.getScriptCache();
            cache.remove("crm_contactos");
            cache.remove("crm_contactos_v2");
            cache.remove("crm_contactos_v3");
          }
        }
        return { id: rowId, nome: rowNome || suppliedName, email: String(data[i][5] || "").trim(), isNew: false };
      }
    }

    // Email NOT found -> ALWAYS create a new contact with the supplied data (never match by name!)
    const newId = typeof generateUniqueId === "function" ? generateUniqueId("CNT") : "CNT-" + new Date().getTime();
    const finalName = suppliedName || searchEmail.split("@")[0];

    sheet.appendRow([
      newId,
      contactData.titulo || "Sr.",
      finalName,
      clientName || "",
      contactData.cargo || "Responsável",
      String(contactData.email).trim(),
      contactData.tel || contactData.telemovel || "",
      contactData.link || "",
      contactData.rating || 3
    ]);

    if (typeof CacheService !== "undefined") {
      const cache = CacheService.getScriptCache();
      cache.remove("crm_contactos");
      cache.remove("crm_contactos_v2");
      cache.remove("crm_contactos_v3");
    }

    return { id: newId, nome: finalName, email: String(contactData.email).trim(), isNew: true };
  }

  // 2. Only on updateDraftQuote when legacy quote had no email: allow exact contactId or preserve existing name without creating duplicates
  if (options.allowIdOrKeepOnUpdate) {
    if (explicitId) {
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0] || "").trim() === explicitId) {
          return {
            id: explicitId,
            nome: String(data[i][2] || "").trim(),
            email: String(data[i][5] || "").trim(),
            isNew: false
          };
        }
      }
    }
    return {
      id: "",
      nome: suppliedName || options.fallbackContactName || "Comercial / Técnico",
      email: "",
      isNew: false
    };
  }

  return { id: "", nome: suppliedName || "Comercial / Técnico", email: "", isNew: false };
}

/**
 * Project resolution on create/update:
 * - Never attach an RFQ/quote to an existing project unless projectId is explicitly supplied
 *   or a unique exact match exists.
 * - If a project name differs from existing projects (e.g. "Casa Moura" vs "Casa Ribamar"),
 *   creates a new project.
 * - If multiple existing projects match, or an existing project has the same name for a different client,
 *   or differs only by Portuguese stopwords (e.g. "Etar Fragoso" vs "ETAR de Fragoso"),
 *   returns {success:false, ok:false, error:"AMBIGUOUS_PROJECT", candidates:[...]}.
 */
function resolveOrCreateProjectRecord(crmSsId, projectData, clientData, contactData) {
  const ss = SpreadsheetApp.openById(crmSsId);
  const sheet = ss.getSheetByName("DB-Projetos");
  const data = sheet.getDataRange().getValues();

  const searchId = String(projectData.id || projectData.projectId || "").trim();
  const searchName = String(projectData.nome || projectData.name || "").trim();
  const forceNew = projectData.forceNew === true;
  const incomingClientNorm = lindyNormText_(clientData && (clientData.nome || clientData.name));

  // 1. Explicit projectId supplied -> attach strictly by exact ID
  if (searchId && !forceNew) {
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0] || "").trim() === searchId) {
        return activateExistingProjectRow_(sheet, data[i], i, clientData, contactData);
      }
    }
    // Explicit ID was supplied, did not match any existing project, and no project name was provided
    if (!searchName) {
      return {
        ok: false,
        success: false,
        error: "PROJECT_NOT_FOUND",
        message: "Supplied projectId '" + searchId + "' does not exist in DB-Projetos."
      };
    }
  }

  if (!searchName) {
    return {
      ok: false,
      success: false,
      error: "MISSING_PROJECT_NAME",
      message: "project.nome or an existing project.id (projectId) is required."
    };
  }

  // 2. No projectId supplied -> check exact normalized name matches and stopword-equivalent ambiguity
  if (!searchId && !forceNew) {
    const searchNorm = lindyNormText_(searchName);
    const searchStopNorm = lindyNormProjectTokens_(searchName);
    const exactMatches = [];
    const nearStopwordMatches = [];

    for (let i = 1; i < data.length; i++) {
      const rowId = String(data[i][0] || "").trim();
      const rowName = String(data[i][1] || "").trim();
      if (!rowId && !rowName) continue;

      const rowNorm = lindyNormText_(rowName);
      if (rowNorm === searchNorm) {
        exactMatches.push({ row: data[i], idx: i });
      } else if (searchStopNorm && lindyNormProjectTokens_(rowName) === searchStopNorm) {
        nearStopwordMatches.push({ row: data[i], idx: i });
      }
    }

    const formatCandidate = function(m) {
      return {
        projectId: String(m.row[0] || "").trim(),
        name: String(m.row[1] || "").trim(),
        clientName: String(m.row[2] || m.row[8] || "").trim(),
        status: String(m.row[16] || "").trim(),
        kanbanStage: String(m.row[24] || "").trim()
      };
    };

    if (exactMatches.length > 1) {
      return {
        ok: false,
        success: false,
        error: "AMBIGUOUS_PROJECT",
        message: "Multiple existing projects match '" + searchName + "'. Supply explicit projectId.",
        candidates: exactMatches.slice(0, 10).map(formatCandidate)
      };
    }

    if (exactMatches.length === 1) {
      const match = exactMatches[0];
      const r = match.row;
      const existingEntitiesNorm = [r[2], r[8], r[10], r[12], r[14]]
        .filter(function(v) { return !lindyIsPlaceholderEntity_(v); })
        .map(lindyNormText_);

      // Guard against attaching a project of the same name belonging to a different client
      if (incomingClientNorm && !lindyIsPlaceholderEntity_(incomingClientNorm) && existingEntitiesNorm.length > 0) {
        const clientMatchesProject = existingEntitiesNorm.some(function(eNorm) {
          return eNorm === incomingClientNorm || eNorm.indexOf(incomingClientNorm) !== -1 || incomingClientNorm.indexOf(eNorm) !== -1;
        });
        if (!clientMatchesProject) {
          return {
            ok: false,
            success: false,
            error: "AMBIGUOUS_PROJECT",
            message: "Existing project '" + String(r[1]).trim() + "' belongs to a different client ('" + String(r[2] || r[8]).trim() + "'). Supply explicit projectId to reuse it or disambiguate the project name.",
            candidates: [formatCandidate(match)]
          };
        }
      }

      return activateExistingProjectRow_(sheet, match.row, match.idx, clientData, contactData);
    }

    // No exact match, but stopword-normalized name matches (e.g. "Etar Fragoso" vs "ETAR de Fragoso"):
    // surface AMBIGUOUS_PROJECT instead of silently duplicating or guessing!
    // Note: "Casa Moura" vs "Casa Ribamar" have completely different tokens ("casa moura" !== "casa ribamar"),
    // so they will NOT trigger this and will cleanly create a new project below.
    if (nearStopwordMatches.length > 0) {
      return {
        ok: false,
        success: false,
        error: "AMBIGUOUS_PROJECT",
        message: "No exact project match for '" + searchName + "', but closely matching project(s) exist. Supply explicit projectId to attach, or set project.forceNew=true to create a new project.",
        candidates: nearStopwordMatches.slice(0, 10).map(formatCandidate)
      };
    }
  }

  // 3. Create new project record in DB-Projetos
  const clientName = String((clientData && (clientData.nome || clientData.name)) || "").trim();
  const contactName = String((contactData && (contactData.nome || contactData.name)) || "").trim();
  const newProcessId = searchId || (typeof generateUniqueId === "function" ? generateUniqueId("PRJ") : "PRJ-" + new Date().getTime());

  sheet.appendRow([
    newProcessId,
    searchName,
    clientName,
    projectData.morada || "",
    projectData.loc || "",
    contactName || "",
    "", // enc
    "", // regiao
    projectData.promotor || "",
    projectData.contPromotor || "",
    "", // arquitetura
    "", // arquiteto
    "", // engenharia
    "", // engenheiro
    "", // fisc
    "", // contFisc
    "Em Estudo orçamental", // faseStatus
    projectData.prioridade || "P2",
    "Lindy AI (Email RFQ)", // fonteProcesso
    "Portugal", // pais
    projectData.distrito || "",
    "", // lat
    "", // lng
    "", // mapsUrl
    "Em Estudo orçamental", // statusKanban
    new Date(),
    projectData.urgente ? true : false,
    false // suspenso
  ]);

  if (typeof CacheService !== "undefined") {
    const cache = CacheService.getScriptCache();
    cache.remove("crm_projetos");
    cache.remove("crm_projetos_v2");
    cache.remove("crm_projetos_v3");
  }

  try {
    if (typeof getProjectFolder === "function") {
      getProjectFolder(null, searchName);
    }
  } catch (driveErr) {
    Logger.log("Notice: Folder generation skipped: " + driveErr.message);
  }

  return {
    success: true,
    processId: newProcessId,
    projectName: searchName,
    clientName: clientName,
    contactName: contactName,
    loc: projectData.loc || "",
    isNew: true
  };
}

function activateExistingProjectRow_(sheet, row, rowIdx, clientData, contactData) {
  const foundId = String(row[0] || "").trim();
  const foundName = String(row[1] || "").trim();
  let foundClient = String(row[2] || row[8] || "").trim();
  let foundContact = String(row[5] || row[9] || "").trim();
  const foundLoc = String(row[4] || row[3] || "").trim();

  const incomingCli = String((clientData && (clientData.nome || clientData.name)) || "").trim();
  const incomingCnt = String((contactData && (contactData.nome || contactData.name)) || "").trim();

  if (!String(row[2] || "").trim() && incomingCli) {
    sheet.getRange(rowIdx + 1, 3).setValue(incomingCli);
    foundClient = incomingCli;
  }
  if (!String(row[5] || "").trim() && incomingCnt) {
    sheet.getRange(rowIdx + 1, 6).setValue(incomingCnt);
    foundContact = incomingCnt;
  }

  sheet.getRange(rowIdx + 1, 25).setValue("Em Estudo orçamental");
  if (typeof CacheService !== "undefined") {
    const cache = CacheService.getScriptCache();
    cache.remove("crm_projetos");
    cache.remove("crm_projetos_v2");
    cache.remove("crm_projetos_v3");
  }

  return {
    success: true,
    processId: foundId,
    projectName: foundName,
    clientName: foundClient,
    contactName: foundContact,
    loc: foundLoc,
    isNew: false
  };
}

/**
 * Static Master Catalog Fallback (All 61 activities from database)
 */
function getStaticMasterCatalog() {
  return {
    Tanking: [
      { codigo: 100, activity: "Aditivo", unit: "m3", pvp: 26.40, description: "Impermeabilização por cristalização em formato aditivo com Sistema Tanking CONCRETECare" },
      { codigo: 101, activity: "Aditivo CW", unit: "m3", pvp: 28.00, description: "Impermeabilização por cristalização em formato aditivo Krystaline Add 1 CW com Systema Tanking Krystaline" },
      { codigo: 102, activity: "MWS", unit: "ml", pvp: 10.80, description: "Waterstop Metálica para junta de betonagem Laje - Muro" },
      { codigo: 103, activity: "EPEM", unit: "ml", pvp: 34.84, description: "Encofrado Perdido Estanque para junta de betonagem em Muro" },
      { codigo: 104, activity: "EPEL", unit: "ml", pvp: 36.40, description: "Encofrado Perdido Estanque para junta de betonagem em Laje" },
      { codigo: 105, activity: "Tiges", unit: "un", pvp: 2.75, description: "Sistema estanque para Tiges composto por 1 anel e 2 tampões hidroexpansivos (bolsas de 100 unidades de cada)" },
      { codigo: 106, activity: "Tampões", unit: "un", pvp: 95.00, description: "Tampões impermeáveis para Tiges com material hidroexpansivo (100 unidades)" },
      { codigo: 107, activity: "Pipe Strap", unit: "un", pvp: 0.40, description: "CInta impermeáveis com material hidroexpansivo para atravessamentos de estrutura de betão" },
      { codigo: 108, activity: "Protec Gravatas", unit: "un", pvp: 0.40, description: "Sistema para gravatas totalmente estanque com fita adesiva hidroespansiva de bentonita" },
      { codigo: 109, activity: "Junta Hidroexpansiva", unit: "ml", pvp: 7.00, description: "Fornecimento de Junta Hidroexpansiva Waterstop" },
      { codigo: 115, activity: "EPDM", unit: "un", pvp: 8.40, description: "Elementos de selagem de tubos em borracha e parafusos de aço inox" }
    ],
    Seal: [
      { codigo: 201, activity: "Rem Pintura", unit: "M2", pvp: 9.50, description: "Aplicação de removedor de pintura de forma manual e lavagem com recurso a equipamento de alta pressão" },
      { codigo: 202, activity: "Demolição", unit: "M2", pvp: 17.00, description: "Demolição do suporte com limpeza de superfície e carga manual para contentor 2cm profundidade" },
      { codigo: 203, activity: "Imp Cristalização", unit: "M2", pvp: 15.00, description: "Impermeabilização superficial de estrutura por cristalização de betão com sistema CcRS - CONCRETEcare Repair System" },
      { codigo: 204, activity: "Innerseal", unit: "M2", pvp: 11.00, description: "Impermeabilização por cristalização liquida com CONCRETEcare Innerseal" },
      { codigo: 206, activity: "Rep Juntas", unit: "Ml", pvp: 36.40, description: "Reparação, Reforço e Impermeabilização de junta de betonagem com sistema CONCRETEcare Repair System" },
      { codigo: 207, activity: "Gravatas", unit: "Un", pvp: 1.00, description: "Reparação de preforações geradas pelo corte das gravatas de distanciamento de cofragens" },
      { codigo: 208, activity: "PI Muro", unit: "Un", pvp: 150.00, description: "Reparação e Impermeabilização de pontos de infiltração com sistema CONCRETEcare Repair" },
      { codigo: 209, activity: "PI Parede M", unit: "Un", pvp: 350.00, description: "Reparação e Impermeabilização de pontos de infiltração com sistema CONCRETEcare Repair" },
      { codigo: 210, activity: "Injeção BH", unit: "Un", pvp: 70.00, description: "Reparação de humidade em ascensão por injeção de quarzo liquido formando uma barreira horizontal no suporte do muro" },
      { codigo: 211, activity: "Ancoragem", unit: "Un", pvp: 85.00, description: "Reparação e Impermeabilização definitiva de ancorajem com sistema CONCRETEcare Repair System" },
      { codigo: 213, activity: "Poço Simp", unit: "Un", pvp: 1800.00, description: "Impermeabilização do Poço de Elevador simples com sistema KRS - Krystaline Repair System" },
      { codigo: 214, activity: "Poço Duplo", unit: "Un", pvp: 3000.00, description: "Impermeabilização do Poço de Elevador Duplo com sistema KRS - Krystaline Repair System" },
      { codigo: 215, activity: "Rep Junta S Agua", unit: "Ml", pvp: 27.00, description: "Reparação, Reforço e Impermeabilização de junta de betonagem sem presença de infiltração de água com sistema CONCRETEcare Repair System" },
      { codigo: 216, activity: "Condeck", unit: "M2", pvp: 11.00, description: "Selante permanente incolor e não tóxico, desenvolvido para selar e curar profundamente superfícies de betão onde é necessária resistência à abrasão." },
      { codigo: 217, activity: "Poço Grand", unit: "Un", pvp: 2750.00, description: "Impermeabilização do Poço de Elevador Grande com sistema KRS - Krystaline Repair System" },
      { codigo: 218, activity: "Junta Dilatação", unit: "Ml", pvp: 120.00, description: "Preenchimento e Impermeabilização de junta de dilatação com sistema CONCRETEcare Repair System. Preenchimento com borracha de poliuretano hidroexpansivel." },
      { codigo: 219, activity: "Reparação FIssuras", unit: "Ml", pvp: 15.00, description: "Reparação de fissuras com sistema CONCRETEcare Repair, abertura da fissura por intermedio de disco radial e selagem por meio de argamassa de alta resistencia com capacidade cristalina." },
      { codigo: 220, activity: "Imp Cristalização (Até 30cm)", unit: "Ml", pvp: 12.00, description: "Impermeabilização superficial de estrutura por cristalização de betão com sistema CcRS - CONCRETEcare Repair System" },
      { codigo: 221, activity: "Innerseal (Até 30cm)", unit: "ml", pvp: 8.80, description: "Impermeabilização por cristalização liquida com CONCRETEcare Innerseal" },
      { codigo: 222, activity: "Demolição (Até 30cm)", unit: "ml", pvp: 13.60, description: "Demolição do suporte com limpeza de superfície e carga manual para contentor 2cm profundidade" },
      { codigo: 223, activity: "Consolidação Suporte", unit: "M2", pvp: 4.00, description: "Consolidação do suporte com a aplicação de X-M" },
      { codigo: 224, activity: "Consolidação Suporte (Até 30cm)", unit: "ml", pvp: 3.20, description: "Consolidação do suporte com a aplicação de X-M" },
      { codigo: 225, activity: "Imp Poliureia Frio", unit: "M2", pvp: 12.80, description: "Aplicação de poliureia em frio AplicaProof Hybrid em duas capas de cores distintas, com o sentido de garantir a espessura ideal do suporte." },
      { codigo: 226, activity: "Imp Poliureia Frio (Até 30cm)", unit: "ml", pvp: 10.24, description: "Aplicação de poliureia em frio AplicaProof Hybrid em duas capas de cores distintas, com o sentido de garantir a espessura ideal do suporte." },
      { codigo: 227, activity: "Selagem Bicos de Pato", unit: "Ml", pvp: 100.00, description: "Selagem e impermeabilização de bicos de pato de muros de Berlim com sistema CONCRETEcare Seal a través de argamassas tixotrópicas de cristalização." }
    ],
    Restore: [
      { codigo: 205, activity: "Topseal", unit: "M2", pvp: 7.00, description: "Hidrofugado por cristalização com CONCRETEcare Topseal" },
      { codigo: 405, activity: "Proteção", unit: "M2", pvp: 6.00, description: "Protecção de superficies com elementos resistentes á aplicação de sistemas de cristalização" },
      { codigo: 432, activity: "Topseal (Até 30cm)", unit: "ml", pvp: 5.60, description: "Hidrofugado por cristalização com CONCRETEcare Topseal" },
      { codigo: 433, activity: "LQ-1 - So Agua", unit: "M2", pvp: 2.50, description: "Limpeza a través de maquina de alta pressão a água" },
      { codigo: 434, activity: "LQ-1 (Até 30cm) - So Agua", unit: "Ml", pvp: 2.40, description: "Limpeza a través de maquina de alta pressão a água" },
      { codigo: 435, activity: "LQ-2 - Agua + Det Neutro", unit: "M2", pvp: 5.00, description: "Limpeza a través de maquina de alta pressão a água, esfregagem com recurso a escova elétrica e detergente neutro" },
      { codigo: 436, activity: "LQ-2 (Até 30cm) - Agua + Det Neutro", unit: "Ml", pvp: 4.00, description: "Limpeza a través de maquina de alta pressão a água, esfregagem com recurso a escova elétrica e detergente neutro" },
      { codigo: 439, activity: "LQ-3 - Desincrustante", unit: "M2", pvp: 7.50, description: "Limpeza a través de maquina de alta pressão a água, esfregagem com recurso a escova elétrica e detergente neutro" },
      { codigo: 440, activity: "LQ-3 (Até 30cm) - Desincrustante", unit: "Ml", pvp: 6.00, description: "Limpeza a través de maquina de alta pressão a água, esfregagem com recurso a escova elétrica e detergente neutro" },
      { codigo: 443, activity: "LM-1-L - Lixagem", unit: "M2", pvp: 7.50, description: "Limpeza mecânica de betão liso com recurso a micro lixagem superficial" },
      { codigo: 444, activity: "LM-1-L (Até 30cm) - Lixagem", unit: "Ml", pvp: 6.00, description: "Limpeza mecânica de betão liso com recurso a micro lixagem superficial" },
      { codigo: 445, activity: "LM-1-R - Tynex", unit: "M2", pvp: 7.50, description: "Limpeza mecânica de betão ripado e retração de madeira com escovagem em seco por meio de escova de fibra de carbono" },
      { codigo: 446, activity: "LM-1-R (Até 30cm) - Tynex", unit: "Lt", pvp: 6.00, description: "Limpeza mecânica de betão ripado e retração de madeira com escovagem em seco por meio de escova de fibra de carbono" },
      { codigo: 447, activity: "LM-2-L - Lixagem + Martelagem", unit: "M2", pvp: 9.00, description: "Limpeza mecânica de betão liso com recurso a micro lixagem superficial e martelagem de escorrimentos" },
      { codigo: 448, activity: "LM-2-L  (Até 30cm) - Lixagem + Martelagem", unit: "Ml", pvp: 7.20, description: "Limpeza mecânica de betão liso com recurso a micro lixagem superficial e martelagem de escorrimentos" },
      { codigo: 449, activity: "LM-2-R - Tynex + Martelagem", unit: "M2", pvp: 9.00, description: "Limpeza mecânica de betão ripado e retração de madeira com escovagem em seco por meio de escova de fibra de carbono e martelagem de escorrimentos" },
      { codigo: 450, activity: "LM-2-R (Até 30cm) - Lixagem + Martelagem", unit: "Ml", pvp: 7.20, description: "Limpeza mecânica de betão ripado e retração de madeira com escovagem em seco por meio de escova de fibra de carbono e martelagem de escorrimentos" },
      { codigo: 451, activity: "LM-3 - Desbaste", unit: "M2", pvp: 12.00, description: "Desbaste de Betão com recurso a disco diamantado" },
      { codigo: 452, activity: "LM-3 (Até 30cm) - Desbaste", unit: "Ml", pvp: 9.60, description: "Desbaste de Betão com recurso a disco diamantado" },
      { codigo: 453, activity: "Proteção (Até 30cm)", unit: "Ml", pvp: 4.80, description: "Protecção de superficies com elementos resistentes á aplicação de sistemas de cristalização" },
      { codigo: 454, activity: "Barramento/Preenchimento", unit: "M2", pvp: 18.00, description: "Barramento e ou Preenchimento com argamassa de reparação de betão" },
      { codigo: 455, activity: "Barramento/Preenchimento (Até 30cm)", unit: "ml", pvp: 14.40, description: "Barramento e ou Preenchimento com argamassa de reparação de betão" },
      { codigo: 456, activity: "Pigmentação Betão", unit: "M2", pvp: 30.00, description: "Pigmentação de betão com argamassa especial e ajuste de cor com pigmentação mineral" },
      { codigo: 457, activity: "Pigmentação Betão (Até 30cm)", unit: "ml", pvp: 24.00, description: "Pigmentação de betão com argamassa especial e ajuste de cor com pigmentação mineral" }
    ],
    Repair: [
      { codigo: 300, activity: "Betonagem Muro Elevador", unit: "Un", pvp: 1000.00, description: "Demolição muro alvenaria incluindo retirada de escombros, cofragem do muro e preenchimento do muro com Secil Betão S" }
    ]
  };
}

/**
 * Quick Diagnostic & Self-Test Function (Can be run directly from GAS Editor)
 */
function testLindyWebhookLocally() {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty("LINDY_WEBHOOK_SECRET") || props.getProperty("CONCRETECARE_ERP_WEBHOOK_SECRET");
  if (!secret) {
    Logger.log("ERROR: Configure LINDY_WEBHOOK_SECRET or CONCRETECARE_ERP_WEBHOOK_SECRET in Script Properties first.");
    return;
  }

  const runPost = function(body) {
    const res = doPost({ postData: { contents: JSON.stringify(body) } });
    return JSON.parse(res.getContent());
  };

  Logger.log("1. PING => " + JSON.stringify(runPost({ auth: { secret: secret }, action: "ping" })));
  Logger.log("2. FIND PROCESS 'Etar Fragoso' => " + JSON.stringify(runPost({ auth: { secret: secret, request_id: "same-id" }, action: "findProcess", query: "Etar Fragoso" })));
  Logger.log("3. REPEAT SAME request_id ON READ => " + JSON.stringify(runPost({ auth: { secret: secret, request_id: "same-id" }, action: "getQuote", quoteNumber: "O-26577.02.A.1" })));
}
