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
var _currentUrl = ScriptApp.getService().getUrl();
var WEB_APP_URL = _currentUrl;

// 🚀 PUBLIC PORTAL URL (MUST BE HARDCODED OR DYNAMICALLY RESOLVED TO EXEC)
// If the app is run from the editor (/dev), we MUST fallback to a production URL 
// otherwise clients will receive a link requiring Google Login and script permission.
var PUBLIC_PORTAL_URL = _currentUrl.endsWith("/dev") 
    ? "https://script.google.com/macros/s/AKfycbwBKmX3a-w4t_TnGw7Q0xEn9t98fMKYGjqt16Jhs4zWasF3YUH8YnFxMPa-ISYg937i3Q/exec" 
    : _currentUrl;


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
  obraAutoInicial: "Auto Inicial"
};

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
