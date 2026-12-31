function getPropostaAutoData(obraId) {
  try {
    const FIN_DB_ID = typeof PROPOSTAS_DB_ID !== 'undefined' ? PROPOSTAS_DB_ID : "1Z1mAawK8wI58K5j9oA8vXq-IuSjO-aOofP1wW5r7QWg"; 
    const finSs = SpreadsheetApp.openById(FIN_DB_ID);
    const crmSs = typeof DB_SPREADSHEET_ID !== 'undefined' ? SpreadsheetApp.openById(DB_SPREADSHEET_ID) : SpreadsheetApp.openById("1p6y-e44T8X78wGIfK7eJqYk4zRlyLqJ9e5Qz4BssF-8");
    
    const safeNum = (val) => { let n = parseFloat(val); return isNaN(n) ? 0 : n; };

    let orcamentoId = "";
    let obraNoId = ""; 
    let cliente = "Desconhecido";
    let projeto = "Desconhecido";
    let nif = "N/D";
    let isFinal = false;
    let cleanObraId = String(obraId).split(" - ")[0].trim().toLowerCase();
    
    // 1. Fetch Job Info
    const obrasData = crmSs.getSheetByName("DB-Obras").getDataRange().getValues();
    for (let i = 1; i < obrasData.length; i++) {
      if (String(obrasData[i][0]).toLowerCase().includes(cleanObraId) || 
          String(obrasData[i][5]).toLowerCase().includes(cleanObraId)) {
        cliente = String(obrasData[i][2]).trim();
        projeto = String(obrasData[i][3]).trim();
        orcamentoId = String(obrasData[i][4]).trim(); 
        obraNoId = String(obrasData[i][5]).trim();    
        let progresso = parseFloat(String(obrasData[i][18]).replace('%','')) || 0;
        let estado = String(obrasData[i][19]).trim();
        if (progresso >= 100 || estado === "Termo de Entrega" || estado === "Concluída" || estado === "Terminada") {
            isFinal = true;
        }
        break;
      }
    }

    let searchId = (orcamentoId !== "") ? orcamentoId : obraNoId;
    let cleanSearchId = searchId.split(" - ")[0].trim().toLowerCase();

    let pcNumber = ""; 
    let vtp = 0;
    let orcBaseId = ""; 
    let condPagamento = ""; 
    let pcJsonPayload = null; 
    let foundMatch = false;

    // 2. Lookup Commercial Terms STRICTLY by ID
    const propSheet = finSs.getSheetByName("DB-Propostas_Valores");
    if (propSheet && cleanSearchId !== "") {
        const propData = propSheet.getDataRange().getValues();
        
        for(let i = 1; i < propData.length; i++) {
            let rowPC = String(propData[i][0]).trim().toLowerCase(); 
            if(rowPC !== "" && rowPC === cleanSearchId) { 
                pcNumber = String(propData[i][0]).trim(); 
                orcBaseId = String(propData[i][1]).trim(); 
                vtp = safeNum(propData[i][11]); // 🚀 FIX: Valor Total is Col 12 (Index 11) in new CSV
                condPagamento = String(propData[i][16]).trim(); // 🚀 FIX: CondPag is Col 17 (Index 16)
                
                for (let c = 10; c < propData[i].length; c++) {
                    let cellStr = String(propData[i][c]).trim();
                    if (cellStr.startsWith('{') && cellStr.includes('"linhas"')) {
                        try { pcJsonPayload = JSON.parse(cellStr); } catch(e) {}
                        break;
                    }
                }
                foundMatch = true;
                break;
            }
        }
        
        if (!foundMatch) {
            for(let i = 1; i < propData.length; i++) {
                let rowBase = String(propData[i][1]).trim().toLowerCase(); 
                if(rowBase !== "" && (rowBase === cleanSearchId || rowBase.includes(cleanSearchId))) {
                    pcNumber = String(propData[i][0]).trim(); 
                    orcBaseId = String(propData[i][1]).trim(); 
                    vtp = safeNum(propData[i][11]); 
                    condPagamento = String(propData[i][16]).trim(); 
                    
                    for (let c = 10; c < propData[i].length; c++) {
                        let cellStr = String(propData[i][c]).trim();
                        if (cellStr.startsWith('{') && cellStr.includes('"linhas"')) {
                            try { pcJsonPayload = JSON.parse(cellStr); } catch(e) {}
                            break;
                        }
                    }
                    foundMatch = true;
                    break;
                }
            }
        }
    }

    if (!foundMatch) {
        throw new Error(`Não foi possível encontrar a proposta comercial para a referência: ${searchId}`);
    }

    let quoteRes = null;
    if (orcBaseId !== "") quoteRes = carregarOrcamentoParaEdicao(orcBaseId); 

    let physicalItems = [];
    let pricesMap = {};
    let calculatedVtp = 0;

    if (pcJsonPayload && pcJsonPayload.linhas) {
        pcJsonPayload.linhas.forEach((linha, idx) => {
            let actName = String(linha.atividade).trim();
            let actKey = actName.toLowerCase();
            let qtd = safeNum(linha.qtd) || 1;
            let ferc = safeNum(linha.ferc) || 1;
            
            let pvp = safeNum(linha.pvp);
            let custo = safeNum(linha.custo);
            let precoUnitario = safeNum(linha.precoUnitario);
            let totalLinha = safeNum(linha.totalLinha);

            let finalPrecoUnit = 0;
            if (precoUnitario > 0) {
                finalPrecoUnit = precoUnitario;
                calculatedVtp += (totalLinha > 0 ? totalLinha : (precoUnitario * qtd));
            } else if (totalLinha > 0) {
                finalPrecoUnit = totalLinha / qtd;
                calculatedVtp += totalLinha;
            } else if (pvp > 0) {
                finalPrecoUnit = pvp / (qtd * ferc);
                calculatedVtp += pvp;
            } else if (custo > 0) {
                finalPrecoUnit = custo / (qtd * ferc);
                calculatedVtp += custo;
            }

            pricesMap[actKey] = finalPrecoUnit;

            physicalItems.push({
                codigo: linha.codigo || ("L" + (idx + 1)),
                desc: actName,
                longDesc: actName,
                un: linha.unidade || "un",
                qtdContratada: qtd,
                qtdExecutada: qtd 
            });
        });
    } else if (quoteRes && quoteRes.success) {
        quoteRes.data.linhas.forEach((linha, idx) => {
            let actName = String(linha.atividade).trim();
            let actKey = actName.toLowerCase();
            let qtd = safeNum(linha.qtd) || 1;
            let ferc = safeNum(linha.ferc) || 1;
            let pvp = safeNum(linha.pvp) || safeNum(linha.custo);
            
            calculatedVtp += pvp; 
            let precoUnit = pvp / (qtd * ferc);
            pricesMap[actKey] = precoUnit;

            physicalItems.push({
                codigo: linha.codigo || ("L" + (idx + 1)),
                desc: actName,
                longDesc: actName,
                un: linha.unidade || "un",
                qtdContratada: qtd,
                qtdExecutada: qtd 
            });
        });
    }

    // 4. Override with Field Logs if they exist
    let termoData = getTermoEntregaData(obraId);
    if (termoData.success && termoData.items && termoData.items.length > 0) {
        physicalItems = termoData.items; 
        if (termoData.cliente) cliente = termoData.cliente;
        if (termoData.projeto) projeto = termoData.projeto;
    }

    if (vtp === 0) vtp = calculatedVtp;

    // 5. Billing History Check
    let historyMap = {};
    let autoCount = 1;
    let totalFaturadoHistorico = 0;

    const histSs = SpreadsheetApp.openById(FIN_DB_ID);
    const histSheet = histSs.getSheetByName("DB-Historico_Autos");
    if (histSheet && histSheet.getLastRow() > 1) {
      const histData = histSheet.getDataRange().getValues();
      for (let i = 1; i < histData.length; i++) {
        if (String(histData[i][2]).trim().toLowerCase() === cleanObraId) {
          autoCount++; 
          totalFaturadoHistorico += safeNum(histData[i][7]); 
          let snapshotStr = histData[i][9]; 
          if (snapshotStr) {
            try {
              let pastItems = JSON.parse(snapshotStr);
              pastItems.forEach(pItem => {
                historyMap[String(pItem.codigo).toLowerCase()] = safeNum(pItem.qtdAcumulada);
              });
            } catch(e) {}
          }
        }
      }
    }

    // 6. Calculate Final Auto Values
    let finalItems = [];
    let somaFisicaContrato = 0;

    physicalItems.forEach(pItem => {
        let searchName = pItem.desc.toLowerCase();
        let baseName = searchName.split(" - ")[0].trim();
        let precoUnit = safeNum(pricesMap[searchName]) || safeNum(pricesMap[baseName]) || 0;
        let qtdAcumulada = safeNum(historyMap[String(pItem.codigo).toLowerCase()]);
        
        let qtdContrato = safeNum(pItem.qtdContratada);
        let qtdExecutada = safeNum(pItem.qtdExecutada);
        
        let qtdEsteAuto = qtdExecutada - qtdAcumulada;
        if (qtdEsteAuto < 0) qtdEsteAuto = 0;

        // 🚀 THE FIX: If AutoCount is 1, always invoice the full quantity up front initially
        if (autoCount === 1) qtdEsteAuto = qtdContrato;

        let valorContratoLinha = qtdContrato * precoUnit;
        somaFisicaContrato += valorContratoLinha;

        let itemFinal = {
          codigo: pItem.codigo,
          desc: pItem.longDesc || pItem.desc, 
          un: pItem.un,
          qtdContrato: qtdContrato,
          precoUnit: precoUnit,
          valorContrato: valorContratoLinha,
          qtdAcumulada: qtdAcumulada,
          valorAcumulado: qtdAcumulada * precoUnit, 
          qtdEsteAuto: qtdEsteAuto,
          valorEsteAuto: qtdEsteAuto * precoUnit
        };

        if (itemFinal.qtdContrato > 0 || itemFinal.qtdEsteAuto > 0 || itemFinal.qtdAcumulada > 0) {
            finalItems.push(itemFinal);
        }
    });

    let gapFinanceiro = vtp - somaFisicaContrato;
    if (gapFinanceiro > 0.05 || gapFinanceiro < -0.05) { 
        let gapKey = "500-vmo";
        let gapAcumulada = safeNum(historyMap[gapKey]);
        
        // 🚀 THE FIX: If it is the first auto (or final), we invoice the VMO difference!
        let gapEsteAuto = (autoCount === 1 || isFinal) ? (1 - gapAcumulada) : 0; 
        if (gapEsteAuto < 0) gapEsteAuto = 0;

        finalItems.push({
            codigo: "500",
            desc: "Logística, Deslocações e/ou Ajuste Comercial (Valor Mínimo de Obra)",
            un: "vg",
            qtdContrato: 1,
            precoUnit: gapFinanceiro,
            valorContrato: gapFinanceiro,
            qtdAcumulada: gapAcumulada,
            valorAcumulado: gapAcumulada * gapFinanceiro,
            qtdEsteAuto: gapEsteAuto,
            valorEsteAuto: gapEsteAuto * gapFinanceiro
        });
    }
    
    const clientesSheet = crmSs.getSheetByName("DB-Clientes");
    if (clientesSheet) {
        const cliData = clientesSheet.getDataRange().getValues();
        for (let i = 1; i < cliData.length; i++) {
            if (String(cliData[i][2]).trim().toLowerCase() === cliente.toLowerCase()) {
                nif = String(cliData[i][3]).trim() || "S/NIF";
                break;
            }
        }
    }

    return {
      success: true, cliente: cliente, nif: nif, projeto: projeto,
      pcNumber: pcNumber, vtp: vtp, autoNumber: autoCount, 
      isFinal: isFinal, totalFaturadoHistorico: totalFaturadoHistorico, items: finalItems,
      condPagamento: condPagamento
    };

  } catch (error) {
    return { success: false, message: "Erro Backend: " + error.toString() };
  }
}

