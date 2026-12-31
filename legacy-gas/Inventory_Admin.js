// =========================================================
// 19. ASSIDUIDADE (PONTO ELETRÓNICO - MAIN ERP)
// =========================================================

function getPontoDropdownData() {
  try {
    const ssAssiduidade = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"); 
    
    // 1. Load DB-Cargos to build the "Leader Map"
    const cargosSheet = ssAssiduidade.getSheetByName("DB-Cargos");
    let cargosMap = {};
    if (cargosSheet && cargosSheet.getLastRow() > 1) {
      const cData = cargosSheet.getDataRange().getValues();
      for (let c = 1; c < cData.length; c++) {
         let cName = String(cData[c][1] || "").trim().toLowerCase();  // Column B (Cargo)
         let cLider = String(cData[c][3] || "").trim().toLowerCase(); // Column D (Líder de Equipa?)
         if (cName) cargosMap[cName] = (cLider === "sim");
      }
    }

    // 2. Load Colaboradores and attach the isLeader flag
    const colabSheet = ssAssiduidade.getSheetByName("DB-Colaboradores"); 
    let colaboradores = [];
    if (colabSheet && colabSheet.getLastRow() > 1) {
      const data = colabSheet.getDataRange().getValues();
      colaboradores = data.slice(1).filter(r => r[1]).map(r => { 
          let rawCat = String(r[2] || "").trim().toLowerCase();
          return { 
              nome: String(r[1]).trim(), 
              cat: rawCat,
              isLeader: cargosMap[rawCat] === true // Dynamically assigned!
          }; 
      });
    }

    // 3. Load Obras
    const obrasSheet = ssAssiduidade.getSheetByName("DB-Obras");
    let obras = [];
    if (obrasSheet && obrasSheet.getLastRow() > 1) {
      const data = obrasSheet.getDataRange().getValues();
      for (let i=1; i<data.length; i++) {
          // Creates the dropdown string: "OBRA-2026-001 - Name of the project"
          if(data[i][5] && data[i][3]) obras.push(String(data[i][5]).trim() + " - " + String(data[i][3]).trim());
      }
    }
    
    obras.unshift("Estaleiro / Sede"); 
    return { colaboradores: colaboradores, obras: obras };
  } catch (e) {
    console.error("Erro em getPontoDropdownData: " + e.message);
    return { colaboradores: [], obras: ["Estaleiro / Sede"] };
  }
}

function getUserStatus(nome) {
  if (!nome) return { status: "Saída", obra: "" }; 
  try {
    // UPDATED: Now points to the Main ERP Spreadsheet
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID); 
    const sheet = ss.getSheetByName("DB-Registos");
    if (!sheet) return { status: "Saída", obra: "" };
    
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return { status: "Saída", obra: "" }; 
    
    // Reads columns B through E (Nome, Email, Obra, Evento)
    const data = sheet.getRange(2, 2, lastRow - 1, 4).getValues(); 
    
    for (let i = data.length - 1; i >= 0; i--) {
      if (String(data[i][0]).trim() === nome) {
        return { obra: String(data[i][2]).trim(), status: String(data[i][3]).trim() };
      }
    }
    return { status: "Saída", obra: "" };
  } catch (e) { return { status: "Saída", obra: "" }; }
}

