
// =========================================================
// 2. FETCH DATA FOR DROPDOWNS (GUIA TRANSPORTE)
// =========================================================
function getInventoryDropdowns() {
  let pendingGuias = [];
  const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
  
  // 🚀 1. Always fetch Guias live (because they change constantly)
  try {
    const movSheet = ss.getSheetByName("DB-Movements");
    if (movSheet && movSheet.getLastRow() > 1) {
      const movData = movSheet.getDataRange().getValues();
      let guiasMap = new Map();
      
      for(let i=1; i<movData.length; i++) {
        if(movData[i][12] === "Em Trânsito") { 
          let gId = movData[i][11]; 
          let itemObj = { id: movData[i][3], name: movData[i][4], qty: movData[i][5] };
          
          if(!guiasMap.has(gId)) {
            guiasMap.set(gId, { 
              id: gId, origem: movData[i][1], destino: movData[i][2], 
              data: Utilities.formatDate(new Date(movData[i][0]), "Europe/Lisbon", "dd/MM HH:mm"),
              pdfUrl: movData[i][13], items: [itemObj]
            });
          } else {
            guiasMap.get(gId).items.push(itemObj);
          }
        }
      }
      pendingGuias = Array.from(guiasMap.values());
    }
  } catch (e) {}

  // 🚀 2. Check Cache for Static Lists (Locations, Items, Employees)
  const cache = CacheService.getScriptCache();
  const cached = cache.get("inventory_static_lists");
  
  if (cached) {
      let result = JSON.parse(cached);
      result.pendingGuias = pendingGuias; // Inject live guias into cached static lists
      return result;
  }

  // 🚀 3. If Cache misses, fetch static lists from DB
  const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID); 
  let locList = [];
  let itemList = [];
  let encarregados = [];
  let oficiais = [];
  let admins = [];
  let fornecedores = [];
  let coordenadores = []; 
  let chefesArmazem = []; 

  try {
    const locSheet = ss.getSheetByName("DB-Locations");
    if (locSheet && locSheet.getLastRow() > 1) {
      const locData = locSheet.getDataRange().getValues();
      for (let i = 1; i < locData.length; i++) {
        if (locData[i][2] && String(locData[i][3]).trim() !== "Closed") {
          locList.push(String(locData[i][2]).trim());
        }
      }
    }

    const obrasSheet = erpSs.getSheetByName("DB-Obras");
    if (obrasSheet && obrasSheet.getLastRow() > 1) {
      const oData = obrasSheet.getDataRange().getValues();
      for (let i = 1; i < oData.length; i++) {
        let projeto = String(oData[i][3]).trim(); 
        let estado = String(oData[i][19]).trim(); 
        if (projeto && estado !== "Concluída" && estado !== "Terminada") {
          if (!locList.includes(projeto)) locList.push(projeto);
        }
      }
    }

    const masterSheet = SpreadsheetApp.openById(TABLA_PRECIOS_ID).getSheetByName("DB_Master_Resources");
    if (masterSheet && masterSheet.getLastRow() > 1) {
      const masterData = masterSheet.getDataRange().getValues();
      for (let i = 1; i < masterData.length; i++) {
        const id = String(masterData[i][0]).trim();
        if (id.startsWith("P-") || id.startsWith("F-")) {
          itemList.push({ id: id, name: String(masterData[i][2]).trim() });
        }
      }
    }

    const colabSheet = erpSs.getSheetByName("DB-Colaboradores");
    if (colabSheet && colabSheet.getLastRow() > 1) {
      const colabData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < colabData.length; i++) {
        const nome = String(colabData[i][1]).trim(); 
        const cat = String(colabData[i][2]).toLowerCase().trim(); 
        
        if (nome && nome.toLowerCase() !== "nome" && nome.toLowerCase() !== "nome completo") {
          if (cat.includes("encarregado")) encarregados.push(nome);
          else if (cat.includes("admin") || cat.includes("dire")) admins.push(nome);
          else if (cat.includes("coordenador") || cat.includes("gestor")) coordenadores.push(nome); 
          else if (cat.includes("chefe") || cat.includes("armazém") || cat.includes("logística")) chefesArmazem.push(nome);
          else oficiais.push(nome); 
        }
      }
    }

    const fornSheet = erpSs.getSheetByName("DB-Fornecedores");
    if (fornSheet && fornSheet.getLastRow() > 1) {
      const fornData = fornSheet.getDataRange().getValues();
      for (let i = 1; i < fornData.length; i++) {
        let nome = String(fornData[i][1]).trim(); 
        if (nome && nome.toLowerCase() !== "nome") fornecedores.push(nome);
      }
    }
  } catch (e) { console.error("Error building static lists: " + e.message); }

  const staticResult = { 
    locations: locList, items: itemList,
    encarregados: encarregados.sort(), oficiais: oficiais.sort(),
    admins: admins.sort(), fornecedores: fornecedores.sort(),
    coordenadores: coordenadores.sort(), chefesArmazem: chefesArmazem.sort() 
  };

  // 🚀 Save Static Lists to Cache for 6 hours
  try { cache.put("inventory_static_lists", JSON.stringify(staticResult), 21600); } catch(e){}

  staticResult.pendingGuias = pendingGuias;
  return staticResult;
}

