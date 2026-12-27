// =============================================================================
// ConcreteCare ERP — Phase 4: In-ERP Emma Copilot Drawer (Voice + Text + Files)
// =============================================================================
import { SUPABASE_URL } from "./config.js";

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatEmmaText(raw) {
  const safe = escHtml(raw);
  return safe
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<strong>$2</strong>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\n/g, "<br>");
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      resolve(res.includes("base64,") ? res.split("base64,")[1] : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function initEmmaCopilot(supabase, state) {
  if (document.getElementById("emma-fab")) return;

  // Inject Floating Action Button + Slide-Over Drawer
  const host = document.createElement("div");
  host.id = "emma-copilot-root";
  host.hidden = true;
  host.innerHTML = `
    <button type="button" id="emma-fab" class="emma-fab" aria-label="Abrir Emma Copilot" title="Emma — Assistente IA">
      <img src="./emma-avatar.jpg" alt="Emma" class="emma-fab-img">
      <span class="emma-fab-dot" aria-hidden="true"></span>
    </button>

    <aside id="emma-drawer" class="emma-drawer" aria-label="Emma Copilot" hidden>
      <header class="emma-head">
        <div class="emma-head-left">
          <img src="./emma-avatar.jpg" alt="Emma" class="emma-head-avatar">
          <div>
            <div class="emma-head-title">Emma</div>
            <div class="emma-head-sub" id="emma-status-sub">ConcreteCare AI · Pronta</div>
          </div>
        </div>
        <div class="emma-head-actions">
          <button type="button" id="emma-btn-voice-mode" class="emma-icon-btn" title="Resposta por voz (ativo ao usar microfone)" aria-pressed="false">
            <span class="material-symbols-outlined">volume_off</span>
          </button>
          <button type="button" id="emma-btn-close" class="emma-icon-btn" aria-label="Fechar Emma">
            <span class="material-symbols-outlined">close</span>
          </button>
        </div>
      </header>

      <div id="emma-messages" class="emma-messages" role="log" aria-live="polite">
        <div class="emma-welcome" id="emma-welcome">
          <img src="./emma-avatar.jpg" alt="Emma" class="emma-welcome-avatar">
          <h3>Olá! Sou a Emma.</h3>
          <p>Pergunta-me sobre obras, stocks, orçamentos, propostas, despesas ou dúvidas técnicas de aplicação.</p>
          <div class="emma-chips">
            <button type="button" class="emma-chip" data-emma-q="Dá-me um resumo rápido do ERP hoje.">Resumo do ERP</button>
            <button type="button" class="emma-chip" data-emma-q="Quais são as obras em execução hoje?">Obras em execução</button>
            <button type="button" class="emma-chip" data-emma-q="Que ferramentas temos atualmente em obra?">Ferramentas em obra</button>
            <button type="button" class="emma-chip" data-emma-q="Qual a proporção de água e espessura máxima do Krystaline M60?">Ficha M60</button>
          </div>
        </div>
      </div>

      <div id="emma-attach-bar" class="emma-attach-bar" hidden>
        <span id="emma-attach-name"></span>
        <button type="button" id="emma-attach-clear" aria-label="Remover anexo">✕</button>
      </div>

      <form id="emma-composer" class="emma-composer">
        <input type="file" id="emma-file-input" accept="image/*,application/pdf" hidden>
        <button type="button" id="emma-btn-attach" class="emma-tool-btn" title="Anexar recibo (foto ou PDF)">
          <span class="material-symbols-outlined">attach_file</span>
        </button>
        <textarea id="emma-input" class="emma-input" rows="1" placeholder="Escreve ou usa o microfone..."></textarea>
        <button type="button" id="emma-btn-mic" class="emma-tool-btn" title="Gravar nota de voz">
          <span class="material-symbols-outlined">mic</span>
        </button>
        <button type="submit" id="emma-btn-send" class="emma-send-btn" title="Enviar">
          <span class="material-symbols-outlined">send</span>
        </button>
      </form>
    </aside>
  `;
  document.body.appendChild(host);

  const fab = document.getElementById("emma-fab");
  const drawer = document.getElementById("emma-drawer");
  const msgsEl = document.getElementById("emma-messages");
  const welcomeEl = document.getElementById("emma-welcome");
  const statusSub = document.getElementById("emma-status-sub");
  const inputEl = document.getElementById("emma-input");
  const formEl = document.getElementById("emma-composer");
  const btnClose = document.getElementById("emma-btn-close");
  const btnVoiceMode = document.getElementById("emma-btn-voice-mode");
  const btnAttach = document.getElementById("emma-btn-attach");
  const fileInput = document.getElementById("emma-file-input");
  const attachBar = document.getElementById("emma-attach-bar");
  const attachName = document.getElementById("emma-attach-name");
  const attachClear = document.getElementById("emma-attach-clear");
  const btnMic = document.getElementById("emma-btn-mic");
  const btnSend = document.getElementById("emma-btn-send");

  let busy = false;
  let alwaysVoice = false;
  let pendingFile = null; // { base64, mimeType, fileName }
  let historyLoaded = false;
  let mediaRecorder = null;
  let recChunks = [];
  let recTimer = null;
  let recSeconds = 0;

  function setStatus(txt) {
    statusSub.textContent = txt;
  }

  function scrollToBottom() {
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  function appendBubble({ direction, text, toolCalls = [], voiceAudio = null, autoPlay = false, mediaLabel = null }) {
    if (welcomeEl) welcomeEl.hidden = true;
    const wrap = document.createElement("div");
    wrap.className = `emma-msg ${direction === "inbound" ? "user" : "bot"}`;

    const bubble = document.createElement("div");
    bubble.className = "emma-bubble";

    if (mediaLabel) {
      const tag = document.createElement("div");
      tag.className = "emma-media-tag";
      tag.textContent = mediaLabel;
      bubble.appendChild(tag);
    }

    if (text) {
      const body = document.createElement("div");
      body.className = "emma-bubble-text";
      body.innerHTML = formatEmmaText(text);
      bubble.appendChild(body);
    }

    if (Array.isArray(toolCalls) && toolCalls.length) {
      const badges = document.createElement("div");
      badges.className = "emma-tool-badges";
      for (const tc of toolCalls) {
        const b = document.createElement("span");
        b.className = `emma-tool-badge ${tc.pendingConfirmation ? "warn" : tc.ok ? "ok" : "err"}`;
        b.textContent = tc.pendingConfirmation ? `⏳ ${tc.name}` : `✓ ${tc.name}`;
        badges.appendChild(b);
      }
      bubble.appendChild(badges);

      if (toolCalls.some((t) => t.pendingConfirmation)) {
        const confirmRow = document.createElement("div");
        confirmRow.className = "emma-confirm-row";
        confirmRow.innerHTML = `
          <button type="button" class="emma-confirm-yes">✓ Sim, confirmar</button>
          <button type="button" class="emma-confirm-no">✕ Cancelar</button>
        `;
        confirmRow.querySelector(".emma-confirm-yes").addEventListener("click", () => {
          confirmRow.remove();
          sendToEmma({ text: "Sim", wantVoiceReply: alwaysVoice });
        });
        confirmRow.querySelector(".emma-confirm-no").addEventListener("click", () => {
          confirmRow.remove();
          sendToEmma({ text: "Não", wantVoiceReply: false });
        });
        bubble.appendChild(confirmRow);
      }
    }

    if (voiceAudio?.base64) {
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.className = "emma-audio-player";
      const mime = (voiceAudio.mimeType || "audio/mpeg").split(";")[0];
      audio.src = `data:${mime};base64,${voiceAudio.base64}`;
      bubble.appendChild(audio);
      if (autoPlay) {
        audio.play().catch(() => {});
      }
    }

    wrap.appendChild(bubble);
    msgsEl.appendChild(wrap);
    scrollToBottom();
    return wrap;
  }

  async function loadRecentHistory() {
    if (historyLoaded) return;
    historyLoaded = true;
    try {
      const { data: convs } = await supabase
        .from("emma_conversations")
        .select("id")
        .eq("channel", "erp_web")
        .limit(1);
      const convId = convs?.[0]?.id;
      if (!convId) return;
      const { data: rows } = await supabase
        .from("emma_messages")
        .select("direction,content_text,input_type,tool_calls,created_at")
        .eq("conversation_id", convId)
        .order("created_at", { ascending: false })
        .limit(16);
      if (!rows?.length) return;
      for (const m of rows.reverse()) {
        appendBubble({
          direction: m.direction,
          text: m.content_text,
          toolCalls: [],
        });
      }
    } catch (err) {
      console.warn("Emma history load skipped:", err);
    }
  }

  async function sendToEmma({ text = "", media = null, wantVoiceReply = false, mediaLabel = null }) {
    if (busy) return;
    const cleanText = String(text || "").trim();
    if (!cleanText && !media) return;

    busy = true;
    btnSend.disabled = true;
    btnMic.disabled = true;
    setStatus("A pensar...");

    appendBubble({
      direction: "inbound",
      text: cleanText || (media?.mimeType?.startsWith("audio/") ? "🎤 Nota de voz" : ""),
      mediaLabel,
    });

    const typing = document.createElement("div");
    typing.className = "emma-msg bot emma-typing";
    typing.innerHTML = `<div class="emma-bubble"><span></span><span></span><span></span></div>`;
    msgsEl.appendChild(typing);
    scrollToBottom();

    try {
      const { data: sessData } = await supabase.auth.getSession();
      const accessToken = sessData?.session?.access_token;
      if (!accessToken) throw new Error("Sessão expirada. Inicia sessão novamente.");

      const resp = await fetch(`${SUPABASE_URL}/functions/v1/emma-brain`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: cleanText,
          media: media || undefined,
          wantVoiceReply: Boolean(wantVoiceReply),
        }),
      });
      const data = await resp.json();
      typing.remove();

      if (!resp.ok || !data?.ok) {
        appendBubble({
          direction: "outbound",
          text: `Desculpa, ocorreu um erro: ${data?.error || resp.status}`,
        });
      } else {
        appendBubble({
          direction: "outbound",
          text: data.replyText,
          toolCalls: data.toolCalls || [],
          voiceAudio: data.voiceAudio || null,
          autoPlay: Boolean(wantVoiceReply && data.voiceAudio?.base64),
        });
        if (data.executedAction && typeof state?.refreshAll === "function") {
          state.refreshAll().catch(() => {});
        }
      }
    } catch (err) {
      typing.remove();
      appendBubble({
        direction: "outbound",
        text: `Erro de ligação à Emma: ${err?.message || err}`,
      });
    } finally {
      busy = false;
      btnSend.disabled = false;
      btnMic.disabled = false;
      setStatus("ConcreteCare AI · Pronta");
    }
  }

  // Toggle drawer
  fab.addEventListener("click", () => {
    const opening = drawer.hidden;
    drawer.hidden = !opening;
    fab.classList.toggle("open", opening);
    if (opening) {
      loadRecentHistory();
      setTimeout(() => inputEl.focus(), 60);
    }
  });
  btnClose.addEventListener("click", () => {
    drawer.hidden = true;
    fab.classList.remove("open");
  });

  // Voice reply mode toggle
  btnVoiceMode.addEventListener("click", () => {
    alwaysVoice = !alwaysVoice;
    btnVoiceMode.setAttribute("aria-pressed", String(alwaysVoice));
    btnVoiceMode.querySelector("span").textContent = alwaysVoice ? "volume_up" : "volume_off";
    btnVoiceMode.classList.toggle("active", alwaysVoice);
  });

  // Quick-prompt chips
  msgsEl.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-emma-q]");
    if (!chip) return;
    sendToEmma({ text: chip.dataset.emmaQ, wantVoiceReply: alwaysVoice });
  });

  // File attachment (receipt photo / PDF)
  btnAttach.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files?.[0];
    fileInput.value = "";
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) {
      window.erpAlert?.("O ficheiro excede o limite de 8 MB.", "Anexo demasiado grande");
      return;
    }
    const base64 = await blobToBase64(f);
    pendingFile = { base64, mimeType: f.type || "application/octet-stream", fileName: f.name };
    attachName.textContent = `📎 ${f.name}`;
    attachBar.hidden = false;
  });
  attachClear.addEventListener("click", () => {
    pendingFile = null;
    attachBar.hidden = true;
  });

  // Text submit (Enter sends, Shift+Enter newline)
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      formEl.requestSubmit();
    }
  });
  formEl.addEventListener("submit", (e) => {
    e.preventDefault();
    const txt = inputEl.value.trim();
    if (!txt && !pendingFile) return;
    const fileToSend = pendingFile;
    inputEl.value = "";
    pendingFile = null;
    attachBar.hidden = true;
    sendToEmma({
      text: txt,
      media: fileToSend,
      wantVoiceReply: alwaysVoice,
      mediaLabel: fileToSend ? `📎 ${fileToSend.fileName}` : null,
    });
  });

  // Push-to-talk / click-to-record Microphone
  btnMic.addEventListener("click", async () => {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      window.erpAlert?.("O teu navegador não suporta gravação de áudio.", "Microfone indisponível");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/mp4")
          ? "audio/mp4"
          : "";
      mediaRecorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      recChunks = [];
      recSeconds = 0;
      btnMic.classList.add("recording");
      btnMic.querySelector("span").textContent = "stop";
      setStatus("A gravar 0:00...");

      recTimer = setInterval(() => {
        recSeconds += 1;
        const mm = Math.floor(recSeconds / 60);
        const ss = String(recSeconds % 60).padStart(2, "0");
        setStatus(`A gravar ${mm}:${ss}...`);
      }, 1000);

      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
      };
      mediaRecorder.onstop = async () => {
        clearInterval(recTimer);
        stream.getTracks().forEach((t) => t.stop());
        btnMic.classList.remove("recording");
        btnMic.querySelector("span").textContent = "mic";
        const mimeType = (mediaRecorder.mimeType || "audio/webm").split(";")[0];
        const blob = new Blob(recChunks, { type: mimeType });
        mediaRecorder = null;
        if (blob.size < 500) {
          setStatus("ConcreteCare AI · Pronta");
          return;
        }
        const base64 = await blobToBase64(blob);
        sendToEmma({
          text: "",
          media: { base64, mimeType, fileName: "voz.webm" },
          wantVoiceReply: true,
        });
      };

      mediaRecorder.start();
    } catch (err) {
      window.erpAlert?.("Permissão de microfone recusada ou indisponível.", "Microfone");
    }
  });

  // Show Emma FAB only when logged in
  async function syncVisibility() {
    const { data } = await supabase.auth.getSession();
    host.hidden = !data?.session;
  }
  syncVisibility();
  supabase.auth.onAuthStateChange((_ev, session) => {
    host.hidden = !session;
    if (!session) {
      drawer.hidden = true;
      fab.classList.remove("open");
    }
  });
}