function registerPunch(data) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID); 
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    const colabData = colabSheet.getRange("A2:E").getValues();
    const userRow = colabData.find(r => String(r[1]).trim() === data.nome); 
    if (!userRow) throw new Error("Colaborador não encontrado.");
    const correctPin = String(userRow[3]).trim(); const userEmail = String(userRow[4] || "").trim(); 
    if (correctPin !== "" && String(data.pin).trim() !== correctPin) return { success: false, message: "❌ PIN Incorreto! Acesso negado." };

    const lastEventObj = getUserStatus(data.nome); const lastEvent = lastEventObj.status;
    if (data.evento === "Entrada" && lastEvent === "Entrada") return { success: false, message: "❌ Já tem uma Entrada registada! Registe a Saída primeiro." };
    if (data.evento === "Saída" && lastEvent === "Saída") return { success: false, message: "❌ Não tem nenhuma Entrada registada! Não pode efetuar Saída." };

    let targetCoordsStr = (data.obra === "Estaleiro / Sede") ? SEDE_COORDS : "";
    if (!targetCoordsStr) {
      const ssObras = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
      const obrasSheet = ssObras.getSheetByName("DB-Obras");
      const obrasData = obrasSheet.getDataRange().getValues();
      const matchedObra = obrasData.find(r => (String(r[5]).trim() + " - " + String(r[3]).trim()) === data.obra);
      if (matchedObra && matchedObra[20]) targetCoordsStr = String(matchedObra[20]).trim(); 
    }
    
    let distancia = "N/D"; let status = "✅ Válido"; let isFlagged = false; let mapLink = ""; let coords = "";
    const lat = Number(data.lat); const lng = Number(data.lng);

    if (!lat && !lng) { status = "⚠️ Sem Sinal GPS"; isFlagged = true; distancia = "Desconhecida"; mapLink = "Sem Localização"; coords = "0, 0"; } 
    else {
      mapLink = "https://maps.google.com/maps?q=" + lat + "," + lng; coords = lat + ", " + lng;
      if (data.obra === "Estaleiro / Sede") {
        status = "✅ Remoto / Sede"; const parts = targetCoordsStr.split(","); const distMeters = getHaversineDistance(lat, lng, parseFloat(parts[0]), parseFloat(parts[1])); distancia = distMeters > 1000 ? (distMeters / 1000).toFixed(1) + " km" : distMeters + " m"; isFlagged = false; 
      } else if (targetCoordsStr.includes(",")) {
        const parts = targetCoordsStr.split(","); const distMeters = getHaversineDistance(lat, lng, parseFloat(parts[0]), parseFloat(parts[1])); distancia = distMeters > 1000 ? (distMeters / 1000).toFixed(1) + " km" : distMeters + " m";
        if (distMeters > MAX_DISTANCE_METERS) { status = "❌ Fora do Raio"; isFlagged = true; }
      } else { status = "⚠️ Obra sem GPS definido"; }
    }

    // 🚀 NEW: Save Photo to Drive if provided
    let fotoUrl = "";
    if (data.fotoBase64 && data.fotoBase64.includes("base64,")) {
      let base64Data = data.fotoBase64.split("base64,")[1];
      let blob = Utilities.newBlob(Utilities.base64Decode(base64Data), 'image/jpeg', data.nome + "_" + new Date().getTime() + ".jpg");
      let folders = DriveApp.getFoldersByName("Fotos_Assiduidade");
      let folder = folders.hasNext() ? folders.next() : DriveApp.createFolder("Fotos_Assiduidade");
      let file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      fotoUrl = file.getUrl();
    }

    let sheet = ss.getSheetByName("DB-Registos");
    // Append row matching the 12 columns format (including Foto and Registado Por)
    let timestampStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "MM/dd/yyyy HH:mm:ss");
    sheet.appendRow([
        timestampStr, 
        data.nome, 
        userEmail, 
        data.obra, 
        data.evento, 
        coords, 
        mapLink, 
        distancia, 
        status, 
        data.alocacao || "",
        fotoUrl, // Col 11: Foto
        data.nome // Col 12: Registado Por (Themselves)
    ]);
    
    if (isFlagged) { const lastRow = sheet.getLastRow(); sheet.getRange(lastRow, 1, 1, 12).setBackground("#ffe6e6"); sheet.getRange(lastRow, 9).setFontColor("#cc0000").setFontWeight("bold"); }
    
    let returnMessage = `Registo de ${data.evento} efetuado!`;
    if (isFlagged && (!lat && !lng)) returnMessage = `⚠️ Registo efetuado, mas o GPS estava desligado.`;
    else if (isFlagged) returnMessage = `⚠️ AVISO: Está a ${distancia} da obra. Registo sinalizado.`;
    else if (distancia !== "N/D" && data.obra !== "Estaleiro / Sede") returnMessage = `✅ Registo efetuado com sucesso na obra!`;

    return { success: true, message: returnMessage, isFlagged: isFlagged };
  } catch (e) { throw new Error(e.message); }
}

function getHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3; 
  const p1 = lat1 * Math.PI/180; const p2 = lat2 * Math.PI/180;
  const dp = (lat2-lat1) * Math.PI/180; const dl = (lon2-lon1) * Math.PI/180;
  const a = Math.sin(dp/2) * Math.sin(dp/2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl/2) * Math.sin(dl/2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)));
}

// =========================================================
// 20. MANUTENÇÃO DE BASE DE DADOS (AUTO-ARCHIVE)
// =========================================================
function autoArchivePonto() {
  // UPDATED: Now points to the Main ERP Spreadsheet
  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID); 
  const sheet = ss.getSheetByName("DB-Registos");
  let archiveSheet = ss.getSheetByName("DB-Registos_Arquivo");
  
  if (!archiveSheet) {
    archiveSheet = ss.insertSheet("DB-Registos_Arquivo");
    archiveSheet.appendRow(["Timestamp", "Colaborador", "Obra", "Evento", "Coordenadas", "Link Mapa", "Distancia", "Status", "Alocacao"]);
  }
  
  const lastRow = sheet.getLastRow();
  const maxRows = 1000;
  
  if (lastRow > maxRows) {
    const rowsToMove = lastRow - 500; 
    const dataToMove = sheet.getRange(2, 1, rowsToMove, sheet.getLastColumn()).getValues();
    
    archiveSheet.getRange(archiveSheet.getLastRow() + 1, 1, dataToMove.length, dataToMove[0].length).setValues(dataToMove);
    
    sheet.deleteRows(2, rowsToMove);
    console.log(`Archived ${rowsToMove} registos de ponto.`);
  }
}

