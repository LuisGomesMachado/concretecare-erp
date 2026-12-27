// =============================================================================
// ConcreteCare ERP — Emma Foreman Cron (07:50 Briefing / 16:50 Wrap-Up / 18:00 Digest)
// =============================================================================
// Triggered Mon-Fri by Supabase pg_cron (or manually via service_role for testing).
// Respects public.emma_foreman_config.test_mode_only (defaults to true -> sends ONLY
// to Luis's WhatsApp until explicitly switched to live team rollout).
// =============================================================================

import { sb } from "../_shared/erp-actions.ts";

const GRAPH_VERSION = "v22.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function getLisbonDateParts(): { dateStr: string; weekday: number; hhmm: string } {
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Lisbon",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Lisbon",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const dayMap: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 0 };
  return {
    dateStr,
    weekday: dayMap[map.weekday || "Mon"] ?? 1,
    hhmm: `${map.hour || "00"}:${map.minute || "00"}`,
  };
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatPtDateLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return new Intl.DateTimeFormat("pt-PT", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  }).format(d);
}

function resolveObraLocation(obra: any): { address: string | null; googleMapsUrl: string | null } {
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
  return { address: fullAddr, googleMapsUrl };
}

function normalizeE164(phone?: string | null): string | null {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits || digits.length < 9) return null;
  return digits.length === 9 ? `351${digits}` : digits;
}

async function isWithin24hWindow(toE164: string): Promise<boolean> {
  try {
    const convRows = await sb(
      `emma_conversations?select=id&channel=eq.whatsapp&external_key=eq.${encodeURIComponent(toE164)}&limit=1`,
    );
    if (!convRows?.[0]?.id) return false;
    const cutoff = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString();
    const recent = await sb(
      `emma_messages?select=id&conversation_id=eq.${convRows[0].id}&direction=eq.inbound&created_at=gt.${encodeURIComponent(cutoff)}&limit=1`,
    );
    return Boolean(recent?.[0]?.id);
  } catch {
    return false;
  }
}