function gerarPropostaAutoPDF(payload) {
  try {
    const TEMPLATE_PA_ID = "1y9Ymet0ctCg8yLCp3bzjPUMFE7uLZpvCHJOga_tgjuQ";
    const FIN_DB_ID = "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";
    const formatEUR = (num) => Number(num || 0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + " €";

    const rootFolder = DriveApp.getFolderById("10oRNGSAxFDuKbLZT49opFCOj086TAPgT");
    let getFolder = function(parent, name) {
        let folders = parent.searchFolders("title = '" + name.replace(/'/g, "\\'") + "'");
        return folders.hasNext() ? folders.next() : parent.createFolder(name);
    };
    const clientFolder = getFolder(rootFolder, payload.cliente);
    const projectFolder = getFolder(clientFolder, payload.projeto);
    const autosFolder = getFolder(projectFolder, "Autos e Termos");

    const docName = `Auto_Medicao_${payload.autoNumber}_${payload.obraId}_${Utilities.formatDate(new Date(), "GMT", "yyyyMMdd")}`;
    const tempFile = DriveApp.getFileById(TEMPLATE_PA_ID).makeCopy(docName, autosFolder);
    const doc = DocumentApp.openById(tempFile.getId());
    const body = doc.getBody();
    const header = doc.getHeader(); 

    const cleanPC = String(payload.pcNumber || "N/D").split(" - ")[0].trim();

    if (header) header.replaceText("\\{\\{PA_NO\\}\\}", "AUTO Nº " + payload.autoNumber);
    body.replaceText("\\{\\{PA_NO\\}\\}", "AUTO Nº " + payload.autoNumber);
    body.replaceText("\\{\\{CLIENTE\\}\\}", payload.cliente || "N/D");
    body.replaceText("\\{\\{NIF\\}\\}", payload.nif || "N/D");
    body.replaceText("\\{\\{OBRA\\}\\}", payload.projeto || "N/D");
    body.replaceText("\\{\\{DATA\\}\\}", Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy"));
    body.replaceText("\\{\\{PC_NO\\}\\}", cleanPC);
    body.replaceText("\\{\\{VTP\\}\\}", formatEUR(payload.vtp));
    body.replaceText("\\{\\{%_SINAL\\}\\}", (payload.sinalPercent || 0) + "%");
    body.replaceText("\\{\\{VALOR_ANTICIPADO\\}\\}", formatEUR(payload.sinalValor));

    const tables = body.getTables();
    let targetTable = null;
    let templateRow = null;

    for (let i = 0; i < tables.length; i++) {
      let tableText = tables[i].getText();
      if (tableText.includes("{{TABELA_ITENS}}")) {
        targetTable = tables[i];
        for (let r = 0; r < targetTable.getNumRows(); r++) {
          if (targetTable.getRow(r).getText().includes("{{TABELA_ITENS}}")) {
            templateRow = targetTable.getRow(r);
            break;
          }
        }
        break;
      }
    }

    if (targetTable && templateRow) {
      const rowIndex = targetTable.getChildIndex(templateRow);
      payload.items.forEach((item, index) => {
        let newRow = targetTable.insertTableRow(rowIndex + index + 1, templateRow.copy());
        newRow.replaceText("\\{\\{TABELA_ITENS\\}\\}", "");

        newRow.getCell(0).setText(String(item.codigo || "-"));
        newRow.getCell(1).setText(String(item.desc || "-"));
        newRow.getCell(2).setText(String(item.un || "-"));
        newRow.getCell(3).setText(Number(item.qtdContrato || 0).toFixed(2));
        newRow.getCell(4).setText(formatEUR(item.precoUnit));
        newRow.getCell(5).setText(formatEUR(item.valorContrato));
        newRow.getCell(6).setText(Number(item.qtdAcumulada || 0).toFixed(2));
        newRow.getCell(7).setText(formatEUR(item.valorAcumulado));
        newRow.getCell(8).setText(Number(item.qtdEsteAuto || 0).toFixed(2));
        newRow.getCell(9).setText(formatEUR(item.valorEsteAuto));

        for (let c = 0; c < 10; c++) newRow.getCell(c).editAsText().setFontSize(8); 
      });
      targetTable.removeRow(rowIndex);
    }

    let calcTotalEsteAuto = 0; 
    let calcTotalExecutadoGeral = 0; 
    
    payload.items.forEach(item => {
        calcTotalEsteAuto += (parseFloat(item.valorEsteAuto) || 0);
        calcTotalExecutadoGeral += (((parseFloat(item.qtdAcumulada) || 0) + (parseFloat(item.qtdEsteAuto) || 0)) * (parseFloat(item.precoUnit) || 0));
    });

    let vtp = parseFloat(payload.vtp) || 0;
    let sinalPercent = parseFloat(payload.sinalPercent) || 0;
    let aFaturar = 0;
    let sinalValor = 0;

    if (payload.autoNumber === 1 && calcTotalEsteAuto === 0) {
        sinalValor = (vtp * (sinalPercent / 100));
        aFaturar = sinalValor;
    } else if (payload.isFinal) {
        aFaturar = calcTotalExecutadoGeral - (parseFloat(payload.totalFaturadoHistorico) || 0);
        if (aFaturar < 0) aFaturar = 0;
        sinalValor = parseFloat(payload.totalFaturadoHistorico) || 0; 
    } else {
        sinalValor = (vtp * (sinalPercent / 100)); 
        aFaturar = calcTotalEsteAuto - sinalValor;
        if (aFaturar < 0) aFaturar = 0;
    }

    let contratoSinal = vtp * (sinalPercent / 100);

    // 🚀 THE ULTIMATE SUMMARY TABLE FIX
    // We ignore the body.replaceText entirely for these tags and force inject the cells.
    const summaryMap = {
        "{{CONTRATO_TOTAL}}": formatEUR(vtp),
        "{{CONTRATO_SINAL}}": formatEUR(contratoSinal),
        "{{CONTRATO_A_PAGAR}}": formatEUR(vtp - contratoSinal),
        "{{ACUMULADO_TOTAL}}": formatEUR(calcTotalExecutadoGeral),
        "{{ACUMULADO_SINAL}}": formatEUR(payload.totalFaturadoHistorico || 0),
        "{{ACUMULADO_A_PAGAR}}": formatEUR(calcTotalExecutadoGeral - (payload.totalFaturadoHistorico || 0)),
        "{{AUTO_TOTAL}}": formatEUR(calcTotalEsteAuto),
        "{{AUTO_SINAL}}": formatEUR(sinalValor),
        "{{AUTO_A_PAGAR}}": formatEUR(aFaturar)
    };

    const allTables = body.getTables();
    for (let i = 0; i < allTables.length; i++) {
        let tText = allTables[i].getText();
        if (tText.includes("Custo Total") && tText.includes("Valor a Pagar")) {
            for (let r = 0; r < allTables[i].getNumRows(); r++) {
                let row = allTables[i].getRow(r);
                for (let c = 0; c < row.getNumCells(); c++) {
                    let cell = row.getCell(c);
                    let cellText = cell.getText();
                    for (let tag in summaryMap) {
                        if (cellText.includes(tag)) {
                            // Erase whatever invisible formatting was there, write the number, and force it to be visible!
                            cell.setText(summaryMap[tag]); 
                            cell.editAsText().setForegroundColor("#000000").setFontSize(9).setBold(true);
                        }
                    }
                }
            }
        }
    }

    doc.saveAndClose();

    let rawPdfBlob = tempFile.getAs(MimeType.PDF).setName(`${docName}.pdf`);
    const pdfBlob = (typeof compressPdfBlobIfConfigured === "function")
      ? compressPdfBlobIfConfigured(rawPdfBlob, `${docName}.pdf`, payload ? payload._ilovePdf : null)
      : rawPdfBlob;
    const finalPdf = autosFolder.createFile(pdfBlob).setName(`${docName}.pdf`);
    tempFile.setTrashed(true);
    const pdfUrl = finalPdf.getUrl();

    const finSs = SpreadsheetApp.openById(FIN_DB_ID);
    let histSheet = finSs.getSheetByName("DB-Historico_Autos");
    if (!histSheet) {
        histSheet = finSs.insertSheet("DB-Historico_Autos");
        histSheet.appendRow(["ID Auto", "Data Emissão", "ID Obra", "Projeto", "Referência Proposta (PC)", "Valor Este Auto", "Sinal Deduzido", "Total a Pagar (Cliente)", "Link PDF", "Snapshot Quantidades (JSON)"]);
    }

    let snapshotData = payload.items.map(i => ({
        codigo: i.codigo,
        qtdAcumulada: (parseFloat(i.qtdAcumulada) || 0) + (parseFloat(i.qtdEsteAuto) || 0)
    }));

    histSheet.appendRow([
        `AUTO-${payload.autoNumber}-${payload.obraId}`, new Date(), payload.obraId, payload.projeto, cleanPC,
        calcTotalEsteAuto, sinalValor, aFaturar, pdfUrl, JSON.stringify(snapshotData)
    ]);

    const crmSs = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const obrasSheet = crmSs.getSheetByName("DB-Obras");
    const obrasData = obrasSheet.getDataRange().getValues();
    let cleanObraId = String(payload.obraId).split(" - ")[0].trim().toLowerCase();

    for (let i = 1; i < obrasData.length; i++) {
        if (String(obrasData[i][0]).toLowerCase().includes(cleanObraId) ||
            String(obrasData[i][5]).toLowerCase().includes(cleanObraId)) {
            obrasSheet.getRange(i + 1, 21).clearDataValidations();
            obrasSheet.getRange(i + 1, 21).setValue("Proposta Auto"); 
            let pcSync = String(obrasData[i][4] || "").split(" - ")[0].trim();
            let projSync = String(obrasData[i][3] || "").trim();
            if (typeof syncObraStatusToComercialPipeline === 'function') {
              syncObraStatusToComercialPipeline(pcSync, projSync, "Proposta Auto");
            }
            break;
        }
    }

    return { success: true, pdfUrl: pdfUrl };

  } catch (error) {
    return { success: false, message: "Erro ao gerar PDF: " + error.toString() };
  }
}

// ============================================================================
// 🚀 THE FINANCIAL GATEKEEPER FUNCTIONS (Phase 3 -> Phase 4/5)
// ============================================================================


/**
 * BUTTON 2: Saltar Auto ➔ Faturar
 * The Financial Manager skips the measurement phase and goes straight to Invoicing.
 */
function gatekeeperFaturar(obraId) {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = db.getSheetByName("DB-Obras");
    const data = sheet.getDataRange().getValues();
    
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
        // 🚀 TRUE FLOW: Writes exact CSV string for Zone 3 Faturação
        sheet.getRange(i + 1, 21).clearDataValidations();
        sheet.getRange(i + 1, 21).setValue("Faturas por Emitir");
        let pcSync = String(data[i][4] || "").split(" - ")[0].trim();
        let projSync = String(data[i][3] || "").trim();
        if (typeof syncObraStatusToComercialPipeline === 'function') {
          syncObraStatusToComercialPipeline(pcSync, projSync, "Faturas por Emitir");
        }
        return { success: true, message: "Movido para Faturas por Emitir com sucesso!" };
      }
    }
    throw new Error("Obra não encontrada.");
  } catch (e) {
    return { success: false, message: e.message };
  }
}

/**
 * BUTTON 3: Saltar Pag. ➔ Obras (THE DATA BRIDGE)
 * The Financial Manager skips payment and forces the job into Operations.
 */
function gatekeeperObras(obraId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000); 

  try {
    const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = db.getSheetByName("DB-Obras");
    const data = sheet.getDataRange().getValues();
    let targetRow = -1;
    let pcBase = "";
    let projName = "";

    // 1. Find the existing Obra and move it to "Enviado a Produção"
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
        targetRow = i + 1;
        pcBase = String(data[i][4]).split(" - ")[0].trim(); 
        projName = String(data[i][3] || "").trim();
        
        // Col 21 is Estado Financeiro Kanban
        sheet.getRange(targetRow, 21).clearDataValidations();
        sheet.getRange(targetRow, 21).setValue("Enviado a Produção");
        break;
      }
    }
    
    if (targetRow === -1) throw new Error("Obra não encontrada em DB-Obras.");

    // 2. THE DATA BRIDGE: Push Materials & Labor to the Field App
    executarDataBridgeObras(db, obraId, pcBase);

    // 3. Keep Pipeline in sync
    if (typeof syncObraStatusToComercialPipeline === 'function') {
      syncObraStatusToComercialPipeline(pcBase, projName, "Enviado a Produção");
    }

    SpreadsheetApp.flush();
    lock.releaseLock();
    return { success: true, message: "Aprovado! Obra enviada para a Produção." };
  } catch (e) {
    lock.releaseLock();
    return { success: false, message: e.message };
  }
}

/**
 * SMART BUTTON: Pago ➔ Produção (or Pago to archive if 100%)
 */
function confirmarPagamentoProducao(obraId, isFinished) {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = db.getSheetByName("DB-Obras");
    const data = sheet.getDataRange().getValues();
    let targetRow = -1;
    let pcBase = "";
    let projName = "";
    
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
        targetRow = i + 1;
        pcBase = String(data[i][4]).split(" - ")[0].trim();
        projName = String(data[i][3] || "").trim();
        
        sheet.getRange(targetRow, 21).clearDataValidations();
        if (isFinished === true || isFinished === "true") {
            // 🚀 TRUE FLOW: Job is done, invoice is paid. Mark as "Pago" (Drops off the active board)
            sheet.getRange(targetRow, 21).setValue("Pago");
            if (typeof syncObraStatusToComercialPipeline === 'function') {
              syncObraStatusToComercialPipeline(pcBase, projName, "Concluída");
            }
        } else {
            // 🚀 TRUE FLOW: Initial invoice paid. Green light for operations.
            sheet.getRange(targetRow, 21).setValue("Enviado a Produção"); 
            if (typeof syncObraStatusToComercialPipeline === 'function') {
              syncObraStatusToComercialPipeline(pcBase, projName, "Enviado a Produção");
            }
            
            // Only run the Data Bridge if it's a NEW job (0%)
            let progresso = String(data[i][18]).trim();
            if (progresso === "0%" || progresso === "") {
                executarDataBridgeObras(db, obraId, pcBase);
            }
        }
        break;
      }
    }
    
        if (targetRow === -1) throw new Error("Obra não encontrada.");
        try { CacheService.getScriptCache().remove("obras_data"); } catch (ce) {}
        
        return { success: true, message: isFinished ? "Fatura Paga! Processo Concluído." : "Pagamento Confirmado! Obra enviada para Produção." };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

/**
 * HELPER: The standalone Data Bridge
 */
function executarDataBridgeObras(erpSs, obraNo, pcBase) {
    try {
        let safeBaseTechId = pcBase.replace("PC", "O"); 

        const propSs = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
        const propSheet = propSs.getSheetByName("DB-Propostas_Valores");
        if (propSheet) {
            const pData = propSheet.getDataRange().getValues();
            for (let i = 1; i < pData.length; i++) {
                let rowPcBase = String(pData[i][0]).split(" - ")[0].trim();
                if (rowPcBase === pcBase) {
                    let orcBaseCol = String(pData[i][1]).trim(); 
                    if (orcBaseCol && orcBaseCol !== "") {
                        safeBaseTechId = orcBaseCol.split(" - ")[0].split(".")[0].trim(); 
                    }
                    break;
                }
            }
        }
        
        const orcLinhasSheet = erpSs.getSheetByName("DB-Orcamentos_Linhas");
        let itensObraSheet = erpSs.getSheetByName("DB-Itens_Obra");
        
        if (orcLinhasSheet && itensObraSheet) {
            const allItems = orcLinhasSheet.getDataRange().getValues();
            let itemsAdded = 0; 
            
            for (let i = 1; i < allItems.length; i++) {
                let rowTechId = String(allItems[i][3]).trim(); 
                let safeRowTechId = rowTechId.split(" - ")[0].split(".")[0].trim();
                
                if (safeRowTechId === safeBaseTechId && safeBaseTechId !== "") { 
                    let atividade = String(allItems[i][11]).trim(); 
                    let unidade = String(allItems[i][12]).trim();   
                    let qtd = parseFloat(allItems[i][13]) || 0;     
                    let elemento = String(allItems[i][18]).trim();  
                    let displayName = elemento ? `${atividade} - ${elemento}` : atividade;
                    
                    if (qtd > 0) {
                        itensObraSheet.appendRow([obraNo, displayName, unidade, qtd, 0, 0, 0, 0]);
                        itemsAdded++;
                    }
                }
            }
            console.log("Data Bridge Executado: " + itemsAdded + " itens adicionados.");
        }
    } catch(e) {
        console.error("Erro no Data Bridge: " + e.message);
    }
}

function generatePortalDraftEmail(obraId, projetoName, userEmail) {
    try {
        const portalUrl = PUBLIC_PORTAL_URL + "?arranque=" + encodeURIComponent(obraId);
        
        let emailSubject = "Confirmação de Arranque e Faturação: " + projetoName;
        
        let buttonHtml = `
            <br>
            <table border="0" cellspacing="0" cellpadding="0">
              <tr>
                <td align="center" style="border-radius: 4px; background-color: #28a745;" bgcolor="#28a745">
                  <a href="${portalUrl}" target="_blank" style="font-size: 14px; font-family: Helvetica, Arial, sans-serif; color: #ffffff !important; text-decoration: none; border-radius: 4px; padding: 12px 24px; display: inline-block; font-weight: bold; border: 1px solid #28a745;">
                    Aceder ao Portal de Confirmação
                  </a>
                </td>
              </tr>
            </table>
            <br>`;

        let emailBody = `
            <p>Caro Cliente,</p>
            <p>Agradecemos a adjudicação do projeto <strong>${projetoName}</strong>.</p>
            <p>Para podermos dar seguimento ao processo e emitirmos a documentação de arranque, solicitamos que aceda ao nosso portal seguro e confirme o procedimento de faturação pretendido.</p>
            ${buttonHtml}
            <p>Aproveitamos a oportunidade para solicitar que nos informem sobre as vossas instruções específicas para a apresentação de faturas, bem como o endereço de email correto para o envio das mesmas.</p>
            <br>
            <p>Aguardamos a sua validação.</p>
            <p>Com os melhores cumprimentos,</p>
            <p><strong>Departamento Financeiro</strong><br>CONCRETEcare</p>
        `;
        
        try {
            const EMAIL_DB_ID = "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4"; 
            const emailSs = SpreadsheetApp.openById(EMAIL_DB_ID);
            const emailSheet = emailSs.getSheetByName("DB-Email_Bodies") || emailSs.getSheets()[0];
            
            if (emailSheet) {
                const data = emailSheet.getDataRange().getValues();
                const headers = data[0];
                const typeIdx = headers.findIndex(h => String(h).trim() === "Work Type");
                const subjIdx = headers.findIndex(h => String(h).trim().includes("Subdject") || String(h).trim().includes("Subject"));
                const bodyIdx = headers.findIndex(h => String(h).trim() === "Body");

                if (typeIdx !== -1 && subjIdx !== -1 && bodyIdx !== -1) {
                    for (let i = 1; i < data.length; i++) {
                        if (String(data[i][typeIdx]).trim().toLowerCase() === "portal_arranque") {
                            let rawSubj = String(data[i][subjIdx]) || emailSubject;
                            let rawBody = String(data[i][bodyIdx]) || emailBody;
                            emailSubject = rawSubj.replace(/\{\{OBRA\}\}/gi, projetoName).replace(/\{\{PROJECT\}\}/gi, projetoName);
                            emailBody = rawBody.replace(/\{\{OBRA\}\}/gi, projetoName).replace(/\{\{PROJECT\}\}/gi, projetoName).replace(/\{\{PORTAL_BUTTON\}\}/gi, buttonHtml).replace(/\{\{URL\}\}/gi, portalUrl);
                            if (!emailBody.includes("<p>") && !emailBody.includes("<br>")) emailBody = emailBody.replace(/\n/g, "<br>");
                            break; 
                        }
                    }
                }
            }
        } catch (dbErr) {
            console.error("Error reading DB-Email_Bodies: " + dbErr.message);
        }

        let clientEmailAddress = "";
        try {
            const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
            const cleanObraId = String(obraId).trim().toUpperCase(); 
            
            const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
            const PROPOSTAS_DB_ID = "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";

            let pcRef = "";
            const ssErp = SpreadsheetApp.openById(DB_SPREADSHEET_ID);

            if (cleanObraId.includes("PC-")) {
                pcRef = cleanObraId.split(" - ")[0]; 
            } else {
                const sheetObras = ssErp.getSheetByName("DB-Obras");
                if (sheetObras) {
                    const oData = sheetObras.getDataRange().getValues();
                    let dynObraId = oData[0].findIndex(h => norm(h).includes("obrano"));
                    let dynPcRef = oData[0].findIndex(h => norm(h).includes("pcref"));
                    
                    let colObraId = dynObraId !== -1 ? dynObraId : 5; 
                    let colPcRef = dynPcRef !== -1 ? dynPcRef : 4;    

                    for (let i = 1; i < oData.length; i++) {
                        if (String(oData[i][colObraId]).trim().toUpperCase().includes(cleanObraId)) {
                            pcRef = String(oData[i][colPcRef]).trim().split(" - ")[0]; 
                            break;
                        }
                    }
                }
            }

            let diretorNome = "";
            if (pcRef) {
                const ssProp = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
                const sheetProp = ssProp.getSheetByName("DB-Propostas") || ssProp.getSheetByName("DB-Propostas_Valores");
                if (sheetProp) {
                    const pData = sheetProp.getDataRange().getValues();
                    let dynPcNum = pData[0].findIndex(h => norm(h).includes("pcnumber") || norm(h).includes("idproposta"));
                    let dynDiretor = pData[0].findIndex(h => norm(h).includes("director") || norm(h).includes("diretor"));
                    
                    let colPcNum = dynPcNum !== -1 ? dynPcNum : 1; 
                    let colDiretor = dynDiretor !== -1 ? dynDiretor : 7; 
                    
                    for (let i = 1; i < pData.length; i++) {
                        if (String(pData[i][colPcNum]).trim().toUpperCase().includes(pcRef.toUpperCase())) {
                            diretorNome = String(pData[i][colDiretor]).trim(); 
                            break;
                        }
                    }
                }
            }

            if (diretorNome) {
                const sheetCont = ssErp.getSheetByName("DB-Contactos");
                if (sheetCont) {
                    const cData = sheetCont.getDataRange().getValues();
                    let dynNome = cData[0].findIndex(h => norm(h).includes("nomecompleto"));
                    let dynEmail = cData[0].findIndex(h => norm(h) === "email");
                    
                    let colNome = dynNome !== -1 ? dynNome : 2; 
                    let colEmail = dynEmail !== -1 ? dynEmail : 5; 
                    
                    let cleanSearchName = norm(diretorNome);
                    for (let i = 1; i < cData.length; i++) {
                        if (norm(cData[i][colNome]) === cleanSearchName) {
                            clientEmailAddress = String(cData[i][colEmail]).trim(); 
                            break;
                        }
                    }
                }
            }
        } catch (emailErr) {
            console.error("Error in 3-Step Email Fetch: " + emailErr.message);
        }

        let aliases = GmailApp.getAliases();
        let targetEmail = "faturacao@concretecare.pt";
        
        let foundAlias = aliases.find(a => a.toLowerCase().trim() === targetEmail) || aliases.find(a => a.toLowerCase().includes("faturacao"));
        let options = { htmlBody: emailBody };
        if (foundAlias) options.from = foundAlias;

        let draft = GmailApp.createDraft(
            clientEmailAddress, 
            emailSubject,
            "", 
            options
        );
        
        // 🚀 THE FIX: Pass userEmail here instead of Session
        let activeEmail = foundAlias || userEmail || "sistema@concretecare.pt";
        return { success: true, draftUrl: "https://mail.google.com/mail/?authuser=" + activeEmail + "#drafts?compose=" + draft.getId() };
        
    } catch (e) {
        return { success: false, message: e.message };
    }
}

