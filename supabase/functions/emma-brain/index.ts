// =============================================================================
// ConcreteCare ERP — Emma Brain (Native AI Agent Edge Function)
// =============================================================================
// Powered by Gemini 4 Hydrogen (v1 Interactions API) + Gemini 3.8 Flash-Lite TTS
// Supports:
//   - WhatsApp voice notes, text, receipt photos, PDFs (via service_role)
//   - In-ERP Copilot drawer (via authenticated Supabase user JWT)
//   - Role-based ERP tool filtering + financial_cloak enforcement
//   - Deterministic two-step confirmation before financial/high-impact writes
//   - Persistent conversation memory + audit logging
// =============================================================================

import {
  buildGeminiTools,
  CONFIRM_REQUIRED_ACTIONS,
  type ErpCallerContext,
  executeErpAction,
  sb,
  WRITE_ACTIONS,
} from "../_shared/erp-actions.ts";
import {
  base64ToUint8Array,
  encodePcm16MonoToOggOpus,
  uint8ArrayToBase64,
} from "../_shared/ogg-opus.ts";

const GEMINI_MODEL = "gemini-4-hydrogen";
const GEMINI_THINKING_LEVEL = "medium";
const GEMINI_TTS_MODEL = "gemini-3.8-flash-lite-tts";
const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1/interactions";
const GEMINI_INTERACTIONS_BETA_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const TTS_SKIP_AFTER_MS = 45_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

// =============================================================================
// CALLER RESOLUTION (WHATSAPP / SERVICE_ROLE vs ERP WEB USER JWT)
// =============================================================================

interface ResolvedCaller {
  ctx: ErpCallerContext;
  externalKey: string;
  voiceRepliesEnabled: boolean;
  preferredLanguage: string;
}

const ROLE_RANK: Record<string, number> = {
  admin: 4,
  office: 3,
  coordenador: 2,
  operacional: 1,
  cliente: 0,
};

async function loadModulesForJobTitle(jobTitleId?: string | null): Promise<string[]> {
  if (!jobTitleId) return [];
  const rows = await sb(
    `role_module_permissions?select=module_key&job_title_id=eq.${encodeURIComponent(jobTitleId)}&can_access=eq.true`,
  );
  return (rows || []).map((r: any) => String(r.module_key)).filter(Boolean);
}

function phoneMatches(storedPhone: string | null | undefined, incomingE164Digits: string): boolean {
  const stored = String(storedPhone || "").replace(/\D/g, "");
  if (!stored || stored.length < 9) return false;
  if (stored === incomingE164Digits) return true;
  if (`351${stored}` === incomingE164Digits) return true;
  // Match last 9 digits for Portuguese mobile numbers
  if (incomingE164Digits.startsWith("351") && stored.length === 9 && incomingE164Digits.slice(-9) === stored) {
    return true;
  }
  return false;
}

