// =============================================================================
// ConcreteCare ERP — Shared Schema-Aligned ERP Actions (v1.0 for Emma & APIs)
// =============================================================================
// Single source of truth for all ERP read/write actions against Supabase
// PostgreSQL (aligned with supabase/schema.sql) + Google Drive Vault archiving.
// =============================================================================

import {
  ALL_WORKSPACE_ACTIONS,
  buildWorkspaceGeminiTools,
  executeWorkspaceAction,
  isConcreteCareWorkspaceEmail,
  WORKSPACE_WRITE_ACTIONS,
} from "./google-workspace.ts";
import { base64ToUint8Array, encodePcm16MonoToOggOpus } from "./ogg-opus.ts";

export interface ErpCallerContext {
  employeeId?: string | null;
  displayName: string;
  email?: string | null;
  appRole: "admin" | "office" | "coordenador" | "operacional" | "cliente";
  jobTitleName?: string | null;
  allowedModules?: string[] | null;
  financialCloak: boolean;
  channel: "whatsapp" | "erp_web" | "email" | "webhook";
  pendingMedia?: {
    base64: string;
    mimeType: string;
    fileName?: string;
  } | null;
}

export const READ_ACTIONS = new Set([
  "getCatalog",
  "getDashboardSummary",
  "findClient",
  "findContact",
  "findProcess",
  "listProcesses",
  "getQuote",
  "listQuotes",
  "getProposal",
  "listProposals",
  "listObras",
  "getObra",
  "listDailyReports",
  "listSiteInspections",
  "listLocations",
  "getJobsiteInventory",
  "listTransportGuides",
  "listInvoices",
  "listExpenses",
  "listEmployees",
  "listLeaveRequests",
  "queryTable",
  "listKnowledgeEntries",
]);

export const WRITE_ACTIONS = new Set([
  "createClient",
  "updateClient",
  "createContact",
  "updateContact",
  "createProcess",
  "updateProcess",
  "createRFQWithDraftQuote",
  "updateDraftQuote",
  "renameQuote",
  "updateQuoteStatus",
  "createProposalFromQuote",
  "updateProposalStatus",
  "updateObra",
  "allocateTeam",
  "createTransportGuide",
  "createInvoice",
  "updateInvoiceStatus",
  "notifyEmployee",
  "createExpense",
  "updateLeaveRequest",
  "saveKnowledgeEntry",
  "startFieldTask",
  "finishFieldTask",
  ...WORKSPACE_WRITE_ACTIONS,
]);

// Actions that expose or mutate company financial data (blocked if financialCloak === true)
// Note: createExpense is intentionally excluded so field staff with the 'despesas' module can submit receipts.
export const FINANCIAL_ACTIONS = new Set([
  "getQuote",
  "listQuotes",
  "getProposal",
  "listProposals",
  "listInvoices",
  "listExpenses",
  "createRFQWithDraftQuote",
  "updateDraftQuote",
  "renameQuote",
  "updateQuoteStatus",
  "createProposalFromQuote",
  "updateProposalStatus",
  "createInvoice",
  "updateInvoiceStatus",
]);

// Maps each ERP action to the ERP module keys (from role_module_permissions) that grant access
const ACTION_REQUIRED_MODULES: Record<string, string[]> = {
  getDashboardSummary: ["dashboard"],
  getCatalog: ["inventario", "inventario-obra", "armazem", "orcamentos", "obras", "engenharia"],
  findClient: ["clientes", "projetos", "obras"],
  createClient: ["clientes"],
  updateClient: ["clientes"],
  findContact: ["contactos", "clientes", "projetos"],
  createContact: ["contactos", "clientes"],
  updateContact: ["contactos", "clientes"],
  findProcess: ["projetos", "pipeline", "orcamentos"],
  listProcesses: ["projetos", "pipeline", "orcamentos"],
  createProcess: ["projetos", "pipeline"],
  updateProcess: ["projetos", "pipeline"],
  listQuotes: ["orcamentos", "pipeline", "kpis-comerciais"],
  getQuote: ["orcamentos", "pipeline", "kpis-comerciais"],
  createRFQWithDraftQuote: ["orcamentos", "projetos"],
  updateDraftQuote: ["orcamentos"],
  renameQuote: ["orcamentos"],
  updateQuoteStatus: ["orcamentos"],
  listProposals: ["orcamentos", "pipeline", "kpis-comerciais"],
  getProposal: ["orcamentos", "pipeline", "kpis-comerciais"],
  createProposalFromQuote: ["orcamentos", "pipeline"],
  updateProposalStatus: ["orcamentos", "pipeline"],
  listObras: ["obras", "terreno", "inventario-obra"],
  getObra: ["obras", "terreno"],
  updateObra: ["obras"],
  allocateTeam: ["obras"],
  listDailyReports: ["obras", "terreno"],
  getDailyForemanBriefing: ["obras", "terreno"],
  startFieldTask: ["obras", "terreno"],
  finishFieldTask: ["obras", "terreno"],
  getDailyForemanSummary: ["obras", "dashboard"],
  listSiteInspections: ["projetos", "obras", "terreno"],
  listLocations: ["inventario", "inventario-obra", "armazem", "guia-transporte"],
  getJobsiteInventory: ["inventario", "inventario-obra", "armazem"],
  listTransportGuides: ["guia-transporte", "armazem"],
  createTransportGuide: ["guia-transporte", "armazem"],
  listInvoices: ["centro-custos", "admin-pipeline"],
  createInvoice: ["centro-custos", "admin-pipeline"],
  updateInvoiceStatus: ["centro-custos", "admin-pipeline"],
  listExpenses: ["despesas", "centro-custos"],
  createExpense: ["despesas"],
  listEmployees: ["rh", "assiduidade", "obras"],
  listLeaveRequests: ["rh", "assiduidade"],
  updateLeaveRequest: ["rh"],
  notifyEmployee: ["obras", "rh", "dashboard"],
};

// High-stakes actions requiring explicit user confirmation (Brain updates, deletions, & billing/proposals)
// Everyday actions (Calendar events, Tasks, Gmail drafts, Expenses, CRM, Obras, Guides) execute immediately!
export const CONFIRM_REQUIRED_ACTIONS = new Set([
  "saveKnowledgeEntry",
  "deleteCalendarEvent",
  "createProposalFromQuote",
  "updateProposalStatus",
  "createInvoice",
  "updateInvoiceStatus",
]);

// Actions restricted strictly to Admin users (e.g. modifying Emma's Corporate Brain)
export const ADMIN_ONLY_ACTIONS = new Set([
  "listKnowledgeEntries",
  "saveKnowledgeEntry",
]);

export const ALLOWED_QUERY_TABLES = new Set([
  "clients",
  "contacts",
  "processes",
  "quotes",
  "quote_lines",
  "proposals",
  "proposal_lines",
  "obras",
  "obra_allocations",
  "obra_zones",
  "daily_site_reports",
  "checklist_submissions",
  "locations",
  "resources",
  "transport_guides",
  "stock_movements",
  "invoices",
  "expenses",
  "expense_obra_allocations",
  "employees",
  "leave_requests",
  "activities",
  "work_types",
  "zones",
  "suppliers",
  "v_stock_balances",
  "v_kanban_pipeline",
  "v_obra_financial_summary",
]);

const FINANCIAL_TABLES = new Set([
  "quotes",
  "quote_lines",
  "proposals",
  "proposal_lines",
  "invoices",
  "expenses",
  "expense_obra_allocations",
  "v_obra_financial_summary",
]);

// =============================================================================
// SUPABASE REST HELPER
// =============================================================================

