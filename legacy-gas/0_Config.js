function forceAuth() {
  Drive.Files.list({maxResults: 1});
}

// --- GLOBAL IDs FOR INVENTORY APP ---
var INVENTORY_DB_ID = "1k16wNPCdje8kqTyFKxEl6CsWpcyfuJ1UZxec_L9mrsg"; 
var TABLA_PRECIOS_ID = "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0"; 
var SIGNATURE_FOLDER_ID = "1svjUII20vUoUJQdhQGIfTSR1hmSVnK56"; 
var GUIA_FOLDER_ID = "1NNf_HJ_AoV41sa2kZGfMwmDIkRiZmTEq"; 
var CONTROLO_OBRAS_ID = "1zW9CJrC9COMH0OdG_Cqo7eM_ndqVQ2bfDpegB7yHOPE";
var ASSIDUIDADE_DB_ID = "11MmoLkp_Z0oF7B_4ncXymzWe24kFcEFU6PjKamLHlSU";
var ACU_DB_ID = "1iStQydKISVHIKiG57dJT8WeJDJGMp0z21dGrORGd05s"; 
var LOGO_FILE_ID = "1RylDhMk_v1J12jYQuDlhqTOhTWx-Oyzw";
var PIPELINE_DB_ID = "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
var OS_TEMPLATE_ID = "1SBpq_UovcXP-YG3HihzY4VZGu_JWxDsfMBY3DE9sUU0";
var RIM_TEMPLATE_ID = "1UsdmYfS4EySnK_XcdO_j-geTUsAxrAIQP42rXfEbQwM";
var CC_TEMPLATE_ID = "1R1WFOZ9qKu8BzTTVbcyH-mgssOEFyffygEidADoYyQk";
var ADMIN_FOLDER_ID = "1s77CTgpCc-7BAj1TUypIF3hUw2vSvvwH";

// --- ROOT FOLDERS FOR FILE STORAGE ---
var CLIENT_ROOT_FOLDER_ID = "10oRNGSAxFDuKbLZT49opFCOj086TAPgT";
var PROCESSOS_ROOT_FOLDER_ID = "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU"; // 01.04 - Processos
var PROPOSTAS_ROOT_FOLDER_ID = "1rGmpZH53wxuL8ot81qdhnsBFuN22uJa5"; // 01.02 - Propostas Comerciais

var DB_CUSTO_OBRAS_ID = "12X6Jt7SJeeiIcV_vBhMyx6_X1AgJ1lU3SnwRFVZv6nA"; 
var PROPOSTAS_DB_ID = "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";
var CALC_DB_ID = "1Vc6FCGFMZql1UvN8s7qFjgpvC18XIBghRJnnwWBBsrA";
var SEDE_COORDS = "38.7223, -9.1393"; 
var MAX_DISTANCE_METERS = 300;

// --- NOVO ID: BASE DE DADOS ERP (CLIENTES, CONTACTOS, PROJETOS) ---
var DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
var PRODUCTION_EXEC_URL = "https://script.google.com/macros/s/AKfycbwBKmX3a-w4t_TnGw7Q0xEn9t98fMKYGjqt16Jhs4zWasF3YUH8YnFxMPa-ISYg937i3Q/exec";
var _currentUrl = PRODUCTION_EXEC_URL;
var WEB_APP_URL = PRODUCTION_EXEC_URL;

// 🚀 PUBLIC PORTAL URL (ALWAYS USE ACTIVE PRODUCTION DEPLOYMENT EXEC URL)
var PUBLIC_PORTAL_URL = PRODUCTION_EXEC_URL;


// ==========================================
// 🚀 GLOBAL ROUTING & STATUS DICTIONARIES
// ==========================================
var CONFIG_EMAILS = {
  gestorComercial: "luis@concretecare.pt",
  recursosHumanos: "hr@concretecare.pt",
  geral: "geral@concretecare.pt"
};

var CONFIG_STATUS = {
  pipeAprovacao: "Em Aprovação Interna",
  pipeAdjudicada: "Adjudicada",
  pipeRejeitada: "Rejeitadas",
  pipeAutoInicial: "Auto Inicial",
  obraAutoInicial: "Auto Inicial"
};

// ==========================================
// 🚀 PDF COMPRESSION ENGINE (iLovePDF REST API)
// ==========================================
// Optional: Paste your free Public Key from https://developer.ilovepdf.com/
// Can also be set dynamically in ScriptProperties under "ILOVEPDF_PUBLIC_KEY".
var ILOVEPDF_PUBLIC_KEY = "project_public_c6cbf46a51003d7944500e717300cd22_BsYKQ59db0ca6966e90de3bcfb1883907b97c";

function setIlovepdfPublicKey(key) {
  PropertiesService.getScriptProperties().setProperty("ILOVEPDF_PUBLIC_KEY", String(key || "").trim());
  return { success: true };
}

/**
 * Automatically compresses a PDF Blob via the official iLovePDF REST API ("recommended" level).
 * Preserves 100% of zero-margin full-bleed images and text sharpness while reducing ~8MB -> ~450KB.
 * Safely falls back to the original pdfBlob if no API key is configured or if the API is unreachable.
 */