function debugEmailLookup() {
    const testObraId = "OBRA-26442"; // <-- REPLACE THIS WITH YOUR TEST OBRA ID (e.g., "OBR-26442")
    
    Logger.log("--- STARTING DIAGNOSTIC FOR: " + testObraId + " ---");
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    const cleanObraId = testObraId.trim().toUpperCase();
    
    const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
    const PROPOSTAS_DB_ID = "1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4";

    let pcRef = "";
    let diretorNome = "";
    let emailResult = "";

    try {
        // STEP 1: DB-Obras
        const ssErp = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const sheetObras = ssErp.getSheetByName("DB-Obras");
        const oData = sheetObras.getDataRange().getValues();
        const colObraId = oData[0].findIndex(h => norm(h).includes("idobra"));
        const colPcRef = oData[0].findIndex(h => norm(h).includes("pcref"));
        
        for (let i = 1; i < oData.length; i++) {
            let idColA = colObraId > -1 ? String(oData[i][colObraId] || "").trim().toUpperCase() : "";
            let idColF = String(oData[i][5] || "").trim().toUpperCase();
            if ((idColA && idColA.includes(cleanObraId)) || (idColF && idColF.includes(cleanObraId))) {
                let pcIdx = colPcRef > -1 ? colPcRef : 4;
                pcRef = String(oData[i][pcIdx] || "").trim().split(" - ")[0]; 
                break;
            }
        }
        Logger.log("STEP 1 (DB-Obras): Encontrou PC Referência? -> " + (pcRef ? pcRef : "FALHOU"));

        // STEP 2: DB-Propostas
        if (pcRef) {
            const ssProp = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
            const sheetProp = ssProp.getSheetByName("DB-Propostas");
            const pData = sheetProp.getDataRange().getValues();
            const colPcNum = pData[0].findIndex(h => norm(h).includes("pcnumber") || norm(h).includes("idproposta"));
            const colDiretor = pData[0].findIndex(h => norm(h).includes("director") || norm(h).includes("diretor"));
            
            for (let i = 1; i < pData.length; i++) {
                if (String(pData[i][colPcNum]).trim().toUpperCase().includes(pcRef.toUpperCase())) {
                    diretorNome = String(pData[i][colDiretor]).trim(); 
                    break;
                }
            }
        }
        Logger.log("STEP 2 (DB-Propostas): Encontrou Diretor de Obra? -> " + (diretorNome ? diretorNome : "FALHOU"));

        // STEP 3: DB-Contactos
        if (diretorNome) {
            const sheetCont = ssErp.getSheetByName("DB-Contactos");
            const cData = sheetCont.getDataRange().getValues();
            const colNome = cData[0].findIndex(h => norm(h).includes("nomecompleto"));
            const colEmail = cData[0].findIndex(h => norm(h) === "email");
            
            let cleanSearchName = norm(diretorNome);
            for (let i = 1; i < cData.length; i++) {
                if (norm(cData[i][colNome]) === cleanSearchName) {
                    emailResult = String(cData[i][colEmail]).trim(); 
                    break;
                }
            }
        }
        Logger.log("STEP 3 (DB-Contactos): Encontrou Email? -> " + (emailResult ? emailResult : "FALHOU"));

    } catch (e) {
        Logger.log("ERROR CRASH: " + e.message);
    }
}

// ==========================================
// REGISTAR FATURAS E MOVER CARTÃO
// ==========================================
function registarFaturasEMover(obraId, faturasParaGerar) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);

    try {
        const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
        const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        
        // 1. Escrever na DB-Faturacao
        const sheetFat = db.getSheetByName("DB-Faturacao");
        if (sheetFat) {
            let dataEmissao = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy");
            
            // Assume 30 dias de vencimento por defeito (pode ser ajustado no futuro)
            let dataVencimentoObj = new Date();
            dataVencimentoObj.setDate(dataVencimentoObj.getDate() + 30);
            let dataVencimento = Utilities.formatDate(dataVencimentoObj, "Europe/Lisbon", "dd/MM/yyyy");

            faturasParaGerar.forEach(fat => {
                let uniqueFatId = "FAT-" + new Date().getTime() + Math.floor(Math.random() * 100);
                
                // Colunas: ID Fatura | Obra No | Descrição | Valor (€) | Data Emissão | Data Vencimento | Estado
                sheetFat.appendRow([
                    uniqueFatId,
                    obraId,
                    fat.desc,
                    fat.val,
                    dataEmissao,
                    dataVencimento,
                    "Pendente no TOConline"
                ]);
            });
        }

        lock.releaseLock();
        
        // 2. Chamar o Gatekeeper para mover o cartão para "Fatura Inicial"
        return gatekeeperEmitirFatura(obraId);
        
    } catch(e) {
        lock.releaseLock();
        return { success: false, message: e.message };
    }
}

// ==========================================
// GATEKEEPER: MOVER PARA FATURA INICIAL
// ==========================================
function gatekeeperEmitirFatura(obraId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000); 

  try {
    const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = db.getSheetByName("DB-Obras");
    const data = sheet.getDataRange().getValues();
    let targetRow = -1;
    let pcBase = "";
    let projName = "";

    // 1. Mover em DB-Obras
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
        targetRow = i + 1;
        pcBase = String(data[i][4]).split(" - ")[0].trim(); 
        projName = String(data[i][3] || "").trim();
        
        sheet.getRange(targetRow, 21).clearDataValidations();
        sheet.getRange(targetRow, 21).setValue("Fatura Inicial"); // Col 21 = Estado Kanban
        break;
      }
    }
    
    if (targetRow === -1) throw new Error("Obra não encontrada em DB-Obras.");

    // 2. Sincronizar na Pipeline
    if (typeof syncObraStatusToComercialPipeline === 'function') {
        syncObraStatusToComercialPipeline(pcBase, projName, "Fatura Inicial");
    }

    SpreadsheetApp.flush();
    lock.releaseLock();
    return { success: true, message: "Movido para Fatura Inicial." };
  } catch (e) {
    lock.releaseLock();
    return { success: false, message: e.message };
  }
}

// ==========================================
// UNIVERSAL OVERRIDE SYNC (DROPDOWN)
// ==========================================
function forceAdminStatusSync(obraId, novoEstado) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    
    try {
        const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
        const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const sheet = db.getSheetByName("DB-Obras");
        const data = sheet.getDataRange().getValues();
        let targetRow = -1;
        let pcBase = "";
        let projName = "";

        // 1. Move it in DB-Obras
        for (let i = 1; i < data.length; i++) {
            if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
                targetRow = i + 1;
                pcBase = String(data[i][4]).split(" - ")[0].trim();
                projName = String(data[i][3] || "").trim();
                sheet.getRange(targetRow, 21).clearDataValidations();
                sheet.getRange(targetRow, 21).setValue(novoEstado);
                break;
            }
        }

        if (targetRow === -1) throw new Error("Obra não encontrada no ERP.");

        // 2. Sync it exactly in the Commercial Pipeline
        if (typeof syncObraStatusToComercialPipeline === 'function') {
            syncObraStatusToComercialPipeline(pcBase, projName, novoEstado);
        }

        try { CacheService.getScriptCache().remove("obras_data"); } catch (ce) {}
        SpreadsheetApp.flush();
        lock.releaseLock();
        return { success: true };
        
    } catch(e) {
        lock.releaseLock();
        throw new Error(e.message);
    }
}

// ==========================================
// BACKEND: HANDOFF TO PRODUCTION (WITH AUTO-ASSIGN)
// ==========================================
function serverGatekeeperObras(obraId) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    
    try {
        const DB_SPREADSHEET_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
        const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        
        const sheetObras = db.getSheetByName("DB-Obras");
        const dataObras = sheetObras.getDataRange().getValues();
        
        const sheetColab = db.getSheetByName("DB-Colaboradores");
        const dataColab = sheetColab ? sheetColab.getDataRange().getValues() : [];

        let targetRow = -1;
        let pcBase = "";
        let projName = "";
        let zonaObra = "";

        // 1. Encontrar a obra na base de dados
        for (let i = 1; i < dataObras.length; i++) {
            if (String(dataObras[i][5]).trim() === obraId || String(dataObras[i][0]).trim() === obraId) {
                targetRow = i + 1;
                pcBase = String(dataObras[i][4]).split(" - ")[0].trim();
                projName = String(dataObras[i][3] || "").trim();
                zonaObra = String(dataObras[i][6]).trim().toLowerCase(); // Coluna G (Índice 6) = Zona da Obra
                break;
            }
        }

        if (targetRow === -1) throw new Error("Obra não encontrada no ERP.");

        // 2. Procurar o Encarregado responsável por esta Zona
        let encarregadoAtribuido = "";
        if (zonaObra !== "" && dataColab.length > 0) {
            for (let j = 1; j < dataColab.length; j++) {
                let nomeColab = String(dataColab[j][1]).trim(); // Coluna B
                let cargoColab = String(dataColab[j][2]).toLowerCase().trim(); // Coluna C
                let zonaColab = String(dataColab[j][11]).toLowerCase().trim(); // Coluna L (Índice 11) = Zona do Colaborador

                if (cargoColab.includes("encarregado") && zonaColab === zonaObra) {
                    encarregadoAtribuido = nomeColab;
                    break; // Encontrou o encarregado, pára de procurar
                }
            }
        }

        // 3. Atualizar o DB-Obras com o Estado e o Encarregado
        sheetObras.getRange(targetRow, 21).clearDataValidations();
        sheetObras.getRange(targetRow, 21).setValue("Em preparação"); // Coluna U = Kanban Status
        if (encarregadoAtribuido !== "") {
            sheetObras.getRange(targetRow, 13).setValue(encarregadoAtribuido); // Coluna M = Encarregado
        }

        // 4. Sincronizar o Pipeline Comercial
        if (typeof syncObraStatusToComercialPipeline === 'function') {
            syncObraStatusToComercialPipeline(pcBase, projName, "Em preparação");
        }

        SpreadsheetApp.flush();
        lock.releaseLock();
        return { success: true, message: "Obra enviada para " + encarregadoAtribuido };
        
    } catch(e) {
        lock.releaseLock();
        return { success: false, message: e.message };
    }
}

/**
 * ============================================================================
 * 📊 OBRA FINANCIAL OVERVIEW (360º JOB-SITE FINANCIAL VIEW)
 * ============================================================================
 * Agrega todos os dados financeiros de uma obra específica (por ID_Obra ou PC Ref):
 * 1. Contrato & Propostas (Proposta Principal + Extras, Condições de Pagamento)
 * 2. Faturação & Cobranças (Faturas Emitidas, Pagas, Pendentes, Vencidas)
 * 3. Produção & Autos de Medição (Valor Contratado vs Executado por item, Histórico de Autos)
 * 4. Custos Operacionais & Margem (Horas Planeadas vs Reais, Materiais Armazém, Logística)
 */