export async function sb(
  path: string,
  opts: { method?: string; body?: unknown; prefer?: string } = {},
) {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const r = await fetch(`${url}/rest/v1/${path}`, {
    method: opts.method || "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(opts.prefer ? { Prefer: opts.prefer } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`DB ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// =============================================================================
// GOOGLE DRIVE VAULT HELPER (FOR RECEIPT ARCHIVING)
// =============================================================================

const DRIVE_ROOTS: Record<string, string> = {
  clients: "10oRNGSAxFDuKbLZT49opFCOj086TAPgT",
  processes: "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU",
  proposals: "1rGmpZH53wxuL8ot81qdhnsBFuN22uJa5",
  guias: "1NNf_HJ_AoV41sa2kZGfMwmDIkRiZmTEq",
  expenses_internal: "1wpi_0PZ2gt_QhaSfrQE8RSCqOX8_887c",
  accounting: "1OFHN-pU-JSghvzQhXdxdxs3RgOk5MOxW",
  hr: "1xffmpyG6sfl5lxJYDdaYGxWH4zumUsYp",
};

function b64uBytes(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64uStr(str: string): string {
  return b64uBytes(new TextEncoder().encode(str));
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

let cachedDriveToken: { token: string; exp: number } | null = null;

async function getGoogleDriveToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedDriveToken && cachedDriveToken.exp > now + 60) {
    return cachedDriveToken.token;
  }
  const rawSa = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") || "";
  if (!rawSa) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON not configured");
  const sa = JSON.parse(rawSa);
  const header = b64uStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64uStr(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/drive",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    }),
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(`${header}.${claim}`),
    ),
  );
  const assertion = `${header}.${claim}.${b64uBytes(sig)}`;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${assertion}`,
  });
  const data = await r.json();
  if (!r.ok || !data.access_token) {
    throw new Error(`Drive OAuth failed: ${JSON.stringify(data).slice(0, 200)}`);
  }
  cachedDriveToken = { token: data.access_token, exp: now + Number(data.expires_in || 3600) };
  return data.access_token;
}

async function archiveReceiptToDrive(opts: {
  base64: string;
  mimeType: string;
  fileName: string;
  expenseId: string;
  uploadedBy?: string | null;
}): Promise<{ documentId: string; driveUrl: string } | null> {
  try {
    const token = await getGoogleDriveToken();
    const folderId = DRIVE_ROOTS.expenses_internal;
    const rawB64 = opts.base64.includes("base64,") ? opts.base64.split("base64,")[1] : opts.base64;
    const bin = atob(rawB64);
    const fileBytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) fileBytes[i] = bin.charCodeAt(i);

    const boundary = `emma_${crypto.randomUUID().replace(/-/g, "")}`;
    const meta = JSON.stringify({ name: opts.fileName, parents: [folderId] });
    const enc = new TextEncoder();
    const part1 = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
        `--${boundary}\r\nContent-Type: ${opts.mimeType}\r\n\r\n`,
    );
    const part2 = enc.encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(part1.length + fileBytes.length + part2.length);
    body.set(part1, 0);
    body.set(fileBytes, part1.length);
    body.set(part2, part1.length + fileBytes.length);

    const up = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,size,webViewLink",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    const uploaded = await up.json();
    if (!up.ok || !uploaded.id) {
      console.error("Drive upload failed:", uploaded);
      return null;
    }
    const driveUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
    const docs = await sb("documents", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          entity_type: "expense",
          entity_id: opts.expenseId,
          doc_category: "expense_receipt",
          storage_provider: "google_drive",
          drive_file_id: uploaded.id,
          drive_folder_id: folderId,
          drive_url: driveUrl,
          file_name: opts.fileName,
          mime_type: opts.mimeType,
          file_size_bytes: Number(uploaded.size || fileBytes.length),
          uploaded_by: opts.uploadedBy || null,
        },
      ],
    });
    const docId = docs?.[0]?.id;
    if (docId) {
      await sb(`expenses?id=eq.${opts.expenseId}`, {
        method: "PATCH",
        body: { receipt_doc_id: docId },
      });
      return { documentId: docId, driveUrl };
    }
    return null;
  } catch (err) {
    console.error("archiveReceiptToDrive error:", err);
    return null;
  }
}

async function archiveFieldPhotoToDrive(opts: {
  base64: string;
  mimeType: string;
  fileName: string;
  workLogId: string;
  docCategory: "photo_before" | "photo_after";
  obraFolderId?: string | null;
  uploadedBy?: string | null;
}): Promise<{ documentId: string; driveUrl: string } | null> {
  try {
    const token = await getGoogleDriveToken();
    const folderId = opts.obraFolderId || DRIVE_ROOTS.processes;
    const rawB64 = opts.base64.includes("base64,") ? opts.base64.split("base64,")[1] : opts.base64;
    const fileBytes = base64ToUint8Array(rawB64);

    const boundary = `emma_${crypto.randomUUID().replace(/-/g, "")}`;
    const meta = JSON.stringify({ name: opts.fileName, parents: [folderId] });
    const enc = new TextEncoder();
    const part1 = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
        `--${boundary}\r\nContent-Type: ${opts.mimeType}\r\n\r\n`,
    );
    const part2 = enc.encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(part1.length + fileBytes.length + part2.length);
    body.set(part1, 0);
    body.set(fileBytes, part1.length);
    body.set(part2, part1.length + fileBytes.length);

    const up = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,size,webViewLink",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    const uploaded = await up.json();
    if (!up.ok || !uploaded.id) {
      console.error("Field photo Drive upload failed:", uploaded);
      return null;
    }
    const driveUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
    const docs = await sb("documents", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          entity_type: "work_log",
          entity_id: opts.workLogId,
          doc_category: opts.docCategory,
          storage_provider: "google_drive",
          drive_file_id: uploaded.id,
          drive_folder_id: folderId,
          drive_url: driveUrl,
          file_name: opts.fileName,
          mime_type: opts.mimeType,
          file_size_bytes: Number(uploaded.size || fileBytes.length),
          uploaded_by: opts.uploadedBy || null,
        },
      ],
    });
    const docId = docs?.[0]?.id;
    return docId ? { documentId: docId, driveUrl } : null;
  } catch (err) {
    console.error("archiveFieldPhotoToDrive error:", err);
    return null;
  }
}

function getLisbonDateStr(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Lisbon",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function resolveObraLocation(obra: any): {
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  googleMapsUrl: string | null;
} {
  const rawAddr = obra?.address || obra?.processes?.address || null;
  const rawCity = obra?.city || obra?.processes?.city || null;
  const fullAddr = rawAddr
    ? rawCity && !String(rawAddr).toLowerCase().includes(String(rawCity).toLowerCase())
      ? `${rawAddr}, ${rawCity}`
      : String(rawAddr)
    : rawCity
      ? String(rawCity)
      : null;
  const latRaw = obra?.latitude ?? obra?.processes?.latitude ?? null;
  const lngRaw = obra?.longitude ?? obra?.processes?.longitude ?? null;
  const lat = latRaw !== null && latRaw !== undefined ? Number(latRaw) : null;
  const lng = lngRaw !== null && lngRaw !== undefined ? Number(lngRaw) : null;
  const hasGps = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);
  const googleMapsUrl = hasGps
    ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
    : fullAddr
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}`
      : null;
  return {
    address: fullAddr,
    latitude: hasGps ? lat : null,
    longitude: hasGps ? lng : null,
    googleMapsUrl,
  };
}

function isTeamLeaderRole(allocRole?: string | null, ctx?: ErpCallerContext): boolean {
  const r = String(allocRole || "").toLowerCase();
  if (r === "lider_equipa" || r === "lider" || r === "coordenador" || r === "encarregado") return true;
  if (ctx?.appRole === "admin" || ctx?.appRole === "coordenador") return true;
  const cargo = String(ctx?.jobTitleName || "").toLowerCase();
  return cargo.includes("encarregado") || cargo.includes("chefe") || cargo.includes("coordenador");
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// Lightweight JPEG EXIF GPS reader (extracts lat/lng if the image wasn't stripped by WhatsApp compression)
function extractJpegExifGps(bytes: Uint8Array): { latitude: number; longitude: number } | null {
  try {
    if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const segLen = view.getUint16(offset + 2, false);
      if (marker === 0xe1 && offset + 10 < bytes.length) {
        // Check "Exif\0\0"
        if (
          bytes[offset + 4] === 0x45 &&
          bytes[offset + 5] === 0x78 &&
          bytes[offset + 6] === 0x69 &&
          bytes[offset + 7] === 0x66
        ) {
          const tiffStart = offset + 10;
          const le = bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49;
          const ifd0Offset = tiffStart + view.getUint32(tiffStart + 4, le);
          const numEntries = view.getUint16(ifd0Offset, le);
          let gpsIfdOffset = 0;
          for (let i = 0; i < numEntries; i++) {
            const eOff = ifd0Offset + 2 + i * 12;
            if (view.getUint16(eOff, le) === 0x8825) {
              gpsIfdOffset = tiffStart + view.getUint32(eOff + 8, le);
              break;
            }
          }
          if (!gpsIfdOffset) return null;
          const gpsEntries = view.getUint16(gpsIfdOffset, le);
          let latRef = "N",
            lonRef = "E";
          let latVals: number[] | null = null,
            lonVals: number[] | null = null;
          const readRationals = (valOff: number) => {
            const arr: number[] = [];
            for (let k = 0; k < 3; k++) {
              const num = view.getUint32(valOff + k * 8, le);
              const den = view.getUint32(valOff + k * 8 + 4, le) || 1;
              arr.push(num / den);
            }
            return arr;
          };
          for (let i = 0; i < gpsEntries; i++) {
            const eOff = gpsIfdOffset + 2 + i * 12;
            const tag = view.getUint16(eOff, le);
            if (tag === 1) latRef = String.fromCharCode(bytes[eOff + 8]);
            if (tag === 3) lonRef = String.fromCharCode(bytes[eOff + 8]);
            if (tag === 2) latVals = readRationals(tiffStart + view.getUint32(eOff + 8, le));
            if (tag === 4) lonVals = readRationals(tiffStart + view.getUint32(eOff + 8, le));
          }
          if (latVals && lonVals) {
            let lat = latVals[0] + latVals[1] / 60 + latVals[2] / 3600;
            let lon = lonVals[0] + lonVals[1] / 60 + lonVals[2] / 3600;
            if (latRef === "S") lat = -lat;
            if (lonRef === "W") lon = -lon;
            if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) {
              return { latitude: Number(lat.toFixed(7)), longitude: Number(lon.toFixed(7)) };
            }
          }
        }
      }
      offset += 2 + segLen;
    }
  } catch {
    // Ignore malformed EXIF
  }
  return null;
}

// =============================================================================
// NORMALIZERS & RESOLVERS
// =============================================================================

function normText(v: unknown) {
  return String(v || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function normNif(v: unknown) {
  const s = String(v || "").trim().toUpperCase().replace(/[\s.\-]/g, "");
  return s.startsWith("PT") && /^\d+$/.test(s.slice(2)) ? s.slice(2) : s;
}

function countBy(arr: any[], key: string) {
  const out: Record<string, number> = {};
  for (const r of arr || []) {
    const k = String(r[key] || "other");
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

function sumBy(arr: any[], key: string) {
  return Number((arr || []).reduce((s, r) => s + Number(r[key] || 0), 0).toFixed(2));
}

async function resolveOrCreateClient(clientData: any) {
  const id = clientData?.id || clientData?.clientId;
  if (id) {
    const rows = await sb(`clients?id=eq.${encodeURIComponent(id)}&limit=1`);
    if (rows?.[0]) return rows[0];
  }
  const nif = normNif(clientData?.nif);
  if (nif) {
    const rows = await sb(`clients?nif=eq.${encodeURIComponent(nif)}&limit=1`);
    if (rows?.[0]) return rows[0];
  }
  const name = String(clientData?.name || clientData?.nome || "").trim();
  if (!name) return null;
  const byName = await sb(`clients?name=ilike.${encodeURIComponent(name)}&limit=1`);
  if (byName?.[0]) return byName[0];

  const code = `CLI-${Date.now().toString().slice(-5)}`;
  const created = await sb("clients", {
    method: "POST",
    prefer: "return=representation",
    body: [
      {
        client_code: code,
        name,
        nif: nif || null,
        email: clientData?.email || null,
        phone: clientData?.phone || clientData?.telefone || null,
        city: clientData?.city || clientData?.localidade || null,
        address: clientData?.address || clientData?.morada || null,
        postal_code: clientData?.postalCode || clientData?.postal_code || null,
      },
    ],
  });
  return created?.[0] || null;
}

async function resolveOrCreateContact(contactData: any, clientId: string | null) {
  const id = contactData?.id || contactData?.contactId;
  if (id) {
    const rows = await sb(`contacts?id=eq.${encodeURIComponent(id)}&limit=1`);
    if (rows?.[0]) return rows[0];
  }
  const email = String(contactData?.email || "").trim().toLowerCase();
  if (email) {
    const rows = await sb(`contacts?email=ilike.${encodeURIComponent(email)}&limit=1`);
    if (rows?.[0]) return rows[0];
  }
  const fullName = String(
    contactData?.full_name || contactData?.fullName || contactData?.name || contactData?.nome || "",
  ).trim();
  if (!fullName && !email) return null;

  const code = `CNT-${Date.now().toString().slice(-5)}`;
  const created = await sb("contacts", {
    method: "POST",
    prefer: "return=representation",
    body: [
      {
        contact_code: code,
        full_name: fullName || email,
        email: email || null,
        phone: contactData?.phone || contactData?.telemovel || contactData?.telefone || null,
        job_role: contactData?.job_role || contactData?.role || contactData?.cargo || null,
        salutation: contactData?.salutation || null,
        client_id: clientId || null,
      },
    ],
  });
  return created?.[0] || null;
}

async function lookupWorkTypeId(workTypeName: string | undefined): Promise<string | null> {
  if (!workTypeName) return null;
  const rows = await sb(`work_types?name=ilike.${encodeURIComponent(workTypeName.trim())}&limit=1`);
  return rows?.[0]?.id || null;
}

async function enrichQuoteLines(rawLines: any[]) {
  if (!Array.isArray(rawLines) || !rawLines.length) return [];
  const acts = await sb(
    "activities?select=id,activity_code,name,unit,cost_direct_total,pvp_base&is_active=eq.true&limit=1000",
  );
  const byId = new Map<string, any>();
  const byCode = new Map<string, any>();
  const byName = new Map<string, any>();
  for (const a of acts || []) {
    byId.set(a.id, a);
    if (a.activity_code) byCode.set(normText(a.activity_code), a);
    if (a.name) byName.set(normText(a.name), a);
  }
  return rawLines.map((l: any, i: number) => {
    const rawName = String(l.activityName || l.atividade || l.name || "Atividade").trim();
    const matched =
      (l.activityId && byId.get(l.activityId)) ||
      (l.activityCode && byCode.get(normText(l.activityCode))) ||
      byCode.get(normText(rawName.split(" - ")[0])) ||
      byName.get(normText(rawName));
    return {
      sort_order: i + 1,
      activity_id: matched?.id || l.activityId || null,
      activity_name: matched?.name || rawName,
      structural_element: l.structuralElement || l.elemento || null,
      unit: l.unit || l.unidade || matched?.unit || "m2",
      quantity: Number(l.quantity ?? l.qtd ?? 0),
      unit_cost: Number(l.unitCost ?? matched?.cost_direct_total ?? 0),
      unit_pvp: Number(l.unitPvp ?? matched?.pvp_base ?? 0),
    };
  });
}

// =============================================================================
// PERMISSION CHECK
// =============================================================================

export function checkPermission(action: string, params: any, ctx: ErpCallerContext): string | null {
  if (ctx.appRole === "cliente") {
    return "Acesso não autorizado para utilizadores externos.";
  }
  // Admins have full ERP access
  if (ctx.appRole === "admin") return null;

  if (ADMIN_ONLY_ACTIONS.has(action)) {
    return "Apenas Administradores podem alterar a Base de Conhecimento (cérebro) da Emma.";
  }

  if (ctx.financialCloak && FINANCIAL_ACTIONS.has(action)) {
    return `A ação '${action}' contém dados financeiros e não está disponível para o teu cargo (${ctx.jobTitleName || ctx.appRole}).`;
  }
  if (action === "queryTable") {
    if (ctx.financialCloak && FINANCIAL_TABLES.has(String(params?.table || ""))) {
      return `A tabela '${params?.table}' contém dados financeiros e não está disponível para o teu cargo.`;
    }
    if (ctx.appRole === "operacional") {
      return "Consultas genéricas diretas não estão disponíveis para o teu cargo.";
    }
  }

  // Enforce Cargo module permissions from role_module_permissions (when loaded)
  if (Array.isArray(ctx.allowedModules) && ctx.allowedModules.length > 0) {
    const normAllowed = new Set(ctx.allowedModules.map((m) => normText(m)));
    const reqMods = ACTION_REQUIRED_MODULES[action];
    if (reqMods && !reqMods.some((m) => normAllowed.has(normText(m)))) {
      return `A ação '${action}' não faz parte dos módulos autorizados para o teu cargo (${ctx.jobTitleName || ctx.appRole}).`;
    }
  }

  if (WRITE_ACTIONS.has(action) && ctx.appRole === "operacional") {
    const allowedOpWrites = new Set(["createExpense", "createTransportGuide"]);
    if (!allowedOpWrites.has(action)) {
      return `A ação de escrita '${action}' não está autorizada para o teu cargo (${ctx.jobTitleName || ctx.appRole}).`;
    }
  }
  return null;
}

// =============================================================================
// ACTION EXECUTOR (43 SCHEMA-ALIGNED ACTIONS)
// =============================================================================

export async function executeErpAction(
  action: string,
  p: any = {},
  ctx: ErpCallerContext,
): Promise<any> {
  if (ALL_WORKSPACE_ACTIONS.has(action)) {
    return await executeWorkspaceAction(action, p, ctx.email || "");
  }
  const permErr = checkPermission(action, p, ctx);
  if (permErr) return { ok: false, error: "FORBIDDEN", message: permErr };

  // 1. SYSTEM & CATALOG
  if (action === "getCatalog") {
    const q = String(p.query || p.search || "").trim().toLowerCase();
    const wtFilter = String(p.workType || p.work_type || "").trim().toLowerCase();
    const includeLocations = Boolean(p.includeLocations);

    const [workTypes, activities, zones, locations] = await Promise.all([
      sb("work_types?select=id,code,name&is_active=eq.true&order=sort_order"),
      sb("activities?select=id,activity_code,work_type_id,name,unit,cost_direct_total,pvp_base&is_active=eq.true&order=activity_code&limit=500"),
      sb("zones?select=name&is_active=eq.true&order=name"),
      includeLocations
        ? sb("locations?select=id,location_code,name,location_type,obra_id&status=eq.active&order=name")
        : Promise.resolve([]),
    ]);

    const wtById = new Map<string, any>();
    for (const wt of workTypes || []) wtById.set(wt.id, wt);

    let filteredActs = activities || [];
    if (wtFilter) {
      filteredActs = filteredActs.filter((a: any) => {
        const wt = wtById.get(a.work_type_id);
        const hay = `${wt?.code || ""} ${wt?.name || ""}`.toLowerCase();
        return hay.includes(wtFilter);
      });
    }
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      filteredActs = filteredActs.filter((a: any) => {
        const hay = `${a.activity_code || ""} ${a.name || ""}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
    }

    const compactActivities = filteredActs.map((a: any) =>
      ctx.financialCloak
        ? { code: a.activity_code, name: a.name, unit: a.unit }
        : {
            code: a.activity_code,
            name: a.name,
            unit: a.unit,
            pvp: a.pvp_base,
            cost: a.cost_direct_total,
          },
    );

    return {
      ok: true,
      action,
      canonicalElements: ["Fundações", "Muros", "Lajes", "Piscinas", "Fossos", "Tetos", "Colunas"],
      workTypes: (workTypes || []).map((w: any) => ({ code: w.code, name: w.name })),
      activitiesCount: compactActivities.length,
      activities: compactActivities,
      zones: (zones || []).map((z: any) => z.name),
      ...(includeLocations ? { locations } : {}),
    };
  }

  if (action === "getDashboardSummary") {
    const [procs, quotes, props, obras, invs, guides] = await Promise.all([
      sb("processes?select=id,phase,priority"),
      ctx.financialCloak ? Promise.resolve([]) : sb("quotes?select=id,status,total_pvp"),
      ctx.financialCloak ? Promise.resolve([]) : sb("proposals?select=id,status,total_value"),
      sb("obras?select=id,status,progress_pct"),
      ctx.financialCloak ? Promise.resolve([]) : sb("invoices?select=id,status,amount,due_at"),
      sb("transport_guides?select=id,status"),
    ]);
    return {
      ok: true,
      action,
      summary: {
        processes: { total: procs.length, byPhase: countBy(procs, "phase") },
        obras: { total: obras.length, byStatus: countBy(obras, "status") },
        transportGuides: {
          total: guides.length,
          inTransit: guides.filter((g: any) => g.status === "em_transito").length,
        },
        ...(ctx.financialCloak
          ? {}
          : {
              quotes: { total: quotes.length, byStatus: countBy(quotes, "status"), totalPvp: sumBy(quotes, "total_pvp") },
              proposals: { total: props.length, byStatus: countBy(props, "status"), totalValue: sumBy(props, "total_value") },
              invoices: {
                total: invs.length,
                byStatus: countBy(invs, "status"),
                totalBilled: sumBy(invs, "amount"),
                overdueTotal: sumBy(
                  invs.filter((i: any) => i.status === "vencido"),
                  "amount",
                ),
              },
            }),
      },
    };
  }

  // 2. CRM — CLIENTS, CONTACTS, PROCESSES
  if (action === "findClient") {
    const q = encodeURIComponent(`%${String(p.query || p.name || p.nif || "").trim()}%`);
    const rows = await sb(
      `clients?select=id,client_code,name,nif,email,phone,city,address,client_class&or=(name.ilike.${q},nif.ilike.${q},email.ilike.${q})&limit=25`,
    );
    return { ok: true, action, clients: rows };
  }

  if (action === "createClient") {
    const row = await resolveOrCreateClient(p);
    if (!row) return { ok: false, error: "MISSING_CLIENT_NAME" };
    return { ok: true, action, client: row };
  }

  if (action === "updateClient") {
    const id = String(p.id || p.clientId || "").trim();
    if (!id) return { ok: false, error: "MISSING_CLIENT_ID" };
    const patch: any = {};
    for (const k of ["name", "nif", "email", "phone", "city", "address", "postal_code", "client_class"]) {
      if (p[k] !== undefined) patch[k] = p[k];
    }
    const rows = await sb(`clients?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: patch,
    });
    return { ok: true, action, client: rows?.[0] || null };
  }

  if (action === "findContact") {
    const q = encodeURIComponent(`%${String(p.query || p.email || p.name || "").trim()}%`);
    const rows = await sb(
      `contacts?select=id,contact_code,full_name,email,phone,job_role,client_id,clients(name)&or=(full_name.ilike.${q},email.ilike.${q},phone.ilike.${q})&limit=25`,
    );
    return { ok: true, action, contacts: rows };
  }

  if (action === "createContact") {
    const row = await resolveOrCreateContact(p, p.clientId || p.client_id || null);
    if (!row) return { ok: false, error: "MISSING_CONTACT_INFO" };
    return { ok: true, action, contact: row };
  }

  if (action === "updateContact") {
    const id = String(p.id || p.contactId || "").trim();
    if (!id) return { ok: false, error: "MISSING_CONTACT_ID" };
    const patch: any = {};
    for (const k of ["full_name", "email", "phone", "job_role", "client_id", "salutation"]) {
      if (p[k] !== undefined) patch[k] = p[k];
    }
    const rows = await sb(`contacts?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: patch,
    });
    return { ok: true, action, contact: rows?.[0] || null };
  }

  if (action === "findProcess") {
    const q = encodeURIComponent(`%${String(p.query || p.name || p.processCode || "").trim()}%`);
    const rows = await sb(
      `processes?select=id,process_code,name,city,address,phase,priority,is_urgent,client_id,clients(name)&or=(name.ilike.${q},process_code.ilike.${q},city.ilike.${q})&limit=25`,
    );
    return { ok: true, action, processes: rows };
  }

  if (action === "listProcesses") {
    const limit = Math.min(50, Number(p.limit || 25));
    const phaseFilter = p.phase ? `&phase=eq.${encodeURIComponent(p.phase)}` : "";
    const rows = await sb(
      `processes?select=id,process_code,name,city,phase,priority,is_urgent,created_at,clients(name)&order=created_at.desc&limit=${limit}${phaseFilter}`,
    );
    return { ok: true, action, processes: rows };
  }

  if (action === "createProcess") {
    const name = String(p.name || p.projectName || "").trim();
    if (!name) return { ok: false, error: "MISSING_PROCESS_NAME" };
    const client = p.client ? await resolveOrCreateClient(p.client) : null;
    const clientId = p.clientId || p.client_id || client?.id || null;
    const contact = p.contact ? await resolveOrCreateContact(p.contact, clientId) : null;
    const prjCode = `PRJ-${Date.now().toString().slice(-5)}`;
    const rows = await sb("processes", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          process_code: prjCode,
          name,
          client_id: clientId,
          primary_contact_id: p.contactId || contact?.id || null,
          city: p.city || null,
          address: p.address || null,
          priority: p.priority || "P2",
          source: p.source || `Emma (${ctx.channel})`,
          notes: p.notes || null,
          created_by: ctx.employeeId || null,
        },
      ],
    });
    return { ok: true, action, process: rows?.[0], client, contact };
  }

  if (action === "updateProcess") {
    const id = String(p.id || p.processId || "").trim();
    if (!id) return { ok: false, error: "MISSING_PROCESS_ID" };
    const patch: any = {};
    for (const k of ["name", "city", "address", "phase", "priority", "is_urgent", "is_suspended", "notes", "client_id", "primary_contact_id"]) {
      if (p[k] !== undefined) patch[k] = p[k];
    }
    const rows = await sb(`processes?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: patch,
    });
    return { ok: true, action, process: rows?.[0] || null };
  }

  // 3. COMMERCIAL — QUOTES & PROPOSALS
  if (action === "listQuotes") {
    const filter = p.processId
      ? `&process_id=eq.${encodeURIComponent(p.processId)}`
      : p.status
        ? `&status=eq.${encodeURIComponent(p.status)}`
        : "";
    const rows = await sb(
      `quotes?select=id,quote_code,quote_name,status,total_pvp,total_cost,process_id,created_at,processes(process_code,name,city,clients(name))&order=created_at.desc&limit=40${filter}`,
    );
    return { ok: true, action, quotes: rows };
  }

  if (action === "getQuote") {
    const qKey = String(p.quoteId || p.quoteNumber || p.id || "").trim();
    const isUuid = /^[0-9a-f-]{36}$/i.test(qKey);
    const qRows = await sb(
      `quotes?select=*,processes(process_code,name,city,clients(name))&${isUuid ? "id" : "quote_code"}=eq.${encodeURIComponent(qKey)}&limit=1`,
    );
    const q = qRows?.[0] || null;
    const lines = q ? await sb(`quote_lines?quote_id=eq.${q.id}&order=sort_order`) : [];
    return { ok: true, action, quote: q, lines };
  }

  if (action === "createRFQWithDraftQuote") {
    const clientObj = p.client ? await resolveOrCreateClient(p.client) : null;
    const clientId = p.clientId || clientObj?.id || null;
    const contactObj = p.contact ? await resolveOrCreateContact(p.contact, clientId) : null;
    const projBlock = p.project || {};
    const projName = String(projBlock.name || p.projectName || p.name || "").trim();
    const existingProcId = projBlock.id || p.processId || null;
    if (!projName && !existingProcId) return { ok: false, error: "MISSING_PROJECT_NAME" };

    let proc: any = null;
    if (existingProcId) {
      const pr = await sb(`processes?id=eq.${encodeURIComponent(existingProcId)}&limit=1`);
      proc = pr?.[0] || null;
    }
    if (!proc) {
      const prjCode = `PRJ-${Date.now().toString().slice(-5)}`;
      const procRows = await sb("processes", {
        method: "POST",
        prefer: "return=representation",
        body: [
          {
            process_code: prjCode,
            name: projName,
            client_id: clientId,
            primary_contact_id: contactObj?.id || null,
            city: projBlock.city || p.city || null,
            address: projBlock.address || p.address || null,
            priority: projBlock.priority || p.priority || "P2",
            source: p.source || `Emma (${ctx.channel})`,
            email_thread_id: p.emailThreadId || null,
            notes: projBlock.notes || p.notes || null,
            created_by: ctx.employeeId || null,
          },
        ],
      });
      proc = procRows[0];
    }

    const dq = p.draftQuote || p;
    const workTypeId = await lookupWorkTypeId(dq.workType);
    const yr = new Date().getFullYear().toString().slice(-2);
    const quoteCode = `O-${yr}${Date.now().toString().slice(-4)}.A.1`;
    const enrichedLines = await enrichQuoteLines(dq.lines || dq.linhas || []);
    const totalPvp = enrichedLines.reduce((s, l) => s + l.quantity * l.unit_pvp, 0);
    const totalCost = enrichedLines.reduce((s, l) => s + l.quantity * l.unit_cost, 0);

    const qRows = await sb("quotes", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          quote_code: quoteCode,
          process_id: proc.id,
          work_type_id: workTypeId,
          quote_name: dq.quoteName || `Orçamento ${proc.name}`,
          status: "em_estudo",
          total_cost: Number(totalCost.toFixed(2)),
          total_pvp: Number(totalPvp.toFixed(2)),
          author_id: ctx.employeeId || null,
        },
      ],
    });
    const quote = qRows[0];

    if (enrichedLines.length) {
      await sb("quote_lines", {
        method: "POST",
        body: enrichedLines.map((l) => ({ ...l, quote_id: quote.id })),
      });
    }
    return { ok: true, action, client: clientObj, contact: contactObj, process: proc, quote, linesCount: enrichedLines.length };
  }

  if (action === "updateDraftQuote") {
    const qKey = String(p.quoteId || p.quoteNumber || "").trim();
    if (!qKey) return { ok: false, error: "MISSING_QUOTE_ID" };
    const isUuid = /^[0-9a-f-]{36}$/i.test(qKey);
    const qRows = await sb(`quotes?${isUuid ? "id" : "quote_code"}=eq.${encodeURIComponent(qKey)}&limit=1`);
    const q = qRows?.[0];
    if (!q) return { ok: false, error: "QUOTE_NOT_FOUND" };

    const rawLines = p.lines || p.linhas;
    if (Array.isArray(rawLines)) {
      const enriched = await enrichQuoteLines(rawLines);
      await sb(`quote_lines?quote_id=eq.${q.id}`, { method: "DELETE" });
      if (enriched.length) {
        await sb("quote_lines", { method: "POST", body: enriched.map((l) => ({ ...l, quote_id: q.id })) });
      }
      const totalPvp = enriched.reduce((s, l) => s + l.quantity * l.unit_pvp, 0);
      const totalCost = enriched.reduce((s, l) => s + l.quantity * l.unit_cost, 0);
      await sb(`quotes?id=eq.${q.id}`, {
        method: "PATCH",
        body: { total_pvp: Number(totalPvp.toFixed(2)), total_cost: Number(totalCost.toFixed(2)) },
      });
    }
    return { ok: true, action, quoteId: q.id, quoteCode: q.quote_code };
  }

  if (action === "renameQuote") {
    const qKey = String(p.quoteId || p.quoteNumber || "").trim();
    const name = String(p.quoteName || p.name || "").trim();
    if (!qKey || !name) return { ok: false, error: "MISSING_FIELDS" };
    const isUuid = /^[0-9a-f-]{36}$/i.test(qKey);
    await sb(`quotes?${isUuid ? "id" : "quote_code"}=eq.${encodeURIComponent(qKey)}`, {
      method: "PATCH",
      body: { quote_name: name },
    });
    return { ok: true, action, quoteKey: qKey, quoteName: name };
  }

  if (action === "updateQuoteStatus") {
    const id = String(p.quoteId || p.id || "").trim();
    const status = String(p.status || "").trim();
    if (!id || !status) return { ok: false, error: "MISSING_FIELDS" };
    const rows = await sb(`quotes?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: { status },
    });
    return { ok: true, action, quote: rows?.[0] || null };
  }

  if (action === "listProposals") {
    const filter = p.status
      ? `&status=eq.${encodeURIComponent(p.status)}`
      : p.processId
        ? `&process_id=eq.${encodeURIComponent(p.processId)}`
        : "";
    const rows = await sb(
      `proposals?select=id,proposal_code,proposal_name,status,total_value,process_id,quote_id,created_at,processes(process_code,name,clients(name))&order=created_at.desc&limit=40${filter}`,
    );
    return { ok: true, action, proposals: rows };
  }

  if (action === "getProposal") {
    const pKey = String(p.proposalId || p.proposalCode || p.id || "").trim();
    const isUuid = /^[0-9a-f-]{36}$/i.test(pKey);
    const pRows = await sb(
      `proposals?select=*,processes(process_code,name,city,clients(name,nif))&${isUuid ? "id" : "proposal_code"}=eq.${encodeURIComponent(pKey)}&limit=1`,
    );
    const prop = pRows?.[0] || null;
    const lines = prop ? await sb(`proposal_lines?proposal_id=eq.${prop.id}&order=sort_order`) : [];
    return { ok: true, action, proposal: prop, lines };
  }

  if (action === "createProposalFromQuote") {
    const quoteId = String(p.quoteId || "").trim();
    if (!quoteId) return { ok: false, error: "MISSING_QUOTE_ID" };
    const [qRows, qLines] = await Promise.all([
      sb(`quotes?select=*,processes(name)&id=eq.${encodeURIComponent(quoteId)}&limit=1`),
      sb(`quote_lines?quote_id=eq.${encodeURIComponent(quoteId)}&order=sort_order`),
    ]);
    const q = qRows?.[0];
    if (!q) return { ok: false, error: "QUOTE_NOT_FOUND" };
    const code = `PC-${new Date().getFullYear().toString().slice(-2)}${Date.now().toString().slice(-4)}`;
    const totalVal = Math.max(1800, Number(q.total_pvp || 0));
    const pRows = await sb("proposals", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          proposal_code: code,
          process_id: q.process_id,
          quote_id: q.id,
          proposal_name: p.proposalName || q.quote_name || q.processes?.name || code,
          status: "rascunho",
          subtotal_value: Number(q.total_pvp || 0),
          total_value: totalVal,
          payment_terms_text: p.paymentTerms || "40% Adjudicação / 40% Curso / 20% Conclusão",
          commercial_owner_id: ctx.employeeId || null,
        },
      ],
    });
    const prop = pRows[0];
    if (qLines?.length) {
      await sb("proposal_lines", {
        method: "POST",
        body: qLines.map((l: any, i: number) => ({
          proposal_id: prop.id,
          quote_line_id: l.id,
          sort_order: i + 1,
          activity_id: l.activity_id,
          activity_name: l.activity_name,
          structural_element: l.structural_element,
          unit: l.unit,
          quantity: l.quantity,
          unit_pvp: l.unit_pvp,
        })),
      });
    }
    return { ok: true, action, proposal: prop };
  }

  if (action === "updateProposalStatus") {
    const id = String(p.proposalId || p.id || "").trim();
    const status = String(p.status || "").trim();
    if (!id || !status) return { ok: false, error: "MISSING_FIELDS" };
    const rows = await sb(`proposals?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: { status },
    });
    return { ok: true, action, proposal: rows?.[0] || null };
  }

  // 4. PRODUCTION — OBRAS, TEAM, DAILY REPORTS, INSPECTIONS
  if (action === "listObras") {
    const filter = p.status ? `&status=eq.${encodeURIComponent(p.status)}` : "";
    const rows = await sb(
      `obras?select=id,obra_code,project_name,city,status,logistics_status,planning_status,progress_pct,planned_start_date,planned_end_date,clients(name)&order=created_at.desc&limit=40${filter}`,
    );
    return { ok: true, action, obras: rows };
  }

  if (action === "getObra") {
    const key = String(p.obraId || p.obraCode || p.id || "").trim();
    const isUuid = /^[0-9a-f-]{36}$/i.test(key);
    const oRows = await sb(
      `obras?select=*,clients(name,nif,email,phone)&${isUuid ? "id" : "obra_code"}=eq.${encodeURIComponent(key)}&limit=1`,
    );
    const obra = oRows?.[0] || null;
    if (!obra) return { ok: false, error: "OBRA_NOT_FOUND" };
    const [team, zones, reports, fin] = await Promise.all([
      sb(`obra_allocations?select=id,role,start_date,end_date,employees(id,full_name,app_role)&obra_id=eq.${obra.id}`),
      sb(`obra_zones?select=id,activity_name,area_name,unit,planned_qty,executed_qty,progress_pct&obra_id=eq.${obra.id}&order=created_at`),
      sb(`daily_site_reports?select=id,report_date,occurrences,weather_morning,weather_afternoon,stoppage_reason&obra_id=eq.${obra.id}&order=report_date.desc&limit=8`),
      ctx.financialCloak ? Promise.resolve([]) : sb(`v_obra_financial_summary?obra_id=eq.${obra.id}&limit=1`),
    ]);
    return {
      ok: true,
      action,
      obra,
      team,
      zones,
      recentDailyReports: reports,
      ...(ctx.financialCloak ? {} : { financialSummary: fin?.[0] || null }),
    };
  }

  if (action === "updateObra") {
    const id = String(p.obraId || p.id || "").trim();
    if (!id) return { ok: false, error: "MISSING_OBRA_ID" };
    const patch: any = {};
    for (const k of ["status", "logistics_status", "planning_status", "planned_start_date", "planned_end_date", "progress_pct", "notes"]) {
      if (p[k] !== undefined) patch[k] = p[k];
    }
    const rows = await sb(`obras?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: patch,
    });
    return { ok: true, action, obra: rows?.[0] || null };
  }

  if (action === "allocateTeam") {
    const obraId = String(p.obraId || "").trim();
    const employeeId = String(p.employeeId || "").trim();
    if (!obraId || !employeeId) return { ok: false, error: "MISSING_FIELDS" };
    const rows = await sb("obra_allocations", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          obra_id: obraId,
          employee_id: employeeId,
          role: p.role || "operacional",
          start_date: p.startDate || null,
          end_date: p.endDate || null,
        },
      ],
    });
    return { ok: true, action, allocation: rows?.[0] };
  }

  if (action === "listDailyReports") {
    const filter = p.obraId ? `&obra_id=eq.${encodeURIComponent(p.obraId)}` : "";
    const rows = await sb(
      `daily_site_reports?select=id,obra_id,report_date,occurrences,stoppage_reason,weather_morning,weather_afternoon,obras(obra_code,project_name)&order=report_date.desc&limit=25${filter}`,
    );
    return { ok: true, action, reports: rows };
  }

  // 4B. EMMA FOREMAN MODE (ENCARREGADA) — DAILY BRIEFING, PHOTO BEFORE/AFTER, TASK UPDATES
  if (action === "getDailyForemanBriefing") {
    const workDate = String(p.date || getLisbonDateStr());
    const targetEmpId =
      (ctx.appRole === "admin" || ctx.appRole === "coordenador") && p.employeeId
        ? String(p.employeeId)
        : ctx.employeeId;

    // 1. Find allocations for this employee covering workDate (or specific obraId)
    let allocRows: any[] = [];
    if (p.obraId) {
      const oRows = await sb(
        `obras?select=id,obra_code,project_name,status,address,city,latitude,longitude,clients(name),processes(drive_folder_id,address,city,latitude,longitude)&id=eq.${encodeURIComponent(p.obraId)}&limit=1`,
      );
      if (oRows?.[0]) {
        allocRows = [{ obra_id: oRows[0].id, role: "coordenador", obras: oRows[0] }];
      }
    } else if (targetEmpId) {
      const allAllocs = await sb(
        `obra_allocations?select=id,obra_id,role,start_date,end_date,obras(id,obra_code,project_name,status,address,city,latitude,longitude,clients(name),processes(drive_folder_id,address,city,latitude,longitude))&employee_id=eq.${encodeURIComponent(targetEmpId)}`,
      );
      allocRows = (allAllocs || []).filter((a: any) => {
        if (!a.obras || a.obras.status === "concluida" || a.obras.status === "cancelada") return false;
        const afterStart = !a.start_date || a.start_date <= workDate;
        const beforeEnd = !a.end_date || a.end_date >= workDate;
        return afterStart && beforeEnd;
      });
    }

    // Fallback for Admin/Coordenador testing without an explicit allocation row: return active obras
    if (!allocRows.length && (ctx.appRole === "admin" || ctx.appRole === "coordenador")) {
      const activeObras = await sb(
        "obras?select=id,obra_code,project_name,status,address,city,latitude,longitude,clients(name),processes(drive_folder_id,address,city,latitude,longitude)&status=eq.em_execucao&order=updated_at.desc&limit=5",
      );
      allocRows = (activeObras || []).map((o: any) => ({ obra_id: o.id, role: "coordenador", obras: o }));
    }

    const briefings: any[] = [];
    for (const alloc of allocRows) {
      const obra = alloc.obras;
      if (!obra?.id) continue;
      const [zones, logs, reports] = await Promise.all([
        sb(
          `obra_zones?select=id,area_name,activity_name,unit,planned_qty,executed_qty,progress_pct,assigned_employee_id,planned_start_date,planned_end_date,initial_photo_doc_id,notes&obra_id=eq.${obra.id}&order=area_name`,
        ),
        sb(
          `field_work_logs?select=id,obra_zone_id,employee_id,area_name,activity_name,started_at,finished_at,duration_hours,status,progress_pct,qty_produced,photo_before_doc_id,photo_after_doc_id,notes,employees!field_work_logs_employee_id_fkey(full_name)&obra_id=eq.${obra.id}&work_date=eq.${workDate}&order=created_at.desc`,
        ),
        sb(
          `daily_site_reports?select=id,report_date,weather_morning,weather_afternoon,occurrences,stoppage_reason&obra_id=eq.${obra.id}&report_date=eq.${workDate}&limit=1`,
        ),
      ]);

      const openZones = (zones || [])
        .filter((z: any) => Number(z.progress_pct || 0) < 100)
        .map((z: any) => ({
          id: z.id,
          area_name: z.area_name,
          activity_name: z.activity_name,
          unit: z.unit,
          planned_qty: Number(z.planned_qty || 0),
          executed_qty: Number(z.executed_qty || 0),
          remaining_qty: Math.max(0, Number(z.planned_qty || 0) - Number(z.executed_qty || 0)),
          progress_pct: Number(z.progress_pct || 0),
          assigned_to_me: Boolean(targetEmpId && z.assigned_employee_id === targetEmpId),
          notes: z.notes,
        }));

      const myLogs = (logs || []).filter((l: any) => !targetEmpId || l.employee_id === targetEmpId);
      const isLeader = isTeamLeaderRole(alloc.role, ctx);

      const loc = resolveObraLocation(obra);
      briefings.push({
        obraId: obra.id,
        obraCode: obra.obra_code,
        projectName: obra.project_name,
        clientName: obra.clients?.name || null,
        address: loc.address,
        latitude: loc.latitude,
        longitude: loc.longitude,
        googleMapsUrl: loc.googleMapsUrl,
        allocationRole: alloc.role,
        isTeamLeader: isLeader,
        openZones,
        myLogsToday: myLogs,
        allCrewLogsTodayCount: (logs || []).length,
        dailyReportSubmitted: Boolean(reports?.[0]?.id),
      });
    }

    return {
      ok: true,
      action,
      workDate,
      workdaySchedule: "08:00–17:00 (almoço 12:00–13:00)",
      employee: { id: targetEmpId, name: ctx.displayName, cargo: ctx.jobTitleName || ctx.appRole },
      briefings,
    };
  }

  if (action === "startFieldTask") {
    const workDate = String(p.workDate || getLisbonDateStr());
    const photoMatchStatus = String(p.photoMatchStatus || "valid").toLowerCase();
    const photoVerificationNote = p.photoVerificationNote ? String(p.photoVerificationNote).trim() : null;
    const allowOverride = Boolean(p.allowTestOverride) && ctx.appRole === "admin";
    if (ctx.pendingMedia?.base64 && photoMatchStatus === "mismatch" && !allowOverride) {
      return {
        ok: false,
        error: "PHOTO_TASK_MISMATCH",
        photoMatchStatus,
        message:
          photoVerificationNote ||
          "A foto enviada não corresponde à tarefa/frente de obra esperada. Por favor envia uma foto real da zona de trabalho antes de abrir a tarefa.",
      };
    }

    let obraId = String(p.obraId || "").trim();
    let obraZoneId = p.obraZoneId ? String(p.obraZoneId).trim() : null;

    // Resolve obra by code if provided
    if (!obraId && p.obraCode) {
      const oRows = await sb(`obras?select=id&obra_code=eq.${encodeURIComponent(p.obraCode)}&limit=1`);
      obraId = oRows?.[0]?.id || "";
    }
    // Resolve obra from obraZoneId if provided
    let zoneRow: any = null;
    if (obraZoneId) {
      const zRows = await sb(`obra_zones?select=*&id=eq.${encodeURIComponent(obraZoneId)}&limit=1`);
      zoneRow = zRows?.[0] || null;
      if (zoneRow && !obraId) obraId = zoneRow.obra_id;
    }
    // Auto-resolve caller's active obra if still omitted
    if (!obraId && ctx.employeeId) {
      const allocs = await sb(
        `obra_allocations?select=obra_id,role,obras(status)&employee_id=eq.${ctx.employeeId}&limit=5`,
      );
      const active = (allocs || []).find((a: any) => a.obras?.status !== "concluida" && a.obras?.status !== "cancelada");
      if (active) obraId = active.obra_id;
    }
    if (!obraId) {
      return { ok: false, error: "MISSING_OBRA", message: "Indica qual é a obra para eu abrir a tarefa." };
    }
    if (!ctx.employeeId) {
      return { ok: false, error: "MISSING_EMPLOYEE_ID", message: "Não consegui identificar a tua ficha de colaborador." };
    }

    const [obraRows, allocRows] = await Promise.all([
      sb(`obras?select=id,obra_code,project_name,latitude,longitude,processes(drive_folder_id)&id=eq.${obraId}&limit=1`),
      sb(`obra_allocations?select=role&obra_id=eq.${obraId}&employee_id=eq.${ctx.employeeId}&limit=1`),
    ]);
    const obra = obraRows?.[0];
    const obraFolderId = obra?.processes?.drive_folder_id || null;
    const isLeader = isTeamLeaderRole(allocRows?.[0]?.role, ctx);
    const activityName = String(p.activityName || zoneRow?.activity_name || "Execução em Obra").trim();
    const areaName = String(p.areaName || zoneRow?.area_name || "Zona Geral").trim();

    // Check EXIF GPS if present in the uploaded photo (WhatsApp strips EXIF on compressed photos, but keeps it on Documents/PWA)
    let exifGps: { latitude: number; longitude: number; distanceMeters: number | null; status: string } | null = null;
    if (ctx.pendingMedia?.base64) {
      const rawB64 = ctx.pendingMedia.base64.includes("base64,")
        ? ctx.pendingMedia.base64.split("base64,")[1]
        : ctx.pendingMedia.base64;
      const coords = extractJpegExifGps(base64ToUint8Array(rawB64));
      if (coords) {
        const hasObraGps = obra?.latitude != null && obra?.longitude != null;
        const dist = hasObraGps
          ? haversineMeters(coords.latitude, coords.longitude, Number(obra.latitude), Number(obra.longitude))
          : null;
        exifGps = {
          ...coords,
          distanceMeters: dist,
          status: dist === null ? "obra_sem_gps" : dist <= 250 ? "valido" : "fora_do_raio",
        };
      }
    }

    const mergedNotes = [
      p.notes || null,
      photoVerificationNote ? `[QA Visual: ${photoMatchStatus} — ${photoVerificationNote}]` : null,
      exifGps
        ? `[GPS EXIF: ${exifGps.status}${exifGps.distanceMeters !== null ? ` (${exifGps.distanceMeters}m)` : ""}]`
        : null,
    ]
      .filter(Boolean)
      .join(" | ");

    // Create field_work_logs row
    const createdRows = await sb("field_work_logs", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          obra_id: obraId,
          obra_zone_id: obraZoneId,
          employee_id: ctx.employeeId,
          work_date: workDate,
          area_name: areaName,
          activity_name: activityName,
          started_at: new Date().toISOString(),
          status: "em_curso",
          progress_pct: Number(zoneRow?.progress_pct || 0),
          notes: mergedNotes || null,
        },
      ],
    });
    const workLog = createdRows?.[0];

    let photoDoc: { documentId: string; driveUrl: string } | null = null;
    if (workLog && ctx.pendingMedia?.base64) {
      const ext = ctx.pendingMedia.mimeType.includes("png") ? "png" : "jpg";
      const safeArea = areaName.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 24);
      const safeUser = ctx.displayName.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 20);
      photoDoc = await archiveFieldPhotoToDrive({
        base64: ctx.pendingMedia.base64,
        mimeType: ctx.pendingMedia.mimeType,
        fileName: `FotoInicial_${workDate}_${obra?.obra_code || "OBRA"}_${safeArea}_${safeUser}.${ext}`,
        workLogId: workLog.id,
        docCategory: "photo_before",
        obraFolderId,
        uploadedBy: ctx.employeeId,
      });
      if (photoDoc?.documentId) {
        await sb(`field_work_logs?id=eq.${workLog.id}`, {
          method: "PATCH",
          body: { photo_before_doc_id: photoDoc.documentId },
        });
        if (obraZoneId && !zoneRow?.initial_photo_doc_id) {
          await sb(`obra_zones?id=eq.${obraZoneId}`, {
            method: "PATCH",
            body: { initial_photo_doc_id: photoDoc.documentId },
          });
        }
      }
    }

    // Cross-check live Terreno PWA attendance punch (selfie + live GPS) for today
    let terrenoPunchStatus: {
      hasEntradaToday: boolean;
      recordedAt: string | null;
      gpsStatus: string | null;
      distanceMeters: number | null;
      terrenoAppUrl: string;
    } = {
      hasEntradaToday: false,
      recordedAt: null,
      gpsStatus: null,
      distanceMeters: null,
      terrenoAppUrl: "https://concretecare-terreno.luis-229.workers.dev",
    };
    try {
      const todayStart = `${workDate}T00:00:00Z`;
      const punches = await sb(
        `attendance_punches?select=id,event_type,gps_status,distance_meters,recorded_at&employee_id=eq.${ctx.employeeId}&event_type=eq.entrada&recorded_at=gte.${encodeURIComponent(todayStart)}&order=recorded_at.desc&limit=1`,
      );
      if (punches?.[0]) {
        terrenoPunchStatus = {
          hasEntradaToday: true,
          recordedAt: punches[0].recorded_at,
          gpsStatus: punches[0].gps_status,
          distanceMeters: punches[0].distance_meters,
          terrenoAppUrl: "https://concretecare-terreno.luis-229.workers.dev",
        };
      }
    } catch (e) {
      console.warn("terrenoPunchStatus check skipped:", e);
    }

    return {
      ok: true,
      action,
      workLogId: workLog?.id,
      obraCode: obra?.obra_code,
      projectName: obra?.project_name,
      areaName,
      activityName,
      isTeamLeader: isLeader,
      photoRole: isLeader ? "team_leader_primary" : "crew_cross_reference",
      photoMatchStatus,
      photoArchived: Boolean(photoDoc),
      photoDriveUrl: photoDoc?.driveUrl || null,
      exifGps,
      terrenoPunchStatus,
    };
  }

  if (action === "finishFieldTask") {
    const workDate = String(p.workDate || getLisbonDateStr());
    const photoMatchStatus = String(p.photoMatchStatus || "valid").toLowerCase();
    const photoVerificationNote = p.photoVerificationNote ? String(p.photoVerificationNote).trim() : null;
    const allowOverride = Boolean(p.allowTestOverride) && ctx.appRole === "admin";
    if (ctx.pendingMedia?.base64 && photoMatchStatus === "mismatch" && !allowOverride) {
      return {
        ok: false,
        error: "PHOTO_TASK_MISMATCH",
        photoMatchStatus,
        message:
          photoVerificationNote ||
          "A foto final enviada não corresponde à tarefa/frente de obra esperada. Por favor envia uma foto real do trabalho executado para eu fechar a tarefa.",
      };
    }

    if (!ctx.employeeId) {
      return { ok: false, error: "MISSING_EMPLOYEE_ID", message: "Não consegui identificar a tua ficha de colaborador." };
    }

    // Locate the open field_work_logs row (by workLogId or latest open today for this employee)
    let workLog: any = null;
    if (p.workLogId) {
      const rows = await sb(`field_work_logs?select=*&id=eq.${encodeURIComponent(p.workLogId)}&limit=1`);
      workLog = rows?.[0] || null;
    } else {
      const filterObra = p.obraId ? `&obra_id=eq.${encodeURIComponent(p.obraId)}` : "";
      const rows = await sb(
        `field_work_logs?select=*&employee_id=eq.${ctx.employeeId}&work_date=eq.${workDate}&status=eq.em_curso${filterObra}&order=created_at.desc&limit=1`,
      );
      workLog = rows?.[0] || null;
    }

    // If employee didn't open a task in the morning, allow creating+closing in one step if obraId is known
    let obraId = workLog?.obra_id || String(p.obraId || "").trim();
    const obraZoneId = workLog?.obra_zone_id || (p.obraZoneId ? String(p.obraZoneId).trim() : null);
    if (!obraId && p.obraCode) {
      const oRows = await sb(`obras?select=id&obra_code=eq.${encodeURIComponent(p.obraCode)}&limit=1`);
      obraId = oRows?.[0]?.id || "";
    }
    if (!obraId) {
      return {
        ok: false,
        error: "NO_OPEN_TASK_FOUND",
        message: "Não encontrei nenhuma tarefa em curso hoje para fechar. Indica-me qual é a obra e a zona.",
      };
    }

    const [obraRows, allocRows, zoneRows] = await Promise.all([
      sb(`obras?select=id,obra_code,project_name,latitude,longitude,processes(drive_folder_id)&id=eq.${obraId}&limit=1`),
      sb(`obra_allocations?select=role&obra_id=eq.${obraId}&employee_id=eq.${ctx.employeeId}&limit=1`),
      obraZoneId ? sb(`obra_zones?select=*&id=eq.${obraZoneId}&limit=1`) : Promise.resolve([]),
    ]);
    const obra = obraRows?.[0];
    const obraFolderId = obra?.processes?.drive_folder_id || null;
    const zoneRow = zoneRows?.[0] || null;
    const isLeader = isTeamLeaderRole(allocRows?.[0]?.role, ctx);

    const now = new Date();
    let durationHours = Number(p.durationHours || 0);
    if (!durationHours && workLog?.started_at) {
      const start = new Date(workLog.started_at);
      let hrs = Math.max(0.25, (now.getTime() - start.getTime()) / 3600000);
      // Subtract 1h lunch break (12:00-13:00) if shift spans across lunch
      if (hrs > 4.5) hrs = Math.max(0.5, hrs - 1);
      durationHours = Number(hrs.toFixed(2));
    }

    const qtyProduced = p.qtyProduced !== undefined && p.qtyProduced !== null ? Number(p.qtyProduced) : 0;
    const explicitPct = p.progressPct !== undefined && p.progressPct !== null ? Number(p.progressPct) : null;

    // Check EXIF GPS if present in the uploaded photo
    let exifGps: { latitude: number; longitude: number; distanceMeters: number | null; status: string } | null = null;
    if (ctx.pendingMedia?.base64) {
      const rawB64 = ctx.pendingMedia.base64.includes("base64,")
        ? ctx.pendingMedia.base64.split("base64,")[1]
        : ctx.pendingMedia.base64;
      const coords = extractJpegExifGps(base64ToUint8Array(rawB64));
      if (coords) {
        const hasObraGps = obra?.latitude != null && obra?.longitude != null;
        const dist = hasObraGps
          ? haversineMeters(coords.latitude, coords.longitude, Number(obra.latitude), Number(obra.longitude))
          : null;
        exifGps = {
          ...coords,
          distanceMeters: dist,
          status: dist === null ? "obra_sem_gps" : dist <= 250 ? "valido" : "fora_do_raio",
        };
      }
    }

    const finishNotes = [
      p.notes || null,
      photoVerificationNote ? `[QA Final: ${photoMatchStatus} — ${photoVerificationNote}]` : null,
      exifGps
        ? `[GPS Final EXIF: ${exifGps.status}${exifGps.distanceMeters !== null ? ` (${exifGps.distanceMeters}m)` : ""}]`
        : null,
    ]
      .filter(Boolean)
      .join(" | ");

    if (!workLog) {
      const created = await sb("field_work_logs", {
        method: "POST",
        prefer: "return=representation",
        body: [
          {
            obra_id: obraId,
            obra_zone_id: obraZoneId,
            employee_id: ctx.employeeId,
            work_date: workDate,
            area_name: p.areaName || zoneRow?.area_name || "Zona Geral",
            activity_name: p.activityName || zoneRow?.activity_name || "Execução em Obra",
            started_at: now.toISOString(),
            finished_at: now.toISOString(),
            duration_hours: durationHours || 8,
            status: "concluida",
            qty_produced: qtyProduced,
            progress_pct: explicitPct ?? Number(zoneRow?.progress_pct || 0),
            materials_notes: p.materialsNotes || null,
            notes: finishNotes || null,
          },
        ],
      });
      workLog = created?.[0];
    } else {
      const patched = await sb(`field_work_logs?id=eq.${workLog.id}`, {
        method: "PATCH",
        prefer: "return=representation",
        body: {
          finished_at: now.toISOString(),
          duration_hours: durationHours || workLog.duration_hours || 0,
          status: "concluida",
          qty_produced: qtyProduced || workLog.qty_produced || 0,
          progress_pct: explicitPct ?? workLog.progress_pct ?? 0,
          materials_notes: p.materialsNotes || workLog.materials_notes || null,
          notes: finishNotes ? [workLog.notes, finishNotes].filter(Boolean).join(" | ") : workLog.notes,
        },
      });
      workLog = patched?.[0] || workLog;
    }

    // Archive after-photo to Google Drive Vault
    let photoDoc: { documentId: string; driveUrl: string } | null = null;
    if (workLog && ctx.pendingMedia?.base64) {
      const ext = ctx.pendingMedia.mimeType.includes("png") ? "png" : "jpg";
      const safeArea = String(workLog.area_name || "Zona").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 24);
      const safeUser = ctx.displayName.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 20);
      photoDoc = await archiveFieldPhotoToDrive({
        base64: ctx.pendingMedia.base64,
        mimeType: ctx.pendingMedia.mimeType,
        fileName: `FotoFinal_${workDate}_${obra?.obra_code || "OBRA"}_${safeArea}_${safeUser}.${ext}`,
        workLogId: workLog.id,
        docCategory: "photo_after",
        obraFolderId,
        uploadedBy: ctx.employeeId,
      });
      if (photoDoc?.documentId) {
        await sb(`field_work_logs?id=eq.${workLog.id}`, {
          method: "PATCH",
          body: { photo_after_doc_id: photoDoc.documentId },
        });
      }
    }

    // Only Team Leader (or explicit zone update when leader) updates obra_zones executed_qty & progress_pct
    // so crew cross-reference photos never double-count production!
    let updatedZone: any = null;
    if (zoneRow && isLeader && (qtyProduced > 0 || explicitPct !== null)) {
      const newExec = Number(zoneRow.executed_qty || 0) + qtyProduced;
      const planned = Number(zoneRow.planned_qty || 0);
      const computedPct =
        explicitPct !== null
          ? Math.min(100, Math.max(0, explicitPct))
          : planned > 0
            ? Math.min(100, Number(((newExec / planned) * 100).toFixed(2)))
            : Number(zoneRow.progress_pct || 0);
      const zPatched = await sb(`obra_zones?id=eq.${zoneRow.id}`, {
        method: "PATCH",
        prefer: "return=representation",
        body: { executed_qty: newExec, progress_pct: computedPct },
      });
      updatedZone = zPatched?.[0] || null;
    }

    // Create/update Diário de Obra (daily_site_reports) for Team Leader or when occurrences/stoppages are reported
    let dailyReportUpdated = false;
    if (isLeader || p.occurrences || p.stoppageReason) {
      const existingRep = await sb(
        `daily_site_reports?select=*&obra_id=eq.${obraId}&report_date=eq.${workDate}&limit=1`,
      );
      const actEntry = {
        area: workLog.area_name,
        activity: workLog.activity_name,
        qty: qtyProduced,
        hours: durationHours,
        by: ctx.displayName,
      };
      if (existingRep?.[0]?.id) {
        const prevActs = Array.isArray(existingRep[0].activities_summary) ? existingRep[0].activities_summary : [];
        await sb(`daily_site_reports?id=eq.${existingRep[0].id}`, {
          method: "PATCH",
          body: {
            activities_summary: [...prevActs, actEntry],
            occurrences: p.occurrences
              ? [existingRep[0].occurrences, p.occurrences].filter(Boolean).join(" | ")
              : existingRep[0].occurrences,
            stoppage_reason: p.stoppageReason || existingRep[0].stoppage_reason,
            photo_doc_id: photoDoc?.documentId || existingRep[0].photo_doc_id,
          },
        });
      } else {
        await sb("daily_site_reports", {
          method: "POST",
          body: [
            {
              obra_id: obraId,
              report_date: workDate,
              submitted_by_id: ctx.employeeId,
              weather_morning: p.weatherMorning || "sol",
              weather_afternoon: p.weatherAfternoon || "sol",
              source: "erp",
              activities_summary: [actEntry],
              materials_summary: p.materialsNotes ? [{ note: p.materialsNotes }] : [],
              occurrences: p.occurrences || null,
              stoppage_reason: p.stoppageReason || null,
              photo_doc_id: photoDoc?.documentId || null,
            },
          ],
        });
      }
      dailyReportUpdated = true;
    }

    return {
      ok: true,
      action,
      workLogId: workLog?.id,
      obraCode: obra?.obra_code,
      projectName: obra?.project_name,
      areaName: workLog?.area_name,
      activityName: workLog?.activity_name,
      durationHours,
      qtyProduced,
      isTeamLeader: isLeader,
      photoRole: isLeader ? "team_leader_primary" : "crew_cross_reference",
      photoMatchStatus,
      photoArchived: Boolean(photoDoc),
      photoDriveUrl: photoDoc?.driveUrl || null,
      exifGps,
      zoneUpdated: updatedZone
        ? { executed_qty: updatedZone.executed_qty, progress_pct: updatedZone.progress_pct }
        : null,
      dailyReportUpdated,
    };
  }

  if (action === "getDailyForemanSummary") {
    if (ctx.appRole !== "admin" && ctx.appRole !== "office" && ctx.appRole !== "coordenador") {
      return { ok: false, error: "FORBIDDEN", message: "Apenas Administração, Escritório ou Coordenadores podem ver o resumo global das obras." };
    }
    const workDate = String(p.date || getLisbonDateStr());
    const todayStart = `${workDate}T00:00:00Z`;
    const [logs, allocs, reports, punches] = await Promise.all([
      sb(
        `field_work_logs?select=id,obra_id,employee_id,area_name,activity_name,status,duration_hours,qty_produced,progress_pct,photo_before_doc_id,photo_after_doc_id,notes,obras(obra_code,project_name),employees!field_work_logs_employee_id_fkey(full_name)&work_date=eq.${workDate}&order=created_at.desc&limit=100`,
      ),
      sb(
        `obra_allocations?select=obra_id,employee_id,role,start_date,end_date,obras(obra_code,project_name,status),employees(full_name)&limit=100`,
      ),
      sb(
        `daily_site_reports?select=obra_id,occurrences,stoppage_reason,obras(obra_code,project_name)&report_date=eq.${workDate}&limit=50`,
      ),
      sb(
        `attendance_punches?select=employee_id,obra_id,event_type,gps_status,distance_meters,is_flagged,recorded_at,employees!attendance_punches_employee_id_fkey(full_name)&recorded_at=gte.${encodeURIComponent(todayStart)}&order=recorded_at.desc&limit=100`,
      ),
    ]);

    const activeAllocs = (allocs || []).filter((a: any) => {
      if (!a.obras || a.obras.status === "concluida" || a.obras.status === "cancelada") return false;
      return (!a.start_date || a.start_date <= workDate) && (!a.end_date || a.end_date >= workDate);
    });
    const loggedEmpKeys = new Set((logs || []).map((l: any) => `${l.obra_id}:${l.employee_id}`));
    const punchedEmpIds = new Set((punches || []).filter((x: any) => x.event_type === "entrada").map((x: any) => x.employee_id));
    const missingCheckins = activeAllocs
      .filter((a: any) => !loggedEmpKeys.has(`${a.obra_id}:${a.employee_id}`))
      .map((a: any) => ({
        employee: a.employees?.full_name,
        role: a.role,
        obraCode: a.obras?.obra_code,
        projectName: a.obras?.project_name,
        hasTerrenoPunch: punchedEmpIds.has(a.employee_id),
      }));
    const missingTerrenoPunch = activeAllocs
      .filter((a: any) => !punchedEmpIds.has(a.employee_id))
      .map((a: any) => ({
        employee: a.employees?.full_name,
        obraCode: a.obras?.obra_code,
      }));

    return {
      ok: true,
      action,
      workDate,
      totalLogsToday: (logs || []).length,
      withPhotoBefore: (logs || []).filter((l: any) => Boolean(l.photo_before_doc_id)).length,
      withPhotoAfter: (logs || []).filter((l: any) => Boolean(l.photo_after_doc_id)).length,
      stillOpenTasks: (logs || []).filter((l: any) => l.status === "em_curso").length,
      terrenoPunchesToday: (punches || []).length,
      flaggedGpsPunches: (punches || []).filter((x: any) => x.is_flagged).length,
      missingTerrenoPunch,
      logs: logs || [],
      missingCheckins,
      dailyReports: reports || [],
    };
  }

  if (action === "listSiteInspections") {
    const filter = p.processId ? `&process_id=eq.${encodeURIComponent(p.processId)}` : "";
    const rows = await sb(
      `checklist_submissions?select=id,process_id,obra_id,phase,notes,created_at,processes(process_code,name)&phase=eq.vistoria&order=created_at.desc&limit=25${filter}`,
    );
    return { ok: true, action, inspections: rows };
  }

  // 5. WAREHOUSE, TOOLS INVENTORY & TRANSPORT GUIDES
  if (action === "listLocations") {
    const rows = await sb(
      "locations?select=id,location_code,location_type,name,status,obra_id,discharge_address&status=eq.active&order=name",
    );
    return { ok: true, action, locations: rows };
  }

  if (action === "getJobsiteInventory") {
    let targetLocId = p.locationId || null;
    if (!targetLocId && p.obraId) {
      const loc = await sb(`locations?obra_id=eq.${encodeURIComponent(p.obraId)}&limit=1`);
      targetLocId = loc?.[0]?.id || null;
    }
    const locFilter = targetLocId ? `&location_id=eq.${encodeURIComponent(targetLocId)}` : "";
    const catFilter = p.onlyTools ? "&resource_category=in.(tool,equipment)" : "";
    const rows = await sb(
      `v_stock_balances?select=location_id,location_name,location_type,resource_id,resource_code,resource_name,resource_category,unit,qty_on_hand&order=location_name,resource_name&limit=200${locFilter}${catFilter}`,
    );
    return {
      ok: true,
      action,
      tools: (rows || []).filter((x: any) => x.resource_category === "tool" || x.resource_category === "equipment"),
      materials: (rows || []).filter((x: any) => x.resource_category !== "tool" && x.resource_category !== "equipment"),
    };
  }

  if (action === "listTransportGuides") {
    const rows = await sb(
      "transport_guides?select=id,guide_code,status,dispatched_at,dispatched_by_name,transported_by_name,origin:origin_location_id(name),destination:destination_location_id(name)&order=dispatched_at.desc&limit=30",
    );
    return { ok: true, action, guides: rows };
  }

  if (action === "createTransportGuide") {
    const originId = String(p.originLocationId || "").trim();
    const destId = String(p.destinationLocationId || "").trim();
    const items = Array.isArray(p.items) ? p.items : [];
    if (!originId || !destId || !items.length) return { ok: false, error: "MISSING_GUIDE_FIELDS" };
    const code = `GT-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}`;
    const gRows = await sb("transport_guides", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          guide_code: code,
          origin_location_id: originId,
          destination_location_id: destId,
          dispatched_by_id: ctx.employeeId || null,
          dispatched_by_name: p.dispatchedBy || ctx.displayName || "Emma AI",
          transported_by_name: p.driver || null,
          status: "em_transito",
          notes: p.notes || null,
        },
      ],
    });
    const guide = gRows[0];
    await sb("stock_movements", {
      method: "POST",
      body: items.map((it: any) => ({
        movement_type: "transfer",
        guide_id: guide.id,
        obra_id: p.obraId || null,
        origin_location_id: originId,
        destination_location_id: destId,
        resource_id: it.resourceId,
        quantity: Number(it.quantity || 1),
        is_confirmed: false,
        performed_by_id: ctx.employeeId || null,
      })),
    });
    return { ok: true, action, guide };
  }

  // 6. FINANCE — INVOICES & EXPENSES
  if (action === "listInvoices") {
    const filter = p.status
      ? `&status=eq.${encodeURIComponent(p.status)}`
      : p.obraId
        ? `&obra_id=eq.${encodeURIComponent(p.obraId)}`
        : "";
    const rows = await sb(
      `invoices?select=id,invoice_code,obra_id,description,amount,issued_at,due_at,paid_at,status,obras(obra_code,project_name)&order=issued_at.desc&limit=40${filter}`,
    );
    return { ok: true, action, invoices: rows };
  }

  if (action === "createInvoice") {
    const amount = Number(p.amount ?? p.amountTotal ?? 0);
    if (!p.obraId || !amount) return { ok: false, error: "MISSING_INVOICE_FIELDS" };
    const rows = await sb("invoices", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          obra_id: p.obraId,
          invoice_code: p.invoiceCode || p.invoiceNumber || `FAT-${Date.now().toString().slice(-5)}`,
          description: p.description || "Faturação de obra",
          amount,
          issued_at: p.issuedAt || p.issueDate || new Date().toISOString().slice(0, 10),
          due_at: p.dueAt || p.dueDate || null,
          status: p.status || "pendente_toconline",
          created_by_id: ctx.employeeId || null,
        },
      ],
    });
    return { ok: true, action, invoice: rows?.[0] };
  }

  if (action === "updateInvoiceStatus") {
    const id = String(p.invoiceId || p.id || "").trim();
    const status = String(p.status || "").trim();
    if (!id || !status) return { ok: false, error: "MISSING_FIELDS" };
    const patch: any = { status };
    if (status === "pago") patch.paid_at = new Date().toISOString().slice(0, 10);
    const rows = await sb(`invoices?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: patch,
    });
    return { ok: true, action, invoice: rows?.[0] || null };
  }

  if (action === "listExpenses") {
    const rows = await sb(
      "expenses?select=id,invoice_date,supplier_name,expense_type,total_amount,notes,receipt_doc_id,expense_obra_allocations(obra_id,allocated_amount,obras(obra_code,project_name))&order=invoice_date.desc&limit=40",
    );
    return { ok: true, action, expenses: rows };
  }

  if (action === "createExpense") {
    const totalAmount = Number(p.totalAmount ?? p.amount ?? 0);
    const supplierName = String(p.supplierName || p.supplier || "Fornecedor").trim();
    const expenseType = String(p.expenseType || p.category || "Outro").trim();
    const invoiceDate = String(p.invoiceDate || p.expenseDate || new Date().toISOString().slice(0, 10));
    if (!totalAmount) return { ok: false, error: "MISSING_EXPENSE_AMOUNT" };

    const rows = await sb("expenses", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          submitted_by_id: ctx.employeeId || null,
          invoice_date: invoiceDate,
          supplier_name: supplierName,
          expense_type: expenseType,
          total_amount: totalAmount,
          notes: p.notes || p.description || null,
        },
      ],
    });
    const expense = rows?.[0];

    if (expense && p.obraId) {
      await sb("expense_obra_allocations", {
        method: "POST",
        body: [{ expense_id: expense.id, obra_id: p.obraId, allocated_amount: totalAmount }],
      });
    }

    let archivedDoc: { documentId: string; driveUrl: string } | null = null;
    if (expense && ctx.pendingMedia?.base64) {
      const ext = ctx.pendingMedia.mimeType.includes("pdf")
        ? "pdf"
        : ctx.pendingMedia.mimeType.includes("png")
          ? "png"
          : "jpg";
      const safeSupplier = supplierName.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 30);
      archivedDoc = await archiveReceiptToDrive({
        base64: ctx.pendingMedia.base64,
        mimeType: ctx.pendingMedia.mimeType,
        fileName: ctx.pendingMedia.fileName || `Recibo_${invoiceDate}_${safeSupplier}.${ext}`,
        expenseId: expense.id,
        uploadedBy: ctx.employeeId,
      });
    }

    return { ok: true, action, expense, receiptArchived: Boolean(archivedDoc), receiptDriveUrl: archivedDoc?.driveUrl || null };
  }

  // 7. HR — EMPLOYEES & LEAVE REQUESTS
  if (action === "listEmployees") {
    const rows = await sb(
      "employees?select=id,full_name,email,phone,app_role,status,kpi_atp_score&status=eq.active&order=full_name",
    );
    return { ok: true, action, employees: rows };
  }

  if (action === "listLeaveRequests") {
    const filter = p.status ? `&coord_status=eq.${encodeURIComponent(p.status)}` : "";
    const rows = await sb(
      `leave_requests?select=id,request_code,employee_id,absence_date,end_date,reason,notes,coord_status,hr_status,payroll_decision,employees(full_name)&order=created_at.desc&limit=30${filter}`,
    );
    return { ok: true, action, leaveRequests: rows };
  }

  if (action === "updateLeaveRequest") {
    const id = String(p.leaveRequestId || p.id || "").trim();
    const status = String(p.status || "").trim();
    if (!id || !status) return { ok: false, error: "MISSING_FIELDS" };
    const patch: any = { coord_status: status, hr_status: status, reviewed_by_id: ctx.employeeId || null };
    if (p.payrollDecision) patch.payroll_decision = p.payrollDecision;
    const rows = await sb(`leave_requests?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: patch,
    });
    return { ok: true, action, leaveRequest: rows?.[0] || null };
  }

  // 7B. TEAM MESSAGING — SEND WHATSAPP TEXT OR VOICE NOTE TO AN EMPLOYEE
  if (action === "notifyEmployee") {
    if (ctx.appRole !== "admin" && ctx.appRole !== "office" && ctx.appRole !== "coordenador") {
      return { ok: false, error: "FORBIDDEN", message: "Apenas Administração, Escritório ou Coordenadores podem enviar avisos via Emma a outros colaboradores." };
    }
    const msgText = String(p.message || "").trim();
    if (!msgText) return { ok: false, error: "MISSING_MESSAGE" };

    // Resolve target employee by ID or fuzzy name
    let target: any = null;
    if (p.employeeId) {
      const rows = await sb(`employees?select=id,full_name,phone,email,status&id=eq.${encodeURIComponent(p.employeeId)}&limit=1`);
      target = rows?.[0] || null;
    } else if (p.employeeName) {
      const q = encodeURIComponent(`%${String(p.employeeName).trim()}%`);
      const rows = await sb(`employees?select=id,full_name,phone,email,status&full_name=ilike.${q}&status=eq.active&limit=5`);
      target = rows?.[0] || null;
    }
    if (!target) {
      return { ok: false, error: "EMPLOYEE_NOT_FOUND", message: `Não encontrei nenhum colaborador ativo com '${p.employeeName || p.employeeId}'.` };
    }

    const title = String(p.title || `Aviso de ${ctx.displayName}`).trim();
    const formattedMsg = `📣 *${title}*\n\n${msgText}\n\n— _Enviado pela Emma a pedido de ${ctx.displayName}_`;

    // 1. Always log in-app notification in public.notifications
    await sb("notifications", {
      method: "POST",
      body: [
        {
          recipient_user_id: target.id,
          title,
          message: msgText,
          action_route: p.obraId ? `obras/${p.obraId}` : null,
        },
      ],
    });

    // 2. Check phone number for WhatsApp delivery
    const rawDigits = String(target.phone || "").replace(/\D/g, "");
    if (!rawDigits || rawDigits.length < 9) {
      return {
        ok: true,
        action,
        employee: { id: target.id, full_name: target.full_name },
        inAppNotified: true,
        whatsappSent: false,
        reason: `O colaborador ${target.full_name} ainda não tem número de telemóvel preenchido na ficha de Colaboradores no ERP. A notificação ficou registada no ERP, mas não foi possível enviar WhatsApp.`,
      };
    }
    const toE164 = rawDigits.length === 9 ? `351${rawDigits}` : rawDigits;
    const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "";
    const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
    if (!accessToken || !phoneNumberId) {
      return { ok: false, error: "WHATSAPP_NOT_CONFIGURED", inAppNotified: true, whatsappSent: false };
    }

    const asVoiceNote = Boolean(p.asVoiceNote);
    const sendTemplateFallback = async () => {
      const firstName = String(target.full_name || "Equipa").split(" ")[0];
      const safeBody = msgText.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 900);
      const tplR = await fetch(`https://graph.facebook.com/v22.0/${phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: toE164,
          type: "template",
          template: {
            name: "aviso_equipa_emma",
            language: { code: "pt_PT" },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: firstName },
                  { type: "text", text: ctx.displayName },
                  { type: "text", text: safeBody },
                ],
              },
            ],
          },
        }),
      });
      const tplData = await tplR.json();
      return { ok: tplR.ok, data: tplData };
    };

    // Check if the employee has messaged Emma on WhatsApp in the last 23 hours (Meta 24h service window).
    // Meta returns HTTP 200 synchronously on free-form sends outside 24h and drops them asynchronously (131047),
    // so we MUST route directly to the approved Utility Template whenever outside the 24h window!
    let within24hWindow = false;
    try {
      const convRows = await sb(
        `emma_conversations?select=id&channel=eq.whatsapp&external_key=eq.${encodeURIComponent(toE164)}&limit=1`,
      );
      if (convRows?.[0]?.id) {
        const cutoff = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString();
        const recentInbound = await sb(
          `emma_messages?select=id&conversation_id=eq.${convRows[0].id}&direction=eq.inbound&created_at=gt.${encodeURIComponent(cutoff)}&limit=1`,
        );
        within24hWindow = Boolean(recentInbound?.[0]?.id);
      }
    } catch (e) {
      console.warn("24h window check fallback:", e);
    }

    if (!within24hWindow) {
      const tpl = await sendTemplateFallback();
      if (tpl.ok) {
        return {
          ok: true,
          action,
          employee: { id: target.id, full_name: target.full_name, phone: toE164 },
          inAppNotified: true,
          whatsappSent: true,
          format: "utility_template",
          note: "Enviado via template oficial aprovado pela Meta (aviso_equipa_emma) porque o colaborador não iniciou conversa nas últimas 24h.",
          messageId: tpl.data?.messages?.[0]?.id,
        };
      }
      return {
        ok: true,
        action,
        employee: { id: target.id, full_name: target.full_name, phone: toE164 },
        inAppNotified: true,
        whatsappSent: false,
        whatsappError: tpl.data?.error?.message || "Falha ao enviar template aviso_equipa_emma.",
      };
    }

    if (asVoiceNote) {
      // Generate native OGG/Opus voice note via Gemini 3.8 Flash-Lite TTS and upload to Meta Media API
      try {
        const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
        const spoken = `Olá ${target.full_name.split(" ")[0]}, aqui é a Emma da ConcreteCare com um recado de ${ctx.displayName}: ${msgText}`
          .replace(/[*_`#>\[\]]/g, "")
          .slice(0, 1800);
        let ttsJson: any = null;
        for (const fmt of [
          { type: "audio", mime_type: "audio/l16", sample_rate: 24000 },
          { type: "audio", mime_type: "audio/mp3" },
        ]) {
          const ttsR = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              model: "gemini-3.8-flash-lite-tts",
              input: [{
                type: "user_input",
                content: [{
                  type: "text",
                  text: spoken,
                  annotations: [{ type: "speech_metadata", style: "natural European Portuguese, clear, warm and professional" }],
                }],
              }],
              response_format: fmt,
              generation_config: { speech_config: [{ voice: "Kore" }] },
              store: false,
            }),
          });
          if (ttsR.ok) {
            ttsJson = await ttsR.json();
            break;
          }
        }
        let audioB64 = "";
        let audioMime = "audio/mp3";
        for (const step of ttsJson?.steps || []) {
          if (step.type === "model_output") {
            for (const c of step.content || []) {
              if (c.type === "audio" && c.data) {
                audioB64 = c.data;
                if (c.mime_type) audioMime = c.mime_type;
              }
            }
          }
        }
        if (audioB64) {
          let bytes = base64ToUint8Array(audioB64);
          let isOgg = audioMime.includes("ogg") || audioMime.includes("opus");
          if (audioMime.includes("l16") || audioMime.includes("pcm")) {
            bytes = encodePcm16MonoToOggOpus(bytes, 24000);
            isOgg = true;
          }
          const waMime = isOgg ? "audio/ogg" : "audio/mpeg";
          const ext = isOgg ? "ogg" : "mp3";
          const form = new FormData();
          form.append("messaging_product", "whatsapp");
          form.append("type", waMime);
          form.append("file", new Blob([bytes], { type: waMime }), `emma_aviso.${ext}`);
          const up = await fetch(`https://graph.facebook.com/v22.0/${phoneNumberId}/media`, {
            method: "POST",
            headers: { Authorization: `Bearer ${accessToken}` },
            body: form,
          });
          const upJson = await up.json();
          if (up.ok && upJson.id) {
            const sendA = await fetch(`https://graph.facebook.com/v22.0/${phoneNumberId}/messages`, {
              method: "POST",
              headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
              body: JSON.stringify({
                messaging_product: "whatsapp",
                recipient_type: "individual",
                to: toE164,
                type: "audio",
                audio: isOgg ? { id: upJson.id, voice: true } : { id: upJson.id },
              }),
            });
            const sendAData = await sendA.json();
            if (sendA.ok) {
              return { ok: true, action, employee: { id: target.id, full_name: target.full_name, phone: toE164 }, inAppNotified: true, whatsappSent: true, format: isOgg ? "voice_note_ogg" : "audio_mp3", messageId: sendAData?.messages?.[0]?.id };
            }
            const fb = await sendTemplateFallback();
            if (fb.ok) {
              return { ok: true, action, employee: { id: target.id, full_name: target.full_name, phone: toE164 }, inAppNotified: true, whatsappSent: true, format: "utility_template", note: "Enviado como template oficial (fora da janela de 24h para áudio direto).", messageId: fb.data?.messages?.[0]?.id };
            }
            return {
              ok: true,
              action,
              employee: { id: target.id, full_name: target.full_name, phone: toE164 },
              inAppNotified: true,
              whatsappSent: false,
              whatsappError: sendAData?.error?.message || `HTTP ${sendA.status}`,
              templateFallbackError: fb.data?.error?.message || null,
            };
          }
        }
      } catch (e) {
        console.warn("notifyEmployee TTS fallback to text:", e);
      }
    }

    // Send WhatsApp text message
    const waR = await fetch(`https://graph.facebook.com/v22.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: toE164,
        type: "text",
        text: { preview_url: false, body: formattedMsg.slice(0, 3900) },
      }),
    });
    const waData = await waR.json();
    if (!waR.ok) {
      const fb = await sendTemplateFallback();
      if (fb.ok) {
        return {
          ok: true,
          action,
          employee: { id: target.id, full_name: target.full_name, phone: toE164 },
          inAppNotified: true,
          whatsappSent: true,
          format: "utility_template",
          note: "Enviado como template oficial ConcreteCare (fora da janela de 24h).",
          messageId: fb.data?.messages?.[0]?.id,
        };
      }
      return {
        ok: true,
        action,
        employee: { id: target.id, full_name: target.full_name, phone: toE164 },
        inAppNotified: true,
        whatsappSent: false,
        whatsappError: waData?.error?.message || `HTTP ${waR.status}`,
        templateFallbackError: fb.data?.error?.message || null,
      };
    }
    return {
      ok: true,
      action,
      employee: { id: target.id, full_name: target.full_name, phone: toE164 },
      inAppNotified: true,
      whatsappSent: true,
      format: "text",
      messageId: waData?.messages?.[0]?.id,
    };
  }

  // 8. CORPORATE KNOWLEDGE BASE (ADMIN-ONLY)
  if (action === "listKnowledgeEntries") {
    const rows = await sb(
      "emma_knowledge_base?select=slug,title,category,is_financial_confidential,applies_to,priority,updated_at&is_active=eq.true&order=priority.asc",
    );
    return { ok: true, action, entries: rows };
  }

  if (action === "saveKnowledgeEntry") {
    const rawSlug = String(p.slug || "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "");
    const title = String(p.title || "").trim();
    const content = String(p.content || p.content_md || "").trim();
    const category = String(p.category || "technical_sop").trim();
    const mode = String(p.mode || "append").trim().toLowerCase(); // "append" | "replace"
    const isConf = Boolean(p.isFinancialConfidential ?? false);

    if (!rawSlug || !content) return { ok: false, error: "MISSING_KB_FIELDS", message: "slug e content são obrigatórios." };

    const existingRows = await sb(`emma_knowledge_base?slug=eq.${encodeURIComponent(rawSlug)}&limit=1`);
    const existing = existingRows?.[0] || null;
    const stamp = new Date().toISOString().slice(0, 10);

    if (existing) {
      const updatedMd =
        mode === "replace"
          ? content
          : `${existing.content_md}\n\n[Atualização ${stamp} por ${ctx.displayName}]:\n${content}`;
      const patched = await sb(`emma_knowledge_base?id=eq.${existing.id}`, {
        method: "PATCH",
        prefer: "return=representation",
        body: {
          ...(title ? { title } : {}),
          content_md: updatedMd,
          ...(p.isFinancialConfidential !== undefined ? { is_financial_confidential: isConf } : {}),
        },
      });
      return { ok: true, action, mode, entry: patched?.[0] || null };
    }

    const validCats = new Set(["company_profile", "technical_sop", "product_datasheet", "commercial_policy", "rfq_rules", "faq_sales"]);
    const safeCat = validCats.has(category) ? category : "technical_sop";
    const created = await sb("emma_knowledge_base", {
      method: "POST",
      prefer: "return=representation",
      body: [
        {
          slug: rawSlug,
          title: title || rawSlug,
          category: safeCat,
          content_md: `[Criado ${stamp} por ${ctx.displayName}]:\n${content}`,
          is_financial_confidential: isConf,
          applies_to: ["all"],
          priority: 25,
          is_active: true,
        },
      ],
    });
    return { ok: true, action, mode: "create", entry: created?.[0] || null };
  }

  // 9. UNIVERSAL READ-ONLY TABLE QUERY
  if (action === "queryTable") {
    const table = String(p.table || "").trim();
    if (!ALLOWED_QUERY_TABLES.has(table)) {
      return { ok: false, error: "TABLE_NOT_ALLOWED", allowed: [...ALLOWED_QUERY_TABLES] };
    }
    const select = encodeURIComponent(String(p.select || "*"));
    const limit = Math.min(50, Math.max(1, Number(p.limit || 20)));
    const order = p.order ? `&order=${encodeURIComponent(String(p.order))}` : "";
    let filters = "";
    if (p.filters && typeof p.filters === "object") {
      for (const [col, val] of Object.entries(p.filters)) {
        if (/^[a-z0-9_]+$/i.test(col)) {
          filters += `&${col}=${encodeURIComponent(String(val))}`;
        }
      }
    }
    const rows = await sb(`${table}?select=${select}&limit=${limit}${order}${filters}`);
    return { ok: true, action, table, count: rows?.length || 0, rows };
  }

  return { ok: false, error: "UNKNOWN_ACTION", action };
}

// =============================================================================
// GEMINI INTERACTIONS API TOOL DECLARATIONS (ROLE-FILTERED)
// =============================================================================

export function buildGeminiTools(ctx: ErpCallerContext) {
  const allTools: Array<{
    type: "function";
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  }> = [
    {
      type: "function",
      name: "getDashboardSummary",
      description: "Get a high-level summary of ConcreteCare ERP: processes, obras, transport guides, quotes, proposals, and invoices.",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "getCatalog",
      description: "Get master catalog of work types, activities (with PVP/cost), and zones. Pass 'query' or 'workType' to filter activities quickly, and 'includeLocations: true' only when warehouse/jobsite locations are needed.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Optional keyword filter on activity code or name (e.g. 'impermeabilizacao', 'fissura', 'junta')" },
          workType: { type: "string", description: "Optional work type filter (e.g. 'Tanking', 'Reabilitação')" },
          includeLocations: { type: "boolean", description: "Set true only if you also need active warehouse/jobsite locations" },
        },
      },
    },
    {
      type: "function",
      name: "findClient",
      description: "Search clients by name, NIF, or email.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "Search string (name, NIF, or email)" } },
        required: ["query"],
      },
    },
    {
      type: "function",
      name: "createClient",
      description: "Create a new client (or return existing match by NIF/name).",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          nif: { type: "string" },
          email: { type: "string" },
          phone: { type: "string" },
          city: { type: "string" },
          address: { type: "string" },
        },
        required: ["name"],
      },
    },
    {
      type: "function",
      name: "findContact",
      description: "Search client contacts by name, email, or phone.",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
    {
      type: "function",
      name: "createContact",
      description: "Create a new contact linked to a client.",
      parameters: {
        type: "object",
        properties: {
          fullName: { type: "string" },
          email: { type: "string" },
          phone: { type: "string" },
          job_role: { type: "string" },
          clientId: { type: "string" },
        },
        required: ["fullName"],
      },
    },
    {
      type: "function",
      name: "findProcess",
      description: "Search CRM processes/projects by name, process code (PRJ-*), or city.",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
    {
      type: "function",
      name: "listProcesses",
      description: "List recent CRM processes, optionally filtered by phase (em_projeto, em_obra, concluido, cancelado).",
      parameters: {
        type: "object",
        properties: {
          phase: { type: "string", enum: ["em_projeto", "em_obra", "concluido", "cancelado"] },
          limit: { type: "number" },
        },
      },
    },
    {
      type: "function",
      name: "createProcess",
      description: "Create a new CRM process/project.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          clientId: { type: "string" },
          city: { type: "string" },
          address: { type: "string" },
          priority: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
          notes: { type: "string" },
        },
        required: ["name"],
      },
    },
    {
      type: "function",
      name: "listQuotes",
      description: "List technical quotes, optionally filtered by processId or status.",
      parameters: {
        type: "object",
        properties: { processId: { type: "string" }, status: { type: "string" } },
      },
    },
    {
      type: "function",
      name: "getQuote",
      description: "Get full details and line items of a quote by UUID or quote_code (e.g. O-26519.02.A.1).",
      parameters: {
        type: "object",
        properties: { quoteId: { type: "string" } },
        required: ["quoteId"],
      },
    },
    {
      type: "function",
      name: "createRFQWithDraftQuote",
      description: "Create a new RFQ (client + contact + process + draft quote with lines). Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          projectName: { type: "string" },
          city: { type: "string" },
          client: { type: "object", properties: { name: { type: "string" }, nif: { type: "string" }, email: { type: "string" }, phone: { type: "string" } } },
          contact: { type: "object", properties: { fullName: { type: "string" }, email: { type: "string" }, phone: { type: "string" } } },
          workType: { type: "string" },
          lines: {
            type: "array",
            items: {
              type: "object",
              properties: {
                activityName: { type: "string" },
                structuralElement: { type: "string" },
                unit: { type: "string" },
                quantity: { type: "number" },
              },
            },
          },
        },
        required: ["projectName"],
      },
    },
    {
      type: "function",
      name: "listProposals",
      description: "List commercial proposals, optionally filtered by status or processId.",
      parameters: {
        type: "object",
        properties: { status: { type: "string" }, processId: { type: "string" } },
      },
    },
    {
      type: "function",
      name: "getProposal",
      description: "Get full details and lines of a commercial proposal by UUID or proposal_code (PC-*).",
      parameters: {
        type: "object",
        properties: { proposalId: { type: "string" } },
        required: ["proposalId"],
      },
    },
    {
      type: "function",
      name: "createProposalFromQuote",
      description: "Create a commercial proposal from an existing quote. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: { quoteId: { type: "string" }, paymentTerms: { type: "string" } },
        required: ["quoteId"],
      },
    },
    {
      type: "function",
      name: "updateProposalStatus",
      description: "Update a commercial proposal's status. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: { proposalId: { type: "string" }, status: { type: "string" } },
        required: ["proposalId", "status"],
      },
    },
    {
      type: "function",
      name: "listObras",
      description: "List construction jobs (obras), optionally filtered by status (e.g. em_execucao, planeada, adjudicada).",
      parameters: {
        type: "object",
        properties: { status: { type: "string" } },
      },
    },
    {
      type: "function",
      name: "getObra",
      description: "Get full details of an obra (team, zones, recent daily reports, and financial summary if permitted) by UUID or obra_code (OBRA-*).",
      parameters: {
        type: "object",
        properties: { obraId: { type: "string" } },
        required: ["obraId"],
      },
    },
    {
      type: "function",
      name: "updateObra",
      description: "Update obra status, dates, progress_pct, or notes. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          obraId: { type: "string" },
          status: { type: "string" },
          progress_pct: { type: "number" },
          planned_start_date: { type: "string" },
          planned_end_date: { type: "string" },
          notes: { type: "string" },
        },
        required: ["obraId"],
      },
    },
    {
      type: "function",
      name: "allocateTeam",
      description: "Allocate an employee to an obra. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          obraId: { type: "string" },
          employeeId: { type: "string" },
          role: { type: "string", enum: ["lider_equipa", "encarregado", "operacional"] },
          startDate: { type: "string" },
          endDate: { type: "string" },
        },
        required: ["obraId", "employeeId"],
      },
    },
    {
      type: "function",
      name: "listDailyReports",
      description: "List recent daily site reports (Diário de Obra), optionally filtered by obraId.",
      parameters: {
        type: "object",
        properties: { obraId: { type: "string" } },
      },
    },
    {
      type: "function",
      name: "getDailyForemanBriefing",
      description: "Get the employee's daily Foreman briefing for today (08:00-17:00, lunch 12:00-13:00): allocated obras, open zones/tasks, remaining quantities, whether the user is the Team Leader, and today's before/after photo status.",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "Optional YYYY-MM-DD (defaults to today in Europe/Lisbon)" },
          obraId: { type: "string", description: "Optional Obra UUID to inspect" },
          employeeId: { type: "string", description: "Admin/Coordenador only: inspect briefing for a specific employee UUID" },
        },
      },
    },
    {
      type: "function",
      name: "startFieldTask",
      description: "Open/start a daily jobsite task in field_work_logs and automatically archive any attached WhatsApp initial photo (photo_before) to Google Drive Vault (also extracts EXIF GPS if present). ALWAYS evaluate photoMatchStatus visually first!",
      parameters: {
        type: "object",
        properties: {
          obraId: { type: "string", description: "Obra UUID (optional if employee has a single active allocation)" },
          obraCode: { type: "string", description: "Optional Obra code (e.g. OBRA-26453)" },
          obraZoneId: { type: "string", description: "Optional obra_zones UUID from getDailyForemanBriefing" },
          areaName: { type: "string", description: "Zone/area name (e.g. 'Muro Norte', 'Zona Única')" },
          activityName: { type: "string", description: "Activity name (e.g. 'Reparação de Fissuras')" },
          photoMatchStatus: {
            type: "string",
            enum: ["valid", "mismatch", "unclear"],
            description: "Visual QA check: 'valid' if photo genuinely shows the concrete/jobsite task surface, 'mismatch' if unrelated (e.g. laptop, office, car, selfie), 'unclear' if too blurry/dark.",
          },
          photoVerificationNote: { type: "string", description: "Short technical visual observation of the photo (what is visible, substrate condition, or why it mismatches)." },
          allowTestOverride: { type: "boolean", description: "Admin ONLY: set true ONLY if an Admin explicitly says this is a test photo override." },
          notes: { type: "string", description: "Optional start notes" },
        },
      },
    },
    {
      type: "function",
      name: "finishFieldTask",
      description: "Close/finish today's open jobsite task in field_work_logs (status='concluida'), archive any attached final photo (photo_after) to Google Drive Vault, and (for Team Leaders) update obra_zones executed_qty/progress_pct and the Diário de Obra (daily_site_reports). ALWAYS evaluate photoMatchStatus visually first!",
      parameters: {
        type: "object",
        properties: {
          workLogId: { type: "string", description: "Optional field_work_logs UUID (auto-finds today's open task if omitted)" },
          obraId: { type: "string", description: "Optional Obra UUID" },
          obraCode: { type: "string", description: "Optional Obra code" },
          obraZoneId: { type: "string", description: "Optional obra_zones UUID" },
          qtyProduced: { type: "number", description: "Quantity executed today (e.g. m2, ml, un)" },
          progressPct: { type: "number", description: "Optional updated total zone completion percentage (0-100)" },
          durationHours: { type: "number", description: "Optional hours worked (auto-calculated from start time minus 1h lunch if omitted)" },
          materialsNotes: { type: "string", description: "Materials/products consumed today" },
          photoMatchStatus: {
            type: "string",
            enum: ["valid", "mismatch", "unclear"],
            description: "Visual QA check: 'valid' if photo genuinely shows the completed concrete/jobsite work, 'mismatch' if unrelated, 'unclear' if too blurry/dark.",
          },
          photoVerificationNote: { type: "string", description: "Short technical visual observation of the completed work or mismatch reason." },
          allowTestOverride: { type: "boolean", description: "Admin ONLY: set true ONLY if an Admin explicitly says this is a test photo override." },
          notes: { type: "string", description: "End-of-day completion notes" },
          occurrences: { type: "string", description: "Any site occurrences or extra work notes for the Diário de Obra" },
          stoppageReason: { type: "string", description: "Reason for any work stoppage (e.g. chuva, falta de frente)" },
        },
      },
    },
    {
      type: "function",
      name: "getDailyForemanSummary",
      description: "ADMIN / OFFICE / COORDENADOR: Get today's executive Foreman digest across all active obras — all started/finished tasks, before/after photo counts (Team Leader + crew cross-reference), missing check-ins, and Diários de Obra.",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "Optional YYYY-MM-DD (defaults to today in Europe/Lisbon)" },
        },
      },
    },
    {
      type: "function",
      name: "listLocations",
      description: "List active warehouses, vans, and jobsite locations.",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "getJobsiteInventory",
      description: "Get live stock balances of tools, equipment, and materials at a specific obra/location or across all locations.",
      parameters: {
        type: "object",
        properties: {
          obraId: { type: "string" },
          locationId: { type: "string" },
          onlyTools: { type: "boolean" },
        },
      },
    },
    {
      type: "function",
      name: "listTransportGuides",
      description: "List recent transport guides (Guias de Transporte).",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "createTransportGuide",
      description: "Create a new transport guide (Guia de Transporte) moving tools/materials between locations. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          originLocationId: { type: "string" },
          destinationLocationId: { type: "string" },
          driver: { type: "string" },
          obraId: { type: "string" },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: { resourceId: { type: "string" }, quantity: { type: "number" } },
              required: ["resourceId", "quantity"],
            },
          },
        },
        required: ["originLocationId", "destinationLocationId", "items"],
      },
    },
    {
      type: "function",
      name: "listInvoices",
      description: "List invoices, optionally filtered by status (pendente_toconline, aguardando_pagamento, vencido, pago) or obraId.",
      parameters: {
        type: "object",
        properties: { status: { type: "string" }, obraId: { type: "string" } },
      },
    },
    {
      type: "function",
      name: "createInvoice",
      description: "Create a new invoice for an obra. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          obraId: { type: "string" },
          invoiceCode: { type: "string" },
          description: { type: "string" },
          amount: { type: "number" },
          dueAt: { type: "string" },
        },
        required: ["obraId", "amount"],
      },
    },
    {
      type: "function",
      name: "updateInvoiceStatus",
      description: "Update an invoice's status (e.g. pago, vencido, aguardando_pagamento). Requires user confirmation.",
      parameters: {
        type: "object",
        properties: { invoiceId: { type: "string" }, status: { type: "string" } },
        required: ["invoiceId", "status"],
      },
    },
    {
      type: "function",
      name: "listExpenses",
      description: "List recent expenses and their obra allocations.",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "createExpense",
      description: "Log a new supplier expense (and automatically archive any attached receipt photo/PDF to Google Drive). Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          supplierName: { type: "string", description: "Supplier / vendor name" },
          totalAmount: { type: "number", description: "Total amount in EUR" },
          expenseType: { type: "string", description: "Combustível, Material, Alojamento, Alimentação, Portagens, Outro" },
          invoiceDate: { type: "string", description: "YYYY-MM-DD" },
          obraId: { type: "string", description: "Optional Obra UUID to allocate the expense to" },
          notes: { type: "string" },
        },
        required: ["supplierName", "totalAmount", "expenseType"],
      },
    },
    {
      type: "function",
      name: "listEmployees",
      description: "List active ConcreteCare employees.",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "listLeaveRequests",
      description: "List employee leave/absence requests, optionally filtered by status (pendente, aprovado, rejeitado).",
      parameters: {
        type: "object",
        properties: { status: { type: "string" } },
      },
    },
    {
      type: "function",
      name: "updateLeaveRequest",
      description: "Approve or reject a leave request. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          leaveRequestId: { type: "string" },
          status: { type: "string", enum: ["aprovado", "rejeitado"] },
        },
        required: ["leaveRequestId", "status"],
      },
    },
    {
      type: "function",
      name: "notifyEmployee",
      description: "Send a WhatsApp message (text or voice note) AND an in-app ERP notification to a ConcreteCare employee (e.g. to inform them about a scheduled job, betonagem, or task). Available to Admin, Office, and Coordenador.",
      parameters: {
        type: "object",
        properties: {
          employeeName: { type: "string", description: "Full or partial name of the employee (e.g. 'João Benard')" },
          employeeId: { type: "string", description: "Optional employee UUID if known" },
          title: { type: "string", description: "Short subject/title (e.g. 'Obra Belém Vista — Segunda-feira')" },
          message: { type: "string", description: "Clear message in Portuguese to deliver to the employee" },
          asVoiceNote: { type: "boolean", description: "Set true if the caller asked to send an audio/voice note instead of text" },
          obraId: { type: "string", description: "Optional Obra UUID for the in-app notification link" },
        },
        required: ["message"],
      },
    },
    {
      type: "function",
      name: "listKnowledgeEntries",
      description: "ADMIN ONLY: List all entries in Emma's permanent Corporate Knowledge Base (slugs, titles, categories).",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "saveKnowledgeEntry",
      description: "ADMIN ONLY: Permanently save a procedure correction, new SOP rule, or corporate instruction into Emma's Corporate Knowledge Base (public.emma_knowledge_base). Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          slug: {
            type: "string",
            description: "Target KB slug to update (e.g. 'tanking-technical-sop', 'seal-technical-sop', 'restore-technical-sop', 'company-profile-and-voice', 'email-rfq-qualification-rules') or a new kebab-case slug.",
          },
          title: { type: "string", description: "Title for new entry (optional when appending to existing slug)." },
          category: {
            type: "string",
            enum: ["company_profile", "technical_sop", "product_datasheet", "commercial_policy", "rfq_rules", "faq_sales"],
          },
          mode: {
            type: "string",
            enum: ["append", "replace"],
            description: "Use 'append' (default) to add a dated correction/rule to an existing SOP without losing prior text, or 'replace' to overwrite.",
          },
          content: { type: "string", description: "The exact procedure correction, rule, or technical fact to store permanently." },
          isFinancialConfidential: {
            type: "boolean",
            description: "Set true ONLY if this contains internal costs, margins, or confidential commercial pricing (hidden from field staff).",
          },
        },
        required: ["slug", "content"],
      },
    },
    {
      type: "function",
      name: "queryTable",
      description: "Flexible read-only query on any allowed ERP table or view (e.g. v_kanban_pipeline, v_stock_balances, v_obra_financial_summary, resources, suppliers).",
      parameters: {
        type: "object",
        properties: {
          table: { type: "string" },
          select: { type: "string" },
          filters: { type: "object", description: "PostgREST filter map, e.g. { status: 'eq.active' }" },
          order: { type: "string" },
          limit: { type: "number" },
        },
        required: ["table"],
      },
    },
  ];

  const erpFiltered = allTools.filter((t) => checkPermission(t.name, {}, ctx) === null);
  if (isConcreteCareWorkspaceEmail(ctx.email)) {
    return [...erpFiltered, ...buildWorkspaceGeminiTools()];
  }
  return erpFiltered;
}