async function sendSmartWhatsApp(opts: {
  toE164: string;
  recipientFirstName: string;
  freeformBody: string;
  templateBody: string;
}): Promise<{ ok: boolean; format: string; messageId?: string; error?: string }> {
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "";
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
  if (!accessToken || !phoneNumberId) {
    return { ok: false, format: "none", error: "WHATSAPP_NOT_CONFIGURED" };
  }

  const inWindow = await isWithin24hWindow(opts.toE164);
  if (inWindow) {
    const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: opts.toE164,
        type: "text",
        text: { preview_url: false, body: opts.freeformBody.slice(0, 4000) },
      }),
    });
    const d = await r.json();
    return r.ok
      ? { ok: true, format: "freeform_text", messageId: d?.messages?.[0]?.id }
      : { ok: false, format: "freeform_text", error: d?.error?.message || `HTTP ${r.status}` };
  }

  // Outside 24h window -> use pre-approved Utility Template 'aviso_equipa_emma' (pt_PT)
  const safeBody = opts.templateBody.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 900);
  const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: opts.toE164,
      type: "template",
      template: {
        name: "aviso_equipa_emma",
        language: { code: "pt_PT" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: opts.recipientFirstName || "Equipa" },
              { type: "text", text: "Emma (Encarregada)" },
              { type: "text", text: safeBody },
            ],
          },
        ],
      },
    }),
  });
  const d = await r.json();
  return r.ok
    ? { ok: true, format: "utility_template", messageId: d?.messages?.[0]?.id }
    : { ok: false, format: "utility_template", error: d?.error?.message || `HTTP ${r.status}` };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  // Require service_role authorization
  const svcKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const auth = req.headers.get("authorization") || "";
  if (!svcKey || auth !== `Bearer ${svcKey}`) {
    return json({ ok: false, error: "UNAUTHORIZED" }, 401);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const mode = String(body.mode || "briefing").toLowerCase(); // 'briefing' | 'wrapup' | 'next_day' | 'digest'
    const force = Boolean(body.force); // allows manual test on weekends or re-sending today
    const { dateStr: todayDate, weekday } = getLisbonDateParts();

    // briefing / wrapup / digest run Mon-Fri; next_day runs Sun-Thu (for Mon-Fri)
    if (!force) {
      if (mode === "next_day" && (weekday === 5 || weekday === 6)) {
        return json({ ok: true, skipped: true, reason: "NO_WORK_TOMORROW", todayDate });
      }
      if (mode !== "next_day" && (weekday === 0 || weekday === 6)) {
        return json({ ok: true, skipped: true, reason: "WEEKEND", todayDate });
      }
    }

    const workDate = mode === "next_day" ? addDays(todayDate, 1) : todayDate;

    const cfgRows = await sb("emma_foreman_config?id=eq.1&limit=1");
    const cfg = cfgRows?.[0] || {
      enabled: true,
      test_mode_only: true,
      test_phone_e164: "351911805231",
      terreno_app_url: "https://concretecare-terreno.luis-229.workers.dev",
    };
    if (!cfg.enabled && !force) {
      return json({ ok: true, skipped: true, reason: "DISABLED_IN_CONFIG" });
    }

    const terrenoUrl = cfg.terreno_app_url || "https://concretecare-terreno.luis-229.workers.dev";
    const todayStart = `${workDate}T00:00:00Z`;

    // Load active allocations, leaves, today's logs, today's punches, and today's checkin state
    const [allocs, leaves, logs, punches, checkins] = await Promise.all([
      sb(
        "obra_allocations?select=obra_id,employee_id,role,start_date,end_date,obras(id,obra_code,project_name,status,address,city,latitude,longitude,clients(name),processes(address,city,latitude,longitude)),employees(id,full_name,phone,app_role,status)&limit=200",
      ),
      sb(
        `leave_requests?select=employee_id,absence_date,end_date,coord_status&coord_status=eq.aprovado&absence_date=lte.${workDate}&limit=200`,
      ),
      sb(
        `field_work_logs?select=id,obra_id,employee_id,area_name,activity_name,status,qty_produced,progress_pct,photo_before_doc_id,photo_after_doc_id,obras(obra_code,project_name),employees!field_work_logs_employee_id_fkey(full_name)&work_date=eq.${workDate}&limit=200`,
      ),
      sb(
        `attendance_punches?select=employee_id,obra_id,event_type,gps_status,distance_meters,is_flagged,recorded_at&recorded_at=gte.${encodeURIComponent(todayStart)}&limit=200`,
      ),
      sb(`emma_daily_checkins?work_date=eq.${workDate}&limit=200`),
    ]);

    const onLeaveIds = new Set(
      (leaves || [])
        .filter((l: any) => !l.end_date || l.end_date >= workDate)
        .map((l: any) => l.employee_id),
    );
    const activeAllocs = (allocs || []).filter((a: any) => {
      if (!a.obras || !a.employees || a.employees.status !== "active") return false;
      if (a.obras.status === "concluida" || a.obras.status === "cancelada") return false;
      if (onLeaveIds.has(a.employee_id)) return false;
      return (!a.start_date || a.start_date <= workDate) && (!a.end_date || a.end_date >= workDate);
    });

    const checkinByEmp = new Map<string, any>();
    for (const c of checkins || []) checkinByEmp.set(c.employee_id, c);

    // -------------------------------------------------------------------------
    // MODE 1: 07:50 MORNING BRIEFING
    // -------------------------------------------------------------------------
    if (mode === "briefing") {
      // Group active allocations by employee
      const byEmp = new Map<string, { emp: any; allocs: any[] }>();
      for (const a of activeAllocs) {
        if (!byEmp.has(a.employee_id)) byEmp.set(a.employee_id, { emp: a.employees, allocs: [] });
        byEmp.get(a.employee_id)!.allocs.push(a);
      }

      const sent: any[] = [];
      for (const [empId, entry] of byEmp.entries()) {
        const prev = checkinByEmp.get(empId);
        if (prev?.briefing_sent_at && !force) continue;

        const realPhone = normalizeE164(entry.emp.phone);
        if (!cfg.test_mode_only && !realPhone) continue;
        const targetPhone = cfg.test_mode_only ? cfg.test_phone_e164 : realPhone!;

        const obraSummaries: string[] = [];
        for (const a of entry.allocs) {
          const o = a.obras;
          const zones = await sb(
            `obra_zones?select=area_name,activity_name,unit,planned_qty,executed_qty,progress_pct&obra_id=eq.${o.id}&order=area_name&limit=10`,
          );
          const openZ = (zones || []).filter((z: any) => Number(z.progress_pct || 0) < 100);
          const zLines = openZ
            .slice(0, 4)
            .map((z: any) => {
              const rem = Math.max(0, Number(z.planned_qty || 0) - Number(z.executed_qty || 0));
              return `• ${z.area_name} — ${z.activity_name} (faltam ${rem} ${z.unit})`;
            })
            .join("\n");
          const isLeader = ["lider_equipa", "encarregado"].includes(String(a.role || "").toLowerCase());
          const loc = resolveObraLocation(o);
          obraSummaries.push(
            `🏗️ *${o.obra_code} — ${o.project_name}*` +
              (loc.address ? `\n📍 ${loc.address}` : "") +
              (loc.googleMapsUrl ? `\n🗺️ *Google Maps:* ${loc.googleMapsUrl}` : "") +
              `\n👷 Função: ${isLeader ? "Chefe de Equipa" : "Equipa de Obra"}${zLines ? `\n${zLines}` : ""}`,
          );
        }

        const firstName = String(entry.emp.full_name || "Equipa").split(" ")[0];
        const testBanner = cfg.test_mode_only
          ? `🧪 *[MODO TESTE · Briefing 07:50 para ${entry.emp.full_name}]*\n\n`
          : "";
        const freeformBody =
          `${testBanner}☀️ *Bom dia, ${firstName}!* Horário de hoje: *08:00–17:00* (almoço 12:00–13:00).\n\n` +
          obraSummaries.join("\n\n") +
          `\n\n1️⃣ *Pica o ponto na app Terreno (selfie + GPS):*\n${terrenoUrl}\n` +
          `2️⃣ *Ao iniciar cada tarefa*, envia-me aqui a *foto inicial* da zona de trabalho.\n` +
          `3️⃣ Qualquer dúvida técnica de produto ou procedimento, manda-me um áudio!`;

        const templateBody =
          `Bom dia! Hoje (08h-17h) estás na obra ${entry.allocs[0].obras.obra_code} (${entry.allocs[0].obras.project_name}). ` +
          `Pica o ponto na app Terreno (${terrenoUrl}) e responde aqui com a foto inicial da zona de trabalho quando começares!`;

        const res = await sendSmartWhatsApp({
          toE164: targetPhone,
          recipientFirstName: cfg.test_mode_only ? "Luís" : firstName,
          freeformBody,
          templateBody,
        });

        if (res.ok && !cfg.test_mode_only) {
          await sb("emma_daily_checkins", {
            method: "POST",
            prefer: "resolution=merge-duplicates",
            body: [
              {
                work_date: workDate,
                employee_id: empId,
                obra_id: entry.allocs[0].obra_id,
                briefing_sent_at: new Date().toISOString(),
                delivery_format: res.format,
              },
            ],
          });
        }
        sent.push({ employee: entry.emp.full_name, to: targetPhone, ...res });
        // In test mode, send only the first employee preview so Luis isn't spammed
        if (cfg.test_mode_only) break;
      }

      return json({ ok: true, mode, workDate, testModeOnly: cfg.test_mode_only, sentCount: sent.length, sent });
    }

    // -------------------------------------------------------------------------
    // MODE 2: 16:50 END-OF-DAY WRAP-UP NUDGE
    // -------------------------------------------------------------------------
    if (mode === "wrapup") {
      const byEmp = new Map<string, { emp: any; obra: any; role: string }>();
      for (const a of activeAllocs) {
        if (!byEmp.has(a.employee_id)) byEmp.set(a.employee_id, { emp: a.employees, obra: a.obras, role: a.role });
      }

      const sent: any[] = [];
      for (const [empId, entry] of byEmp.entries()) {
        const prev = checkinByEmp.get(empId);
        if (prev?.wrapup_nudge_sent_at && !force) continue;

        const empLogs = (logs || []).filter((l: any) => l.employee_id === empId);
        const alreadyDone = empLogs.length > 0 && empLogs.every((l: any) => l.status === "concluida" && l.photo_after_doc_id);
        if (alreadyDone && !force) continue;

        const realPhone = normalizeE164(entry.emp.phone);
        if (!cfg.test_mode_only && !realPhone) continue;
        const targetPhone = cfg.test_mode_only ? cfg.test_phone_e164 : realPhone!;

        const firstName = String(entry.emp.full_name || "Equipa").split(" ")[0];
        const isLeader = ["lider_equipa", "encarregado"].includes(String(entry.role || "").toLowerCase());
        const testBanner = cfg.test_mode_only
          ? `🧪 *[MODO TESTE · Fecho 16:50 para ${entry.emp.full_name}]*\n\n`
          : "";
        const freeformBody =
          `${testBanner}🕔 *Olá ${firstName}, estamos quase nas 17:00!*\n\n` +
          `Na obra *${entry.obra.obra_code} — ${entry.obra.project_name}*:\n` +
          `📸 Envia-me a *foto final* da zona de trabalho` +
          (isLeader
            ? ` e diz-me (por texto ou áudio) quantos *m²/ml executaste hoje* e se houve alguma ocorrência para eu fechar o Diário de Obra.`
            : ` para validação cruzada da equipa.`) +
          `\n\n📍 Não te esqueças de picar a *saída* na app Terreno:\n${terrenoUrl}`;

        const templateBody =
          `Quase nas 17h na obra ${entry.obra.obra_code}! Envia aqui a foto final do trabalho executado hoje` +
          (isLeader ? " com as quantidades feitas para o Diário de Obra" : "") +
          ` e pica a saída na app Terreno (${terrenoUrl}).`;

        const res = await sendSmartWhatsApp({
          toE164: targetPhone,
          recipientFirstName: cfg.test_mode_only ? "Luís" : firstName,
          freeformBody,
          templateBody,
        });

        if (res.ok && !cfg.test_mode_only) {
          await sb("emma_daily_checkins", {
            method: "POST",
            prefer: "resolution=merge-duplicates",
            body: [
              {
                work_date: workDate,
                employee_id: empId,
                obra_id: entry.obra.id,
                wrapup_nudge_sent_at: new Date().toISOString(),
                delivery_format: res.format,
              },
            ],
          });
        }
        sent.push({ employee: entry.emp.full_name, to: targetPhone, ...res });
        if (cfg.test_mode_only) break;
      }

      return json({ ok: true, mode, workDate, testModeOnly: cfg.test_mode_only, sentCount: sent.length, sent });
    }

    // -------------------------------------------------------------------------
    // MODE 2B: 18:00 SUN-THU NEXT-DAY ASSIGNMENT PREVIEW (WHERE TO GO TOMORROW)
    // -------------------------------------------------------------------------
    if (mode === "next_day") {
      const byEmp = new Map<string, { emp: any; allocs: any[] }>();
      for (const a of activeAllocs) {
        if (!byEmp.has(a.employee_id)) byEmp.set(a.employee_id, { emp: a.employees, allocs: [] });
        byEmp.get(a.employee_id)!.allocs.push(a);
      }

      const dayLabel = formatPtDateLabel(workDate);
      const sent: any[] = [];
      for (const [empId, entry] of byEmp.entries()) {
        const prev = checkinByEmp.get(empId);
        if (prev?.next_day_sent_at && !force) continue;

        const realPhone = normalizeE164(entry.emp.phone);
        if (!cfg.test_mode_only && !realPhone) continue;
        const targetPhone = cfg.test_mode_only ? cfg.test_phone_e164 : realPhone!;

        const obraBlocks: string[] = [];
        let firstMapsUrl = "";
        let firstAddress = "";
        for (const a of entry.allocs) {
          const o = a.obras;
          const loc = resolveObraLocation(o);
          if (!firstMapsUrl && loc.googleMapsUrl) firstMapsUrl = loc.googleMapsUrl;
          if (!firstAddress && loc.address) firstAddress = loc.address;
          const zones = await sb(
            `obra_zones?select=area_name,activity_name,unit,planned_qty,executed_qty,progress_pct&obra_id=eq.${o.id}&order=area_name&limit=10`,
          );
          const openZ = (zones || []).filter((z: any) => Number(z.progress_pct || 0) < 100);
          const zLines = openZ
            .slice(0, 4)
            .map((z: any) => {
              const rem = Math.max(0, Number(z.planned_qty || 0) - Number(z.executed_qty || 0));
              return `• ${z.area_name} — ${z.activity_name} (faltam ${rem} ${z.unit})`;
            })
            .join("\n");
          const isLeader = ["lider_equipa", "encarregado"].includes(String(a.role || "").toLowerCase());
          obraBlocks.push(
            `🏗️ *${o.obra_code} — ${o.project_name}*` +
              (loc.address ? `\n📍 ${loc.address}` : "") +
              (loc.googleMapsUrl ? `\n🗺️ *Como chegar:* ${loc.googleMapsUrl}` : "") +
              `\n👷 Função: ${isLeader ? "Chefe de Equipa" : "Equipa de Obra"}${zLines ? `\n${zLines}` : ""}`,
          );
        }

        const firstName = String(entry.emp.full_name || "Equipa").split(" ")[0];
        const testBanner = cfg.test_mode_only
          ? `🧪 *[MODO TESTE · Aviso Dia Seguinte 18:00 para ${entry.emp.full_name}]*\n\n`
          : "";
        const freeformBody =
          `${testBanner}🗓️ *Olá ${firstName}!* Para te organizares, amanhã (*${dayLabel}*) entras às *08:00* na seguinte obra:\n\n` +
          obraBlocks.join("\n\n") +
          `\n\n⏰ Horário: *08:00–17:00* (almoço 12:00–13:00). Amanhã às 07:50 envio-te o briefing final. Bom descanso!`;

        const templateBody =
          `Para amanhã (${dayLabel}, entrada às 08h00) estás alocado à obra ${entry.allocs[0].obras.obra_code} (${entry.allocs[0].obras.project_name})` +
          (firstAddress ? ` em ${firstAddress}` : "") +
          (firstMapsUrl ? `. Google Maps: ${firstMapsUrl}` : ".");

        const res = await sendSmartWhatsApp({
          toE164: targetPhone,
          recipientFirstName: cfg.test_mode_only ? "Luís" : firstName,
          freeformBody,
          templateBody,
        });

        if (res.ok && !cfg.test_mode_only) {
          await sb("emma_daily_checkins", {
            method: "POST",
            prefer: "resolution=merge-duplicates",
            body: [
              {
                work_date: workDate,
                employee_id: empId,
                obra_id: entry.allocs[0].obra_id,
                next_day_sent_at: new Date().toISOString(),
                delivery_format: res.format,
              },
            ],
          });
        }
        sent.push({ employee: entry.emp.full_name, forDate: workDate, to: targetPhone, ...res });
        if (cfg.test_mode_only) break;
      }

      return json({ ok: true, mode, forDate: workDate, testModeOnly: cfg.test_mode_only, sentCount: sent.length, sent });
    }

    // -------------------------------------------------------------------------
    // MODE 3: 18:00 EXECUTIVE DIGEST FOR ADMIN / COORDENADOR
    // -------------------------------------------------------------------------
    if (mode === "digest") {
      const totalLogs = (logs || []).length;
      const beforeCount = (logs || []).filter((l: any) => l.photo_before_doc_id).length;
      const afterCount = (logs || []).filter((l: any) => l.photo_after_doc_id).length;
      const openTasks = (logs || []).filter((l: any) => l.status === "em_curso").length;
      const punchedIds = new Set((punches || []).filter((p: any) => p.event_type === "entrada").map((p: any) => p.employee_id));
      const flaggedPunches = (punches || []).filter((p: any) => p.is_flagged).length;

      const missingPunchNames = activeAllocs
        .filter((a: any) => !punchedIds.has(a.employee_id))
        .map((a: any) => `${a.employees.full_name} (${a.obras.obra_code})`);
      const loggedKeys = new Set((logs || []).map((l: any) => `${l.obra_id}:${l.employee_id}`));
      const missingPhotoNames = activeAllocs
        .filter((a: any) => !loggedKeys.has(`${a.obra_id}:${a.employee_id}`))
        .map((a: any) => `${a.employees.full_name} (${a.obras.obra_code})`);

      const testBanner = cfg.test_mode_only ? `🧪 *[MODO TESTE · Resumo 18:00]*\n\n` : "";
      const freeformBody =
        `${testBanner}📊 *Resumo Executivo de Obra — ${workDate}*\n\n` +
        `• *Registos de tarefa:* ${totalLogs} (${openTasks} ainda em aberto)\n` +
        `• *Fotos arquivadas:* ${beforeCount} iniciais · ${afterCount} finais\n` +
        `• *Pontos Terreno PWA:* ${(punches || []).length} registos${flaggedPunches ? ` (⚠️ ${flaggedPunches} fora do raio)` : ""}\n` +
        (missingPunchNames.length
          ? `\n⚠️ *Sem ponto na app Terreno:*\n${missingPunchNames.slice(0, 6).map((x) => `  - ${x}`).join("\n")}`
          : "\n✅ Todos os colaboradores alocados picaram ponto na app Terreno.") +
        (missingPhotoNames.length
          ? `\n\n📸 *Sem foto de obra hoje:*\n${missingPhotoNames.slice(0, 6).map((x) => `  - ${x}`).join("\n")}`
          : "\n✅ Todas as equipas enviaram fotos de obra hoje.");

      const templateBody =
        `Resumo de obra (${workDate}): ${totalLogs} tarefas registadas, ${beforeCount} fotos iniciais, ${afterCount} finais, ` +
        `${(punches || []).length} pontos na app Terreno (${missingPunchNames.length} em falta).`;

      const res = await sendSmartWhatsApp({
        toE164: cfg.test_phone_e164,
        recipientFirstName: "Luís",
        freeformBody,
        templateBody,
      });

      return json({ ok: true, mode, workDate, testModeOnly: cfg.test_mode_only, result: res });
    }

    return json({ ok: false, error: "UNKNOWN_MODE", allowed: ["briefing", "wrapup", "next_day", "digest"] }, 400);
  } catch (err: any) {
    console.error("emma-foreman-cron error:", err);
    return json({ ok: false, error: err?.message || String(err) }, 500);
  }
});