// --- HELPER TO GET LEGAL DATA FROM DB-LOCATIONS ---
function getLegalData(locName, locData) {
  let result = { entidade: "CONCRETECARE LDA", nif: "518 494 071", hq: "Rua Terceira Idade 155 Arm 2, 2645-260 Alcabideche", local: locName };
  
  if (locName === "📥 Initial Stock" || locName === "🛒 Purchase") {
    return { entidade: "Fornecedor Externo / Stock Inicial", nif: "N/A", hq: "N/A", local: locName };
  }

  for (let i = 1; i < locData.length; i++) {
    if (String(locData[i][2]).trim() === locName) {
      if (locData[i][4]) result.entidade = locData[i][4]; // Col E
      if (locData[i][5]) result.nif = locData[i][5];      // Col F
      if (locData[i][6]) result.hq = locData[i][6];       // Col G
      if (locData[i][7]) result.local = locData[i][7];    // Col H
      break;
    }
  }
  return result;
}

// =========================================================
// 3. STEP 1: DISPATCH (EMITIR GUIA)
// =========================================================
function processDispatch(payload) {
  try {
    const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const movSheet = ss.getSheetByName("DB-Movements");
    const locSheet = ss.getSheetByName("DB-Locations");
    const timestamp = new Date();
    const guiaId = "GT-" + Utilities.formatDate(timestamp, "Europe/Lisbon", "yyyyMMdd-HHmmss");
    const logoBase64 = getLogoBase64();

    const locData = locSheet.getDataRange().getValues();
    const oData = getLegalData(payload.origem, locData);
    const dData = getLegalData(payload.destino, locData);

    let signatureHtml = "";
    if (payload.driverSignature && payload.driverSignature.includes("base64,")) {
      const decodedSig = Utilities.base64Decode(payload.driverSignature.split(',')[1]);
      const driverBlob = Utilities.newBlob(decodedSig, 'image/png', `DriverSig_${guiaId}.png`);
      DriveApp.getFolderById(SIGNATURE_FOLDER_ID).createFile(driverBlob); 
      signatureHtml = `<div style="margin-top: 20px;"><p style="margin: 0 0 5px 0;"><strong>Assinatura do Transportador:</strong></p><img src="${payload.driverSignature}" style="max-height: 80px;"></div>`;
    }

    let itemsHtml = payload.items.map(i => `<tr><td style="padding: 8px; border: 1px solid #ddd;">${i.id}</td><td style="padding: 8px; border: 1px solid #ddd;">${i.name}</td><td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${i.qty}</td></tr>`).join("");
    
    let pdfHtml = `
      <div style="font-family: Arial, sans-serif; padding: 20px; color: #333; font-size: 12px;">
        <table style="width: 100%; border-bottom: 2px solid #0056b3; padding-bottom: 10px; margin-bottom: 15px;">
          <tr>
            <td style="width: 50%; vertical-align: top;">
              ${logoBase64 ? `<img src="${logoBase64}" style="max-width: 180px;">` : `<h2>CONCRETECARE</h2>`}
            </td>
            <td style="width: 50%; vertical-align: top; text-align: right; color: #555; line-height: 1.4;">
              <strong style="font-size: 14px; color: #333;">CONCRETECARE LDA</strong><br>
              NIF: 518 494 071<br>
              Rua Terceira Idade 155 Arm 2<br>
              2645-260 Alcabideche - Portugal<br>
            </td>
          </tr>
        </table>

        <h2 style="color: #0056b3; margin-bottom: 5px; text-transform: uppercase;">Guia de Transporte</h2>
        <table style="width: 100%; margin-bottom: 15px;">
          <tr>
            <td><strong>Documento:</strong> ${guiaId}</td>
            <td style="text-align: right;"><strong>Início de Transporte:</strong> ${Utilities.formatDate(timestamp, "Europe/Lisbon", "dd/MM/yyyy HH:mm")}</td>
          </tr>
        </table>
        
        <table style="width: 100%; margin-bottom: 20px; border-collapse: collapse;">
          <tr>
            <td style="width: 50%; padding: 10px; border: 1px solid #ccc; vertical-align: top; background: #f9f9f9;">
              <h4 style="margin: 0 0 8px 0; color: #0056b3;">REMETENTE / LOCAL DE CARGA</h4>
              <p style="margin: 2px 0;"><strong>Entidade:</strong> ${oData.entidade}</p>
              <p style="margin: 2px 0;"><strong>NIF:</strong> ${oData.nif}</p>
              <p style="margin: 2px 0;"><strong>Sede:</strong> ${oData.hq}</p>
              <p style="margin: 2px 0;"><strong>Local de Carga:</strong> ${oData.local}</p>
              <p style="margin: 6px 0 2px 0; border-top: 1px dotted #ccc; padding-top: 6px;"><strong>Expedido por:</strong> ${payload.entreguePor}</p>
            </td>
            <td style="width: 50%; padding: 10px; border: 1px solid #ccc; vertical-align: top; background: #f9f9f9;">
              <h4 style="margin: 0 0 8px 0; color: #0056b3;">DESTINATÁRIO / LOCAL DE DESCARGA</h4>
              <p style="margin: 2px 0;"><strong>Entidade:</strong> ${dData.entidade}</p>
              <p style="margin: 2px 0;"><strong>NIF:</strong> ${dData.nif}</p>
              <p style="margin: 2px 0;"><strong>Sede:</strong> ${dData.hq}</p>
              <p style="margin: 2px 0;"><strong>Local de Descarga:</strong> ${dData.local}</p>
            </td>
          </tr>
        </table>

        <p style="margin: 0 0 10px 0;"><strong>Transportado por:</strong> ${payload.transportadoPor}</p>

        <table style="width: 100%; border-collapse: collapse; margin-top: 5px;">
          <tr style="background-color: #0056b3; color: white; text-align: left;">
            <th style="padding: 8px; border: 1px solid #0056b3;">Código</th>
            <th style="padding: 8px; border: 1px solid #0056b3;">Descrição dos Bens</th>
            <th style="padding: 8px; border: 1px solid #0056b3; text-align: center;">Qtd</th>
          </tr>
          ${itemsHtml}
        </table>
        
        ${signatureHtml}

        <p style="margin-top: 30px; font-size: 9px; color: #999; text-align: center; border-top: 1px solid #eee; padding-top: 10px;">
          Documento gerado eletronicamente ao abrigo do Regime de Bens em Circulação. O material listado encontra-se em trânsito.
        </p>
      </div>
    `;
    
    const blob = Utilities.newBlob(pdfHtml, MimeType.HTML).getAs(MimeType.PDF).setName(`${guiaId}_Trânsito.pdf`);
    const pdfUrl = DriveApp.getFolderById(GUIA_FOLDER_ID).createFile(blob).getUrl();

    let comboName = payload.entreguePor + " (Transp: " + payload.transportadoPor + ")";

    // MAGIC FIX: Automatically assume "Recebido" if it's an inventory count!
    let finalStatus = "Em Trânsito";
    if (payload.origem.includes("Initial") || payload.origem.includes("Purchase")) {
        finalStatus = "Recebido";
    }

    let rows = [];
    payload.items.forEach(item => {
      rows.push([
        timestamp, payload.origem, payload.destino, item.id, item.name, item.qty, 
        comboName, "", "", "", false, guiaId, finalStatus, pdfUrl
      ]);
    });

    if (rows.length > 0) {
      const lastRow = movSheet.getLastRow();
      movSheet.getRange(lastRow + 1, 1, rows.length, rows[0].length).setValues(rows);
      movSheet.getRange(lastRow + 1, 11, rows.length, 1).insertCheckboxes();
    }
    
    return { success: true, pdfUrl: pdfUrl, guiaId: guiaId };
  } catch (err) { return { success: false, message: err.message }; }
}

