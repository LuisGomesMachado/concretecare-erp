// ============================================================================
// ConcreteCare Terreno PWA — Supabase Backend Sync Engine (Wave 1)
// ============================================================================
// Pure Web-Standards ES Module (runs in Cloudflare Workers & Node 18+).
// Implements 100% contract parity with 9_Api_FieldSync.js against Supabase
// PostgreSQL + Private Storage Buckets (field-punches, field-task-photos,
// employee-avatars) with zero Google Apps Script latency.
// ============================================================================

const API_VERSION = "2026-12-19.supabase-v1";
const SEDE_LAT = 38.7223;
const SEDE_LNG = -9.1393;
const MAX_DISTANCE_METERS = 300;

function norm(s) {
  return String(s || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
}

function isStrongAlphanumericPin(pin) {
  const s = String(pin || "").trim();
  return s.length >= 6 && /[a-zA-Z]/.test(s) && /\d/.test(s);
}

async function pbkdf2Hex(pin, salt, iterations = 100000) {
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations, hash: "SHA-256" },
    keyMat,
    256
  );
  return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPin(pin) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const salt = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  const hex = await pbkdf2Hex(String(pin).trim(), salt, 100000);
  return `pbkdf2$100000$${salt}$${hex}`;
}

async function verifyPin(pin, storedHash) {
  const s = String(pin || "").trim();
  if (!storedHash) return true; // Legacy employee with blank PIN
  const parts = String(storedHash).split("$");
  if (parts.length === 4 && parts[0] === "pbkdf2") {
    const iters = parseInt(parts[1], 10) || 100000;
    const salt = parts[2];
    const expected = parts[3];
    const actual = await pbkdf2Hex(s, salt, iters);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  }
  return false;
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function lisbonDateStr(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(date); // YYYY-MM-DD
}

function lisbonTimeStr(date = new Date()) {
  return new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

// ============================================================================
// SUPABASE REST + STORAGE CLIENT
// ============================================================================

function makeClient(env) {
  const baseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || "");
  if (!baseUrl || !key) {
    throw new Error("SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY não configurados.");
  }

  async function rest(endpoint, { method = "GET", body = null, prefer = "" } = {}) {
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json"
    };
    if (prefer) headers.Prefer = prefer;
    const resp = await fetch(`${baseUrl}/rest/v1/${endpoint}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`Supabase ${method} ${endpoint} (${resp.status}): ${text.slice(0, 300)}`);
    }
    return text ? JSON.parse(text) : [];
  }

  async function uploadBase64Image(bucket, objectPath, dataUrl, entityType, entityId, docCategory, uploadedById) {
    if (!dataUrl || !String(dataUrl).includes("base64,")) return null;
    const [meta, b64] = String(dataUrl).split("base64,");
    const mimeMatch = meta.match(/data:([^;]+);/i);
    const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
    const binStr = atob(b64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

    const up = await fetch(`${baseUrl}/storage/v1/object/${bucket}/${objectPath}`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": mimeType,
        "x-upsert": "true"
      },
      body: bytes
    });
    if (!up.ok) {
      throw new Error(`Storage upload failed (${up.status}): ${await up.text()}`);
    }

    const fileName = objectPath.split("/").pop() || "photo.jpg";
    const docs = await rest("documents", {
      method: "POST",
      prefer: "return=representation",
      body: [{
        entity_type: entityType,
        entity_id: entityId,
        doc_category: docCategory,
        storage_provider: "supabase_storage",
        storage_bucket: bucket,
        storage_path: objectPath,
        file_name: fileName,
        mime_type: mimeType,
        file_size_bytes: bytes.length,
        uploaded_by: uploadedById || null
      }]
    });
    return { docId: docs[0]?.id || null, bucket, path: objectPath };
  }

  return { rest, uploadBase64Image };
}

// ============================================================================
// MAIN DISPATCHER
// ============================================================================

export async function handleSupabaseFieldSync(action, body, params, env) {
  const sb = makeClient(env);

  switch (action) {
    case "field_ping":
      return { ok: true, backend: "supabase", version: API_VERSION, serverTime: new Date().toISOString() };

    case "field_names": {
      const rows = await sb.rest("employees?select=full_name&status=eq.active&order=full_name.asc");
      return { ok: true, backend: "supabase", names: rows.map((r) => r.full_name), serverTime: new Date().toISOString() };
    }

    case "field_login":
      return handleLogin(sb, body);

    case "field_change_pin":
      return handleChangePin(sb, body);

    case "field_bootstrap":
      return handleBootstrap(sb, body, params);

    case "field_push":
      return handlePushEvent(sb, body);

    default:
      return { ok: false, error: "UNKNOWN_ACTION", action, message: `Ação não suportada no Supabase: ${action}` };
  }
}

// ============================================================================
// 1. LOGIN & PIN MANAGEMENT
// ============================================================================

async function handleLogin(sb, body) {
  const nome = String(body.nome || "").trim();
  const pin = String(body.pin || "").trim();
  const deviceId = String(body.deviceId || "").trim();
  if (!nome || !pin) {
    return { ok: false, success: false, message: "Selecione o seu nome e introduza o PIN." };
  }

  const emps = await sb.rest(
    `employees?select=id,full_name,email,phone,app_role,pin_hash,must_change_pin,job_titles(name,is_team_leader,financial_cloak),zones(name)&full_name=eq.${encodeURIComponent(nome)}&status=eq.active&limit=1`
  );
  const emp = emps[0];
  if (!emp) {
    return { ok: false, success: false, message: "Colaborador não encontrado." };
  }

  const valid = await verifyPin(pin, emp.pin_hash);
  if (!valid) {
    return { ok: false, success: false, message: "❌ PIN incorreto. Verifique e tente novamente." };
  }

  // Register trusted device in user_trusted_devices (multi-device ready)
  if (deviceId) {
    await sb.rest("user_trusted_devices?on_conflict=employee_id,device_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: [{
        employee_id: emp.id,
        device_id: deviceId,
        verified_via: "pin",
        last_seen_at: new Date().toISOString()
      }]
    }).catch(() => {});
  }

  return {
    ok: true,
    success: true,
    backend: "supabase",
    requires2SV: false,
    user: {
      id: emp.id,
      nome: emp.full_name,
      cargo: emp.job_titles?.name || emp.app_role,
      email: emp.email || "",
      zona: emp.zones?.name || "",
      isLeader: Boolean(emp.job_titles?.is_team_leader || emp.app_role === "admin" || emp.app_role === "coordenador"),
      financialCloak: emp.job_titles?.financial_cloak ?? (emp.app_role === "operacional"),
      mustChangePin: Boolean(emp.must_change_pin || !isStrongAlphanumericPin(pin)),
      method: "pin"
    },
    serverTime: new Date().toISOString()
  };
}

async function handleChangePin(sb, body) {
  const nome = String(body.nome || "").trim();
  const currentPin = String(body.currentPin || "").trim();
  const newPin = String(body.newPin || "").trim();
  if (!nome || !currentPin || !newPin) {
    return { ok: false, success: false, message: "Preencha todos os campos." };
  }
  if (!isStrongAlphanumericPin(newPin)) {
    return { ok: false, success: false, message: "O novo PIN deve ter pelo menos 6 caracteres com letras e números." };
  }
  if (newPin === currentPin) {
    return { ok: false, success: false, message: "O novo PIN deve ser diferente do PIN atual." };
  }

  const emps = await sb.rest(`employees?select=id,pin_hash&full_name=eq.${encodeURIComponent(nome)}&status=eq.active&limit=1`);
  const emp = emps[0];
  if (!emp) return { ok: false, success: false, message: "Colaborador não encontrado." };

  const ok = await verifyPin(currentPin, emp.pin_hash);
  if (!ok) return { ok: false, success: false, message: "PIN atual incorreto." };

  const newHash = await hashPin(newPin);
  await sb.rest(`employees?id=eq.${emp.id}`, {
    method: "PATCH",
    body: { pin_hash: newHash, must_change_pin: false }
  });
  return { ok: true, success: true, message: "PIN atualizado com sucesso!" };
}

// ============================================================================
// 2. BOOTSTRAP (FAST PARALLEL SNAPSHOT FOR INDEXEDDB)
// ============================================================================

async function handleBootstrap(sb, body, params) {
  const nome = String(body.nome || params.nome || "").trim();
  const email = String(body.email || params.email || "").trim();
  if (!nome && !email) {
    return { ok: false, error: "MISSING_USER", message: "Nome ou email obrigatório." };
  }

  const empFilter = nome
    ? `full_name=eq.${encodeURIComponent(nome)}`
    : `email=eq.${encodeURIComponent(email.toLowerCase())}`;

  const [emps, allActiveEmps, obras, allocs, zones, todayPunches, todayDiarios, recipes, obraMovements] = await Promise.all([
    sb.rest(`employees?select=*,job_titles(name,is_team_leader),zones(name)&${empFilter}&limit=1`),
    sb.rest("employees?select=id,full_name,app_role,kpi_atp_score,kpi_assiduidade_pct,kpi_performance_pct,job_titles(name)&status=eq.active"),
    sb.rest("obras?select=id,obra_code,project_name,status,progress_pct,latitude,longitude,address,city,proposal_id,processes(address,city,latitude,longitude,maps_url),proposals(proposal_code)&status=not.in.(concluida,pago,cancelada)&order=obra_code.desc"),
    sb.rest("obra_allocations?select=obra_id,employee_id,role,start_date,end_date,employees(full_name)"),
    sb.rest("obra_zones?select=id,obra_id,activity_id,activity_name,area_name,unit,planned_qty,executed_qty,progress_pct,assigned_employee_id,planned_start_date,planned_end_date,notes,employees(full_name)"),
    sb.rest(`attendance_punches?select=employee_id,obra_id,event_type,recorded_at,is_hq_or_remote,obras(obra_code,project_name)&recorded_at=gte.${lisbonDateStr()}T00:00:00Z&order=recorded_at.desc`),
    sb.rest(`daily_site_reports?select=obra_id,report_date&report_date=eq.${lisbonDateStr()}`),
    sb.rest("activity_recipes?select=activity_id,qty_per_unit,activities(name),resources(id,resource_code,name,unit,category)"),
    sb.rest("stock_movements?select=obra_id,movement_type,quantity,resources(id,resource_code,name,unit,category)&obra_id=not.is.null&is_confirmed=eq.true")
  ]);

  const emp = emps[0];
  if (!emp) {
    return { ok: false, error: "USER_NOT_FOUND", message: "Colaborador não encontrado no Supabase." };
  }

  // Last punch status for this worker (even if yesterday)
  const lastPunches = await sb.rest(
    `attendance_punches?select=event_type,is_hq_or_remote,obras(obra_code,project_name)&employee_id=eq.${emp.id}&order=recorded_at.desc&limit=1`
  );
  const lp = lastPunches[0];
  const userStatus = lp
    ? {
        status: lp.event_type === "entrada" ? "Entrada" : "Saída",
        obra: lp.is_hq_or_remote
          ? "Estaleiro / Sede"
          : (lp.obras ? `${lp.obras.obra_code} - ${lp.obras.project_name}` : "")
      }
    : { status: "Saída", obra: "" };

  // Active Obras enriched with Process address & GPS
  const obraMap = new Map();
  const allActiveObras = obras.map((o) => {
    const lat = o.latitude ?? o.processes?.latitude;
    const lng = o.longitude ?? o.processes?.longitude;
    const gps = (lat != null && lng != null) ? `${lat}, ${lng}` : "";
    const obj = {
      uuid: o.id,
      id: o.obra_code,
      obraId: o.obra_code,
      nome: o.project_name,
      projeto: o.project_name,
      pcRef: o.proposals?.proposal_code || "",
      label: `${o.obra_code} - ${o.project_name}`,
      morada: o.address || o.processes?.address || "",
      localidade: o.city || o.processes?.city || "",
      gps,
      mapsUrl: o.processes?.maps_url || "",
      progresso: Number(o.progress_pct || 0)
    };
    obraMap.set(o.id, obj);
    return obj;
  });

  // Allocations & Starred Team Leader info
  const todayStr = lisbonDateStr();
  const myAllocs = allocs.filter((a) => a.employee_id === emp.id && obraMap.has(a.obra_id));
  const isAdminUser = emp.app_role === "admin" || emp.app_role === "coordenador";
  const starredObraIds = new Set(myAllocs.filter((a) => a.role === "lider_equipa").map((a) => a.obra_id));
  const isStarredLeader = starredObraIds.size > 0 || isAdminUser;

  const assignedJobs = myAllocs.map((a) => {
    const o = obraMap.get(a.obra_id);
    return { ...o, startDate: a.start_date || "", endDate: a.end_date || "", role: a.role };
  });
  const todayJobs = assignedJobs.filter((j) => (!j.startDate || j.startDate <= todayStr) && (!j.endDate || j.endDate >= todayStr));
  const upcomingJobs = assignedJobs.filter((j) => j.startDate && j.startDate > todayStr);

  // Leader team, clock-out alerts & Diário pre-fill
  const diarioDoneObraIds = new Set(todayDiarios.map((d) => d.obra_id));
  const punchesByEmp = new Map();
  for (const p of todayPunches) {
    if (!punchesByEmp.has(p.employee_id)) {
      punchesByEmp.set(p.employee_id, { in: false, out: false, outTime: "" });
    }
    const rec = punchesByEmp.get(p.employee_id);
    if (p.event_type === "entrada") rec.in = true;
    if (p.event_type === "saida") {
      rec.out = true;
      if (!rec.outTime) rec.outTime = lisbonTimeStr(new Date(p.recorded_at));
    }
  }

  const leaderJobs = [];
  const leaderTeamByObra = {};
  const leaderAlerts = [];
  const leaderDiarioByObra = {};

  if (isStarredLeader) {
    const targetIds = starredObraIds.size > 0 ? [...starredObraIds] : [...obraMap.keys()];
    for (const oid of targetIds) {
      const o = obraMap.get(oid);
      if (!o) continue;
      leaderJobs.push({ obraId: o.id, projeto: o.projeto, pcRef: o.pcRef, label: o.label });

      const teamAllocs = allocs.filter((a) => a.obra_id === oid && a.employees?.full_name);
      const hasDiario = diarioDoneObraIds.has(oid);
      leaderTeamByObra[o.label] = teamAllocs.map((a) => {
        const wName = a.employees.full_name;
        const p = punchesByEmp.get(a.employee_id) || { in: false, out: false, outTime: "" };
        if (p.out && !hasDiario && a.employee_id !== emp.id) {
          leaderAlerts.push({
            id: `${o.id}_${wName}_${p.outTime}`,
            workerName: wName,
            obraLabel: o.label,
            clockOutTime: p.outTime,
            message: `${wName} registou Saída (${p.outTime}) em ${o.label}. Preencha o Diário de Obra.`
          });
        }
        return {
          nome: wName,
          isLeader: a.role === "lider_equipa",
          clockedInToday: p.in,
          clockedOutToday: p.out,
          clockOutTime: p.outTime
        };
      });

      const oZones = zones.filter((z) => z.obra_id === oid).map((z) => ({
        zoneId: z.id,
        activityId: z.activity_id || null,
        obraId: o.id,
        projeto: o.projeto,
        atividade: z.activity_name,
        area: z.area_name,
        responsavel: z.employees?.full_name || "",
        oficial: z.employees?.full_name || "",
        qty: Number(z.planned_qty || 0),
        un: z.unit || "m2",
        progresso: Number(z.progress_pct || 0),
        perc: Number(z.progress_pct || 0),
        startDate: z.planned_start_date || "",
        endDate: z.planned_end_date || "",
        obs: z.notes || ""
      }));

      // Compute consumable BOM products for this Obra from activity_recipes + stock_movements
      const bomMap = new Map();
      const usedByResId = new Map();
      for (const mv of obraMovements) {
        if (mv.obra_id !== oid || !mv.resources) continue;
        if (mv.resources.category !== "consumable_material") continue;
        const r = mv.resources;
        const q = Number(mv.quantity || 0);
        if (mv.movement_type === "site_consumption") {
          usedByResId.set(r.id, (usedByResId.get(r.id) || 0) + q);
        } else if (mv.movement_type === "transfer" && q > 0) {
          if (!bomMap.has(r.id)) {
            bomMap.set(r.id, { id: r.resource_code, resUuid: r.id, name: r.name, unit: r.unit || "un", plannedQty: 0 });
          }
          if (bomMap.get(r.id).plannedQty === 0) bomMap.get(r.id).plannedQty += q;
        }
      }

      for (const z of oZones) {
        if (!z.qty || z.qty <= 0) continue;
        const zNorm = norm(z.atividade);
        const zCompact = zNorm.replace(/\bde\b/g, "").replace(/\s+/g, " ").trim();
        for (const rec of recipes) {
          const r = rec.resources;
          if (!r || r.category !== "consumable_material") continue;
          const rActNorm = norm(rec.activities?.name);
          const rActCompact = rActNorm.replace(/\bde\b/g, "").replace(/\s+/g, " ").trim();
          const matched = (z.activityId && rec.activity_id === z.activityId) ||
            (rActNorm && (rActNorm === zNorm || rActCompact === zCompact ||
              (zCompact.length >= 6 && (rActCompact.includes(zCompact) || zCompact.includes(rActCompact)))));
          if (!matched) continue;
          const addQty = z.qty * Number(rec.qty_per_unit || 0);
          if (addQty <= 0) continue;
          if (!bomMap.has(r.id)) {
            bomMap.set(r.id, { id: r.resource_code, resUuid: r.id, name: r.name, unit: r.unit || "un", plannedQty: 0 });
          }
          bomMap.get(r.id).plannedQty += addQty;
        }
      }

      const bomProducts = [...bomMap.values()].map((item) => {
        const planned = Math.round(item.plannedQty * 100) / 100;
        const used = Math.round((usedByResId.get(item.resUuid) || 0) * 100) / 100;
        return {
          id: item.id,
          name: item.name,
          unit: item.unit,
          plannedQty: planned,
          usedSoFar: used,
          remainingQty: Math.round(Math.max(0, planned - used) * 100) / 100
        };
      });

      leaderDiarioByObra[o.label] = {
        obraId: o.id,
        projeto: o.projeto,
        pcRef: o.pcRef,
        activities: oZones,
        products: bomProducts
      };
    }
  }

  // Build Assigned Tasks Playlist for the Obras tab
  const myAllocObraIds = new Set(myAllocs.map((a) => a.obra_id));
  const playlist = zones
    .filter((z) => obraMap.has(z.obra_id) && (z.assigned_employee_id === emp.id || starredObraIds.has(z.obra_id) || myAllocObraIds.has(z.obra_id)))
    .map((z) => {
      const o = obraMap.get(z.obra_id);
      const perc = Number(z.progress_pct || 0);
      return {
        zoneId: z.id,
        obraId: o.id,
        obraNome: o.projeto,
        atividade: z.activity_name,
        zona: z.area_name || "Zona Única",
        qty: Number(z.planned_qty || 0),
        un: z.unit || "m2",
        perc,
        estado: perc >= 100 ? "Concluída" : perc > 0 ? "Em Curso" : "Por Iniciar",
        startDate: z.planned_start_date || "",
        endDate: z.planned_end_date || "",
        responsavel: z.employees?.full_name || emp.full_name
      };
    });

  // Profile & Leaderboard
  const fmtPct = (v) => (v == null ? "N/A" : `${Math.round(Number(v))}%`);
  const leaderboard = allActiveEmps
    .filter((e) => e.kpi_atp_score != null)
    .sort((a, b) => Number(b.kpi_atp_score) - Number(a.kpi_atp_score))
    .slice(0, 15)
    .map((e, idx) => ({
      position: idx + 1,
      nome: e.full_name,
      cargo: e.job_titles?.name || e.app_role,
      rankGlobal: String(Math.round(Number(e.kpi_atp_score) * 10) / 10),
      atpScore: Number(e.kpi_atp_score),
      kpiAssiduidade: fmtPct(e.kpi_assiduidade_pct),
      kpiPerformance: fmtPct(e.kpi_performance_pct)
    }));

  const profile = {
    id: emp.id,
    nome: emp.full_name,
    cargo: emp.job_titles?.name || emp.app_role,
    email: emp.email || "",
    telefone: emp.phone || "",
    aniversario: emp.birth_date || "",
    zona: emp.zones?.name || "",
    status: emp.status,
    fotoUrl: emp.profile_photo_path || "",
    dataContratacao: emp.hire_date || "",
    nacionalidade: emp.nationality || "",
    estadoCivil: emp.marital_status || "",
    idioma: emp.preferred_language || "PT",
    docIdTipo: emp.id_doc_type || "",
    docIdNumero: emp.id_doc_number || "",
    docIdValidade: emp.id_doc_expiry || "",
    docNif: emp.nif || "",
    docNiss: emp.niss || "",
    docArNumero: emp.residence_permit_number || "",
    docArValidade: emp.residence_permit_expiry || "",
    tipoSanguineo: emp.blood_type || "",
    alergias: emp.allergies || "",
    contactoEmergencia: emp.emergency_contact_name || "",
    telefoneEmergencia: emp.emergency_contact_phone || "",
    docEmValidade: emp.medical_exam_expiry || "",
    tamanhoCamisa: emp.shirt_size || "",
    tamanhoCalca: emp.pants_size || "",
    tamanhoCalcado: emp.shoe_size || "",
    rankGlobal: emp.kpi_atp_score != null ? String(Math.round(Number(emp.kpi_atp_score) * 10) / 10) : "N/A",
    kpiAssiduidade: fmtPct(emp.kpi_assiduidade_pct),
    kpiPerformance: fmtPct(emp.kpi_performance_pct),
    kpiQualidade: fmtPct(emp.kpi_qualidade_pct),
    kpiFiabilidade: fmtPct(emp.kpi_fiabilidade_pct)
  };

  // Build Tanking Obras & Visits payload for Field PWA (dynamic execution + multi-truck 12-min pours)
  let tankingObras = [];
  try {
    const isAdminOrCoord = ["admin", "office", "coordenador"].includes(emp.app_role);
    const [tkVisitsAll, activeObrasRaw] = await Promise.all([
      sb.rest("tanking_visits?select=id,obra_id,visit_type,status,scheduled_start,scheduled_end,predicted_element,predicted_activity,predicted_qty,predicted_unit,notes,assigned_employee_id&status=neq.cancelado&order=scheduled_start.asc").catch(() => []),
      sb.rest("obras?select=id,obra_code,project_name,city,address,status,proposal_id,proposals(id,quote_id,quotes(work_types(name)))&status=in.(adjudicada,em_preparacao,planeada,em_execucao)").catch(() => [])
    ]);
    const assignedObraUuids = new Set((allocs || []).map((a) => a.obra_id));
    const visitObraUuids = new Set((tkVisitsAll || []).filter((v) => v.assigned_employee_id === emp.id).map((v) => v.obra_id));

    const candidateObras = (activeObrasRaw || []).filter((o) => {
      if (!isAdminOrCoord && !assignedObraUuids.has(o.id) && !visitObraUuids.has(o.id)) return false;
      const wt = String(o.proposals?.quotes?.work_types?.name || "").toLowerCase();
      return wt.includes("tanking") || (tkVisitsAll || []).some((v) => v.obra_id === o.id);
    });

    if (candidateObras.length) {
      const cIds = candidateObras.map((o) => o.id);
      const pIds = candidateObras.map((o) => o.proposal_id).filter(Boolean);
      const qIds = candidateObras.map((o) => o.proposals?.quote_id).filter(Boolean);
      const [pLines, qLines, cPours, fLogs] = await Promise.all([
        pIds.length ? sb.rest(`proposal_lines?proposal_id=in.(${pIds.join(",")})&select=proposal_id,activity_name,structural_element,quantity,unit&order=sort_order.asc`).catch(() => []) : Promise.resolve([]),
        qIds.length ? sb.rest(`quote_lines?quote_id=in.(${qIds.join(",")})&select=quote_id,activity_name,structural_element,quantity,unit&order=sort_order.asc`).catch(() => []) : Promise.resolve([]),
        sb.rest(`concrete_pours?obra_id=in.(${cIds.join(",")})&select=id,client_event_id,obra_id,visit_id,volume_m3,structural_element,area_name,truck_plate,concrete_type,additive_used,additive_time,departure_time,arrival_time,discharge_start_time,discharge_end_time,discharge_type,temperature_c,slump_cm,specimens_count,samples_notes,mixing_started_at,mixing_finished_at,guide_photo_doc_id,recorded_at&order=recorded_at.asc`).catch(() => []),
        sb.rest(`field_work_logs?obra_id=in.(${cIds.join(",")})&select=obra_id,activity_name,structural_element,area_name,qty_produced`).catch(() => [])
      ]);

      tankingObras = candidateObras.map((o) => {
        let myLines = (pLines || []).filter((l) => l.proposal_id === o.proposal_id);
        if (!myLines.length && o.proposals?.quote_id) {
          myLines = (qLines || []).filter((l) => l.quote_id === o.proposals.quote_id);
        }
        const myPours = (cPours || []).filter((p) => p.obra_id === o.id);
        const myLogs = (fLogs || []).filter((l) => l.obra_id === o.id);
        const myVisits = (tkVisitsAll || []).filter((v) => v.obra_id === o.id);

        const agg = new Map();
        for (const h of myLines) {
          const act = String(h.activity_name || "").trim();
          const elem = String(h.structural_element || "Geral").trim();
          const k = `${act.toLowerCase()}|${elem.toLowerCase()}`;
          if (!agg.has(k)) agg.set(k, { activity_name: act, structural_element: elem, unit: h.unit || "un", hired_qty: 0, executed_qty: 0 });
          agg.get(k).hired_qty += Number(h.quantity || 0);
        }
        for (const p of myPours) {
          const vol = Number(p.volume_m3 || 0);
          const elemLow = String(p.structural_element || p.area_name || "").toLowerCase();
          let m = Array.from(agg.values()).find((x) => /aditivo|beton/i.test(x.activity_name) && elemLow && x.structural_element.toLowerCase() === elemLow);
          if (!m) m = Array.from(agg.values()).find((x) => /aditivo|beton/i.test(x.activity_name));
          if (m) m.executed_qty += vol;
        }
        for (const l of myLogs) {
          const qty = Number(l.qty_produced || 0);
          const actLow = String(l.activity_name || "").toLowerCase();
          const elemLow = String(l.structural_element || l.area_name || "").toLowerCase();
          let m = Array.from(agg.values()).find((x) => x.activity_name.toLowerCase() === actLow && elemLow && x.structural_element.toLowerCase() === elemLow);
          if (!m) m = Array.from(agg.values()).find((x) => x.activity_name.toLowerCase() === actLow);
          if (m) m.executed_qty += qty;
        }

        return {
          id: o.id,
          obraCode: o.obra_code,
          projectName: o.project_name,
          city: o.city || "",
          address: o.address || "",
          status: o.status,
          visits: myVisits,
          hiredItems: Array.from(agg.values()).map((x) => ({
            ...x,
            hired_qty: Number(x.hired_qty.toFixed(2)),
            executed_qty: Number(x.executed_qty.toFixed(2))
          })),
          totalPouredM3: Number(myPours.reduce((s, p) => s + Number(p.volume_m3 || 0), 0).toFixed(2)),
          trucksCount: myPours.length,
          todayPours: myPours.filter((p) => p.recorded_at && lisbonDateStr(new Date(p.recorded_at)) === lisbonDateStr())
        };
      });
    }
  } catch (_) {
    tankingObras = [];
  }

  // Pending Transport Guides (Guias de Transporte em_transito) for on-site signature capture
  let pendingGuides = [];
  try {
    const isAdminOrCoord = ["admin", "office", "coordenador"].includes(emp.app_role);
    const assignedObraUuids = new Set((allocs || []).map((a) => a.obra_id));
    const guidesRaw = await sb.rest(
      "transport_guides?select=id,guide_code,obra_id,status,dispatched_at,dispatched_by_name,transported_by_name,obras(obra_code,project_name,city,status)&status=eq.em_transito&obra_id=not.is.null&order=created_at.desc&limit=20"
    ).catch(() => []);
    const activeStatuses = new Set(["adjudicada", "em_preparacao", "planeada", "em_execucao"]);
    const filtered = (guidesRaw || []).filter((g) =>
      g.obras && activeStatuses.has(g.obras.status) && (isAdminOrCoord || assignedObraUuids.has(g.obra_id))
    );
    if (filtered.length) {
      const gIds = filtered.map((g) => g.id);
      const moves = await sb.rest(
        `stock_movements?guide_id=in.(${gIds.join(",")})&select=guide_id,quantity,resources(name,unit)`
      ).catch(() => []);
      pendingGuides = filtered.map((g) => ({
        id: g.id,
        guideCode: g.guide_code,
        obraId: g.obra_id,
        obraCode: g.obras?.obra_code || "",
        projectName: g.obras?.project_name || "Obra",
        city: g.obras?.city || "",
        dispatchedAt: g.dispatched_at,
        driver: g.transported_by_name || g.dispatched_by_name || "",
        items: (moves || []).filter((m) => m.guide_id === g.id).map((m) => ({
          name: m.resources?.name || "Material",
          qty: Number(m.quantity || 0),
          unit: m.resources?.unit || "un"
        }))
      }));
    }
  } catch (_) {
    pendingGuides = [];
  }

  return {
    ok: true,
    backend: "supabase",
    version: API_VERSION,
    serverTime: new Date().toISOString(),
    userStatus,
    obras: assignedJobs,
    allActiveObras,
    tankingObras,
    pendingGuides,
    playlist,
    todayJobs,
    upcomingJobs,
    smartGate: { programmedToday: todayJobs[0] || null, assignedJobs },
    isLeader: isStarredLeader,
    isStarredLeader,
    leaderJobs,
    leaderTeamByObra,
    leaderAlerts,
    leaderDiarioByObra,
    schedulePace: { overallStatus: "ON_TRACK", summary: "✅ Dados sincronizados via Supabase.", details: [] },
    profile,
    leaderboard
  };
}

// ============================================================================
// 3. IDEMPOTENT OFFLINE EVENT PUSH (PUNCH, TASK_START, TASK_FINISH, DIARIO, PROFILE)
// ============================================================================

async function resolveEmployeeByName(sb, name) {
  const rows = await sb.rest(`employees?select=id,full_name,email&full_name=eq.${encodeURIComponent(String(name || "").trim())}&limit=1`);
  return rows[0] || null;
}

async function resolveObraByLabel(sb, labelOrCode) {
  const s = String(labelOrCode || "").trim();
  if (!s || norm(s).includes("sede") || norm(s).includes("estaleiro")) return null;
  const code = s.includes(" - ") ? s.split(" - ")[0].trim() : s;
  const rows = await sb.rest(
    `obras?select=id,obra_code,project_name,latitude,longitude,processes(latitude,longitude)&obra_code=eq.${encodeURIComponent(code)}&limit=1`
  );
  return rows[0] || null;
}

async function handlePushEvent(sb, body) {
  const eventId = String(body.event_id || "").trim();
  const type = String(body.type || "").trim().toUpperCase();
  const recordedAt = String(body.recorded_at || new Date().toISOString()).trim();
  const payload = body.payload || {};

  if (!eventId || !type) {
    return { ok: false, error: "INVALID_EVENT", message: "event_id e type são obrigatórios." };
  }

  // 1. Durable Idempotency Guard via field_sync_events
  const existing = await sb.rest(`field_sync_events?select=status,result_payload&event_id=eq.${encodeURIComponent(eventId)}&limit=1`);
  if (existing[0] && existing[0].status === "ok") {
    return { ok: true, duplicate: true, event_id: eventId, result: existing[0].result_payload || {} };
  }

  const emp = await resolveEmployeeByName(sb, payload.nome || payload.colab || body.userName);
  let result = { success: false, message: "Evento não processado." };
  let targetTable = null;
  let targetRecordId = null;

  try {
    if (type === "PUNCH") {
      if (!emp) throw new Error("Colaborador não encontrado.");
      const isHq = !payload.obra || norm(payload.obra).includes("sede") || norm(payload.obra).includes("estaleiro");
      const obra = isHq ? null : await resolveObraByLabel(sb, payload.obra);

      const lat = Number(payload.lat) || null;
      const lng = Number(payload.lng) || null;
      let distMeters = null;
      let gpsStatus = "valido";
      let isFlagged = false;

      if (!lat && !lng) {
        gpsStatus = "sem_sinal_gps";
        isFlagged = true;
      } else if (isHq) {
        distMeters = haversineMeters(lat, lng, SEDE_LAT, SEDE_LNG);
        if (distMeters > MAX_DISTANCE_METERS) {
          gpsStatus = "fora_do_raio";
          isFlagged = true;
        } else {
          gpsStatus = "remoto_sede";
        }
      } else {
        const tLat = obra?.latitude ?? obra?.processes?.latitude;
        const tLng = obra?.longitude ?? obra?.processes?.longitude;
        if (tLat != null && tLng != null) {
          distMeters = haversineMeters(lat, lng, Number(tLat), Number(tLng));
          if (distMeters > MAX_DISTANCE_METERS) {
            gpsStatus = "fora_do_raio";
            isFlagged = true;
          }
        } else {
          gpsStatus = "obra_sem_gps";
        }
      }

      // Flag late clock-in (>08:10 Lisbon) or early exit justifications too
      const allocStr = String(payload.alocacao || "").trim();
      const punchType = norm(payload.evento).includes("said") ? "saida" : "entrada";
      const lisbonParts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(recordedAt));
      const pHour = Number(lisbonParts.find((p) => p.type === "hour")?.value || 0);
      const pMin = Number(lisbonParts.find((p) => p.type === "minute")?.value || 0);
      const isLateIn = punchType === "entrada" && (pHour > 8 || (pHour === 8 && pMin > 10));
      if (isLateIn || allocStr.startsWith("Chegada Tardia:") || allocStr.startsWith("Saída Antecipada:")) {
        isFlagged = true;
      }

      const recBy = payload.encarregado ? (await resolveEmployeeByName(sb, payload.encarregado)) : emp;
      const inserted = await sb.rest("attendance_punches?on_conflict=client_event_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: [{
          client_event_id: eventId,
          employee_id: emp.id,
          recorded_by_id: recBy?.id || emp.id,
          obra_id: obra?.id || null,
          is_hq_or_remote: isHq,
          event_type: punchType,
          latitude: lat,
          longitude: lng,
          distance_meters: distMeters,
          gps_status: gpsStatus,
          is_flagged: isFlagged,
          daily_allocation: allocStr || null,
          recorded_at: recordedAt,
          synced_at: new Date().toISOString()
        }]
      });
      targetTable = "attendance_punches";
      targetRecordId = inserted[0]?.id || null;

      // Update employee rolling 30-day Attendance Score (kpi_atp_score) — out-of-radius (>300m) and flagged punches directly reduce score
      try {
        const since30d = new Date(Date.now() - 30 * 86400000).toISOString();
        const recent = await sb.rest(`attendance_punches?select=gps_status,is_flagged&employee_id=eq.${emp.id}&recorded_at=gte.${encodeURIComponent(since30d)}&limit=200`);
        if (Array.isArray(recent) && recent.length > 0) {
          const validCount = recent.filter((r) => r.gps_status !== "fora_do_raio" && r.gps_status !== "sem_sinal_gps" && !r.is_flagged).length;
          const score = Math.round((validCount / recent.length) * 100);
          await sb.rest(`employees?id=eq.${emp.id}`, {
            method: "PATCH",
            body: { kpi_atp_score: score }
          });
        }
      } catch {}

      // Upload punch selfie to private Supabase Storage bucket
      if (targetRecordId && payload.fotoBase64) {
        const ym = recordedAt.slice(0, 7);
        const up = await sb.uploadBase64Image(
          "field-punches",
          `${emp.id}/${ym}/${eventId}.jpg`,
          payload.fotoBase64,
          "punch",
          targetRecordId,
          "punch_selfie",
          recBy?.id || emp.id
        );
        if (up?.docId) {
          await sb.rest(`attendance_punches?id=eq.${targetRecordId}`, {
            method: "PATCH",
            body: { photo_doc_id: up.docId }
          });
        }
      }

      result = {
        success: true,
        isFlagged,
        message: isFlagged
          ? `⚠️ Registo de ${payload.evento} guardado com alerta GPS.`
          : `✅ Registo de ${payload.evento} guardado no Supabase!`
      };
    } else if (type === "TASK_START") {
      if (!emp) throw new Error("Colaborador não encontrado.");
      const obra = await resolveObraByLabel(sb, payload.obraId || payload.obraName);
      if (!obra) throw new Error("Obra não encontrada.");
      const clientTaskId = payload.client_task_id || eventId;
      const inserted = await sb.rest("field_work_logs?on_conflict=client_task_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: [{
          client_event_id: eventId,
          client_task_id: clientTaskId,
          obra_id: obra.id,
          employee_id: emp.id,
          work_date: lisbonDateStr(new Date(recordedAt)),
          area_name: payload.area || null,
          activity_name: payload.atividade || "Atividade",
          started_at: recordedAt,
          status: "em_curso",
          recorded_at: recordedAt,
          synced_at: new Date().toISOString()
        }]
      });
      targetTable = "field_work_logs";
      targetRecordId = inserted[0]?.id || null;

      if (targetRecordId && payload.fotoAntes) {
        const up = await sb.uploadBase64Image(
          "field-task-photos",
          `${obra.id}/${lisbonDateStr()}/${eventId}_before.jpg`,
          payload.fotoAntes,
          "work_log",
          targetRecordId,
          "photo_before",
          emp.id
        );
        if (up?.docId) {
          await sb.rest(`field_work_logs?id=eq.${targetRecordId}`, { method: "PATCH", body: { photo_before_doc_id: up.docId } });
        }
      }
      result = { success: true, id: targetRecordId, client_task_id: clientTaskId };
    } else if (type === "TASK_FINISH") {
      const clientTaskId = payload.client_task_id || "";
      const logs = clientTaskId
        ? await sb.rest(`field_work_logs?select=id,obra_id,started_at&client_task_id=eq.${encodeURIComponent(clientTaskId)}&limit=1`)
        : [];
      const log = logs[0];
      if (!log) throw new Error("Registo inicial da tarefa não encontrado.");
      const durHours = log.started_at
        ? Math.max(0, Math.round(((new Date(recordedAt) - new Date(log.started_at)) / 3600000) * 100) / 100)
        : 0;

      const finPerc = Number(payload.percentagem ?? payload.progresso ?? 0);
      await sb.rest(`field_work_logs?id=eq.${log.id}`, {
        method: "PATCH",
        body: {
          finished_at: recordedAt,
          duration_hours: durHours,
          status: finPerc >= 100 ? "concluida" : "em_curso",
          progress_pct: Math.max(0, Math.min(100, finPerc)),
          qty_produced: Number(payload.qtdProduzida || 0),
          notes: payload.notas || null,
          synced_at: new Date().toISOString()
        }
      });
      targetTable = "field_work_logs";
      targetRecordId = log.id;

      if (payload.fotoDepois) {
        const up = await sb.uploadBase64Image(
          "field-task-photos",
          `${log.obra_id}/${lisbonDateStr()}/${eventId}_after.jpg`,
          payload.fotoDepois,
          "work_log",
          log.id,
          "photo_after",
          emp?.id
        );
        if (up?.docId) {
          await sb.rest(`field_work_logs?id=eq.${log.id}`, { method: "PATCH", body: { photo_after_doc_id: up.docId } });
        }
      }
      result = { success: true, id: log.id };
    } else if (type === "DIARIO") {
      if (!emp) throw new Error("Colaborador não encontrado.");
      const obra = await resolveObraByLabel(sb, payload.obraId || payload.obraFull || payload.obraName);
      if (!obra) throw new Error("Obra não encontrada.");

      const inserted = await sb.rest("daily_site_reports?on_conflict=client_event_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: [{
          client_event_id: eventId,
          obra_id: obra.id,
          report_date: lisbonDateStr(new Date(recordedAt)),
          submitted_by_id: emp.id,
          weather_morning: norm(payload.tempoManha).includes("chuv") ? "chuva" : norm(payload.tempoManha).includes("nubl") ? "nublado" : "sol",
          weather_afternoon: norm(payload.tempoTarde).includes("chuv") ? "chuva" : norm(payload.tempoTarde).includes("nubl") ? "nublado" : "sol",
          source: payload.mode === "kiosk" ? "kiosk" : "pwa",
          activities_summary: payload.activitiesProgress || payload.atividades || [],
          materials_summary: payload.materiais || [],
          occurrences: payload.ocorrencias || null,
          stoppage_reason: payload.motivoParagem || null,
          recorded_at: recordedAt,
          synced_at: new Date().toISOString()
        }]
      });
      targetTable = "daily_site_reports";
      targetRecordId = inserted[0]?.id || null;

      if (targetRecordId && payload.fotoBase64) {
        const up = await sb.uploadBase64Image(
          "field-task-photos",
          `${obra.id}/${lisbonDateStr()}/${eventId}_diario.jpg`,
          payload.fotoBase64,
          "daily_report",
          targetRecordId,
          "photo_after",
          emp.id
        );
        if (up?.docId) {
          await sb.rest(`daily_site_reports?id=eq.${targetRecordId}`, { method: "PATCH", body: { photo_doc_id: up.docId } });
        }
      }
      result = { success: true, id: targetRecordId, message: "Diário de Obra guardado no Supabase!" };
    } else if (type === "PROFILE_UPDATE") {
      if (!emp) throw new Error("Colaborador não encontrado.");
      const patch = {};
      if (payload.telefone !== undefined) patch.phone = payload.telefone || null;
      if (payload.email !== undefined) patch.email = payload.email || null;
      if (payload.dataNascimento !== undefined) patch.birth_date = payload.dataNascimento || null;
      if (payload.nacionalidade !== undefined) patch.nationality = payload.nacionalidade || null;
      if (payload.estadoCivil !== undefined) patch.marital_status = payload.estadoCivil || null;
      if (payload.idioma !== undefined) patch.preferred_language = payload.idioma || null;
      if (payload.nif !== undefined) patch.nif = payload.nif || null;
      if (payload.niss !== undefined) patch.niss = payload.niss || null;
      if (payload.numCC !== undefined || payload.numId !== undefined) patch.id_doc_number = (payload.numCC || payload.numId) || null;
      if (payload.valCC !== undefined || payload.valId !== undefined) patch.id_doc_expiry = (payload.valCC || payload.valId) || null;
      if (payload.numAR !== undefined) patch.residence_permit_number = payload.numAR || null;
      if (payload.valAR !== undefined) patch.residence_permit_expiry = payload.valAR || null;
      if (payload.valMedico !== undefined) patch.medical_exam_expiry = payload.valMedico || null;
      if (payload.contactoEmergencia !== undefined) patch.emergency_contact_name = payload.contactoEmergencia || null;
      if (payload.telefoneEmergencia !== undefined) patch.emergency_contact_phone = payload.telefoneEmergencia || null;
      if (payload.tamanhoCamisa !== undefined) patch.shirt_size = payload.tamanhoCamisa || null;
      if (payload.tamanhoCalca !== undefined) patch.pants_size = payload.tamanhoCalca || null;
      if (payload.tamanhoCalcado !== undefined) patch.shoe_size = payload.tamanhoCalcado || null;
      if (payload.tipoSanguineo !== undefined) patch.blood_type = payload.tipoSanguineo || null;
      if (payload.alergias !== undefined) patch.allergies = payload.alergias || null;

      if (payload.avatarBase64) {
        const avatarPath = `${emp.id}/avatar.jpg`;
        await sb.uploadBase64("employee-avatars", avatarPath, payload.avatarBase64, "image/jpeg").catch(() => {});
        patch.profile_photo_path = avatarPath;
      }

      if (Object.keys(patch).length > 0) {
        await sb.rest(`employees?id=eq.${emp.id}`, { method: "PATCH", body: patch });
      }
      targetTable = "employees";
      targetRecordId = emp.id;
      result = { success: true, message: "Perfil atualizado com sucesso!" };
    } else if (type === "TANKING_ACTIVITY_LOG") {
      if (!emp) throw new Error("Colaborador não encontrado.");
      const obraId = payload.obra_id;
      if (!obraId) throw new Error("obra_id em falta.");
      const inserted = await sb.rest("field_work_logs", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          client_event_id: eventId,
          obra_id: obraId,
          visit_id: payload.visit_id || null,
          employee_id: emp.id,
          work_date: lisbonDateStr(new Date(recordedAt)),
          activity_name: String(payload.activity_name || "Junta").trim(),
          structural_element: payload.structural_element || null,
          area_name: payload.structural_element || "Tanking",
          qty_produced: Number(payload.qty_produced || 0),
          status: "concluida",
          progress_pct: 100,
          notes: payload.notes || null,
          recorded_at: recordedAt
        }]
      });
      targetTable = "field_work_logs";
      targetRecordId = inserted[0]?.id || null;
      result = { success: true, message: "Execução Tanking registada!" };
    } else if (type === "CONCRETE_POUR_LOG") {
      const obraId = payload.obra_id;
      if (!obraId) throw new Error("obra_id em falta.");
      let guidePhotoDocId = null;
      if (payload.guide_photo_base64) {
        const up = await sb.uploadBase64Image(
          "field-task-photos",
          `${obraId}/pours/${eventId}.jpg`,
          payload.guide_photo_base64,
          "concrete_pour",
          obraId,
          "guia_betao",
          emp?.id || null
        );
        guidePhotoDocId = up?.docId || null;
      }
      const pourClientId = String(payload.pour_client_id || eventId).trim();
      const pourRow = {
        client_event_id: pourClientId,
        obra_id: obraId,
        visit_id: payload.visit_id || null,
        recorded_by_id: emp?.id || null,
        activity_name: "Aditivo",
        structural_element: payload.structural_element || null,
        area_name: payload.structural_element || "Betonagem",
        truck_plate: payload.truck_plate || null,
        volume_m3: Number(payload.volume_m3 || 0),
        concrete_type: payload.concrete_type || null,
        departure_time: payload.departure_time || null,
        arrival_time: payload.arrival_time || null,
        discharge_start_time: payload.discharge_start_time || null,
        discharge_end_time: payload.discharge_end_time || null,
        discharge_type: payload.discharge_type || null,
        temperature_c: payload.temperature_c != null && payload.temperature_c !== "" ? Number(payload.temperature_c) : null,
        slump_cm: payload.slump_cm != null && payload.slump_cm !== "" ? Number(payload.slump_cm) : null,
        specimens_count: payload.specimens_count != null && payload.specimens_count !== "" ? Number(payload.specimens_count) : null,
        samples_notes: payload.samples_notes || null,
        additive_used: payload.additive_used || null,
        additive_time: payload.additive_time || null,
        mixing_started_at: payload.mixing_started_at || null,
        mixing_finished_at: payload.mixing_finished_at || null,
        recorded_at: recordedAt
      };
      if (guidePhotoDocId) pourRow.guide_photo_doc_id = guidePhotoDocId;
      const inserted = await sb.rest("concrete_pours?on_conflict=client_event_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: [pourRow]
      });
      targetTable = "concrete_pours";
      targetRecordId = inserted[0]?.id || null;
      result = {
        success: true,
        guide_photo_doc_id: guidePhotoDocId,
        message: `Camião ${payload.truck_plate || ""} (${payload.volume_m3} m³) registado${guidePhotoDocId ? " com foto da guia" : ""}!`
      };
    } else if (type === "TANKING_VISIT_COST") {
      if (!emp) throw new Error("Colaborador não encontrado.");
      const obraId = payload.obra_id;
      if (!obraId) throw new Error("obra_id em falta.");
      const inserted = await sb.rest("obra_indirect_costs", {
        method: "POST",
        prefer: "return=representation",
        body: [{
          obra_id: obraId,
          visit_id: payload.visit_id || null,
          cost_category: payload.cost_category || "Deslocação/Km",
          actual_amount: Number(payload.actual_amount || 0),
          notes: payload.notes || null,
          recorded_by_id: emp.id,
          recorded_at: recordedAt
        }]
      });
      targetTable = "obra_indirect_costs";
      targetRecordId = inserted[0]?.id || null;
      result = { success: true, message: "Custo de visita registado!" };
    } else if (type === "GUIDE_DELIVERY_SIGN") {
      if (!emp) throw new Error("Colaborador não encontrado.");
      const guideId = payload.guide_id;
      const obraId = payload.obra_id;
      const receiverName = String(payload.receiver_name || "Cliente em Obra").trim();
      const receiverRole = String(payload.receiver_role || "").trim() || null;
      if (!guideId) throw new Error("guide_id em falta.");

      let sigDocId = null;
      if (payload.signature_base64) {
        const up = await sb.uploadBase64Image(
          "field-task-photos",
          `signatures/gt-${guideId}.png`,
          payload.signature_base64,
          "guide",
          guideId,
          "assinatura_rececao_guia",
          emp.id
        ).catch(() => null);
        sigDocId = up?.docId || null;
      }

      const nowIso = recordedAt || new Date().toISOString();
      await sb.rest(`transport_guides?id=eq.${encodeURIComponent(guideId)}`, {
        method: "PATCH",
        body: {
          status: "recebido",
          received_by_name: receiverName,
          receiver_role: receiverRole,
          receiver_signature_doc_id: sigDocId,
          received_at: nowIso
        }
      });
      await sb.rest(`stock_movements?guide_id=eq.${encodeURIComponent(guideId)}`, {
        method: "PATCH",
        body: { is_confirmed: true }
      }).catch(() => {});

      if (obraId) {
        const obs = await sb.rest(`obras?id=eq.${encodeURIComponent(obraId)}&select=id,obra_code,project_name,status,proposals(id,total_value)&limit=1`).catch(() => []);
        const ob = obs?.[0];
        if (ob && ["adjudicada", "em_preparacao", "planeada"].includes(ob.status)) {
          await sb.rest(`obras?id=eq.${encodeURIComponent(obraId)}`, {
            method: "PATCH",
            body: { status: "em_execucao", logistics_status: "concluido", actual_start_date: nowIso.slice(0, 10) }
          });

          const totalVal = Number(ob.proposals?.total_value || 0);
          const halfVal = totalVal > 0 ? Number((totalVal * 0.5).toFixed(2)) : 0;
          const invCode = `FAT-50-${String(ob.obra_code || "OB").replace(/^OBRA-|^OBR-/i, "")}`;
          const existingInv = await sb.rest(`invoices?invoice_code=eq.${encodeURIComponent(invCode)}&select=id&limit=1`).catch(() => []);
          if (!existingInv?.length && halfVal > 0) {
            await sb.rest("invoices", {
              method: "POST",
              body: [{
                invoice_code: invCode,
                obra_id: obraId,
                description: `Restantes 50% — Materiais Rececionados em Obra (${ob.project_name})`,
                amount: halfVal,
                issued_at: nowIso.slice(0, 10),
                status: "pendente_toconline",
                created_by_id: emp.id
              }]
            }).catch(() => {});
          }

          await sb.rest("notifications", {
            method: "POST",
            body: [
              {
                recipient_role: "office",
                title: `💰 Emitir Fatura 50% Restantes — ${ob.project_name}`,
                message: `Guia de Transporte assinada em obra por ${receiverName} (recolhida por ${emp.full_name}). Emitir fatura dos restantes 50%${halfVal > 0 ? ` (${halfVal.toFixed(2)} € s/ IVA)` : ""}. Obra em Execução.`,
                action_route: "financeiro"
              },
              {
                recipient_role: "admin",
                title: `✍️ Guia Assinada em Obra — ${ob.project_name}`,
                message: `${receiverName} assinou a receção dos materiais na App Terreno. Obra movida para Em Execução.`,
                action_route: "obras"
              }
            ]
          }).catch(() => {});
        }
      }

      targetTable = "transport_guides";
      targetRecordId = guideId;
      result = { success: true, message: `Receção da Guia assinada por ${receiverName}!` };
    } else {
      return { ok: false, event_id: eventId, error: "UNKNOWN_EVENT_TYPE", message: `Tipo desconhecido: ${type}` };
    }
  } catch (err) {
    result = { success: false, message: err.message };
  }

  const isOk = Boolean(result && result.success !== false);
  await sb.rest("field_sync_events?on_conflict=event_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates",
    body: [{
      event_id: eventId,
      event_type: type,
      employee_id: emp?.id || null,
      client_task_id: payload.client_task_id || null,
      target_table: targetTable,
      target_record_id: targetRecordId,
      recorded_at: recordedAt,
      synced_at: new Date().toISOString(),
      status: isOk ? "ok" : "error",
      result_payload: result
    }]
  }).catch(() => {});

  return { ok: isOk, duplicate: false, event_id: eventId, backend: "supabase", result };
}
