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

    const pdfBlob = tempFile.getAs(MimeType.PDF);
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
            obrasSheet.getRange(i + 1, 20).setValue("Proposta Auto"); 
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
        sheet.getRange(i + 1, 20).setValue("Faturas por Emitir");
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

    // 1. Find the existing Obra and move it to "Enviado a Produção"
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
        targetRow = i + 1;
        pcBase = String(data[i][4]).split(" - ")[0].trim(); 
        
        // Col 21 is Estado Financeiro Kanban
        sheet.getRange(targetRow, 21).setValue("Enviado a Produção");
        break;
      }
    }
    
    if (targetRow === -1) throw new Error("Obra não encontrada em DB-Obras.");

    // 2. THE DATA BRIDGE: Push Materials & Labor to the Field App
    executarDataBridgeObras(db, obraId, pcBase);

    // 3. Keep Pipeline in sync
    try {
        const PIPELINE_ID = "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0"; 
        const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
        const pipeSheet = pipeSs.getSheetByName("Pipeline");
        if (pipeSheet) {
            const pipeData = pipeSheet.getDataRange().getValues();
            let cleanTargetPc = pcBase.toLowerCase();
            for (let i = 1; i < pipeData.length; i++) {
                let rowRef = String(pipeData[i][4]).trim().toLowerCase(); 
                if (rowRef.includes(cleanTargetPc)) {
                    pipeSheet.getRange(i+1, 9).setValue("Enviado a Produção"); 
                    break;
                }
            }
        }
    } catch (e) {}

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
    
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
        targetRow = i + 1;
        pcBase = String(data[i][4]).split(" - ")[0].trim();
        
        if (isFinished === true || isFinished === "true") {
            // 🚀 TRUE FLOW: Job is done, invoice is paid. Mark as "Pago" (Drops off the active board)
            sheet.getRange(targetRow, 20).setValue("Pago");
        } else {
            // 🚀 TRUE FLOW: Initial invoice paid. Green light for operations.
            sheet.getRange(targetRow, 20).setValue("Enviado a Produção"); 
            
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
        const portalUrl = "https://script.google.com/macros/s/AKfycbwqarwLb9MLo2IogGL9_Q2ZQNRBU6JlxN6Cg9eLsdUrQyITSe21EJxS6oYrT_ZFBB-T8w/exec" + "?arranque=" + encodeURIComponent(obraId);
        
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
            if (String(oData[i][colObraId]).trim().toUpperCase().includes(cleanObraId)) {
                pcRef = String(oData[i][colPcRef]).trim().split(" - ")[0]; 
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

    // 1. Mover em DB-Obras
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
        targetRow = i + 1;
        pcBase = String(data[i][4]).split(" - ")[0].trim(); 
        
        sheet.getRange(targetRow, 21).setValue("Fatura Inicial"); // Col 21 = Estado Kanban
        break;
      }
    }
    
    if (targetRow === -1) throw new Error("Obra não encontrada em DB-Obras.");

    // 2. Sincronizar na Pipeline
    try {
        const PIPELINE_ID = "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0"; 
        const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
        const pipeSheet = pipeSs.getSheetByName("Pipeline");
        if (pipeSheet) {
            const pipeData = pipeSheet.getDataRange().getValues();
            let cleanTargetPc = pcBase.toLowerCase();
            for (let i = 1; i < pipeData.length; i++) {
                let rowRef = String(pipeData[i][4]).trim().toLowerCase(); 
                if (rowRef.includes(cleanTargetPc)) {
                    pipeSheet.getRange(i+1, 9).setValue("Fatura Inicial"); 
                    break;
                }
            }
        }
    } catch (e) {
        console.log("Erro a sincronizar Pipeline: " + e.message);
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

        // 1. Move it in DB-Obras
        for (let i = 1; i < data.length; i++) {
            if (String(data[i][5]).trim() === obraId || String(data[i][0]).trim() === obraId) {
                targetRow = i + 1;
                pcBase = String(data[i][4]).split(" - ")[0].trim();
                sheet.getRange(targetRow, 21).setValue(novoEstado);
                break;
            }
        }

        if (targetRow === -1) throw new Error("Obra não encontrada no ERP.");

        // 2. Sync it exactly in the Commercial Pipeline
        try {
            const PIPELINE_ID = "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
            const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
            const pipeSheet = pipeSs.getSheetByName("Pipeline");
            if (pipeSheet) {
                const pipeData = pipeSheet.getDataRange().getValues();
                let cleanPc = pcBase.toLowerCase();
                for (let i = 1; i < pipeData.length; i++) {
                    let rowRef = String(pipeData[i][4]).trim().toLowerCase();
                    if (rowRef.includes(cleanPc)) {
                        pipeSheet.getRange(i+1, 9).setValue(novoEstado);
                        break;
                    }
                }
            }
        } catch(e) {
            console.log("Erro a sincronizar Pipeline no modo manual.");
        }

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
        let zonaObra = "";

        // 1. Encontrar a obra na base de dados
        for (let i = 1; i < dataObras.length; i++) {
            if (String(dataObras[i][5]).trim() === obraId || String(dataObras[i][0]).trim() === obraId) {
                targetRow = i + 1;
                pcBase = String(dataObras[i][4]).split(" - ")[0].trim();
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
        sheetObras.getRange(targetRow, 21).setValue("Em preparação"); // Coluna U = Kanban Status
        if (encarregadoAtribuido !== "") {
            sheetObras.getRange(targetRow, 13).setValue(encarregadoAtribuido); // Coluna M = Encarregado
        }

        // 4. Sincronizar o Pipeline Comercial
        try {
            const PIPELINE_ID = "1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0";
            const pipeSs = SpreadsheetApp.openById(PIPELINE_ID);
            const pipeSheet = pipeSs.getSheetByName("Pipeline");
            if (pipeSheet) {
                const pipeData = pipeSheet.getDataRange().getValues();
                let cleanPc = pcBase.toLowerCase();
                for (let i = 1; i < pipeData.length; i++) {
                    let rowRef = String(pipeData[i][4]).trim().toLowerCase();
                    if (rowRef.includes(cleanPc)) {
                        pipeSheet.getRange(i+1, 9).setValue("Em preparação");
                        break;
                    }
                }
            }
        } catch(e) {
            console.log("Erro a sincronizar Pipeline no gatekeeperObras.");
        }

        SpreadsheetApp.flush();
        lock.releaseLock();
        return { success: true, message: "Obra enviada para " + encarregadoAtribuido };
        
    } catch(e) {
        lock.releaseLock();
        return { success: false, message: e.message };
    }
}