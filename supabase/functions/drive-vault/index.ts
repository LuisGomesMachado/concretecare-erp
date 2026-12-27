// =============================================================================
// ConcreteCare ERP — Hybrid Google Drive Vault (Supabase Edge Function)
// =============================================================================
// Keeps business PDFs, Proposals, Autos, Termos, Invoices, Accountant Receipts,
// and HR Employee folders in your exact Google Drive hierarchy — WITHOUT
// setting ANYONE_WITH_LINK public permissions!
//
// Actions (POST JSON):
//   - "ensure_folder": Resolves/creates nested Drive subfolders under a root folder
//   - "upload":        Uploads a file to Drive + registers it in public.documents
//   - "download":      Authenticated private proxy (enforces public.documents RLS)
//
// Required Supabase Secrets:
//   - SUPABASE_URL                  (provided automatically by Supabase)
//   - SUPABASE_ANON_KEY             (provided automatically by Supabase)
//   - SUPABASE_SERVICE_ROLE_KEY     (provided automatically by Supabase)
//   - GOOGLE_SERVICE_ACCOUNT_JSON   (contents of google-service-account.json)
// =============================================================================

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

// Canonical ConcreteCare Google Drive Root Folders (from 0_Config.js & 7_Mod_System.js)
const DRIVE_ROOTS: Record<string, string> = {
  clients: "10oRNGSAxFDuKbLZT49opFCOj086TAPgT",
  processes: "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU",
  proposals: "1rGmpZH53wxuL8ot81qdhnsBFuN22uJa5",
  guias: "1NNf_HJ_AoV41sa2kZGfMwmDIkRiZmTEq",
  expenses_internal: "1wpi_0PZ2gt_QhaSfrQE8RSCqOX8_887c",
  accounting: "1OFHN-pU-JSghvzQhXdxdxs3RgOk5MOxW",
  hr: "1xffmpyG6sfl5lxJYDdaYGxWH4zumUsYp"
};

function jsonResp(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" }
  });
}

// =============================================================================
// 1. GOOGLE SERVICE ACCOUNT OAUTH2 (PURE WEB CRYPTO RS256)
// =============================================================================

function b64uBytes(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64uStr(str: string): string {
  return b64uBytes(new TextEncoder().encode(str));
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----BEGIN [^-]+-----/g, "").replace(/-----END [^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

let cachedToken: { token: string; exp: number } | null = null;

async function getGoogleDriveToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp > now + 60) return cachedToken.token;

  const rawSa = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") || "";
  if (!rawSa) throw new Error("Secret GOOGLE_SERVICE_ACCOUNT_JSON não configurado.");
  const sa = JSON.parse(rawSa);

  const header = b64uStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64uStr(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/documents",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claim}`));
  const jwt = `${header}.${claim}.${b64uBytes(new Uint8Array(sig))}`;

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });
  const data = await resp.json();
  if (!data.access_token) throw new Error(`Google OAuth error: ${JSON.stringify(data)}`);
  cachedToken = { token: data.access_token, exp: now + (data.expires_in || 3600) };
  return data.access_token;
}