// =========================================================
// RECURSOS HUMANOS (SISO & COMPLIANCE)
// =========================================================
const HR_DRIVE_FOLDER_ID = "YOUR_HR_ROOT_FOLDER_ID"; // Replace with your Drive Folder ID holding Employee files

function getHRDashboardData() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const obrasSheet = ss.getSheetByName("DB-Obras");
    let sisoTasks = [];
    
    if(obrasSheet && obrasSheet.getLastRow() > 1) {
      const obrasData = obrasSheet.getDataRange().getValues();
      for(let i = 1; i < obrasData.length; i++) {
        let obraId = String(obrasData[i][5]).trim(); // Col F
        if (!obraId) continue;
        
        let cliente = obrasData[i][2]; // Col C
        let projeto = obrasData[i][3]; // Col D
        let equipa = String(obrasData[i][11] || obrasData[i][10] || "").trim(); // Col L/K
        let estado = String(obrasData[i][19]).trim(); // Col T
        
        if (estado === "Terminada" || estado === "Concluída" || estado === "Cancelada") continue;

        let docsEmpresa = obrasData[i][22]; // Col W
        let docsEquipa = obrasData[i][23];  // Col X

        // Regra 1: Pendente Empresa
        if (!docsEmpresa) {
            sisoTasks.push({
                rowIdx: i + 1, obraId: obraId, projeto: projeto, cliente: cliente, fase: "Pend. Empresa"
            });
        } 
        // Regra 2: Pendente Equipa
        else if (!docsEquipa && equipa !== "" && equipa !== "-") {
            sisoTasks.push({
                rowIdx: i + 1, obraId: obraId, projeto: projeto, cliente: cliente, fase: "Pend. Equipa"
            });
        }
      }
    }

    const docSheet = ss.getSheetByName("DB-Documentos_RH");
    let expiringDocs = [];
    
    if(docSheet && docSheet.getLastRow() > 1) {
      const docData = docSheet.getDataRange().getValues();
      const today = new Date();
      for(let i = 1; i < docData.length; i++) {
        let validade = new Date(docData[i][3]);
        if(!isNaN(validade.getTime())) {
          let daysLeft = Math.ceil((validade.getTime() - today.getTime()) / (1000 * 3600 * 24));
          let status = "Válido";
          if (daysLeft < 0) status = "Expirado"; else if (daysLeft <= 30) status = "A Expirar";
          if(status !== "Válido") expiringDocs.push({ colaborador: docData[i][1], documento: docData[i][2], data: Utilities.formatDate(validade, "Europe/Lisbon", "dd/MM/yyyy"), dias: daysLeft, estado: status, link: docData[i][4] });
        }
      }
    }

    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    let colaboradores = [];
    let upcomingBirthdays = [];
    
    if(colabSheet && colabSheet.getLastRow() > 1) {
      const colabData = colabSheet.getDataRange().getValues();
      const today = new Date();
      today.setHours(0,0,0,0);

      for(let i = 1; i < colabData.length; i++) {
        if(colabData[i][1]) {
           let dataNasc = colabData[i][7]; // Col H
           let aniversarioStr = "";
           
           if (dataNasc && dataNasc instanceof Date) {
               aniversarioStr = Utilities.formatDate(dataNasc, "Europe/Lisbon", "yyyy-MM-dd");
               let bMonth = dataNasc.getMonth();
               let bDate = dataNasc.getDate();
               let bdayThisYear = new Date(today.getFullYear(), bMonth, bDate);
               let diffTime = bdayThisYear - today;
               let diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
               
               if (diffDays < 0) {
                   bdayThisYear = new Date(today.getFullYear() + 1, bMonth, bDate);
                   diffTime = bdayThisYear - today;
                   diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
               }
               
               if (diffDays <= 15) {
                   upcomingBirthdays.push({ nome: colabData[i][1], dataFmt: Utilities.formatDate(dataNasc, "Europe/Lisbon", "dd/MM"), dias: diffDays });
               }
           }
           
           colaboradores.push({ id: colabData[i][0], nome: colabData[i][1], cargo: colabData[i][2], pin: colabData[i][3], email: colabData[i][4], telefone: colabData[i][6] || "", aniversario: aniversarioStr });
        }
      }
      upcomingBirthdays.sort((a, b) => a.dias - b.dias);
    }
    
    // Load DB-Cargos (Column B) for the Cargo dropdown
    let cargos = [];
    try {
      let cargosSheet = ss.getSheetByName("DB-Cargos");
      if ((!cargosSheet || cargosSheet.getLastRow() < 2) && typeof ASSIDUIDADE_DB_ID !== 'undefined' && ASSIDUIDADE_DB_ID) {
        try {
          cargosSheet = SpreadsheetApp.openById(ASSIDUIDADE_DB_ID).getSheetByName("DB-Cargos");
        } catch (eAssid) {}
      }
      if (cargosSheet && cargosSheet.getLastRow() > 1) {
        const cargosData = cargosSheet.getDataRange().getValues();
        const seenCargos = new Set();
        for (let i = 1; i < cargosData.length; i++) {
          let nomeCargo = String(cargosData[i][1] || "").trim(); // Column B
          if (nomeCargo && !seenCargos.has(nomeCargo.toLowerCase())) {
            seenCargos.add(nomeCargo.toLowerCase());
            cargos.push(nomeCargo);
          }
        }
      }
    } catch (eCargos) {
      console.warn("Aviso ao ler DB-Cargos:", eCargos);
    }

    return { success: true, sisoTasks: sisoTasks, expiringDocs: expiringDocs, colaboradores: colaboradores.sort((a,b) => a.nome.localeCompare(b.nome)), birthdays: upcomingBirthdays, cargos: cargos };
  } catch(e) { 
    return { success: false, message: e.message }; 
  }
}

