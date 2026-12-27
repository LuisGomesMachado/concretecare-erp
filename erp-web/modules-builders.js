// ConcreteCare ERP — Sprint 1 Part 2: Technical Quote Builder & Commercial Proposal Builder
// Persists to public.quotes / quote_lines & public.proposals / proposal_lines (triggers lifecycle_triggers.sql)

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtEur = (v) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(Number(v || 0));

export function initQuoteAndProposalBuilders(supabase, coreState) {
  const b = {
    workTypes: [],
    activities: [],
    recipes: [],
    resources: [],
    elements: [],
    indirectTypes: [],
    checklistQuestions: [],
    clients: [],
    contacts: [],
    paymentTerms: [],
    emailTemplates: [],
    docTemplates: [],
    qbLines: [],
    qbIndirects: [],
    qbChecklist: {},
    qbExpanded: new Set(),
    qbDragIdx: null,
    qbVistorias: [],
    qbCurrentStatus: "rascunho",
    qbAutosaveTimer: null,
    qbSaving: false,
    qbDirtyAfterSave: false,
    qbHasSavedOnce: false,
    pbLines: [],
    pbQuoteMeta: null,
    pbSelectedPayCodes: new Set(),
    pbCurrentStatus: "em_estudo_comercial",
    pbValidUntil: null,
    pbAutosaveTimer: null,
    pbSaving: false,
    pbDirtyAfterSave: false,
    pbHasSavedOnce: false,
    loaded: false
  };

  async function ensureCatalogLoaded() {
    if (b.loaded) return;
    const [wtRes, actRes, recRes, resRes, elRes, indRes, chkRes, clRes, cntRes, ptRes, emRes, dtRes] = await Promise.all([
      supabase.from("work_types").select("id,code,name").eq("is_active", true).order("sort_order"),
      supabase.from("activities").select("id,activity_code,work_type_id,name,unit,cost_direct_total,pvp_base").eq("is_active", true).order("activity_code"),
      supabase.from("activity_recipes").select("activity_id,resource_id,qty_per_unit,resources(id,name,unit,unit_cost,category)").limit(2500),
      supabase.from("resources").select("id,name,category,unit,unit_cost").order("name").limit(1000),
      supabase.from("structural_elements").select("id,name").order("name"),
      supabase.from("indirect_cost_types").select("id,code,name,unit,unit_cost,calc_type").eq("is_active", true).order("name"),
      supabase.from("checklist_questions").select("id,question_text,answer_type,phase,work_type_id,sort_order").eq("is_active", true).order("sort_order"),
      supabase.from("clients").select("id,name,nif,city").order("name"),
      supabase.from("contacts").select("id,client_id,salutation,full_name,job_role,email").order("full_name"),
      supabase.from("payment_terms").select("id,code,short_label,long_clause_text").order("code"),
      supabase.from("email_templates").select("template_key,subject_template,body_template"),
      supabase.from("document_templates").select("id,name,drive_file_id,trigger_type,trigger_values").eq("is_active", true)
    ]);
    b.workTypes = wtRes.data || [];
    b.activities = actRes.data || [];
    b.recipes = recRes.data || [];
    b.resources = resRes.data || [];
    b.elements = elRes.data || [];
    b.indirectTypes = indRes.data || [];
    b.checklistQuestions = chkRes.data || [];
    b.clients = clRes.data || [];
    b.contacts = cntRes.data || [];
    b.paymentTerms = ptRes.data || [];
    b.emailTemplates = emRes.data || [];
    b.docTemplates = dtRes.data || [];
    b.loaded = true;
  }

  // =========================================================================
  // 1. TECHNICAL QUOTE BUILDER (ORÇAMENTOS — 1-TO-1 GAS LAYOUT)
  // =========================================================================
  const fmtPlain = (v) => `${Number(v || 0).toFixed(2)} €`;
  const fmtNum2 = (v) => Number(v || 0).toFixed(2);

  function buildGroupedActivityOptions() {
    const selectedWtId = $("qb-wt")?.value || "";
    const byWt = new Map();
    const ungrouped = [];
    for (const a of b.activities) {
      if (a.work_type_id) {
        if (!byWt.has(a.work_type_id)) byWt.set(a.work_type_id, []);
        byWt.get(a.work_type_id).push(a);
      } else {
        ungrouped.push(a);
      }
    }

    const orderedWts = [...b.workTypes].sort((x, y) => {
      if (x.id === selectedWtId) return -1;
      if (y.id === selectedWtId) return 1;
      return 0;
    });

    const optHtml = (a) => `<option value="${a.id}">${esc(a.activity_code || "")} ${esc(a.name)}</option>`;
    let html = `<option value="">-- Selecione Atividade --</option>`;

    for (const wt of orderedWts) {
      const list = byWt.get(wt.id);
      if (!list?.length) continue;
      const prefix = wt.id === selectedWtId ? "★ " : "";
      html += `<optgroup label="${esc(prefix + wt.name)}">${list.map(optHtml).join("")}</optgroup>`;
    }

    // Any activities tied to inactive/unknown work_type_ids or no work_type_id
    const knownIds = new Set(b.workTypes.map((w) => w.id));
    for (const [wtId, list] of byWt.entries()) {
      if (!knownIds.has(wtId)) ungrouped.push(...list);
    }
    if (ungrouped.length) {
      html += `<optgroup label="Outras Atividades">${ungrouped.map(optHtml).join("")}</optgroup>`;
    }
    return html;
  }

  function isLaborCategory(cat) {
    const c = String(cat || "").toLowerCase();
    return c.includes("labor") || c.includes("mao") || c.includes("mão") || c.includes("obra") || c === "mo";
  }

  function isEquipCategory(cat) {
    const c = String(cat || "").toLowerCase();
    return c === "tool" || c.includes("equip") || c.includes("eqp") || c.includes("maq") || c.includes("ferr");
  }

  function buildDefaultBomForActivity(activityId) {
    if (!activityId) return [];
    const items = [];
    for (const r of b.recipes.filter((x) => x.activity_id === activityId)) {
      const cat = r.resources?.category || "consumable_material";
      if (isEquipCategory(cat)) continue; // Tools are not included in quote BOM editor
      items.push({
        type: isLaborCategory(cat) ? "mo" : "mat",
        resource_id: r.resource_id || r.resources?.id || "",
        name: r.resources?.name || "Recurso",
        unit: r.resources?.unit || (isLaborCategory(cat) ? "h" : "un"),
        qty_per_unit: Number(r.qty_per_unit || 0),
        unit_cost: Number(r.resources?.unit_cost || 0)
      });
    }
    return items;
  }

  function computeLineMetrics(ln, teamSize) {
    const qty = Number(ln.quantity || 0);
    const ferc = Number(ln.ferc_factor || 1);
    const bomItems = Array.isArray(ln.bomItems) ? ln.bomItems : buildDefaultBomForActivity(ln.activity_id);

    let recBaseUnitCost = 0;
    let laborHoursPerUnit = 0;
    let laborItemsCount = 0;
    const detailMat = [], detailEqp = [], detailMo = [];

    for (const item of bomItems) {
      const qpu = Number(item.qty_per_unit || 0);
      const uCost = Number(item.unit_cost || 0);
      recBaseUnitCost += qpu * uCost;
      const totQty = qty * qpu * ferc;
      const totCost = totQty * uCost;
      if (item.type === "mo") {
        laborHoursPerUnit += qpu;
        laborItemsCount++;
        detailMo.push({ name: item.name, unit: item.unit || "h", qty: totQty, cost: totCost });
      } else {
        detailMat.push({ name: item.name, unit: item.unit || "un", qty: totQty, cost: totCost });
      }
    }

    const cdUnitBase = bomItems.length > 0 ? recBaseUnitCost : Number(ln.unit_cost || 0);
    const cdUnit = cdUnitBase * ferc;
    const difUnit = cdUnit - cdUnitBase;
    const cdBase = qty * cdUnitBase;
    const cdTotal = qty * cdUnit;
    const difTotal = cdTotal - cdBase;
    const rowHours = qty * laborHoursPerUnit * ferc;
    const effTeam = Math.max(teamSize || 1, laborItemsCount || 1);
    const rowDurationHours = rowHours / effTeam;
    const rowDays = rowDurationHours > 0 ? Math.ceil(rowDurationHours / 8) : 0;

    return { cdUnitBase, cdUnit, difUnit, cdBase, cdTotal, difTotal, rowHours, rowDurationHours, rowDays, detailMat, detailEqp, detailMo };
  }

  function renderQbChecklist() {
    const container = $("qb-checklist-container");
    if (!container) return;
    const wtId = $("qb-wt")?.value || "";
    const qs = b.checklistQuestions.filter((q) => !q.work_type_id || !wtId || q.work_type_id === wtId);
    if (!qs.length) {
      container.innerHTML = `<div style="font-size:11.5px;color:#64748b;grid-column:span 2;">Nenhuma condição configurada para este Tipo de Obra.</div>`;
      return;
    }
    container.innerHTML = qs.map((q) => {
      const cur = b.qbChecklist[q.question_text] || "";
      const safeQ = esc(q.question_text);
      if (q.answer_type === "boolean") {
        return `<div style="display:flex;flex-direction:column;gap:2px;">
          <label style="font-weight:700;color:#475569;font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${safeQ}">${safeQ}</label>
          <select class="qb-chk-inp" data-q="${safeQ}" style="width:100%;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;font-size:11.5px;background:#fff;">
            <option value="">-- Selecione --</option>
            <option value="Sim" ${cur === "Sim" ? "selected" : ""}>Sim</option>
            <option value="Não" ${cur === "Não" ? "selected" : ""}>Não</option>
          </select>
        </div>`;
      }
      return `<div style="display:flex;flex-direction:column;gap:2px;">
        <label style="font-weight:700;color:#475569;font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${safeQ}">${safeQ}</label>
        <input type="text" class="qb-chk-inp" data-q="${safeQ}" value="${esc(cur)}" placeholder="..." style="width:100%;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;font-size:11.5px;background:#fff;">
      </div>`;
    }).join("");
  }

  function syncWorkTypeUi() {
    const wtId = $("qb-wt")?.value || "";
    const wt = b.workTypes.find((w) => w.id === wtId);
    const isTanking = wt && String(wt.name || "").toLowerCase().includes("tanking");
    const poursGroup = $("qb-group-pours");
    if (poursGroup) poursGroup.style.display = isTanking ? "block" : "none";
    renderQbChecklist();
    renderQbLines();
  }

  function renderQbIndirects() {
    const tbody = $("qb-ind-tbody");
    if (!tbody) return;
    if (!b.qbIndirects.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:12px;color:#888;">Nenhum custo indireto adicionado.</td></tr>`;
    } else {
      tbody.innerHTML = b.qbIndirects.map((c, idx) => {
        const unitPrice = Number(c.precoUnit ?? c.preco ?? c.unit_cost ?? 0);
        const qty = Number(c.qtd || 0);
        const tot = qty * unitPrice;
        return `<tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:8px;font-weight:700;color:#1e293b;">${esc(c.nome || "Custo Indireto")}</td>
          <td style="padding:8px;"><span style="background:#f1f5f9;padding:2px 7px;border-radius:4px;font-size:11px;">${esc(c.unidade || "un")}</span></td>
          <td style="padding:8px;text-align:center;">${qty}</td>
          <td style="padding:8px;text-align:right;">${fmtPlain(unitPrice)}</td>
          <td style="padding:8px;text-align:right;font-weight:700;color:#d35400;">${fmtPlain(tot)}</td>
          <td style="padding:8px;text-align:center;"><button type="button" data-qb-ind-del="${idx}" style="background:none;border:none;color:#dc3545;cursor:pointer;" title="Remover">🗑️</button></td>
        </tr>`;
      }).join("");
    }
    recalcQbTotals();
  }

  function renderQbLines() {
    const actOpts = buildGroupedActivityOptions();
    const elNames = b.elements.map((e) => e.name);
    const teamSize = Math.max(1, Number($("qb-team")?.value || 1));

    $("qb-lines-tbody").innerHTML = b.qbLines.map((ln, idx) => {
      const m = computeLineMetrics(ln, teamSize);
      const isExp = b.qbExpanded.has(idx);
      const curEl = String(ln.structural_element || "").trim();
      const rowEls = curEl && !elNames.includes(curEl) ? [...elNames, curEl] : elNames;
      const elOpts = `<option value="">-- Selecione --</option>` +
        rowEls.map((n) => `<option value="${esc(n)}" ${n === curEl ? "selected" : ""}>${esc(n)}</option>`).join("");
      const ferc = Number(ln.ferc_factor || 1);
      const fercBg = ferc !== 1 ? "background:#fff3cd;" : "";

      let html = `<tr data-qb-idx="${idx}" draggable="true">
        <td>
          <div style="display:flex;align-items:center;gap:4px;">
            <span class="qb-drag-handle material-symbols-outlined" title="Arrastar para reordenar">drag_indicator</span>
            <button type="button" class="qb-expand-btn" data-qb-toggle="${idx}" title="Abrir / editar BOM (Materiais e Mão de Obra)">${isExp ? "[-]" : "[+]"}</button>
            <select class="qb-act-sel" style="flex:1;min-width:140px;">${actOpts}</select>
            <span class="qb-days-pill" data-qb-days="${idx}">⏱ ${m.rowDays} d</span>
          </div>
        </td>
        <td><select class="qb-inp" data-k="structural_element">${elOpts}</select></td>
        <td><input class="qb-inp" data-k="notes" value="${esc(ln.notes || "")}" placeholder=""></td>
        <td><input class="qb-inp" data-k="article_ref" value="${esc(ln.article_ref || "")}" placeholder="ex: 01.02"></td>
        <td><input class="qb-inp" data-k="unit" value="${esc(ln.unit || "")}" readonly style="background:#f1f5f9;text-align:center;"></td>
        <td><input class="qb-inp" data-k="quantity" type="number" step="0.01" min="0" value="${Number(ln.quantity ?? 1)}" style="text-align:center;"></td>
        <td class="qb-num" data-qb-cell="cdUnitBase">${fmtNum2(m.cdUnitBase)}</td>
        <td><input class="qb-inp" data-k="ferc_factor" type="number" step="0.05" min="0.1" value="${ferc.toFixed(2)}" style="text-align:center;${fercBg}"></td>
        <td class="qb-num" data-qb-cell="cdUnit">${fmtNum2(m.cdUnit)}</td>
        <td class="qb-num" data-qb-cell="difUnit" style="color:${m.difUnit > 0 ? "#dc2626" : "#64748b"};">${fmtNum2(m.difUnit)}</td>
        <td class="qb-num" data-qb-cell="cdBase">${fmtNum2(m.cdBase)}</td>
        <td class="qb-num" data-qb-cell="cdTotal">${fmtNum2(m.cdTotal)}</td>
        <td class="qb-num" data-qb-cell="difTotal" style="color:${m.difTotal > 0 ? "#dc2626" : "#64748b"};">${fmtNum2(m.difTotal)}</td>
        <td style="text-align:center;"><button type="button" class="icon-action icon-del" data-qb-del="${idx}" title="Remover"><span class="material-symbols-outlined">delete</span></button></td>
      </tr>`;

      if (isExp) {
        const bomItems = Array.isArray(ln.bomItems) ? ln.bomItems : [];
        const matRes = b.resources.filter((r) => !isEquipCategory(r.category) && !isLaborCategory(r.category));
        const moRes = b.resources.filter((r) => isLaborCategory(r.category));
        const lineQty = Number(ln.quantity || 0);

        const subRows = bomItems.map((it, bIdx) => {
          const isMo = it.type === "mo";
          const pool = isMo ? moRes : matRes;
          const badgeColor = isMo ? "#fd7e14" : "#17a2b8";
          const badgeLabel = isMo ? "👷 Mão de Obra" : "🧱 Material";
          const resOpts = `<option value="">-- Selecionar --</option>` +
            pool.map((r) => `<option value="${r.id}" ${r.id === it.resource_id ? "selected" : ""}>${esc(r.name)} (${esc(r.unit)})</option>`).join("") +
            (it.name && !pool.some((r) => r.id === it.resource_id) ? `<option value="__custom__" selected>${esc(it.name)}</option>` : "");
          const subUnitCost = Number(it.qty_per_unit || 0) * Number(it.unit_cost || 0);
          const subLineTotal = subUnitCost * lineQty * ferc;
          return `<tr data-qb-bom-line="${idx}" data-qb-bom-idx="${bIdx}">
            <td style="width:120px;"><span style="display:inline-block;padding:2px 7px;border-radius:4px;font-size:10.5px;font-weight:700;color:#fff;background:${badgeColor};">${badgeLabel}</span></td>
            <td style="min-width:200px;"><select class="qb-bom-res">${resOpts}</select></td>
            <td style="width:90px;"><input class="qb-bom-inp" data-bk="qty_per_unit" type="number" step="0.01" min="0" value="${Number(it.qty_per_unit || 0)}" style="text-align:center;"></td>
            <td style="width:60px;text-align:center;color:#64748b;">${esc(it.unit || (isMo ? "h" : "un"))}</td>
            <td style="width:92px;"><input class="qb-bom-inp" data-bk="unit_cost" type="number" step="0.01" min="0" value="${Number(it.unit_cost || 0).toFixed(2)}" style="text-align:right;"></td>
            <td class="qb-num" data-qb-bom-unit="${idx}-${bIdx}" style="width:90px;">${fmtPlain(subUnitCost)}</td>
            <td class="qb-num" data-qb-bom-tot="${idx}-${bIdx}" style="width:96px;color:#0f172a;">${fmtPlain(subLineTotal)}</td>
            <td style="width:32px;text-align:center;"><button type="button" data-qb-bom-del="${idx}:${bIdx}" style="background:none;border:none;color:#dc2626;cursor:pointer;" title="Remover item BOM">🗑️</button></td>
          </tr>`;
        }).join("");

        const tableHtml = bomItems.length
          ? `<table class="qb-sub-table">
              <thead><tr><th>Tipo</th><th>Recurso (Engenharia)</th><th style="text-align:center;">Qtd / Un</th><th style="text-align:center;">Un</th><th style="text-align:right;">Custo Un. (€)</th><th style="text-align:right;">Custo / Un</th><th style="text-align:right;">Total Linha</th><th></th></tr></thead>
              <tbody>${subRows}</tbody>
            </table>`
          : `<div class="muted" style="margin-bottom:8px;">Sem materiais ou mão de obra nesta linha. Adicione abaixo.</div>`;

        html += `<tr class="qb-detail-row" data-qb-detail-for="${idx}"><td colspan="14">
          ${tableHtml}
          <div class="qb-add-bom-bar">
            <span>Adicionar Item Extra:</span>
            <button type="button" class="qb-add-bom-btn mat" data-qb-bom-add="${idx}:mat">+ Material</button>
            <button type="button" class="qb-add-bom-btn mo" data-qb-bom-add="${idx}:mo">+ Mão de Obra</button>
          </div>
        </td></tr>`;
      }
      return html;
    }).join("") || `<tr><td colspan="14" class="muted" style="text-align:center;padding:16px;">Clique em "+ Adicionar Linha" ou "Importar BOQ".</td></tr>`;

    document.querySelectorAll("#qb-lines-tbody tr[data-qb-idx]").forEach((tr) => {
      const idx = Number(tr.dataset.qbIdx);
      const sel = tr.querySelector(".qb-act-sel");
      if (sel && b.qbLines[idx]?.activity_id) sel.value = b.qbLines[idx].activity_id;
    });

    recalcQbTotals();
  }

  function recalcQbTotals(updateTeo = true) {
    const teamSize = Math.max(1, Number($("qb-team")?.value || 1));
    let totDirect = 0, totMat = 0, totEqp = 0, totMo = 0, totMoHours = 0, totDurationHours = 0;
    const matMap = new Map(), eqpMap = new Map(), moMap = new Map();

    b.qbLines.forEach((ln, idx) => {
      const m = computeLineMetrics(ln, teamSize);
      totDirect += m.cdTotal;
      totMoHours += m.rowHours;
      totDurationHours += m.rowDurationHours;

      const tr = document.querySelector(`#qb-lines-tbody tr[data-qb-idx="${idx}"]`);
      if (tr) {
        const setCell = (k, val, color) => {
          const el = tr.querySelector(`[data-qb-cell="${k}"]`);
          if (el) { el.textContent = fmtNum2(val); if (color) el.style.color = color; }
        };
        setCell("cdUnitBase", m.cdUnitBase);
        setCell("cdUnit", m.cdUnit);
        setCell("difUnit", m.difUnit, m.difUnit > 0 ? "#dc2626" : "#64748b");
        setCell("cdBase", m.cdBase);
        setCell("cdTotal", m.cdTotal);
        setCell("difTotal", m.difTotal, m.difTotal > 0 ? "#dc2626" : "#64748b");
        const pill = tr.querySelector(`[data-qb-days="${idx}"]`);
        if (pill) pill.textContent = `⏱ ${m.rowDays} d`;
      }

      const addTo = (map, arr) => {
        for (const x of arr) {
          const key = `${x.name}|${x.unit}`;
          const cur = map.get(key) || { name: x.name, unit: x.unit, qty: 0, cost: 0 };
          cur.qty += x.qty;
          cur.cost += x.cost;
          map.set(key, cur);
        }
      };
      addTo(matMap, m.detailMat);
      addTo(eqpMap, m.detailEqp);
      addTo(moMap, m.detailMo);
    });

    const renderBomCol = (map) => {
      const rows = Array.from(map.values()).sort((a, c) => c.cost - a.cost);
      const sum = rows.reduce((s, x) => s + x.cost, 0);
      const html = rows.map((x) =>
        `<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px dotted #e2e8f0;">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(x.name)}">${esc(x.name)} <small class="muted">(${x.qty.toFixed(2)} ${esc(x.unit)})</small></span>
          <strong style="white-space:nowrap;">${fmtPlain(x.cost)}</strong>
        </div>`
      ).join("") || `<div class="muted" style="padding:6px 0;">—</div>`;
      return { sum, html };
    };

    const rMat = renderBomCol(matMap);
    const rEqp = renderBomCol(eqpMap);
    const rMo = renderBomCol(moMap);
    totMat = rMat.sum; totEqp = rEqp.sum; totMo = rMo.sum;

    if ($("qb-bom-mat-list")) $("qb-bom-mat-list").innerHTML = rMat.html;
    if ($("qb-bom-eqp-list")) $("qb-bom-eqp-list").innerHTML = rEqp.html;
    if ($("qb-bom-mo-list")) $("qb-bom-mo-list").innerHTML = rMo.html;
    if ($("qb-sum-mat")) $("qb-sum-mat").textContent = fmtPlain(totMat);
    if ($("qb-sum-eqp")) $("qb-sum-eqp").textContent = fmtPlain(totEqp);
    if ($("qb-sum-mo")) $("qb-sum-mo").textContent = fmtPlain(totMo);
    if ($("qb-sum-mo-hours")) $("qb-sum-mo-hours").textContent = `(${totMoHours.toFixed(1)} h)`;
    if ($("qb-tot-cost")) $("qb-tot-cost").textContent = fmtPlain(totDirect);

    if (updateTeo && $("qb-teo")) {
      $("qb-teo").value = totDurationHours > 0 ? String(Math.ceil(totDurationHours / 8)) : "";
    }

    const totIndirect = b.qbIndirects.reduce((s, c) => s + Number(c.qtd || 0) * Number(c.precoUnit ?? c.preco ?? c.unit_cost ?? 0), 0);
    if ($("qb-display-logistica")) $("qb-display-logistica").textContent = fmtPlain(totIndirect);
    if ($("qb-display-shipment")) $("qb-display-shipment").textContent = "0.00 €";
    if ($("qb-grand-total")) $("qb-grand-total").textContent = fmtPlain(totDirect + totIndirect);

    return { totDirect, totIndirect, totMoHours };
  }

  async function openQuoteBuilder({ processId, quoteId = null, processName = "", clientId = null, city = "" }) {
    await ensureCatalogLoaded();
    $("qb-wt").innerHTML = `<option value="">-- Selecione o Tipo de Obra --</option>` +
      b.workTypes.map((wt) => `<option value="${wt.id}">${esc(wt.name)}</option>`).join("");
    $("qb-ind-select").innerHTML = `<option value="">-- Selecione Custo Indireto --</option>` +
      b.indirectTypes.map((it) => `<option value="${it.id}">${esc(it.name)} (${esc(it.unit)} — ${fmtPlain(it.unit_cost)})</option>`).join("");

    // Load process vistorias for the Condições de Obra & Vistoria dropdown
    b.qbVistorias = [];
    if (processId) {
      const { data: vists } = await supabase
        .from("checklist_submissions")
        .select("id,recorded_at,notes,work_type_id")
        .eq("process_id", processId)
        .eq("phase", "vistoria")
        .order("recorded_at", { ascending: false });
      b.qbVistorias = vists || [];
    }
    $("qb-vistoria-select").innerHTML = b.qbVistorias.length
      ? `<option value="">-- Carregar Vistoria (${b.qbVistorias.length}) --</option>` +
        b.qbVistorias.map((v) => `<option value="${v.id}">${new Date(v.recorded_at).toLocaleDateString("pt-PT")} ${esc((v.notes || "").slice(0, 32))}</option>`).join("")
      : `<option value="">Nenhuma Vistoria Gravada</option>`;

    $("qb-id").value = quoteId || "";
    $("qb-process-id").value = processId || "";
    b.qbExpanded = new Set();

    const statusBadgeMap = {
      rascunho: { label: "RASCUNHO", bg: "#e9ecef", color: "#334155" },
      em_estudo: { label: "EM ESTUDO", bg: "#dbeafe", color: "#1d4ed8" },
      pendente_aprovacao: { label: "PENDENTE APROVAÇÃO", bg: "#fef3c7", color: "#b45309" },
      aprovado_tecnico: { label: "APROVADO (TÉCNICO)", bg: "#dcfce7", color: "#15803d" }
    };

    if (quoteId) {
      const [{ data: q }, { data: lines }] = await Promise.all([
        supabase.from("quotes").select("*").eq("id", quoteId).single(),
        supabase.from("quote_lines").select("*").eq("quote_id", quoteId).order("sort_order")
      ]);
      const st = statusBadgeMap[q?.status] || statusBadgeMap.rascunho;
      $("qb-title").textContent = processName ? `Editar Orçamento Técnico | ${processName}` : "Editar Orçamento Técnico";
      $("qb-code-display").textContent = q?.quote_code ? `(${q.quote_code})` : "";
      $("qb-badge-status").textContent = st.label;
      $("qb-badge-status").style.background = st.bg;
      $("qb-badge-status").style.color = st.color;
      $("qb-name").value = q?.quote_name || "";
      $("qb-wt").value = q?.work_type_id || "";
      $("qb-opt").value = q?.option_code || "A";
      $("qb-rev").value = q?.revision_number || 1;
      $("qb-team").value = q?.team_size || 1;
      $("qb-teo").value = q?.teo_days ? String(q.teo_days) : "";
      $("qb-tee").value = q?.tee_days != null ? String(q.tee_days) : "15";
      $("qb-pours").value = q?.concrete_pours_cnt || 0;
      b.qbCurrentStatus = q?.status || "rascunho";
      b.qbHasSavedOnce = true;
      const savedBoms = Array.isArray(q?.logistics_json?.lineBoms) ? q.logistics_json.lineBoms : [];
      b.qbLines = (lines || []).map((l, i) => ({
        ...l,
        bomItems: Array.isArray(savedBoms[i]) ? savedBoms[i].map((x) => ({ ...x })) : buildDefaultBomForActivity(l.activity_id)
      }));
      b.qbIndirects = Array.isArray(q?.logistics_json?.custosIndiretos) ? q.logistics_json.custosIndiretos.map((x) => ({ ...x })) : [];
      b.qbChecklist = (q?.logistics_json?.checklist && typeof q.logistics_json.checklist === "object") ? { ...q.logistics_json.checklist } : {};
    } else {
      const yr = new Date().getFullYear().toString().slice(-2);
      const previewCode = `O-${yr}${Date.now().toString().slice(-3)}.00.A.1`;
      $("qb-title").textContent = processName ? `Novo Orçamento Técnico | ${processName}` : "Novo Orçamento Técnico";
      $("qb-code-display").textContent = `(Novo: ${previewCode})`;
      $("qb-badge-status").textContent = "RASCUNHO";
      $("qb-badge-status").style.background = "#e9ecef";
      $("qb-badge-status").style.color = "#334155";
      $("qb-name").value = "";
      $("qb-wt").value = "";
      $("qb-opt").value = "A";
      $("qb-rev").value = 1;
      $("qb-team").value = 1;
      $("qb-teo").value = "";
      $("qb-tee").value = 15;
      $("qb-pours").value = 0;
      b.qbCurrentStatus = "rascunho";
      b.qbHasSavedOnce = false;
      b.qbLines = [{ activity_id: "", activity_name: "", structural_element: "", notes: "", article_ref: "", unit: "", quantity: 1, ferc_factor: 1, unit_cost: 0, unit_pvp: 0, bomItems: [] }];
      b.qbIndirects = [];
      b.qbChecklist = {};
    }

    // Role-based approval button visibility: Admin approves directly; non-admin submits for approval
    const isAdmin = coreState.employee?.app_role === "admin";
    if ($("btn-qb-approve")) $("btn-qb-approve").hidden = !isAdmin;
    if ($("btn-qb-submit")) $("btn-qb-submit").hidden = isAdmin;

    clearTimeout(b.qbAutosaveTimer);
    b.qbAutosaveTimer = null;
    b.qbDirtyAfterSave = false;
    setAutosaveStatus(quoteId ? "☁️ Guardado automaticamente" : "☁️ Guarda automaticamente ao editar");

    b.activeContext = { processId, processName, clientId, city };
    syncWorkTypeUi();
    renderQbIndirects();
    $("dlg-quote-builder").showModal();
  }

  function setAutosaveStatus(text, color = "#64748b") {
    const el = $("qb-autosave-status");
    if (!el) return;
    el.textContent = text;
    el.style.color = color;
  }

  function hasQuoteContent() {
    if ($("qb-id")?.value?.trim()) return true;
    if ($("qb-name")?.value?.trim()) return true;
    if ($("qb-wt")?.value) return true;
    if (b.qbIndirects.length > 0) return true;
    if (b.qbLines.some((l) => l.activity_id || (l.activity_name || "").trim())) return true;
    return false;
  }

  async function persistQuote({ targetStatus = null, silent = false } = {}) {
    if (b.qbSaving) {
      b.qbDirtyAfterSave = true;
      return false;
    }
    const status = targetStatus || b.qbCurrentStatus || "rascunho";
    const editId = $("qb-id").value.trim();
    const pid = $("qb-process-id").value.trim() || null;
    const rawName = $("qb-name").value.trim();
    const name = rawName || (b.activeContext?.processName ? `Orçamento ${b.activeContext.processName}` : "Orçamento Rascunho");

    if (silent && !hasQuoteContent()) return false;

    b.qbSaving = true;
    b.qbDirtyAfterSave = false;
    setAutosaveStatus("⏳ A guardar...", "#0056b3");

    try {
      const validLines = b.qbLines.filter((l) => (l.activity_name || "").trim() || l.activity_id);
      const { totDirect, totIndirect, totMoHours } = recalcQbTotals(false);
      const totCost = totDirect + totIndirect;
      const totPvp = validLines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unit_pvp || 0) * Number(l.ferc_factor || 1), 0);

      const opt = ($("qb-opt").value.trim() || "A").toUpperCase();
      const rev = Number($("qb-rev").value || 1);
      const payload = {
        process_id: pid,
        client_id: b.activeContext?.clientId || null,
        project_name: b.activeContext?.processName || name,
        city: b.activeContext?.city || null,
        work_type_id: $("qb-wt").value || null,
        option_code: opt,
        revision_number: rev,
        quote_name: name,
        status,
        team_size: Number($("qb-team").value || 1),
        teo_days: Number($("qb-teo").value || 0),
        tee_days: Number($("qb-tee").value || 15),
        total_hours: Number(totMoHours.toFixed(2)),
        concrete_pours_cnt: Number($("qb-pours").value || 0),
        logistics_json: {
          custosIndiretos: b.qbIndirects,
          checklist: b.qbChecklist,
          lineBoms: validLines.map((l) => Array.isArray(l.bomItems) ? l.bomItems : [])
        },
        total_cost: Number(totCost.toFixed(2)),
        total_pvp: Number(totPvp.toFixed(2)),
        author_id: coreState.employee?.id || null
      };

      let quoteId = editId;
      if (editId) {
        const { error } = await supabase.from("quotes").update(payload).eq("id", editId);
        if (error) {
          setAutosaveStatus("⚠️ Erro ao guardar", "#dc2626");
          if (!silent) alert("Erro ao atualizar orçamento: " + error.message);
          return false;
        }
        await supabase.from("quote_lines").delete().eq("quote_id", editId);
      } else {
        const yr = new Date().getFullYear().toString().slice(-2);
        const code = `O-${yr}${Date.now().toString().slice(-4)}.00.${opt}.${rev}`;
        const { data: qRow, error } = await supabase.from("quotes").insert({ quote_code: code, ...payload }).select("id,quote_code").single();
        if (error) {
          setAutosaveStatus("⚠️ Erro ao guardar", "#dc2626");
          if (!silent) alert("Erro ao criar orçamento: " + error.message);
          return false;
        }
        quoteId = qRow.id;
        $("qb-id").value = quoteId;
        if ($("qb-code-display")) $("qb-code-display").textContent = `(${qRow.quote_code})`;
      }

      if (validLines.length) {
        const teamSize = Math.max(1, Number($("qb-team").value || 1));
        const lineRows = validLines.map((l, i) => {
          const m = computeLineMetrics(l, teamSize);
          return {
            quote_id: quoteId,
            sort_order: i + 1,
            article_ref: l.article_ref || null,
            activity_id: l.activity_id || null,
            activity_name: l.activity_name || "Atividade",
            structural_element: l.structural_element || null,
            notes: l.notes || null,
            unit: l.unit || "m2",
            quantity: Number(l.quantity || 0),
            ferc_factor: Number(l.ferc_factor || 1),
            estimated_hours: Number(m.rowHours.toFixed(2)),
            unit_cost: Number(m.cdUnitBase.toFixed(4)),
            unit_pvp: Number(l.unit_pvp || 0)
          };
        });
        const { error: lErr } = await supabase.from("quote_lines").insert(lineRows);
        if (lErr && !silent) alert("Orçamento guardado, mas erro nas linhas: " + lErr.message);
      }

      b.qbCurrentStatus = status;
      b.qbHasSavedOnce = true;
      const nowTime = new Date().toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      setAutosaveStatus(`✓ Guardado automaticamente às ${nowTime}`, "#15803d");
      return true;
    } finally {
      b.qbSaving = false;
      if (b.qbDirtyAfterSave) {
        b.qbDirtyAfterSave = false;
        scheduleQbAutosave();
      }
    }
  }

  function scheduleQbAutosave() {
    if (!$("dlg-quote-builder")?.open) return;
    clearTimeout(b.qbAutosaveTimer);
    setAutosaveStatus("✏️ Alterações por guardar...", "#d97706");
    b.qbAutosaveTimer = setTimeout(() => {
      b.qbAutosaveTimer = null;
      persistQuote({ silent: true });
    }, 900);
  }

  $("dlg-quote-builder")?.addEventListener("close", async () => {
    if (b.qbAutosaveTimer) {
      clearTimeout(b.qbAutosaveTimer);
      b.qbAutosaveTimer = null;
      await persistQuote({ silent: true });
    }
    if (b.qbHasSavedOnce) {
      await coreState.refreshAll?.();
      window.refreshActiveProcessModal?.();
    }
  });

  $("btn-qb-popout")?.addEventListener("click", () => {
    const qid = $("qb-id")?.value?.trim();
    const pid = $("qb-process-id")?.value?.trim();
    const qs = new URLSearchParams();
    if (qid) qs.set("openQuote", qid);
    else qs.set("newQuote", "1");
    if (pid) qs.set("processId", pid);
    window.open(`${location.pathname}?${qs.toString()}`, "_blank");
  });

  $("btn-pb-popout")?.addEventListener("click", () => {
    const prid = $("pb-id")?.value?.trim();
    const pid = $("pb-process-id")?.value?.trim();
    const qs = new URLSearchParams();
    if (prid) qs.set("openProposal", prid);
    else qs.set("newProposal", "1");
    if (pid) qs.set("processId", pid);
    window.open(`${location.pathname}?${qs.toString()}`, "_blank");
  });

  $("qb-name")?.addEventListener("input", scheduleQbAutosave);
  $("qb-wt")?.addEventListener("change", () => { syncWorkTypeUi(); scheduleQbAutosave(); });
  $("qb-team")?.addEventListener("input", () => { recalcQbTotals(true); scheduleQbAutosave(); });
  $("qb-teo")?.addEventListener("input", () => { recalcQbTotals(false); scheduleQbAutosave(); });
  $("qb-tee")?.addEventListener("input", () => { recalcQbTotals(false); scheduleQbAutosave(); });
  $("qb-pours")?.addEventListener("input", scheduleQbAutosave);

  $("qb-vistoria-select")?.addEventListener("change", async (e) => {
    const subId = e.target.value;
    if (!subId) return;
    const { data: ans } = await supabase.from("checklist_answers").select("question_label,answer_value").eq("submission_id", subId);
    for (const a of (ans || [])) {
      if (a.question_label && a.answer_value != null) b.qbChecklist[a.question_label] = String(a.answer_value);
    }
    renderQbChecklist();
    scheduleQbAutosave();
  });

  $("qb-checklist-container")?.addEventListener("input", (e) => {
    if (e.target.classList.contains("qb-chk-inp")) {
      b.qbChecklist[e.target.dataset.q] = e.target.value;
      scheduleQbAutosave();
    }
  });
  $("qb-checklist-container")?.addEventListener("change", (e) => {
    if (e.target.classList.contains("qb-chk-inp")) {
      b.qbChecklist[e.target.dataset.q] = e.target.value;
      scheduleQbAutosave();
    }
  });

  $("btn-qb-add-ind")?.addEventListener("click", () => {
    const selId = $("qb-ind-select")?.value || "";
    const qtd = Number($("qb-ind-qtd")?.value || 0);
    if (!selId || qtd <= 0) { alert("Selecione um custo indireto e insira uma quantidade válida."); return; }
    const item = b.indirectTypes.find((x) => x.id === selId);
    if (!item) return;
    b.qbIndirects.push({
      id: item.id,
      nome: item.name,
      unidade: item.unit || "un",
      qtd,
      precoUnit: Number(item.unit_cost || 0),
      tipo: item.calc_type || "fixed"
    });
    $("qb-ind-select").value = "";
    $("qb-ind-qtd").value = "";
    renderQbIndirects();
    scheduleQbAutosave();
  });

  $("qb-ind-tbody")?.addEventListener("click", (e) => {
    const del = e.target.closest("[data-qb-ind-del]");
    if (!del) return;
    b.qbIndirects.splice(Number(del.dataset.qbIndDel), 1);
    renderQbIndirects();
    scheduleQbAutosave();
  });

  $("btn-qb-add-line")?.addEventListener("click", () => {
    b.qbLines.push({ activity_id: "", activity_name: "", structural_element: "", notes: "", article_ref: "", unit: "", quantity: 1, ferc_factor: 1, unit_cost: 0, unit_pvp: 0, bomItems: [] });
    renderQbLines();
  });

  $("btn-qb-import-boq")?.addEventListener("click", async () => {
    const pid = $("qb-process-id").value;
    if (!pid) return;
    const { data: boqs } = await supabase.from("boq_items").select("*").eq("process_id", pid).order("created_at");
    if (!boqs?.length) { alert("Este processo ainda não tem artigos no Mapa de Quantidades (BOQ)."); return; }
    for (const item of boqs) {
      b.qbLines.push({
        activity_id: null,
        article_ref: item.article_ref || "",
        activity_name: item.description,
        structural_element: "",
        notes: "",
        unit: item.unit || "un",
        quantity: Number(item.quantity || 1),
        ferc_factor: 1,
        unit_cost: 0,
        unit_pvp: Number(item.unit_price || 0)
      });
    }
    renderQbLines();
  });

  $("qb-lines-tbody")?.addEventListener("change", (e) => {
    // Sub-table BOM resource dropdown change
    if (e.target.classList.contains("qb-bom-res")) {
      const subTr = e.target.closest("tr[data-qb-bom-line]");
      if (!subTr) return;
      const lineIdx = Number(subTr.dataset.qbBomLine);
      const bomIdx = Number(subTr.dataset.qbBomIdx);
      const res = b.resources.find((r) => r.id === e.target.value);
      const item = b.qbLines[lineIdx]?.bomItems?.[bomIdx];
      if (item && res) {
        item.resource_id = res.id;
        item.name = res.name;
        item.unit = res.unit || (item.type === "mo" ? "h" : "un");
        item.unit_cost = Number(res.unit_cost || 0);
        renderQbLines();
      }
      return;
    }

    const tr = e.target.closest("tr[data-qb-idx]");
    if (!tr) return;
    const idx = Number(tr.dataset.qbIdx);
    if (e.target.classList.contains("qb-act-sel")) {
      const act = b.activities.find((a) => a.id === e.target.value);
      if (act) {
        b.qbLines[idx].activity_id = act.id;
        b.qbLines[idx].activity_name = act.name;
        b.qbLines[idx].unit = act.unit || "m2";
        b.qbLines[idx].unit_cost = Number(act.cost_direct_total || 0);
        b.qbLines[idx].unit_pvp = Number(act.pvp_base || 0);
        b.qbLines[idx].bomItems = buildDefaultBomForActivity(act.id);
        renderQbLines();
      }
      return;
    }
    if (e.target.classList.contains("qb-inp") && e.target.dataset.k === "structural_element") {
      const val = e.target.value;
      b.qbLines[idx].structural_element = val;
      if (String(val).toLowerCase().includes("teto") && Number(b.qbLines[idx].ferc_factor || 1) === 1) {
        b.qbLines[idx].ferc_factor = 3;
        renderQbLines();
        return;
      }
      recalcQbTotals(true);
    }
  });

  $("qb-lines-tbody")?.addEventListener("input", (e) => {
    // Sub-table BOM qty/cost inline edit
    if (e.target.classList.contains("qb-bom-inp")) {
      const subTr = e.target.closest("tr[data-qb-bom-line]");
      if (!subTr) return;
      const lineIdx = Number(subTr.dataset.qbBomLine);
      const bomIdx = Number(subTr.dataset.qbBomIdx);
      const bk = e.target.dataset.bk;
      const item = b.qbLines[lineIdx]?.bomItems?.[bomIdx];
      if (!item) return;
      item[bk] = Number(e.target.value || 0);
      const subUnit = Number(item.qty_per_unit || 0) * Number(item.unit_cost || 0);
      const ln = b.qbLines[lineIdx];
      const subTot = subUnit * Number(ln.quantity || 0) * Number(ln.ferc_factor || 1);
      const uEl = subTr.querySelector(`[data-qb-bom-unit="${lineIdx}-${bomIdx}"]`);
      const tEl = subTr.querySelector(`[data-qb-bom-tot="${lineIdx}-${bomIdx}"]`);
      if (uEl) uEl.textContent = fmtPlain(subUnit);
      if (tEl) tEl.textContent = fmtPlain(subTot);
      recalcQbTotals(true);
      return;
    }

    if (!e.target.classList.contains("qb-inp")) return;
    const tr = e.target.closest("tr[data-qb-idx]");
    if (!tr) return;
    const idx = Number(tr.dataset.qbIdx);
    const k = e.target.dataset.k;
    b.qbLines[idx][k] = e.target.type === "number" ? Number(e.target.value || 0) : e.target.value;
    if (k === "ferc_factor") {
      e.target.style.background = Number(b.qbLines[idx].ferc_factor || 1) !== 1 ? "#fff3cd" : "";
    }
    // Update expanded BOM sub-totals if line qty or ferc changed
    if (b.qbExpanded.has(idx) && (k === "quantity" || k === "ferc_factor")) {
      const ln = b.qbLines[idx];
      (ln.bomItems || []).forEach((it, bIdx) => {
        const subTot = Number(it.qty_per_unit || 0) * Number(it.unit_cost || 0) * Number(ln.quantity || 0) * Number(ln.ferc_factor || 1);
        const tEl = document.querySelector(`[data-qb-bom-tot="${idx}-${bIdx}"]`);
        if (tEl) tEl.textContent = fmtPlain(subTot);
      });
    }
    recalcQbTotals(true);
  });

  $("qb-lines-tbody")?.addEventListener("click", (e) => {
    const addBom = e.target.closest("[data-qb-bom-add]");
    if (addBom) {
      const [lineIdxStr, type] = addBom.dataset.qbBomAdd.split(":");
      const lineIdx = Number(lineIdxStr);
      const ln = b.qbLines[lineIdx];
      if (!ln) return;
      if (!Array.isArray(ln.bomItems)) ln.bomItems = [];
      ln.bomItems.push({
        type,
        resource_id: "",
        name: "",
        unit: type === "mo" ? "h" : "un",
        qty_per_unit: 1,
        unit_cost: 0
      });
      b.qbExpanded.add(lineIdx);
      renderQbLines();
      return;
    }

    const delBom = e.target.closest("[data-qb-bom-del]");
    if (delBom) {
      const [lineIdxStr, bomIdxStr] = delBom.dataset.qbBomDel.split(":");
      const ln = b.qbLines[Number(lineIdxStr)];
      if (ln && Array.isArray(ln.bomItems)) {
        ln.bomItems.splice(Number(bomIdxStr), 1);
        renderQbLines();
      }
      return;
    }

    const tog = e.target.closest("[data-qb-toggle]");
    if (tog) {
      const idx = Number(tog.dataset.qbToggle);
      if (b.qbExpanded.has(idx)) b.qbExpanded.delete(idx);
      else b.qbExpanded.add(idx);
      renderQbLines();
      return;
    }
    const del = e.target.closest("[data-qb-del]");
    if (!del) return;
    b.qbLines.splice(Number(del.dataset.qbDel), 1);
    b.qbExpanded.clear();
    renderQbLines();
  });

  // Drag-and-drop line reordering
  $("qb-lines-tbody")?.addEventListener("dragstart", (e) => {
    const tr = e.target.closest("tr[data-qb-idx]");
    if (!tr) return;
    b.qbDragIdx = Number(tr.dataset.qbIdx);
    tr.classList.add("qb-dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(b.qbDragIdx));
  });
  $("qb-lines-tbody")?.addEventListener("dragover", (e) => {
    const tr = e.target.closest("tr[data-qb-idx]");
    if (!tr || b.qbDragIdx === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    document.querySelectorAll("#qb-lines-tbody tr.qb-drag-over").forEach((el) => el.classList.remove("qb-drag-over"));
    if (Number(tr.dataset.qbIdx) !== b.qbDragIdx) tr.classList.add("qb-drag-over");
  });
  $("qb-lines-tbody")?.addEventListener("dragleave", (e) => {
    const tr = e.target.closest("tr[data-qb-idx]");
    if (tr) tr.classList.remove("qb-drag-over");
  });
  $("qb-lines-tbody")?.addEventListener("drop", (e) => {
    const tr = e.target.closest("tr[data-qb-idx]");
    if (!tr || b.qbDragIdx === null) return;
    e.preventDefault();
    const toIdx = Number(tr.dataset.qbIdx);
    const fromIdx = b.qbDragIdx;
    b.qbDragIdx = null;
    if (fromIdx === toIdx) return;
    const expandedLines = new Set(Array.from(b.qbExpanded).map((i) => b.qbLines[i]));
    const [moved] = b.qbLines.splice(fromIdx, 1);
    b.qbLines.splice(toIdx, 0, moved);
    b.qbExpanded = new Set();
    b.qbLines.forEach((ln, i) => { if (expandedLines.has(ln)) b.qbExpanded.add(i); });
    renderQbLines();
  });
  $("qb-lines-tbody")?.addEventListener("dragend", () => {
    b.qbDragIdx = null;
    document.querySelectorAll("#qb-lines-tbody tr.qb-dragging, #qb-lines-tbody tr.qb-drag-over").forEach((el) => {
      el.classList.remove("qb-dragging", "qb-drag-over");
    });
  });

  // Trigger autosave on any line/BOM mutation inside #qb-lines-tbody
  $("qb-lines-tbody")?.addEventListener("change", () => scheduleQbAutosave());
  $("qb-lines-tbody")?.addEventListener("input", () => scheduleQbAutosave());
  $("qb-lines-tbody")?.addEventListener("drop", () => scheduleQbAutosave());
  $("qb-lines-tbody")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-qb-bom-add],[data-qb-bom-del],[data-qb-del]")) scheduleQbAutosave();
  });
  $("btn-qb-import-boq")?.addEventListener("click", () => setTimeout(scheduleQbAutosave, 300));

  document.querySelectorAll("[data-qb-save]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const targetStatus = btn.dataset.qbSave;
      clearTimeout(b.qbAutosaveTimer);
      b.qbAutosaveTimer = null;
      // Wait briefly if an autosave is currently in-flight
      while (b.qbSaving) await new Promise((r) => setTimeout(r, 50));
      const ok = await persistQuote({ targetStatus, silent: false });
      if (!ok) return;
      $("dlg-quote-builder").close();
      await coreState.refreshAll?.();
      window.refreshActiveProcessModal?.();
    });
  });

  // =========================================================================
  // 2. COMMERCIAL PROPOSAL BUILDER (PROPOSTAS — 1-TO-1 GAS LAYOUT)
  // =========================================================================
  function fillPbContactSelect(clientId, selectedContactId = "") {
    const el = $("pb-contact");
    if (!el) return;
    const list = clientId ? b.contacts.filter((c) => c.client_id === clientId) : b.contacts;
    el.innerHTML = `<option value="">-- Selecione Contacto --</option>` +
      list.map((c) => `<option value="${c.id}">${esc(c.full_name)}${c.job_role ? ` (${esc(c.job_role)})` : ""}</option>`).join("");
    el.value = selectedContactId || (list[0]?.id || "");
  }

  function renderPbPaymentCheckboxes() {
    const grid = $("pb-pay-grid");
    if (!grid) return;
    grid.innerHTML = b.paymentTerms.map((pt) => {
      const checked = b.pbSelectedPayCodes.has(pt.code) ? "checked" : "";
      return `<label><input type="checkbox" class="pb-pay-cb" value="${esc(pt.code)}" ${checked}> ${esc(pt.short_label)}</label>`;
    }).join("") || `<span class="muted">Sem condições de pagamento configuradas.</span>`;
  }

  function computePbLineMetrics(ln) {
    const qty = Number(ln.quantity || 0);
    const ferc = Number(ln.ferc_factor || 1);
    const cdUnitBase = Number(ln.cd_unit_base || 0);
    const vdUnitBase = Number(ln.vd_unit_base != null ? ln.vd_unit_base : (ln.unit_pvp || 0));
    const cdUnit = cdUnitBase * ferc;
    const vdUnit = vdUnitBase * ferc;
    const ajustePct = Number(ln.ajuste_pct || 0);
    const vdUnitProp = ln._manualPvp ? Number(ln.unit_pvp || 0) : Number((vdUnit * (1 + ajustePct / 100)).toFixed(2));
    const difUnit = vdUnitProp - vdUnit;
    const difPct = vdUnit > 0 ? ((difUnit / vdUnit) * 100) : 0;
    const cdTotal = qty * cdUnit;
    const vdProp = qty * vdUnitProp;
    const marginEur = vdProp - cdTotal;
    const teamSize = Math.max(1, Number(b.pbQuoteMeta?.team_size || 1));
    const hours = Number(ln.estimated_hours || 0);
    const days = hours > 0 ? (hours / teamSize / 8) : 0;
    return { qty, ferc, cdUnitBase, vdUnitBase, cdUnit, vdUnit, ajustePct, vdUnitProp, difUnit, difPct, cdTotal, vdProp, marginEur, days };
  }

  function calcPbTotals() {
    let subtotal = 0, totalDirect = 0;
    const matMap = new Map(), moMap = new Map();
    const savedBoms = Array.isArray(b.pbQuoteMeta?.logistics_json?.lineBoms) ? b.pbQuoteMeta.logistics_json.lineBoms : [];

    b.pbLines.forEach((ln, idx) => {
      const m = computePbLineMetrics(ln);
      subtotal += m.vdProp;
      totalDirect += m.cdTotal;

      const tr = document.querySelector(`#pb-lines-tbody tr[data-pb-idx="${idx}"]`);
      if (tr) {
        const set = (k, txt, color) => {
          const el = tr.querySelector(`[data-pb-cell="${k}"]`);
          if (el) { el.textContent = txt; if (color) el.style.color = color; }
        };
        set("vdUnitProp", `€ ${m.vdUnitProp.toFixed(2)}`);
        set("difUnit", `€ ${m.difUnit.toFixed(2)}`);
        set("difPct", `${m.difPct.toFixed(2)}%`);
        set("cdTotal", `€ ${m.cdTotal.toFixed(2)}`);
        set("vdProp", `€ ${m.vdProp.toFixed(2)}`);
        set("marginEur", `${m.marginEur >= 0 ? "+ " : ""}€ ${m.marginEur.toFixed(2)}`, m.marginEur >= 0 ? "#15803d" : "#dc2626");
      }

      const bomItems = Array.isArray(ln.bomItems) ? ln.bomItems : (Array.isArray(savedBoms[idx]) ? savedBoms[idx] : buildDefaultBomForActivity(ln.activity_id));
      for (const it of bomItems) {
        const totQty = m.qty * Number(it.qty_per_unit || 0) * m.ferc;
        const totCost = totQty * Number(it.unit_cost || 0);
        const map = it.type === "mo" ? moMap : matMap;
        const key = `${it.name}|${it.unit || ""}`;
        const cur = map.get(key) || { name: it.name, unit: it.unit || (it.type === "mo" ? "h" : "un"), qty: 0, cost: 0 };
        cur.qty += totQty;
        cur.cost += totCost;
        map.set(key, cur);
      }
    });

    const discPct = 0;
    const ship = 0;
    const indItems = Array.isArray(b.pbQuoteMeta?.logistics_json?.custosIndiretos) ? b.pbQuoteMeta.logistics_json.custosIndiretos : [];
    const logCost = indItems.reduce((s, c) => s + Number(c.qtd || 0) * Number(c.precoUnit ?? c.preco ?? c.unit_cost ?? 0), 0);
    const totalIndirect = logCost;
    const totalXRay = totalDirect + totalIndirect;

    const afterDisc = subtotal;
    const useVmo = Boolean($("pb-vmo")?.checked);
    const vmo = useVmo && afterDisc > 0 && afterDisc < 1800 ? Number((1800 - afterDisc).toFixed(2)) : 0;
    const total = Number((afterDisc + vmo).toFixed(2));
    const globalMarginPct = total > 0 ? ((total - totalXRay) / total) * 100 : 0;

    if ($("pb-prod-cost")) $("pb-prod-cost").textContent = `${totalDirect.toFixed(2)} €`;
    if ($("pb-xray-direct-tot")) $("pb-xray-direct-tot").textContent = `${totalDirect.toFixed(2)} €`;
    if ($("pb-xray-log")) $("pb-xray-log").textContent = `${logCost.toFixed(2)} €`;
    if ($("pb-xray-ship")) $("pb-xray-ship").textContent = "0.00 €";
    if ($("pb-xray-ind-tot")) $("pb-xray-ind-tot").textContent = `${totalIndirect.toFixed(2)} €`;
    if ($("pb-xray-grand-tot")) $("pb-xray-grand-tot").textContent = `${totalXRay.toFixed(2)} €`;
    if ($("pb-tot-final")) $("pb-tot-final").textContent = fmtEur(total);
    if ($("pb-global-margin")) {
      $("pb-global-margin").textContent = `${globalMarginPct.toFixed(2)} %`;
      $("pb-global-margin").style.color = globalMarginPct >= 20 ? "#15803d" : "#dc2626";
    }

    const renderGroup = (title, map) => {
      const arr = Array.from(map.values()).sort((a, c) => c.cost - a.cost);
      if (!arr.length) return "";
      return `<div style="margin-bottom:10px;"><div style="font-weight:700;color:#0056b3;margin-bottom:4px;">${title}</div>` +
        arr.map((x) => `<div style="display:flex;justify-content:space-between;padding:2px 0;border-bottom:1px dotted #f1f5f9;"><span>${esc(x.name)} (${x.qty.toFixed(2)} ${esc(x.unit)})</span><strong>${x.cost.toFixed(2)} €</strong></div>`).join("") +
        `</div>`;
    };
    const directHtml = renderGroup("Materiais", matMap) + renderGroup("Mão de Obra", moMap);
    if ($("pb-xray-direct")) $("pb-xray-direct").innerHTML = directHtml || `<span class="muted">Selecione um Orçamento Base para ver o X-Ray BOM.</span>`;

    return { subtotal: Number(subtotal.toFixed(2)), discPct, ship, vmo, total };
  }

  function renderPbLines() {
    $("pb-lines-tbody").innerHTML = b.pbLines.map((ln, idx) => {
      const m = computePbLineMetrics(ln);
      const isManual = !ln.quote_line_id && !ln.activity_id;
      const actCell = isManual
        ? `<input class="pb-inp" data-k="activity_name" value="${esc(ln.activity_name || "")}" placeholder="Descrição do trabalho...">`
        : `<div style="font-weight:700;color:#1e293b;">${esc(ln.activity_name || "Atividade")}</div>
           <div style="font-size:10.5px;color:#64748b;">Elem: ${esc(ln.structural_element || "-")} · Notas: ${esc(ln.notes || "-")}</div>`;
      const unitCell = isManual
        ? `<input class="pb-inp" data-k="unit" value="${esc(ln.unit || "m2")}" style="text-align:center;">`
        : `<span style="color:#475569;">${esc(ln.unit || "m2")}</span>`;
      const qtyCell = isManual
        ? `<input class="pb-inp" data-k="quantity" type="number" step="0.01" value="${m.qty}" style="text-align:center;">`
        : `<span>${m.qty}</span>`;
      const vdPropCell = isManual
        ? `<input class="pb-inp" data-k="unit_pvp" type="number" step="0.01" value="${m.vdUnitProp}" style="text-align:right;color:#0056b3;font-weight:700;">`
        : `<span data-pb-cell="vdUnitProp" style="color:#0056b3;font-weight:700;">€ ${m.vdUnitProp.toFixed(2)}</span>`;

      return `<tr data-pb-idx="${idx}">
        <td style="text-align:left;">${actCell}</td>
        <td style="text-align:center;">${unitCell}</td>
        <td style="text-align:center;">${qtyCell}</td>
        <td style="text-align:center;color:#0284c7;font-weight:700;">${m.days.toFixed(1)} d</td>
        <td class="qb-num">€ ${m.cdUnitBase.toFixed(2)}</td>
        <td class="qb-num" style="color:#0056b3;">€ ${m.vdUnitBase.toFixed(2)}</td>
        <td style="text-align:center;">${m.ferc.toFixed(2)}</td>
        <td class="qb-num" style="font-weight:700;">€ ${m.cdUnit.toFixed(2)}</td>
        <td class="qb-num">€ ${m.vdUnit.toFixed(2)}</td>
        <td><input class="pb-inp" data-k="ajuste_pct" type="number" step="1" value="${m.ajustePct}" style="text-align:center;width:62px;"></td>
        <td class="qb-num">${vdPropCell}</td>
        <td class="qb-num" data-pb-cell="difUnit">€ ${m.difUnit.toFixed(2)}</td>
        <td class="qb-num" data-pb-cell="difPct">${m.difPct.toFixed(2)}%</td>
        <td class="qb-num" data-pb-cell="cdTotal" style="font-weight:700;">€ ${m.cdTotal.toFixed(2)}</td>
        <td class="qb-num" data-pb-cell="vdProp" style="color:#0056b3;font-weight:800;">€ ${m.vdProp.toFixed(2)}</td>
        <td class="qb-num" data-pb-cell="marginEur" style="color:${m.marginEur >= 0 ? "#15803d" : "#dc2626"};font-weight:800;">${m.marginEur >= 0 ? "+ " : ""}€ ${m.marginEur.toFixed(2)}</td>
        <td style="text-align:center;"><button type="button" class="icon-action icon-del" data-pb-del="${idx}" title="Remover"><span class="material-symbols-outlined">delete</span></button></td>
      </tr>`;
    }).join("") || `<tr><td colspan="17" class="muted" style="text-align:center;padding:16px;">Selecione um Orçamento Base ou clique em "+ Adicionar Linha Manual".</td></tr>`;
    calcPbTotals();
  }

  async function loadQuoteForProposal(qid, overwriteLines = true) {
    if (!qid) {
      b.pbQuoteMeta = null;
      if ($("pb-base-quote-code")) $("pb-base-quote-code").textContent = "—";
      if ($("pb-teo-pill")) $("pb-teo-pill").textContent = "0 Dias";
      calcPbTotals();
      return;
    }
    const [{ data: q }, { data: qLines }] = await Promise.all([
      supabase.from("quotes").select("id,quote_code,quote_name,work_type_id,teo_days,team_size,total_cost,logistics_json,work_types(name)").eq("id", qid).single(),
      supabase.from("quote_lines").select("*").eq("quote_id", qid).order("sort_order")
    ]);
    b.pbQuoteMeta = q || null;
    if ($("pb-base-quote-code")) $("pb-base-quote-code").textContent = q?.quote_code || "—";
    if ($("pb-teo-pill")) $("pb-teo-pill").textContent = `${Number(q?.teo_days || 0)} Dias`;

    const savedBoms = Array.isArray(q?.logistics_json?.lineBoms) ? q.logistics_json.lineBoms : [];
    if (overwriteLines && qLines?.length) {
      b.pbLines = qLines.map((l, i) => ({
        quote_line_id: l.id,
        activity_id: l.activity_id,
        activity_name: l.activity_name,
        structural_element: l.structural_element || "",
        notes: l.notes || "",
        unit: l.unit || "m2",
        quantity: Number(l.quantity || 0),
        ferc_factor: Number(l.ferc_factor || 1),
        estimated_hours: Number(l.estimated_hours || 0),
        cd_unit_base: Number(l.unit_cost || 0),
        vd_unit_base: Number(l.unit_pvp || 0),
        ajuste_pct: 0,
        unit_pvp: Number((Number(l.unit_pvp || 0) * Number(l.ferc_factor || 1)).toFixed(2)),
        bomItems: Array.isArray(savedBoms[i]) ? savedBoms[i] : buildDefaultBomForActivity(l.activity_id)
      }));
      renderPbLines();
    } else if (!overwriteLines && qLines?.length) {
      // Enrich existing proposal_lines with CD/FERC/hours/BOM from linked quote_lines
      const qById = new Map(qLines.map((ql, i) => [ql.id, { ql, i }]));
      b.pbLines = b.pbLines.map((pl, idx) => {
        const hit = pl.quote_line_id ? qById.get(pl.quote_line_id) : (qLines[idx] ? { ql: qLines[idx], i: idx } : null);
        if (!hit) return pl;
        const { ql, i } = hit;
        const ferc = Number(ql.ferc_factor || 1);
        const vdUnit = Number(ql.unit_pvp || 0) * ferc;
        const ajuste = vdUnit > 0 ? Number((((Number(pl.unit_pvp || 0) - vdUnit) / vdUnit) * 100).toFixed(2)) : 0;
        return {
          ...pl,
          notes: ql.notes || pl.notes || "",
          ferc_factor: ferc,
          estimated_hours: Number(ql.estimated_hours || 0),
          cd_unit_base: Number(ql.unit_cost || 0),
          vd_unit_base: Number(ql.unit_pvp || 0),
          ajuste_pct: ajuste,
          bomItems: Array.isArray(savedBoms[i]) ? savedBoms[i] : buildDefaultBomForActivity(pl.activity_id || ql.activity_id)
        };
      });
      renderPbLines();
    } else {
      calcPbTotals();
    }
  }

  async function openProposalBuilder({ processId, proposalId = null, quoteId = null, processName = "", clientId = null, city = "" }) {
    await ensureCatalogLoaded();
    $("pb-client").innerHTML = `<option value="">— Selecionar Cliente —</option>` +
      b.clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");

    // Load process quotes for import dropdown
    const qQuery = processId
      ? supabase.from("quotes").select("id,quote_code,quote_name,total_pvp").eq("process_id", processId).order("created_at", { ascending: false })
      : supabase.from("quotes").select("id,quote_code,quote_name,total_pvp").order("created_at", { ascending: false }).limit(40);
    const { data: qList } = await qQuery;
    $("pb-quote").innerHTML = `<option value="">— Manual / Sem Orçamento —</option>` +
      (qList || []).map((q) => `<option value="${q.id}">${esc(q.quote_code)} — ${esc(q.quote_name || "")}</option>`).join("");

    $("pb-id").value = proposalId || "";
    $("pb-process-id").value = processId || "";
    b.pbQuoteMeta = null;
    b.pbSelectedPayCodes = new Set();

    const pbStatusMap = {
      em_estudo_comercial: { label: "Em Estudo Comercial", bg: "#e9ecef", color: "#334155" },
      rascunho:            { label: "Rascunho",            bg: "#e9ecef", color: "#334155" },
      enviada:             { label: "Aprovada - Enviada ao Cliente", bg: "#ffc107", color: "#1f2937" },
      adjudicada:          { label: "Adjudicada",          bg: "#28a745", color: "#fff" }
    };

    if (proposalId) {
      const [{ data: pr }, { data: lines }] = await Promise.all([
        supabase.from("proposals").select("*").eq("id", proposalId).single(),
        supabase.from("proposal_lines").select("*").eq("proposal_id", proposalId).order("sort_order")
      ]);
      const st = pbStatusMap[pr?.status] || pbStatusMap.rascunho;
      $("pb-title").textContent = "Editar Proposta Comercial";
      $("pb-badge-status").textContent = st.label;
      $("pb-badge-status").style.background = st.bg;
      $("pb-badge-status").style.color = st.color;
      $("pb-code").value = pr?.proposal_code || "";
      $("pb-name").value = pr?.proposal_name || "";
      $("pb-client").value = pr?.client_id || clientId || "";
      fillPbContactSelect(pr?.client_id || clientId || "");
      $("pb-quote").value = pr?.quote_id || "";
      $("pb-vmo").checked = Number(pr?.vmo_cod500_value || 0) > 0;
      $("pb-notes").value = pr?.notes || "";
      $("pb-pay-text").value = pr?.payment_terms_text || "";
      b.pbCurrentStatus = pr?.status || "em_estudo_comercial";
      b.pbValidUntil = pr?.valid_until ? String(pr.valid_until).slice(0, 10) : new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      b.pbHasSavedOnce = true;
      (pr?.payment_term_codes || []).forEach((c) => b.pbSelectedPayCodes.add(c));
      b.pbLines = (lines || []).map((l) => ({ ...l, vd_unit_base: Number(l.unit_pvp || 0), ajuste_pct: 0, ferc_factor: 1 }));
      renderPbPaymentCheckboxes();
      if (pr?.quote_id) await loadQuoteForProposal(pr.quote_id, false);
      else renderPbLines();
    } else {
      const yr = new Date().getFullYear().toString().slice(-2);
      $("pb-title").textContent = "Nova Proposta Comercial";
      $("pb-badge-status").textContent = "Rascunho";
      $("pb-badge-status").style.background = "#e9ecef";
      $("pb-badge-status").style.color = "#334155";
      $("pb-code").value = `PC-${yr}${Date.now().toString().slice(-3)}`;
      $("pb-name").value = processName ? `PE ${processName}` : "";
      $("pb-client").value = clientId || "";
      fillPbContactSelect(clientId || "");
      $("pb-quote").value = "";
      $("pb-vmo").checked = true;
      b.pbCurrentStatus = "em_estudo_comercial";
      b.pbValidUntil = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      b.pbHasSavedOnce = false;
      $("pb-notes").value = "";
      $("pb-pay-text").value = "";
      if ($("pb-base-quote-code")) $("pb-base-quote-code").textContent = "—";
      if ($("pb-teo-pill")) $("pb-teo-pill").textContent = "0 Dias";
      b.pbLines = [];
      renderPbPaymentCheckboxes();
      renderPbLines();
      if (quoteId && $("pb-quote")) {
        $("pb-quote").value = quoteId;
        await loadQuoteForProposal(quoteId, true);
      }
    }

    clearTimeout(b.pbAutosaveTimer);
    b.pbAutosaveTimer = null;
    b.pbDirtyAfterSave = false;
    setPbAutosaveStatus(proposalId ? "☁️ Guardado automaticamente" : "☁️ Guarda automaticamente ao editar");

    b.activePropContext = { processId, processName, clientId, city };
    $("dlg-proposal-builder").showModal();
  }

  function setPbAutosaveStatus(text, color = "#64748b") {
    const el = $("pb-autosave-status");
    if (!el) return;
    el.textContent = text;
    el.style.color = color;
  }

  function hasProposalContent() {
    if ($("pb-id")?.value?.trim()) return true;
    if ($("pb-quote")?.value) return true;
    if (b.pbLines.some((l) => (l.activity_name || "").trim())) return true;
    if ($("pb-notes")?.value?.trim()) return true;
    if (b.pbSelectedPayCodes.size > 0) return true;
    return false;
  }

  async function persistProposal({ targetStatus = null, silent = false } = {}) {
    if (b.pbSaving) {
      b.pbDirtyAfterSave = true;
      return false;
    }
    const status = targetStatus || b.pbCurrentStatus || "em_estudo_comercial";
    const editId = $("pb-id").value.trim();
    const code = $("pb-code").value.trim();
    const name = $("pb-name").value.trim() || (b.activePropContext?.processName ? `PE ${b.activePropContext.processName}` : "");
    if (!code || !name) {
      if (!silent) alert("Indique o código PC e o nome da proposta.");
      return false;
    }
    if (silent && !hasProposalContent()) return false;

    b.pbSaving = true;
    b.pbDirtyAfterSave = false;
    setPbAutosaveStatus("⏳ A guardar...", "#0056b3");

    try {
      const { subtotal, discPct, ship, vmo, total } = calcPbTotals();
      const stageMap = {
        em_estudo_comercial: "Em Estudo Comercial",
        enviada: "Enviadas",
        adjudicada: "Adjudicadas"
      };
      const payload = {
        proposal_code: code,
        process_id: $("pb-process-id").value.trim() || null,
        quote_id: $("pb-quote").value || null,
        client_id: $("pb-client").value || null,
        project_name: b.activePropContext?.processName || name,
        city: b.activePropContext?.city || null,
        proposal_name: name,
        status,
        kanban_stage: stageMap[status] || "Em Estudo Comercial",
        subtotal_value: subtotal,
        discount_pct: discPct,
        vmo_cod500_value: vmo,
        shipment_cost: ship,
        total_value: total,
        payment_term_codes: Array.from(b.pbSelectedPayCodes),
        payment_terms_text: $("pb-pay-text").value.trim() || null,
        notes: $("pb-notes").value.trim() || null,
        valid_until: b.pbValidUntil || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        commercial_owner_id: coreState.employee?.id || null
      };

      let propId = editId;
      if (editId) {
        const { error } = await supabase.from("proposals").update(payload).eq("id", editId);
        if (error) {
          setPbAutosaveStatus("⚠️ Erro ao guardar", "#dc2626");
          if (!silent) alert("Erro ao atualizar proposta: " + error.message);
          return false;
        }
        await supabase.from("proposal_lines").delete().eq("proposal_id", editId);
      } else {
        const { data: pRow, error } = await supabase.from("proposals").insert(payload).select("id").single();
        if (error) {
          setPbAutosaveStatus("⚠️ Erro ao guardar", "#dc2626");
          if (!silent) alert("Erro ao criar proposta: " + error.message);
          return false;
        }
        propId = pRow.id;
        $("pb-id").value = propId;
      }

      const validLines = b.pbLines.filter((l) => (l.activity_name || "").trim());
      if (validLines.length) {
        const rows = validLines.map((l, i) => {
          const m = computePbLineMetrics(l);
          return {
            proposal_id: propId,
            quote_line_id: l.quote_line_id || null,
            sort_order: i + 1,
            activity_id: l.activity_id || null,
            activity_name: l.activity_name.trim(),
            structural_element: l.structural_element || null,
            unit: l.unit || "m2",
            quantity: Number(l.quantity || 0),
            unit_pvp: Number(m.vdUnitProp || 0)
          };
        });
        await supabase.from("proposal_lines").insert(rows);
      }

      b.pbCurrentStatus = status;
      b.pbHasSavedOnce = true;
      const nowTime = new Date().toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      setPbAutosaveStatus(`✓ Guardado automaticamente às ${nowTime}`, "#15803d");
      return true;
    } finally {
      b.pbSaving = false;
      if (b.pbDirtyAfterSave) {
        b.pbDirtyAfterSave = false;
        schedulePbAutosave();
      }
    }
  }

  function schedulePbAutosave() {
    if (!$("dlg-proposal-builder")?.open) return;
    clearTimeout(b.pbAutosaveTimer);
    setPbAutosaveStatus("✏️ Alterações por guardar...", "#d97706");
    b.pbAutosaveTimer = setTimeout(() => {
      b.pbAutosaveTimer = null;
      persistProposal({ silent: true });
    }, 900);
  }

  $("dlg-proposal-builder")?.addEventListener("close", async () => {
    if (b.pbAutosaveTimer) {
      clearTimeout(b.pbAutosaveTimer);
      b.pbAutosaveTimer = null;
      await persistProposal({ silent: true });
    }
    if (b.pbHasSavedOnce) {
      await coreState.refreshAll?.();
      window.refreshActiveProcessModal?.();
    }
  });

  $("pb-name")?.addEventListener("input", schedulePbAutosave);
  $("pb-code")?.addEventListener("input", schedulePbAutosave);
  $("pb-notes")?.addEventListener("input", schedulePbAutosave);
  $("pb-pay-text")?.addEventListener("input", schedulePbAutosave);
  $("pb-contact")?.addEventListener("change", schedulePbAutosave);
  $("pb-client")?.addEventListener("change", (e) => { fillPbContactSelect(e.target.value); schedulePbAutosave(); });
  $("pb-quote")?.addEventListener("change", async (e) => { await loadQuoteForProposal(e.target.value, true); schedulePbAutosave(); });

  $("pb-pay-grid")?.addEventListener("change", (e) => {
    if (!e.target.classList.contains("pb-pay-cb")) return;
    const code = e.target.value;
    if (e.target.checked) b.pbSelectedPayCodes.add(code);
    else b.pbSelectedPayCodes.delete(code);
    const clauses = b.paymentTerms
      .filter((pt) => b.pbSelectedPayCodes.has(pt.code))
      .map((pt) => pt.long_clause_text || pt.short_label);
    $("pb-pay-text").value = clauses.join("\n");
    schedulePbAutosave();
  });

  $("pb-vmo")?.addEventListener("change", () => { calcPbTotals(); schedulePbAutosave(); });

  $("btn-pb-add-line")?.addEventListener("click", () => {
    b.pbLines.push({ activity_name: "", structural_element: "", unit: "m2", quantity: 1, unit_pvp: 0, vd_unit_base: 0, cd_unit_base: 0, ferc_factor: 1, ajuste_pct: 0, _manualPvp: true });
    renderPbLines();
    schedulePbAutosave();
  });

  $("pb-lines-tbody")?.addEventListener("input", (e) => {
    if (!e.target.classList.contains("pb-inp")) return;
    const tr = e.target.closest("tr[data-pb-idx]");
    if (!tr) return;
    const idx = Number(tr.dataset.pbIdx);
    const k = e.target.dataset.k;
    const val = e.target.type === "number" ? Number(e.target.value || 0) : e.target.value;
    b.pbLines[idx][k] = val;
    if (k === "unit_pvp") {
      b.pbLines[idx]._manualPvp = true;
      b.pbLines[idx].vd_unit_base = val;
    } else if (k === "ajuste_pct") {
      b.pbLines[idx]._manualPvp = false;
      const m = computePbLineMetrics(b.pbLines[idx]);
      b.pbLines[idx].unit_pvp = m.vdUnitProp;
    }
    calcPbTotals();
    schedulePbAutosave();
  });

  $("pb-lines-tbody")?.addEventListener("click", (e) => {
    const del = e.target.closest("[data-pb-del]");
    if (!del) return;
    b.pbLines.splice(Number(del.dataset.pbDel), 1);
    renderPbLines();
    schedulePbAutosave();
  });

  document.querySelectorAll("[data-pb-save]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const targetStatus = btn.dataset.pbSave;
      clearTimeout(b.pbAutosaveTimer);
      b.pbAutosaveTimer = null;
      while (b.pbSaving) await new Promise((r) => setTimeout(r, 50));
      const ok = await persistProposal({ targetStatus, silent: false });
      if (!ok) return;
      $("dlg-proposal-builder").close();
      await coreState.refreshAll?.();
      window.refreshActiveProcessModal?.();
    });
  });

  // =========================================================================
  // 2-STEP PDF GENERATION: 1) Confirmar "3 | MEDIÇÕES" -> 2) PDF Gerado + Gmail
  // =========================================================================
  const MED_ELEMENTS = [
    { key: "Fundações", label: "Fundações", sub: "Sapatas, ensoleiramentos e vigas de fundação", match: (s) => s.includes("fund") },
    { key: "Muros",     label: "Muros",     sub: "Muros de suporte, contenção e empenas",         match: (s) => s.includes("muro") || s.includes("parede") },
    { key: "Lajes",     label: "Lajes",     sub: "Lajes de piso, vigadas e fungiformes",          match: (s) => s.includes("laje") },
    { key: "Piscinas",  label: "Piscinas / Reservatórios", sub: "Tanques, piscinas e reservatórios de água", match: (s) => s.includes("pisc") || s.includes("reserv") },
    { key: "Fossos",    label: "Fossos",    sub: "Fossos de elevador e caixas de bombagem",       match: (s) => s.includes("fosso") || s.includes("poço") || s.includes("poco") },
    { key: "Tetos",     label: "Tetos",     sub: "Tetos e palas de betão aparente",               match: (s) => s.includes("teto") },
    { key: "Colunas",   label: "Colunas",   sub: "Pilares e colunas estruturais",                 match: (s) => s.includes("colun") || s.includes("pilar") }
  ];

  function unitBucket(unitStr) {
    const u = String(unitStr || "").toLowerCase().trim();
    if (u === "m2" || u === "m²") return "m2";
    if (u === "m3" || u === "m³") return "m3";
    if (u === "ml" || u === "m" || u === "m.l.") return "ml";
    return null;
  }

  function suggestMedicoesFromLines() {
    const maxMap = {};
    for (const el of MED_ELEMENTS) maxMap[el.key] = { m2: 0, m3: 0, ml: 0 };
    for (const ln of b.pbLines) {
      const s = `${ln.structural_element || ""} ${ln.activity_name || ""}`.toLowerCase();
      const bucket = unitBucket(ln.unit);
      const qty = Number(ln.quantity || 0);
      if (!bucket || qty <= 0) continue;
      const hit = MED_ELEMENTS.find((el) => el.match(s));
      if (hit && qty > maxMap[hit.key][bucket]) maxMap[hit.key][bucket] = qty;
    }
    return maxMap;
  }

  function renderMedicoesModal(prefill) {
    const tbody = $("pdf-med-tbody");
    if (!tbody) return;
    tbody.innerHTML = MED_ELEMENTS.map((el) => {
      const matched = b.pbLines.filter((ln) => el.match(`${ln.structural_element || ""} ${ln.activity_name || ""}`.toLowerCase()) && Number(ln.quantity || 0) > 0);
      const pillsHtml = matched.length
        ? matched.map((ln) => {
            const bkt = unitBucket(ln.unit) || "m2";
            return `<button type="button" data-med-pill="${esc(el.key)}|${bkt}|${Number(ln.quantity)}" style="background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;border-radius:12px;padding:2px 8px;font-size:11px;font-weight:700;cursor:pointer;margin:2px;">${Number(ln.quantity)} ${esc(ln.unit || "m2")}</button>`;
          }).join("")
        : `<span class="muted" style="font-style:italic;font-size:11.5px;">Sem linhas cotadas</span>`;
      const v = prefill?.[el.key] || { m2: 0, m3: 0, ml: 0 };
      const valStr = (n) => (Number(n || 0) > 0 ? String(Number(n)) : "");
      return `<tr data-med-el="${esc(el.key)}">
        <td style="text-align:left;padding:8px 6px;">
          <div style="font-weight:700;color:#1e293b;">${esc(el.label)}</div>
          <div style="font-size:10.5px;color:#64748b;">${esc(el.sub)}</div>
        </td>
        <td style="text-align:left;">${pillsHtml}</td>
        <td><input type="number" step="0.01" min="0" data-med-u="m2" value="${valStr(v.m2)}" placeholder="-  m²" style="text-align:right;"></td>
        <td><input type="number" step="0.01" min="0" data-med-u="m3" value="${valStr(v.m3)}" placeholder="-  m³" style="text-align:right;"></td>
        <td><input type="number" step="0.01" min="0" data-med-u="ml" value="${valStr(v.ml)}" placeholder="-  ml" style="text-align:right;"></td>
      </tr>`;
    }).join("");
  }

  function readMedicoesFromModal() {
    const out = {};
    document.querySelectorAll("#pdf-med-tbody tr[data-med-el]").forEach((tr) => {
      const k = tr.dataset.medEl;
      out[k] = {
        m2: Number(tr.querySelector('[data-med-u="m2"]')?.value || 0),
        m3: Number(tr.querySelector('[data-med-u="m3"]')?.value || 0),
        ml: Number(tr.querySelector('[data-med-u="ml"]')?.value || 0)
      };
    });
    return out;
  }

  $("pdf-med-tbody")?.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-med-pill]");
    if (!pill) return;
    const [elKey, bkt, qty] = pill.dataset.medPill.split("|");
    const tr = document.querySelector(`#pdf-med-tbody tr[data-med-el="${CSS.escape(elKey)}"]`);
    const inp = tr?.querySelector(`[data-med-u="${bkt}"]`);
    if (inp) inp.value = qty;
  });

  $("btn-med-suggest")?.addEventListener("click", () => renderMedicoesModal(suggestMedicoesFromLines()));
  $("btn-med-clear")?.addEventListener("click", () => renderMedicoesModal({}));

  $("btn-pb-drive-pdf")?.addEventListener("click", async () => {
    if (b.pbAutosaveTimer) {
      clearTimeout(b.pbAutosaveTimer);
      b.pbAutosaveTimer = null;
      await persistProposal({ silent: true });
    }
    while (b.pbSaving) await new Promise((r) => setTimeout(r, 50));
    if (!$("pb-id").value.trim()) {
      const saved = await persistProposal({ silent: false });
      if (!saved) return;
    }
    renderMedicoesModal(suggestMedicoesFromLines());
    $("dlg-pdf-medicoes")?.showModal();
  });

  function matchProposalAttachments(workTypeName) {
    const clean = (s) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const activeActivityCodes = new Set();
    const activeProducts = [];

    for (const ln of b.pbLines) {
      if (ln.activity_name) activeProducts.push(clean(ln.activity_name));
      const act = b.activities.find((a) => a.id === ln.activity_id);
      if (act?.activity_code) {
        activeActivityCodes.add(clean(act.activity_code));
        const numMatch = String(act.activity_code).match(/\d+/);
        if (numMatch) activeActivityCodes.add(numMatch[0]);
      }
      const bom = Array.isArray(ln.bomItems) ? ln.bomItems : buildDefaultBomForActivity(ln.activity_id);
      for (const it of bom) {
        if (it.name) activeProducts.push(clean(it.name));
      }
    }

    // Legacy aliases from 6_Mod_Comercial.js
    const aliases = [];
    for (const p of activeProducts) {
      if (p.includes("seal plug") || p.includes("tiges")) aliases.push("tampoes", "seal plug");
      if (p.includes("seal ring") || p.includes("aneis")) aliases.push("aneis hidroexpansivos", "seal ring");
      if (p.includes("mws")) aliases.push("junta mws", "mws");
      if (p.includes("epem")) aliases.push("epem");
      if (p.includes("epel")) aliases.push("epel");
      if (p.includes("epdm")) aliases.push("epdm");
    }
    activeProducts.push(...aliases);

    const wtClean = clean(workTypeName);
    const activeActivityNames = b.pbLines.map((ln) => clean(ln.activity_name)).filter(Boolean);
    const matched = [];
    const seen = new Set();
    for (const dt of b.docTemplates) {
      if (!dt.drive_file_id || seen.has(dt.drive_file_id)) continue;
      const dtNameClean = clean(dt.name);
      if (dtNameClean.startsWith("template_doc_")) continue;

      // Business rule: FT-031 Tampões ONLY attaches on Tanking jobs with a Tiges or Tampões activity
      if (dtNameClean.includes("ft-031") || dtNameClean.includes("tampoes")) {
        const isTanking = wtClean === "tanking";
        const hasTigeOrTampao = activeActivityNames.some((n) => n.includes("tige") || n.includes("tamp"));
        if (!isTanking || !hasTigeOrTampao) continue;
        seen.add(dt.drive_file_id);
        matched.push({ name: dt.name, driveFileId: dt.drive_file_id, url: `https://drive.google.com/file/d/${dt.drive_file_id}/view` });
        continue;
      }

      const tType = clean(dt.trigger_type).toUpperCase();
      const triggers = (Array.isArray(dt.trigger_values) ? dt.trigger_values : []).map(clean).filter(Boolean);
      let hit = false;
      if (tType === "ALWAYS" || tType === "GLOBAL") hit = true;
      else if (tType === "WORK TYPE" || tType === "WORK_TYPE") hit = Boolean(wtClean && triggers.includes(wtClean));
      else if (tType === "ACTIVITY") hit = triggers.some((t) => activeActivityCodes.has(t));
      else if (tType === "PRODUCT") hit = activeProducts.some((p) => triggers.some((t) => p === t || p.includes(t)));
      if (hit) {
        seen.add(dt.drive_file_id);
        matched.push({
          name: dt.name,
          driveFileId: dt.drive_file_id,
          url: `https://drive.google.com/file/d/${dt.drive_file_id}/view`
        });
      }
    }
    return matched;
  }

  $("btn-med-confirm-pdf")?.addEventListener("click", async () => {
    const propId = $("pb-id").value.trim();
    if (!propId) return;
    const medicoes = readMedicoesFromModal();
    const contactSel = $("pb-contact");
    const contactObj = b.contacts.find((c) => c.id === contactSel?.value);
    // Only the contact's name (no "(Cargo)" suffix)
    const directorName = contactObj?.full_name || "";

    const btn = $("btn-med-confirm-pdf");
    btn.disabled = true;
    btn.textContent = "A gerar PDF...";
    try {
      const { data, error } = await supabase.functions.invoke("drive-vault", {
        body: {
          action: "generate_proposal_pdf",
          proposalId: propId,
          templateName: "",
          directorName,
          medicoes
        }
      });
      if (error) {
        let detail = error.message;
        try {
          const errBody = await error.context?.json?.();
          if (errBody?.message || errBody?.error) detail = errBody.message || errBody.error;
        } catch {}
        throw new Error(detail);
      }
      if (!data?.ok) throw new Error(data?.message || data?.error || "Falha ao gerar PDF.");

      $("dlg-pdf-medicoes")?.close();

      // Open Step 2 Modal: PDF Gerado (exact legacy email template + attachment rules)
      const pc = $("pb-code")?.value?.trim() || "Proposta";
      const proj = b.activePropContext?.processName || $("pb-name")?.value?.trim() || "";
      const wtName = b.pbQuoteMeta?.work_types?.name || String(data.templateUsed || "").replace(/^TEMPLATE_DOC_/i, "") || "";
      const toEmail = contactObj?.email || "";
      const dirFirst = contactObj?.full_name ? contactObj.full_name.trim().split(/\s+/)[0] : "";
      const tituloDirector = contactObj?.salutation && dirFirst
        ? `${contactObj.salutation} ${dirFirst}`
        : (dirFirst || "Cliente");

      const emTpl = b.emailTemplates.find((t) => String(t.template_key || "").toLowerCase() === wtName.toLowerCase());
      const subject = emTpl?.subject_template && emTpl.subject_template !== "(Sem Assunto)"
        ? emTpl.subject_template
        : `Proposta Comercial ${pc} — ${proj}`;

      const rawBody = emTpl?.body_template || "Bom dia {{TITULO_DIRECTOR}},\n\nSegue em anexo a Proposta Comercial {{PC}} relativa ao projeto {{PROJECT}}.";
      const portalLink = `${location.origin}/portal.html?portal=${encodeURIComponent(pc)}`;
      const annexes = matchProposalAttachments(wtName);

      const formattedBodyHtml = esc(
        rawBody
          .replace(/\{\{TITULO_DIRECTOR\}\}/gi, tituloDirector)
          .replace(/\{\{PC\}\}/gi, pc)
          .replace(/\{\{PROJECT\}\}/gi, proj)
      ).replace(/\n/g, "<br>");

      const htmlButton = `
        <div style="margin: 28px 0;">
          <a href="${esc(portalLink)}" style="background-color:#16a34a;color:#ffffff;padding:14px 28px;text-decoration:none;font-size:16px;font-weight:bold;border-radius:6px;display:inline-block;">
            ✅ Adjudicar Proposta
          </a>
        </div>`;

      const logoUrl = `${location.origin}/logo-email.png`;
      const htmlSignature = `
        <br><div style="font-family:Arial,sans-serif;color:#333;font-size:14px;">
          <p>Qualquer questão suplementar, encontro-me ao dispor.</p>
          <p>Cumprimentos,</p>
          <p><strong>Departamento Comercial</strong></p>
          <img src="${esc(logoUrl)}" alt="ConcreteCare" height="96" style="height:96px;width:auto;display:block;margin:10px 0 6px;">
          <p><a href="https://www.concretecare.pt" style="color:#0056b3;text-decoration:none;">www.concretecare.pt</a></p>
        </div>`;

      const finalHtmlEmail = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#333;">${formattedBodyHtml}${htmlButton}${htmlSignature}</div>`;

      b.lastPdfDraftPayload = {
        to: toEmail,
        subject,
        htmlBody: finalHtmlEmail,
        attachments: [
          ...(data.driveFileId ? [{ driveFileId: data.driveFileId, fileName: data.fileName || `${pc}.pdf` }] : []),
          ...annexes.map((a) => ({ driveFileId: a.driveFileId, fileName: a.name }))
        ]
      };

      if ($("pdf-ready-msg")) {
        $("pdf-ready-msg").innerHTML = `<strong>${esc(pc)}</strong> criada com sucesso e guardada em <strong>01.02 - Propostas Comerciais</strong>.`;
      }
      if ($("pdf-ready-attachments")) {
        const allDocs = [{ name: data.fileName || `${pc} (Proposta PDF)`, url: data.driveUrl || "#" }, ...annexes];
        $("pdf-ready-attachments").innerHTML =
          `<div style="font-weight:700;color:#1e293b;margin-bottom:6px;">📎 Anexos incluídos no Rascunho (${allDocs.length}):</div>` +
          allDocs.map((d) => `<div style="padding:2px 0;">• <a href="${esc(d.url)}" target="_blank" rel="noopener" style="color:#0056b3;text-decoration:none;font-weight:600;">${esc(d.name)}</a></div>`).join("");
      }
      if ($("btn-pdf-view")) $("btn-pdf-view").href = data.driveUrl || "#";
      $("dlg-pdf-ready")?.showModal();
    } catch (err) {
      alert("Erro ao gerar PDF no Drive: " + (err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = "📄 Confirmar e Gerar PDF";
    }
  });

  $("btn-pdf-gmail")?.addEventListener("click", async () => {
    const draftPayload = b.lastPdfDraftPayload;
    if (!draftPayload) return;
    // Open window synchronously inside the click gesture so Chrome never blocks it as a popup
    const gmailWin = window.open("", "_blank");
    if (gmailWin) {
      gmailWin.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>A criar rascunho no Gmail...</title><style>body{font-family:Inter,Arial,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f8fafc;color:#1e293b;}.box{text-align:center;background:#fff;padding:28px 36px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.08);}</style></head><body><div class="box"><h3 style="margin:0 0 8px;">📝 A criar rascunho no Gmail...</h3><p style="margin:0;color:#64748b;font-size:14px;">A anexar a proposta e as fichas técnicas em PDF...</p></div></body></html>`);
    }
    const btn = $("btn-pdf-gmail");
    btn.disabled = true;
    btn.textContent = "⏳ A criar rascunho no Gmail...";
    try {
      const { data, error } = await supabase.functions.invoke("drive-vault", {
        body: { action: "create_gmail_draft", ...draftPayload }
      });
      if (error) {
        let detail = error.message;
        try {
          const errBody = await error.context?.json?.();
          if (errBody?.message || errBody?.error) detail = errBody.message || errBody.error;
        } catch {}
        throw new Error(detail);
      }
      if (!data?.ok) throw new Error(data?.message || data?.error || "Falha ao criar rascunho no Gmail.");
      if (data.draftUrl) {
        if (gmailWin && !gmailWin.closed) gmailWin.location.href = data.draftUrl;
        else window.open(data.draftUrl, "_blank", "noopener");
      } else if (gmailWin && !gmailWin.closed) {
        gmailWin.close();
      }
      $("dlg-pdf-ready")?.close();
    } catch (err) {
      if (gmailWin && !gmailWin.closed) gmailWin.close();
      alert("Erro ao criar rascunho no Gmail: " + (err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = "📝 Criar Rascunho no Gmail";
    }
  });

  // Branded Printable Proposal Preview
  $("btn-pb-preview")?.addEventListener("click", () => {
    const cli = b.clients.find((c) => c.id === $("pb-client").value);
    const { subtotal, discPct, ship, vmo, total } = calcPbTotals();
    const w = window.open("", "_blank", "width=900,height=750");
    if (!w) return;
    w.document.write(`<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>${esc($("pb-code").value)} — Proposta ConcreteCare</title>
      <style>body{font-family:Inter,Arial,sans-serif;color:#111827;margin:36px;line-height:1.45;}header{display:flex;justify-content:space-between;border-bottom:4px solid #0056b3;padding-bottom:14px;margin-bottom:24px;}h1{margin:0;color:#0056b3;font-size:22px;}table{width:100%;border-collapse:collapse;margin:18px 0;font-size:13px;}th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;}th{background:#f1f5f9;} .num{text-align:right;} .tot{font-size:18px;font-weight:800;color:#15803d;text-align:right;margin-top:10px;} .box{background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:6px;margin-top:18px;font-size:12px;}</style></head><body>
      <header><div><h1>CONCRETECARE</h1><div>Proposta Comercial • <strong>${esc($("pb-code").value)}</strong></div></div>
      <div style="text-align:right;font-size:12px;"><strong>Data:</strong> ${new Date().toLocaleDateString("pt-PT")}<br><strong>Validade:</strong> 30 dias</div></header>
      <p><strong>Cliente:</strong> ${esc(cli?.name || "—")} ${cli?.nif ? `(NIF ${esc(cli.nif)})` : ""}<br><strong>Projeto:</strong> ${esc(b.activePropContext?.processName || $("pb-name").value)}</p>
      <table><thead><tr><th>#</th><th>Descrição dos Trabalhos</th><th>Elemento</th><th>Un</th><th class="num">Qtd</th><th class="num">P. Unit.</th><th class="num">Total</th></tr></thead><tbody>
      ${b.pbLines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.activity_name)}</td><td>${esc(l.structural_element || "—")}</td><td>${esc(l.unit)}</td><td class="num">${Number(l.quantity || 0)}</td><td class="num">${fmtEur(l.unit_pvp)}</td><td class="num">${fmtEur(Number(l.quantity || 0) * Number(l.unit_pvp || 0))}</td></tr>`).join("")}
      </tbody></table>
      <div class="num">Subtotal: ${fmtEur(subtotal)}${discPct ? ` • Desconto (${discPct}%)` : ""}${ship ? ` • Transporte: ${fmtEur(ship)}` : ""}${vmo ? ` • Ajuste VMO (COD 500): ${fmtEur(vmo)}` : ""}</div>
      <div class="tot">TOTAL (acresce IVA à taxa legal): ${fmtEur(total)}</div>
      ${$("pb-pay-text").value ? `<div class="box"><strong>Condições de Pagamento:</strong><br>${esc($("pb-pay-text").value)}</div>` : ""}
      <script>setTimeout(()=>window.print(), 300);</script></body></html>`);
    w.document.close();
  });

  window.openQuoteBuilder = openQuoteBuilder;
  window.openProposalBuilder = openProposalBuilder;
}