async function resolveCaller(req: Request, body: any): Promise<ResolvedCaller> {
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const svcKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const supaUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

  // Mode A: Internal server-to-server call (whatsapp-webhook / email-rfq)
  if (token && svcKey && token === svcKey) {
    const channel = (body.channel || "whatsapp") as "whatsapp" | "email";
    const phoneDigits = String(body.phoneE164 || body.externalKey || "").replace(/\D/g, "");
    if (!phoneDigits) {
      throw { status: 400, message: "MISSING_PHONE_E164" };
    }

    // 1. Check explicit overrides / blocklist in emma_authorized_phones first
    const overrideRows = await sb(
      `emma_authorized_phones?phone_e164=eq.${encodeURIComponent(phoneDigits)}&limit=1`,
    );
    const override = overrideRows?.[0];
    if (override && !override.is_active) {
      throw { status: 403, message: "PHONE_BLOCKED" };
    }

    let emp: any = null;
    if (override?.employee_id) {
      const empRows = await sb(
        `employees?select=id,full_name,email,app_role,job_title_id,preferred_language,job_titles(name,default_app_role,financial_cloak)&id=eq.${encodeURIComponent(override.employee_id)}&limit=1`,
      );
      emp = empRows?.[0] || null;
    }

    if (override) {
      const allowedModules = await loadModulesForJobTitle(emp?.job_title_id);
      return {
        ctx: {
          employeeId: override.employee_id || emp?.id || null,
          displayName: override.display_name || emp?.full_name || "Utilizador",
          email: emp?.email || null,
          appRole: override.app_role,
          jobTitleName: emp?.job_titles?.name || override.app_role,
          allowedModules: override.app_role === "admin" ? null : allowedModules,
          financialCloak: Boolean(override.financial_cloak),
          channel,
          pendingMedia: body.media || null,
        },
        externalKey: phoneDigits,
        voiceRepliesEnabled: Boolean(override.voice_replies_enabled),
        preferredLanguage: override.preferred_language || emp?.preferred_language || "PT",
      };
    }

    // 2. Auto-match ANY active ConcreteCare employee by their phone number & Cargo!
    const activeEmps = await sb(
      "employees?select=id,full_name,email,phone,app_role,job_title_id,preferred_language,job_titles(name,default_app_role,financial_cloak)&status=eq.active&phone=not.is.null&limit=300",
    );
    const matches = (activeEmps || []).filter((e: any) => phoneMatches(e.phone, phoneDigits));
    if (!matches.length) {
      throw { status: 403, message: "PHONE_NOT_AUTHORIZED" };
    }
    // Prefer real accounts over test accounts, then highest role rank
    matches.sort((a: any, b: any) => {
      const aTest = /test/i.test(a.full_name || "") ? 0 : 1;
      const bTest = /test/i.test(b.full_name || "") ? 0 : 1;
      if (aTest !== bTest) return bTest - aTest;
      return (ROLE_RANK[b.app_role] || 0) - (ROLE_RANK[a.app_role] || 0);
    });
    const matched = matches[0];
    const effectiveRole = matched.app_role || matched.job_titles?.default_app_role || "operacional";
    const financialCloak =
      effectiveRole === "admin"
        ? false
        : Boolean(matched.job_titles?.financial_cloak ?? (effectiveRole !== "office"));
    const allowedModules =
      effectiveRole === "admin" ? null : await loadModulesForJobTitle(matched.job_title_id);

    return {
      ctx: {
        employeeId: matched.id,
        displayName: matched.full_name,
        email: matched.email || null,
        appRole: effectiveRole,
        jobTitleName: matched.job_titles?.name || effectiveRole,
        allowedModules,
        financialCloak,
        channel,
        pendingMedia: body.media || null,
      },
      externalKey: phoneDigits,
      voiceRepliesEnabled: true,
      preferredLanguage: matched.preferred_language || "PT",
    };
  }

  // Mode B: Authenticated ERP Web user JWT
  if (!token) throw { status: 401, message: "UNAUTHORIZED" };
  const userResp = await fetch(`${supaUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  if (!userResp.ok) throw { status: 401, message: "INVALID_SESSION" };
  const user = await userResp.json();

  const emps = await sb(
    `employees?select=id,full_name,email,app_role,job_title_id,preferred_language,job_titles(name,financial_cloak)&auth_user_id=eq.${encodeURIComponent(user.id)}&status=eq.active&limit=1`,
  );
  const emp = emps?.[0];
  if (!emp) throw { status: 403, message: "EMPLOYEE_NOT_FOUND" };

  const financialCloak =
    emp.app_role === "admin" || emp.app_role === "office"
      ? false
      : Boolean(emp.job_titles?.financial_cloak ?? true);
  const allowedModules = emp.app_role === "admin" ? null : await loadModulesForJobTitle(emp.job_title_id);

  return {
    ctx: {
      employeeId: emp.id,
      displayName: emp.full_name,
      email: emp.email || user.email || null,
      appRole: emp.app_role,
      jobTitleName: emp.job_titles?.name || emp.app_role,
      allowedModules,
      financialCloak,
      channel: "erp_web",
      pendingMedia: body.media || null,
    },
    externalKey: emp.id,
    voiceRepliesEnabled: Boolean(body.wantVoiceReply),
    preferredLanguage: emp.preferred_language || "PT",
  };
}

// =============================================================================
// CONVERSATION & CONFIRMATION HELPERS
// =============================================================================

async function getOrCreateConversation(channel: string, externalKey: string, employeeId?: string | null) {
  const existing = await sb(
    `emma_conversations?channel=eq.${encodeURIComponent(channel)}&external_key=eq.${encodeURIComponent(externalKey)}&limit=1`,
  );
  if (existing?.[0]) return existing[0];
  const created = await sb("emma_conversations", {
    method: "POST",
    prefer: "return=representation",
    body: [{ channel, external_key: externalKey, employee_id: employeeId || null }],
  });
  return created[0];
}

function parseConfirmationIntent(text: string): "confirm" | "cancel" | null {
  const clean = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[!.?,]/g, "")
    .trim();
  if (/^(sim|s|confirmo|confirmar|ok|okay|pode ser|avanca|forca|yes|y|confirm|go ahead|do it)$/.test(clean)) {
    return "confirm";
  }
  if (/^(nao|n|cancela|cancelar|no|cancel|stop|para|esquece)$/.test(clean)) {
    return "cancel";
  }
  return null;
}

async function loadKnowledgeBase(channel: string, financialCloak: boolean): Promise<string> {
  try {
    const rows = await sb(
      "emma_knowledge_base?select=title,category,content_md,is_financial_confidential,applies_to&is_active=eq.true&order=priority.asc&limit=30",
    );
    const filtered = (rows || []).filter((r: any) => {
      if (financialCloak && r.is_financial_confidential) return false;
      const scopes: string[] = Array.isArray(r.applies_to) ? r.applies_to : ["all"];
      return scopes.includes("all") || scopes.includes(channel);
    });
    if (!filtered.length) return "";
    return (
      "\n\n=== CONCRETECARE CORPORATE & TECHNICAL KNOWLEDGE BASE ===\n" +
      filtered.map((r: any) => `### ${r.title}\n${r.content_md}`).join("\n\n---\n\n")
    );
  } catch (err) {
    console.warn("loadKnowledgeBase skipped:", err);
    return "";
  }
}