function compressPdfBlobIfConfigured(pdfBlob, fileName, ilovePdfSession) {
  try {
    var safeName = (fileName || pdfBlob.getName() || "proposta.pdf");
    if (!safeName.toLowerCase().endsWith(".pdf")) safeName += ".pdf";

    var token = (ilovePdfSession && ilovePdfSession.token) ? String(ilovePdfSession.token).trim() : "";
    var workerServer = (ilovePdfSession && ilovePdfSession.server) ? String(ilovePdfSession.server).trim() : "";
    var taskId = (ilovePdfSession && ilovePdfSession.task) ? String(ilovePdfSession.task).trim() : "";

    if (!token || !workerServer || !taskId) {
      var pubKey = (typeof ILOVEPDF_PUBLIC_KEY !== "undefined" && ILOVEPDF_PUBLIC_KEY) ? ILOVEPDF_PUBLIC_KEY.trim() : "";
      if (!pubKey) {
        try {
          pubKey = (PropertiesService.getScriptProperties().getProperty("ILOVEPDF_PUBLIC_KEY") || "").trim();
        } catch (pe) {}
      }
      if (!pubKey) {
        return pdfBlob;
      }

      // 1. Authenticate with Public Key to get short-lived bearer token
      var authResp = UrlFetchApp.fetch("https://api.ilovepdf.com/v1/auth", {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({ public_key: pubKey }),
        muteHttpExceptions: true
      });
      if (authResp.getResponseCode() !== 200) {
        console.warn("iLovePDF auth skipped (HTTP " + authResp.getResponseCode() + "): " + authResp.getContentText());
        return pdfBlob;
      }
      token = JSON.parse(authResp.getContentText()).token;

      // 2. Start "compress" task
      var startResp = UrlFetchApp.fetch("https://api.ilovepdf.com/v1/start/compress", {
        method: "get",
        headers: { Authorization: "Bearer " + token },
        muteHttpExceptions: true
      });
      if (startResp.getResponseCode() !== 200) {
        console.warn("iLovePDF start skipped: " + startResp.getContentText());
        return pdfBlob;
      }
      var startData = JSON.parse(startResp.getContentText());
      workerServer = startData.server;
      taskId = startData.task;
    }

    var authHeader = { Authorization: "Bearer " + token };

    // 3. Upload raw PDF blob
    var uploadResp = UrlFetchApp.fetch("https://" + workerServer + "/v1/upload", {
      method: "post",
      headers: authHeader,
      payload: {
        task: taskId,
        file: pdfBlob.setName(safeName)
      },
      muteHttpExceptions: true
    });
    if (uploadResp.getResponseCode() !== 200) {
      console.warn("iLovePDF upload skipped: " + uploadResp.getContentText());
      return pdfBlob;
    }
    var serverFilename = JSON.parse(uploadResp.getContentText()).server_filename;

    // 4. Process compression ("recommended" level = same as www.ilovepdf.com/compress default)
    var processResp = UrlFetchApp.fetch("https://" + workerServer + "/v1/process", {
      method: "post",
      headers: authHeader,
      contentType: "application/json",
      payload: JSON.stringify({
        task: taskId,
        tool: "compress",
        compression_level: "recommended",
        files: [{ server_filename: serverFilename, filename: safeName }]
      }),
      muteHttpExceptions: true
    });
    if (processResp.getResponseCode() !== 200) {
      console.warn("iLovePDF process skipped: " + processResp.getContentText());
      return pdfBlob;
    }

    // 5. Download compressed PDF blob
    var downloadResp = UrlFetchApp.fetch("https://" + workerServer + "/v1/download/" + taskId, {
      method: "get",
      headers: authHeader,
      muteHttpExceptions: true
    });
    if (downloadResp.getResponseCode() === 200) {
      var compressedBlob = downloadResp.getBlob().setContentType(MimeType.PDF).setName(safeName);
      if (compressedBlob.getBytes().length > 1000) {
        return compressedBlob;
      }
    }
  } catch (err) {
    console.warn("compressPdfBlobIfConfigured fallback to original PDF: " + err.message);
  }
  return pdfBlob;
}

// 🚀 CACHE INVALIDATION ENGINE
function clearSystemCaches() {
  try {
    const cache = CacheService.getScriptCache();
    // Remove all the specific cache keys we created today
    cache.removeAll([
      "crm_aux", 
      "crm_calculator_data", 
      "inventory_static_lists", 
      "obras_data"
    ]);
    return { success: true, message: "Cache do servidor limpa com sucesso!" };
  } catch (e) {
    return { success: false, message: e.message };
  }
}// dummy
// purge temp scripts
 
 
 
 
 
 
 
 
 
 
 
 
 
 
 
 
 
 
 
 
// refresh
// test force push
// forcing update to remote manifest
// fix sync 1791639148
// fix footer crash 1791646965
// Clean up 1791651116
// force deploy 1791656810