async function getGoogleGmailToken(impersonateEmail: string, scope = "https://www.googleapis.com/auth/gmail.compose"): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const rawSa = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") || "";
  if (!rawSa) throw new Error("Secret GOOGLE_SERVICE_ACCOUNT_JSON não configurado.");
  const sa = JSON.parse(rawSa);

  const header = b64uStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64uStr(JSON.stringify({
    iss: sa.client_email,
    sub: impersonateEmail,
    scope,
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claim}`));
  const jwt = `${header}.${claim}.${b64uBytes(new Uint8Array(sig))}`;

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });
  const data = await resp.json();
  if (!data.access_token) {
    throw new Error(`Gmail OAuth (Domain-Wide Delegation) falhou para ${impersonateEmail}: ${data.error_description || data.error || JSON.stringify(data)}`);
  }
  return data.access_token;
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

function wrapBase64(b64: string): string {
  return b64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

// =============================================================================
// 2. GOOGLE DRIVE API HELPERS (ESCAPED QUERIES, ZERO PUBLIC SHARING)
// =============================================================================

function escapeDriveQuery(val: string): string {
  return String(val || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

async function ensureChildFolder(token: string, parentId: string, folderName: string): Promise<{ id: string; url: string }> {
  const safeName = escapeDriveQuery(folderName.trim());
  const q = `mimeType='application/vnd.google-apps.folder' and name='${safeName}' and '${escapeDriveQuery(parentId)}' in parents and trashed=false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`;

  const sResp = await fetch(searchUrl, { headers: { Authorization: `Bearer ${token}` } });
  const sData = await sResp.json();
  if (sData.files && sData.files.length > 0) {
    const f = sData.files[0];
    return { id: f.id, url: f.webViewLink || `https://drive.google.com/drive/folders/${f.id}` };
  }

  const cResp = await fetch("https://www.googleapis.com/drive/v3/files?fields=id,webViewLink&supportsAllDrives=true", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: folderName.trim(),
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId]
    })
  });
  const created = await cResp.json();
  if (!created.id) throw new Error(`Falha ao criar pasta Drive '${folderName}': ${JSON.stringify(created)}`);
  return { id: created.id, url: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}` };
}

async function resolveFolderPath(token: string, rootKeyOrId: string, subPath: string[] = []): Promise<{ id: string; url: string }> {
  let currentId = DRIVE_ROOTS[rootKeyOrId] || rootKeyOrId;
  let currentUrl = `https://drive.google.com/drive/folders/${currentId}`;
  for (const segment of subPath) {
    if (!segment || !segment.trim()) continue;
    const next = await ensureChildFolder(token, currentId, segment);
    currentId = next.id;
    currentUrl = next.url;
  }
  return { id: currentId, url: currentUrl };
}

async function uploadMultipartToDrive(
  token: string,
  parentId: string,
  fileName: string,
  mimeType: string,
  fileBytes: Uint8Array
): Promise<{ id: string; url: string; size: number }> {
  const boundary = "cc_drive_boundary_" + crypto.randomUUID().replace(/-/g, "");
  const metadata = JSON.stringify({ name: fileName, parents: [parentId] });

  const enc = new TextEncoder();
  const part1 = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`);
  const part2 = enc.encode(`\r\n--${boundary}--`);

  const body = new Uint8Array(part1.length + fileBytes.length + part2.length);
  body.set(part1, 0);
  body.set(fileBytes, part1.length);
  body.set(part2, part1.length + fileBytes.length);

  const resp = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink,size&supportsAllDrives=true",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body
    }
  );
  const data = await resp.json();
  if (!resp.ok || !data.id) {
    throw new Error(`Google Drive upload falhou (${resp.status}): ${JSON.stringify(data)}`);
  }
  return {
    id: data.id,
    url: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
    size: Number(data.size || fileBytes.length)
  };
}

// =============================================================================
// 3. SUPABASE AUTH & RLS HELPERS
// =============================================================================

async function verifyCaller(req: Request) {
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw { status: 401, message: "Token de autenticação em falta." };
  }
  const supaUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const svcKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const userResp = await fetch(`${supaUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: authHeader }
  });
  if (!userResp.ok) {
    throw { status: 401, message: "Sessão inválida ou expirada." };
  }
  const user = await userResp.json();

  // Check if internal employee
  const empResp = await fetch(
    `${supaUrl}/rest/v1/employees?select=id,app_role&auth_user_id=eq.${user.id}&status=eq.active&limit=1`,
    { headers: { apikey: svcKey, Authorization: `Bearer ${svcKey}` } }
  );
  const emps = empResp.ok ? await empResp.json() : [];
  return { user, employee: emps[0] || null, authHeader, supaUrl, anonKey, svcKey };
}