function getObraFinanceiroOverview(obraIdInput) {
    try {
        const cleanInput = String(obraIdInput || "").trim();
        if (!cleanInput) {
            return { success: false, message: "ID da Obra não fornecido." };
        }

        const ssMain = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        const ssProp = SpreadsheetApp.openById(PROPOSTAS_DB_ID);

        const parseNum = (v) => {
            if (typeof v === 'number') return isNaN(v) ? 0 : v;
            let s = String(v || "0").replace(/[€$\s%]/g, "");
            if (s.includes(",") && s.includes(".")) {
                if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
                    s = s.replace(/\./g, "").replace(",", ".");
                } else {
                    s = s.replace(/,/g, "");
                }
            } else if (s.includes(",")) {
                s = s.replace(",", ".");
            }
            let n = parseFloat(s);
            return isNaN(n) ? 0 : n;
        };

        const fmtDateStr = (val) => {
            if (!val) return "-";
            if (val instanceof Date && !isNaN(val.getTime())) {
                return Utilities.formatDate(val, "Europe/Lisbon", "dd/MM/yyyy");
            }
            let str = String(val).trim();
            if (!str || str === "undefined" || str === "null" || str === "-") return "-";
            try {
                if (str.includes("GMT") || /^\d{4}-\d{2}-\d{2}T/.test(str)) {
                    let d = new Date(str);
                    if (!isNaN(d.getTime())) return Utilities.formatDate(d, "Europe/Lisbon", "dd/MM/yyyy");
                }
            } catch (e) {}
            return str.split("T")[0];
        };

        const normText = (str) => {
            if (!str) return "";
            return String(str).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
        };

        const cleanRootDigits = (val) => {
            if (!val) return "";
            let s = String(val).trim().split(" - ")[0].split(".")[0].split("_")[0].trim();
            s = s.replace(/\s+[vV]\d+.*$/i, "").replace(/-[vV]\d+.*$/i, "").trim();
            return s.replace(/[^0-9]/g, "");
        };

        const getPcRoot = (ref) => {
            if (!ref) return "";
            let s = String(ref).trim().split(" - ")[0].split("_")[0];
            s = s.replace(/\s+[vV]\d+.*$/i, "").replace(/-[vV]\d+.*$/i, "").trim();
            return s.toLowerCase();
        };

        // --------------------------------------------------------------------
        // 1. LOCALIZAR A OBRA EM DB-Obras (Col F = obraId, Col E = pcRef, Col B = idProcesso)
        // --------------------------------------------------------------------
        const sObras = ssMain.getSheetByName("DB-Obras");
        let obraInfo = {
            obraId: cleanInput,
            rowUid: "",
            idProcesso: "",
            pcRef: "",
            orcamentoBase: "",
            nomeProposta: "",
            dataProposta: "-",
            dataAdjudicacao: "-",
            procedimentoFaturacao: "",
            contactoCliente: "",
            pcRoot: "",
            rootDigits: cleanRootDigits(cleanInput),
            cliente: "-",
            projeto: "-",
            localizacao: "-",
            estado: "-",
            encarregado: "-",
            progressoGlobal: 0,
            valorObra: 0,
            dataInicio: "-",
            dataFim: "-",
            condicoesPagamento: "Não especificado",
            linkProposta: "",
            termoLink: "",
            nifCliente: ""
        };

        const inputNorm = normText(cleanInput);
        const inputShort = normText(cleanInput.split(" - ")[0]);
        const extractSeqDigits = (val) => {
            if (!val) return "";
            let shortVal = String(val).trim().split(" - ")[0].trim();
            if (!shortVal || /^o-man-/i.test(shortVal) || /manual|legado/i.test(shortVal)) return "";
            let d = cleanRootDigits(shortVal);
            // Only treat 4 to 7 digit sequences (e.g. 26473, 24106) as ERP sequence IDs, never 13-digit timestamps
            return (d.length >= 4 && d.length <= 7) ? d : "";
        };
        const inputSeqDigits = extractSeqDigits(cleanInput);

        let sameProjectObrasCount = 0;

        if (sObras) {
            const dObras = sObras.getDataRange().getValues();
            let matchedRowIdx = -1;

            // Pass 1: Exact match on Obra ID (Col F), Row UID (Col A), or PC Ref (Col E)
            for (let i = 1; i < dObras.length; i++) {
                let rowUid = String(dObras[i][0] || "").trim();
                let rowPc = String(dObras[i][4] || "").trim();
                let rowObraId = String(dObras[i][5] || "").trim();
                let rowEstNorm = normText(dObras[i][20]);
                let isArchivedRow = rowEstNorm.includes("duplicado") || rowEstNorm.includes("removida") || rowEstNorm.includes("cancelada");

                let exactIds = [rowObraId, rowUid, rowPc].map(x => normText(x)).filter(Boolean);
                let exactShorts = [rowObraId, rowUid, rowPc].map(x => normText(String(x).split(" - ")[0])).filter(Boolean);

                if (exactIds.includes(inputNorm) || exactShorts.includes(inputShort)) {
                    matchedRowIdx = i;
                    if (!isArchivedRow) break;
                }
            }

            // Pass 2: Fallback match on 4-7 digit sequence (Obra/PC only, never shared idProcesso) or exact Project Name
            if (matchedRowIdx === -1) {
                for (let i = 1; i < dObras.length; i++) {
                    let rowProj = String(dObras[i][3] || "").trim();
                    let rowPc = String(dObras[i][4] || "").trim();
                    let rowObraId = String(dObras[i][5] || "").trim();
                    let rowEstNorm = normText(dObras[i][20]);
                    if (rowEstNorm.includes("duplicado") || rowEstNorm.includes("removida") || rowEstNorm.includes("cancelada")) continue;

                    let rowSeq = extractSeqDigits(rowObraId) || extractSeqDigits(rowPc);
                    if ((inputSeqDigits && rowSeq === inputSeqDigits) || (rowProj && normText(rowProj) === inputNorm)) {
                        matchedRowIdx = i;
                        break;
                    }
                }
            }

            if (matchedRowIdx !== -1) {
                let row = dObras[matchedRowIdx];
                let rowUid = String(row[0] || "").trim();
                let rowProc = String(row[1] || "").trim();
                let rowCli = String(row[2] || "").trim();
                let rowProj = String(row[3] || "").trim();
                let rowPc = String(row[4] || "").split(" - ")[0].trim();
                let rowObraId = String(row[5] || "").trim();

                obraInfo.rowUid = rowUid;
                obraInfo.obraId = rowObraId || rowUid || cleanInput;
                obraInfo.idProcesso = rowProc;
                obraInfo.pcRef = (/manual|legado/i.test(rowPc)) ? "" : rowPc;
                obraInfo.cliente = rowCli || "-";
                obraInfo.projeto = rowProj || "-";
                obraInfo.dataAdjudicacao = fmtDateStr(row[9]);

                let locParts = [
                    String(row[8] || "").trim(), // Col I: Localidade
                    String(row[7] || "").trim(), // Col H: Distrito
                    String(row[6] || "").trim()  // Col G: Zona
                ].filter(p => p && p !== "-" && p !== "undefined");
                obraInfo.localizacao = locParts.length > 0 ? [...new Set(locParts)].join(", ") : "-";

                let equipaStr = "";
                if (row[13] && !(row[13] instanceof Date)) {
                    equipaStr += String(row[13]).trim();
                }
                if (
                    row[14] &&
                    !(row[14] instanceof Date) &&
                    !/^\d{4}-\d{2}-\d{2}/.test(String(row[14]).trim()) &&
                    !String(row[14]).includes("GMT")
                ) {
                    equipaStr += (equipaStr ? " / " : "") + String(row[14]).trim();
                }
                obraInfo.encarregado = equipaStr || "-";

                // Progresso em Col T (index 19)
                let rawProg = row[19];
                let progVal = 0;
                if (rawProg instanceof Date && !isNaN(rawProg.getTime())) {
                    let h = rawProg.getHours(), m = rawProg.getMinutes(), s = rawProg.getSeconds();
                    progVal = ((h * 3600 + m * 60 + s) / 86400) * 100;
                } else if (typeof rawProg === 'number') {
                    progVal = rawProg <= 1 && rawProg > 0 ? rawProg * 100 : rawProg;
                } else if (rawProg) {
                    let pNum = parseNum(rawProg);
                    progVal = (pNum > 0 && pNum <= 1 && String(rawProg).indexOf('%') === -1) ? pNum * 100 : pNum;
                }
                obraInfo.progressoGlobal = Math.min(100, Math.max(0, Math.round(progVal)));

                obraInfo.dataInicio = fmtDateStr(row[15] || (row[14] instanceof Date ? row[14] : ""));
                obraInfo.dataFim = fmtDateStr(row[17] || row[16]);
                obraInfo.estado = String(row[20] || "Em Execução").trim();
                obraInfo.termoLink = String(row[23] || "").trim();

                // Count active Obras sharing the same project name so multi-phase projects never cross-contaminate
                let matchedProjNorm = normText(obraInfo.projeto);
                if (matchedProjNorm && matchedProjNorm !== "-") {
                    for (let k = 1; k < dObras.length; k++) {
                        let kEst = normText(dObras[k][20]);
                        if (kEst.includes("duplicado") || kEst.includes("removida") || kEst.includes("cancelada")) continue;
                        if (normText(dObras[k][3]) === matchedProjNorm) {
                            sameProjectObrasCount++;
                        }
                    }
                }
            }
        }

        const obraSeqDigits = extractSeqDigits(obraInfo.pcRef) || extractSeqDigits(obraInfo.obraId) || inputSeqDigits;
        obraInfo.pcRoot = getPcRoot(obraInfo.pcRef || (obraSeqDigits ? ("PC-" + obraSeqDigits) : obraInfo.obraId));
        obraInfo.rootDigits = obraSeqDigits;

        const targetProjectNorm = (obraInfo.projeto && obraInfo.projeto !== "-") ? normText(obraInfo.projeto) : "";

        // 1.1 Cruzar com DB-Projetos para obter Promotor / Dono de Obra vs. Empreiteiro Geral (sem duplicar a mesma entidade)
        obraInfo.promotor = "";
        obraInfo.empreiteiroGeral = "";
        try {
            const sProjetos = ssMain.getSheetByName("DB-Projetos") || ssMain.getSheetByName("DB-Processos");
            if (sProjetos && sProjetos.getLastRow() > 1) {
                const dProj = sProjetos.getDataRange().getValues();
                for (let i = 1; i < dProj.length; i++) {
                    let pId = String(dProj[i][0] || "").trim();
                    let pName = String(dProj[i][1] || "").trim();
                    let pDigits = extractSeqDigits(pId);
                    let matchProj = (obraInfo.idProcesso && normText(pId) === normText(obraInfo.idProcesso)) ||
                                    (targetProjectNorm && normText(pName) === targetProjectNorm) ||
                                    (obraSeqDigits && pDigits === obraSeqDigits);
                    if (matchProj) {
                        if (!obraInfo.idProcesso && pId) obraInfo.idProcesso = pId;
                        let empGeral = String(dProj[i][2] || "").trim();
                        let promotorObra = String(dProj[i][8] || "").trim();
                        if (empGeral && empGeral !== "-") obraInfo.empreiteiroGeral = empGeral;
                        if (promotorObra && promotorObra !== "-" && normText(promotorObra) !== "particular") {
                            obraInfo.promotor = promotorObra;
                            if ((!obraInfo.cliente || obraInfo.cliente === "-" || normText(obraInfo.cliente) === "particular")) {
                                obraInfo.cliente = promotorObra;
                            }
                        }
                        break;
                    }
                }
            }
        } catch (errProj) {
            console.warn("Aviso ao ler DB-Projetos em getObraFinanceiroOverview:", errProj);
        }

        // Helper para limpar separadores "|||" nas condições de pagamento
        const formatCondicoesPagamento = (rawCond) => {
            if (!rawCond) return "";
            let parts = String(rawCond).split("|||").map(s => s.trim()).filter(Boolean);
            return parts.join(" / ");
        };

        // Helper para detetar se um texto contém um identificador explícito de Obra/Proposta/Orçamento/Processo
        const hasExplicitErpPrefix = (val) => {
            if (!val) return false;
            return /^(obra-|obr-|pc-|o-|prj-)/i.test(String(val).trim());
        };

        // --------------------------------------------------------------------
        // 2. PROPOSTA DE ORIGEM DA OBRA (+ EXTRAS APROVADOS DESTA OBRA) & ORÇAMENTO BASE
        // --------------------------------------------------------------------
        // REGRA DE OURO: Cada cartão de Obra nasce de 1 Proposta Adjudicada específica (ex: OBRA-26473 <- PC-26473).
        // NUNCA cruzar por nome do Projeto nem por ID_Processo quando a Obra tem referência/sequência própria!
        const obraPcShortNorm = normText(String(obraInfo.pcRef || "").split(" - ")[0]);
        const hasExplicitProposalIdentity = Boolean(obraPcShortNorm || obraSeqDigits);

        const isAdjudicatedOrActiveState = (stRaw) => {
            let st = normText(stRaw);
            if (!st) return false;
            if (st.includes("rascunho") || st.includes("rejeitad") || st.includes("caducad") || st.includes("anulad") || st.includes("cancelad")) return false;
            return st.includes("adjudic") || st.includes("produ") || st.includes("prepar") || st.includes("planead") ||
                   st.includes("execu") || st.includes("termo") || st.includes("auto") || st.includes("fatur") ||
                   st.includes("vencid") || st.includes("terminad") || st.includes("conclu") || st.includes("pago") || st.includes("ganh");
        };

        const matchesProposalForThisObra = (pId, orcBase, pProj, pEstado) => {
            let pShort = normText(String(pId || "").split(" - ")[0]);
            let oShort = normText(String(orcBase || "").split(" - ")[0]);
            let pSeq = extractSeqDigits(pShort);

            if (hasExplicitProposalIdentity) {
                if (obraPcShortNorm && (pShort === obraPcShortNorm || oShort === obraPcShortNorm)) return true;
                if (obraPcShortNorm && pShort.startsWith(obraPcShortNorm + ".")) return true;
                if (obraPcShortNorm && pShort.startsWith(obraPcShortNorm + "-")) return true;
                if (obraSeqDigits && pSeq && pSeq === obraSeqDigits) return true;
                return false;
            }

            // Fallback exclusivo para obras manuais/legadas sem PC nem sequência numérica
            if (pProj && targetProjectNorm && targetProjectNorm.length >= 3 && sameProjectObrasCount <= 1) {
                let pNorm = normText(pProj);
                let pBase = normText(String(pProj).split(" - ")[0]);
                if ((pNorm === targetProjectNorm || pBase === targetProjectNorm) && isAdjudicatedOrActiveState(pEstado)) {
                    return true;
                }
            }
            return false;
        };

        let propostas = [];
        let pipelineByPcMap = {};
        try {
            const pipeDbId = typeof PIPELINE_DB_ID !== 'undefined' ? PIPELINE_DB_ID : "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
            const ssPipe = SpreadsheetApp.openById(pipeDbId);
            const sPipe = ssPipe.getSheetByName("Pipeline");
            if (sPipe && sPipe.getLastRow() > 1) {
                const dPipe = sPipe.getDataRange().getValues();
                for (let i = 1; i < dPipe.length; i++) {
                    let pPcFull = String(dPipe[i][4] || "").trim();
                    let pPcShort = pPcFull.split(" - ")[0].trim();
                    let pCli = String(dPipe[i][3] || "").trim();
                    let pProj = String(dPipe[i][5] || "").trim();
                    let pEst = String(dPipe[i][8] || "").trim();
                    let pVal = parseNum(dPipe[i][9]);
                    let pIdProj = dPipe[i].length > 21 ? String(dPipe[i][21] || "").trim() : "";
                    if (pPcShort) {
                        pipelineByPcMap[normText(pPcShort)] = {
                            pcFull: pPcFull,
                            pcShort: pPcShort,
                            cliente: pCli,
                            projeto: pProj,
                            estado: pEst,
                            valor: pVal,
                            idProjeto: pIdProj,
                            data: fmtDateStr(dPipe[i][1]),
                            dataMod: fmtDateStr(dPipe[i][16])
                        };
                    }
                }
            }
        } catch (errPipeMap) {
            console.warn("Aviso ao indexar Pipeline:", errPipeMap);
        }

        let orcamentoCusto = {
            custoAtividades: 0,
            custoEstadia: 0,
            custoRefeicoes: 0,
            custoViagens: 0,
            custoKm: 0,
            custoTotalPrevisto: 0,
            margemPrevistaPerc: 0,
            diasObraPrevistos: 0,
            numTecnicosPrevistos: 0
        };
        let linhasOrcamentoMap = {};
        let totalHorasPlaneadas = 0;
        let custoDiretoPlaneadoLinhas = 0;

        const registerQuoteLine = (ativ, unid, qtd, ferc, tempoH, custoTotal, pvpTotal, precoUnitExplicito, zonaElem, accumulateTotals = false, allowPriceOverwrite = false) => {
            let nomeAtiv = String(ativ || "").trim();
            if (!nomeAtiv) return;
            let elemStr = String(zonaElem || "").trim();
            let q = parseNum(qtd) || 1;
            let f = parseNum(ferc) || 1;
            let h = parseNum(tempoH);
            let cTot = parseNum(custoTotal);
            let pTot = parseNum(pvpTotal);
            let pUnit = parseNum(precoUnitExplicito);

            if (pUnit <= 0 && pTot > 0 && q > 0) {
                pUnit = pTot / (q * f);
            } else if (pTot <= 0 && pUnit > 0) {
                pTot = pUnit * q;
            }

            let shortAtiv = nomeAtiv.split(" - ")[0].trim();
            let primaryKey = elemStr ? normText(`${nomeAtiv} (${elemStr})`) : normText(nomeAtiv);
            let aliasKeys = [
                primaryKey,
                elemStr ? normText(`${shortAtiv} (${elemStr})`) : "",
                normText(nomeAtiv),
                normText(shortAtiv)
            ].filter(Boolean);

            if (!linhasOrcamentoMap[primaryKey]) {
                linhasOrcamentoMap[primaryKey] = {
                    atividade: elemStr && !nomeAtiv.includes("(") ? `${nomeAtiv} (${elemStr})` : nomeAtiv,
                    elemento: elemStr,
                    unidade: String(unid || "un").trim(),
                    qtdContratada: 0,
                    horasPlaneadas: 0,
                    custoPlaneado: 0,
                    precoUnitVenda: pUnit,
                    valorContratado: 0
                };
            }

            if (accumulateTotals) {
                linhasOrcamentoMap[primaryKey].qtdContratada += q;
                linhasOrcamentoMap[primaryKey].horasPlaneadas += h;
                linhasOrcamentoMap[primaryKey].custoPlaneado += cTot;
                linhasOrcamentoMap[primaryKey].valorContratado += pTot;
                totalHorasPlaneadas += h;
                custoDiretoPlaneadoLinhas += cTot;
            }
            if (pUnit > 0 && (allowPriceOverwrite || !linhasOrcamentoMap[primaryKey].precoUnitVenda)) {
                linhasOrcamentoMap[primaryKey].precoUnitVenda = pUnit;
            }

            aliasKeys.forEach(ak => {
                if (!linhasOrcamentoMap[ak]) {
                    linhasOrcamentoMap[ak] = linhasOrcamentoMap[primaryKey];
                } else if (pUnit > 0 && (!linhasOrcamentoMap[ak].precoUnitVenda || (allowPriceOverwrite && ak === primaryKey))) {
                    linhasOrcamentoMap[ak].precoUnitVenda = pUnit;
                }
            });
        };

        // 2.1 Ler DB-Propostas_Valores (em PROPOSTAS_DB_ID) estritamente para a proposta desta Obra
        try {
            const sPropVal = ssProp.getSheetByName("DB-Propostas_Valores");
            if (sPropVal && sPropVal.getLastRow() > 1) {
                const dPropVal = sPropVal.getDataRange().getValues();
                const pHeaders = (dPropVal[0] || []).map(h => normText(h));
                const cProcFat = pHeaders.findIndex(h => h.includes("procedimento"));

                for (let i = 1; i < dPropVal.length; i++) {
                    let r = dPropVal[i];
                    let pId = String(r[0] || "").trim();
                    let orcBase = String(r[1] || "").trim();
                    let pAutor = String(r[3] || "").trim();
                    let pEst = String(r[4] || "").trim();
                    let pCli = String(r[5] || "").trim();
                    let pCont = String(r[6] || "").trim();
                    let pProj = String(r[7] || "").trim();
                    let pObs = String(r[12] || "").trim();
                    let pBeton = r.length > 17 ? String(r[17] || "").trim() : "";
                    let pNomeProp = r.length > 19 ? String(r[19] || "").trim() : "";
                    let pProcFat = (cProcFat > -1 && r.length > cProcFat) ? String(r[cProcFat] || "").trim() : "";

                    let pIdShort = pId.split(" - ")[0].trim();
                    let pipeInfo = pIdShort ? (pipelineByPcMap[normText(pIdShort)] || null) : null;
                    let effectiveEst = pEst;
                    if (pipeInfo && pipeInfo.estado) {
                        if (isAdjudicatedOrActiveState(pipeInfo.estado) || !effectiveEst) {
                            effectiveEst = pipeInfo.estado;
                        }
                    }

                    if (matchesProposalForThisObra(pId, orcBase, pProj, effectiveEst)) {
                        let valTotal = parseNum(r[11]);
                        if (valTotal <= 0 && pipeInfo && pipeInfo.valor > 0) {
                            valTotal = pipeInfo.valor;
                        }
                        let condPag = formatCondicoesPagamento(r[16]);
                        let dataCriacao = fmtDateStr(r[2] || r[15]);
                        let dataMod = fmtDateStr(r[15]);
                        let linkPdf = String(r[13] || "").trim();
                        let pcJson = null;

                        for (let c = 8; c < r.length; c++) {
                            let cs = String(r[c] || "").trim();
                            if (!linkPdf && (cs.startsWith("http://") || cs.startsWith("https://"))) {
                                linkPdf = cs;
                            } else if (!pcJson && cs.startsWith("{") && (cs.includes('"linhas"') || cs.includes('"valorTotal"'))) {
                                try { pcJson = JSON.parse(cs); } catch (e) {}
                            }
                        }

                        let valorIndiretos = 0;
                        let linhasContratadas = [];
                        let valorBrutoAtividades = 0;
                        let subtotalAtividades = 0;

                        if (pcJson) {
                            if (!condPag && (pcJson.condPagamento || pcJson.condicoesPagamento)) {
                                condPag = formatCondicoesPagamento(pcJson.condPagamento || pcJson.condicoesPagamento);
                            }
                            if (valTotal <= 0 && pcJson.valorTotal) valTotal = parseNum(pcJson.valorTotal);
                            if (!pNomeProp && (pcJson.nomeProposta || pcJson.nomeOrcamento)) {
                                pNomeProp = String(pcJson.nomeProposta || pcJson.nomeOrcamento).trim();
                            }
                            if (!pObs && pcJson.observacoes) {
                                pObs = String(pcJson.observacoes).trim();
                            }
                            valorIndiretos = Number((parseNum(pcJson.cod500) + parseNum(pcJson.shipmentCost)).toFixed(2));

                            if (Array.isArray(pcJson.linhas)) {
                                pcJson.linhas.forEach(l => {
                                    let q = parseNum(l.qtd) || 1;
                                    let un = String(l.unidade || "un").trim();
                                    let pUnitBruto = parseNum(l.precoUnitario);
                                    let descPerc = parseNum(l.descPerc);
                                    let totLiq = parseNum(l.totalLinha !== undefined ? l.totalLinha : l.pvp);
                                    if (totLiq <= 0 && pUnitBruto > 0) {
                                        totLiq = q * pUnitBruto * (1 - (descPerc / 100));
                                    }
                                    if (pUnitBruto <= 0 && totLiq > 0 && q > 0) {
                                        pUnitBruto = totLiq / q;
                                    }
                                    let brutoLinha = q * pUnitBruto;
                                    valorBrutoAtividades += brutoLinha;
                                    subtotalAtividades += totLiq;

                                    linhasContratadas.push({
                                        codigo: String(l.atividade || "").trim(),
                                        artigo: String(l.artigo || l.atividade || "Trabalho Contratado").trim(),
                                        elemento: String(l.elemento || "").trim(),
                                        qtd: q,
                                        unidade: un,
                                        precoUnitBruto: Number(pUnitBruto.toFixed(2)),
                                        descPerc: Number(descPerc.toFixed(1)),
                                        totalLinha: Number(totLiq.toFixed(2)),
                                        custoPrevisto: Number(parseNum(l.custo).toFixed(2))
                                    });
                                });
                            }
                        }

                        if (subtotalAtividades <= 0 && valTotal > 0) {
                            subtotalAtividades = Math.max(0, valTotal - valorIndiretos);
                            valorBrutoAtividades = subtotalAtividades;
                        }
                        let descontoComercialEur = Math.max(0, Number((valorBrutoAtividades - subtotalAtividades).toFixed(2)));
                        let descontoComercialPerc = valorBrutoAtividades > 0
                            ? Number(((descontoComercialEur / valorBrutoAtividades) * 100).toFixed(1))
                            : 0;

                        let refLabel = pIdShort || orcBase || (obraSeqDigits ? `PC-${obraSeqDigits}` : `PC-${i}`);
                        let isExtra = refLabel.toUpperCase().includes("EXTRA") ||
                                      refLabel.toUpperCase().includes("ADICIONAL") ||
                                      pNomeProp.toUpperCase().includes("EXTRA") ||
                                      pNomeProp.toUpperCase().includes("ADICIONAL") ||
                                      effectiveEst.toUpperCase().includes("EXTRA");

                        propostas.push({
                            ref: refLabel,
                            orcamentoBase: orcBase,
                            autor: pAutor,
                            cliente: pCli || (pipeInfo ? pipeInfo.cliente : ""),
                            contacto: pCont,
                            nomeProposta: pNomeProp,
                            data: dataCriacao,
                            dataModificacao: dataMod !== "-" ? dataMod : (pipeInfo ? pipeInfo.dataMod : "-"),
                            assunto: pNomeProp ? `${pProj || obraInfo.projeto} — ${pNomeProp}` : (pProj || obraInfo.projeto),
                            tipo: isExtra ? "Extra / Adicional" : "Proposta Base Adjudicada",
                            isExtra: isExtra,
                            valorBrutoAtividades: Number(valorBrutoAtividades.toFixed(2)),
                            descontoComercialEur: descontoComercialEur,
                            descontoComercialPerc: descontoComercialPerc,
                            subtotalAtividades: Number(subtotalAtividades.toFixed(2)),
                            valorIndiretos: valorIndiretos,
                            valorBase: valTotal,
                            desconto: descontoComercialEur,
                            valorFinal: valTotal,
                            condicoesPagamento: condPag || "-",
                            procedimentoFaturacao: pProcFat || "",
                            betonagens: pBeton || "",
                            observacoes: pObs || "",
                            linkPdf: linkPdf,
                            estado: effectiveEst || "Adjudicada",
                            linhasContratadas: linhasContratadas,
                            pcJsonLinhas: (pcJson && Array.isArray(pcJson.linhas)) ? pcJson.linhas : null,
                            source: "DB-Propostas_Valores"
                        });
                    }
                }
            }
        } catch (errProp) {
            console.warn("Aviso ao ler DB-Propostas_Valores:", errProp);
        }

        // 2.2 Fallback Histórico: Ler DB-Propostas (apenas se não encontrámos em DB-Propostas_Valores)
        try {
            const sPropHist = ssProp.getSheetByName("DB-Propostas");
            if (sPropHist && sPropHist.getLastRow() > 1) {
                const dPropHist = sPropHist.getDataRange().getValues();
                for (let i = 1; i < dPropHist.length; i++) {
                    let r = dPropHist[i];
                    let pRef = String(r[1] || "").trim();
                    let pCli = String(r[2] || "").trim();
                    let pProj = String(r[3] || "").trim();
                    let pRefShort = pRef.split(" - ")[0].trim();
                    let pipeInfo = pRefShort ? (pipelineByPcMap[normText(pRefShort)] || null) : null;
                    let est = String(r[14] || (pipeInfo ? pipeInfo.estado : "") || "Adjudicada").trim();

                    if (matchesProposalForThisObra(pRef, pRef, pProj, est)) {
                        let valFinal = parseNum(r[8]) || (pipeInfo ? pipeInfo.valor : 0);
                        let descHist = parseNum(r[9]);
                        let isExtra = pRef.toUpperCase().includes("EXTRA") || pRef.toUpperCase().includes("ADICIONAL");

                        propostas.push({
                            ref: pRefShort || `PROP-${i}`,
                            orcamentoBase: "",
                            autor: "",
                            cliente: pCli || (pipeInfo ? pipeInfo.cliente : ""),
                            contacto: String(r[7] || "").trim(),
                            nomeProposta: "",
                            data: fmtDateStr(r[0]),
                            dataModificacao: pipeInfo ? pipeInfo.dataMod : "-",
                            assunto: pProj || obraInfo.projeto,
                            tipo: isExtra ? "Extra / Adicional" : "Proposta Base Adjudicada",
                            isExtra: isExtra,
                            valorBrutoAtividades: valFinal + descHist,
                            descontoComercialEur: descHist,
                            descontoComercialPerc: (valFinal + descHist) > 0 ? Number(((descHist / (valFinal + descHist)) * 100).toFixed(1)) : 0,
                            subtotalAtividades: valFinal,
                            valorIndiretos: 0,
                            valorBase: valFinal,
                            desconto: descHist,
                            valorFinal: valFinal,
                            condicoesPagamento: formatCondicoesPagamento(obraInfo.condicoesPagamento) || "-",
                            procedimentoFaturacao: "",
                            betonagens: "",
                            observacoes: "",
                            linkPdf: "",
                            estado: est,
                            linhasContratadas: [],
                            pcJsonLinhas: null,
                            source: "DB-Propostas"
                        });
                    }
                }
            }
        } catch (errHistP) {
            console.warn("Aviso ao ler DB-Propostas:", errHistP);
        }

        // 2.3 Deduplicar por código de proposta mantendo os dados ricos de DB-Propostas_Valores
        const propMap = {};
        propostas.forEach(p => {
            let key = normText(String(p.ref || "").split(" - ")[0]) || normText(p.ref);
            if (!propMap[key]) {
                propMap[key] = p;
            } else {
                let prev = propMap[key];
                if (p.source === "DB-Propostas_Valores" && prev.source !== "DB-Propostas_Valores") {
                    propMap[key] = Object.assign({}, prev, p, {
                        valorFinal: p.valorFinal || prev.valorFinal,
                        valorBase: p.valorBase || prev.valorBase,
                        linkPdf: p.linkPdf || prev.linkPdf,
                        estado: (p.estado && p.estado !== "Enviada") ? p.estado : (prev.estado || p.estado)
                    });
                } else {
                    if (!prev.linkPdf && p.linkPdf) prev.linkPdf = p.linkPdf;
                    if (!prev.valorFinal && p.valorFinal > 0) {
                        prev.valorFinal = p.valorFinal;
                        prev.valorBase = p.valorBase || p.valorFinal;
                    }
                    if ((!prev.estado || prev.estado === "Enviada") && p.estado && p.estado !== "Enviada") {
                        prev.estado = p.estado;
                    }
                    if ((!prev.condicoesPagamento || prev.condicoesPagamento === "-") && p.condicoesPagamento && p.condicoesPagamento !== "-") {
                        prev.condicoesPagamento = p.condicoesPagamento;
                    }
                    if (!prev.cliente && p.cliente) prev.cliente = p.cliente;
                    if (!prev.orcamentoBase && p.orcamentoBase) prev.orcamentoBase = p.orcamentoBase;
                    if ((!prev.linhasContratadas || prev.linhasContratadas.length === 0) && p.linhasContratadas && p.linhasContratadas.length > 0) {
                        prev.linhasContratadas = p.linhasContratadas;
                    }
                }
            }
        });
        let uniquePropostas = Object.values(propMap);

        // 2.4 Selecionar EXATAMENTE 1 Proposta Base Principal para esta Obra (+ eventuais Extras aprovados desta Obra)
        const scoreObraProposal = (p) => {
            let st = normText(p.estado);
            let pShort = normText(p.ref);
            let score = 0;
            if (obraPcShortNorm && pShort === obraPcShortNorm) score += 500000;
            if (st.includes("rejeitad") || st.includes("anulad") || st.includes("cancelad") || st.includes("caducad")) score -= 1000000;
            if (st.includes("rascunho")) score -= 500000;
            if (isAdjudicatedOrActiveState(p.estado)) score += 200000;
            if (p.linkPdf) score += 25000;
            if (p.valorFinal > 0) score += 10000;
            score += parseNum(String(p.ref || "").replace(/\D/g, ""));
            return score;
        };

        let baseCandidates = uniquePropostas.filter(p => !p.isExtra);
        baseCandidates.sort((a, b) => scoreObraProposal(b) - scoreObraProposal(a));
        let propostaPrincipal = baseCandidates.length > 0 ? baseCandidates[0] : null;

        let propostasExtras = uniquePropostas.filter(p => {
            if (!p.isExtra) return false;
            let st = normText(p.estado);
            if (st.includes("rascunho") || st.includes("rejeitad") || st.includes("anulad") || st.includes("cancelad") || st.includes("caducad")) return false;
            return p.valorFinal > 0;
        });

        // Marcar revisões base anteriores como substituídas, mantendo ativa APENAS a Proposta Principal + Extras aprovados desta Obra
        uniquePropostas.forEach(p => {
            if (propostaPrincipal && p === propostaPrincipal) {
                p.isSuperseded = false;
            } else if (propostasExtras.includes(p)) {
                p.isSuperseded = false;
            } else {
                p.isSuperseded = true;
                p.motivoInativa = propostaPrincipal ? `Substituída por ${propostaPrincipal.ref}` : "Inativa";
            }
        });

        const activePropostas = [
            ...(propostaPrincipal ? [propostaPrincipal] : []),
            ...propostasExtras
        ];

        // Sincronizar metadados da Obra com a sua Proposta Principal de origem
        if (propostaPrincipal) {
            obraInfo.pcRef = propostaPrincipal.ref;
            obraInfo.orcamentoBase = propostaPrincipal.orcamentoBase || "";
            obraInfo.nomeProposta = propostaPrincipal.nomeProposta || "";
            obraInfo.dataProposta = propostaPrincipal.data || "-";
            if (obraInfo.dataAdjudicacao === "-" && propostaPrincipal.dataModificacao && propostaPrincipal.dataModificacao !== "-") {
                obraInfo.dataAdjudicacao = propostaPrincipal.dataModificacao;
            }
            if (propostaPrincipal.linkPdf) {
                obraInfo.linkProposta = propostaPrincipal.linkPdf;
            }
            if (propostaPrincipal.condicoesPagamento && propostaPrincipal.condicoesPagamento !== "-") {
                obraInfo.condicoesPagamento = propostaPrincipal.condicoesPagamento;
            }
            if (propostaPrincipal.procedimentoFaturacao) {
                obraInfo.procedimentoFaturacao = propostaPrincipal.procedimentoFaturacao;
            }
            if (propostaPrincipal.contacto) {
                obraInfo.contactoCliente = propostaPrincipal.contacto;
            }
            if (propostaPrincipal.cliente && (!obraInfo.cliente || obraInfo.cliente === "-" || normText(obraInfo.cliente) === "particular")) {
                obraInfo.cliente = propostaPrincipal.cliente;
            }
        }

        // Enriquecer NIF e condições por defeito a partir de DB-Clientes, e garantir que Empreiteiro Geral não duplica Cliente
        try {
            const sClientes = ssMain.getSheetByName("DB-Clientes");
            if (sClientes && sClientes.getLastRow() > 1 && obraInfo.cliente && obraInfo.cliente !== "-") {
                const dCli = sClientes.getDataRange().getValues();
                const cliTarget = normText(obraInfo.cliente);
                for (let c = 1; c < dCli.length; c++) {
                    let cNome1 = normText(dCli[c][1]);
                    let cNome2 = normText(dCli[c][2]);
                    if (cNome1 === cliTarget || cNome2 === cliTarget) {
                        let nifVal = String(dCli[c][3] || "").trim();
                        if (nifVal && nifVal !== "-" && nifVal.toLowerCase() !== "n/d") {
                            obraInfo.nifCliente = nifVal;
                        }
                        if ((!obraInfo.condicoesPagamento || obraInfo.condicoesPagamento === "Não especificado") && dCli[c][15]) {
                            obraInfo.condicoesPagamento = formatCondicoesPagamento(dCli[c][15]) || "Não especificado";
                        }
                        break;
                    }
                }
            }
        } catch (errCli) {}

        if (obraInfo.empreiteiroGeral && normText(obraInfo.empreiteiroGeral) === normText(obraInfo.cliente)) {
            obraInfo.empreiteiroGeral = "";
        }

        const activeOrcBasesSet = new Set(
            activePropostas.map(p => normText(String(p.orcamentoBase || "").split(" - ")[0])).filter(Boolean)
        );

        // Registar linhas contratadas da Proposta Principal (+ Extras aprovados) em linhasOrcamentoMap
        activePropostas.forEach(p => {
            if (Array.isArray(p.pcJsonLinhas)) {
                p.pcJsonLinhas.forEach(l => {
                    registerQuoteLine(
                        l.atividade,
                        l.unidade,
                        l.qtd,
                        l.ferc || 1,
                        l.tempo || 0,
                        l.custo || 0,
                        l.pvp || l.totalLinha || 0,
                        l.precoUnitario || 0,
                        l.elemento || "",
                        true,
                        true
                    );
                });
            }
        });

        // Construir o conjunto estrito de referências desta Obra (NUNCA incluindo ID_Processo partilhado!)
        const knownRefSet = new Set(
            [
                obraInfo.obraId,
                obraInfo.rowUid,
                obraInfo.pcRef,
                obraInfo.orcamentoBase,
                propostaPrincipal ? propostaPrincipal.ref : "",
                propostaPrincipal ? propostaPrincipal.orcamentoBase : "",
                obraSeqDigits ? ("pc-" + obraSeqDigits) : "",
                obraSeqDigits ? ("obra-" + obraSeqDigits) : "",
                obraSeqDigits ? ("obr-" + obraSeqDigits) : "",
                cleanInput
            ]
                .map(x => normText(String(x || "").split(" - ")[0]))
                .filter(x => x && !x.startsWith("prj-"))
        );
        propostasExtras.forEach(ep => {
            if (ep.ref) knownRefSet.add(normText(String(ep.ref).split(" - ")[0]));
            if (ep.orcamentoBase) knownRefSet.add(normText(String(ep.orcamentoBase).split(" - ")[0]));
        });

        // Matcher estrito para Faturas, Autos, Registos de Obra, Zonas e Movimentos de Armazém desta Obra
        const matchesObraOrPc = (valId, valPc, valProj) => {
            let candidates = [valId, valPc].filter(Boolean);
            let sawExplicitNonMatchingPrefix = false;

            for (let c of candidates) {
                let rawShort = String(c).trim().split(" - ")[0].trim();
                let sShort = normText(rawShort);
                if (!sShort) continue;

                if (knownRefSet.has(sShort)) return true;

                // Se for uma referência Obra/PC com sequência de 4-7 dígitos (nunca O- de outro orçamento nem PRJ-)
                if (/^(obra-|obr-|pc-)/i.test(rawShort) && obraSeqDigits) {
                    let cSeq = extractSeqDigits(rawShort);
                    if (cSeq && cSeq === obraSeqDigits) return true;
                }

                if (hasExplicitErpPrefix(rawShort)) {
                    sawExplicitNonMatchingPrefix = true;
                }
            }

            // Se a linha tinha um ID explícito (ex: OBR-24106 ou PC-26304) que NÃO pertence a esta Obra, NUNCA aceitar por nome do projeto!
            if (sawExplicitNonMatchingPrefix) return false;

            // Apenas registos antigos sem prefixo de ID e apenas quando não existem outras obras com o mesmo nome de projeto
            if (valProj && targetProjectNorm && targetProjectNorm.length >= 3 && sameProjectObrasCount <= 1) {
                let pNorm = normText(valProj);
                let pBase = normText(String(valProj).split(" - ")[0]);
                if (pNorm === targetProjectNorm || pBase === targetProjectNorm) return true;
            }
            return false;
        };

        // Matcher estrito para o Orçamento Técnico Base (O-...) desta Proposta
        const matchesTargetQuote = (qRef) => {
            let qShort = normText(String(qRef || "").split(" - ")[0]);
            if (!qShort) return false;
            if (activeOrcBasesSet.size > 0) {
                return activeOrcBasesSet.has(qShort);
            }
            if (knownRefSet.has(qShort)) return true;
            if (obraSeqDigits && /^o-/i.test(qShort)) {
                return extractSeqDigits(qShort) === obraSeqDigits;
            }
            return false;
        };

        // 2.5 Ler Orçamento Interno Base (DB-Orcamentos_Valores em PROPOSTAS_DB_ID) estritamente associado à Proposta desta Obra
        let matchedQuotes = [];
        try {
            const sOrcVal = ssProp.getSheetByName("DB-Orcamentos_Valores");
            if (sOrcVal && sOrcVal.getLastRow() > 1) {
                const dOrcVal = sOrcVal.getDataRange().getValues();
                for (let i = 1; i < dOrcVal.length; i++) {
                    let r = dOrcVal[i];
                    let oRef = String(r[0] || "").trim();
                    let oCli = String(r[1] || "").trim();
                    let oProj = String(r[2] || "").trim();

                    if (matchesTargetQuote(oRef)) {
                        knownRefSet.add(normText(oRef.split(" - ")[0]));

                        let valOrc = parseNum(r[3]);
                        let stOrc = String(r[4] || "Aprovado").trim();
                        let jsonStr = String(r[5] || "").trim();
                        let dtOrc = fmtDateStr(r[6]);
                        let nomeOrc = r.length > 16 ? String(r[16] || "").trim() : "";

                        let refeicoesCnt = parseNum(r[12]);
                        let noitesCnt = parseNum(r[13]);
                        let viagensCnt = parseNum(r[14]);
                        let kmCnt = parseNum(r[15]);

                        let parsedPayload = null;
                        if (jsonStr && jsonStr.startsWith("{")) {
                            try { parsedPayload = JSON.parse(jsonStr); } catch (e) {}
                        }

                        if (parsedPayload) {
                            let logi = parsedPayload.logistica || {};
                            let cEst = parseNum(logi.custoEstadia || logi.valorEstadia || logi.totalEstadia) || (noitesCnt * 45);
                            let cRef = parseNum(logi.custoRefeicoes || logi.valorRefeicoes || logi.totalRefeicoesValor) || (refeicoesCnt * 12);
                            let cVia = parseNum(logi.custoViagens || logi.valorViagens || logi.portagens) || (viagensCnt * 25);
                            let cKm = parseNum(logi.custoKm || logi.valorKm) || (kmCnt * 0.40);

                            orcamentoCusto.custoEstadia += cEst;
                            orcamentoCusto.custoRefeicoes += cRef;
                            orcamentoCusto.custoViagens += cVia;
                            orcamentoCusto.custoKm += cKm;

                            let teeDias = parseNum(parsedPayload.tee);
                            let teoHomemDias = parseNum(parsedPayload.teo);
                            if (teeDias > 0) orcamentoCusto.diasObraPrevistos += teeDias;
                            if (teoHomemDias > 0 && teeDias > 0) {
                                let eqTec = Math.max(1, Math.round(teoHomemDias / teeDias));
                                orcamentoCusto.numTecnicosPrevistos = Math.max(orcamentoCusto.numTecnicosPrevistos, eqTec);
                            }

                            if (Array.isArray(parsedPayload.linhas)) {
                                let accumulateFromOrc = activePropostas.length === 0;
                                parsedPayload.linhas.forEach(l => {
                                    // Se a proposta comercial não tinha custo por linha gravado no JSON, recuperar horas/custos planeados do orçamento base!
                                    let hLin = parseNum(l.tempo);
                                    let cLin = parseNum(l.custo);
                                    if (!accumulateFromOrc) {
                                        if (totalHorasPlaneadas === 0 && hLin > 0) {
                                            // Acumulado abaixo caso proposta não tivesse horas
                                        }
                                        if (custoDiretoPlaneadoLinhas === 0 && cLin > 0) {
                                            custoDiretoPlaneadoLinhas += cLin;
                                        }
                                    }
                                    registerQuoteLine(
                                        l.atividade,
                                        l.unidade,
                                        l.qtd,
                                        l.ferc,
                                        accumulateFromOrc ? hLin : 0,
                                        accumulateFromOrc ? cLin : 0,
                                        l.pvp || l.totalLinha || 0,
                                        l.precoUnitario || 0,
                                        l.elemento || "",
                                        accumulateFromOrc
                                    );
                                });
                            }
                        } else {
                            if (noitesCnt > 0) orcamentoCusto.custoEstadia += noitesCnt * 45;
                            if (refeicoesCnt > 0) orcamentoCusto.custoRefeicoes += refeicoesCnt * 12;
                            if (viagensCnt > 0) orcamentoCusto.custoViagens += viagensCnt * 25;
                            if (kmCnt > 0) orcamentoCusto.custoKm += kmCnt * 0.40;
                        }

                        matchedQuotes.push({
                            ref: oRef || (obraSeqDigits ? `O-${obraSeqDigits}` : `O-${i}`),
                            orcamentoBase: oRef,
                            cliente: oCli || obraInfo.cliente,
                            nomeProposta: nomeOrc,
                            data: dtOrc,
                            dataModificacao: "-",
                            assunto: nomeOrc ? `${oProj || obraInfo.projeto} (${nomeOrc})` : (oProj || obraInfo.projeto),
                            tipo: "Orçamento Base",
                            isExtra: oRef.toUpperCase().includes("EXTRA"),
                            valorBrutoAtividades: valOrc,
                            descontoComercialEur: 0,
                            descontoComercialPerc: 0,
                            subtotalAtividades: valOrc,
                            valorIndiretos: 0,
                            valorBase: valOrc,
                            desconto: 0,
                            valorFinal: valOrc,
                            condicoesPagamento: obraInfo.condicoesPagamento || "-",
                            procedimentoFaturacao: obraInfo.procedimentoFaturacao || "",
                            betonagens: "",
                            observacoes: "",
                            linkPdf: "",
                            linhasContratadas: [],
                            estado: stOrc
                        });
                    }
                }
            }
        } catch (errOrc) {
            console.warn("Aviso ao ler DB-Orcamentos_Valores:", errOrc);
        }

        // Fallback se não havia registo em DB-Propostas_Valores mas há orçamento direto
        if (!propostaPrincipal && matchedQuotes.length > 0) {
            propostaPrincipal = matchedQuotes[0];
            if (!obraInfo.orcamentoBase) obraInfo.orcamentoBase = propostaPrincipal.ref;
        }

        // 2.6 Fallback Pipeline estritamente para a referência desta Obra (se ainda não tivermos proposta)
        if (!propostaPrincipal && obraInfo.valorObra === 0) {
            try {
                const pipeKeys = Object.keys(pipelineByPcMap);
                for (let pk of pipeKeys) {
                    let pItem = pipelineByPcMap[pk];
                    if (matchesProposalForThisObra(pItem.pcShort, pItem.pcShort, pItem.projeto, pItem.estado) && pItem.valor > 0) {
                        obraInfo.valorObra = pItem.valor;
                        if (!obraInfo.pcRef && pItem.pcShort) obraInfo.pcRef = pItem.pcShort;
                        propostaPrincipal = {
                            ref: pItem.pcShort || obraInfo.pcRef || obraInfo.obraId,
                            orcamentoBase: "",
                            autor: "",
                            cliente: pItem.cliente || obraInfo.cliente,
                            contacto: "",
                            nomeProposta: "",
                            data: pItem.data || "-",
                            dataModificacao: pItem.dataMod || "-",
                            assunto: pItem.projeto || obraInfo.projeto,
                            tipo: "Proposta Base Adjudicada",
                            isExtra: false,
                            valorBrutoAtividades: pItem.valor,
                            descontoComercialEur: 0,
                            descontoComercialPerc: 0,
                            subtotalAtividades: pItem.valor,
                            valorIndiretos: 0,
                            valorBase: pItem.valor,
                            desconto: 0,
                            valorFinal: pItem.valor,
                            condicoesPagamento: obraInfo.condicoesPagamento || "-",
                            procedimentoFaturacao: obraInfo.procedimentoFaturacao || "",
                            betonagens: "",
                            observacoes: "",
                            linkPdf: "",
                            linhasContratadas: [],
                            estado: pItem.estado || "Adjudicada"
                        };
                        break;
                    }
                }
            } catch (errPipe) {
                console.warn("Aviso ao ler Pipeline fallback em getObraFinanceiroOverview:", errPipe);
            }
        }

        // Calcular Valor Contratado Base (1 Proposta Principal) + Extras Aprovados desta Obra
        let valorPropostaBase = propostaPrincipal ? parseNum(propostaPrincipal.valorFinal) : 0;
        let valorExtras = 0;
        propostasExtras.forEach(ep => {
            valorExtras += parseNum(ep.valorFinal);
        });

        if (valorPropostaBase === 0 && obraInfo.valorObra > 0) {
            valorPropostaBase = obraInfo.valorObra;
        }
        let valorTotalContratado = (valorPropostaBase + valorExtras) || obraInfo.valorObra;
        if (obraInfo.valorObra > valorTotalContratado && propostasExtras.length === 0) {
            valorTotalContratado = obraInfo.valorObra;
        }

        // --------------------------------------------------------------------
        // 3. FATURAÇÃO & COBRANÇAS (DB-Faturacao em Main + Propostas DB)
        // --------------------------------------------------------------------
        let faturasMap = {};
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const readFaturacaoFromSheet = (ss, sourceTag) => {
            if (!ss) return;
            const sFat = ss.getSheetByName("DB-Faturacao");
            if (!sFat || sFat.getLastRow() <= 1) return;
            const dFat = sFat.getDataRange().getValues();
            for (let i = 1; i < dFat.length; i++) {
                let idFat = String(dFat[i][0] || "").trim();
                let refObra = String(dFat[i][1] || "").trim();
                if (!idFat && !refObra) continue;

                if (matchesObraOrPc(refObra, refObra, "")) {
                    let desc = String(dFat[i][2] || "Fatura").trim();
                    let valor = parseNum(dFat[i][3]);
                    let dtEmissaoRaw = dFat[i][4];
                    let dtVencRaw = dFat[i][5];
                    let estadoRaw = String(dFat[i][6] || "Aguardando Pagamento").trim();
                    let pdfUrl = dFat[i].length > 7 ? String(dFat[i][7] || "").trim() : "";

                    let isVencida = false;
                    let diasAtraso = 0;
                    if (estadoRaw.toLowerCase() !== "pago" && dtVencRaw) {
                        let dV = (dtVencRaw instanceof Date) ? new Date(dtVencRaw.getTime()) : new Date(dtVencRaw);
                        if (!isNaN(dV.getTime())) {
                            dV.setHours(0, 0, 0, 0);
                            if (dV < today) {
                                isVencida = true;
                                diasAtraso = Math.ceil((today.getTime() - dV.getTime()) / (1000 * 60 * 60 * 24));
                            }
                        }
                    }

                    let key = idFat || `${refObra}_${desc}_${valor}`;
                    faturasMap[key] = {
                        idFatura: idFat || `FAT-${i}`,
                        obraRef: refObra,
                        descricao: desc,
                        valor: valor,
                        dataEmissao: fmtDateStr(dtEmissaoRaw),
                        dataVencimento: fmtDateStr(dtVencRaw),
                        estado: estadoRaw,
                        isVencida: isVencida,
                        diasAtraso: diasAtraso,
                        pdfUrl: pdfUrl,
                        source: sourceTag
                    };
                }
            }
        };

        try { readFaturacaoFromSheet(ssProp, "PROPOSTAS"); } catch (e) {}
        try { readFaturacaoFromSheet(ssMain, "MAIN"); } catch (e) {}

        let faturas = Object.values(faturasMap);
        let totalFaturado = 0;
        let totalPago = 0;
        let totalPendente = 0;
        let totalVencido = 0;

        faturas.forEach(f => {
            totalFaturado += f.valor;
            let st = String(f.estado || "").toLowerCase();
            if (st === "pago" || st === "paga" || st === "recebido") {
                totalPago += f.valor;
            } else {
                totalPendente += f.valor;
                if (f.isVencida || st === "vencido" || st === "vencida") {
                    totalVencido += f.valor;
                }
            }
        });

        let valorPorFaturar = Math.max(0, valorTotalContratado - totalFaturado);

        // --------------------------------------------------------------------
        // 4. PRODUÇÃO, ITENS DE OBRA & AUTOS DE MEDIÇÃO
        // --------------------------------------------------------------------
        let autosHistorico = [];
        try {
            const sAutos = ssProp.getSheetByName("DB-Historico_Autos");
            if (sAutos && sAutos.getLastRow() > 1) {
                const dAutos = sAutos.getDataRange().getValues();
                for (let i = 1; i < dAutos.length; i++) {
                    let autoId = String(dAutos[i][0] || "").trim();
                    let autoObraId = String(dAutos[i][2] || "").trim();
                    let autoProj = String(dAutos[i][3] || "").trim();
                    let autoPcRef = String(dAutos[i][4] || "").trim();
                    if (matchesObraOrPc(autoObraId, autoPcRef, autoProj)) {
                        autosHistorico.push({
                            idAuto: autoId,
                            dataEmissao: fmtDateStr(dAutos[i][1]),
                            obraId: autoObraId,
                            projeto: autoProj || obraInfo.projeto,
                            pcRef: autoPcRef,
                            valorAuto: parseNum(dAutos[i][5]),
                            sinalDeduzido: parseNum(dAutos[i][6]),
                            totalPagar: parseNum(dAutos[i][7]),
                            linkPdf: String(dAutos[i][8] || "").trim()
                        });
                    }
                }
            }
        } catch (errAutos) {
            console.warn("Aviso ao ler DB-Historico_Autos:", errAutos);
        }

        // 4.1 Ler DB-Orcamentos_Linhas (em ssMain DB_SPREADSHEET_ID!)
        // Colunas reais: [0]=cliente, [1]=projeto, [2]=diretor, [3]=pcNumber (O-...), [4]=zona,
        // [6]=tee, [7]=teo, [8]=totalTempo, [11]=atividade, [12]=unidade, [13]=qtd,
        // [15]=ferc, [16]=desc, [17]=tempo (horas linha), [18]=elemento, [19]=custoUnit/artigo, [20]=pvpUnit
        try {
            const sOrcLinhas = ssMain.getSheetByName("DB-Orcamentos_Linhas");
            if (sOrcLinhas && sOrcLinhas.getLastRow() > 1) {
                const dLinhas = sOrcLinhas.getDataRange().getValues();
                let seenTotTempoQuotes = new Set();
                for (let i = 1; i < dLinhas.length; i++) {
                    let r = dLinhas[i];
                    let lProj = String(r[1] || "").trim();
                    let lRef = String(r[3] || "").trim();
                    if (matchesTargetQuote(lRef)) {
                        let isLinActive = true;
                        let teeDias = parseNum(r[6]);
                        let teoTecnicos = parseNum(r[7]);
                        let totTempo = parseNum(r[8]);

                        if (isLinActive) {
                            if (teeDias > 0 && orcamentoCusto.diasObraPrevistos === 0) orcamentoCusto.diasObraPrevistos = teeDias;
                            if (teoTecnicos > 0 && teeDias > 0 && orcamentoCusto.numTecnicosPrevistos === 0) {
                                orcamentoCusto.numTecnicosPrevistos = Math.max(1, Math.round(teoTecnicos / teeDias));
                            }
                        }

                        let nomeAtiv = String(r[11] || "").trim();
                        let unidOrc = String(r[12] || "un").trim();
                        let qtdOrc = parseNum(r[13]);
                        let fercOrc = parseNum(r[15]) || 1;
                        let horasLinha = parseNum(r[17]);
                        let elem = String(r[18] || "").trim();
                        let savedCustoUnit = parseNum(r[19]);
                        let savedPvpUnit = parseNum(r[20]);

                        if (isLinActive) {
                            if (horasLinha > 0) {
                                totalHorasPlaneadas += horasLinha;
                            } else if (totTempo > 0 && lRef && !seenTotTempoQuotes.has(normText(lRef))) {
                                seenTotTempoQuotes.add(normText(lRef));
                                totalHorasPlaneadas += totTempo;
                            }
                        }

                        // Se já acumulámos quantidades e custos diretos a partir de activePropostas (pcJsonLinhas), não duplicar custos nem esmagar preços unitários da proposta
                        let accumulateCostsHere = isLinActive && activePropostas.length === 0;
                        registerQuoteLine(
                            nomeAtiv,
                            unidOrc,
                            qtdOrc,
                            fercOrc,
                            accumulateCostsHere ? horasLinha : 0,
                            savedCustoUnit > 0 ? (qtdOrc * fercOrc * savedCustoUnit) : 0,
                            savedPvpUnit > 0 ? (qtdOrc * fercOrc * savedPvpUnit) : 0,
                            savedPvpUnit > 0 ? (savedPvpUnit * fercOrc) : 0,
                            elem,
                            accumulateCostsHere,
                            false
                        );
                    }
                }
            }
        } catch (errLin) {
            console.warn("Aviso ao ler DB-Orcamentos_Linhas:", errLin);
        }

        // 4.2 Ler execução real das atividades via DB-Registo_Obra + DB-Zonas_Obra + DB-Itens_Obra
        // DB-Registo_Obra: [1]=obraId, [3]=data, [4]=worker, [6]=area, [7]=atividade, [11]=estado, [12]=perc, [16]=qtdProduzida
        let fieldReportsMap = {};
        let registosMaoObra = [];
        let horasReais = 0;
        const CUSTO_HORA_MEDIO_PADRAO = 18.5;

        try {
            const sReg = ssMain.getSheetByName("DB-Registo_Obra");
            if (sReg && sReg.getLastRow() > 1) {
                const dReg = sReg.getDataRange().getValues();
                for (let i = 1; i < dReg.length; i++) {
                    let r = dReg[i];
                    let rOid = String(r[1] || "").trim();
                    let rProj = String(r[2] || "").trim();
                    if (matchesObraOrPc(rOid, rOid, rProj)) {
                        let rDataStr = fmtDateStr(r[3]);
                        let rWorker = String(r[4] || "Equipa").trim();
                        let rArea = String(r[6] || "Zona Única").trim();
                        let rAtivRaw = String(r[7] || "").trim();
                        let rEstado = String(r[11] || "").trim();
                        let rPerc = parseNum(r[12]);
                        let rQtdProd = parseNum(r[16]);

                        // Limpar sufixo redundante "(Zona ...)" se já vier concatenado no nome da atividade
                        let rAtiv = rAtivRaw;
                        let areaSuffix = `(${rArea})`;
                        if (rArea && normText(rAtiv).endsWith(normText(areaSuffix))) {
                            rAtiv = rAtiv.slice(0, rAtiv.length - areaSuffix.length).trim();
                        }

                        if (rAtiv) {
                            let fKey = `${normText(rAtiv)}__${normText(rArea)}`;
                            let existing = fieldReportsMap[fKey];
                            let isDummyZero = existing && existing.perc > 0 && rPerc === 0 && rWorker === "Coordenação";
                            if (!isDummyZero) {
                                fieldReportsMap[fKey] = {
                                    perc: rPerc,
                                    estado: rEstado || (rPerc >= 100 ? "Concluída" : (rPerc > 0 ? "Em Curso" : "Por Iniciar")),
                                    worker: rWorker,
                                    data: rDataStr,
                                    qtdProduzida: rQtdProd
                                };
                            }
                        }

                        // Registar intervenções da equipa técnica (excluindo meras atualizações administrativas da Coordenação)
                        if (rWorker && rWorker !== "Coordenação") {
                            let hEst = 8; // 1 turno de equipa/técnico por registo diário de campo se não houver horas explícitas
                            horasReais += hEst;
                            registosMaoObra.push({
                                data: rDataStr,
                                tecnico: rWorker,
                                atividade: rAtiv ? `${rAtiv} (${rArea})` : "Execução em Obra",
                                horas: hEst,
                                custoEstimado: Number((hEst * CUSTO_HORA_MEDIO_PADRAO).toFixed(2))
                            });
                        }
                    }
                }
            }
        } catch (errReg) {
            console.warn("Aviso ao ler DB-Registo_Obra:", errReg);
        }

        // 4.3 Construir lista de produção (DB-Zonas_Obra -> fallback DB-Itens_Obra -> fallback linhasOrcamentoMap)
        // DB-Zonas_Obra: [0]=obraId, [2]=atividade, [3]=area, [4]=qty, [5]=un, [6]=oficial, [7]=start, [8]=end
        let producaoItens = [];
        try {
            const sZonas = ssMain.getSheetByName("DB-Zonas_Obra");
            if (sZonas && sZonas.getLastRow() > 1) {
                const dZonas = sZonas.getDataRange().getValues();
                let seenKeys = new Set();
                for (let i = 1; i < dZonas.length; i++) {
                    let z = dZonas[i];
                    let zOid = String(z[0] || "").trim();
                    let zProj = String(z[1] || "").trim();
                    if (matchesObraOrPc(zOid, zOid, zProj)) {
                        let ativNome = String(z[2] || "").trim();
                        if (!ativNome) continue;
                        let pisoZona = String(z[3] || "Zona Única").trim();
                        let qtdPlan = parseNum(z[4]);
                        // Ignorar registos residuais sem quantidade onde a zona foi duplicada no nome da atividade
                        if (qtdPlan <= 0 && normText(ativNome).includes(`(${normText(pisoZona)})`)) continue;

                        let dedupKey = `${normText(ativNome)}__${normText(pisoZona)}`;
                        if (seenKeys.has(dedupKey)) continue;
                        seenKeys.add(dedupKey);

                        let unid = String(z[5] || "un").trim();

                        let rep = fieldReportsMap[dedupKey] || null;
                        if (!rep) {
                            for (let fk in fieldReportsMap) {
                                if (fk.startsWith(normText(ativNome) + "__")) {
                                    rep = fieldReportsMap[fk];
                                    break;
                                }
                            }
                        }

                        let percProg = rep ? rep.perc : 0;
                        percProg = Math.min(100, Math.max(0, Math.round(percProg)));
                        let qtdExec = qtdPlan > 0
                            ? Number(((qtdPlan * percProg) / 100).toFixed(2))
                            : (rep && rep.qtdProduzida > 0 ? rep.qtdProduzida : 0);
                        let estadoAtiv = rep
                            ? rep.estado
                            : (percProg >= 100 ? "Concluída" : (percProg > 0 ? "Em Curso" : "Por Iniciar"));

                        let baseAtivKey = normText(ativNome.split(" - ")[0]);
                        let orcMatch = linhasOrcamentoMap[normText(ativNome)] || linhasOrcamentoMap[baseAtivKey] || null;
                        let precoUnit = orcMatch ? orcMatch.precoUnitVenda : 0;
                        let valorContratadoItem = precoUnit > 0 ? (qtdPlan * precoUnit) : (orcMatch ? orcMatch.valorContratado : 0);
                        let valorExecutadoItem = precoUnit > 0 ? (qtdExec * precoUnit) : (valorContratadoItem * (percProg / 100));

                        producaoItens.push({
                            zona: pisoZona,
                            atividade: ativNome,
                            unidade: unid,
                            qtdContratada: qtdPlan,
                            qtdExecutada: qtdExec,
                            progressoPerc: percProg,
                            precoUnit: Number(precoUnit.toFixed(2)),
                            valorContratado: Number(valorContratadoItem.toFixed(2)),
                            valorExecutado: Number(valorExecutadoItem.toFixed(2)),
                            estado: estadoAtiv
                        });
                    }
                }
            }
        } catch (errZon) {
            console.warn("Aviso ao ler DB-Zonas_Obra:", errZon);
        }

        // Fallback 4.3b: DB-Itens_Obra ([0]=obraId, [1]=atividade, [2]=un, [3]=qty, [7]=progresso %)
        if (producaoItens.length === 0) {
            try {
                const sItens = ssMain.getSheetByName("DB-Itens_Obra");
                if (sItens && sItens.getLastRow() > 1) {
                    const dItens = sItens.getDataRange().getValues();
                    for (let i = 1; i < dItens.length; i++) {
                        let it = dItens[i];
                        let itOid = String(it[0] || "").trim();
                        if (matchesObraOrPc(itOid, itOid, "")) {
                            let ativNome = String(it[1] || "").trim();
                            if (!ativNome) continue;
                            let unid = String(it[2] || "un").trim();
                            let qtdPlan = parseNum(it[3]);
                            let rawP = parseNum(it[7]);
                            if (rawP > 0 && rawP <= 1 && String(it[7]).indexOf('%') === -1) rawP = rawP * 100;
                            let percProg = Math.min(100, Math.max(0, Math.round(rawP)));

                            let fkPrefix = normText(ativNome) + "__";
                            for (let fk in fieldReportsMap) {
                                if (fk.startsWith(fkPrefix)) {
                                    percProg = Math.min(100, Math.max(0, Math.round(fieldReportsMap[fk].perc)));
                                    break;
                                }
                            }

                            let qtdExec = Number(((qtdPlan * percProg) / 100).toFixed(2));
                            let baseAtivKey = normText(ativNome.split(" - ")[0]);
                            let orcMatch = linhasOrcamentoMap[normText(ativNome)] || linhasOrcamentoMap[baseAtivKey] || null;
                            let precoUnit = orcMatch ? orcMatch.precoUnitVenda : 0;
                            let valorContratadoItem = precoUnit > 0 ? (qtdPlan * precoUnit) : (orcMatch ? orcMatch.valorContratado : 0);
                            let valorExecutadoItem = precoUnit > 0 ? (qtdExec * precoUnit) : (valorContratadoItem * (percProg / 100));

                            producaoItens.push({
                                zona: "Zona Única",
                                atividade: ativNome,
                                unidade: unid,
                                qtdContratada: qtdPlan,
                                qtdExecutada: qtdExec,
                                progressoPerc: percProg,
                                precoUnit: Number(precoUnit.toFixed(2)),
                                valorContratado: Number(valorContratadoItem.toFixed(2)),
                                valorExecutado: Number(valorExecutadoItem.toFixed(2)),
                                estado: percProg >= 100 ? "Concluída" : (percProg > 0 ? "Em Curso" : "Por Iniciar")
                            });
                        }
                    }
                }
            } catch (errIt) {
                console.warn("Aviso ao ler DB-Itens_Obra:", errIt);
            }
        }

        // Fallback 4.3c: Construir a partir de linhasOrcamentoMap
        if (producaoItens.length === 0 && Object.keys(linhasOrcamentoMap).length > 0) {
            Object.values(linhasOrcamentoMap).forEach(item => {
                let p = obraInfo.progressoGlobal || 0;
                let fkPrefix = normText(item.atividade) + "__";
                for (let fk in fieldReportsMap) {
                    if (fk.startsWith(fkPrefix)) {
                        p = Math.min(100, Math.max(0, Math.round(fieldReportsMap[fk].perc)));
                        break;
                    }
                }
                let qExec = Number(((item.qtdContratada * p) / 100).toFixed(2));
                let vExec = Number(((item.valorContratado * p) / 100).toFixed(2));
                producaoItens.push({
                    zona: item.elemento || "Geral",
                    atividade: item.atividade,
                    unidade: item.unidade,
                    qtdContratada: item.qtdContratada,
                    qtdExecutada: qExec,
                    progressoPerc: p,
                    precoUnit: Number((item.precoUnitVenda || 0).toFixed(2)),
                    valorContratado: Number((item.valorContratado || 0).toFixed(2)),
                    valorExecutado: vExec,
                    estado: p >= 100 ? "Concluída" : (p > 0 ? "Em Curso" : "Por Iniciar")
                });
            });
        }

        // Se os itens de produção ainda não têm preço unitário individual mas sabemos o valorTotalContratado,
        // distribuir proporcionalmente para que cada linha mostre o seu valor ponderado
        let somaContratadaItens = 0;
        let somaQtdItens = 0;
        producaoItens.forEach(it => {
            somaContratadaItens += it.valorContratado;
            somaQtdItens += (it.qtdContratada || 1);
        });

        if (somaContratadaItens === 0 && valorTotalContratado > 0 && producaoItens.length > 0) {
            producaoItens.forEach(it => {
                let peso = somaQtdItens > 0 ? ((it.qtdContratada || 1) / somaQtdItens) : (1 / producaoItens.length);
                it.valorContratado = Number((valorTotalContratado * peso).toFixed(2));
                it.precoUnit = it.qtdContratada > 0 ? Number((it.valorContratado / it.qtdContratada).toFixed(2)) : it.valorContratado;
                it.valorExecutado = Number(((it.valorContratado * it.progressoPerc) / 100).toFixed(2));
            });
        }

        let valorProducaoExecutada = 0;
        producaoItens.forEach(it => {
            valorProducaoExecutada += it.valorExecutado;
        });

        if (valorProducaoExecutada === 0 && valorTotalContratado > 0 && obraInfo.progressoGlobal > 0) {
            valorProducaoExecutada = (valorTotalContratado * obraInfo.progressoGlobal) / 100;
        }

        // --------------------------------------------------------------------
        // 5. CUSTOS OPERACIONAIS REAIS (Mão de Obra, Materiais Armazém, Logística)
        // --------------------------------------------------------------------
        if (totalHorasPlaneadas === 0 && orcamentoCusto.diasObraPrevistos > 0 && orcamentoCusto.numTecnicosPrevistos > 0) {
            totalHorasPlaneadas = orcamentoCusto.diasObraPrevistos * orcamentoCusto.numTecnicosPrevistos * 8;
        }

        let custoMaoObraReal = Number((horasReais * CUSTO_HORA_MEDIO_PADRAO).toFixed(2));
        let custoMaoObraPlaneado = Number((totalHorasPlaneadas * CUSTO_HORA_MEDIO_PADRAO).toFixed(2));

        // 5.2 Movimentos de Materiais / Equipamentos do Armazém (INVENTORY_DB_ID)
        let materiaisMovimentos = [];
        let custoMateriaisReal = 0;
        try {
            const ssInv = SpreadsheetApp.openById(INVENTORY_DB_ID);
            const sMasterRes = ssInv.getSheetByName("DB_Master_Resources");
            const sMovs = ssInv.getSheetByName("DB-Movements");

            let resourcePriceMap = {};
            if (sMasterRes && sMasterRes.getLastRow() > 1) {
                const dRes = sMasterRes.getDataRange().getValues();
                let headersRes = dRes[0] ? dRes[0].map(h => String(h || "").toLowerCase()) : [];
                let priceColIdx = headersRes.findIndex(h => h.includes("preço") || h.includes("preco") || h.includes("custo") || h.includes("valor"));
                for (let i = 1; i < dRes.length; i++) {
                    let rId = String(dRes[i][0] || "").trim();
                    let rName = String(dRes[i][2] || "").trim();
                    let rUnit = String(dRes[i][5] || "un").trim();
                    let rPrice = priceColIdx >= 0 ? parseNum(dRes[i][priceColIdx]) : 0;
                    if (rId) {
                        resourcePriceMap[rId] = { nome: rName, unidade: rUnit, precoUnit: rPrice };
                    }
                }
            }

            if (sMovs && sMovs.getLastRow() > 1) {
                const dMov = sMovs.getDataRange().getValues();
                for (let i = 1; i < dMov.length; i++) {
                    let mSite = String(dMov[i][3] || "").trim();
                    if (matchesObraOrPc(mSite, mSite, mSite)) {
                        let mId = String(dMov[i][0] || "").trim();
                        let mDate = fmtDateStr(dMov[i][1]);
                        let mResId = String(dMov[i][2] || "").trim();
                        let mQty = parseNum(dMov[i][4]);
                        let mStatus = String(dMov[i][7] || "").trim();

                        let resInfo = resourcePriceMap[mResId] || { nome: mResId, unidade: "un", precoUnit: 0 };
                        let custoLinhaMat = Number((mQty * resInfo.precoUnit).toFixed(2));
                        custoMateriaisReal += custoLinhaMat;

                        materiaisMovimentos.push({
                            idMovimento: mId,
                            data: mDate,
                            idRecurso: mResId,
                            material: resInfo.nome || mResId,
                            quantidade: mQty,
                            unidade: resInfo.unidade,
                            custoUnit: resInfo.precoUnit,
                            custoTotal: custoLinhaMat,
                            estado: mStatus || "Entregue"
                        });
                    }
                }
            }
        } catch (errInv) {
            console.warn("Aviso ao ler INVENTORY_DB_ID em getObraFinanceiroOverview:", errInv);
        }

        // 5.2b Trabalhos Extra Reportados em Campo (DB-Trabalhos_Extra)
        let trabalhosExtraCampo = [];
        try {
            const sExtra = ssMain.getSheetByName("DB-Trabalhos_Extra");
            if (sExtra && sExtra.getLastRow() > 1) {
                const dExtra = sExtra.getDataRange().getValues();
                for (let i = 1; i < dExtra.length; i++) {
                    let exObraId = String(dExtra[i][1] || "").trim();
                    let exObraName = String(dExtra[i][2] || "").trim();
                    if (matchesObraOrPc(exObraId, exObraId, exObraName)) {
                        trabalhosExtraCampo.push({
                            data: fmtDateStr(dExtra[i][0]),
                            atividade: String(dExtra[i][3] || "").trim(),
                            area: String(dExtra[i][4] || "").trim(),
                            reportadoPor: String(dExtra[i][5] || "").trim(),
                            qtdExtra: String(dExtra[i][6] || "").trim(),
                            notas: String(dExtra[i][7] || "").trim(),
                            fotoUrl: String(dExtra[i][8] || "").trim()
                        });
                    }
                }
            }
        } catch (errExt) {
            console.warn("Aviso ao ler DB-Trabalhos_Extra:", errExt);
        }

        // 5.3 Logística, Autos Acumulados, Cash-Flow e Margem (EAC - Estimate at Completion)
        let totalAutosEmitidos = 0;
        let totalSinalDeduzidoAutos = 0;
        autosHistorico.forEach(a => {
            totalAutosEmitidos += (a.valorAuto || 0);
            totalSinalDeduzidoAutos += (a.sinalDeduzido || 0);
        });

        let custoLogisticaPrevisto = Number((
            orcamentoCusto.custoEstadia +
            orcamentoCusto.custoRefeicoes +
            orcamentoCusto.custoViagens +
            orcamentoCusto.custoKm
        ).toFixed(2));

        let custoTotalOrcamentado = Number((
            (custoDiretoPlaneadoLinhas > 0 ? custoDiretoPlaneadoLinhas : custoMaoObraPlaneado) +
            custoLogisticaPrevisto
        ).toFixed(2));

        // Se não tínhamos decomposição de custo mas temos o valor de orçamento base e é inferior ao contratado, usar como referência
        if (custoTotalOrcamentado === 0 && orcamentoCusto.custoTotalPrevisto > 0 && orcamentoCusto.custoTotalPrevisto < valorTotalContratado) {
            custoTotalOrcamentado = Number(orcamentoCusto.custoTotalPrevisto.toFixed(2));
        }

        let logisticaImputada = obraInfo.progressoGlobal > 0
            ? Number(((custoLogisticaPrevisto * obraInfo.progressoGlobal) / 100).toFixed(2))
            : 0;

        // Se existirem Custos Indiretos Executados registados no fecho da obra, usar o valor real
        try {
            const sCiReal = ssMain.getSheetByName("DB-Custos_Indiretos_Obra");
            if (sCiReal && sCiReal.getLastRow() > 1) {
                const dCiReal = sCiReal.getDataRange().getValues();
                for (let c = dCiReal.length - 1; c >= 1; c--) {
                    let ciObraRef = String(dCiReal[c][0] || "").trim();
                    if (matchesObraOrPc(ciObraRef, ciObraRef, String(dCiReal[c][1] || ""))) {
                        let realCiVal = parseNum(dCiReal[c][3]);
                        if (realCiVal >= 0) {
                            logisticaImputada = Number(realCiVal.toFixed(2));
                        }
                        break;
                    }
                }
            }
        } catch (errCiReal) {
            console.warn("Aviso ao ler DB-Custos_Indiretos_Obra:", errCiReal);
        }

        let custoRealAcumulado = Number((custoMaoObraReal + custoMateriaisReal + logisticaImputada).toFixed(2));

        // EAC (Estimate at Completion):
        // - Enquanto não há custos reais registados (0%), o custo final estimado da obra é o Custo Orçamentado (nunca 0 € / margem falsa de 100%!)
        // - Em execução com custos reais, soma-se o Custo Real já incorrido + Custo Orçamentado restante p/ concluir
        let custoPrevistoRestante = Number((custoTotalOrcamentado * Math.max(0, 1 - ((obraInfo.progressoGlobal || 0) / 100))).toFixed(2));
        let custoEstimadoFinal = custoRealAcumulado === 0
            ? custoTotalOrcamentado
            : (obraInfo.progressoGlobal >= 100
                ? custoRealAcumulado
                : Number((custoRealAcumulado + custoPrevistoRestante).toFixed(2)));

        let margemPrevistaEur = Number((valorTotalContratado - custoTotalOrcamentado).toFixed(2));
        let margemPrevistaPercCalc = valorTotalContratado > 0
            ? Number(((margemPrevistaEur / valorTotalContratado) * 100).toFixed(1))
            : 0;

        let margemAtualEur = Number((valorTotalContratado - custoEstimadoFinal).toFixed(2));
        let margemAtualPerc = valorTotalContratado > 0
            ? Number(((margemAtualEur / valorTotalContratado) * 100).toFixed(1))
            : 0;

        let valorExecutadoPorFaturar = Number(Math.max(0, valorProducaoExecutada - totalFaturado).toFixed(2));
        let adiantamentoFaturado = Number(Math.max(0, totalFaturado - valorProducaoExecutada).toFixed(2));
        let percCobradoSobreContrato = valorTotalContratado > 0
            ? Math.min(100, Math.round((totalPago / valorTotalContratado) * 100))
            : 0;
        let fluxoCaixaAtual = Number((totalPago - custoRealAcumulado).toFixed(2));

        let cleanPropostaPrincipal = null;
        if (propostaPrincipal) {
            cleanPropostaPrincipal = Object.assign({}, propostaPrincipal);
            delete cleanPropostaPrincipal.pcJsonLinhas;
        }
        let cleanPropostasExtras = propostasExtras.map(ep => {
            let copy = Object.assign({}, ep);
            delete copy.pcJsonLinhas;
            return copy;
        });

        return {
            success: true,
            obra: obraInfo,
            propostaPrincipal: cleanPropostaPrincipal,
            propostasExtras: cleanPropostasExtras,
            trabalhosExtraCampo: trabalhosExtraCampo,
            kpis: {
                valorPropostaBase: Number(valorPropostaBase.toFixed(2)),
                valorExtras: Number(valorExtras.toFixed(2)),
                valorTotalContratado: Number(valorTotalContratado.toFixed(2)),
                totalFaturado: Number(totalFaturado.toFixed(2)),
                totalPago: Number(totalPago.toFixed(2)),
                totalPendente: Number(totalPendente.toFixed(2)),
                totalVencido: Number(totalVencido.toFixed(2)),
                valorPorFaturar: Number(valorPorFaturar.toFixed(2)),
                valorProducaoExecutada: Number(valorProducaoExecutada.toFixed(2)),
                valorExecutadoPorFaturar: valorExecutadoPorFaturar,
                adiantamentoFaturado: adiantamentoFaturado,
                totalAutosEmitidos: Number(totalAutosEmitidos.toFixed(2)),
                totalSinalDeduzidoAutos: Number(totalSinalDeduzidoAutos.toFixed(2)),
                numAutosEmitidos: autosHistorico.length,
                percFaturado: valorTotalContratado > 0 ? Math.min(100, Math.round((totalFaturado / valorTotalContratado) * 100)) : 0,
                percCobrado: totalFaturado > 0 ? Math.min(100, Math.round((totalPago / totalFaturado) * 100)) : 0,
                percCobradoSobreContrato: percCobradoSobreContrato,
                custoTotalOrcamentado: Number(custoTotalOrcamentado.toFixed(2)),
                custoRealAcumulado: Number(custoRealAcumulado.toFixed(2)),
                custoComprometidoReferencia: Number(custoEstimadoFinal.toFixed(2)),
                custoEstimadoFinal: Number(custoEstimadoFinal.toFixed(2)),
                fluxoCaixaAtual: fluxoCaixaAtual,
                margemPrevistaEur: margemPrevistaEur,
                margemPrevistaPerc: orcamentoCusto.margemPrevistaPerc > 0 ? orcamentoCusto.margemPrevistaPerc : margemPrevistaPercCalc,
                margemAtualEur: margemAtualEur,
                margemAtualPerc: margemAtualPerc
            },
            propostas: activePropostas.map(p => {
                let copy = Object.assign({}, p);
                delete copy.pcJsonLinhas;
                return copy;
            }),
            faturas: faturas,
            autos: autosHistorico,
            producao: producaoItens,
            custos: {
                horasPlaneadas: Number(totalHorasPlaneadas.toFixed(1)),
                horasReais: Number(horasReais.toFixed(1)),
                custoHoraPadrao: CUSTO_HORA_MEDIO_PADRAO,
                custoMaoObraPlaneado: custoMaoObraPlaneado,
                custoMaoObraReal: custoMaoObraReal,
                custoAtividadesOrcamento: Number((orcamentoCusto.custoAtividades || custoDiretoPlaneadoLinhas).toFixed(2)),
                custoMateriaisReal: Number(custoMateriaisReal.toFixed(2)),
                logistica: {
                    estadia: Number(orcamentoCusto.custoEstadia.toFixed(2)),
                    refeicoes: Number(orcamentoCusto.custoRefeicoes.toFixed(2)),
                    viagens: Number(orcamentoCusto.custoViagens.toFixed(2)),
                    km: Number(orcamentoCusto.custoKm.toFixed(2)),
                    totalPrevisto: custoLogisticaPrevisto,
                    imputadoProgresso: logisticaImputada,
                    diasObraPrevistos: orcamentoCusto.diasObraPrevistos,
                    numTecnicosPrevistos: orcamentoCusto.numTecnicosPrevistos
                },
                registosMaoObra: registosMaoObra.slice(-30).reverse(),
                materiaisMovimentos: materiaisMovimentos.slice(-30).reverse()
            }
        };

    } catch (e) {
        console.error("Erro em getObraFinanceiroOverview:", e);
        return { success: false, message: e.toString() };
    }
}