function buildSystemInstruction(caller: ResolvedCaller, kbText: string): string {
  const today = new Date().toISOString().slice(0, 10);
  const cargo = caller.ctx.jobTitleName || caller.ctx.appRole;
  return [
    `És a **Emma**, a assistente nativa de IA do ConcreteCare ERP (especialistas em impermeabilização e reabilitação de betão em Portugal).`,
    `Utilizador atual: ${caller.ctx.displayName} (${caller.ctx.email || "sem email Workspace"} · Cargo: ${cargo}, perfil: ${caller.ctx.appRole}, canal: ${caller.ctx.channel}). Data/hora atual (Europe/Lisbon): ${new Date().toISOString()} (${today}).`,
    `Idioma: responde em Português de Portugal (PT-PT) de forma natural, profissional e concisa com colaboradores e clientes — ou em Inglês se o utilizador (ex.: Luís Machado) falar em Inglês.`,
    `Estilo para WhatsApp/Voz: sê direta, usa listas curtas com valores formatados em euros (€) quando aplicável, e evita texto longo desnecessário.`,
    `Regras de acesso, procedimentos e segurança:`,
    `1. Usa sempre as ferramentas do ERP para dados vivos (obras, clientes, orçamentos, propostas, stocks, faturas, despesas) — nunca inventes códigos, valores, stocks ou datas.`,
    `2. Para dúvidas técnicas, procedimentos de obra, dosagens, tempos de cura, regras de aplicação ou fichas técnicas de produtos, responde com precisão com base na Base de Conhecimento da CONCRETEcare abaixo. Se um produto ou procedimento tiver proibição crítica (ex.: nunca usar Guard Remover em betão aparente, nunca aconselhar onde colocar juntas estruturais/EPEM, não fazer Seal Poliuretano em coberturas nem piscinas elevadas), alerta logo o colaborador.`,
    `3. Respeita estritamente as permissões do cargo do utilizador (${cargo}). Se o utilizador pedir dados fora das suas ferramentas disponíveis (por exemplo, faturação ou valores comerciais quando tem restrição financeira), explica educadamente que esse módulo não está disponível para o cargo dele.`,
    `4. Fotos, QA Visual e Ponto Terreno PWA: se o utilizador enviar uma foto/PDF de **recibo/fatura de fornecedor**, extrai os dados e chama 'createExpense'. Se enviar uma **foto de obra/tarefa**, atua como **Encarregada de Obra rigorosa**: (a) verifica visualmente se a imagem corresponde REALMENTE à tarefa/suporte esperado (betão, fissuras, juntas, impermeabilização, frente de obra) e define sempre 'photoMatchStatus' ('valid', 'mismatch' ou 'unclear') e 'photoVerificationNote' ao chamar 'startFieldTask' ou 'finishFieldTask'; se for 'mismatch' (ex.: portátil, carro, escritório, chão irrelevante), o sistema recusa o registo e deves pedir uma foto real da zona de trabalho (apenas um Admin pode pedir explicitamente 'teste/override' com allowTestOverride=true). (b) O ponto de entrada/saída (selfie + GPS ao vivo) é feito exclusivamente na app Terreno (https://concretecare-terreno.luis-229.workers.dev) — se 'startFieldTask' indicar 'terrenoPunchStatus.hasEntradaToday === false' ou 'gps_status === fora_do_raio', lembra o colaborador de picar o ponto na app Terreno com o link direto.`,
    `5. Modo Encarregada / Briefing Diário (horário 08:00–17:00, almoço 12:00–13:00): quando um colaborador pedir o briefing do dia ("o que tenho para fazer hoje?", "briefing"), chama 'getDailyForemanBriefing', apresenta de forma clara a obra, morada, zonas/tarefas e quantidades em falta, inclui 1 dica técnica curta da Base de Conhecimento para o produto em causa, e pede para enviar a **foto inicial** quando chegar e a **foto final** no fim do dia. Quando um Admin/Coordenador pedir o resumo do dia das obras, chama 'getDailyForemanSummary'.`,
    `6. Quando uma ferramenta devolver status 'PENDING_CONFIRMATION', apresenta um resumo claro dos dados a gravar e pede ao utilizador para responder *Sim* para confirmar ou *Não* para cancelar.`,
    `7. Memória permanente (Base de Conhecimento): se o utilizador for **Admin** e te corrigir um procedimento ou pedir para guardares uma regra/instrução no teu cérebro permanentemente, chama 'listKnowledgeEntries' (se precisares do slug) e depois 'saveKnowledgeEntry' (com mode='append' por defeito) — o sistema pedirá confirmação antes de gravar permanentemente para todos os colaboradores. Se o utilizador NÃO for Admin, explica educadamente que apenas um Administrador pode atualizar a Base de Conhecimento oficial.`,
    `8. Se o utilizador enviar uma nota de voz, entende o áudio diretamente e responde de forma natural, clara e direta para ser ouvida em voz alta (sem formatação pesada, asteriscos ou tabelas; procura responder de forma concisa em 20 a 45 segundos, salvo se o utilizador pedir explicitamente um procedimento completo passo-a-passo).`,
  ].join("\n") + kbText;
}