// =========================================================
// 4. STEP 2: RECEIVE (RECEBER GUIA) AND GENERATE FINAL PDF
// =========================================================
function processReceipt(payload) {
  try {
    const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const movSheet = ss.getSheetByName("DB-Movements");
    const locSheet = ss.getSheetByName("DB-Locations");
    const data = movSheet.getDataRange().getValues();
    const locData = locSheet.getDataRange().getValues();
    const timestampRec = new Date();
    const logoBase64 = getLogoBase64();
    
    let signatureUrl = "Sem Assinatura";
    if (payload.signatureBase64 && payload.signatureBase64.includes("base64,")) {
      const decodedSig = Utilities.base64Decode(payload.signatureBase64.split(',')[1]);
      const blob = Utilities.newBlob(decodedSig, 'image/png', `Assinatura_Rec_${payload.guiaId}.png`);
      signatureUrl = DriveApp.getFolderById(SIGNATURE_FOLDER_ID).createFile(blob).getUrl();
    }

    let origem = "", destino = "", expedidoPor = "", dateEmitted = "";
    let itemsHtml = "";
    let rowsUpdated = 0;

    for (let i = 1; i < data.length; i++) {
      if (data[i][11] === payload.guiaId && data[i][12] === "Em Trânsito") { 
        if(origem === "") {
          dateEmitted = Utilities.formatDate(new Date(data[i][0]), "Europe/Lisbon", "dd/MM/yyyy HH:mm");
          origem = data[i][1];
          destino = data[i][2];
          expedidoPor = data[i][6]; 
        }
        itemsHtml += `<tr><td style="padding: 8px; border: 1px solid #ddd;">${data[i][3]}</td><td style="padding: 8px; border: 1px solid #ddd;">${data[i][4]}</td><td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${data[i][5]}</td></tr>`;
        
        let rowNum = i + 1;
        movSheet.getRange(rowNum, 8).setValue(payload.recebidoPor); 
        movSheet.getRange(rowNum, 9).setValue(payload.funcaoRecebedor); 
        movSheet.getRange(rowNum, 10).setValue(signatureUrl); 
        movSheet.getRange(rowNum, 13).setValue("Recebido"); 
        rowsUpdated++;
      }
    }

    if(rowsUpdated === 0) throw new Error("A Guia não foi encontrada ou já foi recebida.");

    // Fetch Legal Data again for the final PDF
    const oData = getLegalData(origem, locData);
    const dData = getLegalData(destino, locData);

    let driverSigBase64 = "";
    const driverFiles = DriveApp.getFilesByName(`DriverSig_${payload.guiaId}.png`);
    if (driverFiles.hasNext()) {
      const dFile = driverFiles.next();
      driverSigBase64 = "data:image/png;base64," + Utilities.base64Encode(dFile.getBlob().getBytes());
    }

    let finalPdfHtml = `
      <div style="font-family: Arial, sans-serif; padding: 20px; color: #333; font-size: 12px;">
        <table style="width: 100%; border-bottom: 2px solid #0056b3; padding-bottom: 10px; margin-bottom: 15px;">
          <tr>
            <td style="width: 50%; vertical-align: top;">
              ${logoBase64 ? `<img src="${logoBase64}" style="max-width: 180px;">` : `<h2>CONCRETECARE</h2>`}
            </td>
            <td style="width: 50%; vertical-align: top; text-align: right; color: #555; line-height: 1.4;">
              <strong style="font-size: 14px; color: #333;">CONCRETECARE LDA</strong><br>
              NIF: 518 494 071<br>
              Rua Terceira Idade 155 Arm 2<br>
              2645-260 Alcabideche - Portugal<br>
            </td>
          </tr>
        </table>

        <h2 style="color: #28a745; margin-bottom: 5px; text-transform: uppercase;">Comprovativo de Receção</h2>
        <table style="width: 100%; margin-bottom: 15px;">
          <tr>
            <td><strong>Documento:</strong> ${payload.guiaId}</td>
            <td style="text-align: right;"><strong>Início de Transporte:</strong> ${dateEmitted}</td>
          </tr>
        </table>
        
        <table style="width: 100%; margin-bottom: 20px; border-collapse: collapse;">
          <tr>
            <td style="width: 50%; padding: 10px; border: 1px solid #ccc; vertical-align: top; background: #f9f9f9;">
              <h4 style="margin: 0 0 8px 0; color: #0056b3;">REMETENTE / LOCAL DE CARGA</h4>
              <p style="margin: 2px 0;"><strong>Entidade:</strong> ${oData.entidade}</p>
              <p style="margin: 2px 0;"><strong>NIF:</strong> ${oData.nif}</p>
              <p style="margin: 2px 0;"><strong>Sede:</strong> ${oData.hq}</p>
              <p style="margin: 2px 0;"><strong>Local de Carga:</strong> ${oData.local}</p>
            </td>
            <td style="width: 50%; padding: 10px; border: 1px solid #ccc; vertical-align: top; background: #f9f9f9;">
              <h4 style="margin: 0 0 8px 0; color: #0056b3;">DESTINATÁRIO / LOCAL DE DESCARGA</h4>
              <p style="margin: 2px 0;"><strong>Entidade:</strong> ${dData.entidade}</p>
              <p style="margin: 2px 0;"><strong>NIF:</strong> ${dData.nif}</p>
              <p style="margin: 2px 0;"><strong>Sede:</strong> ${dData.hq}</p>
              <p style="margin: 2px 0;"><strong>Local de Descarga:</strong> ${dData.local}</p>
              <p style="margin: 6px 0 2px 0; border-top: 1px dotted #ccc; padding-top: 6px;"><strong>Data/Hora Receção:</strong> ${Utilities.formatDate(timestampRec, "Europe/Lisbon", "dd/MM/yyyy HH:mm")}</p>
            </td>
          </tr>
        </table>

        <table style="width: 100%; border-collapse: collapse; margin-top: 5px;">
          <tr style="background-color: #0056b3; color: white; text-align: left;">
            <th style="padding: 8px; border: 1px solid #0056b3;">Código</th>
            <th style="padding: 8px; border: 1px solid #0056b3;">Descrição dos Bens</th>
            <th style="padding: 8px; border: 1px solid #0056b3; text-align: center;">Qtd</th>
          </tr>
          ${itemsHtml}
        </table>
        
        <table style="width: 100%; margin-top: 30px; font-size: 12px;">
          <tr>
            <td style="width: 50%; vertical-align: top;">
              <p style="margin: 0 0 5px 0;"><strong>Expedido / Transportado por:</strong></p>
              <p style="margin: 0 0 5px 0; color: #555;">${expedidoPor}</p>
              ${driverSigBase64 ? `<img src="${driverSigBase64}" style="max-height: 80px;">` : ''}
            </td>
            <td style="width: 50%; vertical-align: top;">
              <p style="margin: 0 0 5px 0;"><strong>Recebido por:</strong></p>
              <p style="margin: 0 0 5px 0; color: #555;">${payload.recebidoPor} (${payload.funcaoRecebedor})</p>
              <img src="${payload.signatureBase64}" style="max-height: 80px;">
            </td>
          </tr>
        </table>

        <p style="margin-top: 30px; font-size: 9px; color: #999; text-align: center; border-top: 1px solid #eee; padding-top: 10px;">
          Documento gerado eletronicamente ao abrigo do Regime de Bens em Circulação. O material listado foi recebido no destino.
        </p>
      </div>
    `;

    const guiaFolder = DriveApp.getFolderById(GUIA_FOLDER_ID);
    const oldFiles = guiaFolder.getFilesByName(`${payload.guiaId}_Trânsito.pdf`);
    while (oldFiles.hasNext()) {
      oldFiles.next().setTrashed(true);
    }

    const finalBlob = Utilities.newBlob(finalPdfHtml, MimeType.HTML).getAs(MimeType.PDF).setName(`${payload.guiaId}_Recebido.pdf`);
    const finalPdfUrl = guiaFolder.createFile(finalBlob).getUrl();

    for (let i = 1; i < data.length; i++) {
      if (data[i][11] === payload.guiaId) { 
        movSheet.getRange(i + 1, 14).setValue(finalPdfUrl); 
      }
    }

    return { success: true, finalPdfUrl: finalPdfUrl };
  } catch (err) { return { success: false, message: err.message }; }
}

