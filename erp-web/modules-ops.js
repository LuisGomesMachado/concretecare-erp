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
      supabase.from("concrete_pours").select("*").eq("obra_id", obraId).order("recorded_at", { ascending: false }).limit(50),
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

    // Betonagens (ATC)
    const pours = pRes.data || [];
    const totalM3 = pours.reduce((s, p) => s + Number(p.volume_m3 || 0), 0);
    $("dlg-pours-list").innerHTML = (pours.length ? `<div class="muted" style="font-size:12px;font-weight:700;">Total Betonado: ${totalM3.toFixed(1)} m³ (${pours.length} camiões)</div>` : "") +
      (pours.map((p) => `
        <div class="alloc-row">
          <span>🚛 <strong>${esc(p.truck_plate || "Camião")}</strong> • ${Number(p.volume_m3)} m³ ${p.concrete_type ? `(${esc(p.concrete_type)})` : ""}</span>
          <span class="muted">${esc(p.arrival_time || "")}</span>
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
    if (!o || !confirm(`Abrir uma Garantia ligada à obra "${o.obra_code} — ${o.project_name}"?`)) return;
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
      movement_type: "transferencia",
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
  const pw = { obraId: null, obra: null, step: 1, teoDays: 0 };

  function goToPwStep(step) {
    pw.step = step;
    [1, 2, 3, 4].forEach((n) => {
      const el = $(`pw-step-${n}`);
      if (el) el.hidden = n !== step;
    });
    document.querySelectorAll("[data-pw-step]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.pwStep) === step);
    });
    if ($("btn-pw-next")) {
      $("btn-pw-next").textContent = step < 4 ? "Prosseguir ➔" : "✓ Concluir Planeamento";
    }
  }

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
    const [fullObraRes, qChkRes, clientCntsRes] = await Promise.all([
      supabase.from("obras").select("*,processes(id,process_code,address,city,latitude,longitude,primary_contact_id,site_manager_contact_id),proposals(id,proposal_code,quote_id,quotes(teo_days,team_size))").eq("id", obraId).single(),
      supabase.from("checklist_questions").select("id,question_text,answer_type,phase").eq("is_active", true).order("sort_order"),
      obra.client_id ? supabase.from("contacts").select("id,full_name,job_role,email,phone").eq("client_id", obra.client_id).limit(10) : Promise.resolve({ data: [] })
    ]);

    const fo = fullObraRes.data || obra;
    const pcCode = fo.proposals?.proposal_code || obra.obra_code;
    $("pw-sub").textContent = `${obra.clients?.name || "Sem cliente"} | Ref: ${pcCode}`;

    // 1A. Contacts card
    const cnts = clientCntsRes.data || [];
    const dir = cnts.find((c) => c.id === fo.processes?.primary_contact_id) || cnts[0] || null;
    const enc = cnts.find((c) => c.id === fo.processes?.site_manager_contact_id) || (cnts.length > 1 ? cnts[1] : null);
    $("pw-contacts").innerHTML = `
      <div style="margin-bottom:10px;">
        <strong>Diretor de Obra:</strong> ${esc(dir?.full_name || "S/ Contacto")}<br>
        ✉️ ${dir?.email ? `<a href="mailto:${esc(dir.email)}">${esc(dir.email)}</a>` : "S/ Email"} | 📱 ${dir?.phone ? `<a href="tel:${esc(dir.phone)}">${esc(dir.phone)}</a>` : "S/ Tel"}
      </div>
      <div>
        <strong>Encarregado (Cliente):</strong> ${esc(enc?.full_name || "—")}<br>
        ✉️ ${enc?.email ? `<a href="mailto:${esc(enc.email)}">${esc(enc.email)}</a>` : "S/ Email"} | 📱 ${enc?.phone ? `<a href="tel:${esc(enc.phone)}">${esc(enc.phone)}</a>` : "S/ Tel"}
      </div>
    `;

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

    // 4. Step 4 — BOM Material Summary
    const actIds = [...new Set(hired.map((h) => h.activity_id).filter(Boolean))];
    if (actIds.length) {
      const { data: recs } = await supabase.from("activity_recipes").select("activity_id,qty_per_unit,resources(name,unit,category)").in("activity_id", actIds);
      const totals = new Map();
      for (const h of hired) {
        if (!h.activity_id) continue;
        for (const r of (recs || []).filter((x) => x.activity_id === h.activity_id && x.resources?.category === "material")) {
          const k = `${r.resources.name}|${r.resources.unit}`;
          totals.set(k, (totals.get(k) || 0) + Number(h.quantity || 0) * Number(r.qty_per_unit || 0));
        }
      }
      $("pw-bom-list").innerHTML = Array.from(totals.entries()).map(([k, q]) => {
        const [name, unit] = k.split("|");
        return `<div class="alloc-row"><strong>${esc(name)}</strong><span>${q.toFixed(2)} ${esc(unit)}</span></div>`;
      }).join("") || `<p class="muted">Sem materiais BOM associados às atividades.</p>`;
    } else {
      $("pw-bom-list").innerHTML = `<p class="muted">Sem materiais BOM calculados.</p>`;
    }
  }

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

  async function savePwProgress() {
    if (!pw.obraId) return;
    await supabase.from("obras").update({
      planned_start_date: $("pw-start-date").value || null,
      planned_end_date: $("pw-end-date").value || null,
      planning_status: "concluido"
    }).eq("id", pw.obraId);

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
      await savePwProgress();
      $("dlg-preparacao-wizard").close();
    }
  });

  $("btn-pw-open-guide")?.addEventListener("click", () => {
    $("dlg-preparacao-wizard").close();
    $("btn-new-guide")?.click();
  });

  window.openPreparacaoWizard = openPreparacaoWizard;
}