/**
 * Regista uma nova fatura diretamente a partir da vista Financeira da Obra
 * Grava em DB-Faturacao na DB principal e sincroniza com PROPOSTAS_DB_ID se aplicável.
 */
function saveNovaFaturaObraFinanceiro(payload) {
    const lock = LockService.getScriptLock();
    try {
        lock.waitLock(15000);
        if (!payload || !payload.obraId) {
            throw new Error("Dados da fatura incompletos.");
        }

        const idFatura = String(payload.idFatura || "").trim() || ("FT-" + Utilities.formatDate(new Date(), "GMT", "yyyyMMdd-HHmm"));
        const refObra = String(payload.pcRef || payload.obraId || "").trim();
        const descricao = String(payload.descricao || "Fatura de Obra").trim();
        const valor = parseFloat(String(payload.valor || "0").replace(",", ".")) || 0;
        const dataEmissao = payload.dataEmissao ? new Date(payload.dataEmissao) : new Date();
        const dataVencimento = payload.dataVencimento ? new Date(payload.dataVencimento) : new Date(dataEmissao.getTime() + 30 * 86400000);
        const estado = String(payload.estado || "Aguardando Pagamento").trim();

        const appendToFaturacaoSheet = (ss) => {
            if (!ss) return;
            let sFat = ss.getSheetByName("DB-Faturacao");
            if (!sFat) {
                sFat = ss.insertSheet("DB-Faturacao");
                sFat.appendRow(["ID_Fatura", "ID_Obra / PC", "Descrição", "Valor", "Data Emissão", "Data Vencimento", "Estado"]);
            }
            sFat.appendRow([
                idFatura,
                refObra,
                descricao,
                valor,
                dataEmissao,
                dataVencimento,
                estado
            ]);
        };

        const ssMain = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        appendToFaturacaoSheet(ssMain);

        try {
            const ssProp = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
            appendToFaturacaoSheet(ssProp);
        } catch (errSync) {
            console.warn("Aviso ao sincronizar fatura em PROPOSTAS_DB_ID:", errSync);
        }

        SpreadsheetApp.flush();
        lock.releaseLock();
        return {
            success: true,
            message: "Fatura " + idFatura + " registada com sucesso!",
            overview: getObraFinanceiroOverview(payload.obraId)
        };
    } catch (e) {
        lock.releaseLock();
        console.error("Erro em saveNovaFaturaObraFinanceiro:", e);
        return { success: false, message: e.toString() };
    }
}