// =========================================================
// 10. INVENTORY DASHBOARD ENGINE
// =========================================================

function getStockData() {
  try {
    const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const movSheet = ss.getSheetByName("DB-Movements");
    if (!movSheet) throw new Error("Aba 'DB-Movements' não encontrada no Inventário.");

    const data = movSheet.getDataRange().getValues();
    let inventory = {}; 

    for (let i = 1; i < data.length; i++) {
      let origem = String(data[i][1]).trim();
      let destino = String(data[i][2]).trim();
      let id = String(data[i][3]).trim();
      let name = String(data[i][4]).trim();
      let qty = parseFloat(data[i][5]) || 0;
      let status = String(data[i][12]).trim(); 

      if (status === "Recebido" || status === "") {
        if (origem !== "📥 Initial Stock" && origem !== "🛒 Purchase" && origem !== "") {
          if (!inventory[origem]) inventory[origem] = {};
          if (!inventory[origem][id]) inventory[origem][id] = { name: name, qty: 0 };
          inventory[origem][id].qty -= qty;
        }
        if (destino !== "") {
          if (!inventory[destino]) inventory[destino] = {};
          if (!inventory[destino][id]) inventory[destino][id] = { name: name, qty: 0 };
          inventory[destino][id].qty += qty;
        }
      }
    }

    let flatStock = [];
    for (let loc in inventory) {
      for (let itemId in inventory[loc]) {
         let item = inventory[loc][itemId];
         if (Math.abs(item.qty) > 0.001) { 
           flatStock.push({ local: loc, id: itemId, name: item.name, qty: item.qty });
         }
      }
    }

    flatStock.sort((a, b) => a.local.localeCompare(b.local) || a.name.localeCompare(b.name));

    return { success: true, data: flatStock };

  } catch(err) {
    return { success: false, message: err.message };
  }
}

