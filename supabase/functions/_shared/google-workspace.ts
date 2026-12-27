// =============================================================================
// ConcreteCare ERP — Google Workspace Integration for Emma (DWD)
// =============================================================================
// Uses GOOGLE_SERVICE_ACCOUNT_JSON + Domain-Wide Delegation (sub: userEmail)
// Strictly scoped to active @concretecare.pt employees — each user can ONLY
// access their own Google Calendar, Google Tasks, and Gmail.
// =============================================================================

export const WORKSPACE_READ_ACTIONS = new Set([
  "listCalendarEvents",
  "listTasks",
  "searchEmails",
]);

export const WORKSPACE_WRITE_ACTIONS = new Set([
  "createCalendarEvent",
  "deleteCalendarEvent",
  "createTask",
  "completeTask",
  "createEmailDraft",
]);

export const ALL_WORKSPACE_ACTIONS = new Set([
  ...WORKSPACE_READ_ACTIONS,
  ...WORKSPACE_WRITE_ACTIONS,
]);

export function isConcreteCareWorkspaceEmail(email?: string | null): boolean {
  return String(email || "").trim().toLowerCase().endsWith("@concretecare.pt");
}

// =============================================================================
// OAUTH2 JWT IMPERSONATION (PURE WEB CRYPTO RS256)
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
  const b64 = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

const tokenCache = new Map<string, { token: string; exp: number }>();

