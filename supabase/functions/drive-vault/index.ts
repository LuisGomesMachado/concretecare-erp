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
    scope: "https://www.googleapis.com/auth/drive",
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

    return jsonResp({ ok: false, error: "UNKNOWN_ACTION", action }, 400);
  } catch (err: any) {
    const status = err?.status || 500;
    return jsonResp({ ok: false, error: "SERVER_ERROR", message: err?.message || String(err) }, status);
  }
});
