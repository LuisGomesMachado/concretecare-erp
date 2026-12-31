// ConcreteCare ERP — Tanking Visits Dual Google Calendar Sync
// Syncs confirmed/updated/cancelled Tanking visits to BOTH:
//   1. The assigned technician's @concretecare.pt Google Calendar
//   2. The shared Company Operations / Castings Google Calendar (system_settings.google_castings_calendar_id)

import { isConcreteCareWorkspaceEmail } from "../_shared/google-workspace.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

async function sb(path: string, opts: { method?: string; body?: unknown } = {}) {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const r = await fetch(`${url}/rest/v1/${path}`, {
    method: opts.method || "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`DB ${r.status}: ${text.slice(0, 240)}`);
  return text ? JSON.parse(text) : null;
}

// Pure Web Crypto RS256 Google DWD token helper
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

async function getCalendarToken(subEmail: string): Promise<string> {
  const email = subEmail.trim().toLowerCase();
  if (!isConcreteCareWorkspaceEmail(email)) {
    throw new Error(`Conta não @concretecare.pt: ${email}`);
  }
  const rawSa = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") || "";
  if (!rawSa) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON not configured");
  const sa = JSON.parse(rawSa);
  const now = Math.floor(Date.now() / 1000);
  const header = b64uStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64uStr(
    JSON.stringify({
      iss: sa.client_email,
      sub: email,
      scope: "https://www.googleapis.com/auth/calendar",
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
    throw new Error(`Google OAuth failed: ${JSON.stringify(data).slice(0, 220)}`);
  }
  return data.access_token;
}

async function upsertCalendarEvent(
  token: string,
  calendarId: string,
  existingEventId: string | null,
  eventBody: Record<string, unknown>,
): Promise<{ id: string; htmlLink?: string }> {
  const cal = encodeURIComponent(calendarId);
  if (existingEventId) {
    const r = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${cal}/events/${encodeURIComponent(existingEventId)}?sendUpdates=none`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(eventBody),
      },
    );
    if (r.ok) {
      const d = await r.json();
      return { id: d.id, htmlLink: d.htmlLink };
    }
    // If event was deleted externally (404/410), fall through to POST a fresh one
    if (r.status !== 404 && r.status !== 410) {
      const txt = await r.text();
      throw new Error(`Calendar PATCH ${r.status}: ${txt.slice(0, 200)}`);
    }
  }
  const r = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${cal}/events?sendUpdates=none`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(eventBody),
    },
  );
  const d = await r.json();
  if (!r.ok) throw new Error(`Calendar POST ${r.status}: ${d?.error?.message || r.status}`);
  return { id: d.id, htmlLink: d.htmlLink };
}

async function deleteCalendarEvent(token: string, calendarId: string, eventId: string) {
  const r = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
  );
  if (!r.ok && r.status !== 204 && r.status !== 404 && r.status !== 410) {
    const txt = await r.text();
    throw new Error(`Calendar DELETE ${r.status}: ${txt.slice(0, 180)}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  try {
    const body = await req.json();
    const visitId = String(body.visitId || "").trim();
    const callerEmail = String(body.callerEmail || "").trim().toLowerCase();
    if (!visitId) return json({ ok: false, error: "MISSING_VISIT_ID" }, 400);

    const visits = await sb(
      `tanking_visits?id=eq.${encodeURIComponent(visitId)}&select=*,obras(id,obra_code,project_name,address,city,clients(name)),employees:assigned_employee_id(id,full_name,email)&limit=1`,
    );
    const v = visits?.[0];
    if (!v) return json({ ok: false, error: "VISIT_NOT_FOUND" }, 404);

    // Load shared calendar settings
    const settings = await sb(
      `system_settings?key=in.(google_castings_calendar_id,google_castings_delegate_email)&select=key,value_json`,
    );
    const setMap = new Map<string, string>();
    for (const s of settings || []) {
      const val = typeof s.value_json === "string" ? s.value_json : (s.value_json?.value ?? "");
      setMap.set(s.key, String(val || "").trim());
    }

    const sharedCalId = setMap.get("google_castings_calendar_id") || "";
    const techEmail = String(v.employees?.email || "").trim().toLowerCase();
    const delegateEmail =
      setMap.get("google_castings_delegate_email") ||
      (isConcreteCareWorkspaceEmail(techEmail) ? techEmail : "") ||
      (isConcreteCareWorkspaceEmail(callerEmail) ? callerEmail : "");

    const typeEmoji =
      v.visit_type === "betonagem" ? "🚛 Betonagem" : v.visit_type === "juntas" ? "🔧 Juntas" : "👷 Assistência Técnica";
    const obra = v.obras || {};
    const summary = `${typeEmoji} — ${obra.project_name || obra.obra_code || "Obra Tanking"}`;
    const location = [obra.address, obra.city].filter(Boolean).join(", ") || undefined;
    const startIso = new Date(v.scheduled_start).toISOString();
    const endIso = v.scheduled_end
      ? new Date(v.scheduled_end).toISOString()
      : new Date(new Date(v.scheduled_start).getTime() + 3 * 3600 * 1000).toISOString();

    const descLines = [
      `Obra: ${obra.project_name || "—"} (${obra.obra_code || "—"})`,
      `Cliente: ${obra.clients?.name || "—"}`,
      `Tipo: ${typeEmoji}`,
      v.predicted_element ? `Elemento: ${v.predicted_element}` : null,
      v.predicted_activity ? `Atividade: ${v.predicted_activity}` : null,
      v.predicted_qty ? `Previsão: ${v.predicted_qty} ${v.predicted_unit || "m3"}` : null,
      v.employees?.full_name ? `Técnico Atribuído: ${v.employees.full_name}` : null,
      v.is_offered ? `Faturação: Assistência Oferecida (não faturar em Auto)` : `Faturação: Pro-rata em Auto de Medição`,
      v.notes ? `\nNotas: ${v.notes}` : null,
    ].filter(Boolean);

    const eventBody = {
      summary,
      location,
      description: descLines.join("\n"),
      start: { dateTime: startIso, timeZone: "Europe/Lisbon" },
      end: { dateTime: endIso, timeZone: "Europe/Lisbon" },
    };

    const result: Record<string, unknown> = {
      ok: true,
      techCalendar: { synced: false },
      opsCalendar: { synced: false },
    };
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    const isCancelled = v.status === "cancelado" || body.action === "delete";

    // 1. Assigned technician's personal @concretecare.pt calendar
    if (isCancelled) {
      if (v.google_tech_event_id && isConcreteCareWorkspaceEmail(v.google_tech_calendar_email || techEmail)) {
        try {
          const tok = await getCalendarToken(v.google_tech_calendar_email || techEmail);
          await deleteCalendarEvent(tok, "primary", v.google_tech_event_id);
          patch.google_tech_event_id = null;
          result.techCalendar = { synced: true, deleted: true };
        } catch (e: any) {
          result.techCalendar = { synced: false, error: e?.message || String(e) };
        }
      }
    } else if (isConcreteCareWorkspaceEmail(techEmail)) {
      try {
        // If technician changed, clean up old tech's event
        if (
          v.google_tech_event_id &&
          v.google_tech_calendar_email &&
          v.google_tech_calendar_email.toLowerCase() !== techEmail
        ) {
          const oldTok = await getCalendarToken(v.google_tech_calendar_email);
          await deleteCalendarEvent(oldTok, "primary", v.google_tech_event_id).catch(() => {});
        }
        const tok = await getCalendarToken(techEmail);
        const reuseId =
          v.google_tech_calendar_email?.toLowerCase() === techEmail ? v.google_tech_event_id : null;
        const ev = await upsertCalendarEvent(tok, "primary", reuseId, eventBody);
        patch.google_tech_event_id = ev.id;
        patch.google_tech_calendar_email = techEmail;
        result.techCalendar = { synced: true, email: techEmail, eventId: ev.id, htmlLink: ev.htmlLink };
      } catch (e: any) {
        result.techCalendar = { synced: false, email: techEmail, error: e?.message || String(e) };
      }
    } else {
      result.techCalendar = { synced: false, reason: "Técnico sem email @concretecare.pt" };
    }

    // 2. Shared Company Operations / Castings Calendar
    if (isCancelled) {
      if (v.google_ops_event_id && (v.google_ops_calendar_id || sharedCalId) && isConcreteCareWorkspaceEmail(delegateEmail)) {
        try {
          const tok = await getCalendarToken(delegateEmail);
          await deleteCalendarEvent(tok, v.google_ops_calendar_id || sharedCalId, v.google_ops_event_id);
          patch.google_ops_event_id = null;
          result.opsCalendar = { synced: true, deleted: true };
        } catch (e: any) {
          result.opsCalendar = { synced: false, error: e?.message || String(e) };
        }
      }
    } else if (sharedCalId && isConcreteCareWorkspaceEmail(delegateEmail)) {
      try {
        const tok = await getCalendarToken(delegateEmail);
        const reuseId = v.google_ops_calendar_id === sharedCalId ? v.google_ops_event_id : null;
        const ev = await upsertCalendarEvent(tok, sharedCalId, reuseId, eventBody);
        patch.google_ops_event_id = ev.id;
        patch.google_ops_calendar_id = sharedCalId;
        result.opsCalendar = { synced: true, calendarId: sharedCalId, eventId: ev.id, htmlLink: ev.htmlLink };
      } catch (e: any) {
        result.opsCalendar = { synced: false, calendarId: sharedCalId, error: e?.message || String(e) };
      }
    } else {
      result.opsCalendar = {
        synced: false,
        reason: !sharedCalId
          ? "Calendário partilhado não configurado em Definições (google_castings_calendar_id)"
          : "Sem conta @concretecare.pt delegada para o calendário partilhado",
      };
    }

    await sb(`tanking_visits?id=eq.${encodeURIComponent(visitId)}`, {
      method: "PATCH",
      body: patch,
    });

    return json(result);
  } catch (err: any) {
    return json({ ok: false, error: err?.message || String(err) }, 500);
  }
});