async function getDelegatedToken(userEmail: string, scope: string): Promise<string> {
  const email = userEmail.trim().toLowerCase();
  if (!isConcreteCareWorkspaceEmail(email)) {
    throw new Error("Apenas contas @concretecare.pt têm acesso às ferramentas Google Workspace.");
  }
  const cacheKey = `${email}|${scope}`;
  const now = Math.floor(Date.now() / 1000);
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.exp > now + 60) return cached.token;

  const rawSa = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") || "";
  if (!rawSa) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON not configured");
  const sa = JSON.parse(rawSa);

  const header = b64uStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64uStr(
    JSON.stringify({
      iss: sa.client_email,
      sub: email,
      scope,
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
    throw new Error(`Google Workspace OAuth failed: ${JSON.stringify(data).slice(0, 260)}`);
  }
  tokenCache.set(cacheKey, { token: data.access_token, exp: now + Number(data.expires_in || 3600) });
  return data.access_token;
}

// =============================================================================
// WORKSPACE ACTION EXECUTOR
// =============================================================================

export async function executeWorkspaceAction(action: string, p: any, userEmail: string): Promise<any> {
  if (!isConcreteCareWorkspaceEmail(userEmail)) {
    return {
      ok: false,
      error: "WORKSPACE_NOT_AVAILABLE",
      message: "Esta funcionalidade só está disponível para colaboradores com email @concretecare.pt.",
    };
  }

  // 1. GOOGLE CALENDAR
  if (action === "listCalendarEvents") {
    const token = await getDelegatedToken(userEmail, "https://www.googleapis.com/auth/calendar");
    const now = new Date();
    const timeMin = p.timeMin || new Date(now.getTime() - 2 * 3600 * 1000).toISOString();
    const timeMax = p.timeMax || new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString();
    const maxResults = Math.min(30, Math.max(1, Number(p.maxResults || 15)));
    const qParam = p.query ? `&q=${encodeURIComponent(String(p.query))}` : "";
    const url =
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime` +
      `&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&maxResults=${maxResults}${qParam}`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data = await r.json();
    if (!r.ok) return { ok: false, error: "CALENDAR_ERROR", message: data?.error?.message || r.status };
    const events = (data.items || []).map((ev: any) => ({
      id: ev.id,
      summary: ev.summary || "(Sem título)",
      start: ev.start?.dateTime || ev.start?.date,
      end: ev.end?.dateTime || ev.end?.date,
      location: ev.location || null,
      description: ev.description ? String(ev.description).slice(0, 200) : null,
      attendees: (ev.attendees || []).map((a: any) => a.email),
    }));
    return { ok: true, action, userEmail, count: events.length, events };
  }

  if (action === "createCalendarEvent") {
    const summary = String(p.summary || p.title || "").trim();
    const startIso = String(p.startIso || p.start || "").trim();
    if (!summary || !startIso) return { ok: false, error: "MISSING_EVENT_FIELDS" };
    let endIso = String(p.endIso || p.end || "").trim();
    if (!endIso) {
      const d = new Date(startIso);
      endIso = isNaN(d.getTime()) ? startIso : new Date(d.getTime() + 60 * 60 * 1000).toISOString();
    }
    const token = await getDelegatedToken(userEmail, "https://www.googleapis.com/auth/calendar");
    const eventBody: any = {
      summary,
      location: p.location || undefined,
      description: p.description || undefined,
      start: { dateTime: startIso, timeZone: "Europe/Lisbon" },
      end: { dateTime: endIso, timeZone: "Europe/Lisbon" },
    };
    if (Array.isArray(p.attendees) && p.attendees.length) {
      eventBody.attendees = p.attendees
        .map((e: any) => String(e || "").trim())
        .filter((e: string) => e.includes("@"))
        .map((email: string) => ({ email }));
    }
    const sendUpdates = eventBody.attendees?.length ? "all" : "none";
    const r = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=${sendUpdates}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(eventBody),
      },
    );
    const data = await r.json();
    if (!r.ok) return { ok: false, error: "CALENDAR_CREATE_FAILED", message: data?.error?.message || r.status };
    return {
      ok: true,
      action,
      event: {
        id: data.id,
        summary: data.summary,
        start: data.start?.dateTime || data.start?.date,
        end: data.end?.dateTime || data.end?.date,
        htmlLink: data.htmlLink,
      },
    };
  }

  if (action === "deleteCalendarEvent") {
    const eventId = String(p.eventId || "").trim();
    if (!eventId) return { ok: false, error: "MISSING_EVENT_ID" };
    const token = await getDelegatedToken(userEmail, "https://www.googleapis.com/auth/calendar");
    const r = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
    );
    if (!r.ok && r.status !== 204) {
      const txt = await r.text();
      return { ok: false, error: "CALENDAR_DELETE_FAILED", message: txt.slice(0, 200) };
    }
    return { ok: true, action, deletedEventId: eventId };
  }

  // 2. GOOGLE TASKS
  if (action === "listTasks") {
    const token = await getDelegatedToken(userEmail, "https://www.googleapis.com/auth/tasks");
    const showCompleted = Boolean(p.showCompleted);
    const maxResults = Math.min(30, Math.max(1, Number(p.maxResults || 20)));
    const r = await fetch(
      `https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?showCompleted=${showCompleted}&showHidden=false&maxResults=${maxResults}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const data = await r.json();
    if (!r.ok) return { ok: false, error: "TASKS_ERROR", message: data?.error?.message || r.status };
    const tasks = (data.items || []).map((t: any) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      due: t.due ? String(t.due).slice(0, 10) : null,
      notes: t.notes ? String(t.notes).slice(0, 200) : null,
    }));
    return { ok: true, action, userEmail, count: tasks.length, tasks };
  }

  if (action === "createTask") {
    const title = String(p.title || "").trim();
    if (!title) return { ok: false, error: "MISSING_TASK_TITLE" };
    const token = await getDelegatedToken(userEmail, "https://www.googleapis.com/auth/tasks");
    const body: any = { title };
    if (p.notes) body.notes = String(p.notes);
    if (p.dueDate) {
      const raw = String(p.dueDate).trim();
      body.due = raw.includes("T") ? raw : `${raw}T00:00:00.000Z`;
    }
    const r = await fetch("https://tasks.googleapis.com/tasks/v1/lists/@default/tasks", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) return { ok: false, error: "TASK_CREATE_FAILED", message: data?.error?.message || r.status };
    return { ok: true, action, task: { id: data.id, title: data.title, due: data.due || null } };
  }

  if (action === "completeTask") {
    const taskId = String(p.taskId || "").trim();
    if (!taskId) return { ok: false, error: "MISSING_TASK_ID" };
    const token = await getDelegatedToken(userEmail, "https://www.googleapis.com/auth/tasks");
    const r = await fetch(
      `https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/${encodeURIComponent(taskId)}`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      },
    );
    const data = await r.json();
    if (!r.ok) return { ok: false, error: "TASK_COMPLETE_FAILED", message: data?.error?.message || r.status };
    return { ok: true, action, task: { id: data.id, title: data.title, status: data.status } };
  }

  // 3. GMAIL (SEARCH & DRAFT)
  if (action === "searchEmails") {
    const query = String(p.query || "").trim();
    const maxResults = Math.min(10, Math.max(1, Number(p.maxResults || 5)));
    const token = await getDelegatedToken(userEmail, "https://www.googleapis.com/auth/gmail.readonly");
    const listR = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${maxResults}&q=${encodeURIComponent(query)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const listData = await listR.json();
    if (!listR.ok) return { ok: false, error: "GMAIL_SEARCH_FAILED", message: listData?.error?.message || listR.status };

    const messages = await Promise.all(
      (listData.messages || []).slice(0, maxResults).map(async (m: any) => {
        const mr = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const md = await mr.json();
        const hdr = (name: string) =>
          (md.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value || "";
        return {
          id: m.id,
          threadId: m.threadId,
          from: hdr("From"),
          subject: hdr("Subject"),
          date: hdr("Date"),
          snippet: md.snippet || "",
        };
      }),
    );
    return { ok: true, action, userEmail, count: messages.length, messages };
  }

  if (action === "createEmailDraft") {
    const to = String(p.to || "").trim();
    const subject = String(p.subject || "").trim();
    const bodyText = String(p.body || "").trim();
    if (!to || !subject || !bodyText) return { ok: false, error: "MISSING_DRAFT_FIELDS" };
    const token = await getDelegatedToken(userEmail, "https://www.googleapis.com/auth/gmail.compose");

    const mimeLines = [
      `To: ${to}`,
      ...(p.cc ? [`Cc: ${String(p.cc).trim()}`] : []),
      `Subject: =?UTF-8?B?${b64uStr(subject).replace(/-/g, "+").replace(/_/g, "/")}?=`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "",
      bodyText,
    ].join("\r\n");

    const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { raw: b64uStr(mimeLines) } }),
    });
    const data = await r.json();
    if (!r.ok) return { ok: false, error: "GMAIL_DRAFT_FAILED", message: data?.error?.message || r.status };
    return { ok: true, action, draftId: data.id, to, subject };
  }

  return { ok: false, error: "UNKNOWN_WORKSPACE_ACTION", action };
}

