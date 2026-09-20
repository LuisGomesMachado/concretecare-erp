// =========================================================
// 🚀 ROUTER & TEMPLATE ENGINE
// =========================================================

// This helper function allows us to split HTML/CSS/JS into separate files
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function doGet(e) {
  // 🚀 PHASE 3: THE CLIENT PORTAL INTERCEPTOR
  if (e && e.parameter && e.parameter.portal) {
    let tmp = HtmlService.createTemplateFromFile('Client_Portal');
    tmp.propostaId = e.parameter.portal; // Pass the PC/Proposta ID securely to the HTML
    return tmp.evaluate()
      .setTitle('Adjudicação - ConcreteCare')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
  }

  // 🚀 THE NEW PUBLIC SIGNATURE INTERCEPTOR
  if (e && e.parameter && e.parameter.sign_doc) {
    let tmp = HtmlService.createTemplateFromFile('Client_Signature');
    tmp.obraId = e.parameter.sign_doc; // Pass the ID securely to the HTML
    return tmp.evaluate()
      .setTitle('Assinatura - Termo de Entrega')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
  }

  // If the URL has ?mode=tv at the end, load the TV Dashboard!
  if (e && e.parameter && e.parameter.mode === 'tv') {
    return HtmlService.createTemplateFromFile('TV_Dashboard')
      .evaluate()
      .setTitle('ConcreteCare - Painel Central')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
  }

  // 🚀 THE NEW STANDALONE BUILDER INTERCEPTOR (Multi-Monitor Mode)
  if (e && e.parameter && (e.parameter.mode === 'quote' || e.parameter.mode === 'proposal')) {
    let title = e.parameter.mode === 'quote' ? 'Orçamento Técnico' : 'Proposta Comercial';
    if (e.parameter.pc) title += ' - ' + e.parameter.pc; // Append the PC number to the Tab Title if it exists!
    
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
}

function getScriptUrl() {
  return ScriptApp.getService().getUrl();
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