// =============================================================================
// 4. EDGE FUNCTION ENTRYPOINT
// =============================================================================

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return jsonResp({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  try {
    const caller = await verifyCaller(req);
    const body = await req.json();
    const action = String(body.action || "").trim();

    if (action === "ensure_folder") {
      if (!caller.employee) return jsonResp({ ok: false, error: "FORBIDDEN" }, 403);
      const token = await getGoogleDriveToken();
      const folder = await resolveFolderPath(token, String(body.root || "processes"), body.subPath || []);
      return jsonResp({ ok: true, folderId: folder.id, folderUrl: folder.url });
    }

    if (action === "upload") {
      if (!caller.employee) return jsonResp({ ok: false, error: "FORBIDDEN" }, 403);
      const { root = "processes", subPath = [], fileName, mimeType = "application/pdf", fileBase64, entityType, entityId, docCategory } = body;
      if (!fileName || !fileBase64 || !entityType || !entityId || !docCategory) {
        return jsonResp({ ok: false, error: "MISSING_FIELDS", message: "fileName, fileBase64, entityType, entityId e docCategory são obrigatórios." }, 400);
      }

      const rawB64 = String(fileBase64).includes("base64,") ? String(fileBase64).split("base64,")[1] : String(fileBase64);
      const bin = atob(rawB64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

      const token = await getGoogleDriveToken();
      const folder = await resolveFolderPath(token, String(root), Array.isArray(subPath) ? subPath : []);
      const uploaded = await uploadMultipartToDrive(token, folder.id, String(fileName), String(mimeType), bytes);

      // Register in public.documents with storage_provider = 'google_drive'
      const docResp = await fetch(`${caller.supaUrl}/rest/v1/documents`, {
        method: "POST",
        headers: {
          apikey: caller.svcKey,
          Authorization: `Bearer ${caller.svcKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation"
        },
        body: JSON.stringify([{
          entity_type: entityType,
          entity_id: entityId,
          doc_category: docCategory,
          storage_provider: "google_drive",
          drive_file_id: uploaded.id,
          drive_folder_id: folder.id,
          drive_url: uploaded.url,
          file_name: fileName,
          mime_type: mimeType,
          file_size_bytes: uploaded.size,
          uploaded_by: caller.employee.id
        }])
      });
      const docs = await docResp.json();
      if (!docResp.ok) throw new Error(`Falha ao registar documento: ${JSON.stringify(docs)}`);

      return jsonResp({
        ok: true,
        document: docs[0],
        driveFileId: uploaded.id,
        driveFolderId: folder.id,
        driveUrl: uploaded.url
      });
    }

    if (action === "download") {
      // Enforce RLS by querying public.documents WITH the caller's own JWT!
      const documentId = String(body.documentId || "").trim();
      if (!documentId) return jsonResp({ ok: false, error: "MISSING_DOCUMENT_ID" }, 400);

      const docResp = await fetch(
        `${caller.supaUrl}/rest/v1/documents?select=id,drive_file_id,file_name,mime_type,storage_provider&id=eq.${encodeURIComponent(documentId)}&limit=1`,
        { headers: { apikey: caller.anonKey, Authorization: caller.authHeader } }
      );
      const docs = docResp.ok ? await docResp.json() : [];
      const doc = docs[0];
      if (!doc || doc.storage_provider !== "google_drive" || !doc.drive_file_id) {
        return jsonResp({ ok: false, error: "NOT_FOUND_OR_FORBIDDEN" }, 404);
      }

      const token = await getGoogleDriveToken();
      const fileResp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.drive_file_id)}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!fileResp.ok) {
        return jsonResp({ ok: false, error: "DRIVE_DOWNLOAD_FAILED", status: fileResp.status }, 502);
      }

      return new Response(fileResp.body, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": doc.mime_type || "application/octet-stream",
          "Content-Disposition": `inline; filename="${String(doc.file_name || "document").replace(/"/g, "")}"`,
          "Cache-Control": "private, max-age=300"
        }
      });
    }

    if (action === "generate_proposal_pdf") {
      if (!caller.employee) return jsonResp({ ok: false, error: "FORBIDDEN" }, 403);
      const proposalId = String(body.proposalId || "").trim();
      const templateOverride = String(body.templateName || "").trim();
      if (!proposalId) return jsonResp({ ok: false, error: "MISSING_PROPOSAL_ID" }, 400);

      const sbHeaders = { apikey: caller.svcKey, Authorization: `Bearer ${caller.svcKey}` };
      const propResp = await fetch(
        `${caller.supaUrl}/rest/v1/proposals?id=eq.${encodeURIComponent(proposalId)}&select=*,clients(name,nif,city),processes(process_code,name,city),quotes(tee_days,teo_days,concrete_pours_cnt,work_types(name))&limit=1`,
        { headers: sbHeaders }
      );
      const propRows = await propResp.json();
      const prop = propRows?.[0];
      if (!prop) return jsonResp({ ok: false, error: "PROPOSAL_NOT_FOUND" }, 404);

      const linesResp = await fetch(
        `${caller.supaUrl}/rest/v1/proposal_lines?proposal_id=eq.${encodeURIComponent(proposalId)}&order=sort_order.asc`,
        { headers: sbHeaders }
      );
      const lines = (await linesResp.json()) || [];

      // Resolve Google Doc template from public.document_templates
      const wtName = prop.quotes?.work_types?.name || "Tanking";
      const desiredName = templateOverride || `TEMPLATE_DOC_${wtName}`;
      const tplResp = await fetch(
        `${caller.supaUrl}/rest/v1/document_templates?select=name,drive_file_id&name=ilike.TEMPLATE_DOC*`,
        { headers: sbHeaders }
      );
      const tpls = (await tplResp.json()) || [];
      const tpl = tpls.find((t: any) => String(t.name).toLowerCase() === desiredName.toLowerCase())
        || tpls.find((t: any) => String(t.name).toLowerCase().includes(String(wtName).toLowerCase()))
        || tpls[0];
      if (!tpl?.drive_file_id) {
        return jsonResp({ ok: false, error: "TEMPLATE_NOT_FOUND", desiredName }, 404);
      }

      const token = await getGoogleDriveToken();
      const shortPc = String(prop.proposal_code || "PC").split(" - ")[0].trim();
      const clientName = String(prop.clients?.name || "Cliente").replace(/[\/\\:*?"<>|]/g, " ").trim();
      const projName = String(prop.project_name || prop.processes?.name || prop.proposal_name || shortPc).replace(/[\/\\:*?"<>|]/g, " ").trim();
      const propLabel = String(prop.proposal_name || "").replace(/[\/\\:*?"<>|]/g, " ").trim();
      // Save directly in 01.02 - Propostas Comerciais (exact legacy GAS folder)
      const targetFolder = {
        id: DRIVE_ROOTS.proposals,
        url: `https://drive.google.com/drive/folders/${DRIVE_ROOTS.proposals}`
      };

      // 1. Copy template Google Doc into target folder
      const copyResp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(tpl.drive_file_id)}/copy?supportsAllDrives=true&fields=id,name`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ name: `TMP_${shortPc}_${Date.now()}`, parents: [targetFolder.id] })
        }
      );
      const tempDoc = await copyResp.json();
      if (!copyResp.ok || !tempDoc.id) {
        throw new Error(`Falha ao copiar template Google Doc (${tpl.name}): ${JSON.stringify(tempDoc)}`);
      }

      try {
        const fmtEur = (n: number) =>
          Number(n || 0).toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const todayPt = new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon" }).format(new Date());

        const getExtenso = (num: number): string => {
          const units = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove"];
          const teens = ["dez", "onze", "doze", "treze", "catorze", "quinze", "dezasseis", "dezassete", "dezoito", "dezanove"];
          const tens = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
          const hundreds = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
          const toWords = (n: number): string => {
            if (n === 0) return "";
            if (n === 100) return "cem";
            if (n < 10) return units[n];
            if (n < 20) return teens[n - 10];
            if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 !== 0 ? " e " + units[n % 10] : "");
            if (n < 1000) return hundreds[Math.floor(n / 100)] + (n % 100 !== 0 ? " e " + toWords(n % 100) : "");
            if (n < 2000) return "mil" + (n % 1000 !== 0 ? " e " + toWords(n % 1000) : "");
            if (n < 1000000) return toWords(Math.floor(n / 1000)) + " mil" + (n % 1000 !== 0 ? (n % 1000 < 100 ? " e " : " ") + toWords(n % 1000) : "");
            return n.toString();
          };
          const val = Number(num || 0);
          const euros = Math.floor(val);
          const cents = Math.round((val - euros) * 100);
          let ext = euros === 1 ? "Um euro" : (euros === 0 ? "Zero euros" : toWords(euros) + " euros");
          if (cents > 0) ext += " e " + (cents === 1 ? "um cêntimo" : toWords(cents) + " cêntimos");
          return ext.charAt(0).toUpperCase() + ext.slice(1);
        };

        const firstLine = lines[0] || {};
        const linesText = lines.length === 1
          ? `${firstLine.activity_name || prop.proposal_name || projName}${firstLine.structural_element ? ` (${firstLine.structural_element})` : ""}`
          : lines.length > 1
            ? lines.map((l: any, idx: number) =>
                `${idx + 1}. ${l.activity_name}${l.structural_element ? ` (${l.structural_element})` : ""} (${Number(l.quantity || 0)} ${l.unit || "m2"})`
              ).join("\n")
            : (prop.proposal_name || projName);

        const med = (body.medicoes && typeof body.medicoes === "object") ? body.medicoes : {};
        const fmtMed = (el: string, unit: "m2" | "m3" | "ml") => {
          const v = Number(med?.[el]?.[unit] || 0);
          return v > 0 ? v.toFixed(2) : "-";
        };

        const totalVal = Number(prop.total_value || 0);
        const subtotalVal = Number(prop.subtotal_value || totalVal);
        const discountAmt = Math.max(0, subtotalVal - totalVal);
        const portalBaseUrl = String(body.portalBaseUrl || "https://concretecare-erp.luis-229.workers.dev/portal.html");
        const portalUrl = `${portalBaseUrl}?portal=${encodeURIComponent(shortPc)}`;

        const replacements: Record<string, string> = {
          "{{PC_NUMBER}}": shortPc,
          "{{DIRECTOR}}": String(body.directorName || "A/C Direção"),
          "{{CLIENT_NAME}}": prop.clients?.name || "Cliente",
          "{{PROJECT}}": projName,
          "{{QUOTE_NAME}}": prop.proposal_name || projName,
          "{{PROPOSAL_NAME}}": prop.proposal_name || projName,
          "{{LOCALIDADE}}": prop.city || prop.processes?.city || prop.clients?.city || "-",
          "{{DATE}}": todayPt,
          "{{TEE}}": String(prop.quotes?.tee_days ?? "-"),
          "{{TEO}}": String(prop.quotes?.teo_days ?? "-"),
          "{{Betonagens}}": String(prop.quotes?.concrete_pours_cnt ?? prop.concrete_pours_cnt ?? "-"),
          "{{OBSERVACOES}}": prop.notes || "",
          "{{NOTAS}}": prop.notes || "-",
          "{{CONDICOES}}": prop.payment_terms_text || "Conforme condições acordadas.",
          "{{SUBTOTAL}}": "€ " + fmtEur(subtotalVal),
          "{{DESCONTO}}": discountAmt > 0 ? "€ " + fmtEur(discountAmt) : "-",
          "{{TOTAL_PAGAR}}": "€ " + fmtEur(totalVal),
          "{{TOTAL_EXTENSO}}": getExtenso(totalVal),
          "{{LINK_PORTAL}}": "Adjudicar Proposta",
          "{{F_M2}}": fmtMed("Fundações", "m2"),
          "{{F_M3}}": fmtMed("Fundações", "m3"),
          "{{F_ML}}": fmtMed("Fundações", "ml"),
          "{{M_M2}}": fmtMed("Muros", "m2"),
          "{{M_M3}}": fmtMed("Muros", "m3"),
          "{{M_ML}}": fmtMed("Muros", "ml"),
          "{{L_M2}}": fmtMed("Lajes", "m2"),
          "{{L_M3}}": fmtMed("Lajes", "m3"),
          "{{L_ML}}": fmtMed("Lajes", "ml"),
          "{{P_M2}}": fmtMed("Piscinas", "m2"),
          "{{P_M3}}": fmtMed("Piscinas", "m3"),
          "{{P_ML}}": fmtMed("Piscinas", "ml"),
          "{{FO_M2}}": fmtMed("Fossos", "m2"),
          "{{FO_M3}}": fmtMed("Fossos", "m3"),
          "{{FO_ML}}": fmtMed("Fossos", "ml"),
          "{{T_M2}}": fmtMed("Tetos", "m2"),
          "{{T_M3}}": fmtMed("Tetos", "m3"),
          "{{T_ML}}": fmtMed("Tetos", "ml"),
          "{{C_M2}}": fmtMed("Colunas", "m2"),
          "{{C_M3}}": fmtMed("Colunas", "m3"),
          "{{C_ML}}": fmtMed("Colunas", "ml"),
          "{{ARTIGO}}": lines.length === 1 ? "1" : "1.." + Math.max(1, lines.length),
          "{{REF}}": firstLine.activity_code || "400",
          "{{DESC}}": linesText,
          "{{UN}}": lines.length === 1 ? (firstLine.unit || "m2") : "Glb",
          "{{QTD}}": lines.length === 1 ? String(firstLine.quantity || 1) : "1",
          "{{PU}}": "€ " + fmtEur(lines.length === 1 ? firstLine.unit_pvp : totalVal),
          "{{D_PERC}}": prop.discount_pct ? `${prop.discount_pct}%` : "-",
          "{{TOTAL}}": "€ " + fmtEur(totalVal),
          "{{TOTAL_FINAL}}": "€ " + fmtEur(totalVal)
        };

        const requests = Object.entries(replacements).map(([placeholder, value]) => ({
          replaceAllText: {
            containsText: { text: placeholder, matchCase: false },
            replaceText: value
          }
        }));

        // 2. Replace placeholders via Google Docs API
        const batchResp = await fetch(
          `https://docs.googleapis.com/v1/documents/${encodeURIComponent(tempDoc.id)}:batchUpdate`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ requests })
          }
        );
        if (!batchResp.ok) {
          throw new Error(`Google Docs API batchUpdate falhou: ${await batchResp.text()}`);
        }

        // 2b. Style "Adjudicar Proposta" as clickable white bold button link (no underline)
        try {
          const docGetResp = await fetch(
            `https://docs.googleapis.com/v1/documents/${encodeURIComponent(tempDoc.id)}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (docGetResp.ok) {
            const docJson = await docGetResp.json();
            const styleReqs: any[] = [];
            const walkElements = (elements: any[]) => {
              for (const el of (elements || [])) {
                if (el.paragraph?.elements) {
                  for (const pe of el.paragraph.elements) {
                    const txt = pe.textRun?.content || "";
                    const pos = txt.indexOf("Adjudicar Proposta");
                    if (pos !== -1 && pe.startIndex != null) {
                      const s = pe.startIndex + pos;
                      const e = s + "Adjudicar Proposta".length;
                      styleReqs.push({
                        updateTextStyle: {
                          range: { startIndex: s, endIndex: e },
                          textStyle: {
                            link: { url: portalUrl },
                            bold: true,
                            underline: false,
                            foregroundColor: { color: { rgbColor: { red: 1, green: 1, blue: 1 } } }
                          },
                          fields: "link,bold,underline,foregroundColor"
                        }
                      });
                    }
                  }
                }
                if (el.table?.tableRows) {
                  for (const row of el.table.tableRows) {
                    for (const cell of (row.tableCells || [])) {
                      walkElements(cell.content || []);
                    }
                  }
                }
              }
            };
            walkElements(docJson.body?.content || []);
            if (styleReqs.length) {
              await fetch(
                `https://docs.googleapis.com/v1/documents/${encodeURIComponent(tempDoc.id)}:batchUpdate`,
                {
                  method: "POST",
                  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                  body: JSON.stringify({ requests: styleReqs })
                }
              );
            }
          }
        } catch {}

        // 3. Export filled Google Doc as PDF
        const pdfResp = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(tempDoc.id)}/export?mimeType=application/pdf`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!pdfResp.ok) {
          throw new Error(`Drive PDF export falhou: ${await pdfResp.text()}`);
        }
        const pdfBytes = new Uint8Array(await pdfResp.arrayBuffer());
        const suffix = propLabel && propLabel.toLowerCase() !== projName.toLowerCase() ? ` (${propLabel})` : "";
        const finalPdfName = `${shortPc} - ${clientName} - ${projName}${suffix}.pdf`;

        // 4. Upload final PDF into 01.02 - Propostas Comerciais folder
        const uploaded = await uploadMultipartToDrive(token, targetFolder.id, finalPdfName, "application/pdf", pdfBytes);

        // 5. Register in public.documents & link to proposals.pdf_document_id
        const docResp = await fetch(`${caller.supaUrl}/rest/v1/documents`, {
          method: "POST",
          headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify([{
            entity_type: "proposal",
            entity_id: proposalId,
            doc_category: "proposta_pdf",
            file_name: finalPdfName,
            mime_type: "application/pdf",
            file_size_bytes: pdfBytes.byteLength,
            storage_provider: "google_drive",
            drive_file_id: uploaded.id,
            drive_folder_id: targetFolder.id,
            drive_url: uploaded.url,
            uploaded_by: caller.employee.id
          }])
        });
        const docs = await docResp.json();
        const savedDoc = docs?.[0] || null;
        if (savedDoc?.id) {
          await fetch(`${caller.supaUrl}/rest/v1/proposals?id=eq.${encodeURIComponent(proposalId)}`, {
            method: "PATCH",
            headers: { ...sbHeaders, "Content-Type": "application/json" },
            body: JSON.stringify({ pdf_document_id: savedDoc.id })
          });
        }

        return jsonResp({
          ok: true,
          templateUsed: tpl.name,
          fileName: finalPdfName,
          document: savedDoc,
          driveFileId: uploaded.id,
          driveUrl: uploaded.url
        });
      } finally {
        // Delete or trash temporary Google Doc copy (Shared Drives require trashed=true when SA is Content Manager)
        try {
          const delResp = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(tempDoc.id)}?supportsAllDrives=true`,
            { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }
          );
          if (!delResp.ok) {
            await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(tempDoc.id)}?supportsAllDrives=true`,
              {
                method: "PATCH",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify({ trashed: true })
              }
            );
          }
        } catch {}
      }
    }

    if (action === "create_gmail_draft") {
      if (!caller.employee) return jsonResp({ ok: false, error: "FORBIDDEN" }, 403);
      const to = String(body.to || "").trim();
      const subject = String(body.subject || "Proposta Comercial CONCRETECARE").trim();
      const htmlBody = String(body.htmlBody || "").trim();
      const attachments: Array<{ driveFileId: string; fileName?: string }> = Array.isArray(body.attachments) ? body.attachments : [];
      const senderEmail = String(body.senderEmail || caller.user?.email || "").trim();
      if (!senderEmail) return jsonResp({ ok: false, error: "MISSING_SENDER_EMAIL" }, 400);

      const [driveToken, gmailToken] = await Promise.all([
        getGoogleDriveToken(),
        getGoogleGmailToken(senderEmail)
      ]);

      const boundary = "cc_mime_" + crypto.randomUUID().replace(/-/g, "");
      const enc = new TextEncoder();
      const subjB64 = bytesToBase64(enc.encode(subject));
      const parts: string[] = [
        `To: ${to}`,
        `Subject: =?UTF-8?B?${subjB64}?=`,
        `MIME-Version: 1.0`,
        `Content-Type: multipart/mixed; boundary="${boundary}"`,
        ``,
        `--${boundary}`,
        `Content-Type: text/html; charset="UTF-8"`,
        `Content-Transfer-Encoding: base64`,
        ``,
        wrapBase64(bytesToBase64(enc.encode(htmlBody)))
      ];

      let attachedCount = 0;
      for (const att of attachments) {
        if (!att?.driveFileId) continue;
        try {
          const metaResp = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(att.driveFileId)}?fields=name,mimeType&supportsAllDrives=true`,
            { headers: { Authorization: `Bearer ${driveToken}` } }
          );
          const meta = metaResp.ok ? await metaResp.json() : {};
          const isGdoc = String(meta.mimeType || "").startsWith("application/vnd.google-apps.");
          const dlUrl = isGdoc
            ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(att.driveFileId)}/export?mimeType=application/pdf`
            : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(att.driveFileId)}?alt=media&supportsAllDrives=true`;
          const fResp = await fetch(dlUrl, { headers: { Authorization: `Bearer ${driveToken}` } });
          if (!fResp.ok) continue;
          const bytes = new Uint8Array(await fResp.arrayBuffer());
          const rawName = att.fileName || meta.name || `anexo-${attachedCount + 1}.pdf`;
          const safeName = rawName.toLowerCase().endsWith(".pdf") ? rawName : `${rawName}.pdf`;
          const nameB64 = bytesToBase64(enc.encode(safeName));
          const mime = isGdoc ? "application/pdf" : (meta.mimeType || "application/pdf");
          parts.push(
            `--${boundary}`,
            `Content-Type: ${mime}; name="=?UTF-8?B?${nameB64}?="`,
            `Content-Disposition: attachment; filename="=?UTF-8?B?${nameB64}?="`,
            `Content-Transfer-Encoding: base64`,
            ``,
            wrapBase64(bytesToBase64(bytes))
          );
          attachedCount++;
        } catch {}
      }

      parts.push(`--${boundary}--`, ``);
      const rfc822 = parts.join("\r\n");

      const uploadBoundary = "cc_gm_" + crypto.randomUUID().replace(/-/g, "");
      const multiBody =
        `--${uploadBoundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n` +
        `--${uploadBoundary}\r\nContent-Type: message/rfc822\r\n\r\n${rfc822}\r\n` +
        `--${uploadBoundary}--`;

      const draftResp = await fetch(
        "https://gmail.googleapis.com/upload/gmail/v1/users/me/drafts?uploadType=multipart",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${gmailToken}`,
            "Content-Type": `multipart/related; boundary="${uploadBoundary}"`
          },
          body: multiBody
        }
      );
      const draftData = await draftResp.json();
      if (!draftResp.ok || !draftData.id) {
        throw new Error(`Gmail API createDraft falhou (${draftResp.status}): ${JSON.stringify(draftData)}`);
      }
      const msgId = draftData.message?.id || draftData.id;
      return jsonResp({
        ok: true,
        draftId: draftData.id,
        messageId: msgId,
        attachedCount,
        draftUrl: `https://mail.google.com/mail/u/0/#drafts?compose=${encodeURIComponent(msgId)}`
      });
    }

    if (action === "sync_sent_proposals") {
      if (!caller.employee) return jsonResp({ ok: false, error: "FORBIDDEN" }, 403);
      const mailbox = String(body.senderEmail || caller.user?.email || "").trim();
      if (!mailbox) return jsonResp({ ok: false, error: "MISSING_MAILBOX" }, 400);

      const sbHeaders = { apikey: caller.svcKey, Authorization: `Bearer ${caller.svcKey}`, "Content-Type": "application/json" };
      const pResp = await fetch(
        `${caller.supaUrl}/rest/v1/proposals?status=in.(em_estudo_comercial,rascunho)&select=id,proposal_code&order=updated_at.desc&limit=30`,
        { headers: sbHeaders }
      );
      const pending: Array<{ id: string; proposal_code: string }> = pResp.ok ? (await pResp.json()) : [];
      if (!pending.length) return jsonResp({ ok: true, checked: 0, moved: [] });

      const gmailToken = await getGoogleGmailToken(mailbox, "https://www.googleapis.com/auth/gmail.readonly");
      const moved: string[] = [];

      await Promise.all(pending.map(async (p) => {
        const shortPc = String(p.proposal_code || "").split(" - ")[0].trim();
        if (!shortPc) return;
        try {
          const q = `in:sent "${shortPc}"`;
          const sResp = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(q)}&maxResults=1`,
            { headers: { Authorization: `Bearer ${gmailToken}` } }
          );
          if (!sResp.ok) return;
          const sData = await sResp.json();
          const msgId = sData?.messages?.[0]?.id;
          if (!msgId) return;

          // Fetch exact Gmail send timestamp
          let sentIso = new Date().toISOString();
          try {
            const mResp = await fetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=minimal`,
              { headers: { Authorization: `Bearer ${gmailToken}` } }
            );
            if (mResp.ok) {
              const mData = await mResp.json();
              if (mData?.internalDate) sentIso = new Date(Number(mData.internalDate)).toISOString();
            }
          } catch {}

          const uResp = await fetch(
            `${caller.supaUrl}/rest/v1/proposals?id=eq.${encodeURIComponent(p.id)}`,
            {
              method: "PATCH",
              headers: sbHeaders,
              body: JSON.stringify({ status: "enviada", kanban_stage: "Enviadas", sent_at: sentIso })
            }
          );
          if (uResp.ok) moved.push(shortPc);
        } catch {}
      }));

      return jsonResp({ ok: true, checked: pending.length, moved });
    }

    return jsonResp({ ok: false, error: "UNKNOWN_ACTION", action }, 400);
  } catch (err: any) {
    const status = err?.status || 500;
    return jsonResp({ ok: false, error: "SERVER_ERROR", message: err?.message || String(err) }, status);
  }
});