function resolveSISOTask(rowIdx, fase) {
  try {
    const db = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const obrasSheet = db.getSheetByName("DB-Obras");
    if (!obrasSheet) throw new Error("Aba DB-Obras não encontrada.");

    const todayStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy");

    if (fase === "Pend. Empresa") {
        obrasSheet.getRange(rowIdx, 23).setValue("Enviado - " + todayStr); // Col W
    } else if (fase === "Pend. Equipa") {
        obrasSheet.getRange(rowIdx, 24).setValue("Enviado - " + todayStr); // Col X
    }
    return { success: true, message: `Documentação para ${fase} registada como enviada!` };
  } catch (e) { return { success: false, message: e.message }; }
}

// CRON JOB: Set this to run Daily at 08:00 AM!
function cronCheckHRExpiries() {
  const data = getHRDashboardData();
  if (data.success && data.expiringDocs.length > 0) {
    let emailBody = "Aviso do Sistema ERP:\nOs seguintes documentos estão expirados ou a expirar em breve:\n\n";
    data.expiringDocs.forEach(d => {
      emailBody += `- ${d.colaborador}: ${d.documento} (Expira: ${d.data} | Status: ${d.estado})\n`;
    });
    emailBody += "\nPor favor, atualize o portal de Recursos Humanos.";
    
    MailApp.sendEmail("hr@concretecare.pt", "⚠️ ALERTAS RH: Documentos a Expirar", emailBody);
  }
}

// =========================================================
// SINCROMIZAÇÃO ÚNICA: DRIVE DE RH -> DB-COLABORADORES
// =========================================================

function runOneTimeDriveSync() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID); 
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    if (!colabSheet) throw new Error("Aba DB-Colaboradores não encontrada.");

    // Escreve o cabeçalho na Coluna F
    colabSheet.getRange("F1").setValue("Link Pasta Drive");

    const data = colabSheet.getDataRange().getValues();
    
    // HARDCODED THE ID HERE TO GUARANTEE IT WORKS
    const exactFolderId = "1xffmpyG6sfl5lxJYDdaYGxWH4zumUsYp"; 
    const rootFolder = DriveApp.getFolderById(exactFolderId);
    
    const employeeFolders = rootFolder.getFolders();

    // Mapear todas as pastas do Drive
    let driveFoldersMap = [];
    while (employeeFolders.hasNext()) {
      let folder = employeeFolders.next();
      let name = folder.getName().toLowerCase();
      let cleanName = name.replace(/^\d+\s*-\s*/, '').trim();
      driveFoldersMap.push({ cleanName: cleanName, folder: folder });
    }

    let matchCount = 0;

    // Percorrer a base de dados
    for (let i = 1; i < data.length; i++) {
      let dbName = String(data[i][1]).trim().toLowerCase(); 
      if (!dbName) continue;

      let matchedDriveItem = driveFoldersMap.find(d => d.cleanName.includes(dbName) || dbName.includes(d.cleanName));

      if (matchedDriveItem) {
        let empFolder = matchedDriveItem.folder;
        let targetUrl = empFolder.getUrl(); 

        let subFolders = empFolder.getFolders();
        while (subFolders.hasNext()) {
          let sub = subFolders.next();
          if (sub.getName().toLowerCase().includes("documentação obra")) {
            targetUrl = sub.getUrl(); 
            break; 
          }
        }

        // Escrever o Link na Coluna F
        colabSheet.getRange(i + 1, 6).setValue(targetUrl);
        matchCount++;
      }
    }

    console.log(`Sincronização concluída! Foram atualizados ${matchCount} colaboradores.`);
  } catch (err) {
    console.log("ERRO CRÍTICO: " + err.message);
  }
}