// =============================================================================
// GEMINI TOOL DECLARATIONS FOR @concretecare.pt USERS
// =============================================================================

export function buildWorkspaceGeminiTools() {
  return [
    {
      type: "function" as const,
      name: "listCalendarEvents",
      description: "List events from the current @concretecare.pt user's Google Calendar (defaults to today through next 7 days).",
      parameters: {
        type: "object",
        properties: {
          timeMin: { type: "string", description: "ISO 8601 start timestamp (e.g. 2026-12-28T00:00:00Z)" },
          timeMax: { type: "string", description: "ISO 8601 end timestamp (e.g. 2026-12-29T23:59:59Z)" },
          query: { type: "string", description: "Optional search text" },
          maxResults: { type: "number" },
        },
      },
    },
    {
      type: "function" as const,
      name: "createCalendarEvent",
      description: "Create a new event on the current @concretecare.pt user's Google Calendar (Europe/Lisbon timezone). Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "Event title" },
          startIso: { type: "string", description: "Start ISO 8601 datetime with offset (e.g. 2026-12-29T10:00:00+00:00)" },
          endIso: { type: "string", description: "End ISO 8601 datetime (defaults to +1h if omitted)" },
          location: { type: "string" },
          description: { type: "string" },
          attendees: { type: "array", items: { type: "string" }, description: "Optional guest email addresses" },
        },
        required: ["summary", "startIso"],
      },
    },
    {
      type: "function" as const,
      name: "deleteCalendarEvent",
      description: "Delete an event from the current user's Google Calendar by eventId. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: { eventId: { type: "string" } },
        required: ["eventId"],
      },
    },
    {
      type: "function" as const,
      name: "listTasks",
      description: "List tasks from the current @concretecare.pt user's Google Tasks.",
      parameters: {
        type: "object",
        properties: {
          showCompleted: { type: "boolean" },
          maxResults: { type: "number" },
        },
      },
    },
    {
      type: "function" as const,
      name: "createTask",
      description: "Create a new task in the current @concretecare.pt user's Google Tasks. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          notes: { type: "string" },
          dueDate: { type: "string", description: "Optional YYYY-MM-DD due date" },
        },
        required: ["title"],
      },
    },
    {
      type: "function" as const,
      name: "completeTask",
      description: "Mark a Google Task as completed by taskId. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: { taskId: { type: "string" } },
        required: ["taskId"],
      },
    },
    {
      type: "function" as const,
      name: "searchEmails",
      description: "Search the current @concretecare.pt user's Gmail inbox using Gmail search syntax (e.g. 'from:engimov', 'The Court').",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          maxResults: { type: "number" },
        },
        required: ["query"],
      },
    },
    {
      type: "function" as const,
      name: "createEmailDraft",
      description: "Create a ready-to-send email draft in the current @concretecare.pt user's Gmail. Requires user confirmation.",
      parameters: {
        type: "object",
        properties: {
          to: { type: "string" },
          subject: { type: "string" },
          body: { type: "string" },
          cc: { type: "string" },
        },
        required: ["to", "subject", "body"],
      },
    },
  ];
}
