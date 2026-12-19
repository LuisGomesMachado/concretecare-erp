#!/usr/bin/env node
/**
 * ConcreteCare ERP — Wave 0 Google Sheets -> Supabase ETL Migration Script
 * Zero external dependencies (uses Node.js built-in crypto & fetch).
 * Idempotent: safe to re-run for Wave 0 dry-runs and Waves 1-3 delta syncs.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "../..");

// =============================================================================
// 1. CONFIG & AUTH (SUPABASE + GOOGLE SHEETS SERVICE ACCOUNT)
// =============================================================================

function loadEnv(filePath) {
  const env = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([^=#]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim();
  }
  return env;
}

const ENV = loadEnv(path.join(ROOT, ".env.local"));
const SUPABASE_URL = ENV.SUPABASE_URL;
const SUPABASE_KEY = ENV.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("❌ Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}

const SA = JSON.parse(fs.readFileSync(path.join(ROOT, "google-service-account.json"), "utf8"));

const SPREADSHEETS = {
  ERP: "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E",
  PROPOSTAS: "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4",
  PIPELINE: "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0",
  INVENTORY: "1k16wNPCdje8kqTyFKxEl6CsWpcyfuJ1UZxec_L9mrsg"
};

const b64u = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function getGoogleToken() {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const c = b64u(JSON.stringify({
    iss: SA.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const sig = crypto.createSign("RSA-SHA256").update(`${h}.${c}`).sign(SA.private_key);
  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${h}.${c}.${b64u(sig)}`
    })
  });
  const data = await resp.json();
  if (!data.access_token) throw new Error("Google OAuth failed: " + JSON.stringify(data));
  return data.access_token;
}

async function fetchTabs(token, ssId, tabNames) {
  const ranges = tabNames.map((t) => encodeURIComponent(`'${t}'!A1:AZ5000`)).join("&ranges=");
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${ssId}/values:batchGet?ranges=${ranges}&majorDimension=ROWS`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const d = await r.json();
  if (!d.valueRanges) throw new Error(`batchGet failed for ${ssId}: ${JSON.stringify(d).slice(0, 300)}`);
  const out = {};
  for (let i = 0; i < tabNames.length; i++) {
    const vals = d.valueRanges[i]?.values || [];
    const headers = vals[0] || [];
    const rows = vals.slice(1).filter((row) => row.some((c) => String(c || "").trim() !== ""));
    out[tabNames[i]] = { headers, rows };
  }
  return out;
}

async function sbRequest(endpoint, { method = "GET", body = null, prefer = "" } = {}) {
  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    "Content-Type": "application/json"
  };
  if (prefer) headers.Prefer = prefer;
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Supabase ${method} ${endpoint} HTTP ${resp.status}: ${text.slice(0, 400)}`);
  }
  return text ? JSON.parse(text) : [];
}

async function sbUpsert(table, rows, onConflict, batchSize = 200) {
  if (!rows.length) return [];
  // Deduplicate by onConflict key(s) so PostgreSQL never hits 21000 duplicate-in-batch
  let deduped = rows;
  if (onConflict) {
    const keys = onConflict.split(",").map((k) => k.trim());
    const map = new Map();
    for (const row of rows) {
      const k = keys.map((col) => String(row[col] ?? "")).join("::");
      map.set(k, row);
    }
    deduped = [...map.values()];
  }
  // Normalize keys across all rows so PostgREST never throws PGRST102
  const allKeys = new Set();
  for (const row of deduped) Object.keys(row).forEach((k) => allKeys.add(k));
  const keyList = [...allKeys];
  const normalized = deduped.map((row) => {
    const out = {};
    for (const k of keyList) out[k] = row[k] === undefined ? null : row[k];
    return out;
  });
  const all = [];
  for (let i = 0; i < normalized.length; i += batchSize) {
    const chunk = normalized.slice(i, i + batchSize);
    const ep = onConflict ? `${table}?on_conflict=${encodeURIComponent(onConflict)}` : table;
    const prefer = onConflict ? "resolution=merge-duplicates,return=representation" : "return=representation";
    const res = await sbRequest(ep, { method: "POST", body: chunk, prefer });
    all.push(...res);
  }
  return all;
}

async function sbSelectAll(table, select = "*") {
  const all = [];
  let from = 0;
  const page = 1000;
  while (true) {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=${encodeURIComponent(select)}`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Range: `${from}-${from + page - 1}`
      }
    });
    if (!resp.ok) throw new Error(`Select ${table} failed: ${resp.status}`);
    const chunk = await resp.json();
    all.push(...chunk);
    if (chunk.length < page) break;
    from += page;
  }
  return all;
}

// =============================================================================
// 2. DATA-CLEANING & PARSING HELPERS
// =============================================================================

const str = (v) => String(v === null || v === undefined ? "" : v).trim();
const norm = (v) => str(v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
const cleanDigits = (v) => str(v).replace(/\D/g, "");

function parseNum(v, fallback = 0) {
  if (typeof v === "number") return isNaN(v) ? fallback : v;
  let s = str(v);
  if (!s) return fallback;
  s = s.replace(/[^0-9.,-]/g, "");
  if (!s) return fallback;
  if (s.includes(",") && s.includes(".")) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (s.includes(",")) {
    s = s.replace(",", ".");
  }
  const n = parseFloat(s);
  return isNaN(n) ? fallback : n;
}

function parsePct(v) {
  let s = str(v);
  if (!s) return 0;
  s = s.replace("%", "").trim();
  let n = parseNum(s, 0);
  if (n > 0 && n <= 1 && !str(v).includes("%")) n = n * 100;
  return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
}

function parseDateISO(v, preferUS = false) {
  const s = str(v);
  if (!s || s === "-" || s === "N/A") return null;
  // YYYY-MM-DD
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  // DD/MM/YYYY or MM/DD/YYYY
  m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (m) {
    let a = parseInt(m[1], 10), b = parseInt(m[2], 10), y = parseInt(m[3], 10);
    let day, month;
    if (preferUS) {
      if (a > 12) { day = a; month = b; } else { month = a; day = b; }
    } else {
      if (b > 12) { month = a; day = b; } else { day = a; month = b; }
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && y >= 1900 && y <= 2100) {
      return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  const d = new Date(s);
  if (!isNaN(d.getTime()) && d.getFullYear() >= 1900 && d.getFullYear() <= 2100) {
    return d.toISOString().slice(0, 10);
  }
  return null;
}

function parseTimestampISO(v, preferUS = false) {
  const s = str(v);
  if (!s || s === "-" || s === "N/A") return null;
  // Already ISO
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  // DD/MM/YYYY HH:mm(:ss) or MM/DD/YYYY HH:mm(:ss)
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    let a = parseInt(m[1], 10), b = parseInt(m[2], 10), y = parseInt(m[3], 10);
    let day, month;
    if (preferUS) {
      if (a > 12) { day = a; month = b; } else { month = a; day = b; }
    } else {
      if (b > 12) { month = a; day = b; } else { day = a; month = b; }
    }
    const hh = String(parseInt(m[4] || "0", 10)).padStart(2, "0");
    const mm = String(parseInt(m[5] || "0", 10)).padStart(2, "0");
    const ss = String(parseInt(m[6] || "0", 10)).padStart(2, "0");
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && y >= 1900 && y <= 2100) {
      const isoLocal = `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${hh}:${mm}:${ss}Z`;
      const d = new Date(isoLocal);
      return isNaN(d.getTime()) ? null : d.toISOString();
    }
  }
  const d = new Date(s);
  return (!isNaN(d.getTime()) && d.getFullYear() >= 1900) ? d.toISOString() : null;
}

function hashPinScrypt(pin) {
  const s = str(pin);
  if (!s) return null;
  const salt = crypto.createHash("sha256").update("cc-erp-pin-v1").digest("hex").slice(0, 16);
  const derived = crypto.pbkdf2Sync(s, salt, 100000, 32, "sha256").toString("hex");
  return `pbkdf2$100000$${salt}$${derived}`;
}

function deterministicUUID(seed) {
  const hash = crypto.createHash("sha256").update(String(seed)).digest("hex");
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}`;
}

function mapAppRole(cargo) {
  const c = norm(cargo);
  if (c.includes("admin") || c.includes("ceo") || c.includes("dire") || c.includes("gerente")) return "admin";
  if (c.includes("coord") || c.includes("gestor")) return "coordenador";
  if (c.includes("rh") || c.includes("office") || c.includes("orcament") || c.includes("comercial") || c.includes("financeir") || c.includes("administrativ")) return "office";
  return "operacional";
}

function mapResourceCategory(typeLabel, code) {
  const t = norm(typeLabel);
  const idUp = str(code).toUpperCase();
  if (t.includes("mao de obra") || t.includes("labor") || t.includes("equipa") || idUp.startsWith("MO-")) return "labor";
  if (t.includes("ferramenta") || idUp.startsWith("F-")) return "tool";
  if (t.includes("equipamento") || t.includes("maquina") || idUp.startsWith("E-") || idUp.startsWith("EQ-")) return "equipment";
  if (t.includes("veiculo") || idUp.startsWith("V-")) return "vehicle";
  if (t.includes("subempreit")) return "subcontract";
  if (t.includes("material") || t.includes("produto") || idUp.startsWith("P-")) return "consumable_material";
  return "other";
}

function mapQuoteStatus(raw) {
  const s = norm(raw);
  if (s.includes("nao iniciad")) return "nao_iniciada";
  if (s.includes("estudo")) return "em_estudo";
  if (s.includes("revis")) return "em_revisao";
  if (s.includes("pendente") || s.includes("aprovacao interna")) return "pendente_aprovacao";
  if (s.includes("aprovad")) return "aprovado_tecnico";
  if (s.includes("suspens")) return "envio_suspenso";
  if (s.includes("arquiv")) return "arquivado";
  return "rascunho";
}

function mapProposalStatus(raw) {
  const s = norm(raw);
  if (s.includes("aguardar proposta")) return "aguardar_proposta";
  if (s.includes("estudo")) return "em_estudo_comercial";
  if (s.includes("aguardar aprov")) return "aguardar_aprovacao";
  if (s.includes("eminente")) return "eminente";
  if (s.includes("adjudic") || s.includes("ganh") || s.includes("execu") || s.includes("produ") || s.includes("conclu") || s.includes("terminad") || s.includes("pago")) return "adjudicada";
  if (s.includes("caduc")) return "caducada";
  if (s.includes("rejeit") || s.includes("rechaz")) return "rejeitada";
  if (s.includes("perdid")) return "perdida";
  if (s.includes("anul") || s.includes("cancel")) return "anulada";
  if (s.includes("enviad") || s.includes("valid")) return "enviada";
  return "rascunho";
}

function mapObraStatus(raw) {
  const s = norm(raw);
  if (s.includes("cancel") || s.includes("removid") || s.includes("duplicad")) return "cancelada";
  if (s.includes("garantia")) return "garantia";
  if (s === "pago") return "pago";
  if (s.includes("conclu") || s.includes("terminad")) return "concluida";
  if (s.includes("vencid")) return "faturado_vencido";
  if (s.includes("aguarda pagamento") || s.includes("faturas enviadas")) return "faturado_aguarda_pagamento";
  if (s.includes("faturas por emitir")) return "faturas_por_emitir";
  if (s.includes("termo") && s.includes("assin")) return "termo_entrega_assinado";
  if (s.includes("termo") && s.includes("enviad")) return "termo_entrega_enviado";
  if (s.includes("termo")) return "termo_entrega_pendente";
  if (s.includes("autos e entregas") || s.includes("auto cliente") || s.includes("auto por") || s.includes("proposta auto")) return "autos_e_entregas";
  if (s.includes("execu") || s.includes("em curso") || s.includes("em produc")) return "em_execucao";
  if (s.includes("planead") || s.includes("preparada")) return "planeada";
  if (s.includes("prepar") || s.includes("enviado a produc")) return "em_preparacao";
  if (s.includes("fatura inicial")) return "fatura_inicial";
  if (s.includes("auto inicial")) return "auto_inicial";
  return "adjudicada";
}

function mapGpsStatus(raw) {
  const s = norm(raw);
  if (s.includes("fora do raio")) return "fora_do_raio";
  if (s.includes("sem sinal")) return "sem_sinal_gps";
  if (s.includes("sem gps")) return "obra_sem_gps";
  if (s.includes("remoto") || s.includes("sede")) return "remoto_sede";
  if (s.includes("kiosk")) return "kiosk";
  return "valido";
}

function mapTaskStatus(raw) {
  const s = norm(raw);
  if (s.includes("conclu") || s.includes("terminad")) return "concluida";
  if (s.includes("suspens")) return "suspensa";
  if (s.includes("falta")) return "falta";
  if (s.includes("por iniciar")) return "por_iniciar";
  return "em_curso";
}

function parseCoords(raw) {
  const s = str(raw);
  if (!s || !s.includes(",")) return { lat: null, lng: null };
  const [a, b] = s.split(",").map((x) => parseFloat(x.trim()));
  if (!isNaN(a) && !isNaN(b) && (a !== 0 || b !== 0) && Math.abs(a) <= 90 && Math.abs(b) <= 180) {
    return { lat: a, lng: b };
  }
  return { lat: null, lng: null };
}

function extractDriveId(url) {
  const s = str(url);
  if (!s) return null;
  const m = s.match(/[-\w]{25,}/);
  return m ? m[0] : null;
}

// =============================================================================
// 3. MAIN ETL PIPELINE
// =============================================================================

async function main() {
  const startedAt = Date.now();
  const report = [];
  const quarantine = [];
  const addQuarantine = (ss, sheet, rowNum, reason, raw) => {
    quarantine.push({
      source_spreadsheet: ss,
      source_sheet: sheet,
      source_row_number: rowNum,
      error_reason: reason,
      raw_row_json: raw
    });
  };
  const logStep = (label, srcCount, loadedCount, qCount = 0) => {
    report.push({ label, srcCount, loadedCount, qCount });
    console.log(`  ✓ ${label.padEnd(32)} src=${String(srcCount).padStart(4)}  loaded=${String(loadedCount).padStart(4)}  quarantine=${qCount}`);
  };

  console.log("🚀 ConcreteCare Wave 0 ETL — Fetching live Google Sheets...");
  const gToken = await getGoogleToken();

  const [erp, prop, pipe, inv] = await Promise.all([
    fetchTabs(gToken, SPREADSHEETS.ERP, [
      "DB-Zonas", "DB-Cargos", "DB-Permissoes", "DB-Colaboradores", "DB-Clientes", "DB-Contactos", "DB-Projetos",
      "DB-WorkTypes", "DB-Elementos", "DB-Unidades", "DB-Fornecedores", "DB_Condicoes_Pagamento",
      "DB-Orcamentos_Linhas", "DB-Obras", "DB-Alocacoes", "DB-Zonas_Obra", "DB-Registo_Obra",
      "DB-Betonagens", "DB-Trabalhos_Extra", "DB-Checklists_Obra", "DB-Checklist_Obras", "DB-Checklist",
      "DB-Registos", "DB-Registos_Arquivo", "DB-Ausencias", "DB-Despesas", "DB-Medicoes",
      "DB-Medicoes_Proposta", "DB-FieldSync_Log", "Config_Logistica", "DB-Portal_Acessos"
    ]),
    fetchTabs(gToken, SPREADSHEETS.PROPOSTAS, [
      "DB-Orcamentos_Valores", "DB-Propostas_Valores", "DB-Propostas", "DB-Documentos",
      "DB-Email_Bodies", "DB-Custos_Indiretos"
    ]),
    fetchTabs(gToken, SPREADSHEETS.PIPELINE, [
      "DB_Atividades_Master", "DB_Master_Resources", "DB_Recipes"
    ]),
    fetchTabs(gToken, SPREADSHEETS.INVENTORY, [
      "DB-Locations", "DB-Movements"
    ])
  ]);
  console.log("✅ All 4 spreadsheets fetched.\n");

  // --- 1. LOOKUPS ---
  const zoneRows = [];
  const seenZones = new Set();
  for (const r of erp["DB-Zonas"].rows) {
    const name = str(r[0]);
    if (name && !seenZones.has(norm(name))) { seenZones.add(norm(name)); zoneRows.push({ name }); }
  }
  await sbUpsert("zones", zoneRows, "name");
  const zonesDb = await sbSelectAll("zones", "id,name");
  const zoneByName = new Map(zonesDb.map((z) => [norm(z.name), z.id]));
  logStep("zones", erp["DB-Zonas"].rows.length, zonesDb.length);

  // Job Titles
  const jtRows = [];
  const seenJt = new Set();
  for (const r of erp["DB-Cargos"].rows) {
    const name = str(r[1]);
    if (!name || seenJt.has(norm(name))) continue;
    seenJt.add(norm(name));
    const role = mapAppRole(name);
    jtRows.push({
      code: str(r[0]) || null,
      name,
      is_team_leader: norm(r[3]) === "sim",
      default_app_role: role,
      financial_cloak: role === "operacional"
    });
  }
  await sbUpsert("job_titles", jtRows, "name");
  const jtDb = await sbSelectAll("job_titles", "id,name");
  const jtByName = new Map(jtDb.map((j) => [norm(j.name), j.id]));
  logStep("job_titles", erp["DB-Cargos"].rows.length, jtDb.length);

  // Role Module Permissions
  const permHeaders = erp["DB-Permissoes"].headers;
  const permRows = [];
  for (const r of erp["DB-Permissoes"].rows) {
    const cat = str(r[0]);
    if (!cat) continue;
    let jtId = jtByName.get(norm(cat));
    if (!jtId) {
      const ins = await sbUpsert("job_titles", [{ name: cat, default_app_role: mapAppRole(cat) }], "name");
      if (ins[0]) { jtId = ins[0].id; jtByName.set(norm(cat), jtId); }
    }
    if (!jtId) continue;
    for (let c = 1; c < permHeaders.length; c++) {
      const mod = str(permHeaders[c]);
      if (!mod) continue;
      const val = str(r[c]).toUpperCase();
      permRows.push({ job_title_id: jtId, module_key: mod, can_access: val === "TRUE" || val === "SIM" || val === "1" });
    }
  }
  await sbUpsert("role_module_permissions", permRows, "job_title_id,module_key");
  logStep("role_module_permissions", erp["DB-Permissoes"].rows.length, permRows.length);

  // System Settings (Config_Logistica)
  if (erp["Config_Logistica"].rows.length > 0) {
    const r = erp["Config_Logistica"].rows[0];
    await sbUpsert("system_settings", [{
      key: "logistics_rates",
      value_json: {
        custo_alimentacao: parseNum(r[1], 25),
        custo_alojamento: parseNum(r[2], 75),
        custo_km: parseNum(r[3], 0.4)
      },
      description: "Migrated from Config_Logistica"
    }], "key");
  }

  // Work Types, Elements, Units
  const wtRows = erp["DB-WorkTypes"].rows.map((r, i) => ({
    code: String(i + 1).padStart(2, "0"),
    name: str(r[0]),
    code_range_min: (i + 1) * 100,
    code_range_max: (i + 1) * 100 + 99,
    sort_order: i + 1
  })).filter((x) => x.name);
  await sbUpsert("work_types", wtRows, "name");
  const wtDb = await sbSelectAll("work_types", "id,name,code");
  const wtByName = new Map(wtDb.map((w) => [norm(w.name), w.id]));
  logStep("work_types", erp["DB-WorkTypes"].rows.length, wtDb.length);

  const elRows = [...new Set(erp["DB-Elementos"].rows.map((r) => str(r[0])).filter(Boolean))].map((name) => ({ name }));
  await sbUpsert("structural_elements", elRows, "name");
  const unRows = [...new Set(erp["DB-Unidades"].rows.map((r) => str(r[0])).filter(Boolean))].map((symbol) => ({ symbol }));
  await sbUpsert("units", unRows, "symbol");

  // Suppliers
  const supRows = [];
  const seenSup = new Set();
  for (let i = 0; i < erp["DB-Fornecedores"].rows.length; i++) {
    const r = erp["DB-Fornecedores"].rows[i];
    const name = str(r[1]);
    if (!name || seenSup.has(norm(name))) continue;
    seenSup.add(norm(name));
    const lang = ["PT", "ES", "EN"].includes(str(r[6]).toUpperCase()) ? str(r[6]).toUpperCase() : "PT";
    supRows.push({
      supplier_code: str(r[0]) || `FORN-MIG-${i + 1}`,
      name,
      nif: str(r[2]) || null,
      email: str(r[3]) || null,
      phone: str(r[4]).replace(/^'/, "") || null,
      payment_conditions: str(r[5]) || null,
      language: lang
    });
  }
  await sbUpsert("suppliers", supRows, "name");
  const supDb = await sbSelectAll("suppliers", "id,name");
  const supByName = new Map(supDb.map((s) => [norm(s.name), s.id]));
  logStep("suppliers", erp["DB-Fornecedores"].rows.length, supDb.length);

  // Payment Terms
  const payRows = [];
  const seenPay = new Set();
  for (let i = 0; i < erp["DB_Condicoes_Pagamento"].rows.length; i++) {
    const r = erp["DB_Condicoes_Pagamento"].rows[i];
    const short_label = str(r[1]);
    if (!short_label || seenPay.has(norm(short_label))) continue;
    seenPay.add(norm(short_label));
    payRows.push({
      code: str(r[0]) || `PAY-${String(i + 1).padStart(3, "0")}`,
      short_label,
      long_clause_text: str(r[2]) || short_label,
      applicable_wt_codes: str(r[3]) ? str(r[3]).split(",").map((x) => x.trim()).filter(Boolean) : [],
      default_wt_codes: str(r[4]) ? str(r[4]).split(",").map((x) => x.trim()).filter(Boolean) : []
    });
  }
  await sbUpsert("payment_terms", payRows, "short_label");
  logStep("payment_terms", erp["DB_Condicoes_Pagamento"].rows.length, payRows.length);

  // Indirect Cost Types, Document Templates, Email Templates, Checklist Questions
  const indRows = prop["DB-Custos_Indiretos"].rows.filter((r) => str(r[1])).map((r, i) => ({
    code: str(r[0]) || `CI-${i + 1}`,
    name: str(r[1]),
    unit: str(r[2]) || "un",
    unit_cost: parseNum(r[3], 0),
    is_active: norm(r[5]) !== "inativo"
  }));
  await sbUpsert("indirect_cost_types", indRows, "name");

  const docTmplRows = [];
  const seenDt = new Set();
  for (const r of prop["DB-Documentos"].rows) {
    const name = str(r[0]), fid = str(r[1]);
    if (!name || !fid || seenDt.has(norm(name))) continue;
    seenDt.add(norm(name));
    docTmplRows.push({
      name,
      drive_file_id: fid,
      trigger_type: str(r[2]) || "MANUAL",
      trigger_values: str(r[3]) ? str(r[3]).split(",").map((x) => x.trim()).filter(Boolean) : []
    });
  }
  await sbUpsert("document_templates", docTmplRows, "name");

  const emailTmplRows = prop["DB-Email_Bodies"].rows.filter((r) => str(r[0])).map((r) => ({
    template_key: str(r[0]),
    subject_template: str(r[1]) || "(Sem Assunto)",
    body_template: str(r[2]) || ""
  }));
  await sbUpsert("email_templates", emailTmplRows, "template_key");

  // --- 2. EMPLOYEES (FULL 42-COLUMN DB-Colaboradores + COLLISION REPAIR) ---
  const empRows = [];
  const trustedDevices = [];
  const seenEmpEmail = new Set();
  for (let i = 0; i < erp["DB-Colaboradores"].rows.length; i++) {
    const r = erp["DB-Colaboradores"].rows[i];
    const fullName = str(r[1]);
    if (!fullName || norm(fullName) === "nome completo") continue;
    const empNum = parseInt(str(r[0]), 10) || (1000 + i);
    const cargo = str(r[2]);
    let email = str(r[4]).toLowerCase() || null;
    if (email && seenEmpEmail.has(email)) email = null;
    if (email) seenEmpEmail.add(email);

    // Repair Col Q/R vs AE/AF emergency contact collision
    const colQ = str(r[16]), colR = str(r[17]);
    const colAE = str(r[30]), colAF = str(r[31]);
    const colRIsPhone = /^\+?\d[\d\s-]{6,}$/.test(colR);
    const maritalStatus = colRIsPhone ? null : (colQ || null);
    const prefLang = colRIsPhone ? "PT" : (colR || "PT");
    const emergName = colAE || (colRIsPhone ? colQ : null) || null;
    const emergPhone = colAF || (colRIsPhone ? colR : null) || null;

    const statusRaw = norm(r[12]);
    const status = statusRaw.includes("inativ") ? "inactive" : statusRaw.includes("demit") || statusRaw.includes("sai") ? "terminated" : "active";

    empRows.push({
      employee_number: empNum,
      full_name: fullName,
      email,
      phone: str(r[6]) || null,
      job_title_id: jtByName.get(norm(cargo)) || null,
      app_role: mapAppRole(cargo),
      zone_id: zoneByName.get(norm(r[11])) || null,
      status,
      pin_hash: hashPinScrypt(r[3]),
      must_change_pin: !(str(r[3]).length >= 6 && /[a-zA-Z]/.test(str(r[3])) && /\d/.test(str(r[3]))),
      birth_date: parseDateISO(r[7]),
      hire_date: parseDateISO(r[14]),
      nationality: str(r[15]) || null,
      marital_status: maritalStatus,
      preferred_language: prefLang,
      gps_consent_accepted_at: str(r[8]) ? (parseTimestampISO(str(r[8]).replace(/^Aceite em:\s*/i, "").replace(/\s*via ERP$/i, "")) || new Date().toISOString()) : null,
      gps_consent_source: str(r[8]) ? "ERP" : null,
      id_doc_type: str(r[18]) || null,
      id_doc_number: str(r[19]) || null,
      id_doc_expiry: parseDateISO(r[20]),
      nif: str(r[23]) || null,
      niss: str(r[24]) || null,
      residence_permit_number: str(r[25]) || null,
      residence_permit_expiry: parseDateISO(r[26]),
      blood_type: str(r[28]) || null,
      allergies: str(r[29]) || null,
      emergency_contact_name: emergName,
      emergency_contact_phone: emergPhone,
      medical_exam_expiry: parseDateISO(r[32]),
      shirt_size: str(r[34]) || null,
      pants_size: str(r[35]) || null,
      shoe_size: str(r[36]) || null,
      drive_hr_folder_id: extractDriveId(r[5]),
      drive_hr_folder_url: str(r[5]).startsWith("http") ? str(r[5]) : null,
      profile_photo_path: str(r[13]) || null,
      kpi_atp_score: str(r[37]) && str(r[37]) !== "N/A" ? parseNum(r[37], null) : null,
      kpi_assiduidade_pct: str(r[38]) && str(r[38]) !== "N/A" ? parsePct(r[38]) : null,
      kpi_performance_pct: str(r[39]) && str(r[39]) !== "N/A" ? parsePct(r[39]) : null,
      kpi_qualidade_pct: str(r[40]) && str(r[40]) !== "N/A" ? parsePct(r[40]) : null,
      kpi_fiabilidade_pct: str(r[41]) && str(r[41]) !== "N/A" ? parsePct(r[41]) : null
    });

    if (str(r[9])) {
      trustedDevices.push({ empNum, device_id: str(r[9]) });
    }
  }
  await sbUpsert("employees", empRows, "employee_number");
  const empDb = await sbSelectAll("employees", "id,employee_number,full_name,email");
  const empByNum = new Map(empDb.map((e) => [String(e.employee_number), e.id]));
  const empByName = new Map(empDb.map((e) => [norm(e.full_name), e.id]));
  const empByRawId = new Map();
  for (const r of erp["DB-Colaboradores"].rows) {
    const rawId = str(r[0]).toUpperCase();
    const fullName = str(r[1]);
    const id = empByName.get(norm(fullName));
    if (rawId && id) empByRawId.set(rawId, id);
  }
  const empByFirstName = new Map();
  for (const e of empDb) {
    const fn = norm(e.full_name).split(" ")[0];
    if (fn && !empByFirstName.has(fn)) empByFirstName.set(fn, e.id);
  }
  const resolveEmp = (raw) => {
    const s = str(raw);
    if (!s) return null;
    return empByRawId.get(s.toUpperCase()) || empByNum.get(s) || empByName.get(norm(s)) || empByFirstName.get(norm(s).split(" ")[0]) || null;
  };

  // Auto-register "Coordenação" system record + historical former workers (status = 'terminated')
  // so 100% of historical attendance punches and field progress logs are preserved without polluting active dropdowns.
  const historicNames = new Map(); // normName -> displayName
  const collectHistoric = (raw) => {
    const s = str(raw);
    if (!s || /^\d+$/.test(s) || s.length < 3) return;
    if (/^pend\./i.test(s) || norm(s) === "colaborador" || norm(s) === "nome") return;
    if (!resolveEmp(s) && !historicNames.has(norm(s))) {
      historicNames.set(norm(s), s);
    }
  };
  for (const r of erp["DB-Registos"].rows) collectHistoric(r[1]);
  for (const r of erp["DB-Registos_Arquivo"].rows) collectHistoric(r[1]);
  for (const r of erp["DB-Registo_Obra"].rows) collectHistoric(r[4]);
  for (const r of erp["DB-Ausencias"].rows) collectHistoric(r[2]);

  if (historicNames.size > 0) {
    let histNum = 9000;
    const histRows = [];
    for (const [k, displayName] of historicNames.entries()) {
      const isSystem = k.includes("coordenacao") || k.includes("sistema") || k.includes("admin");
      histRows.push({
        employee_number: histNum++,
        full_name: displayName,
        app_role: isSystem ? "coordenador" : "operacional",
        status: isSystem ? "inactive" : "terminated",
        must_change_pin: false
      });
    }
    await sbUpsert("employees", histRows, "employee_number");
    const refreshed = await sbSelectAll("employees", "id,employee_number,full_name,email");
    for (const e of refreshed) {
      empByNum.set(String(e.employee_number), e.id);
      empByName.set(norm(e.full_name), e.id);
    }
  }
  logStep("employees (incl. historical)", erp["DB-Colaboradores"].rows.length, empByName.size);

  const devRows = trustedDevices
    .map((d) => ({ employee_id: empByNum.get(String(d.empNum)), device_id: d.device_id, verified_via: "migrated" }))
    .filter((d) => d.employee_id);
  if (devRows.length) await sbUpsert("user_trusted_devices", devRows, "employee_id,device_id");

  // --- 3. CATALOG: RESOURCES, ACTIVITIES, RECIPES ---
  const resRows = [];
  const seenRes = new Set();
  for (const r of pipe["DB_Master_Resources"].rows) {
    const code = str(r[0]);
    const name = str(r[2]);
    if (!code || !name || seenRes.has(code)) continue;
    seenRes.add(code);
    resRows.push({
      resource_code: code,
      category: mapResourceCategory(r[1], code),
      resource_type_label: str(r[1]) || null,
      name,
      unit: str(r[3]) || "un",
      unit_cost: parseNum(r[4], 0),
      supplier_id: supByName.get(norm(r[5])) || null,
      sale_unit: str(r[6]) || null,
      pack_quantity: parseNum(r[7], 1) || 1,
      pack_price: parseNum(r[8], 0),
      brand_notes: str(r[9]) || null,
      yield_ml: parseNum(r[10], 0),
      yield_m2: parseNum(r[11], 0),
      yield_m3: parseNum(r[12], 0)
    });
  }
  await sbUpsert("resources", resRows, "resource_code");
  const resDb = await sbSelectAll("resources", "id,resource_code,name");
  const resByCode = new Map(resDb.map((x) => [x.resource_code.toUpperCase(), x.id]));
  const resByName = new Map(resDb.map((x) => [norm(x.name), x.id]));
  logStep("resources", pipe["DB_Master_Resources"].rows.length, resDb.length);

  const actRows = [];
  const seenAct = new Set();
  for (const r of pipe["DB_Atividades_Master"].rows) {
    const code = str(r[0]);
    const name = str(r[1]);
    if (!code || !name || seenAct.has(code)) continue;
    seenAct.add(code);
    actRows.push({
      activity_code: code,
      system_id: str(r[5]) || null,
      work_type_id: wtByName.get(norm(r[4])) || null,
      name,
      description: str(r[2]) || null,
      unit: str(r[3]) || "m2",
      pvp_base: parseNum(r[6], 0),
      cost_material_base: parseNum(r[7], 0),
      cost_labor_base: parseNum(r[8], 0),
      cost_equipment_base: parseNum(r[9], 0),
      cost_direct_total: parseNum(r[10], 0),
      margin_pct: parseNum(r[11], 0)
    });
  }
  await sbUpsert("activities", actRows, "activity_code");
  const actDb = await sbSelectAll("activities", "id,activity_code,name");
  const actByCode = new Map(actDb.map((a) => [a.activity_code, a.id]));
  const actByName = new Map(actDb.map((a) => [norm(a.name), a.id]));
  logStep("activities", pipe["DB_Atividades_Master"].rows.length, actDb.length);

  const recMap = new Map();
  let recQ = 0;
  for (let i = 0; i < pipe["DB_Recipes"].rows.length; i++) {
    const r = pipe["DB_Recipes"].rows[i];
    const actId = actByCode.get(str(r[0])) || actByName.get(norm(r[1]));
    const resId = resByCode.get(str(r[2]).toUpperCase()) || resByName.get(norm(r[3]));
    if (!actId || !resId) {
      recQ++;
      addQuarantine("PIPELINE", "DB_Recipes", i + 2, `Missing FK (act=${str(r[0])}, res=${str(r[2])})`, r);
      continue;
    }
    recMap.set(`${actId}::${resId}`, { activity_id: actId, resource_id: resId, qty_per_unit: Math.max(0, parseNum(r[6], 0)) });
  }
  await sbUpsert("activity_recipes", [...recMap.values()], "activity_id,resource_id");
  logStep("activity_recipes", pipe["DB_Recipes"].rows.length, recMap.size, recQ);

  // --- 4. CRM: CLIENTS, CONTACTS, PROCESSES ---
  const cliRows = [];
  const seenCliCode = new Set();
  const seenNif = new Set();
  for (let i = 0; i < erp["DB-Clientes"].rows.length; i++) {
    const r = erp["DB-Clientes"].rows[i];
    const name = str(r[2]) || str(r[1]);
    if (!name) continue;
    let code = str(r[0]) || `CLI-MIG-${i + 1}`;
    if (seenCliCode.has(code)) code = `${code}-${i + 1}`;
    seenCliCode.add(code);

    let nif = str(r[3]) || null;
    if (nif) {
      const nifKey = nif.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (!nifKey || seenNif.has(nifKey)) nif = null;
      else seenNif.add(nifKey);
    }
    const ratingVal = parseNum(r[11], null);
    const closeDay = parseInt(str(r[13]), 10);
    const dueDays = parseInt(str(r[14]), 10);

    cliRows.push({
      client_code: code,
      internal_number: /^\d+$/.test(str(r[1])) ? parseInt(str(r[1]), 10) : null,
      name,
      nif,
      address: str(r[4]) || null,
      postal_code: str(r[5]) || null,
      city: str(r[6]) || null,
      email: str(r[7]) || null,
      phone: str(r[8]) || null,
      linkedin_url: str(r[9]) || null,
      client_class: str(r[10]) || null,
      rating: (ratingVal !== null && ratingVal >= 0 && ratingVal <= 5) ? ratingVal : null,
      categories: str(r[12]) ? str(r[12]).split(",").map((x) => x.trim()).filter(Boolean) : [],
      billing_close_day: (closeDay >= 1 && closeDay <= 31) ? closeDay : null,
      payment_due_days: (!isNaN(dueDays) && dueDays > 0 && dueDays <= 365) ? dueDays : 30,
      default_payment_terms: str(r[15]) || null
    });
  }
  // Deduplicate internal_number collisions before upsert
  const seenIntNum = new Set();
  for (const c of cliRows) {
    if (c.internal_number !== null) {
      if (seenIntNum.has(c.internal_number)) c.internal_number = null;
      else seenIntNum.add(c.internal_number);
    }
  }
  await sbUpsert("clients", cliRows, "client_code");
  const cliDb = await sbSelectAll("clients", "id,client_code,name");
  const cliByName = new Map(cliDb.map((c) => [norm(c.name), c.id]));
  const cliByCode = new Map(cliDb.map((c) => [c.client_code, c.id]));
  logStep("clients", erp["DB-Clientes"].rows.length, cliDb.length);

  // Contacts
  const cntRows = [];
  const seenCntCode = new Set();
  for (let i = 0; i < erp["DB-Contactos"].rows.length; i++) {
    const r = erp["DB-Contactos"].rows[i];
    const fullName = str(r[2]);
    if (!fullName) continue;
    let code = str(r[0]) || `CNT-MIG-${i + 1}`;
    if (seenCntCode.has(code)) code = `${code}-${i + 1}`;
    seenCntCode.add(code);
    const emails = str(r[5]).split(/[;,/\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@"));
    const ratingVal = parseNum(r[8], null);
    cntRows.push({
      contact_code: code,
      client_id: cliByCode.get(str(r[9])) || cliByName.get(norm(r[3])) || null,
      salutation: str(r[1]) || null,
      full_name: fullName,
      job_role: str(r[4]) || null,
      email: emails[0] || null,
      secondary_emails: emails.slice(1),
      phone: str(r[6]) || null,
      linkedin_url: str(r[7]) || null,
      rating: (ratingVal !== null && ratingVal >= 0 && ratingVal <= 5) ? ratingVal : null
    });
  }
  await sbUpsert("contacts", cntRows, "contact_code");
  const cntDb = await sbSelectAll("contacts", "id,full_name,email");
  const cntByName = new Map(cntDb.map((c) => [norm(c.full_name), c.id]));
  const cntByEmail = new Map(cntDb.filter((c) => c.email).map((c) => [c.email.toLowerCase(), c.id]));
  logStep("contacts", erp["DB-Contactos"].rows.length, cntDb.length);

  // Processes (DB-Projetos)
  const prjRows = [];
  const seenPrj = new Set();
  for (let i = 0; i < erp["DB-Projetos"].rows.length; i++) {
    const r = erp["DB-Projetos"].rows[i];
    const name = str(r[1]);
    if (!name) continue;
    let code = str(r[0]) || `PRJ-MIG-${i + 1}`;
    if (seenPrj.has(code)) code = `${code}-${i + 1}`;
    seenPrj.add(code);

    const phaseRaw = norm(r[16]);
    const phase = phaseRaw.includes("obra") ? "em_obra" : phaseRaw.includes("conclu") ? "concluido" : phaseRaw.includes("cancel") ? "cancelado" : "em_projeto";
    const prioRaw = str(r[17]).toUpperCase();
    const priority = ["P0", "P1", "P2", "P3"].includes(prioRaw) ? prioRaw : "P2";
    const lat = parseNum(r[21], null), lng = parseNum(r[22], null);

    prjRows.push({
      process_code: code,
      name,
      client_id: cliByName.get(norm(r[2])) || null,
      primary_contact_id: cntByName.get(norm(r[5])) || null,
      site_manager_contact_id: cntByName.get(norm(r[6])) || null,
      address: str(r[3]) || null,
      city: str(r[4]) || null,
      district: str(r[20]) || null,
      country: str(r[19]) || "Portugal",
      zone_id: zoneByName.get(norm(r[7])) || null,
      latitude: (lat !== null && Math.abs(lat) <= 90 && lat !== 0) ? lat : null,
      longitude: (lng !== null && Math.abs(lng) <= 180 && lng !== 0) ? lng : null,
      maps_url: str(r[23]).startsWith("http") ? str(r[23]) : null,
      promoter_name: str(r[8]) || null,
      promoter_contact: str(r[9]) || null,
      architecture_firm: str(r[10]) || null,
      architect_name: str(r[11]) || null,
      engineering_firm: str(r[12]) || null,
      engineer_name: str(r[13]) || null,
      supervision_firm: str(r[14]) || null,
      supervisor_name: str(r[15]) || null,
      phase,
      priority,
      source: str(r[18]) || null,
      is_urgent: str(r[26]).toUpperCase() === "TRUE",
      is_suspended: str(r[27]).toUpperCase() === "TRUE"
    });
  }
  await sbUpsert("processes", prjRows, "process_code");
  const prjDb = await sbSelectAll("processes", "id,process_code,name,client_id");
  const prjByCode = new Map(prjDb.map((p) => [p.process_code, p.id]));
  const prjByName = new Map(prjDb.map((p) => [norm(p.name), p.id]));
  const prjClientById = new Map(prjDb.map((p) => [p.id, p.client_id]));
  logStep("processes", erp["DB-Projetos"].rows.length, prjDb.length);

  // Ensure a fallback "Legacy / Unlinked" client & process exist only if needed for orphan references
  let fallbackClientId = cliByName.get(norm("Cliente Legado (A Classificar)"));
  if (!fallbackClientId) {
    const ins = await sbUpsert("clients", [{ client_code: "CLI-LEGACY", name: "Cliente Legado (A Classificar)" }], "client_code");
    fallbackClientId = ins[0].id;
  }

  // --- 5. COMMERCIAL: QUOTES, QUOTE LINES, PROPOSALS, MEASUREMENTS ---
  const qRows = [];
  const seenQ = new Set();
  let qQuar = 0;
  for (let i = 0; i < prop["DB-Orcamentos_Valores"].rows.length; i++) {
    const r = prop["DB-Orcamentos_Valores"].rows[i];
    const qCode = str(r[0]).split(" - ")[0].trim();
    if (!qCode || seenQ.has(qCode)) continue;
    let processId = prjByCode.get(str(r[11])) || prjByName.get(norm(r[2]));
    if (!processId && str(r[2])) {
      // Auto-create missing process stub so zero quotes are lost
      const stubCode = `PRJ-AUTO-${cleanDigits(qCode) || (i + 1)}`;
      const ins = await sbUpsert("processes", [{
        process_code: stubCode,
        name: str(r[2]),
        client_id: cliByName.get(norm(r[1])) || fallbackClientId
      }], "process_code");
      if (ins[0]) { processId = ins[0].id; prjByName.set(norm(r[2]), processId); }
    }
    if (!processId) {
      qQuar++;
      addQuarantine("PROPOSTAS", "DB-Orcamentos_Valores", i + 2, `Cannot resolve process for quote ${qCode}`, r);
      continue;
    }
    seenQ.add(qCode);
    const parts = qCode.split(".");
    let logJson = {};
    try { const parsed = JSON.parse(str(r[5]) || "{}"); if (parsed.logistica) logJson = parsed.logistica; } catch (_) {}
    qRows.push({
      quote_code: qCode,
      option_family_code: parts.length >= 3 ? `${parts[0]}.${parts[2]}` : qCode,
      process_id: processId,
      option_code: parts[2] || "A",
      revision_number: parseInt(parts[3], 10) || 1,
      quote_name: str(r[16]) || str(r[2]) || null,
      status: mapQuoteStatus(r[4]),
      zone_id: zoneByName.get(norm(r[8])) || null,
      concrete_pours_cnt: parseInt(str(r[10]), 10) || 0,
      total_meals: parseInt(str(r[12]), 10) || 0,
      total_nights: parseInt(str(r[13]), 10) || 0,
      total_trips: parseInt(str(r[14]), 10) || 0,
      total_km: parseNum(r[15], 0),
      logistics_json: logJson,
      total_pvp: parseNum(r[3], 0),
      author_id: resolveEmp(r[7])
    });
  }
  await sbUpsert("quotes", qRows, "quote_code");
  const qDb = await sbSelectAll("quotes", "id,quote_code,process_id");
  const qByCode = new Map(qDb.map((q) => [q.quote_code, q.id]));
  const qProcessByCode = new Map(qDb.map((q) => [q.quote_code, q.process_id]));
  logStep("quotes", prop["DB-Orcamentos_Valores"].rows.length, qDb.length, qQuar);

  // Quote Lines (delete+insert idempotent per run via deterministic UUID!)
  const qlRows = [];
  let qlQuar = 0;
  for (let i = 0; i < erp["DB-Orcamentos_Linhas"].rows.length; i++) {
    const r = erp["DB-Orcamentos_Linhas"].rows[i];
    const qRef = str(r[3]).split(" - ")[0].trim();
    const quoteId = qByCode.get(qRef);
    const actName = str(r[11]);
    if (!quoteId || !actName) {
      if (qRef && actName) {
        qlQuar++;
        addQuarantine("ERP", "DB-Orcamentos_Linhas", i + 2, `Quote ${qRef} not found in DB-Orcamentos_Valores`, r);
      }
      continue;
    }
    qlRows.push({
      id: deterministicUUID(`ql::${qRef}::${i}`),
      quote_id: quoteId,
      sort_order: i + 1,
      article_ref: str(r[19]) || null,
      activity_id: actByName.get(norm(actName)) || null,
      activity_name: actName,
      description: str(r[16]) || null,
      structural_element: str(r[18]) || null,
      unit: str(r[12]) || "m2",
      quantity: parseNum(r[13], 0),
      ferc_factor: parseNum(r[15], 1) || 1,
      estimated_hours: parseNum(r[17], 0),
      unit_cost: 0,
      unit_pvp: 0,
      notes: str(r[14]) || null
    });
  }
  await sbUpsert("quote_lines", qlRows, "id");
  logStep("quote_lines", erp["DB-Orcamentos_Linhas"].rows.length, qlRows.length, qlQuar);

  // Proposals (DB-Propostas_Valores + backfill from legacy DB-Propostas)
  const prRows = [];
  const seenPr = new Set();
  let prQuar = 0;
  for (let i = 0; i < prop["DB-Propostas_Valores"].rows.length; i++) {
    const r = prop["DB-Propostas_Valores"].rows[i];
    const pCode = str(r[0]).split(" - ")[0].trim();
    if (!pCode || seenPr.has(pCode)) continue;
    const baseQuoteCode = str(r[1]).split(" - ")[0].trim();
    const projNameCand = str(r[7]) || str(r[6]) || str(r[5]) || str(r[19]) || pCode;
    let processId = prjByCode.get(str(r[21])) || qProcessByCode.get(baseQuoteCode) || prjByName.get(norm(r[7])) || prjByName.get(norm(r[6]));
    if (!processId && projNameCand) {
      const stubCode = `PRJ-PC-${cleanDigits(pCode) || (i + 1)}`;
      const ins = await sbUpsert("processes", [{
        process_code: stubCode,
        name: projNameCand,
        client_id: cliByName.get(norm(r[5])) || cliByName.get(norm(r[3])) || fallbackClientId
      }], "process_code");
      if (ins[0]) { processId = ins[0].id; prjByName.set(norm(projNameCand), processId); }
    }
    if (!processId) {
      prQuar++;
      addQuarantine("PROPOSTAS", "DB-Propostas_Valores", i + 2, `Cannot resolve process for proposal ${pCode}`, r);
      continue;
    }
    seenPr.add(pCode);
    const totalVal = parseNum(r[11], 0) || parseNum(r[10], 0);
    const payCodes = str(r[16]) ? str(r[16]).split("|||").map((x) => x.trim()).filter(Boolean) : [];
    prRows.push({
      proposal_code: pCode,
      process_id: processId,
      quote_id: qByCode.get(str(r[1]).split(" - ")[0].trim()) || null,
      proposal_name: str(r[19]) || str(r[7]) || null,
      status: mapProposalStatus(r[4]),
      total_value: totalVal,
      payment_term_codes: payCodes,
      concrete_pours_cnt: parseInt(str(r[17]), 10) || 0,
      notes: str(r[12]) || null,
      commercial_owner_id: resolveEmp(r[3])
    });
  }
  await sbUpsert("proposals", prRows, "proposal_code");
  const prDb = await sbSelectAll("proposals", "id,proposal_code,process_id");
  const prByCode = new Map(prDb.map((p) => [p.proposal_code, p.id]));
  const prByDigits = new Map(prDb.filter((p) => cleanDigits(p.proposal_code).length >= 4).map((p) => [cleanDigits(p.proposal_code), p.id]));
  logStep("proposals", prop["DB-Propostas_Valores"].rows.length, prDb.length, prQuar);

  // Measurements (DB-Medicoes + DB-Medicoes_Proposta) — uniform keys for PostgREST
  const measRows = [];
  for (let i = 0; i < erp["DB-Medicoes"].rows.length; i++) {
    const r = erp["DB-Medicoes"].rows[i];
    const pid = prjByName.get(norm(r[1])) || prjByCode.get(str(r[1]));
    if (!pid) continue;
    measRows.push({
      id: deterministicUUID(`meas::${i}::${str(r[1])}::${str(r[3])}`),
      process_id: pid,
      measurement_kind: "takeoff",
      category: str(r[2]) || null,
      structural_element: null,
      description: str(r[3]) || null,
      volume_m3: parseNum(r[4], 0),
      area_m2: parseNum(r[5], 0),
      perimeter_ml: parseNum(r[6], 0)
    });
  }
  for (let i = 0; i < erp["DB-Medicoes_Proposta"].rows.length; i++) {
    const r = erp["DB-Medicoes_Proposta"].rows[i];
    const pid = prjByName.get(norm(r[1])) || prjByCode.get(str(r[1]));
    if (!pid) continue;
    measRows.push({
      id: deterministicUUID(`meas_p::${i}::${str(r[1])}::${str(r[2])}`),
      process_id: pid,
      measurement_kind: "proposal_summary",
      category: null,
      structural_element: str(r[2]) || null,
      description: null,
      volume_m3: parseNum(r[4], 0),
      area_m2: parseNum(r[3], 0),
      perimeter_ml: parseNum(r[5], 0)
    });
  }
  await sbUpsert("measurements", measRows, "id");
  logStep("measurements", erp["DB-Medicoes"].rows.length + erp["DB-Medicoes_Proposta"].rows.length, measRows.length);

  // --- 6. OPERATIONS: OBRAS, ALLOCATIONS, ZONES, LOGS, POURS, EXTRA WORKS, SYNC LOG ---
  const obRows = [];
  const seenOb = new Set();
  for (let i = 0; i < erp["DB-Obras"].rows.length; i++) {
    const r = erp["DB-Obras"].rows[i];
    const projName = str(r[3]);
    let obCode = str(r[5]) || str(r[0]) || `OBRA-MIG-${i + 1}`;
    if (!projName && !str(r[5])) continue;
    if (seenOb.has(obCode)) obCode = `${obCode}-${i + 1}`;
    seenOb.add(obCode);

    const pcBase = str(r[4]).split(" - ")[0].trim();
    const proposalId = prByCode.get(pcBase) || prByDigits.get(cleanDigits(pcBase)) || null;
    const processId = prjByCode.get(str(r[1])) || prjByName.get(norm(projName)) || null;
    const clientId = cliByName.get(norm(r[2])) || (processId ? prjClientById.get(processId) : null) || fallbackClientId;

    // Repair Col T/U status & Col W 3-way collision
    const statusRaw = str(r[20]) || str(r[19]);
    const coords = parseCoords(r[21]) .lat !== null ? parseCoords(r[21]) : parseCoords(r[20]);
    const colW = str(r[22]);
    let rating = null, notes = null;
    const starMatch = colW.match(/^(\d)\s*Estrelas/i);
    if (starMatch) rating = parseInt(starMatch[1], 10);
    else if (colW && !colW.startsWith("http")) notes = colW;

    const prioRaw = str(r[1]).toUpperCase();
    obRows.push({
      obra_code: obCode,
      legacy_obra_uid: (str(r[0]) && str(r[0]) !== obCode) ? str(r[0]) : null,
      process_id: processId,
      proposal_id: proposalId,
      client_id: clientId,
      project_name: projName || obCode,
      priority: ["P0", "P1", "P2", "P3"].includes(prioRaw) ? prioRaw : "P2",
      zone_id: zoneByName.get(norm(r[6])) || null,
      district: str(r[7]) || null,
      city: str(r[8]) || null,
      latitude: coords.lat,
      longitude: coords.lng,
      status: mapObraStatus(statusRaw),
      adjudicated_at: parseDateISO(r[9]),
      planned_start_date: parseDateISO(r[15]),
      actual_start_date: parseDateISO(r[16]),
      planned_end_date: parseDateISO(r[17]),
      actual_end_date: parseDateISO(r[18]),
      progress_pct: parsePct(r[19]),
      client_rating: rating,
      notes
    });
  }
  // Ensure legacy_obra_uid uniqueness
  const seenLegUid = new Set();
  for (const o of obRows) {
    if (o.legacy_obra_uid) {
      if (seenLegUid.has(o.legacy_obra_uid)) o.legacy_obra_uid = null;
      else seenLegUid.add(o.legacy_obra_uid);
    }
  }
  await sbUpsert("obras", obRows, "obra_code");
  const obDb = await sbSelectAll("obras", "id,obra_code,legacy_obra_uid,project_name");
  const obByCode = new Map();
  const obByName = new Map();
  for (const o of obDb) {
    obByCode.set(o.obra_code.toUpperCase(), o.id);
    if (o.legacy_obra_uid) obByCode.set(o.legacy_obra_uid.toUpperCase(), o.id);
    const d = cleanDigits(o.obra_code);
    if (d.length >= 4 && !obByCode.has(d)) obByCode.set(d, o.id);
    obByName.set(norm(o.project_name), o.id);
  }
  const resolveObra = (idRaw, nameRaw = "") => {
    const idS = str(idRaw).split(" - ")[0].trim();
    const idUp = idS.toUpperCase();
    return obByCode.get(idUp) || obByCode.get(cleanDigits(idS)) || obByName.get(norm(nameRaw)) || obByName.get(norm(idRaw)) || null;
  };
  logStep("obras", erp["DB-Obras"].rows.length, obDb.length);

  // Allocations (live header: 0:ID_Alocacao | 1:ID_Obra | 2:ID_Colaborador | 3:Papel | 4:Start | 5:End)
  const allocRows = [];
  let allocQ = 0;
  for (let i = 0; i < erp["DB-Alocacoes"].rows.length; i++) {
    const r = erp["DB-Alocacoes"].rows[i];
    const obraId = resolveObra(r[1], r[1]) || resolveObra(r[0], r[1]);
    const empId = resolveEmp(r[2]);
    if (!obraId || !empId) {
      allocQ++;
      addQuarantine("ERP", "DB-Alocacoes", i + 2, `Missing FK (obra=${str(r[1])}, emp=${str(r[2])})`, r);
      continue;
    }
    const roleRaw = norm(r[3]);
    const role = roleRaw.includes("lider") ? "lider_equipa" : roleRaw.includes("encarregado") ? "encarregado" : "operacional";
    let sd = parseDateISO(r[4]), ed = parseDateISO(r[5]);
    if (sd && ed && ed < sd) ed = sd;
    allocRows.push({
      id: deterministicUUID(`alloc::${i}::${str(r[0])}::${str(r[2])}`),
      obra_id: obraId,
      employee_id: empId,
      role,
      start_date: sd,
      end_date: ed
    });
  }
  await sbUpsert("obra_allocations", allocRows, "id");
  logStep("obra_allocations", erp["DB-Alocacoes"].rows.length, allocRows.length, allocQ);

  // Obra Zones (DB-Zonas_Obra)
  const ozRows = [];
  let ozQ = 0;
  for (let i = 0; i < erp["DB-Zonas_Obra"].rows.length; i++) {
    const r = erp["DB-Zonas_Obra"].rows[i];
    const obraId = resolveObra(r[0], r[1]);
    const actName = str(r[2]);
    if (!obraId || !actName) {
      ozQ++;
      addQuarantine("ERP", "DB-Zonas_Obra", i + 2, `Missing obra=${str(r[0])} / ${str(r[1])}`, r);
      continue;
    }
    ozRows.push({
      id: deterministicUUID(`oz::${str(r[10]) || `${str(r[0])}::${i}`}`),
      obra_id: obraId,
      activity_id: actByName.get(norm(actName)) || null,
      activity_name: actName,
      area_name: str(r[3]) || "Zona Única",
      planned_qty: parseNum(r[4], 0),
      unit: str(r[5]) || "m2",
      assigned_employee_id: resolveEmp(r[6]),
      planned_start_date: parseDateISO(r[7]),
      planned_end_date: parseDateISO(r[8])
    });
  }
  await sbUpsert("obra_zones", ozRows, "id");
  logStep("obra_zones", erp["DB-Zonas_Obra"].rows.length, ozRows.length, ozQ);

  // Field Work Logs (DB-Registo_Obra)
  const wlRows = [];
  let wlQ = 0;
  for (let i = 0; i < erp["DB-Registo_Obra"].rows.length; i++) {
    const r = erp["DB-Registo_Obra"].rows[i];
    const obraId = resolveObra(r[1], r[2]);
    const empId = resolveEmp(r[4]);
    const actName = str(r[7]) || "Atividade Terreno";
    if (!obraId || !empId) {
      wlQ++;
      addQuarantine("ERP", "DB-Registo_Obra", i + 2, `Missing FK (obra=${str(r[1])}/${str(r[2])}, emp=${str(r[4])})`, r);
      continue;
    }
    const notesStr = str(r[15]);
    const volM = notesStr.match(/Volume Aplicado:\s*([0-9.,]+)/i);
    const workDate = parseDateISO(r[3]) || parseDateISO(r[0]) || new Date().toISOString().slice(0, 10);
    const recAt = parseTimestampISO(r[0]) || `${workDate}T08:00:00Z`;
    wlRows.push({
      id: deterministicUUID(`wl::${i}::${str(r[0])}::${str(r[4])}`),
      obra_id: obraId,
      employee_id: empId,
      validated_by_id: resolveEmp(r[18]),
      work_date: workDate,
      area_name: str(r[6]) || null,
      activity_name: actName,
      duration_hours: parseNum(r[10], 0),
      status: mapTaskStatus(r[11]),
      progress_pct: parsePct(r[12]),
      qty_produced: parseNum(r[16], 0),
      volume_applied: volM ? parseNum(volM[1], null) : null,
      materials_notes: str(r[17]) || null,
      notes: notesStr || null,
      recorded_at: recAt,
      synced_at: recAt
    });
  }
  await sbUpsert("field_work_logs", wlRows, "id");
  logStep("field_work_logs", erp["DB-Registo_Obra"].rows.length, wlRows.length, wlQ);

  // Concrete Pours (DB-Betonagens)
  const pourRows = [];
  for (let i = 0; i < erp["DB-Betonagens"].rows.length; i++) {
    const r = erp["DB-Betonagens"].rows[i];
    const obraId = resolveObra(r[1], r[1]);
    if (!obraId) continue;
    const recAt = parseTimestampISO(r[0]) || new Date().toISOString();
    pourRows.push({
      id: deterministicUUID(`pour::${i}::${str(r[0])}`),
      obra_id: obraId,
      activity_name: str(r[2]) || null,
      area_name: str(r[3]) || null,
      recorded_by_id: resolveEmp(r[4]),
      truck_plate: str(r[5]) || null,
      volume_m3: Math.max(0, parseNum(r[6], 0)),
      concrete_type: str(r[7]) || null,
      discharge_type: str(r[12]) || null,
      temperature_c: str(r[13]) ? parseNum(r[13], null) : null,
      slump_cm: str(r[14]) ? parseNum(r[14], null) : null,
      specimens_count: parseInt(str(r[15]), 10) || null,
      samples_notes: str(r[16]) || null,
      additive_used: str(r[18]) || null,
      recorded_at: recAt,
      synced_at: recAt
    });
  }
  await sbUpsert("concrete_pours", pourRows, "id");
  logStep("concrete_pours", erp["DB-Betonagens"].rows.length, pourRows.length);

  // Extra Works
  const ewRows = [];
  for (let i = 0; i < erp["DB-Trabalhos_Extra"].rows.length; i++) {
    const r = erp["DB-Trabalhos_Extra"].rows[i];
    const obraId = resolveObra(r[1], r[2]);
    if (!obraId) continue;
    const recAt = parseTimestampISO(r[0]) || new Date().toISOString();
    ewRows.push({
      id: deterministicUUID(`ew::${i}::${str(r[0])}`),
      obra_id: obraId,
      activity_name: str(r[3]) || "Trabalho Extra",
      area_name: str(r[4]) || null,
      reported_by_id: resolveEmp(r[5]),
      extra_qty: parseNum(r[6], 0),
      notes: str(r[7]) || null,
      recorded_at: recAt,
      synced_at: recAt
    });
  }
  await sbUpsert("extra_works", ewRows, "id");
  logStep("extra_works", erp["DB-Trabalhos_Extra"].rows.length, ewRows.length);

  // FieldSync Log (DB-FieldSync_Log)
  const fsRows = [];
  for (const r of erp["DB-FieldSync_Log"].rows) {
    const eid = str(r[0]);
    if (!/^[0-9a-f-]{36}$/i.test(eid)) continue;
    let payload = {};
    try { payload = JSON.parse(str(r[8]) || "{}"); } catch (_) {}
    fsRows.push({
      event_id: eid,
      event_type: str(r[1]) || "UNKNOWN",
      employee_id: resolveEmp(r[2]),
      recorded_at: parseTimestampISO(r[3]) || new Date().toISOString(),
      synced_at: parseTimestampISO(r[4]) || new Date().toISOString(),
      client_task_id: /^[0-9a-f-]{36}$/i.test(str(r[5])) ? str(r[5]) : null,
      status: str(r[7]).toUpperCase() === "OK" ? "ok" : "error",
      result_payload: payload
    });
  }
  await sbUpsert("field_sync_events", fsRows, "event_id");
  logStep("field_sync_events", erp["DB-FieldSync_Log"].rows.length, fsRows.length);

  // --- 7. HR: ATTENDANCE PUNCHES (DB-Registos + DB-Registos_Arquivo) & LEAVE ---
  const punchRows = [];
  let punchQ = 0;
  const ingestPunches = (rows, sheetName, isArchive) => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const empId = resolveEmp(r[1]);
      if (!empId) {
        punchQ++;
        addQuarantine("ERP", sheetName, i + 2, `Unknown employee: ${str(r[1])}`, r);
        continue;
      }
      // Handle 9-col vs 12-col archive shift: if r[2] looks like an email, it's 12-col format
      const hasEmailCol = str(r[2]).includes("@") || !isArchive;
      const obraRaw = hasEmailCol ? str(r[3]) : str(r[2]);
      const evtRaw = hasEmailCol ? str(r[4]) : str(r[3]);
      const coordsRaw = hasEmailCol ? str(r[5]) : str(r[4]);
      const distRaw = hasEmailCol ? str(r[7]) : str(r[6]);
      const statusRaw = hasEmailCol ? str(r[8]) : str(r[7]);
      const alocRaw = hasEmailCol ? str(r[9]) : str(r[8]);
      const recByRaw = hasEmailCol ? str(r[11]) : "";

      const recAt = parseTimestampISO(r[0], true);
      if (!recAt) {
        punchQ++;
        addQuarantine("ERP", sheetName, i + 2, `Invalid timestamp: ${str(r[0])}`, r);
        continue;
      }
      const isHq = norm(obraRaw).includes("sede") || norm(obraRaw).includes("estaleiro") || !obraRaw;
      const obraId = isHq ? null : resolveObra(obraRaw, obraRaw.split(" - ").slice(1).join(" - "));
      const coords = parseCoords(coordsRaw);
      let distMeters = null;
      if (distRaw) {
        const dm = parseNum(distRaw, null);
        if (dm !== null) distMeters = distRaw.toLowerCase().includes("km") ? Math.round(dm * 1000) : Math.round(dm);
      }
      const gpsStatus = mapGpsStatus(statusRaw);
      punchRows.push({
        id: deterministicUUID(`punch::${sheetName}::${i}::${recAt}::${empId}`),
        employee_id: empId,
        recorded_by_id: resolveEmp(recByRaw) || empId,
        obra_id: obraId,
        is_hq_or_remote: isHq,
        event_type: norm(evtRaw).includes("said") ? "saida" : "entrada",
        latitude: coords.lat,
        longitude: coords.lng,
        distance_meters: distMeters,
        gps_status: gpsStatus,
        is_flagged: gpsStatus === "fora_do_raio" || gpsStatus === "sem_sinal_gps",
        daily_allocation: alocRaw || null,
        recorded_at: recAt,
        synced_at: recAt
      });
    }
  };
  ingestPunches(erp["DB-Registos"].rows, "DB-Registos", false);
  ingestPunches(erp["DB-Registos_Arquivo"].rows, "DB-Registos_Arquivo", true);
  await sbUpsert("attendance_punches", punchRows, "id");
  logStep("attendance_punches", erp["DB-Registos"].rows.length + erp["DB-Registos_Arquivo"].rows.length, punchRows.length, punchQ);

  // Leave Requests
  const lrRows = [];
  for (let i = 0; i < erp["DB-Ausencias"].rows.length; i++) {
    const r = erp["DB-Ausencias"].rows[i];
    const empId = resolveEmp(r[2]);
    const absDate = parseDateISO(r[3]);
    if (!empId || !absDate) continue;
    lrRows.push({
      request_code: str(r[0]) || `AUS-MIG-${i + 1}`,
      employee_id: empId,
      absence_date: absDate,
      reason: str(r[4]) || "Ausência",
      notes: str(r[5]) || null,
      coord_status: norm(r[6]).includes("notific") ? "notificado" : "pendente",
      hr_status: norm(r[7]).includes("aprov") ? "aprovado" : norm(r[7]).includes("rejeit") ? "rejeitado" : "pendente"
    });
  }
  await sbUpsert("leave_requests", lrRows, "request_code");
  logStep("leave_requests", erp["DB-Ausencias"].rows.length, lrRows.length);

  // --- 8. WAREHOUSE: LOCATIONS, TRANSPORT GUIDES & STOCK MOVEMENTS ---
  const locRows = [];
  const seenLoc = new Set();
  for (let i = 0; i < inv["DB-Locations"].rows.length; i++) {
    const r = inv["DB-Locations"].rows[i];
    const name = str(r[2]);
    if (!name || seenLoc.has(norm(name))) continue;
    seenLoc.add(norm(name));
    const t = norm(r[1]);
    const locType = t.includes("van") ? "van" : t.includes("job") || t.includes("obra") ? "job_site" : t.includes("ext") ? "external" : "warehouse";
    const st = norm(r[3]);
    locRows.push({
      location_code: str(r[0]) || `LOC-MIG-${i + 1}`,
      location_type: locType,
      name,
      status: st.includes("clos") ? "closed" : st.includes("inativ") ? "inactive" : "active",
      legal_entity_name: str(r[4]) || null,
      legal_nif: str(r[5]) || null,
      hq_address: str(r[6]) || null,
      discharge_address: str(r[7]) || null
    });
  }
  // Auto-ensure every non-magic location referenced in DB-Movements exists
  const isMagicLoc = (s) => {
    const n = norm(s);
    return !n || n.includes("initial stock") || n.includes("purchase") || n.includes("quebra") || n.includes("ajuste") || n.includes("consum") || n.includes("aplicad");
  };
  let extraLocIdx = 1;
  for (const r of inv["DB-Movements"].rows) {
    for (const locName of [str(r[1]), str(r[2])]) {
      if (locName && !isMagicLoc(locName) && !seenLoc.has(norm(locName))) {
        seenLoc.add(norm(locName));
        locRows.push({
          location_code: `LOC-AUTO-${extraLocIdx++}`,
          location_type: resolveObra(locName, locName) ? "job_site" : "warehouse",
          name: locName,
          status: "active"
        });
      }
    }
  }
  await sbUpsert("locations", locRows, "name");
  const locDb = await sbSelectAll("locations", "id,name");
  const locByName = new Map(locDb.map((l) => [norm(l.name), l.id]));
  logStep("locations", inv["DB-Locations"].rows.length, locDb.length);

  // Split DB-Movements -> transport_guides + stock_movements
  const guideMap = new Map();
  const movRows = [];
  let movQ = 0;
  for (let i = 0; i < inv["DB-Movements"].rows.length; i++) {
    const r = inv["DB-Movements"].rows[i];
    const origem = str(r[1]), destino = str(r[2]);
    const itemId = str(r[3]), itemName = str(r[4]);
    const qty = parseNum(r[5], 0);
    if (qty <= 0 || (!itemId && !itemName)) continue;

    let resId = resByCode.get(itemId.toUpperCase()) || resByName.get(norm(itemName));
    if (!resId && (itemId || itemName)) {
      // Auto-register legacy resource so stock balance reconciles 100%
      const rCode = itemId || `LEG-RES-${i + 1}`;
      const ins = await sbUpsert("resources", [{
        resource_code: rCode,
        category: mapResourceCategory("", rCode),
        name: itemName || rCode,
        unit: "un"
      }], "resource_code");
      if (ins[0]) { resId = ins[0].id; resByCode.set(rCode.toUpperCase(), resId); }
    }
    if (!resId) {
      movQ++;
      addQuarantine("INVENTORY", "DB-Movements", i + 2, `Cannot resolve resource ${itemId}/${itemName}`, r);
      continue;
    }

    const origN = norm(origem), destN = norm(destino);
    let movType = "transfer";
    if (origN.includes("initial")) movType = "initial_stock";
    else if (origN.includes("purchase")) movType = "purchase";
    else if (destN.includes("consum") || destN.includes("aplicad")) movType = "site_consumption";
    else if (destN.includes("quebra") || destN.includes("ajuste")) movType = "adjustment_out";

    const origLocId = isMagicLoc(origem) ? null : (locByName.get(origN) || null);
    const destLocId = isMagicLoc(destino) ? null : (locByName.get(destN) || null);
    const statusRaw = norm(r[12]);
    const isConfirmed = statusRaw === "" || statusRaw === "recebido" || statusRaw === "entregue";
    const recAt = parseTimestampISO(r[0]) || new Date().toISOString();
    const gCode = str(r[11]);

    let guideId = null;
    if (gCode && gCode.startsWith("GT-")) {
      guideId = deterministicUUID(`gt::${gCode}`);
      if (!guideMap.has(gCode)) {
        guideMap.set(gCode, {
          id: guideId,
          guide_code: gCode,
          origin_location_id: origLocId,
          destination_location_id: destLocId,
          dispatched_by_name: str(r[6]) || null,
          received_by_name: str(r[7]) || null,
          receiver_role: str(r[8]) || null,
          status: isConfirmed ? "recebido" : "em_transito",
          dispatched_at: recAt
        });
      }
    }

    movRows.push({
      id: deterministicUUID(`mov::${i}::${recAt}::${itemId}::${qty}`),
      movement_type: movType,
      guide_id: guideId,
      obra_id: resolveObra(destino, destino) || resolveObra(origem, origem),
      origin_location_id: origLocId,
      destination_location_id: destLocId,
      resource_id: resId,
      quantity: qty,
      is_confirmed: isConfirmed,
      notes: gCode.startsWith("AJUSTE-") ? (str(r[13]) || null) : null,
      recorded_at: recAt,
      synced_at: recAt
    });
  }
  await sbUpsert("transport_guides", [...guideMap.values()], "guide_code");
  await sbUpsert("stock_movements", movRows, "id");
  logStep("transport_guides", guideMap.size, guideMap.size);
  logStep("stock_movements", inv["DB-Movements"].rows.length, movRows.length, movQ);

  // --- 9. FINANCE: EXPENSES ---
  const expRows = [];
  const expAllocRows = [];
  for (let i = 0; i < erp["DB-Despesas"].rows.length; i++) {
    const r = erp["DB-Despesas"].rows[i];
    const total = parseNum(r[5], 0);
    const invDate = parseDateISO(r[2]) || parseDateISO(r[0]) || new Date().toISOString().slice(0, 10);
    const expId = deterministicUUID(`exp::${i}::${str(r[0])}::${str(r[3])}`);
    expRows.push({
      id: expId,
      submitted_by_id: resolveEmp(r[1]),
      invoice_date: invDate,
      supplier_name: str(r[3]) || "Fornecedor",
      expense_type: str(r[4]) || "Outro",
      total_amount: Math.max(0, total),
      notes: str(r[8]) || null
    });
    const obraId = resolveObra(r[6], str(r[6]).split(" - ").slice(1).join(" - "));
    if (obraId) {
      expAllocRows.push({
        expense_id: expId,
        obra_id: obraId,
        allocated_amount: Math.max(0, parseNum(r[7], total))
      });
    }
  }
  await sbUpsert("expenses", expRows, "id");
  if (expAllocRows.length) await sbUpsert("expense_obra_allocations", expAllocRows, "expense_id,obra_id");
  logStep("expenses", erp["DB-Despesas"].rows.length, expRows.length);

  // --- 10. QUARANTINE ---
  if (quarantine.length) {
    // Clear previous unresolved dry-run quarantine rows before inserting fresh audit
    await sbRequest("migration_quarantine?resolved=eq.false", { method: "DELETE" });
    await sbUpsert("migration_quarantine", quarantine, null);
  }

  // Live Stock Balance Reconciliation Check
  const stockBalances = await sbSelectAll("v_stock_balances", "location_name,resource_code,qty_on_hand");

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log("\n=====================================================================");
  console.log(`✅ WAVE 0 ETL COMPLETE in ${elapsed}s`);
  console.log(`   Quarantined rows (preserved in public.migration_quarantine): ${quarantine.length}`);
  console.log(`   Live stock SKUs with non-zero balance (v_stock_balances):    ${stockBalances.length}`);
  console.log("=====================================================================");
}

main().catch((err) => {
  console.error("\n❌ ETL FAILED:", err.message);
  process.exit(1);
});