// =========================================================
// CRIAR OU EDITAR COLABORADOR (DB + DRIVE AUTO-FOLDERS)
// =========================================================
function saveEmployee(payload) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    const data = colabSheet.getDataRange().getValues();

    // 1. UPDATE EXISTING EMPLOYEE
    if (payload.id) {
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]) === String(payload.id)) {
          // Update Nome, Cargo, PIN, Email (Columns B to E)
          colabSheet.getRange(i + 1, 2, 1, 4).setValues([[payload.nome, payload.cargo, payload.pin || "", payload.email || ""]]);
          return { success: true, message: "Colaborador atualizado com sucesso." };
        }
      }
      return { success: false, message: "Colaborador não encontrado para edição." };
    } 
    
    // 2. CREATE NEW EMPLOYEE & DRIVE FOLDERS
    else {
      let maxNumber = 0;
      for (let i = 1; i < data.length; i++) {
        let currentId = parseInt(data[i][0]); 
        if (!isNaN(currentId) && currentId > maxNumber) {
          maxNumber = currentId;
        }
      }
      let newEmpNumber = maxNumber + 1; // Next available number
      let prefix = newEmpNumber < 10 ? "0" + newEmpNumber : String(newEmpNumber);
      
      // Create the Folders in Google Drive
      const rootFolder = DriveApp.getFolderById("1xffmpyG6sfl5lxJYDdaYGxWH4zumUsYp"); 
      const mainFolderName = `${prefix} - ${payload.nome}`;
      const mainFolder = rootFolder.createFolder(mainFolderName);
      
      const subFolderName = `Documentação Obra Concretecare - ${payload.nome}`;
      const subFolder = mainFolder.createFolder(subFolderName);
      const subFolderUrl = subFolder.getUrl();

      // Save to Database
      colabSheet.appendRow([
        newEmpNumber,       // Col A: ID
        payload.nome,       // Col B: Nome
        payload.cargo,      // Col C: Cargo
        payload.pin || "",  // Col D: PIN
        payload.email || "",// Col E: Email
        subFolderUrl        // Col F: Link Pasta Drive
      ]);

      return { success: true, message: "Novo colaborador e pasta Drive criados com sucesso!" };
    }
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// =========================================================
// 21. PEDIDOS DE AUSÊNCIA / FÉRIAS
// =========================================================

function saveAusenciaRequest(payload) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    let sheet = ss.getSheetByName("DB-Ausencias");
    
    // Safety check in case the tab doesn't exist yet
    if (!sheet) {
      sheet = ss.insertSheet("DB-Ausencias");
      sheet.appendRow(["ID Pedido", "Timestamp", "Colaborador", "Data da Ausência", "Motivo", "Notas / Detalhes", "Estado Coordenação", "Estado HR", "Link Justificação (Foto)", "Decisão Final (Vencimento)"]);
    }

    const idPedido = "AUS-" + new Date().getTime();
    const timestamp = new Date();

    sheet.appendRow([
      idPedido,
      timestamp,
      payload.colaborador,
      payload.dataAusencia,
      payload.motivo,
      payload.notas || "",
      "Pendente", // Estado Coordenação
      "Pendente", // Estado HR
      "",         // Link Foto
      ""          // Decisão Final
    ]);

    // Send Alert to HR
    const emailBody = `Novo pedido de ausência submetido na App / ERP:\n\n` +
                      `Colaborador: ${payload.colaborador}\n` +
                      `Data Pedida: ${payload.dataAusencia}\n` +
                      `Motivo: ${payload.motivo}\n` +
                      `Notas: ${payload.notas || '-'}\n\n` +
                      `Por favor, aceda ao painel de Recursos Humanos no ERP para Notificar o Coordenador e aprovar/rejeitar este pedido.`;
                      
    try {
      MailApp.sendEmail("hr@concretecare.pt", "⚠️ NOVO PEDIDO DE AUSÊNCIA: " + payload.colaborador, emailBody);
    } catch(e) {
      console.log("Aviso: Erro ao enviar email: " + e.message);
    }

    return { success: true };
  } catch (err) {
    return { success: false, message: err.message };
  }
}

// =========================================================
// 22. HR DASHBOARD: GESTÃO DE AUSÊNCIAS
// =========================================================