/**
 * Atualiza o estado de pagamento de uma fatura (ex: Pago, Aguardando Pagamento, Pendente no TOConline)
 */
function updateEstadoFaturaObraFinanceiro(obraId, idFatura, novoEstado) {
    const lock = LockService.getScriptLock();
    try {
        lock.waitLock(15000);
        const cleanFatId = String(idFatura || "").trim().toLowerCase();
        if (!cleanFatId) {
            throw new Error("ID da fatura inválido.");
        }

        const updateInSheet = (ss) => {
            if (!ss) return false;
            const sFat = ss.getSheetByName("DB-Faturacao");
            if (!sFat) return false;
            const dFat = sFat.getDataRange().getValues();
            let updated = false;
            for (let i = 1; i < dFat.length; i++) {
                let rowFatId = String(dFat[i][0] || "").trim().toLowerCase();
                if (rowFatId === cleanFatId) {
                    sFat.getRange(i + 1, 7).setValue(novoEstado);
                    updated = true;
                }
            }
            return updated;
        };

        const ssMain = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
        updateInSheet(ssMain);

        try {
            const ssProp = SpreadsheetApp.openById(PROPOSTAS_DB_ID);
            updateInSheet(ssProp);
        } catch (errSync) {
            console.warn("Aviso ao atualizar estado da fatura em PROPOSTAS_DB_ID:", errSync);
        }

        SpreadsheetApp.flush();
        lock.releaseLock();
        return {
            success: true,
            message: "Estado da fatura atualizado para " + novoEstado,
            overview: getObraFinanceiroOverview(obraId)
        };
    } catch (e) {
        lock.releaseLock();
        console.error("Erro em updateEstadoFaturaObraFinanceiro:", e);
        return { success: false, message: e.toString() };
    }
}
