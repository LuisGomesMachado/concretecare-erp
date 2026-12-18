// =========================================================
// 🚀 ROUTER & TEMPLATE ENGINE
// =========================================================

// This helper function allows us to split HTML/CSS/JS into separate files
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function doGet(e) {
  var p = (e && e.parameter) ? e.parameter : {};
  var actionName = String(p.action || (p.catalog ? "getCatalog" : "") || "").trim();

  try {
    // 🚀 LINDY / API WEBHOOK GET INTERCEPTOR
    // Any GET request with action/catalog/payload/format=json (excluding UI builder modes) returns JSON, never HTML.
    var isUiRoute = Boolean(p.portal || p.sign_doc || p.mode === 'tv' || p.mode === 'quote' || p.mode === 'proposal');
    var isApiRoute = !isUiRoute && (p.action !== undefined || p.catalog !== undefined || p.payload !== undefined || p.format === 'json');

    if (isApiRoute) {
      if (actionName.startsWith("field_") && typeof handleFieldSyncRequest === 'function') {
        return handleFieldSyncRequest(e);
      }
      if (typeof handleLindyGetWebhook === 'function') {
        return handleLindyGetWebhook(e);
      }
      return ContentService.createTextOutput(JSON.stringify({
        ok: false,
        success: false,
        error: "ROUTER_ERROR",
        action: actionName || "ping",
        message: "handleLindyGetWebhook handler function is not available."
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 🚀 PHASE 3: THE CLIENT PORTAL INTERCEPTOR
    if (p.portal) {
      let tmp = HtmlService.createTemplateFromFile('Client_Portal');
      tmp.propostaId = p.portal; // Pass the PC/Proposta ID securely to the HTML
      tmp.portalViewMode = p.view || "";
      tmp.portalEntity = p.ent || "";
      return tmp.evaluate()
        .setTitle('Adjudicação - ConcreteCare')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
    }

    // 🚀 THE NEW PUBLIC SIGNATURE INTERCEPTOR
    if (p.sign_doc) {
      let tmp = HtmlService.createTemplateFromFile('Client_Signature');
      tmp.obraId = p.sign_doc; // Pass the ID securely to the HTML
      return tmp.evaluate()
        .setTitle('Assinatura - Termo de Entrega')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
    }

    // If the URL has ?mode=tv at the end, load the TV Dashboard!
    if (p.mode === 'tv') {
      return HtmlService.createTemplateFromFile('TV_Dashboard')
        .evaluate()
        .setTitle('ConcreteCare - Painel Central')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
    }

    // 🚀 THE NEW STANDALONE BUILDER INTERCEPTOR (Multi-Monitor Mode)
    if (p.mode === 'quote' || p.mode === 'proposal') {
      let title = p.mode === 'quote' ? 'Orçamento Técnico' : 'Proposta Comercial';
      if (p.pc) title += ' - ' + p.pc; // Append the PC number to the Tab Title if it exists!

      return HtmlService.createTemplateFromFile('Index_Transfer')
        .evaluate()
        .setTitle(title)
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
    }

    // Otherwise, load the normal ERP App (Now as a Template to allow includes)
    return HtmlService.createTemplateFromFile('Index_Transfer')
      .evaluate()
      .setTitle('Portal - ConcreteCare')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      success: false,
      error: (err && err.message) ? err.message : String(err),
      action: actionName
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * 🚀 MAIN WEBHOOK ENTRYPOINT FOR POST REQUESTS (Lindy AI & External APIs)
 */
function doPost(e) {
  var actionName = "";
  try {
    if (e && e.postData && e.postData.contents) {
      try {
        var parsed = JSON.parse(e.postData.contents);
        actionName = String(parsed.action || (parsed.catalog ? "getCatalog" : "") || "").trim();
      } catch (_) {}
    } else if (e && e.parameter) {
      actionName = String(e.parameter.action || (e.parameter.catalog ? "getCatalog" : "") || "").trim();
    }

    if (actionName.startsWith("field_") && typeof handleFieldSyncRequest === 'function') {
      return handleFieldSyncRequest(e);
    }

    if (typeof handleLindyWebhook === 'function') {
      return handleLindyWebhook(e);
    }
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      success: false,
      error: "ROUTER_ERROR",
      action: actionName,
      message: "handleLindyWebhook handler function is not available."
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      success: false,
      error: (err && err.message) ? err.message : String(err),
      action: actionName
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

function getScriptUrl() {
  return typeof PUBLIC_PORTAL_URL !== 'undefined'
    ? PUBLIC_PORTAL_URL
    : "https://script.google.com/macros/s/AKfycbwBKmX3a-w4t_TnGw7Q0xEn9t98fMKYGjqt16Jhs4zWasF3YUH8YnFxMPa-ISYg937i3Q/exec";
}

function getLogoBase64() {
  try {
    const blob = DriveApp.getFileById(LOGO_FILE_ID).getBlob();
    return "data:" + blob.getContentType() + ";base64," + Utilities.base64Encode(blob.getBytes());
  } catch (e) {
    return ""; 
  }
}

function diagnoseAdjudication() {
  const pcId = "PC-26585"; // The ID from your screenshot
  const searchId = pcId.toLowerCase();
  
  Logger.log("--- INICIANDO DIAGNÓSTICO PARA " + pcId + " ---");
  
  // 1. Check the Server Cache
  const props = PropertiesService.getScriptProperties();
  const isCacheLocked = props.getProperty("ADJ_LOCK_" + searchId);
  Logger.log("1. STATUS NO CACHE DO SERVIDOR: " + (isCacheLocked ? isCacheLocked : "VAZIO (Não trancou)"));
  
  // 2. Check the Database
  const PROPOSTAS_DB_ID = "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";
  const ss = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
  const sheet = ss.getSheetByName("DB-Propostas_Valores");
  const data = sheet.getDataRange().getValues();
  
  const headers = data[0].map(h => String(h).trim().toLowerCase());
  const cEst = headers.findIndex(h => h.includes('estado')) > -1 ? headers.findIndex(h => h.includes('estado')) : 4;
  
  let found = false;
  for (let i = 1; i < data.length; i++) {
    let rowId = String(data[i][0]).trim().toLowerCase();
    if (rowId.includes(' - ')) rowId = rowId.split(' - ')[0].trim();
    
    if (rowId === searchId) {
      Logger.log("2. STATUS NA BASE DE DADOS: " + data[i][cEst]);
      found = true;
      break;
    }
  }
  
  if (!found) {
    Logger.log("2. STATUS NA BASE DE DADOS: Proposta não encontrada!");
  }
  Logger.log("--- FIM DO DIAGNÓSTICO ---");
}



// BUST CACHE