function getAusenciasData() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB-Ausencias");
    if(!sheet) return { success: true, data: [] };

    const data = sheet.getDataRange().getValues();
    let requests = [];

    // Loop backwards to show newest first
    for(let i = data.length - 1; i >= 1; i--) {
      let reqDate = new Date(data[i][1]); // Timestamp
      
      requests.push({
        id: data[i][0],
        timestamp: !isNaN(reqDate) ? Utilities.formatDate(reqDate, "Europe/Lisbon", "dd/MM HH:mm") : "-",
        colaborador: data[i][2],
        dataAusencia: data[i][3],
        motivo: data[i][4],
        notas: data[i][5],
        estadoCoord: data[i][6],
        estadoHR: data[i][7],
        fotoUrl: data[i][8],
        decisao: data[i][9]
      });
    }
    return { success: true, data: requests };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function updateAusenciaHR(idPedido, acao) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB-Ausencias");
    const data = sheet.getDataRange().getValues();
    
    let rowIndex = -1;
    let colaborador = "";
    let dataAusencia = "";

    for(let i = 1; i < data.length; i++) {
      if(data[i][0] === idPedido) {
        rowIndex = i + 1;
        colaborador = data[i][2];
        dataAusencia = data[i][3];
        break;
      }
    }
    
    if(rowIndex === -1) throw new Error("Pedido não encontrado.");

    if(acao === "Notificar Coord") {
      // Find the employee's current worksite to notify the right coordinator
      const obrasData = ss.getSheetByName("DB-Obras").getDataRange().getValues();
      let encarregadoStr = "Desconhecido";
      let obraStr = "Nenhuma atribuída";
      
      for(let j=1; j<obrasData.length; j++) {
        if(obrasData[j][19] !== "Concluída" && (obrasData[j][12] === colaborador || obrasData[j][13] === colaborador)) {
          obraStr = obrasData[j][3];
          encarregadoStr = obrasData[j][12];
          break;
        }
      }

      // 🚀 THE FIX: Find the Encarregado's actual email instead of hardcoding "direcao"
      let destEmail = "direcao@concretecare.pt"; // Fallback if no encarregado is found
      if (encarregadoStr !== "Desconhecido") {
         const colabData = ss.getSheetByName("DB-Colaboradores").getDataRange().getValues();
         for (let k = 1; k < colabData.length; k++) {
            if (String(colabData[k][1]).trim() === encarregadoStr) {
               if (colabData[k][4]) destEmail = String(colabData[k][4]).trim();
               break;
            }
         }
      }
      
      let body = `⚠️ AVISO DE AUSÊNCIA NA SUA OBRA:\n\nColaborador: ${colaborador}\nObra Atual: ${obraStr}\nData Pedida: ${dataAusencia}\n\nPor favor, reorganize os trabalhos para este dia. O departamento de RH irá prosseguir com a aprovação.`;
      MailApp.sendEmail(destEmail, `AVISO DE AUSÊNCIA: ${colaborador}`, body); 
      
      sheet.getRange(rowIndex, 7).setValue("Notificado"); 
      
    } else if (acao === "Aprovar") {
      sheet.getRange(rowIndex, 8).setValue("Aprovado");
    } else if (acao === "Rejeitar") {
      sheet.getRange(rowIndex, 8).setValue("Rejeitado");
      sheet.getRange(rowIndex, 10).setValue("Cancelado");
    } else if (acao === "Justificada") {
      sheet.getRange(rowIndex, 10).setValue("Falta Justificada");
    } else if (acao === "Descontar") {
      sheet.getRange(rowIndex, 10).setValue("Descontar Dia");
    }

    return { success: true };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// =========================================================
// 23. HR DASHBOARD: RESUMO DE ASSIDUIDADE (KPIs)
// =========================================================

function getHRAttendanceSummary() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    
    // 1. Get total active employees
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    let totalColabs = [];
    if(colabSheet) {
      const cData = colabSheet.getDataRange().getValues();
      for(let i=1; i<cData.length; i++) {
        if(cData[i][1]) totalColabs.push(String(cData[i][1]).trim());
      }
    }

    // 2. Get today's registers
    const regSheet = ss.getSheetByName("DB-Registos");
    let presentes = new Set();
    let alertasGps = [];
    
    const today = new Date();
    const todayStr = Utilities.formatDate(today, "Europe/Lisbon", "yyyyMMdd");
    
    if(regSheet) {
      const rData = regSheet.getDataRange().getValues();
      
      // Loop from the bottom up to get the most recent actions faster
      for(let i=rData.length - 1; i>=1; i--) {
        let rDate = new Date(rData[i][0]);
        if(isNaN(rDate.getTime())) continue;
        
        let rowDateStr = Utilities.formatDate(rDate, "Europe/Lisbon", "yyyyMMdd");
        
        // Only look at today's records
        if(rowDateStr === todayStr) {
          let nome = String(rData[i][1]).trim();
          let evento = String(rData[i][4]).trim();
          let status = String(rData[i][8]).trim(); // Column I: Status (e.g., ❌ Fora do Raio)
          
          if(evento === "Entrada") {
            presentes.add(nome);
          }
          
          if(status.includes("❌") || status.includes("⚠️")) {
            // Avoid duplicate alerts for the same person
            if(!alertasGps.some(a => a.nome === nome && a.status === status)) {
               alertasGps.push({ nome: nome, status: status });
            }
          }
        }
      }
    }
    
    // Who hasn't clocked in today?
    let ausentes = totalColabs.filter(c => !presentes.has(c));
    
    return {
      success: true,
      total: totalColabs.length,
      presentes: Array.from(presentes),
      ausentes: ausentes,
      alertasGps: alertasGps
    };

  } catch(e) {
    return { success: false, message: e.message };
  }
}