// =========================================================
// 14. WAREHOUSE & LOGISTICS (ARMAZÉM)
// =========================================================

function getPendingLogisticsJobs() {
  try {
    const sheet = erpSs.getSheetByName("DB-Obras");
    if(!sheet) return { success: true, jobs: [] };
    
    const data = sheet.getDataRange().getValues();
    let pendingJobs = [];
    
    for(let i = 1; i < data.length; i++) {
      // Safely read the Logistics Status (Column 10 / Index 9)
      const statusLog = String(data[i][9] || "").trim().toLowerCase();
      
      // Check if it contains the keywords (ignores exact case and trailing spaces)
      if(statusLog.includes("aguardando") || statusLog.includes("parcialmente")) {
         
         // Safely format the date so it never crashes the frontend
         let rawDate = data[i][8];
         let dateStr = "-";
         if (rawDate) {
             try {
                 dateStr = Utilities.formatDate(new Date(rawDate), "Europe/Lisbon", "dd/MM/yyyy");
             } catch(e) { 
                 dateStr = String(rawDate).substring(0, 10); 
             }
         }

         pendingJobs.push({
           rowIndex: i + 1,
           obraId: String(data[i][5] || "").trim(),   
           cliente: String(data[i][2] || "").trim(),  
           projeto: String(data[i][3] || "").trim(),  
           pcRef: String(data[i][4] || "").trim(),    
           dataAdj: dateStr,  
           status: String(data[i][9]).trim()    
         });
      }
    }
    return { success: true, jobs: pendingJobs };
  } catch(e) { 
      return { success: false, message: e.message }; 
  }
}

