#!/usr/bin/env node
/**
 * Syncs live Kanban Pipeline state from Google Sheets (`Pipeline` + `DB-Projetos` Col Y)
 * into Supabase `processes`, `quotes`, and `proposals` so both tabs
 * (Pipeline Orçamentação + Pipeline Comercial) match GAS 1-to-1.
 */
const fs = require("fs");
const crypto = require("crypto");

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    })
);
const sa = JSON.parse(fs.readFileSync("google-service-account.json", "utf8"));

const DB_SS_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
const PIPELINE_SS_ID = "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";

const norm = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

function b64u(x) {
  return Buffer.from(x).toString("base64url");
}

async function getGoogleToken() {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const c = b64u(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
      aud: sa.token_uri,
      iat: now,
      exp: now + 3600,
    })
  );
  const sig = crypto
    .sign("RSA-SHA256", Buffer.from(h + "." + c), sa.private_key)
    .toString("base64url");
  const r = await fetch(sa.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=" + h + "." + c + "." + sig,
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("Google token error: " + JSON.stringify(j));
  return j.access_token;
}

async function readSheet(token, ssId, range) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${ssId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`;
  const r = await fetch(url, { headers: { Authorization: "Bearer " + token } });
  const j = await r.json();
  if (j.error) throw new Error("Sheets error: " + JSON.stringify(j.error));
  return j.values || [];
}

async function sb(path, opts = {}) {
  const r = await fetch(env.SUPABASE_URL + "/rest/v1/" + path, {
    method: opts.method || "GET",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      ...(opts.prefer ? { Prefer: opts.prefer } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${opts.method || "GET"} ${path} (${r.status}): ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

function parseSheetDate(val) {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number" && val > 20000 && val < 70000) {
    // Excel / Google Sheets serial date (days since 1899-12-30)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(val) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (m) {
    const yr = m[3].length === 2 ? "20" + m[3] : m[3];
    return `${yr}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function parsePriority(val) {
  const s = String(val || "").toUpperCase();
  if (s.includes("P0")) return "P0";
  if (s.includes("P1")) return "P1";
  if (s.includes("P3")) return "P3";
  return "P2";
}

function parseNum(val) {
  if (typeof val === "number") return isFinite(val) ? val : 0;
  const s = String(val || "").replace(/[€\s]/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".");
  const n = parseFloat(s);
  return isFinite(n) ? n : 0;
}

function normalizeKanbanStage(raw) {
  const s = String(raw || "").trim();
  const low = s.toLowerCase();
  if (low === "válidas" || low === "validas" || low === "válida" || low === "valida" || low === "enviada" || low === "enviadas") return "Enviadas";
  if (low === "adjudicada" || low === "adjudicadas" || low === "ganha" || low === "auto inicial") return "Adjudicadas";
  if (low === "a aguardar proposta") return "A aguardar proposta";
  if (low === "em estudo comercial") return "Em Estudo Comercial";
  if (low === "eminentes" || low === "eminente") return "Eminentes";
  if (low === "rejeitadas" || low === "rejeitada" || low === "rechazada") return "Rejeitadas";
  if (low === "não iniciadas" || low === "nao iniciadas") return "Não Iniciadas";
  if (low === "em estudo orçamental" || low === "em estudo orcamental") return "Em Estudo orçamental";
  if (low === "em revisão" || low === "em revisao") return "Em Revisão";
  if (low === "em aprovação interna" || low === "em aprovacao interna") return "Em Aprovação Interna";
  if (low === "aprovados" || low === "aprovado") return "Aprovados";
  return s;
}

function mapProposalStatus(stage) {
  switch (stage) {
    case "A aguardar proposta": return "aguardar_proposta";
    case "Em Estudo Comercial": return "em_estudo_comercial";
    case "Enviadas": return "enviada";
    case "Eminentes": return "eminente";
    case "Adjudicadas": return "adjudicada";
    case "Rejeitadas": return "rejeitada";
    case "Caducadas": return "caducada";
    default: return "rascunho";
  }
}

function mapQuoteStatus(stage) {
  switch (stage) {
    case "Não Iniciadas": return "nao_iniciada";
    case "Em Estudo orçamental": return "em_estudo";
    case "Em Revisão": return "em_revisao";
    case "Em Aprovação Interna": return "pendente_aprovacao";
    case "Aprovados": return "aprovado_tecnico";
    default: return "rascunho";
  }
}

const ORC_STAGES = new Set([
  "Não Iniciadas",
  "Em Estudo orçamental",
  "Em Revisão",
  "Em Aprovação Interna",
  "Aprovados",
]);
const COM_STAGES = new Set([
  "A aguardar proposta",
  "Em Estudo Comercial",
  "Enviadas",
  "Eminentes",
  "Adjudicadas",
  "Rejeitadas",
]);

(async () => {
  const token = await getGoogleToken();

  // Load existing lookups from Supabase
  const [clients, processes, proposals, quotes] = await Promise.all([
    sb("clients?select=id,name&limit=1000"),
    sb("processes?select=id,process_code,name&limit=1000"),
    sb("proposals?select=id,proposal_code&limit=1000"),
    sb("quotes?select=id,quote_code&limit=1000"),
  ]);

  const clientByName = new Map(clients.map((c) => [norm(c.name), c.id]));
  const procByCode = new Map(processes.map((p) => [String(p.process_code).trim().toUpperCase(), p.id]));
  const procByName = new Map(processes.map((p) => [norm(p.name), p.id]));
  const propByCode = new Map(proposals.map((p) => [String(p.proposal_code).split(" - ")[0].trim().toUpperCase(), p]));
  const quoteByCode = new Map(quotes.map((q) => [String(q.quote_code).split(" - ")[0].trim().toUpperCase(), q]));

  // 1. Sync DB-Projetos Col Y (kanban_status) into public.processes
  const projRows = await readSheet(token, DB_SS_ID, "DB-Projetos!A2:Z1000");
  let procUpdated = 0;
  for (const r of projRows) {
    const code = String(r[0] || "").trim().toUpperCase();
    const kStatus = normalizeKanbanStage(r[24] || "");
    const procId = procByCode.get(code);
    if (procId && kStatus) {
      await sb(`processes?id=eq.${procId}`, {
        method: "PATCH",
        body: { kanban_status: kStatus },
      });
      procUpdated++;
    }
  }
  console.log(`Updated kanban_status on ${procUpdated} processes.`);

  // 2. Sync Pipeline sheet into proposals (commercial stages) and quotes (orçamentação stages)
  const pipeRows = await readSheet(token, PIPELINE_SS_ID, "Pipeline!A2:V1000");
  const propUpserts = new Map();
  const quoteUpserts = new Map();

  for (const r of pipeRows) {
    const rawPc = String(r[4] || "").trim();
    if (!rawPc) continue;
    const pcShort = rawPc.split(" - ")[0].trim();
    const pcKey = pcShort.toUpperCase();
    const stage = normalizeKanbanStage(r[8] || "");
    if (!ORC_STAGES.has(stage) && !COM_STAGES.has(stage)) continue;

    const clienteName = String(r[3] || "").trim();
    const projetoName = String(r[5] || "").trim();
    const localidade = String(r[7] || "").trim() || null;
    const valor = parseNum(r[9]);
    const priority = parsePriority(r[13]);
    const slaDate = parseSheetDate(r[14]);
    const acao = String(r[15] || "").trim() || null;
    const comentario = String(r[17] || "").trim() || null;
    const isUrgent = r[18] === true || String(r[18] || "").trim().toUpperCase() === "TRUE";
    const isSuspended = r[19] === true || String(r[19] || "").trim().toUpperCase() === "TRUE";
    const prjCode = String(r[21] || "").trim().toUpperCase();

    const clientId = clientByName.get(norm(clienteName)) || null;
    const processId = procByCode.get(prjCode) || procByName.get(norm(projetoName)) || null;

    if (COM_STAGES.has(stage)) {
      const existing = propByCode.get(pcKey);
      const codeToUse = existing ? existing.proposal_code : pcShort;
      propUpserts.set(codeToUse, {
        proposal_code: codeToUse,
        process_id: processId,
        client_id: clientId,
        project_name: projetoName || pcShort,
        city: localidade,
        status: mapProposalStatus(stage),
        kanban_stage: stage,
        total_value: valor,
        priority,
        sla_start_date: slaDate,
        action_note: acao,
        notes: comentario,
        is_urgent: isUrgent,
        is_suspended: isSuspended,
      });
    } else if (ORC_STAGES.has(stage)) {
      const existingQ = quoteByCode.get(pcKey);
      const codeToUse = existingQ ? existingQ.quote_code : pcShort;
      quoteUpserts.set(codeToUse, {
        quote_code: codeToUse,
        process_id: processId,
        client_id: clientId,
        project_name: projetoName || pcShort,
        city: localidade,
        status: mapQuoteStatus(stage),
        total_pvp: valor,
        priority,
        sla_start_date: slaDate,
        action_note: acao,
        notes: comentario,
        is_urgent: isUrgent,
        is_suspended: isSuspended,
      });
    }
  }

  // Upsert in batches
  const propList = Array.from(propUpserts.values());
  for (let i = 0; i < propList.length; i += 50) {
    await sb("proposals?on_conflict=proposal_code", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: propList.slice(i, i + 50),
    });
  }

  const quoteList = Array.from(quoteUpserts.values());
  for (let i = 0; i < quoteList.length; i += 50) {
    await sb("quotes?on_conflict=quote_code", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: quoteList.slice(i, i + 50),
    });
  }

  console.log(`Synced ${propList.length} commercial pipeline cards into proposals.`);
  console.log(`Synced ${quoteList.length} orçamentação pipeline cards into quotes.`);

  // Print summary by stage
  const pSummary = propList.reduce((m, x) => ((m[x.kanban_stage] = (m[x.kanban_stage] || 0) + 1), m), {});
  const qSummary = quoteList.reduce((m, x) => ((m[x.status] = (m[x.status] || 0) + 1), m), {});
  console.log("Commercial stages:", pSummary);
  console.log("Orçamentação stages:", qSummary);
})();