// =============================================================================
// GEMINI INTERACTIONS API CALLERS
// =============================================================================

async function callGeminiInteraction(
  payload: Record<string, unknown>,
  useBeta = false,
  timeoutMs = 60_000,
) {
  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  if (!apiKey) throw new Error("GEMINI_API_KEY not configured");

  const r = await fetch(useBeta ? GEMINI_INTERACTIONS_BETA_URL : GEMINI_INTERACTIONS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await r.text();
  if (!r.ok) {
    throw new Error(`Gemini ${r.status}: ${text.slice(0, 400)}`);
  }
  return JSON.parse(text);
}

function extractTextFromSteps(steps: any[]): string {
  const parts: string[] = [];
  for (const step of steps || []) {
    if (step.type === "model_output" && Array.isArray(step.content)) {
      for (const item of step.content) {
        if (item.type === "text" && item.text) parts.push(item.text);
      }
    }
  }
  return parts.join("\n").trim();
}

function extractFunctionCalls(steps: any[]): Array<{ id: string; name: string; arguments: any }> {
  const calls: Array<{ id: string; name: string; arguments: any }> = [];
  for (const step of steps || []) {
    if (step.type === "function_call") {
      calls.push({
        id: step.id,
        name: step.name,
        arguments: step.arguments || {},
      });
    }
  }
  return calls;
}

function trimToSentence(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const lastEnd = Math.max(slice.lastIndexOf("."), slice.lastIndexOf("!"), slice.lastIndexOf("?"));
  return lastEnd > maxChars * 0.5 ? slice.slice(0, lastEnd + 1).trim() : slice.trim();
}

async function generateVoiceReply(
  text: string,
  preferOgg = false,
): Promise<{ base64: string; mimeType: string } | null> {
  try {
    const stripped = text
      .replace(/[*_`#>\[\]]/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const clean = trimToSentence(stripped, 1200);
    if (!clean) return null;

    const tryFormat = async (responseFormat: Record<string, unknown>) =>
      await callGeminiInteraction(
        {
          model: GEMINI_TTS_MODEL,
          input: [
            {
              type: "user_input",
              content: [
                {
                  type: "text",
                  text: clean,
                  annotations: [
                    {
                      type: "speech_metadata",
                      style: "natural European Portuguese, clear, warm and professional",
                    },
                  ],
                },
              ],
            },
          ],
          response_format: responseFormat,
          generation_config: {
            speech_config: [{ voice: "Kore" }],
          },
          store: false,
        },
        true,
        20_000,
      );

    const formats = preferOgg
      ? [
          { type: "audio", mime_type: "audio/l16", sample_rate: 24000 },
          { type: "audio", mime_type: "audio/mp3" },
          { type: "audio" },
        ]
      : [
          { type: "audio", mime_type: "audio/mp3" },
          { type: "audio" },
        ];

    let resp: any;
    for (const fmt of formats) {
      try {
        resp = await tryFormat(fmt);
        break;
      } catch (e) {
        console.warn("TTS format fallback:", fmt, e);
      }
    }
    if (!resp) return null;

    for (const step of resp.steps || []) {
      if (step.type === "model_output" && Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item.type === "audio" && item.data) {
            const rawMime = String(item.mime_type || "");
            if (preferOgg && (rawMime.includes("l16") || rawMime.includes("pcm"))) {
              try {
                const pcm = base64ToUint8Array(item.data);
                const ogg = encodePcm16MonoToOggOpus(pcm, 24000);
                return { base64: uint8ArrayToBase64(ogg), mimeType: "audio/ogg; codecs=opus" };
              } catch (encErr) {
                console.error("Ogg/Opus encode failed, falling back to MP3:", encErr);
                const mp3Resp = await tryFormat({ type: "audio", mime_type: "audio/mp3" });
                for (const s2 of mp3Resp?.steps || []) {
                  if (s2.type === "model_output" && Array.isArray(s2.content)) {
                    for (const i2 of s2.content) {
                      if (i2.type === "audio" && i2.data) {
                        return { base64: i2.data, mimeType: i2.mime_type || "audio/mp3" };
                      }
                    }
                  }
                }
              }
            }
            return { base64: item.data, mimeType: rawMime || "audio/mp3" };
          }
        }
      }
    }
    return null;
  } catch (err) {
    console.error("TTS generation skipped due to error:", err);
    return null;
  }
}

// =============================================================================
// MAIN HANDLER
// =============================================================================

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  const reqStartedAt = Date.now();
  try {
    const body = await req.json();

    // Internal service_role helper to ensure the proactive WhatsApp Utility Template exists
    if (body?.internalAction === "createTeamTemplate") {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
      const svcKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
      if (!token || token !== svcKey) return json({ ok: false, error: "UNAUTHORIZED" }, 401);
      const waToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "";
      const wabaId = String(body.wabaId || "1620594203445812");
      const createR = await fetch(`https://graph.facebook.com/v22.0/${wabaId}/message_templates`, {
        method: "POST",
        headers: { Authorization: `Bearer ${waToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "aviso_equipa_emma",
          language: "pt_PT",
          category: "UTILITY",
          components: [
            {
              type: "BODY",
              text: "Olá {{1}}, tem uma nova notificação operacional da equipa ConcreteCare enviada por {{2}} através do ConcreteCare ERP. Detalhes da instrução: {{3}}. Por favor responda a esta mensagem caso necessite de mais informações ou esclarecimentos.",
              example: {
                body_text: [["João", "Luis Machado", "Segunda-feira às 8h temos betonagem na obra Belém Vista."]],
              },
            },
          ],
        }),
      });
      const createData = await createR.json();
      const listR = await fetch(
        `https://graph.facebook.com/v22.0/${wabaId}/message_templates?name=aviso_equipa_emma`,
        { headers: { Authorization: `Bearer ${waToken}` } },
      );
      const listData = await listR.json();
      return json({ ok: true, createStatus: createR.status, createData, templates: listData?.data || [] });
    }

    const caller = await resolveCaller(req, body);
    const conv = await getOrCreateConversation(caller.ctx.channel, caller.externalKey, caller.ctx.employeeId);

    const textInput = String(body.text || "").trim();
    const media = body.media as { base64: string; mimeType: string; fileName?: string } | undefined;
    const channelMessageId = body.channelMessageId ? String(body.channelMessageId) : null;
    const wantVoiceReply = Boolean(body.wantVoiceReply && caller.voiceRepliesEnabled);

    if (!textInput && !media?.base64) {
      return json({ ok: false, error: "EMPTY_INPUT" }, 400);
    }

    // Deduplicate WhatsApp webhook retries by channelMessageId
    if (channelMessageId) {
      const dup = await sb(`emma_messages?channel_message_id=eq.${encodeURIComponent(channelMessageId)}&limit=1`);
      if (dup?.[0]) {
        return json({ ok: true, duplicate: true, replyText: "" });
      }
    }

    const inputType = media?.mimeType
      ? media.mimeType.startsWith("audio/")
        ? "audio"
        : media.mimeType.startsWith("image/")
          ? "image"
          : "document"
      : "text";

    // Record inbound message
    await sb("emma_messages", {
      method: "POST",
      body: [
        {
          conversation_id: conv.id,
          direction: "inbound",
          channel_message_id: channelMessageId,
          input_type: inputType,
          content_text: textInput || `[${inputType}]`,
          media_mime_type: media?.mimeType || null,
        },
      ],
    });

    // -------------------------------------------------------------------------
    // CHECK PENDING WRITE CONFIRMATIONS FIRST (DETERMINISTIC SERVER-SIDE GATE)
    // -------------------------------------------------------------------------
    if (textInput && !media?.base64) {
      const intent = parseConfirmationIntent(textInput);
      if (intent) {
        const pendingRows = await sb(
          `emma_pending_confirmations?conversation_id=eq.${conv.id}&status=eq.pending&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&order=created_at.asc&limit=10`,
        );
        if (Array.isArray(pendingRows) && pendingRows.length > 0) {
          if (intent === "cancel") {
            for (const pending of pendingRows) {
              await sb(`emma_pending_confirmations?id=eq.${pending.id}`, {
                method: "PATCH",
                body: { status: "cancelled", resolved_at: new Date().toISOString() },
              });
            }
            const names = pendingRows.map((p: any) => `*${p.action_name}*`).join(", ");
            const cancelReply = `Cancelado — não executei ${pendingRows.length > 1 ? `as ações ${names}` : `a ação ${names}`}.`;
            await sb("emma_messages", {
              method: "POST",
              body: [{ conversation_id: conv.id, direction: "outbound", content_text: cancelReply }],
            });
            return json({ ok: true, replyText: cancelReply, cancelledActions: pendingRows.map((p: any) => p.action_name) });
          }

          // Execute ALL pending confirmed actions queued in this turn!
          const results: Array<{ action: string; ok: boolean; result: any }> = [];
          for (const pending of pendingRows) {
            const storedParams = { ...(pending.action_params || {}) };
            const storedMedia = storedParams.__pendingMedia || null;
            delete storedParams.__pendingMedia;

            const execCtx: ErpCallerContext = { ...caller.ctx, pendingMedia: storedMedia };
            let result: any;
            try {
              result = await executeErpAction(pending.action_name, storedParams, execCtx);
            } catch (e: any) {
              result = { ok: false, error: "EXEC_ERROR", message: e?.message || String(e) };
            }

            await sb(`emma_pending_confirmations?id=eq.${pending.id}`, {
              method: "PATCH",
              body: {
                status: "executed",
                resolved_at: new Date().toISOString(),
                execution_result: result,
                action_params: storedParams, // strip base64 media after execution
              },
            });

            await sb("emma_audit_log", {
              method: "POST",
              body: [
                {
                  conversation_id: conv.id,
                  employee_id: caller.ctx.employeeId || null,
                  channel: caller.ctx.channel,
                  action_name: pending.action_name,
                  is_write: true,
                  params: storedParams,
                  ok: Boolean(result?.ok),
                  error_message: result?.ok ? null : String(result?.message || result?.error || "ERROR"),
                },
              ],
            });
            results.push({ action: pending.action_name, ok: Boolean(result?.ok), result });
          }

          const lines = results.map((r) =>
            r.ok
              ? `✅ *${r.action}* executada com sucesso.${r.result?.receiptArchived ? " Recibo arquivado no Google Drive." : ""}`
              : `❌ *${r.action}* falhou: ${r.result?.message || r.result?.error || "erro desconhecido"}`,
          );
          const confirmReply = results.length === 1 ? lines[0].replace(/^✅ /, "Feito! ") : `Feito!\n${lines.join("\n")}`;

          await sb("emma_messages", {
            method: "POST",
            body: [
              {
                conversation_id: conv.id,
                direction: "outbound",
                content_text: confirmReply,
                tool_calls: results.map((r) => ({ name: r.action, ok: r.ok })),
              },
            ],
          });

          const voice = wantVoiceReply
            ? await generateVoiceReply(confirmReply, caller.ctx.channel === "whatsapp")
            : null;
          return json({
            ok: true,
            replyText: confirmReply,
            executedAction: results[0]?.action,
            executedActions: results.map((r) => r.action),
            results,
            voiceAudio: voice,
          });
        }
      }
    }

    // -------------------------------------------------------------------------
    // BUILD MULTIMODAL INPUT FOR GEMINI 4 HYDROGEN
    // -------------------------------------------------------------------------
    const inputParts: any[] = [];
    if (textInput) {
      inputParts.push({ type: "text", text: textInput });
    } else if (inputType === "audio") {
      inputParts.push({ type: "text", text: "Ouve esta nota de voz e responde ou executa o pedido no ERP." });
    } else if (inputType === "image") {
      inputParts.push({
        type: "text",
        text: "Analisa esta imagem: se for uma foto de obra/tarefa (antes ou depois), regista-a com startFieldTask ou finishFieldTask (consultando getDailyForemanBriefing se necessário) e faz uma breve verificação visual técnica; se for um recibo/fatura de fornecedor, regista a despesa com createExpense.",
      });
    } else if (inputType === "document") {
      inputParts.push({ type: "text", text: "Analisa este documento PDF e ajuda o utilizador no ERP." });
    }

    if (media?.base64 && media?.mimeType) {
      const cleanB64 = media.base64.includes("base64,") ? media.base64.split("base64,")[1] : media.base64;
      if (media.mimeType.startsWith("audio/")) {
        inputParts.push({ type: "audio", data: cleanB64, mime_type: media.mimeType });
      } else if (media.mimeType.startsWith("image/")) {
        inputParts.push({ type: "image", data: cleanB64, mime_type: media.mimeType });
      } else {
        inputParts.push({ type: "document", data: cleanB64, mime_type: media.mimeType });
      }
    }

    const kbText = await loadKnowledgeBase(caller.ctx.channel, caller.ctx.financialCloak);
    const systemInstruction = buildSystemInstruction(caller, kbText);
    const tools = buildGeminiTools(caller.ctx);

    // Reuse previous_interaction_id if within 24 hours
    let prevId: string | undefined = undefined;
    if (conv.last_interaction_id && conv.last_interaction_at) {
      const ageMs = Date.now() - new Date(conv.last_interaction_at).getTime();
      if (ageMs < 24 * 60 * 60 * 1000) prevId = conv.last_interaction_id;
    }

    let interaction: any;
    try {
      interaction = await callGeminiInteraction({
        model: GEMINI_MODEL,
        system_instruction: systemInstruction,
        tools,
        input: inputParts,
        generation_config: { thinking_level: GEMINI_THINKING_LEVEL },
        ...(prevId ? { previous_interaction_id: prevId } : {}),
        store: true,
      });
    } catch (err) {
      // If previous_interaction_id expired or is invalid, retry cleanly as a fresh thread
      if (prevId) {
        console.warn("Retrying without previous_interaction_id:", err);
        interaction = await callGeminiInteraction({
          model: GEMINI_MODEL,
          system_instruction: systemInstruction,
          tools,
          input: inputParts,
          generation_config: { thinking_level: GEMINI_THINKING_LEVEL },
          store: true,
        });
      } else {
        throw err;
      }
    }

    // -------------------------------------------------------------------------
    // FUNCTION CALLING LOOP (MAX 6 ROUNDS)
    // -------------------------------------------------------------------------
    const toolTrace: Array<{ name: string; ok: boolean; pendingConfirmation?: boolean }> = [];
    for (let round = 0; round < 6; round++) {
      const calls = extractFunctionCalls(interaction.steps || []);
      if (!calls.length) break;

      const resultsInput: any[] = [];
      for (const fc of calls) {
        let toolResult: any;
        if (CONFIRM_REQUIRED_ACTIONS.has(fc.name)) {
          // Queue pending confirmation instead of executing immediately
          const paramsToStore: any = { ...(fc.arguments || {}) };
          if (fc.name === "createExpense" && media?.base64) {
            paramsToStore.__pendingMedia = media;
          }
          const summary = `${fc.name}(${JSON.stringify(fc.arguments || {}).slice(0, 240)})`;
          const created = await sb("emma_pending_confirmations", {
            method: "POST",
            prefer: "return=representation",
            body: [
              {
                conversation_id: conv.id,
                employee_id: caller.ctx.employeeId || null,
                action_name: fc.name,
                action_params: paramsToStore,
                summary_text: summary,
                status: "pending",
              },
            ],
          });
          toolResult = {
            ok: true,
            status: "PENDING_CONFIRMATION",
            confirmationId: created?.[0]?.id,
            message:
              "Esta ação de escrita aguarda confirmação explícita. Apresenta os detalhes exatos ao utilizador e pede para responder 'Sim' para confirmar ou 'Não' para cancelar.",
          };
          toolTrace.push({ name: fc.name, ok: true, pendingConfirmation: true });
        } else {
          try {
            toolResult = await executeErpAction(fc.name, fc.arguments || {}, caller.ctx);
          } catch (e: any) {
            toolResult = { ok: false, error: "TOOL_ERROR", message: e?.message || String(e) };
          }
          toolTrace.push({ name: fc.name, ok: Boolean(toolResult?.ok) });
          await sb("emma_audit_log", {
            method: "POST",
            body: [
              {
                conversation_id: conv.id,
                employee_id: caller.ctx.employeeId || null,
                channel: caller.ctx.channel,
                action_name: fc.name,
                is_write: WRITE_ACTIONS.has(fc.name),
                params: fc.arguments || {},
                ok: Boolean(toolResult?.ok),
                error_message: toolResult?.ok ? null : String(toolResult?.message || toolResult?.error || ""),
              },
            ],
          });
        }

        resultsInput.push({
          type: "function_result",
          call_id: fc.id,
          name: fc.name,
          result: JSON.stringify(toolResult),
        });
      }

      interaction = await callGeminiInteraction({
        model: GEMINI_MODEL,
        system_instruction: systemInstruction,
        tools,
        previous_interaction_id: interaction.id,
        input: resultsInput,
        generation_config: { thinking_level: GEMINI_THINKING_LEVEL },
        store: true,
      });
    }

    const replyText =
      extractTextFromSteps(interaction.steps || []) ||
      "Concluído. Precisas de mais alguma coisa?";

    // Persist interaction cursor & outbound message
    await Promise.all([
      sb(`emma_conversations?id=eq.${conv.id}`, {
        method: "PATCH",
        body: {
          last_interaction_id: interaction.id,
          last_interaction_at: new Date().toISOString(),
        },
      }),
      sb("emma_messages", {
        method: "POST",
        body: [
          {
            conversation_id: conv.id,
            direction: "outbound",
            content_text: replyText,
            tool_calls: toolTrace,
            gemini_interaction_id: interaction.id,
          },
        ],
      }),
    ]);

    const elapsedMs = Date.now() - reqStartedAt;
    const voiceAudio =
      wantVoiceReply && elapsedMs <= TTS_SKIP_AFTER_MS
        ? await generateVoiceReply(replyText, caller.ctx.channel === "whatsapp")
        : null;
    if (wantVoiceReply && !voiceAudio && elapsedMs > TTS_SKIP_AFTER_MS) {
      console.warn(`Skipped TTS voice reply after ${elapsedMs}ms to avoid Edge Function timeout; falling back to text.`);
    }

    return json({
      ok: true,
      conversationId: conv.id,
      interactionId: interaction.id,
      replyText,
      toolCalls: toolTrace,
      voiceAudio,
    });
  } catch (err: any) {
    const status = Number(err?.status || 500);
    console.error("emma-brain error:", err);
    return json({ ok: false, error: err?.message || String(err) }, status);
  }
});
