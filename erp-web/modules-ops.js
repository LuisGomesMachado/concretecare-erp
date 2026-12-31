// ConcreteCare ERP — Sprint 2A: Operations & Field Closure
// Preparação Checklist, Interactive Atividades CRUD, Betonagem ATC, Trabalhos Extras,
// Warranty Clone (GAR-*), Termo de Entrega (Signature Pad + Drive PDF), Guias de Transporte Dispatch + PDF

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function initOpsModules(supabase, coreState) {
  let checklistQuestions = [];
  let gtResources = [];
  let gtLocations = [];

  // =========================================================================
  // 1. OBRA OPS TABS LOADER (Preparação, Atividades CRUD, Betonagem, Extras)
  // =========================================================================
  async function loadObraOpsTabs(obraId) {
    if (!obraId) return;
    const obra = (coreState.obras || []).find((o) => o.id === obraId);
    if ($("prep-start-date")) $("prep-start-date").value = obra?.planned_start_date ? String(obra.planned_start_date).slice(0, 10) : "";
    if ($("prep-end-date")) $("prep-end-date").value = obra?.planned_end_date ? String(obra.planned_end_date).slice(0, 10) : "";

    const [qRes, zRes, pRes, exRes] = await Promise.all([
      checklistQuestions.length
        ? Promise.resolve({ data: checklistQuestions })
        : supabase.from("checklist_questions").select("id,question_text,answer_type,phase").eq("is_active", true).order("sort_order"),
      supabase.from("obra_zones").select("*").eq("obra_id", obraId).order("created_at"),
      supabase.from("concrete_pours").select("*,guide_doc:documents!guide_photo_doc_id(id,storage_bucket,storage_path,file_name)").eq("obra_id", obraId).order("recorded_at", { ascending: false }).limit(50),
      supabase.from("extra_works").select("*").eq("obra_id", obraId).order("recorded_at", { ascending: false }).limit(50)
    ]);

    checklistQuestions = qRes.data || [];
    const prepQs = checklistQuestions.filter((q) => q.phase === "preparacao" || q.phase === "obra");
    const qsToShow = prepQs.length ? prepQs : checklistQuestions.slice(0, 12);
    $("prep-checklist-box").innerHTML = qsToShow.map((q) => `
      <label class="alloc-row" style="cursor:pointer;">
        <span>${esc(q.question_text)}</span>
        <input type="checkbox" class="prep-chk-cb" data-qid="${q.id}" style="width:17px;height:17px;">
      </label>
    `).join("") || `<p class="muted">Sem perguntas de checklist configuradas.</p>`;

    // Interactive Atividades & Zonas list
    const zones = zRes.data || [];
    $("dlg-zones-list").innerHTML = zones.map((z) => `
      <div class="alloc-row" style="gap:8px;flex-wrap:wrap;">
        <div style="flex:1;min-width:180px;">
          <strong>${esc(z.activity_name)}</strong> <small class="muted">(${esc(z.area_name)})</small>
          <div class="muted" style="font-size:11px;">Previsto: ${Number(z.planned_qty)} ${esc(z.unit)} • Exec: ${Number(z.executed_qty || 0)} ${esc(z.unit)}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <input type="number" min="0" max="100" value="${Math.round(Number(z.progress_pct || 0))}" data-zone-pct="${z.id}" style="width:62px;padding:4px 6px;font-size:12px;" title="Progresso %">
          <span style="font-size:12px;font-weight:700;">%</span>
          <button type="button" class="icon-action icon-del" data-del-zone="${z.id}" title="Apagar"><span class="material-symbols-outlined">delete</span></button>
        </div>
      </div>
    `).join("") || `<p class="muted">Sem atividades planeadas. Clique em "+ Nova Área / Atividade".</p>`;

    // Betonagens (ATC) + Tanking Visits Calendar
    if ($("ov-emp")) {
      $("ov-emp").innerHTML = (coreState.employees || [])
        .map((e) => `<option value="${e.id}"${e.id === coreState.employee?.id ? " selected" : ""}>${esc(e.full_name)}</option>`)
        .join("");
    }
    await renderTankingVisitsList(obraId, "obra-visits-list");

    const pours = pRes.data || [];
    const totalM3 = pours.reduce((s, p) => s + Number(p.volume_m3 || 0), 0);
    $("dlg-pours-list").innerHTML = (pours.length ? `<div class="muted" style="font-size:12px;font-weight:700;">Total Betonado: ${totalM3.toFixed(1)} m³ (${pours.length} camiões)</div>` : "") +
      (pours.map((p) => `
        <div class="alloc-row" style="gap:8px;flex-wrap:wrap;">
          <span>🚛 <strong>${esc(p.truck_plate || "Camião")}</strong> • ${Number(p.volume_m3)} m³ ${p.structural_element ? `[${esc(p.structural_element)}]` : ""} ${p.concrete_type ? `(${esc(p.concrete_type)})` : ""}</span>
          <span style="display:flex;align-items:center;gap:8px;">
            ${p.guide_doc?.storage_bucket && p.guide_doc?.storage_path
              ? `<button type="button" class="btn-secondary" style="padding:2px 8px;font-size:11px;" data-view-storage="${esc(p.guide_doc.storage_bucket)}|${esc(p.guide_doc.storage_path)}">📸 Ver Guia</button>`
              : ""}
            <span class="muted">${esc(p.arrival_time || "")}</span>
          </span>
        </div>
      `).join("") || `<p class="muted">Sem betonagens registadas.</p>`);

    // Trabalhos Extras
    const extras = exRes.data || [];
    $("dlg-extras-list").innerHTML = extras.map((ex) => `
      <div class="alloc-row">
        <span><strong>${esc(ex.activity_name)}</strong> — ${Number(ex.extra_qty)} ${esc(ex.unit || "un")} ${ex.notes ? `<small class="muted">(${esc(ex.notes)})</small>` : ""}</span>
        <button type="button" class="btn-secondary" style="padding:3px 8px;font-size:11px;" data-toggle-extra="${ex.id}:${ex.approved_for_billing ? "false" : "true"}">
          ${ex.approved_for_billing ? "✓ Aprovado Faturar" : "Aprovar p/ Auto"}
        </button>
      </div>
    `).join("") || `<p class="muted">Sem trabalhos extras reportados.</p>`;
  }

  window.loadObraOpsTabs = loadObraOpsTabs;

  // Save Preparação dates + Checklist submission & answers (normalized schema)
  $("btn-save-prep")?.addEventListener("click", async () => {
    const oid = coreState.activeObraId;
    if (!oid) return;
    const start = $("prep-start-date").value || null;
    const end = $("prep-end-date").value || null;
    const { error: uErr } = await supabase.from("obras").update({
      planned_start_date: start,
      planned_end_date: end,
      planning_status: "concluido"
    }).eq("id", oid);
    if (uErr) { alert("Erro ao guardar datas: " + uErr.message); return; }

    const cbs = Array.from(document.querySelectorAll(".prep-chk-cb"));
    if (cbs.length) {
      const { data: sub, error: sErr } = await supabase.from("checklist_submissions").insert({
        obra_id: oid,
        phase: "preparacao",
        submitted_by_id: coreState.employee?.id || null
      }).select("id").single();
      if (!sErr && sub?.id) {
        const ansRows = cbs.map((cb) => ({
          submission_id: sub.id,
          question_id: cb.dataset.qid,
          question_label: cb.closest("label")?.querySelector("span")?.textContent || "Item",
          answer_value: cb.checked ? "Sim" : "Não"
        }));
        await supabase.from("checklist_answers").insert(ansRows);
      }
    }
    alert("✓ Preparação e Checklist guardadas!");
    await coreState.refreshAll?.();
  });

  // Import Atividades directly from linked Proposal lines
  $("btn-import-prop-zones")?.addEventListener("click", async () => {
    const oid = coreState.activeObraId;
    const obra = (coreState.obras || []).find((x) => x.id === oid);
    if (!obra?.proposal_id) { alert("Esta obra não tem proposta comercial ligada para importar."); return; }
    const { data: lines } = await supabase.from("proposal_lines").select("*").eq("proposal_id", obra.proposal_id).order("sort_order");
    if (!lines?.length) { alert("A proposta associada não tem linhas de atividade."); return; }
    const rows = lines.map((l) => ({
      obra_id: oid,
      proposal_line_id: l.id,
      activity_id: l.activity_id || null,
      activity_name: l.activity_name,
      area_name: l.structural_element || "Zona Principal",
      unit: l.unit || "m2",
      planned_qty: Number(l.quantity || 0),
      progress_pct: 0
    }));
    const { error } = await supabase.from("obra_zones").insert(rows);
    if (error) { alert("Erro ao importar: " + error.message); return; }
    await loadObraOpsTabs(oid);
    await coreState.refreshAll?.();
  });

  // Warranty Clone (GAR-*)
  $("btn-clone-warranty")?.addEventListener("click", async () => {
    const oid = coreState.activeObraId;
    const o = (coreState.obras || []).find((x) => x.id === oid);
    if (!o || !(await window.erpConfirm(`Abrir uma Garantia ligada à obra "${o.obra_code} — ${o.project_name}"?`))) return;
    const garCode = `GAR-${String(o.obra_code).replace(/^OBRA-|^OBR-/i, "")}-${Date.now().toString().slice(-2)}`;
    const { error } = await supabase.from("obras").insert({
      obra_code: garCode,
      parent_obra_id: o.id,
      client_id: o.client_id,
      project_name: `[GARANTIA] ${o.project_name}`,
      zone_id: o.zone_id || null,
      city: o.city || null,
      status: "garantia",
      progress_pct: 0
    });
    if (error) { alert("Erro ao criar garantia: " + error.message); return; }
    alert(`✓ Garantia ${garCode} criada!`);
    $("dlg-obra").close();
    await coreState.refreshAll?.();
  });

  // Interactive Atividades CRUD + auto-rollup
  $("btn-add-zone-toggle")?.addEventListener("click", () => { $("zone-add-form").hidden = false; });
  $("btn-zn-cancel")?.addEventListener("click", () => { $("zone-add-form").hidden = true; });
  $("btn-zn-save")?.addEventListener("click", async () => {
    const oid = coreState.activeObraId;
    const act = $("zn-act").value.trim();
    if (!oid || !act) { alert("Indique o nome da atividade."); return; }
    const { error } = await supabase.from("obra_zones").insert({
      obra_id: oid,
      activity_name: act,
      area_name: $("zn-area").value.trim() || "Zona Principal",
      planned_qty: Number($("zn-qty").value || 0),
      unit: $("zn-unit").value.trim() || "m2",
      progress_pct: 0
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("zn-act").value = ""; $("zn-qty").value = "0"; $("zone-add-form").hidden = true;
    await loadObraOpsTabs(oid);
    await coreState.refreshAll?.();
  });

  $("dlg-zones-list")?.addEventListener("change", async (e) => {
    const inp = e.target.closest("[data-zone-pct]");
    if (!inp) return;
    const pct = Math.max(0, Math.min(100, Number(inp.value || 0)));
    await supabase.from("obra_zones").update({ progress_pct: pct }).eq("id", inp.dataset.zonePct);
    // Roll up average progress to parent Obra
    const oid = coreState.activeObraId;
    const { data: zAll } = await supabase.from("obra_zones").select("progress_pct").eq("obra_id", oid);
    if (zAll?.length) {
      const avg = Math.round(zAll.reduce((s, x) => s + Number(x.progress_pct || 0), 0) / zAll.length);
      await supabase.from("obras").update({ progress_pct: avg }).eq("id", oid);
      if ($("dlg-obra-progress")) $("dlg-obra-progress").value = avg;
      await coreState.refreshAll?.();
    }
  });

  $("dlg-zones-list")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-del-zone]");
    if (!btn) return;
    await supabase.from("obra_zones").delete().eq("id", btn.dataset.delZone);
    await loadObraOpsTabs(coreState.activeObraId);
  });

  // Betonagem (ATC)
  $("btn-add-pour-toggle")?.addEventListener("click", () => { $("pour-add-form").hidden = false; });
  $("btn-pr-cancel")?.addEventListener("click", () => { $("pour-add-form").hidden = true; });
  $("btn-pr-save")?.addEventListener("click", async () => {
    const oid = coreState.activeObraId;
    const vol = Number($("pr-vol").value || 0);
    if (!oid || vol <= 0) { alert("Indique um volume válido (m³)."); return; }
    const { error } = await supabase.from("concrete_pours").insert({
      obra_id: oid,
      recorded_by_id: coreState.employee?.id || null,
      truck_plate: $("pr-plate").value.trim() || null,
      volume_m3: vol,
      concrete_type: $("pr-type").value.trim() || null,
      arrival_time: $("pr-arr").value || null
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("pr-plate").value = ""; $("pour-add-form").hidden = true;
    await loadObraOpsTabs(oid);
  });

  // Trabalhos Extras
  $("btn-add-extra-toggle")?.addEventListener("click", () => { $("extra-add-form").hidden = false; });
  $("btn-ex-cancel")?.addEventListener("click", () => { $("extra-add-form").hidden = true; });
  $("btn-ex-save")?.addEventListener("click", async () => {
    const oid = coreState.activeObraId;
    const act = $("ex-act").value.trim();
    if (!oid || !act) { alert("Indique a descrição do trabalho extra."); return; }
    const { error } = await supabase.from("extra_works").insert({
      obra_id: oid,
      activity_name: act,
      extra_qty: Number($("ex-qty").value || 1),
      unit: $("ex-unit").value.trim() || "un",
      notes: $("ex-notes").value.trim() || null,
      reported_by_id: coreState.employee?.id || null
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("ex-act").value = ""; $("ex-notes").value = ""; $("extra-add-form").hidden = true;
    await loadObraOpsTabs(oid);
  });

  $("dlg-extras-list")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-toggle-extra]");
    if (!btn) return;
    const [id, nextVal] = btn.dataset.toggleExtra.split(":");
    await supabase.from("extra_works").update({ approved_for_billing: nextVal === "true" }).eq("id", id);
    await loadObraOpsTabs(coreState.activeObraId);
  });

  // =========================================================================
  // 2. TERMO DE ENTREGA (SIGNATURE PAD + DRIVE ARCHIVE + PRINTABLE PDF)
  // =========================================================================
  const sigCnv = $("termo-sig-canvas");
  let sigDrawing = false;
  let sigHasInk = false;
  if (sigCnv) {
    const sCtx = sigCnv.getContext("2d");
    const sPos = (e) => {
      const r = sigCnv.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (sigCnv.width / r.width), y: (e.clientY - r.top) * (sigCnv.height / r.height) };
    };
    sigCnv.addEventListener("pointerdown", (e) => { sigDrawing = true; sigHasInk = true; const p = sPos(e); sCtx.beginPath(); sCtx.moveTo(p.x, p.y); });
    sigCnv.addEventListener("pointermove", (e) => { if (!sigDrawing) return; const p = sPos(e); sCtx.lineWidth = 2.5; sCtx.lineCap = "round"; sCtx.strokeStyle = "#0f172a"; sCtx.lineTo(p.x, p.y); sCtx.stroke(); });
    const endSig = () => { sigDrawing = false; };
    sigCnv.addEventListener("pointerup", endSig);
    sigCnv.addEventListener("pointerleave", endSig);
    $("btn-tm-clear")?.addEventListener("click", () => { sCtx.clearRect(0, 0, sigCnv.width, sigCnv.height); sigHasInk = false; });
  }

  $("btn-tm-emit")?.addEventListener("click", async () => {
    const oid = coreState.activeObraId;
    const obra = (coreState.obras || []).find((x) => x.id === oid);
    if (!obra) return;
    const signer = $("tm-signer").value.trim() || "Cliente";
    const rating = Number($("tm-rating").value || 5);
    const sigImg = sigHasInk && sigCnv ? sigCnv.toDataURL("image/png") : "";

    let docId = null;
    if (sigImg) {
      const { data: upRes } = await supabase.functions.invoke("drive-vault", {
        body: {
          action: "upload",
          root: "obras",
          subPath: [`${obra.obra_code} - ${obra.project_name}`.replace(/[\/\\:*?"<>|]/g, " ")],
          fileName: `Assinatura_Termo_${obra.obra_code}.png`,
          mimeType: "image/png",
          fileBase64: sigImg,
          entityType: "obra",
          entityId: oid,
          docCategory: "termo_entrega"
        }
      }).catch(() => ({ data: null }));
      if (upRes?.document?.id) docId = upRes.document.id;
    }

    await supabase.from("obras").update({
      status: "termo_entrega_assinado",
      client_rating: rating,
      ...(docId ? { termo_entrega_doc_id: docId } : {})
    }).eq("id", oid);

    // Open printable Termo de Entrega
    const w = window.open("", "_blank", "width=820,height=680");
    if (w) {
      w.document.write(`<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>Termo de Entrega — ${esc(obra.obra_code)}</title>
        <style>body{font-family:Inter,Arial,sans-serif;margin:40px;color:#111;}h1{color:#0056b3;border-bottom:3px solid #0056b3;padding-bottom:8px;}</style></head><body>
        <h1>CONCRETECARE — Termo de Entrega de Obra</h1>
        <p><strong>Obra:</strong> ${esc(obra.obra_code)} — ${esc(obra.project_name)}<br><strong>Cliente:</strong> ${esc(obra.clients?.name || "—")}<br><strong>Data:</strong> ${new Date().toLocaleDateString("pt-PT")}<br><strong>Avaliação Cliente:</strong> ${"⭐".repeat(rating)} (${rating}/5)</p>
        <p>Declara-se que os trabalhos contratados foram concluídos e entregues em conformidade.</p>
        <p style="margin-top:32px;"><strong>Responsável Cliente:</strong> ${esc(signer)}</p>
        ${sigImg ? `<img src="${sigImg}" style="max-width:340px;border-bottom:1px solid #333;margin-top:10px;">` : ""}
        <script>setTimeout(()=>window.print(),300);</script></body></html>`);
      w.document.close();
    }
    await coreState.refreshAll?.();
  });

  // =========================================================================
  // 3. GUIAS DE TRANSPORTE DISPATCH MODAL (+ PRINTABLE PDF)
  // =========================================================================
  function addGtItemRow() {
    const row = document.createElement("div");
    row.className = "grid-3";
    row.style.alignItems = "center";
    row.innerHTML = `
      <select class="gt-res" style="grid-column:span 2;padding:6px;border:1px solid #cbd5e1;border-radius:6px;">
        ${gtResources.map((r) => `<option value="${r.id}">${esc(r.name)} (${esc(r.unit)})</option>`).join("")}
      </select>
      <input class="gt-qty" type="number" step="0.01" min="0.01" value="1" placeholder="Qtd" style="padding:6px;border:1px solid #cbd5e1;border-radius:6px;">
    `;
    $("gt-items-list")?.appendChild(row);
  }

  $("btn-gt-add-item")?.addEventListener("click", addGtItemRow);
  $("btn-new-guide")?.addEventListener("click", async () => {
    if (!gtResources.length) {
      const [rRes, lRes] = await Promise.all([
        supabase.from("resources").select("id,name,unit").eq("is_active", true).order("name").limit(400),
        supabase.from("locations").select("id,name").order("name").limit(200)
      ]);
      gtResources = rRes.data || [];
      gtLocations = lRes.data || [];
    }
    const locOpts = gtLocations.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join("");
    $("gt-origin").innerHTML = locOpts;
    $("gt-dest").innerHTML = locOpts;
    $("gt-driver").value = "";
    $("gt-items-list").innerHTML = "";
    addGtItemRow();
    $("dlg-new-guide").showModal();
  });

  $("form-new-guide")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const items = Array.from(document.querySelectorAll("#gt-items-list > div")).map((div) => ({
      resource_id: div.querySelector(".gt-res")?.value,
      resource_name: div.querySelector(".gt-res")?.selectedOptions?.[0]?.textContent || "",
      qty: Number(div.querySelector(".gt-qty")?.value || 0)
    })).filter((x) => x.resource_id && x.qty > 0);
    if (!items.length) { alert("Adicione pelo menos um produto."); return; }

    const code = `GT-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}`;
    const originId = $("gt-origin").value;
    const destId = $("gt-dest").value;
    const driver = $("gt-driver").value.trim();

    const { data: gRow, error } = await supabase.from("transport_guides").insert({
      guide_code: code,
      origin_location_id: originId,
      destination_location_id: destId,
      dispatched_by_id: coreState.employee?.id || null,
      dispatched_by_name: coreState.employee?.full_name || "Admin",
      transported_by_name: driver,
      status: "em_transito"
    }).select("id").single();
    if (error) { alert("Erro ao criar guia: " + error.message); return; }

    await supabase.from("stock_movements").insert(items.map((it) => ({
      movement_type: "transfer",
      guide_id: gRow.id,
      origin_location_id: originId,
      destination_location_id: destId,
      resource_id: it.resource_id,
      quantity: it.qty,
      is_confirmed: false,
      performed_by_id: coreState.employee?.id || null
    })));

    const origName = $("gt-origin").selectedOptions[0]?.textContent || "";
    const destName = $("gt-dest").selectedOptions[0]?.textContent || "";
    const w = window.open("", "_blank", "width=820,height=640");
    if (w) {
      w.document.write(`<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>${code}</title>
        <style>body{font-family:Inter,Arial,sans-serif;margin:36px;}table{width:100%;border-collapse:collapse;margin-top:16px;}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;}th{background:#f1f5f9;}</style></head><body>
        <h2 style="color:#0056b3;">CONCRETECARE — Guia de Transporte ${code}</h2>
        <p><strong>Data:</strong> ${new Date().toLocaleString("pt-PT")}<br><strong>Origem:</strong> ${esc(origName)}<br><strong>Destino:</strong> ${esc(destName)}<br><strong>Motorista:</strong> ${esc(driver)}</p>
        <table><thead><tr><th>Material / SKU</th><th>Quantidade</th></tr></thead><tbody>${items.map((i) => `<tr><td>${esc(i.resource_name)}</td><td><strong>${i.qty}</strong></td></tr>`).join("")}</tbody></table>
        <script>setTimeout(()=>window.print(),300);</script></body></html>`);
      w.document.close();
    }
    $("dlg-new-guide").close();
    await coreState.refreshAll?.();
  });

  // =========================================================================
  // 4. DEDICATED 4-STEP GAS PREPARAÇÃO DE OBRA WIZARD
  // =========================================================================
  const pw = {
    obraId: null,
    obra: null,
    processId: null,
    clientId: null,
    clientName: "",
    contacts: [],
    savedDirId: "",
    savedEncId: "",
    step: 1,
    teoDays: 0
  };

  function formatPwContactMeta(contact) {
    if (!contact) return `<span class="muted">Sem dados de contacto</span>`;
    const emailHtml = contact.email
      ? `<a href="mailto:${esc(contact.email)}">${esc(contact.email)}</a>`
      : `<span class="muted">S/ Email</span>`;
    const phoneHtml = contact.phone
      ? `<a href="tel:${esc(contact.phone)}">${esc(contact.phone)}</a>`
      : `<span class="muted">S/ Tel</span>`;
    return `✉️ ${emailHtml} | 📱 ${phoneHtml}`;
  }

  function buildPwContactOptions(selectedId) {
    const all = pw.contacts || [];
    const clientCnts = pw.clientId ? all.filter((c) => c.client_id === pw.clientId) : [];
    const otherCnts = pw.clientId ? all.filter((c) => c.client_id !== pw.clientId) : all;
    const renderOpt = (c, showCompany) => {
      const parts = [c.full_name];
      if (c.job_role) parts.push(`(${c.job_role})`);
      if (showCompany && c.clients?.name) parts.push(`— ${c.clients.name}`);
      return `<option value="${esc(c.id)}"${c.id === selectedId ? " selected" : ""}>${esc(parts.join(" "))}</option>`;
    };
    let html = `<option value="">— Selecionar contacto —</option>`;
    if (clientCnts.length) {
      const grpLabel = pw.clientName ? `Contactos de ${pw.clientName}` : "Contactos do Cliente";
      html += `<optgroup label="${esc(grpLabel)}">${clientCnts.map((c) => renderOpt(c, false)).join("")}</optgroup>`;
    }
    if (otherCnts.length) {
      html += `<optgroup label="Outros Contactos">${otherCnts.map((c) => renderOpt(c, true)).join("")}</optgroup>`;
    }
    return html;
  }

  function syncPwContactsDirtyState() {
    const dirId = $("pw-dir-select")?.value || "";
    const encId = $("pw-enc-select")?.value || "";
    const dirty = dirId !== pw.savedDirId || encId !== pw.savedEncId;
    const btn = $("btn-pw-save-contacts");
    const status = $("pw-contacts-status");
    if (btn) btn.hidden = !dirty || !pw.processId;
    if (status && dirty) {
      status.textContent = "Alterações por guardar";
      status.className = "pw-contact-status is-dirty";
    } else if (status && status.classList.contains("is-dirty")) {
      status.textContent = "";
      status.className = "pw-contact-status";
    }
  }

  function renderPwContacts(dirId = pw.savedDirId, encId = pw.savedEncId) {
    const box = $("pw-contacts");
    if (!box) return;
    const dir = pw.contacts.find((c) => c.id === dirId) || null;
    const enc = pw.contacts.find((c) => c.id === encId) || null;
    const disabledAttr = pw.processId ? "" : " disabled";
    const clientIdAttr = pw.clientId ? ` data-quick-client-id="${esc(pw.clientId)}"` : "";

    box.innerHTML = `
      <div class="pw-contact-group">
        <label class="pw-contact-label" for="pw-dir-select">Diretor de Obra</label>
        <div class="input-plus-row">
          <select id="pw-dir-select" name="primary_contact_id" class="pw-contact-select"${disabledAttr}>
            ${buildPwContactOptions(dir?.id || "")}
          </select>
          <button type="button" class="btn-quick-cnt" data-quick-cnt="pw-dir-select"${clientIdAttr} data-quick-role="Diretor de Obra" title="Adicionar Novo Contacto" aria-label="Adicionar novo Diretor de Obra"${disabledAttr}>+</button>
        </div>
        <div id="pw-dir-meta" class="pw-contact-meta">${formatPwContactMeta(dir)}</div>
      </div>
      <div class="pw-contact-group">
        <label class="pw-contact-label" for="pw-enc-select">Encarregado (Cliente)</label>
        <div class="input-plus-row">
          <select id="pw-enc-select" name="site_manager_contact_id" class="pw-contact-select"${disabledAttr}>
            ${buildPwContactOptions(enc?.id || "")}
          </select>
          <button type="button" class="btn-quick-cnt" data-quick-cnt="pw-enc-select"${clientIdAttr} data-quick-role="Encarregado" title="Adicionar Novo Contacto" aria-label="Adicionar novo Encarregado"${disabledAttr}>+</button>
        </div>
        <div id="pw-enc-meta" class="pw-contact-meta">${formatPwContactMeta(enc)}</div>
      </div>
      <div class="pw-contact-actions">
        <span id="pw-contacts-status" class="pw-contact-status" role="status" aria-live="polite">${pw.processId ? "" : "Obra sem processo comercial ligado."}</span>
        <button type="button" id="btn-pw-save-contacts" class="btn-blue pw-contact-save" hidden>Guardar Contactos</button>
      </div>
    `;

    $("pw-dir-select")?.addEventListener("change", () => {
      const sel = pw.contacts.find((c) => c.id === $("pw-dir-select").value) || null;
      if ($("pw-dir-meta")) $("pw-dir-meta").innerHTML = formatPwContactMeta(sel);
      syncPwContactsDirtyState();
    });
    $("pw-enc-select")?.addEventListener("change", () => {
      const sel = pw.contacts.find((c) => c.id === $("pw-enc-select").value) || null;
      if ($("pw-enc-meta")) $("pw-enc-meta").innerHTML = formatPwContactMeta(sel);
      syncPwContactsDirtyState();
    });
    $("btn-pw-save-contacts")?.addEventListener("click", () => savePwContacts());
    syncPwContactsDirtyState();
  }

  async function savePwContacts({ silent = false } = {}) {
    if (!pw.processId) return true;
    const dirSelect = $("pw-dir-select");
    const encSelect = $("pw-enc-select");
    if (!dirSelect || !encSelect) return true;
    const dirId = dirSelect.value || "";
    const encId = encSelect.value || "";
    if (dirId === pw.savedDirId && encId === pw.savedEncId) return true;

    const btn = $("btn-pw-save-contacts");
    const status = $("pw-contacts-status");
    if (btn) btn.disabled = true;
    try {
      const { error } = await supabase
        .from("processes")
        .update({
          primary_contact_id: dirId || null,
          site_manager_contact_id: encId || null
        })
        .eq("id", pw.processId);
      if (error) {
        if (status) {
          status.textContent = "Erro ao guardar contactos.";
          status.className = "pw-contact-status is-error";
        }
        if (!silent) alert("Erro ao guardar contactos: " + error.message);
        return false;
      }
      pw.savedDirId = dirId;
      pw.savedEncId = encId;
      if (btn) btn.hidden = true;
      if (status) {
        status.textContent = "✓ Contactos atualizados";
        status.className = "pw-contact-status";
      }
      return true;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  window.addEventListener("erp:contact-saved", (e) => {
    const { contact, targetId } = e.detail || {};
    if (!contact?.id || !$("dlg-preparacao-wizard")?.open) return;
    const idx = pw.contacts.findIndex((c) => c.id === contact.id);
    if (idx >= 0) pw.contacts[idx] = contact;
    else pw.contacts.push(contact);
    pw.contacts.sort((a, b) => String(a.full_name || "").localeCompare(String(b.full_name || ""), "pt"));
    const curDir = targetId === "pw-dir-select" ? contact.id : ($("pw-dir-select")?.value || pw.savedDirId);
    const curEnc = targetId === "pw-enc-select" ? contact.id : ($("pw-enc-select")?.value || pw.savedEncId);
    renderPwContacts(curDir, curEnc);
  });

  function goToPwStep(step) {
    pw.step = step;
    [1, 2, 3, 4].forEach((n) => {
      const el = $(`pw-step-${n}`);
      if (el) el.hidden = n !== step;
    });
    document.querySelectorAll("[data-pw-step]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.pwStep) === step);
    });
    if ($("btn-pw-back")) {
      $("btn-pw-back").textContent = step > 1 ? "Voltar" : "Cancelar";
    }
    if ($("btn-pw-next")) {
      if (step < 4) {
        $("btn-pw-next").textContent = "Prosseguir ➔";
        $("btn-pw-next").style.background = "";
        $("btn-pw-next").style.borderColor = "";
      } else {
        $("btn-pw-next").textContent = "✓ Concluir e Fechar";
        $("btn-pw-next").style.background = "#fd7e14";
        $("btn-pw-next").style.borderColor = "#fd7e14";
      }
    }
  }

  $("btn-pw-back")?.addEventListener("click", () => {
    if (pw.step > 1) goToPwStep(pw.step - 1);
    else $("dlg-preparacao-wizard").close();
  });

  document.querySelectorAll("[data-pw-step]").forEach((b) => {
    b.addEventListener("click", () => goToPwStep(Number(b.dataset.pwStep)));
  });

  function addWorkDays(startIso, days) {
    if (!startIso || !days || days <= 0) return "";
    const d = new Date(startIso + "T12:00:00");
    let added = 0;
    while (added < Math.ceil(days)) {
      d.setDate(d.getDate() + 1);
      const wd = d.getDay();
      if (wd !== 0 && wd !== 6) added++;
    }
    return d.toISOString().slice(0, 10);
  }

  $("pw-start-date")?.addEventListener("change", () => {
    if (pw.teoDays > 0 && $("pw-start-date").value) {
      $("pw-end-date").value = addWorkDays($("pw-start-date").value, pw.teoDays);
    }
  });

  async function renderPwTeam() {
    if (!pw.obraId) return;
    const { data: allocs } = await supabase
      .from("obra_allocations")
      .select("id,role,employees(full_name,app_role,kpi_atp_score)")
      .eq("obra_id", pw.obraId);
    $("pw-team-tbody").innerHTML = (allocs || []).map((a) => `<tr>
      <td style="text-align:center;">${a.role === "lider_equipa" ? "⭐" : "—"}</td>
      <th>${esc(a.employees?.full_name || "—")}</th>
      <td><span class="badge badge-neutral">${esc(a.role)}</span></td>
      <td>${a.employees?.kpi_atp_score != null ? Number(a.employees.kpi_atp_score).toFixed(0) : "—"}</td>
      <td><button type="button" class="btn-danger-sm" data-pw-del-alloc="${a.id}">Remover</button></td>
    </tr>`).join("") || `<tr><td colspan="5" class="muted" style="text-align:center;padding:16px;">Nenhum elemento adicionado à equipa.</td></tr>`;
  }

  async function openPreparacaoWizard(obraId) {
    const obra = (coreState.obras || []).find((o) => o.id === obraId);
    if (!obra) return;
    pw.obraId = obraId;
    pw.obra = obra;
    coreState.activeObraId = obraId;

    $("pw-title").textContent = `Preparação: ${obra.project_name}`;
    $("pw-sub").textContent = `${obra.clients?.name || "Sem cliente"} | Ref: ${obra.obra_code}`;
    goToPwStep(1);
    $("dlg-preparacao-wizard").showModal();

    // Load full Dossier data in parallel
    const [fullObraRes, qChkRes, allCntsRes] = await Promise.all([
      supabase.from("obras").select("*,processes(id,process_code,address,city,latitude,longitude,primary_contact_id,site_manager_contact_id),proposals(id,proposal_code,total_value,quote_id,quotes(work_type_id,work_types(name),teo_days,team_size,total_trips,total_km,total_meals,total_nights,logistics_json))").eq("id", obraId).single(),
      supabase.from("checklist_questions").select("id,question_text,answer_type,phase").eq("is_active", true).order("sort_order"),
      supabase.from("contacts").select("id,full_name,job_role,email,phone,client_id,clients(name)").order("full_name")
    ]);

    const fo = fullObraRes.data || obra;
    const pcCode = fo.proposals?.proposal_code || obra.obra_code;
    $("pw-sub").textContent = `${obra.clients?.name || "Sem cliente"} | Ref: ${pcCode}`;

    // 1A. Contacts card (editable from Contacts module)
    pw.processId = fo.process_id || fo.processes?.id || null;
    pw.clientId = fo.client_id || obra.client_id || null;
    pw.clientName = obra.clients?.name || "";
    pw.contacts = allCntsRes.data || [];
    pw.savedDirId = fo.processes?.primary_contact_id || "";
    pw.savedEncId = fo.processes?.site_manager_contact_id || "";
    renderPwContacts(pw.savedDirId, pw.savedEncId);

    // 1B. Location + Embedded Google Map
    const locLabel = fo.address || fo.processes?.address || fo.city || fo.processes?.city || "Portugal";
    const lat = fo.latitude ?? fo.processes?.latitude;
    const lng = fo.longitude ?? fo.processes?.longitude;
    const mapQuery = (lat != null && lng != null) ? `${lat},${lng}` : `${locLabel}, Portugal`;
    const embedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(mapQuery)}&t=&z=14&ie=UTF8&iwloc=&output=embed`;
    const dirUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(mapQuery)}`;
    $("pw-location").innerHTML = `
      <div style="margin-bottom:8px;"><strong>Morada/Zona:</strong> ${esc(locLabel)}</div>
      <iframe src="${embedUrl}" style="width:100%;height:185px;border:1px solid #e2e8f0;border-radius:6px;" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>
      <div style="text-align:right;margin-top:6px;"><a href="${dirUrl}" target="_blank" rel="noopener" style="font-size:12px;font-weight:700;color:#0056b3;text-decoration:none;">🚗 Obter Direções</a></div>
    `;

    // 1C. Hired Activities (proposal_lines -> quote_lines -> obra_zones)
    let hired = [];
    if (fo.proposal_id) {
      const { data: pl } = await supabase.from("proposal_lines").select("activity_id,activity_name,structural_element,quantity,unit").eq("proposal_id", fo.proposal_id).order("sort_order");
      hired = pl || [];
    }
    if (!hired.length && fo.proposals?.quote_id) {
      const { data: ql } = await supabase.from("quote_lines").select("activity_id,activity_name,structural_element,quantity,unit").eq("quote_id", fo.proposals.quote_id).order("sort_order");
      hired = ql || [];
    }
    if (!hired.length && fo.process_id) {
      const { data: qs } = await supabase.from("quotes").select("id").eq("process_id", fo.process_id).order("created_at", { ascending: false }).limit(1);
      if (qs?.[0]?.id) {
        const { data: ql } = await supabase.from("quote_lines").select("activity_id,activity_name,structural_element,quantity,unit").eq("quote_id", qs[0].id).order("sort_order");
        hired = ql || [];
      }
    }
    if (!hired.length) {
      const { data: oz } = await supabase.from("obra_zones").select("activity_id,activity_name,area_name,planned_qty,unit").eq("obra_id", obraId);
      hired = (oz || []).map((z) => ({ activity_id: z.activity_id, activity_name: z.activity_name, structural_element: z.area_name, quantity: z.planned_qty, unit: z.unit }));
    }

    $("pw-hired-tbody").innerHTML = hired.map((h) => `<tr>
      <th>${esc(h.activity_name)}${h.structural_element ? ` <small class="muted">(${esc(h.structural_element)})</small>` : ""}</th>
      <td>${esc(h.structural_element || "—")}</td>
      <td><strong>${Number(h.quantity || 0)}</strong></td>
      <td>${esc(h.unit || "m2")}</td>
    </tr>`).join("") || `<tr><td colspan="4" class="muted">Sem atividades contratadas registadas na proposta/orçamento.</td></tr>`;

    // 1D. Vistoria Inicial
    if (fo.process_id) {
      const { data: vists } = await supabase.from("site_inspections").select("inspection_date,inspector_name,findings,recommendations").eq("process_id", fo.process_id).order("inspection_date", { ascending: false }).limit(3);
      $("pw-vistoria").innerHTML = (vists || []).map((v) => `<div style="margin-bottom:8px;"><strong>${esc(v.inspection_date)}</strong> (${esc(v.inspector_name || "Comercial")}): ${esc(v.findings)}</div>`).join("") || `<span class="muted">Nenhuma vistoria comercial registada para este processo.</span>`;
    } else {
      $("pw-vistoria").innerHTML = `<span class="muted">Obra sem processo comercial ligado.</span>`;
    }

    // 2. Step 2 — Checklist + TEO Dates
    const qs = (qChkRes.data || []).filter((q) => q.phase === "preparacao");
    const allQs = qs.length ? qs : (qChkRes.data || []);
    $("pw-checklist-grid").innerHTML = allQs.map((q) => q.answer_type === "text"
      ? `<label class="field"><span>${esc(q.question_text)}</span><input type="text" class="pw-chk-inp" data-qid="${q.id}" data-qlabel="${esc(q.question_text)}" placeholder="Resposta..."></label>`
      : `<label class="field"><span>${esc(q.question_text)}</span><select class="pw-chk-inp" data-qid="${q.id}" data-qlabel="${esc(q.question_text)}"><option value="">--</option><option value="Sim">Sim</option><option value="Não">Não</option><option value="N/A">N/A</option></select></label>`
    ).join("") || `<span class="muted">Sem perguntas configuradas.</span>`;

    pw.teoDays = Number(fo.proposals?.quotes?.teo_days || 0);
    $("pw-teo-badge").textContent = pw.teoDays > 0 ? `TEO: ${pw.teoDays} dias` : "TEO: --";
    $("pw-start-date").value = fo.planned_start_date ? String(fo.planned_start_date).slice(0, 10) : "";
    $("pw-end-date").value = fo.planned_end_date ? String(fo.planned_end_date).slice(0, 10) : "";

    // 3. Step 3 — Team Roster
    const teamEst = fo.proposals?.quotes?.team_size;
    $("pw-team-badge").textContent = teamEst ? `Previsto no Orçamento: ${teamEst} elementos` : "Previsto no Orçamento: --";
    $("pw-add-emp").innerHTML = (coreState.employees || []).map((e) => `<option value="${e.id}">${esc(e.full_name)}</option>`).join("");
    await renderPwTeam();

    // 4. Step 3 & Step 4 — 4-Card Resource Dashboard (Materiais, Ferramentas, Mão de Obra, Logística) + Activity Area Splitter
    const actIds = [...new Set(hired.map((h) => h.activity_id).filter(Boolean))];
    const mats = new Map(), matMeta = new Map(), tools = new Map(), toolMeta = new Map(), labor = new Map();
    if (actIds.length) {
      const { data: recs } = await supabase.from("activity_recipes").select("activity_id,qty_per_unit,resources(id,name,unit,sale_unit,pack_quantity,yield_m2,yield_ml,yield_m3,category)").in("activity_id", actIds);
      for (const h of hired) {
        if (!h.activity_id) continue;
        for (const r of (recs || []).filter((x) => x.activity_id === h.activity_id)) {
          const res = r.resources || {};
          const cat = String(res.category || "").toLowerCase();
          let u = String(res.unit || "un").trim();
          let add = Number(h.quantity || 0) * Number(r.qty_per_unit || 0);

          if (cat === "tool" || cat === "equipment" || cat === "equipamento" || cat === "machine" || cat === "epi") {
            const tk = `${res.name || "Ferramenta"}|${u}`;
            tools.set(tk, (tools.get(tk) || 0) + add);
            if (res.id) toolMeta.set(tk, res.id);
          } else if (cat === "labor" || cat === "mao_obra") {
            const k = `${res.name || "Equipa"}|dias`;
            labor.set(k, (labor.get(k) || 0) + (add / 8));
          } else {
            // Convert m2 / ml / m3 to L or KG when resource has yield configured
            const uLow = u.toLowerCase();
            const su = String(res.sale_unit || "").toLowerCase();
            const targetUnit = (su.includes("l") || su.includes("garraf") || uLow === "lt" || uLow === "l") ? "L" : "KG";
            if (uLow === "m2" && Number(res.yield_m2) > 0) {
              add = add / Number(res.yield_m2);
              u = targetUnit;
            } else if (uLow === "ml" && Number(res.yield_ml) > 0) {
              add = add / Number(res.yield_ml);
              u = targetUnit;
            } else if (uLow === "m3" && Number(res.yield_m3) > 0) {
              add = add / Number(res.yield_m3);
              u = targetUnit;
            } else if (uLow === "lt") {
              u = "L";
            }
            const k = `${res.name || "Material"}|${u}`;
            mats.set(k, (mats.get(k) || 0) + add);
            if (res.id) matMeta.set(k, res.id);
          }
        }
      }
    }
    pw.gtMaterials = Array.from(mats.entries()).map(([k, q]) => {
      const [name, unit] = k.split("|");
      return { resource_id: matMeta.get(k) || "", name, unit, budgeted: Number(q.toFixed(2)) };
    });
    pw.gtTools = Array.from(tools.keys()).map((k) => {
      const [name, unit] = k.split("|");
      return { resource_id: toolMeta.get(k) || "", name, unit: unit || "un" };
    });

    const fmtList = (m, emptyMsg, decimals = 2) => m.size
      ? `<ul>${Array.from(m.entries()).map(([k, v]) => { const [n, u] = k.split("|"); return `<li><strong>${v.toFixed(decimals)} ${esc(u)}</strong> - ${esc(n)}</li>`; }).join("")}</ul>`
      : `<div class="muted">${emptyMsg}</div>`;
    const fmtToolsList = (m, emptyMsg) => m.size
      ? `<ul>${Array.from(m.keys()).map((k) => `<li><strong>${esc(k.split("|")[0])}</strong></li>`).join("")}</ul>`
      : `<div class="muted">${emptyMsg}</div>`;

    const qObj = fo.proposals?.quotes || {};
    const lg = qObj.logistics_json || {};
    const indItems = Array.isArray(lg.custosIndiretos) ? lg.custosIndiretos.filter((x) => Number(x.qtd || 0) > 0) : [];
    const logLines = indItems.map((x) => `<li><strong>${Number(x.qtd)} ${esc(x.unidade || "un")}</strong> - ${esc(x.nome || "Custo Indireto")}</li>`);

    if ($("pw-erp-dashboard")) {
      $("pw-erp-dashboard").innerHTML = `
        <div class="pw-res-box" style="--rb-bg:#eefbf1;--rb-bd:#bbf7d0;--rb-col:#15803d;">
          <h5><span class="material-symbols-outlined" style="font-size:16px;">inventory_2</span> Materiais</h5>
          ${fmtList(mats, "Sem materiais BOM.", 2)}
        </div>
        <div class="pw-res-box" style="--rb-bg:#fef9e7;--rb-bd:#fde68a;--rb-col:#b45309;">
          <h5><span class="material-symbols-outlined" style="font-size:16px;">construction</span> Ferramentas</h5>
          ${fmtToolsList(tools, "Sem ferramentas BOM.")}
        </div>
        <div class="pw-res-box" style="--rb-bg:#eff6ff;--rb-bd:#bfdbfe;--rb-col:#1d4ed8;">
          <h5><span class="material-symbols-outlined" style="font-size:16px;">groups</span> Mão de Obra</h5>
          ${fmtList(labor, "Sem dias BOM.", 1)}
        </div>
        <div class="pw-res-box" style="--rb-bg:#f5f3ff;--rb-bd:#ddd6fe;--rb-col:#6d28d9;">
          <h5><span class="material-symbols-outlined" style="font-size:16px;">local_shipping</span> Logística</h5>
          ${logLines.length ? `<ul>${logLines.join("")}</ul>` : `<div style="color:#dc2626;font-size:11px;">⚠️ Logística não detalhada</div>`}
        </div>
      `;
    }

    // Per-Activity Area Splitting Cards (Step 3 bottom)
    const { data: existingZones } = await supabase.from("obra_zones").select("*").eq("obra_id", obraId).order("created_at");
    const empOpts = `<option value="">(Selecione um Oficial)</option>` +
      (coreState.employees || []).map((e) => `<option value="${e.id}">${esc(e.full_name)}</option>`).join("");

    pw.activityCards = hired.map((h, idx) => {
      const matched = (existingZones || []).filter((z) => z.activity_name === h.activity_name && (!h.structural_element || z.area_name.includes(h.structural_element)));
      const areas = matched.length
        ? matched.map((z) => ({ area_name: z.area_name, qty: Number(z.planned_qty || 0), assigned_employee_id: z.assigned_employee_id || "", start: z.planned_start_date ? String(z.planned_start_date).slice(0, 10) : "", end: z.planned_end_date ? String(z.planned_end_date).slice(0, 10) : "" }))
        : [{ area_name: h.structural_element || "Zona Única", qty: Number(h.quantity || 0), assigned_employee_id: "", start: $("pw-start-date").value || "", end: $("pw-end-date").value || "" }];
      return { idx, activity_id: h.activity_id || null, activity_name: h.activity_name, element: h.structural_element || "", total_qty: Number(h.quantity || 0), unit: h.unit || "m2", areas };
    });

    function renderPwActivitiesPlanner() {
      const box = $("pw-activities-planner");
      if (!box) return;
      box.innerHTML = pw.activityCards.map((ac, aIdx) => {
        const allocated = ac.areas.reduce((s, x) => s + Number(x.qty || 0), 0);
        const rem = Number((ac.total_qty - allocated).toFixed(2));
        return `<div class="pw-act-card" data-act-idx="${aIdx}">
          <div class="pw-act-head">
            <div>
              <strong style="color:#0056b3;font-size:0.92rem;">${esc(ac.activity_name)}${ac.element ? ` (${esc(ac.element)})` : ""}</strong>
              <div class="muted" style="font-size:11px;">Total Orçamentado: <strong>${ac.total_qty} ${esc(ac.unit)}</strong></div>
            </div>
            <div style="text-align:right;">
              <div class="muted" style="font-size:10px;font-weight:700;">POR DISTRIBUIR</div>
              <strong style="font-size:1rem;color:${Math.abs(rem) < 0.01 ? "#15803d" : "#dc2626"};">${rem} ${esc(ac.unit)}</strong>
            </div>
          </div>
          <div class="pw-act-body">
            ${ac.areas.map((ar, rIdx) => `
              <div class="pw-area-row" data-area-idx="${rIdx}">
                <label class="field"><span>Nome da Área</span><input class="pw-ar-inp" data-k="area_name" value="${esc(ar.area_name)}"></label>
                <label class="field"><span>Qtd</span><input class="pw-ar-inp" data-k="qty" type="number" step="0.01" value="${ar.qty}"></label>
                <label class="field"><span>Atribuir Oficial</span><select class="pw-ar-inp" data-k="assigned_employee_id">${empOpts}</select></label>
                <label class="field"><span>Início</span><input class="pw-ar-inp" data-k="start" type="date" value="${esc(ar.start)}"></label>
                <label class="field"><span>Fim</span><input class="pw-ar-inp" data-k="end" type="date" value="${esc(ar.end)}"></label>
                <button type="button" class="icon-action icon-del" data-pw-del-area="${aIdx}:${rIdx}" title="Remover área"><span class="material-symbols-outlined">delete</span></button>
              </div>
            `).join("")}
            <button type="button" class="pw-add-area-btn" data-pw-add-area="${aIdx}">+ Adicionar Nova Área / Dividir Atividade</button>
          </div>
        </div>`;
      }).join("") || `<p class="muted">Sem atividades contratadas para distribuir.</p>`;

      box.querySelectorAll(".pw-act-card").forEach((card) => {
        const aIdx = Number(card.dataset.actIdx);
        card.querySelectorAll(".pw-area-row").forEach((row) => {
          const rIdx = Number(row.dataset.areaIdx);
          const sel = row.querySelector('select[data-k="assigned_employee_id"]');
          if (sel) sel.value = pw.activityCards[aIdx].areas[rIdx].assigned_employee_id || "";
        });
      });
    }
    pw.renderActivities = renderPwActivitiesPlanner;
    renderPwActivitiesPlanner();

    // Detect Tanking work type (from quote work_type or hired Tanking activities)
    const wtName = String(fo.proposals?.quotes?.work_types?.name || "").toLowerCase();
    const hasTankingActs = hired.some((h) => /\b(aditivo|mws|epel|epem|tanking)\b/i.test(String(h.activity_name || "")));
    pw.isTanking = wtName.includes("tanking") || hasTankingActs;
    pw.fullObra = fo;

    const step3Tab = document.querySelector('.prep-wiz-tab[data-pw-step="3"]');
    if (step3Tab) step3Tab.textContent = pw.isTanking ? "3. Calendário & Assistência" : "3. Alocação de Recursos";
    if ($("pw-activities-planner")) $("pw-activities-planner").hidden = pw.isTanking;
    if ($("pw-tanking-panel")) $("pw-tanking-panel").hidden = !pw.isTanking;
    if ($("pw-tanking-gt-banner")) $("pw-tanking-gt-banner").hidden = !pw.isTanking;

    if (pw.isTanking) {
      if ($("pw-tk-emp")) {
        $("pw-tk-emp").innerHTML = (coreState.employees || [])
          .map((e) => `<option value="${e.id}"${e.id === coreState.employee?.id ? " selected" : ""}>${esc(e.full_name)}</option>`)
          .join("");
      }
      // Compute technical assistance budget from indirect costs
      const techAssistItems = indItems.filter((x) => /assist|visit|desloc|km|hotel|aloj|refei|estadia/i.test(String(x.nome || "")));
      const budgetedIndirect = techAssistItems.reduce((s, x) => s + Number(x.total || (Number(x.qtd || 0) * Number(x.preco || x.custo || 0)) || 0), 0);
      const budgetedVisits = indItems.find((x) => /assist|visit/i.test(String(x.nome || "")))?.qtd || qObj.total_trips || 0;
      if ($("pw-tk-budget-badge")) {
        $("pw-tk-budget-badge").textContent = budgetedVisits ? `Orçamentado: ~${budgetedVisits} visitas` : "Assistência Técnica: Pro-Rata";
      }
      await renderTankingVisitsList(obraId, "pw-tk-visits-list", {
        summaryElId: "pw-tk-costs-summary",
        budgetedIndirect,
        budgetedVisits
      });
    }

    // Step 4 — Full Inline GAS Guia de Transporte (Partial Shipments + History)
    await renderPwGuiaStep();
  }

  function printGuiaPdf({ code, origName, destName, dispatchedBy, driver, items, receiverName, receiverSigUrl }) {
    const w = window.open("", "_blank", "width=840,height=720");
    if (!w) return;
    const logoUrl = `${window.location.origin}/logo-horizontal.png`;
    const matItems = items.filter((i) => !i.isTool);
    const toolItems = items.filter((i) => i.isTool);
    w.document.write(`<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>${esc(code)}</title>
      <style>
        body{font-family:Inter,Arial,sans-serif;margin:36px;color:#1e293b;font-size:13px;}
        .hd{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:3px solid #0056b3;padding-bottom:14px;margin-bottom:20px;}
        .hd-left{display:flex;flex-direction:column;gap:8px;}
        .hd-logo{height:54px;width:auto;max-width:290px;object-fit:contain;object-position:left center;display:block;}
        .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px 14px;margin-bottom:18px;}
        h3{margin:18px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.4px;}
        table{width:100%;border-collapse:collapse;margin-top:6px;}
        th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;}
        th{background:#f1f5f9;font-size:12px;text-transform:uppercase;color:#334155;}
        .tool-hd{color:#b45309;border-bottom:2px solid #f59e0b;padding-bottom:4px;margin-top:24px;}
        .tool-th{background:#fffbeb;color:#92400e;}
        .sigs{display:grid;grid-template-columns:1fr 1fr 1fr;gap:28px;margin-top:96px;text-align:center;align-items:end;}
        .sig-box{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;min-height:72px;}
        .sig-img{max-height:58px;max-width:180px;object-fit:contain;margin-bottom:4px;}
        .sig-line{width:100%;border-top:1px solid #475569;padding-top:6px;font-size:11px;color:#64748b;}
      </style></head><body>
      <div class="hd">
        <div class="hd-left">
          <img src="${logoUrl}" alt="ConcreteCare" class="hd-logo">
          <div>
            <h2 style="margin:0;color:#0056b3;font-size:19px;">Guia de Transporte</h2>
            <div style="color:#64748b;margin-top:2px;font-size:12px;">Documento de Expedição de Materiais &amp; Controlo de Estaleiro</div>
          </div>
        </div>
        <div style="text-align:right;align-self:flex-start;"><strong style="font-size:15px;">${esc(code)}</strong><br><span style="color:#64748b;">${new Date().toLocaleString("pt-PT")}</span></div>
      </div>
      <div class="grid">
        <div><strong>Origem (Carga):</strong><br>${esc(origName)}</div>
        <div><strong>Destino (Obra / Descarga):</strong><br>${esc(destName)}</div>
        <div><strong>Expedido por:</strong><br>${esc(dispatchedBy)}</div>
        <div><strong>Transportado por / Matrícula:</strong><br>${esc(driver || "—")}</div>
      </div>
      ${matItems.length ? `
        <h3 style="color:#0056b3;">1. Materiais / Produtos Transportados</h3>
        <table>
          <thead><tr><th>Material / Artigo</th><th style="width:80px;text-align:center;">Un</th><th style="width:120px;text-align:right;">Quantidade</th></tr></thead>
          <tbody>${matItems.map((i) => `<tr><td>${esc(i.name)}</td><td style="text-align:center;">${esc(i.unit || "un")}</td><td style="text-align:right;"><strong>${Number(i.qty).toFixed(2)}</strong></td></tr>`).join("")}</tbody>
        </table>` : ""}
      ${toolItems.length ? `
        <h3 class="tool-hd">2. Ferramentas &amp; Equipamentos — Afetação a Estaleiro (Controlo Interno)</h3>
        <table>
          <thead><tr><th class="tool-th">Ferramenta / Equipamento</th><th class="tool-th" style="width:80px;text-align:center;">Un</th><th class="tool-th" style="width:120px;text-align:right;">Quantidade</th></tr></thead>
          <tbody>${toolItems.map((i) => `<tr><td>${esc(i.name)}</td><td style="text-align:center;">${esc(i.unit || "un")}</td><td style="text-align:right;"><strong>${Number(i.qty)}</strong></td></tr>`).join("")}</tbody>
        </table>` : ""}
      <div class="sigs">
        <div class="sig-box"><div class="sig-line">Expedido por (${esc(dispatchedBy)})</div></div>
        <div class="sig-box"><div class="sig-line">Motorista / Transportador</div></div>
        <div class="sig-box">
          ${receiverSigUrl ? `<img src="${esc(receiverSigUrl)}" alt="Assinatura Receção" class="sig-img">` : ""}
          <div class="sig-line">${receiverName ? `Recebido por: ${esc(receiverName)}` : "Receção em Obra (Data / Assinatura)"}</div>
        </div>
      </div>
      <script>setTimeout(()=>window.print(),350);</script></body></html>`);
    w.document.close();
  }

  async function renderPwGuiaStep() {
    if (!pw.obraId || !pw.obra) return;
    const [locRes, jobLocRes, allToolsRes] = await Promise.all([
      supabase.from("locations").select("id,name,location_type").eq("status", "active").order("name"),
      supabase.from("locations").select("id,name").eq("obra_id", pw.obraId).maybeSingle(),
      supabase.from("resources").select("id,name,unit,category").in("category", ["tool", "equipment"]).order("name")
    ]);
    const locs = locRes.data || [];
    const warehouses = locs.filter((l) => l.location_type === "warehouse" || l.location_type === "van");
    const originList = warehouses.length ? warehouses : locs;
    const sel = $("pw-gt-origem");
    if (sel) {
      const prev = sel.value;
      sel.innerHTML = originList.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join("");
      if (prev && originList.some((l) => l.id === prev)) {
        sel.value = prev;
      } else {
        const pref = originList.find((l) => /armazem novo|armaz[eé]m/i.test(l.name));
        if (pref) sel.value = pref.id;
      }
    }
    if ($("pw-gt-destino")) $("pw-gt-destino").value = pw.obra.project_name || "";
    if ($("pw-gt-entregue") && !$("pw-gt-entregue").value) {
      $("pw-gt-entregue").value = coreState.employee?.full_name || "Admin";
    }
    if ($("pw-gt-last-pdf")) $("pw-gt-last-pdf").hidden = true;

    pw.allToolsCatalog = allToolsRes.data || [];
    if ($("pw-gt-add-tool-sel")) {
      $("pw-gt-add-tool-sel").innerHTML = `<option value="">-- Ferramenta extra --</option>` +
        pw.allToolsCatalog.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("");
    }

    // Fetch existing movements/guides for this Obra (via obra_id OR destination_location_id)
    const jobLocId = jobLocRes.data?.id || null;
    let movQuery = supabase
      .from("stock_movements")
      .select("id,resource_id,quantity,guide_id,resources(name,unit,category),transport_guides(id,guide_code,dispatched_at,status,dispatched_by_name,transported_by_name,received_by_name,origin:origin_location_id(name))")
      .eq("movement_type", "transfer")
      .order("recorded_at", { ascending: false });
    if (jobLocId) {
      movQuery = movQuery.or(`obra_id.eq.${pw.obraId},destination_location_id.eq.${jobLocId}`);
    } else {
      movQuery = movQuery.eq("obra_id", pw.obraId);
    }
    const { data: movs } = await movQuery;

    const sentMap = new Map();
    const guidesMap = new Map();
    for (const m of movs || []) {
      sentMap.set(m.resource_id, (sentMap.get(m.resource_id) || 0) + Number(m.quantity || 0));
      if (m.transport_guides?.id) {
        if (!guidesMap.has(m.transport_guides.id)) {
          guidesMap.set(m.transport_guides.id, { ...m.transport_guides, items: [] });
        }
        const rCat = String(m.resources?.category || "").toLowerCase();
        guidesMap.get(m.transport_guides.id).items.push({
          name: m.resources?.name || "Material",
          unit: m.resources?.unit || "un",
          qty: Number(m.quantity || 0),
          isTool: rCat === "tool" || rCat === "equipment"
        });
      }
    }
    pw.gtHistory = Array.from(guidesMap.values());
    pw.gtSentMap = sentMap;

    let totalBudgeted = 0, totalSent = 0;
    const matsList = pw.gtMaterials || [];
    $("pw-gt-items-tbody").innerHTML = matsList.map((it) => {
      const sent = Number((sentMap.get(it.resource_id) || 0).toFixed(2));
      const rem = Math.max(0, Number((it.budgeted - sent).toFixed(2)));
      totalBudgeted += it.budgeted;
      totalSent += Math.min(it.budgeted, sent);
      return `<tr>
        <td><strong>${esc(it.name)}</strong></td>
        <td style="text-align:center;color:#64748b;">${esc(it.unit)}</td>
        <td style="text-align:center;font-weight:700;">${it.budgeted}</td>
        <td style="text-align:center;font-weight:700;color:#15803d;">${sent}</td>
        <td style="text-align:center;font-weight:700;color:${rem > 0 ? "#d97706" : "#15803d"};">${rem}</td>
        <td style="text-align:center;">
          <input type="number" step="0.01" min="0" class="pw-gt-qty" data-is-tool="0"
            data-res-id="${esc(it.resource_id)}" data-res-name="${esc(it.name)}" data-res-unit="${esc(it.unit)}"
            value="${rem}"
            style="width:110px;padding:6px 8px;border:2px solid #0056b3;border-radius:6px;text-align:center;font-weight:700;color:#0056b3;font-size:13px;background:#fff;">
        </td>
      </tr>`;
    }).join("") || `<tr><td colspan="6" class="muted" style="text-align:center;padding:18px;">Sem materiais BOM associados às atividades desta obra.</td></tr>`;

    renderPwToolsTable();

    const pct = totalBudgeted > 0 ? Math.min(100, Math.round((totalSent / totalBudgeted) * 100)) : 0;
    if ($("pw-gt-progress-badge")) {
      $("pw-gt-progress-badge").textContent = `Expedido: ${pct}% (${pw.gtHistory.length} guias)`;
    }

    if ($("pw-gt-history")) {
      $("pw-gt-history").innerHTML = pw.gtHistory.length
        ? `<div class="table-wrapper"><table class="data-table">
            <thead><tr><th>Guia</th><th>Data</th><th>Origem</th><th>Motorista</th><th>Artigos</th><th>Estado</th><th>PDF</th></tr></thead>
            <tbody>${pw.gtHistory.map((g, i) => `<tr>
              <td><strong>${esc(g.guide_code)}</strong></td>
              <td>${g.dispatched_at ? new Date(g.dispatched_at).toLocaleDateString("pt-PT") : "—"}</td>
              <td>${esc(g.origin?.name || "—")}</td>
              <td>${esc(g.transported_by_name || "—")}</td>
              <td>${g.items.filter((x) => !x.isTool).length} mat. / ${g.items.filter((x) => x.isTool).length} ferr.</td>
              <td><span class="badge ${g.status === "recebido" ? "badge-ok" : "badge-warn"}">${esc(g.status)}</span></td>
              <td style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
                <button type="button" class="btn-secondary" style="padding:3px 8px;font-size:11px;" data-pw-reprint-gt="${i}">🖨️ PDF</button>
                ${g.status !== "recebido" ? `<button type="button" class="btn-primary" style="padding:3px 8px;font-size:11px;background:#16a34a;border-color:#16a34a;" data-pw-confirm-gt="${g.id}">✓ Confirmar Receção</button>` : ""}
                <button type="button" class="icon-action icon-del" style="color:#dc2626;" data-pw-del-gt="${g.id}" data-pw-del-code="${esc(g.guide_code)}" title="Apagar Guia de Transporte" aria-label="Apagar Guia ${esc(g.guide_code)}"><span class="material-symbols-outlined" style="font-size:18px;">delete</span></button>
              </td>
            </tr>`).join("")}</tbody>
          </table></div>`
        : "Nenhuma guia emitida até ao momento.";
    }
  }

  function renderPwToolsTable() {
    const tbody = $("pw-gt-tools-tbody");
    if (!tbody) return;
    const sentMap = pw.gtSentMap || new Map();
    const list = pw.gtTools || [];
    tbody.innerHTML = list.map((t) => {
      const onSite = Math.round(sentMap.get(t.resource_id) || 0);
      const defSend = onSite > 0 ? 0 : 1;
      return `<tr>
        <td><strong>${esc(t.name)}</strong></td>
        <td style="text-align:center;font-weight:700;color:${onSite > 0 ? "#15803d" : "#64748b"};">${onSite}</td>
        <td style="text-align:center;">
          <input type="number" step="1" min="0" class="pw-gt-qty" data-is-tool="1"
            data-res-id="${esc(t.resource_id)}" data-res-name="${esc(t.name)}" data-res-unit="un"
            value="${defSend}"
            style="width:110px;padding:6px 8px;border:2px solid #d97706;border-radius:6px;text-align:center;font-weight:700;color:#b45309;font-size:13px;background:#fff;">
        </td>
      </tr>`;
    }).join("") || `<tr><td colspan="3" class="muted" style="text-align:center;padding:12px;">Sem ferramentas BOM — use "+ Adicionar" acima para registar ferramentas enviadas.</td></tr>`;
  }

  $("btn-pw-gt-add-tool")?.addEventListener("click", () => {
    const sel = $("pw-gt-add-tool-sel");
    if (!sel?.value) return;
    const found = (pw.allToolsCatalog || []).find((t) => t.id === sel.value);
    if (!found) return;
    pw.gtTools = pw.gtTools || [];
    if (!pw.gtTools.some((x) => x.resource_id === found.id)) {
      pw.gtTools.push({ resource_id: found.id, name: found.name, unit: found.unit || "un" });
      renderPwToolsTable();
    }
    sel.value = "";
  });

  $("pw-activities-planner")?.addEventListener("click", (e) => {
    const addBtn = e.target.closest("[data-pw-add-area]");
    if (addBtn) {
      const aIdx = Number(addBtn.dataset.pwAddArea);
      pw.activityCards[aIdx].areas.push({ area_name: `Zona ${pw.activityCards[aIdx].areas.length + 1}`, qty: 0, assigned_employee_id: "", start: $("pw-start-date").value || "", end: $("pw-end-date").value || "" });
      pw.renderActivities?.();
      return;
    }
    const delBtn = e.target.closest("[data-pw-del-area]");
    if (delBtn) {
      const [aIdx, rIdx] = delBtn.dataset.pwDelArea.split(":").map(Number);
      if (pw.activityCards[aIdx].areas.length > 1) {
        pw.activityCards[aIdx].areas.splice(rIdx, 1);
        pw.renderActivities?.();
      }
    }
  });

  $("pw-activities-planner")?.addEventListener("input", (e) => {
    if (!e.target.classList.contains("pw-ar-inp")) return;
    const card = e.target.closest(".pw-act-card");
    const row = e.target.closest(".pw-area-row");
    if (!card || !row) return;
    const aIdx = Number(card.dataset.actIdx), rIdx = Number(row.dataset.areaIdx), k = e.target.dataset.k;
    pw.activityCards[aIdx].areas[rIdx][k] = e.target.type === "number" ? Number(e.target.value || 0) : e.target.value;
    if (k === "qty") pw.renderActivities?.();
  });

  $("pw-activities-planner")?.addEventListener("change", (e) => {
    if (e.target.tagName !== "SELECT" || !e.target.classList.contains("pw-ar-inp")) return;
    const card = e.target.closest(".pw-act-card");
    const row = e.target.closest(".pw-area-row");
    if (!card || !row) return;
    pw.activityCards[Number(card.dataset.actIdx)].areas[Number(row.dataset.areaIdx)].assigned_employee_id = e.target.value;
  });

  $("btn-pw-add-emp")?.addEventListener("click", async () => {
    if (!pw.obraId) return;
    const { error } = await supabase.from("obra_allocations").insert({
      obra_id: pw.obraId,
      employee_id: $("pw-add-emp").value,
      role: $("pw-add-role").value
    });
    if (error) { alert("Erro: " + error.message); return; }
    await renderPwTeam();
    await coreState.refreshAll?.();
  });

  $("pw-team-tbody")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-pw-del-alloc]");
    if (!btn) return;
    await supabase.from("obra_allocations").delete().eq("id", btn.dataset.pwDelAlloc);
    await renderPwTeam();
    await coreState.refreshAll?.();
  });

  $("pw-photo-upload")?.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !pw.obra) return;
    $("pw-photo-status").textContent = `A carregar ${files.length} ficheiro(s) para o Google Drive...`;
    for (const file of files) {
      const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
      await supabase.functions.invoke("drive-vault", {
        body: {
          action: "upload",
          root: "obras",
          subPath: [`${pw.obra.obra_code} - ${pw.obra.project_name}`.replace(/[\/\\:*?"<>|]/g, " "), "Preparacao"],
          fileName: file.name,
          mimeType: file.type || "image/jpeg",
          fileBase64: b64,
          entityType: "obra",
          entityId: pw.obraId,
          docCategory: "preparacao_foto"
        }
      });
    }
    $("pw-photo-status").textContent = `✓ ${files.length} ficheiro(s) guardado(s) no Google Drive!`;
    e.target.value = "";
  });

  async function savePwProgress({ finish = false } = {}) {
    if (!pw.obraId) return;
    await savePwContacts({ silent: true });
    const patch = {
      planned_start_date: $("pw-start-date").value || null,
      planned_end_date: $("pw-end-date").value || null,
      planning_status: "concluido"
    };
    if (finish && ["adjudicada", "em_preparacao"].includes(pw.obra?.status)) {
      patch.status = "planeada";
    }
    await supabase.from("obras").update(patch).eq("id", pw.obraId);

    const inputs = Array.from(document.querySelectorAll(".pw-chk-inp")).filter((i) => i.value.trim());
    if (inputs.length) {
      const { data: sub } = await supabase.from("checklist_submissions").insert({
        obra_id: pw.obraId,
        phase: "preparacao",
        notes: $("pw-chk-obs")?.value?.trim() || null,
        submitted_by_id: coreState.employee?.id || null
      }).select("id").single();
      if (sub?.id) {
        await supabase.from("checklist_answers").insert(inputs.map((i) => ({
          submission_id: sub.id,
          question_id: i.dataset.qid,
          question_label: i.dataset.qlabel,
          answer_value: i.value.trim()
        })));
      }
    }
    if (!pw.isTanking && Array.isArray(pw.activityCards) && pw.activityCards.length) {
      const zoneRows = [];
      for (const ac of pw.activityCards) {
        for (const ar of ac.areas) {
          if (!ar.area_name?.trim()) continue;
          zoneRows.push({
            obra_id: pw.obraId,
            activity_id: ac.activity_id || null,
            activity_name: ac.activity_name,
            area_name: ar.area_name.trim(),
            unit: ac.unit || "m2",
            planned_qty: Number(ar.qty || 0),
            assigned_employee_id: ar.assigned_employee_id || null,
            planned_start_date: ar.start || null,
            planned_end_date: ar.end || null,
            progress_pct: 0
          });
        }
      }
      if (zoneRows.length) {
        await supabase.from("obra_zones").delete().eq("obra_id", pw.obraId);
        await supabase.from("obra_zones").insert(zoneRows);
      }
    }
    await coreState.refreshAll?.();
  }

  $("btn-pw-save")?.addEventListener("click", async () => {
    await savePwProgress();
    alert("✓ Dados da Preparação guardados!");
  });

  $("btn-pw-next")?.addEventListener("click", async () => {
    if (pw.step < 4) {
      goToPwStep(pw.step + 1);
    } else {
      await savePwProgress({ finish: true });
      $("dlg-preparacao-wizard").close();
    }
  });

  $("btn-pw-emitir-guia")?.addEventListener("click", async () => {
    if (!pw.obraId || !pw.obra) return;
    const items = Array.from(document.querySelectorAll(".pw-gt-qty")).map((inp) => ({
      resource_id: inp.dataset.resId,
      name: inp.dataset.resName || "Material",
      unit: inp.dataset.resUnit || "un",
      qty: Number(inp.value || 0),
      isTool: inp.dataset.isTool === "1"
    })).filter((x) => x.resource_id && x.qty > 0);
    if (!items.length) {
      alert("Indique pelo menos um material ou ferramenta com quantidade superior a 0.");
      return;
    }

    const originId = $("pw-gt-origem")?.value;
    const origName = $("pw-gt-origem")?.selectedOptions?.[0]?.textContent || "Armazém";
    const destName = $("pw-gt-destino")?.value?.trim() || pw.obra.project_name || "Obra";
    const dispatchedBy = $("pw-gt-entregue")?.value?.trim() || coreState.employee?.full_name || "Admin";
    const driver = $("pw-gt-transporte")?.value?.trim() || "";
    if (!originId) { alert("Selecione um local de Origem."); return; }

    const btn = $("btn-pw-emitir-guia");
    btn.disabled = true;
    try {
      // Ensure a destination jobsite location exists for this Obra
      let { data: jobLoc } = await supabase.from("locations").select("id,name").eq("obra_id", pw.obraId).maybeSingle();
      if (!jobLoc?.id) {
        const cleanCode = `JOB-${String(pw.obra.obra_code || pw.obraId).replace(/[^A-Z0-9]/gi, "").slice(-10)}`;
        const { data: created, error: locErr } = await supabase.from("locations").insert({
          location_code: cleanCode,
          location_type: "job_site",
          name: `${destName} (${pw.obra.obra_code})`,
          obra_id: pw.obraId,
          status: "active",
          discharge_address: pw.obra.city || null
        }).select("id,name").single();
        if (locErr) throw locErr;
        jobLoc = created;
      }

      const code = `GT-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}`;
      const { data: gRow, error: gErr } = await supabase.from("transport_guides").insert({
        guide_code: code,
        obra_id: pw.obraId,
        origin_location_id: originId,
        destination_location_id: jobLoc.id,
        dispatched_by_id: coreState.employee?.id || null,
        dispatched_by_name: dispatchedBy,
        transported_by_name: driver || null,
        status: "em_transito"
      }).select("id").single();
      if (gErr) throw gErr;

      const { error: mErr } = await supabase.from("stock_movements").insert(items.map((it) => ({
        movement_type: "transfer",
        guide_id: gRow.id,
        obra_id: pw.obraId,
        origin_location_id: originId,
        destination_location_id: jobLoc.id,
        resource_id: it.resource_id,
        quantity: it.qty,
        is_confirmed: false,
        performed_by_id: coreState.employee?.id || null
      })));
      if (mErr) throw mErr;

      printGuiaPdf({ code, origName, destName, dispatchedBy, driver, items });
      await renderPwGuiaStep();
      if ($("pw-gt-last-pdf")) {
        $("pw-gt-last-pdf").innerHTML = `✓ Guia <strong>${esc(code)}</strong> emitida com ${items.length} artigo(s) e registada em stock!`;
        $("pw-gt-last-pdf").hidden = false;
      }
      await coreState.refreshAll?.();
    } catch (err) {
      alert("Erro ao emitir guia: " + (err.message || err));
    } finally {
      btn.disabled = false;
    }
  });

  $("pw-gt-history")?.addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-pw-del-gt]");
    if (delBtn) {
      const guideId = delBtn.dataset.pwDelGt;
      const code = delBtn.dataset.pwDelCode || "esta guia";
      if (!(await window.erpConfirm(`Apagar a Guia de Transporte ${code} e reverter os movimentos de stock associados?`, "Apagar Guia de Transporte"))) return;
      delBtn.disabled = true;
      try {
        await supabase.from("stock_movements").delete().eq("guide_id", guideId);
        const { error: dErr } = await supabase.from("transport_guides").delete().eq("id", guideId);
        if (dErr) throw dErr;
        await renderPwGuiaStep();
        await coreState.refreshAll?.();
      } catch (err) {
        alert("Erro ao apagar guia: " + (err.message || err));
      } finally {
        delBtn.disabled = false;
      }
      return;
    }

    const confirmBtn = e.target.closest("[data-pw-confirm-gt]");
    if (confirmBtn) {
      openErpGuiaSignDialog(confirmBtn.dataset.pwConfirmGt, pw.obraId);
      return;
    }

    const btn = e.target.closest("[data-pw-reprint-gt]");
    if (!btn) return;
    const g = (pw.gtHistory || [])[Number(btn.dataset.pwReprintGt)];
    if (!g) return;
    printGuiaPdf({
      code: g.guide_code,
      origName: g.origin?.name || "Armazém",
      destName: pw.obra?.project_name || "Obra",
      dispatchedBy: g.dispatched_by_name || "—",
      driver: g.transported_by_name || "",
      items: g.items
    });
  });

  // =========================================================================
  // 5. TANKING DELIVERY GATE (Assinatura Receção Guia -> 50% Invoice + Em Execução)
  // =========================================================================
  let gtSignState = { guideId: null, obraId: null, drawing: false, hasInk: false };

  function initGtSignCanvas() {
    const cv = $("gt-sign-canvas");
    if (!cv || cv.dataset.bound) return;
    cv.dataset.bound = "1";
    const ctx = cv.getContext("2d");
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const getPos = (ev) => {
      const r = cv.getBoundingClientRect();
      return { x: ((ev.clientX - r.left) / r.width) * cv.width, y: ((ev.clientY - r.top) / r.height) * cv.height };
    };
    cv.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      cv.setPointerCapture(ev.pointerId);
      gtSignState.drawing = true;
      gtSignState.hasInk = true;
      const p = getPos(ev);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
    });
    cv.addEventListener("pointermove", (ev) => {
      if (!gtSignState.drawing) return;
      const p = getPos(ev);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    });
    const stop = () => { gtSignState.drawing = false; };
    cv.addEventListener("pointerup", stop);
    cv.addEventListener("pointercancel", stop);

    $("btn-gt-sign-clear")?.addEventListener("click", () => {
      ctx.clearRect(0, 0, cv.width, cv.height);
      gtSignState.hasInk = false;
    });
    $("dlg-gt-sign")?.addEventListener("close", (e) => { e.currentTarget.returnValue = ""; });
    $("btn-gt-sign-submit")?.addEventListener("click", async () => {
      const name = ($("gt-sign-name")?.value || "").trim();
      const role = ($("gt-sign-role")?.value || "").trim();
      if (!name) { alert("Indique o nome de quem recebe os materiais em obra."); return; }
      const btn = $("btn-gt-sign-submit");
      btn.disabled = true;
      try {
        const sigDataUrl = gtSignState.hasInk ? cv.toDataURL("image/png") : null;
        await confirmTransportGuideDelivery(gtSignState.guideId, gtSignState.obraId, name, role, sigDataUrl);
        $("dlg-gt-sign").close();
        await renderPwGuiaStep();
        await coreState.refreshAll?.();
      } catch (err) {
        alert("Erro ao confirmar receção: " + (err.message || err));
      } finally {
        btn.disabled = false;
      }
    });
  }

  function openErpGuiaSignDialog(guideId, obraId) {
    initGtSignCanvas();
    gtSignState = { guideId, obraId, drawing: false, hasInk: false };
    const cv = $("gt-sign-canvas");
    if (cv) cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
    if ($("gt-sign-name")) $("gt-sign-name").value = "";
    if ($("gt-sign-role")) $("gt-sign-role").value = "";
    $("dlg-gt-sign")?.showModal();
  }

  async function confirmTransportGuideDelivery(guideId, obraId, receivedByName, receiverRole = "", signatureDataUrl = null) {
    const nowIso = new Date().toISOString();
    let sigDocId = null;
    if (signatureDataUrl) {
      try {
        const blob = await (await fetch(signatureDataUrl)).blob();
        const path = `signatures/gt-${guideId}.png`;
        const { error: upErr } = await supabase.storage.from("field-task-photos").upload(path, blob, { upsert: true, contentType: "image/png" });
        if (!upErr) {
          const { data: doc } = await supabase.from("documents").insert({
            entity_type: "guide",
            entity_id: guideId,
            doc_category: "assinatura_rececao_guia",
            storage_provider: "supabase_storage",
            storage_bucket: "field-task-photos",
            storage_path: path,
            file_name: `gt-${guideId}.png`,
            mime_type: "image/png",
            uploaded_by: coreState.employee?.id || null
          }).select("id").single();
          sigDocId = doc?.id || null;
        }
      } catch (_) {}
    }

    const { error: gErr } = await supabase.from("transport_guides").update({
      status: "recebido",
      received_by_name: receivedByName || "Cliente",
      receiver_role: receiverRole || null,
      receiver_signature_doc_id: sigDocId,
      received_at: nowIso
    }).eq("id", guideId);
    if (gErr) throw gErr;

    await supabase.from("stock_movements").update({ is_confirmed: true }).eq("guide_id", guideId);

    const { data: fo } = await supabase
      .from("obras")
      .select("id,obra_code,project_name,status,proposals(id,proposal_code,total_value)")
      .eq("id", obraId)
      .single();

    if (fo && ["adjudicada", "em_preparacao", "planeada"].includes(fo.status)) {
      await supabase.from("obras").update({
        status: "em_execucao",
        logistics_status: "concluido",
        actual_start_date: new Date().toISOString().slice(0, 10)
      }).eq("id", obraId);

      // Signal Finance to issue the remaining 50% invoice & create pending invoice record if not yet created
      const totalVal = Number(fo.proposals?.total_value || 0);
      const halfVal = totalVal > 0 ? Number((totalVal * 0.5).toFixed(2)) : 0;
      const invCode = `FAT-50-${String(fo.obra_code || "OB").replace(/^OBRA-|^OBR-/i, "")}`;

      const { data: existingInv } = await supabase.from("invoices").select("id").eq("invoice_code", invCode).maybeSingle();
      if (!existingInv && halfVal > 0) {
        await supabase.from("invoices").insert({
          invoice_code: invCode,
          obra_id: obraId,
          description: `Restantes 50% — Materiais Rececionados em Obra (${fo.project_name})`,
          amount: halfVal,
          issued_at: new Date().toISOString().slice(0, 10),
          status: "pendente_toconline",
          created_by_id: coreState.employee?.id || null
        });
      }

      await supabase.from("notifications").insert([
        {
          recipient_role: "office",
          title: `💰 Emitir Fatura 50% Restantes — ${fo.project_name}`,
          message: `Receção de materiais confirmada por ${receivedByName}. Emitir fatura dos restantes 50%${halfVal > 0 ? ` (${halfVal.toFixed(2)} € s/ IVA)` : ""}. Obra movida para Em Execução.`,
          action_route: "financeiro"
        },
        {
          recipient_role: "admin",
          title: `🚀 Obra em Execução — ${fo.project_name}`,
          message: `Materiais confirmados em obra por ${receivedByName}. Fatura dos 50% sinalizada ao Financeiro.`,
          action_route: "obras"
        }
      ]);

      alert(`✓ Receção confirmada!\n• Fatura dos restantes 50% sinalizada ao Financeiro.\n• Obra "${fo.project_name}" movida para Em Execução.`);
    } else {
      alert("✓ Receção da Guia de Transporte confirmada!");
    }
  }

  // =========================================================================
  // 6. TANKING VISITS CALENDAR + DUAL GOOGLE CALENDAR SYNC + VISIT EXPENSES
  // =========================================================================
  async function syncVisitToGoogleCalendar(visitId, action = "upsert") {
    try {
      const { data, error } = await supabase.functions.invoke("tanking-calendar-sync", {
        body: {
          visitId,
          action,
          callerEmail: coreState.employee?.email || ""
        }
      });
      if (error) return { ok: false, error: error.message };
      return data || { ok: false };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  }

  async function renderTankingVisitsList(obraId, containerId, opts = {}) {
    const box = $(containerId);
    if (!box || !obraId) return;

    const [vRes, cRes] = await Promise.all([
      supabase
        .from("tanking_visits")
        .select("*,employees:assigned_employee_id(id,full_name,email)")
        .eq("obra_id", obraId)
        .order("scheduled_start", { ascending: true }),
      supabase
        .from("obra_indirect_costs")
        .select("id,visit_id,cost_category,actual_amount,notes,recorded_at")
        .eq("obra_id", obraId)
        .not("visit_id", "is", null)
    ]);

    const visits = vRes.data || [];
    const costs = cRes.data || [];
    const costByVisit = new Map();
    let totalSpent = 0;
    for (const c of costs) {
      const amt = Number(c.actual_amount || 0);
      totalSpent += amt;
      costByVisit.set(c.visit_id, (costByVisit.get(c.visit_id) || 0) + amt);
    }

    if (opts.summaryElId && $(opts.summaryElId)) {
      const activeVisits = visits.filter((v) => v.status !== "cancelado");
      const pendingClient = visits.filter((v) => v.status === "pendente_confirmacao").length;
      const completed = visits.filter((v) => v.status === "concluido").length;
      const offeredCnt = activeVisits.filter((v) => v.is_offered).length;
      $(opts.summaryElId).innerHTML = `
        <div style="background:#fff;border:1px solid #bae6fd;border-radius:6px;padding:8px 10px;">
          <div class="muted" style="font-size:10.5px;font-weight:700;">VISITAS AGENDADAS</div>
          <strong style="font-size:1rem;color:#0369a1;">${activeVisits.length}${opts.budgetedVisits ? ` / ~${opts.budgetedVisits}` : ""}</strong>
          <div class="muted" style="font-size:11px;">${completed} concluídas${pendingClient ? ` • <span style="color:#d97706;font-weight:700;">${pendingClient} pedido(s) cliente</span>` : ""}</div>
        </div>
        <div style="background:#fff;border:1px solid #bae6fd;border-radius:6px;padding:8px 10px;">
          <div class="muted" style="font-size:10.5px;font-weight:700;">CUSTOS INDIRETOS REAIS</div>
          <strong style="font-size:1rem;color:#b45309;">${totalSpent.toFixed(2)} €</strong>
          <div class="muted" style="font-size:11px;">${opts.budgetedIndirect ? `Orç: ${Number(opts.budgetedIndirect).toFixed(2)} €` : "Deslocações, hotéis, refeições"}</div>
        </div>
        <div style="background:#fff;border:1px solid #bae6fd;border-radius:6px;padding:8px 10px;">
          <div class="muted" style="font-size:10.5px;font-weight:700;">ASSISTÊNCIA OFERECIDA</div>
          <strong style="font-size:1rem;color:#6d28d9;">${offeredCnt} visita(s)</strong>
          <div class="muted" style="font-size:11px;">Custos rastreados; omitida em Autos</div>
        </div>
      `;
    }

    const typeLabel = (t) => t === "betonagem" ? "🚛 Betonagem" : t === "juntas" ? "🔧 Juntas" : "👷 Assistência";
    const statusBadge = (s) => {
      if (s === "pendente_confirmacao") return `<span class="badge badge-warn">⏳ Pedido Cliente</span>`;
      if (s === "confirmado") return `<span class="badge badge-ok">✓ Confirmado</span>`;
      if (s === "em_curso") return `<span class="badge" style="background:#dbeafe;color:#1d4ed8;">🔵 Em Curso</span>`;
      if (s === "concluido") return `<span class="badge badge-ok">✅ Concluído</span>`;
      return `<span class="badge badge-neutral">✕ Cancelado</span>`;
    };

    box.innerHTML = visits.map((v) => {
      const dt = v.scheduled_start ? new Date(v.scheduled_start).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
      const vCost = costByVisit.get(v.id) || 0;
      const gcalBadges = [
        v.google_tech_event_id ? `<span title="Sincronizado no Google Calendar do Técnico" style="font-size:10.5px;background:#dcfce7;color:#166534;padding:2px 6px;border-radius:10px;font-weight:700;">📅 Técnico ✓</span>` : "",
        v.google_ops_event_id ? `<span title="Sincronizado no Google Calendar de Operações" style="font-size:10.5px;background:#dbeafe;color:#1e40af;padding:2px 6px;border-radius:10px;font-weight:700;">📅 Operações ✓</span>` : ""
      ].filter(Boolean).join(" ");

      const billingTag = v.is_offered
        ? `<span style="font-size:11px;background:#fef3c7;color:#92400e;padding:2px 7px;border-radius:10px;font-weight:700;">🎁 Oferecida (s/ Auto)</span>`
        : (v.auto_id
          ? `<span style="font-size:11px;background:#dcfce7;color:#166534;padding:2px 7px;border-radius:10px;font-weight:700;">✓ Faturada em Auto</span>`
          : `<span style="font-size:11px;background:#f1f5f9;color:#334155;padding:2px 7px;border-radius:10px;font-weight:700;">💶 Pro-Rata: ${Number(v.billable_unit_price || 0).toFixed(2)} €</span>`);

      return `<div class="card" style="padding:10px 12px;border-left:4px solid ${v.status === "pendente_confirmacao" ? "#f59e0b" : v.status === "cancelado" ? "#94a3b8" : "#0056b3"};opacity:${v.status === "cancelado" ? "0.65" : "1"};">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:6px;">
          <div>
            <strong>${typeLabel(v.visit_type)}</strong> — <strong>${esc(dt)}</strong> ${statusBadge(v.status)}
            <div class="muted" style="font-size:11.5px;margin-top:3px;">
              ${v.predicted_element ? `Elemento: <strong>${esc(v.predicted_element)}</strong> • ` : ""}
              ${v.predicted_qty ? `Previsto: <strong>${Number(v.predicted_qty)} ${esc(v.predicted_unit || "m3")}</strong> • ` : ""}
              Técnico: <strong>${esc(v.employees?.full_name || "Por atribuir")}</strong>
              ${v.requested_by === "client" ? ` • <em>Pedido por ${esc(v.requested_by_name || v.requested_by_email || "Cliente")}</em>` : ""}
            </div>
            ${v.notes ? `<div style="font-size:11.5px;color:#475569;margin-top:2px;">📝 ${esc(v.notes)}</div>` : ""}
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
            ${billingTag}
            ${gcalBadges}
            <span style="font-size:11px;color:#b45309;font-weight:700;">Custos: ${vCost.toFixed(2)} €</span>
          </div>
        </div>
        ${v.status !== "cancelado" ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px solid #f1f5f9;">
          ${v.status === "pendente_confirmacao" ? `<button type="button" class="btn-primary" style="font-size:11px;padding:4px 9px;background:#16a34a;border-color:#16a34a;" data-tk-action="confirm" data-tk-id="${v.id}" data-tk-obra="${obraId}" data-tk-box="${containerId}">✓ Confirmar &amp; Google Calendar</button>` : ""}
          ${v.status === "confirmado" || v.status === "em_curso" ? `<button type="button" class="btn-secondary" style="font-size:11px;padding:4px 9px;" data-tk-action="complete" data-tk-id="${v.id}" data-tk-obra="${obraId}" data-tk-box="${containerId}">✅ Marcar Concluída</button>` : ""}
          <button type="button" class="btn-secondary" style="font-size:11px;padding:4px 9px;" data-tk-action="sync" data-tk-id="${v.id}" data-tk-obra="${obraId}" data-tk-box="${containerId}">🔄 Sync GCal</button>
          <button type="button" class="btn-secondary" style="font-size:11px;padding:4px 9px;" data-tk-action="cost" data-tk-id="${v.id}" data-tk-obra="${obraId}" data-tk-box="${containerId}">🧾 + Custo Visita</button>
          <button type="button" class="btn-secondary" style="font-size:11px;padding:4px 9px;" data-tk-action="toggle-offer" data-tk-id="${v.id}" data-tk-val="${v.is_offered ? "false" : "true"}" data-tk-obra="${obraId}" data-tk-box="${containerId}">${v.is_offered ? "💶 Tornar Faturável" : "🎁 Marcar Oferecida"}</button>
          <button type="button" class="btn-danger-sm" style="font-size:11px;padding:4px 9px;" data-tk-action="cancel" data-tk-id="${v.id}" data-tk-obra="${obraId}" data-tk-box="${containerId}">✕ Cancelar</button>
        </div>` : ""}
      </div>`;
    }).join("") || `<p class="muted" style="margin:4px 0;">Sem visitas ou betonagens agendadas. Clique em "+ Agendar Visita / Betonagem" ou aguarde pedido do cliente no Portal.</p>`;
  }

  async function saveNewTankingVisit({ obraId, type, startLocal, empId, elem, qty, unit, price, notes, isOffered, listBoxId, summaryElId }) {
    if (!obraId || !startLocal) { alert("Indique a data e hora da visita."); return false; }
    const startIso = new Date(startLocal).toISOString();
    const endIso = new Date(new Date(startLocal).getTime() + 3 * 3600 * 1000).toISOString();

    const { data: created, error } = await supabase.from("tanking_visits").insert({
      obra_id: obraId,
      visit_type: type || "betonagem",
      status: "confirmado",
      requested_by: "internal",
      requested_by_name: coreState.employee?.full_name || "Admin",
      requested_by_email: coreState.employee?.email || null,
      assigned_employee_id: empId || coreState.employee?.id || null,
      scheduled_start: startIso,
      scheduled_end: endIso,
      predicted_element: elem || null,
      predicted_qty: qty ? Number(qty) : null,
      predicted_unit: unit || "m3",
      billable_unit_price: Number(price || 0),
      is_offered: Boolean(isOffered),
      notes: notes || null
    }).select("id").single();

    if (error) { alert("Erro ao agendar visita: " + error.message); return false; }

    const syncRes = await syncVisitToGoogleCalendar(created.id, "upsert");
    await renderTankingVisitsList(obraId, listBoxId, summaryElId ? { summaryElId } : {});
    const techMsg = syncRes?.techCalendar?.synced ? "Técnico ✓" : `Técnico (${syncRes?.techCalendar?.reason || syncRes?.techCalendar?.error || "pendente"})`;
    const opsMsg = syncRes?.opsCalendar?.synced ? "Operações ✓" : `Operações (${syncRes?.opsCalendar?.reason || syncRes?.opsCalendar?.error || "pendente"})`;
    alert(`✓ Visita agendada!\nGoogle Calendar: ${techMsg} | ${opsMsg}`);
    return true;
  }

  // Prep Wizard Tanking Visit form bindings
  $("btn-pw-tk-add-toggle")?.addEventListener("click", () => {
    $("pw-tk-add-form").hidden = !$("pw-tk-add-form").hidden;
  });
  $("btn-pw-tk-cancel")?.addEventListener("click", () => { $("pw-tk-add-form").hidden = true; });
  $("btn-pw-tk-save")?.addEventListener("click", async () => {
    const ok = await saveNewTankingVisit({
      obraId: pw.obraId,
      type: $("pw-tk-type").value,
      startLocal: $("pw-tk-start").value,
      empId: $("pw-tk-emp").value,
      elem: $("pw-tk-elem").value,
      qty: $("pw-tk-qty").value,
      unit: $("pw-tk-unit").value,
      price: $("pw-tk-price").value,
      notes: $("pw-tk-notes").value.trim(),
      isOffered: $("pw-tk-offered").checked,
      listBoxId: "pw-tk-visits-list",
      summaryElId: "pw-tk-costs-summary"
    });
    if (ok) $("pw-tk-add-form").hidden = true;
  });

  // Obra Modal Betonagem tab Tanking Visit form bindings
  $("btn-obra-add-visit-toggle")?.addEventListener("click", () => {
    $("obra-visit-add-form").hidden = !$("obra-visit-add-form").hidden;
  });
  $("btn-ov-cancel")?.addEventListener("click", () => { $("obra-visit-add-form").hidden = true; });
  $("btn-ov-save")?.addEventListener("click", async () => {
    const ok = await saveNewTankingVisit({
      obraId: coreState.activeObraId,
      type: $("ov-type").value,
      startLocal: $("ov-start").value,
      empId: $("ov-emp").value,
      elem: $("ov-elem").value,
      qty: $("ov-qty").value,
      unit: $("ov-unit").value,
      price: $("ov-price").value,
      notes: $("ov-notes").value.trim(),
      isOffered: $("ov-offered").checked,
      listBoxId: "obra-visits-list"
    });
    if (ok) $("obra-visit-add-form").hidden = true;
  });

  // Shared delegated click handler for visit cards in both Prep Wizard and Obra Modal
  async function handleTankingVisitAction(e) {
    const btn = e.target.closest("[data-tk-action]");
    if (!btn) return;
    const action = btn.dataset.tkAction;
    const id = btn.dataset.tkId;
    const obraId = btn.dataset.tkObra;
    const boxId = btn.dataset.tkBox;
    const sumId = boxId === "pw-tk-visits-list" ? "pw-tk-costs-summary" : null;

    if (action === "confirm") {
      await supabase.from("tanking_visits").update({
        status: "confirmado",
        assigned_employee_id: coreState.employee?.id || null
      }).eq("id", id);
      const syncRes = await syncVisitToGoogleCalendar(id, "upsert");
      await renderTankingVisitsList(obraId, boxId, sumId ? { summaryElId: sumId } : {});
      alert(`✓ Visita confirmada e sincronizada com Google Calendar!\nTécnico: ${syncRes?.techCalendar?.synced ? "✓" : "—"} | Operações: ${syncRes?.opsCalendar?.synced ? "✓" : "—"}`);
    } else if (action === "complete") {
      await supabase.from("tanking_visits").update({ status: "concluido" }).eq("id", id);
      await renderTankingVisitsList(obraId, boxId, sumId ? { summaryElId: sumId } : {});
    } else if (action === "sync") {
      const syncRes = await syncVisitToGoogleCalendar(id, "upsert");
      await renderTankingVisitsList(obraId, boxId, sumId ? { summaryElId: sumId } : {});
      alert(`Google Calendar Sync:\n• Técnico: ${syncRes?.techCalendar?.synced ? "Sincronizado ✓" : (syncRes?.techCalendar?.reason || syncRes?.techCalendar?.error || "Não sincronizado")}\n• Operações: ${syncRes?.opsCalendar?.synced ? "Sincronizado ✓" : (syncRes?.opsCalendar?.reason || syncRes?.opsCalendar?.error || "Não sincronizado")}`);
    } else if (action === "toggle-offer") {
      const val = btn.dataset.tkVal === "true";
      await supabase.from("tanking_visits").update({ is_offered: val }).eq("id", id);
      await renderTankingVisitsList(obraId, boxId, sumId ? { summaryElId: sumId } : {});
    } else if (action === "cost") {
      const cat = await window.erpPrompt("Categoria do custo (Deslocação/Km, Hotel, Refeição, Portagens, Outro):", "Deslocação/Km", "Registar Custo da Visita");
      if (cat === null) return;
      const amtStr = await window.erpPrompt(`Valor real (€) para "${cat}":`, "0", "Valor do Custo");
      if (amtStr === null) return;
      const amt = Number(String(amtStr).replace(",", "."));
      if (!(amt >= 0)) { await window.erpAlert("Valor inválido."); return; }
      const notes = (await window.erpPrompt("Notas / Referência da fatura (opcional):", "", "Notas do Custo")) || "";
      await supabase.from("obra_indirect_costs").insert({
        obra_id: obraId,
        visit_id: id,
        cost_category: cat.trim() || "Outro",
        actual_amount: amt,
        notes: `${cat.trim()}${notes ? ` — ${notes}` : ""}`,
        recorded_by_id: coreState.employee?.id || null
      });
      await renderTankingVisitsList(obraId, boxId, sumId ? { summaryElId: sumId } : {});
    } else if (action === "cancel") {
      if (!(await window.erpConfirm("Cancelar esta visita e removê-la do Google Calendar?", "Cancelar Visita"))) return;
      await supabase.from("tanking_visits").update({ status: "cancelado" }).eq("id", id);
      await syncVisitToGoogleCalendar(id, "delete");
      await renderTankingVisitsList(obraId, boxId, sumId ? { summaryElId: sumId } : {});
    }
  }

  $("pw-tk-visits-list")?.addEventListener("click", handleTankingVisitAction);
  $("obra-visits-list")?.addEventListener("click", handleTankingVisitAction);

  window.openPreparacaoWizard = openPreparacaoWizard;
}