// =========================================================
// 30. "THE ENFORCER" - AUTOMATED ATTENDANCE ESCALATION
// =========================================================

function cronCheckMorningAttendance() {
  const today = new Date();
  // Do not run on weekends (0 = Sunday, 6 = Saturday)
  if (today.getDay() === 0 || today.getDay() === 6) return;

  const summary = getHRAttendanceSummary(); 
  if (!summary.success || summary.ausentes.length === 0) return;

  const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  const colabData = ss.getSheetByName("DB-Colaboradores").getDataRange().getValues();
  const obrasData = ss.getSheetByName("DB-Obras").getDataRange().getValues();

  let hrEmails = getEmailsByRole("rh");

  summary.ausentes.forEach(nomeAusente => {
    let empEmail = "";
    let empRole = "";
    
    // 1. Find the missing employee's email and role
    for (let i = 1; i < colabData.length; i++) {
      if (String(colabData[i][1]).trim() === nomeAusente) {
         empRole = String(colabData[i][2]).toLowerCase().trim();
         empEmail = String(colabData[i][4]).trim();
         break;
      }
    }

    // 🚀 THE FIX: Skip Admins, HR, and Directors (They don't need to clock in)
    if (empRole.includes("admin") || empRole.includes("dire") || empRole.includes("rh") || empRole.includes("office")) {
        return; 
    }

    // 2. Email the Employee directly (The Warning)
    if (empEmail) {
      let subject = "⚠️ AVISO: Registo de Ponto em Falta";
      let body = `Olá ${nomeAusente},\n\nAinda não registaste a tua Entrada no sistema hoje.\n\nEstá tudo bem? Vais chegar atrasado ou faltar?\nSe já estás na obra, acede à App de Terreno imediatamente e regista a tua entrada.\n\n${WEB_APP_URL}`;
      
      MailApp.sendEmail(empEmail, subject, body);
      createNotification(empEmail, "Ponto em Falta", "Ainda não registaste a entrada hoje. Por favor, regulariza a situação.", "assiduidade");
    }

    // 3. ESCALATION: If it's a field worker, alert their Encarregado and HR
    if (empRole.includes("oficial") || empRole.includes("ajudante")) {
       let encarregadoNome = "";
       let obraName = "";
       
       for (let j = 1; j < obrasData.length; j++) {
          if (obrasData[j][19] !== "Concluída" && obrasData[j][19] !== "Terminada") {
             if (String(obrasData[j][13]).trim() === nomeAusente) { 
                encarregadoNome = String(obrasData[j][12]).trim(); 
                obraName = String(obrasData[j][3]).trim();
                break;
             }
          }
       }

       if (encarregadoNome) {
          let encEmail = "";
          for (let i = 1; i < colabData.length; i++) {
             if (String(colabData[i][1]).trim() === encarregadoNome) {
                encEmail = String(colabData[i][4]).trim();
                break;
             }
          }

          let recipients = [...hrEmails];
          if (encEmail) recipients.push(encEmail);
          
          if (recipients.length > 0) {
             let escSubject = `🚨 ESCALADA: ${nomeAusente} não picou o ponto!`;
             let escBody = `Aviso ao Encarregado e RH:\n\nO colaborador ${nomeAusente} (alocado à obra: ${obraName}) ainda não registou a entrada hoje.\n\nPor favor, verifiquem se ele está no local ou tentem contactá-lo.`;
             MailApp.sendEmail(recipients.join(","), escSubject, escBody);
          }
       } else {
          if (hrEmails.length > 0) {
             MailApp.sendEmail(hrEmails.join(","), `🚨 ESCALADA: ${nomeAusente} sem ponto`, `O colaborador ${nomeAusente} não picou o ponto e não está alocado ativamente a nenhuma obra com um encarregado definido.`);
          }
       }
    }
  });
}