function getWarehouseBOMvsStock(pcRef) {
  try {
    // 1. If there is no PC Ref or it's a legacy job, return empty automatically
    if (!pcRef || pcRef === "MANUAL/LEGADO") return { success: true, items: [] };

    const calcSs = SpreadsheetApp.openById(CALC_DB_ID);
    const lineSheet = calcSs.getSheetByName("DB-Orcamentos_Items");
    if (!lineSheet) throw new Error("Aba DB-Orcamentos_Items não encontrada.");
    
    const allLines = lineSheet.getDataRange().getValues();
    
    // Safely find the lines belonging to this project
    const relevantLines = allLines.filter(r => String(r[3]).trim().toLowerCase().includes(String(pcRef).trim().toLowerCase()));
    
    const matrizSs = SpreadsheetApp.openById(TABLA_PRECIOS_ID);
    
    // 2. BULLETPROOF SHEET FINDER (Tries common names before relying on the dynamic function)
    let sheetRec = matrizSs.getSheetByName("DB_Master_Recipes") || matrizSs.getSheetByName("DB_Receitas") || matrizSs.getSheetByName("Receitas");
    if (!sheetRec) {
        try { sheetRec = getBOMSheet(matrizSs); } catch(e){}
    }
    if (!sheetRec) throw new Error("Aba de Receitas (BOM) não encontrada na Base de Dados de Preços.");

    const recipes = sheetRec.getDataRange().getValues();
    let reqs = {};
    
    // 3. CROSS-REFERENCE ACTIVITIES WITH RECIPES
    relevantLines.forEach(line => {
       // Clean up the activity name to guarantee a match
       const actName = String(line[11]).trim().toLowerCase(); 
       
       // Safely parse the quantity (handles both Commas and Dots, and checks adjacent columns just in case)
       let actQty = parseFloat(String(line[13]).replace(',', '.')) || parseFloat(String(line[12]).replace(',', '.')) || 0;
       
       if (actName && actQty > 0) {
           // Find matching recipes (ignoring case and spaces)
           const recipeRows = recipes.filter(r => String(r[1]).trim().toLowerCase() === actName);
           
           recipeRows.forEach(r => {
              const resId = String(r[2]).trim();
              const resName = String(r[3]).trim();
              const type = String(r[4]).trim();
              const unit = String(r[5]).trim();
              
              // Parse the recipe multiplier safely
              const unitQty = parseFloat(String(r[6]).replace(',', '.')) || 0;
              
              // Filter only for Materials and Tools
              if (type.includes("Material") || type.includes("Produto") || type.includes("Equipamento") || type.includes("Ferramenta")) {
                 if (!reqs[resId]) reqs[resId] = { id: resId, name: resName, qty: 0, unit: unit, type: type };
                 
                 // Multiply Quote Quantity by Recipe Quantity
                 reqs[resId].qty += (actQty * unitQty);
              }
           });
       }
    });
    
    // 4. FETCH CURRENT STOCK TO COMPARE
    let flatStockResp = getStockData(); 
    let globalStock = {};
    if(flatStockResp.success) {
        flatStockResp.data.forEach(item => {
           if(!globalStock[item.id]) globalStock[item.id] = 0;
           globalStock[item.id] += item.qty; 
        });
    }
    
    // 5. CALCULATE MISSING QUANTITIES
    let result = Object.values(reqs).map(item => {
       item.stock = globalStock[item.id] || 0;
       item.missing = item.qty > item.stock ? (item.qty - item.stock) : 0;
       return item;
    });
    
    return { success: true, items: result };
  } catch(e) { 
    return { success: false, message: e.message }; 
  }
}

// =========================================================
// 28. PROCUREMENT ENGINE (PEDIDOS DE COMPRA)
// =========================================================



