// ConcreteCare ERP — Sprint 3: Autos de Medição PDF, Engenharia CRUD, RH SISO Queue & Create Employee + Drive HR Folder

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtEur = (v) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(Number(v || 0));

export function initSprint3Modules(supabase, coreState) {
  // 1. AUTO DE MEDIÇÃO (+ PRINTABLE PDF + TANKING PRO-RATA VISITS)
  async function loadAutoTankingPreview(obraId) {
    const box = $("am-tanking-preview");
    if (!box || !obraId) return;
    const [vRes, pRes, cRes] = await Promise.all([
      supabase.from("tanking_visits").select("id,visit_type,status,scheduled_start,predicted_element,is_offered,billable_unit_price,auto_id").eq("obra_id", obraId).neq("status", "cancelado").order("scheduled_start"),
      supabase.from("concrete_pours").select("volume_m3").eq("obra_id", obraId),
      supabase.from("obra_indirect_costs").select("visit_id,actual_amount").eq("obra_id", obraId).not("visit_id", "is", null)
    ]);
    const visits = vRes.data || [];
    const pours = pRes.data || [];
    const costs = cRes.data || [];
    if (!visits.length && !pours.length) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }

    const totalM3 = pours.reduce((s, p) => s + Number(p.volume_m3 || 0), 0);
    const unbilledBillable = visits.filter((v) => !v.is_offered && !v.auto_id);
    const offeredVisits = visits.filter((v) => v.is_offered);
    const offeredCostTotal = costs
      .filter((c) => offeredVisits.some((v) => v.id === c.visit_id))
      .reduce((s, c) => s + Number(c.actual_amount || 0), 0);
    const totalVisitBillable = unbilledBillable.reduce((s, v) => s + Number(v.billable_unit_price || 0), 0);

    box.hidden = false;
    box.innerHTML = `
      <div style="font-weight:700;color:#0056b3;margin-bottom:6px;">💧 Resumo Tanking &amp; Assistência Técnica (Pro-Rata)</div>
      <div style="margin-bottom:6px;">Betonado em obra: <strong>${totalM3.toFixed(1)} m³</strong> (${pours.length} camiões)</div>
      ${unbilledBillable.length ? `
        <div style="margin-bottom:6px;">
          <div style="font-weight:600;margin-bottom:4px;">Visitas faturáveis pendentes de Auto (${unbilledBillable.length}):</div>
          ${unbilledBillable.map((v) => `
            <label style="display:flex;align-items:center;gap:6px;margin:2px 0;font-weight:400;cursor:pointer;">
              <input type="checkbox" class="am-tk-visit-cb" value="${v.id}" data-price="${Number(v.billable_unit_price || 0)}" checked>
              <span>${new Date(v.scheduled_start).toLocaleDateString("pt-PT")} — ${esc(v.visit_type)} ${v.predicted_element ? `(${esc(v.predicted_element)})` : ""} — <strong>${fmtEur(v.billable_unit_price)}</strong></span>
            </label>
          `).join("")}
          <button type="button" id="btn-am-apply-visits" class="btn-secondary" style="margin-top:6px;font-size:11.5px;padding:4px 10px;">+ Somar Visitas Selecionadas (${fmtEur(totalVisitBillable)})</button>
        </div>
      ` : `<div class="muted">Sem visitas pro-rata pendentes de faturar.</div>`}
      ${offeredVisits.length ? `<div style="margin-top:6px;color:#92400e;background:#fef3c7;padding:5px 8px;border-radius:6px;">🎁 <strong>${offeredVisits.length} visita(s) oferecida(s)</strong> (omitidas do Auto; custos internos rastreados: <strong>${fmtEur(offeredCostTotal)}</strong>).</div>` : ""}
    `;

    $("btn-am-apply-visits")?.addEventListener("click", () => {
      const sum = Array.from(document.querySelectorAll(".am-tk-visit-cb:checked"))
        .reduce((s, cb) => s + Number(cb.dataset.price || 0), 0);
      const cur = Number($("am-val").value || 0);
      $("am-val").value = (cur + sum).toFixed(2);
    });
  }

  $("btn-new-auto")?.addEventListener("click", async () => {
    $("form-auto-medicao").reset();
    $("am-obra").innerHTML = (coreState.obras || []).map((o) => `<option value="${o.id}">${esc(o.obra_code)} — ${esc(o.project_name)}</option>`).join("");
    $("dlg-auto-medicao").showModal();
    if ($("am-obra").value) await loadAutoTankingPreview($("am-obra").value);
  });

  $("am-obra")?.addEventListener("change", () => loadAutoTankingPreview($("am-obra").value));

  $("form-auto-medicao")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const obraId = $("am-obra").value;
    const obra = (coreState.obras || []).find((o) => o.id === obraId);
    const num = Number($("am-num").value || 1);
    const val = Number($("am-val").value || 0);
    const ded = Number($("am-ded").value || 0);
    const net = Math.max(0, Number((val - ded).toFixed(2)));
    const code = `AUTO-${String(obra?.obra_code || "OB").replace(/^OBRA-|^OBR-/i, "")}-${String(num).padStart(2, "0")}`;

    const { data: autoRow, error } = await supabase.from("measurement_autos").insert({
      auto_code: code,
      obra_id: obraId,
      auto_number: num,
      period_value: val,
      deposit_deduction: ded,
      net_value: net,
      notes: $("am-notes").value.trim() || null,
      created_by_id: coreState.employee?.id || null
    }).select("id").single();
    if (error) { alert("Erro ao registar Auto: " + error.message); return; }

    // Mark selected pro-rata billable Tanking visits as billed in this Auto
    const checkedVisitIds = Array.from(document.querySelectorAll(".am-tk-visit-cb:checked")).map((cb) => cb.value);
    if (checkedVisitIds.length && autoRow?.id) {
      await supabase.from("tanking_visits").update({ auto_id: autoRow.id }).in("id", checkedVisitIds);
    }

    await supabase.from("obras").update({ status: "autos_e_entregas" }).eq("id", obraId);

    const w = window.open("", "_blank", "width=820,height=640");
    if (w) {
      w.document.write(`<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>${code}</title>
        <style>body{font-family:Inter,Arial,sans-serif;margin:40px;color:#111;}h1{color:#0056b3;border-bottom:3px solid #0056b3;padding-bottom:8px;}table{width:100%;border-collapse:collapse;margin-top:20px;}th,td{border:1px solid #cbd5e1;padding:10px;text-align:left;}th{background:#f1f5f9;}</style></head><body>
        <h1>CONCRETECARE — Auto de Medição Nº ${num} (${code})</h1>
        <p><strong>Obra:</strong> ${esc(obra?.obra_code || "")} — ${esc(obra?.project_name || "")}<br><strong>Cliente:</strong> ${esc(obra?.clients?.name || "—")}<br><strong>Data:</strong> ${new Date().toLocaleDateString("pt-PT")}</p>
        <table><thead><tr><th>Descrição</th><th>Valor (€)</th></tr></thead><tbody>
          <tr><td>Trabalhos Executados no Período ${$("am-notes").value ? `— ${esc($("am-notes").value)}` : ""}</td><td><strong>${fmtEur(val)}</strong></td></tr>
          <tr><td>Dedução de Adiantamento</td><td style="color:#b91c1c;">− ${fmtEur(ded)}</td></tr>
          <tr><th>VALOR LÍQUIDO A FATURAR (acresce IVA)</th><th style="color:#15803d;font-size:18px;">${fmtEur(net)}</th></tr>
        </tbody></table>
        <script>setTimeout(()=>window.print(),300);</script></body></html>`);
      w.document.close();
    }
    $("dlg-auto-medicao").close();
    await coreState.refreshAll?.();
  });

  // 2. ENGENHARIA — NOVA ATIVIDADE & NOVO FORNECEDOR
  $("btn-new-activity")?.addEventListener("click", () => {
    $("form-new-activity").reset();
    $("dlg-new-activity").showModal();
  });
  $("form-new-activity")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cost = Number($("na-cost").value || 0);
    const pvp = Number($("na-pvp").value || 0);
    const { error } = await supabase.from("activities").insert({
      activity_code: $("na-code").value.trim(),
      name: $("na-name").value.trim(),
      unit: $("na-unit").value.trim() || "m2",
      cost_direct_total: cost,
      pvp_base: pvp,
      margin_pct: pvp > 0 ? Number((((pvp - cost) / pvp) * 100).toFixed(2)) : 0,
      is_active: true
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("dlg-new-activity").close();
    await coreState.refreshAll?.();
  });

  $("btn-new-supplier")?.addEventListener("click", () => {
    $("form-new-supplier").reset();
    $("dlg-new-supplier").showModal();
  });
  $("form-new-supplier")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await supabase.from("suppliers").insert({
      supplier_code: `FORN-${Date.now().toString().slice(-4)}`,
      name: $("ns-name").value.trim(),
      nif: $("ns-nif").value.trim() || null,
      email: $("ns-email").value.trim() || null,
      phone: $("ns-phone").value.trim() || null,
      payment_conditions: $("ns-pay").value.trim() || null,
      is_active: true
    });
    if (error) { alert("Erro: " + error.message); return; }
    $("dlg-new-supplier").close();
    await coreState.refreshAll?.();
  });

  // 3. RH — SISO LEGAL DOCS QUEUE
  async function renderSisoQueue() {
    const box = $("rh-siso-list");
    if (!box) return;
    const { data: pending } = await supabase
      .from("obras")
      .select("id,obra_code,project_name,status,siso_company_sent_at,siso_team_sent_at,clients(name)")
      .in("status", ["adjudicada", "fatura_inicial", "em_preparacao", "planeada", "em_execucao"])
      .or("siso_company_sent_at.is.null,siso_team_sent_at.is.null")
      .order("obra_code", { ascending: false })
      .limit(20);

    box.innerHTML = (pending || []).map((o) => `
      <div class="alloc-row" style="gap:8px;flex-wrap:wrap;">
        <span><strong>${esc(o.obra_code)}</strong> — ${esc(o.project_name)} <small class="muted">(${esc(o.clients?.name || "—")})</small></span>
        <div style="display:flex;gap:6px;">
          ${o.siso_company_sent_at
            ? `<span class="badge badge-ok">✓ Empresa</span>`
            : `<button type="button" class="btn-secondary" style="font-size:11px;padding:3px 8px;" data-siso-done="siso_company_sent_at:${o.id}">Enviar Doc. Empresa</button>`}
          ${o.siso_team_sent_at
            ? `<span class="badge badge-ok">✓ Equipa</span>`
            : `<button type="button" class="btn-secondary" style="font-size:11px;padding:3px 8px;" data-siso-done="siso_team_sent_at:${o.id}">Enviar Doc. Equipa</button>`}
        </div>
      </div>
    `).join("") || `<p class="muted">✓ Todas as obras ativas têm documentação SISO enviada!</p>`;
  }

  $("rh-siso-list")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-siso-done]");
    if (!btn) return;
    const [col, obraId] = btn.dataset.sisoDone.split(":");
    await supabase.from("obras").update({ [col]: new Date().toISOString().slice(0, 10) }).eq("id", obraId);
    await renderSisoQueue();
  });

  // 4. RH — CREATE EMPLOYEE (+ GOOGLE DRIVE HR FOLDER)
  $("btn-new-emp")?.addEventListener("click", () => {
    $("form-new-emp").reset();
    $("dlg-new-emp").showModal();
  });
  $("form-new-emp")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fullName = $("ne-name").value.trim();
    const { data: empRow, error } = await supabase.from("employees").insert({
      full_name: fullName,
      app_role: $("ne-role").value,
      email: $("ne-email").value.trim() || null,
      phone: $("ne-phone").value.trim() || null,
      nif: $("ne-nif").value.trim() || null,
      niss: $("ne-niss").value.trim() || null,
      status: "active",
      must_change_pin: true
    }).select("id").single();
    if (error) { alert("Erro ao criar colaborador: " + error.message); return; }

    supabase.functions.invoke("drive-vault", {
      body: { action: "ensure_folder", root: "hr", subPath: [fullName.replace(/[\/\\:*?"<>|]/g, " ")] }
    }).then(({ data: fRes }) => {
      if (fRes?.folder?.id) {
        supabase.from("employees").update({
          drive_hr_folder_id: fRes.folder.id,
          drive_hr_folder_url: fRes.folder.webViewLink || `https://drive.google.com/drive/folders/${fRes.folder.id}`
        }).eq("id", empRow.id).then(() => {});
      }
    }).catch(() => {});

    $("dlg-new-emp").close();
    await coreState.refreshAll?.();
  });

  return { renderSisoQueue };
}