function registarPontoKioskCamera(nomeColab, obra, fotoBase64, encarregado, evento, lat, lng) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    
    // 1. Find the Colaborador's Email from DB-Colaboradores
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    let emailColab = "N/A";
    if (colabSheet) {
      const colabData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < colabData.length; i++) {
        if (String(colabData[i][1]).trim() === nomeColab) {
          emailColab = String(colabData[i][4]).trim(); // Email is in Column E (index 4)
          break;
        }
      }
    }

    // 2. Process and Save the Photo to Google Drive
    let fotoUrl = "Sem Foto";
    if (fotoBase64 && fotoBase64.includes("base64,")) {
      let base64Data = fotoBase64.split("base64,")[1];
      let blob = Utilities.newBlob(Utilities.base64Decode(base64Data), 'image/jpeg', nomeColab + "_" + new Date().getTime() + ".jpg");
      
      let folders = DriveApp.getFoldersByName("Fotos_Kiosk");
      let folder = folders.hasNext() ? folders.next() : DriveApp.createFolder("Fotos_Kiosk");
      
      let file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      fotoUrl = file.getUrl();
    }

    // 3. Calculate GPS Distance
    let targetCoordsStr = (obra === "Estaleiro / Sede") ? SEDE_COORDS : "";
    if (!targetCoordsStr) {
      const obrasSheet = ss.getSheetByName("DB-Obras");
      const obrasData = obrasSheet.getDataRange().getValues();
      const matchedObra = obrasData.find(r => (String(r[5]).trim() + " - " + String(r[3]).trim()) === obra);
      if (matchedObra && matchedObra[20]) targetCoordsStr = String(matchedObra[20]).trim(); // Col 21: GPS Obra
    }
    
    let distancia = "N/D"; let status = "✅ Válido"; let isFlagged = false; let mapLink = ""; let coords = "";
    const numLat = Number(lat); const numLng = Number(lng);

    if (!numLat && !numLng) { 
        status = "⚠️ Sem Sinal GPS"; isFlagged = true; distancia = "Desconhecida"; mapLink = "Sem Localização"; coords = "0, 0"; 
    } else {
      mapLink = "https://maps.google.com/maps?q=" + numLat + "," + numLng; coords = numLat + ", " + numLng;
      if (obra === "Estaleiro / Sede") {
        status = "✅ Remoto / Sede"; 
        const parts = targetCoordsStr.split(","); 
        const distMeters = getHaversineDistance(numLat, numLng, parseFloat(parts[0]), parseFloat(parts[1])); 
        distancia = distMeters > 1000 ? (distMeters / 1000).toFixed(1) + " km" : distMeters + " m"; 
        isFlagged = false; 
      } else if (targetCoordsStr.includes(",")) {
        const parts = targetCoordsStr.split(","); 
        const distMeters = getHaversineDistance(numLat, numLng, parseFloat(parts[0]), parseFloat(parts[1])); 
        distancia = distMeters > 1000 ? (distMeters / 1000).toFixed(1) + " km" : distMeters + " m";
        if (distMeters > MAX_DISTANCE_METERS) { status = "❌ Fora do Raio"; isFlagged = true; }
      } else { status = "⚠️ Obra sem GPS definido"; }
    }

    // 4. Append to DB-Registos
    const regSheet = ss.getSheetByName("DB-Registos");
    let timestamp = Utilities.formatDate(new Date(), "Europe/Lisbon", "MM/dd/yyyy HH:mm:ss");

    regSheet.appendRow([
      timestamp,             // 1. Data/Hora
      nomeColab,             // 2. Colaborador
      emailColab,            // 3. Email
      obra,                  // 4. Obra
      evento,                // 5. Evento (e.g., "Entrada")
      coords,                // 6. Coordenadas
      mapLink,               // 7. Link Mapa
      distancia,             // 8. Distância
      status,                // 9. Status
      "",                    // 10. Alocação Diária
      fotoUrl,               // 11. Foto Validação
      encarregado            // 12. Registado Por
    ]);

    if (isFlagged) { 
        const lastRow = regSheet.getLastRow(); 
        regSheet.getRange(lastRow, 1, 1, 12).setBackground("#ffe6e6"); 
        regSheet.getRange(lastRow, 9).setFontColor("#cc0000").setFontWeight("bold"); 
    }

    let returnMessage = `Entrada registada com sucesso para ${nomeColab}!`;
    if (isFlagged && (!numLat && !numLng)) returnMessage = `⚠️ Entrada registada para ${nomeColab}, mas o GPS estava desligado.`;
    else if (isFlagged) returnMessage = `⚠️ AVISO: ${nomeColab} está a ${distancia} da obra. Registo sinalizado.`;

    return { success: true, message: returnMessage };
  } catch (e) {
    return { success: false, message: e.message };
  }
}