function getPendingPurchases() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB-Compras");
    if(!sheet) return { success: true, data: [] };
    
    const data = sheet.getDataRange().getValues();
    let pending = [];
    
    for(let i = 1; i < data.length; i++) {
        if(data[i][7] === "Pendente") {
            pending.push({
                id: data[i][0], 
                dataFmt: Utilities.formatDate(new Date(data[i][1]), "Europe/Lisbon", "dd/MM/yyyy HH:mm"),
                obra: data[i][2], 
                items: JSON.parse(data[i][3]), 
                fornecedor: data[i][4], 
                emailFornecedor: data[i][5], 
                reqBy: data[i][6]
            });
        }
    }
    return { success: true, data: pending };
  } catch(e) { return { success: false, message: e.message }; }
}

function createPurchaseRequest(payload, userEmail) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    let sheet = ss.getSheetByName("DB-Compras");
    
    // Auto-create the table if it doesn't exist
    if (!sheet) {
       sheet = ss.insertSheet("DB-Compras");
       sheet.appendRow(["ID Pedido", "Timestamp", "Obra", "Itens", "Fornecedor", "Email Fornecedor", "Requisitado Por", "Estado", "Aprovado Por"]);
    }
    
    const reqId = "REQ-" + new Date().getTime();
    const user = userEmail || "sistema@concretecare.pt"; // 🚀 THE FIX
    
    // Save the request as "Pendente"
    sheet.appendRow([
        reqId, new Date(), payload.obraName, JSON.stringify(payload.missingItems), 
        payload.supplierName, payload.supplierEmail, user, "Pendente", ""
    ]);

    // Fire Notification to Admin (Paola)
    createNotification("admin", "Aprovar Nova Encomenda", `Pedido de compra pendente para a obra ${payload.obraName}. Fornecedor: ${payload.supplierName}.`, `compras`);

    return { success: true, reqId: reqId };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function approvePurchaseOrder(reqId, userEmail) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB-Compras");
    const data = sheet.getDataRange().getValues();
    const adminEmail = userEmail || "sistema@concretecare.pt"; // 🚀 THE FIX

    let targetRow = -1;
    let order = null;

    for(let i = 1; i < data.length; i++) {
      if(data[i][0] === reqId) {
         targetRow = i + 1;
         order = { obra: data[i][2], items: JSON.parse(data[i][3]), supName: data[i][4], supEmail: data[i][5], status: data[i][7] };
         break;
      }
    }

    if(targetRow === -1) throw new Error("Pedido não encontrado na base de dados.");
    if(order.status !== "Pendente") throw new Error("Este pedido já foi processado.");

    // 1. FETCH SUPPLIER LANGUAGE FROM DB
    let lang = "PT";
    const fornSheet = ss.getSheetByName("DB-Fornecedores");
    if (fornSheet) {
        const fornData = fornSheet.getDataRange().getValues();
        for(let i = 1; i < fornData.length; i++) {
            if(String(fornData[i][1]).trim().toLowerCase() === String(order.supName).trim().toLowerCase()) {
                lang = String(fornData[i][6]).trim().toUpperCase(); // Column G
                break;
            }
        }
    }
    if (lang !== "ES" && lang !== "EN") lang = "PT"; // Fallback safety

    // 2. DICTIONARY FOR MULTI-LANGUAGE
    const dict = {
        "PT": {
           title: "Pedido de Encomenda - ConcreteCare",
           greeting: `Exmo(s) Sr(s). <strong>${order.supName}</strong>,`,
           body: `Vimos por este meio solicitar a encomenda dos seguintes materiais, com destino à nossa obra/estaleiro <strong>${order.obra}</strong>:`,
           footer: `Agradecemos a confirmação de receção e previsão de entrega.`,
           sign: `Com os melhores cumprimentos,<br><strong>Departamento de Compras</strong><br>ConcreteCare, Lda.`
        },
        "ES": {
           title: "Pedido de Compra - ConcreteCare",
           greeting: `Estimado(s) <strong>${order.supName}</strong>,`,
           body: `Por la presente solicitamos el pedido de los siguientes materiales, con destino a nuestra obra/taller <strong>${order.obra}</strong>:`,
           footer: `Agradecemos la confirmación de recepción y la previsión de entrega.`,
           sign: `Atentamente,<br><strong>Departamento de Compras</strong><br>ConcreteCare, Lda.`
        },
        "EN": {
           title: "Purchase Order - ConcreteCare",
           greeting: `Dear <strong>${order.supName}</strong>,`,
           body: `We hereby request to order the following materials, to be delivered to our job site/warehouse <strong>${order.obra}</strong>:`,
           footer: `We appreciate the confirmation of receipt and the estimated delivery date.`,
           sign: `Best regards,<br><strong>Purchasing Department</strong><br>ConcreteCare, Lda.`
        }
    };

    const t = dict[lang];

    // 3. Generate the official Email HTML
    let itemsHtml = order.items.map(i => `<li style="margin-bottom:5px;"><b>${i.qty} ${i.unit}</b> - ${i.name}</li>`).join('');
    let bodyHtml = `
      <div style="font-family: Arial, sans-serif; color: #333; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
         <h2 style="color: #0056b3; margin-top: 0;">${t.title}</h2>
         <p>${t.greeting}</p>
         <p>${t.body}</p>
         <ul style="background: #f9f9f9; padding: 15px 30px; border-radius: 6px;">
            ${itemsHtml}
         </ul>
         <p>${t.footer}</p>
         <br><p>${t.sign}</p>
      </div>
    `;

    let emailSubj = lang === "EN" ? `New Purchase Order - ConcreteCare (Ref: ${reqId})` : 
                    lang === "ES" ? `Nuevo Pedido de Compra - ConcreteCare (Ref: ${reqId})` : 
                    `Nova Encomenda - ConcreteCare (Ref: ${reqId})`;

    // 4. 🚀 THE FIX: Corporate Email Masking for Supply Chain
    MailApp.sendEmail({
      to: order.supEmail,
      subject: emailSubj,
      htmlBody: bodyHtml,
      name: "ConcreteCare - Dept. de Compras", 
      replyTo: "compras@concretecare.pt" 
    });

    // 5. Mark as Approved
    sheet.getRange(targetRow, 8).setValue("Aprovado/Enviado");
    sheet.getRange(targetRow, 9).setValue(adminEmail);

    return { success: true, message: "Encomenda enviada com sucesso para o fornecedor!" };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function getInventarioObraData(obraName) {
  try {
    if (!obraName || obraName === "") return { success: true, data: [] };

    const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const movSheet = ss.getSheetByName("DB-Movements");
    if (!movSheet) throw new Error("Aba DB-Movements não encontrada no Inventário.");

    const data = movSheet.getDataRange().getValues();
    let inventory = {};

    // Calculate INs and OUTs for this specific Job Site
    for (let i = 1; i < data.length; i++) {
      let origem = String(data[i][1]).trim();
      let destino = String(data[i][2]).trim();
      let id = String(data[i][3]).trim();
      let name = String(data[i][4]).trim();
      let qty = parseFloat(data[i][5]) || 0;
      let status = String(data[i][12]).trim();

      if (status === "Recebido" || status === "") {
         // If it was shipped OUT of this job site (returned to warehouse)
         if (origem.toLowerCase() === obraName.toLowerCase()) {
            if (!inventory[id]) inventory[id] = { name: name, qty: 0 };
            inventory[id].qty -= qty;
         }
         // If it was shipped IN to this job site
         if (destino.toLowerCase() === obraName.toLowerCase()) {
            if (!inventory[id]) inventory[id] = { name: name, qty: 0 };
            inventory[id].qty += qty;
         }
      }
    }

    // Filter out items that have 0 quantity
    let result = [];
    for (let itemId in inventory) {
       if (inventory[itemId].qty > 0.001) {
          result.push({ id: itemId, name: inventory[itemId].name, qty: inventory[itemId].qty });
       }
    }
    
    // Sort alphabetically
    result.sort(function(a, b) { return a.name.localeCompare(b.name); });
    
    return { success: true, data: result };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getTodasAsGuias() {
  try {
    const sheetId = "1k16wNPCdje8kqTyFKxEl6CsWpcyfuJ1UZxec_L9mrsg"; 
    const ss = SpreadsheetApp.openById(sheetId);
    
    const sheet = ss.getSheetByName("DB-Movements"); 
    if(!sheet) return { success: false, message: "Aba 'DB-Movements' não encontrada no ID fornecido." };
    
    const data = sheet.getDataRange().getValues();
    let guiasMap = {};
    
    // Começa na linha 1 (ignora o cabeçalho)
    for(let i = 1; i < data.length; i++) {
      let guiaId = String(data[i][11] || "").trim(); // Coluna L: Guia ID
      
      if (!guiaId) continue;
      if (guiasMap[guiaId]) continue;
      
      let dataGuia = data[i][0] ? Utilities.formatDate(new Date(data[i][0]), "Europe/Lisbon", "dd/MM/yyyy") : "-"; 
      
      guiasMap[guiaId] = {
        documento: guiaId,
        data: dataGuia,
        origem: String(data[i][1] || "-"),       // Coluna B
        destino: String(data[i][2] || "-"),      // Coluna C
        estado: String(data[i][12] || "Emitida"), // Coluna M
        pdfLink: String(data[i][13] || "").trim() // THE FIX: Coluna N (PDF Link)
      };
    }
    
    let guiasArray = Object.values(guiasMap);
    return { success: true, data: guiasArray.reverse() };
  } catch(e) { 
    return { success: false, message: e.message }; 
  }
}