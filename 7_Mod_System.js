// =========================================================
// 7. PERMISSIONS & SECURITY (DYNAMIC UI CONTROL)
// =========================================================

// 🚀 MASTER ARRAY: 21 Modules (Including orcamentos AND admin-pipeline)
const ALL_MODULES = [
  "dashboard", "clientes", "contactos", "projetos", "obras", "orcamentos", "pipeline", 
  "kpis-comerciais", "inventario", "armazem", "terreno", "inventario-obra", 
  "assiduidade", "guia-transporte", "despesas", "centro-custos", 
  "admin-pipeline", "engenharia", "rh", "configuracoes", "permissoes"
];

function getPermissionsMatrix() {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    let uniqueCats = new Set();
    
    // 1. Get all unique job titles from DB-Colaboradores
    if (colabSheet && colabSheet.getLastRow() > 1) {
      const cData = colabSheet.getDataRange().getValues();
      for (let i = 1; i < cData.length; i++) {
        let cat = String(cData[i][2]).trim();
        if (cat) uniqueCats.add(cat);
      }
    }
    
    let permSheet = ss.getSheetByName("DB-Permissoes");
    if (!permSheet || permSheet.getLastRow() === 0) {
      if (!permSheet) permSheet = ss.insertSheet("DB-Permissoes");
      permSheet.appendRow(["Categoria"].concat(ALL_MODULES));
    }
    
    // 🚀 2. AUTO-HEAL: Safely add missing columns to existing DB-Permissoes
    let currentHeaders = permSheet.getRange(1, 1, 1, permSheet.getLastColumn()).getValues()[0];
    let missingModules = ALL_MODULES.filter(mod => !currentHeaders.includes(mod));
    
    if (missingModules.length > 0) {
      permSheet.getRange(1, currentHeaders.length + 1, 1, missingModules.length).setValues([missingModules]);
      currentHeaders = currentHeaders.concat(missingModules);
    }
    
    const headers = currentHeaders.slice(1).filter(String);
    const pData = permSheet.getDataRange().getValues();
    
    // 3. Build the Matrix
    let matrix = [];
    Array.from(uniqueCats).forEach(cat => {
      let rowPerms = {};
      headers.forEach(h => rowPerms[h] = false);
      
      for (let i = 1; i < pData.length; i++) {
        if (String(pData[i][0]).trim().toLowerCase() === cat.toLowerCase()) {
          headers.forEach((h, index) => {
            rowPerms[h] = (pData[i][index + 1] === true || String(pData[i][index + 1]).toUpperCase() === "TRUE");
          });
          break;
        }
      }
      matrix.push({ categoria: cat, permissoes: rowPerms });
    });
    
    return { modules: headers, matrix: matrix };
  } catch (err) {
    throw new Error(err.message);
  }
}




function savePermissionsMatrix(payload) {
 try {
   const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const sheet = ss.getSheetByName("DB-Permissoes");
   if (!sheet) throw new Error("A aba DB-Permissoes não existe.");
  
   const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
   const data = sheet.getDataRange().getValues();

   payload.forEach(roleData => {
     let rowIndex = -1;
    
     for (let i = 1; i < data.length; i++) {
       if (String(data[i][0]).trim().toLowerCase() === String(roleData.categoria).trim().toLowerCase()) {
         rowIndex = i + 1;
         break;
       }
     }

     if (rowIndex === -1) {
       rowIndex = sheet.getLastRow() + 1;
       sheet.getRange(rowIndex, 1).setValue(roleData.categoria);
     }

     for (let col = 1; col < headers.length; col++) {
       let moduleName = headers[col];
       if (roleData.permissoes.hasOwnProperty(moduleName)) {
          sheet.getRange(rowIndex, col + 1).setValue(roleData.permissoes[moduleName]);
       }
     }
   });

   return { success: true };
 } catch (err) {
   return { success: false, message: err.message };
 }
}

// =========================================================
// 12. CENTRO DE CUSTOS REAL-TIME (PLANNED VS ACTUAL)
// =========================================================

function getLiveCostCenter(projectName) {
 try {
   let budget = 0;
   let pcNumber = "N/D";

   // 1. Get PC Reference from the new DB-Obras
   const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const obrasSheet = erpSs.getSheetByName("DB-Obras");
   if (obrasSheet) {
       const obrasData = obrasSheet.getDataRange().getValues();
       for (let i = obrasData.length - 1; i >= 1; i--) {
           if (String(obrasData[i][3]).trim().toLowerCase() === projectName.trim().toLowerCase()) {
               pcNumber = String(obrasData[i][4]).trim(); // Fetches PC Referência
               break;
           }
       }
   }

   // 2. Get Adjudication Budget from the Pipeline database
   try {
       const pipeSs = SpreadsheetApp.openById(PIPELINE_DB_ID);
       const pipeData = pipeSs.getSheetByName("Pipeline").getDataRange().getValues();
       for (let i = pipeData.length - 1; i >= 1; i--) {
           if (String(pipeData[i][5]).trim().toLowerCase() === projectName.trim().toLowerCase()) {
               budget = parseFloat(pipeData[i][9]) || 0; // Fetches Valor
               break;
           }
       }
   } catch(e) {}

   const acuSs = SpreadsheetApp.openById(ACU_DB_ID);
   const matCostsData = acuSs.getSheetByName("Custo Materiais").getDataRange().getValues();
   let masterMats = {};
   for(let i = 1; i < matCostsData.length; i++) {
      let id = String(matCostsData[i][1]).trim();
      let name = String(matCostsData[i][2]).trim();
      let cost = parseFloat(matCostsData[i][3]) || 0;
      if(id) masterMats[id] = { name: name, cost: cost };
   }
  
   const moCostsData = acuSs.getSheetByName("Custo MO").getDataRange().getValues();
   const getMOCost = (role) => moCostsData.find(r => String(r[0]).trim().toLowerCase() === role.toLowerCase())?.[11] || 0;
   const moRates = {
       encarregado: getMOCost("Encarregado"),
       oficial: getMOCost("Oficial"),
       ajudante: getMOCost("Ajudante")
   };

   let expMats = {};
   let totalExpMatCost = 0;
   let totalExpMoCost = 0;

   if (pcNumber !== "N/D") {
      const calcSs = SpreadsheetApp.openById(CALC_DB_ID);
      const bomData = calculateBOMFromLinhas(calcSs, pcNumber);
     
      totalExpMoCost = (bomData.teoMO.encarregado * moRates.encarregado) +
                       (bomData.teoMO.oficial * moRates.oficial) +
                       (bomData.teoMO.ajudante * moRates.ajudante);

      bomData.products.forEach(p => {
          let id = String(p[0]).trim();
          let qty = parseFloat(p[1]) || 0;
          let uCost = masterMats[id] ? masterMats[id].cost : 0;
          let name = masterMats[id] ? masterMats[id].name : id;
          let lineCost = qty * uCost;
         
          expMats[id] = {
              name: name, uCost: uCost, expQty: qty, expCost: lineCost, realQty: 0, realCost: 0
          };
          totalExpMatCost += lineCost;
      });
   }

   const invSs = SpreadsheetApp.openById(INVENTORY_DB_ID);
   const movData = invSs.getSheetByName("DB-Movements").getDataRange().getValues();
  
   let totalRealMatCost = 0;

   for(let i = 1; i < movData.length; i++) {
      let destino = String(movData[i][2]).trim();
      let status = String(movData[i][12]).trim();
     
      if(destino.toLowerCase() === projectName.trim().toLowerCase() && status === "Recebido") {
          let id = String(movData[i][3]).trim();
          let name = String(movData[i][4]).trim();
          let qty = parseFloat(movData[i][5]) || 0;
          let uCost = masterMats[id] ? masterMats[id].cost : 0;
          let lineCost = qty * uCost;

          if(!expMats[id]) {
              expMats[id] = { name: name, uCost: uCost, expQty: 0, expCost: 0, realQty: 0, realCost: 0 };
          }
          expMats[id].realQty += qty;
          expMats[id].realCost += lineCost;
          totalRealMatCost += lineCost;
      }
   }

   let flatMats = Object.keys(expMats).map(k => {
      let m = expMats[k];
      return {
          id: k, name: m.name, uCost: m.uCost,
          expQty: m.expQty, expCost: m.expCost,
          realQty: m.realQty, realCost: m.realCost,
          diffQty: m.realQty - m.expQty,
          diffCost: m.realCost - m.expCost
      };
   });

   flatMats.sort((a,b) => a.name.localeCompare(b.name));

   return {
      success: true,
      budget: budget,
      pcNumber: pcNumber,
      expMatCost: totalExpMatCost,
      expMoCost: totalExpMoCost,
      realMatCost: totalRealMatCost,
      realMoCost: 0,
      materials: flatMats
   };

 } catch(e) {
   return { success: false, message: e.message };
 }
}

// =========================================================
// 17. DESPESAS APP (OCR & COST CENTER INTEGRATION)
// =========================================================

// FOLDER ID WHERE EXPENSES WILL BE SAVED FOR THE ADMIN SYNC
const DESPESAS_INTERNAL_FOLDER_ID = "1wpi_0PZ2gt_QhaSfrQE8RSCqOX8_887c";

function runOCR(base64Data) {
  try {
    const splitBase = base64Data.split(',');
    const type = splitBase[0].split(';')[0].replace('data:', '');
    const byteCharacters = Utilities.base64Decode(splitBase[1]);
    const blob = Utilities.newBlob(byteCharacters, type, 'temp_ocr_image.jpg');

    let resource = { title: blob.getName() };
    let docFile;
   
    try {
        // Tries to use Drive API v2
        docFile = Drive.Files.insert(resource, blob, { ocr: true, ocrLanguage: "pt" });
    } catch(e) {
        return { success: false, message: "GOOGLE ERROR: " + e.message };
    }

    const doc = DocumentApp.openById(docFile.id);
    const text = doc.getBody().getText();
   
    Drive.Files.remove(docFile.id);

    let guessDate = "";
    let guessAmount = "0.00";
    let guessVendor = "";

    // 1. Guess Vendor (First Line)
    const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    if(lines.length > 0) guessVendor = lines[0].replace(/[^a-zA-Z0-9\s&]/g, '').substring(0, 30);

    // 2. Guess Date
    const dateRegex = /\b(\d{2})[\/\-\.](\d{2})[\/\-\.](\d{4})\b/;
    const dateMatch = text.match(dateRegex);
    if(dateMatch) guessDate = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;

    // 🚀 3. SMART SCANNER: Guess Amount
    let finalAmount = 0;
    
    // Step A: Hunt for keywords and grab the nearest currency number
    const totalRegex = /(?:total|a pagar|valor a pagar|pagamento|multibanco|numerario|numerário|troco|€|eur)[\s\S]{0,35}?(?:€|eur|pt)?\s*(\d{1,3}(?:[., ]\d{3})*[.,]\d{2})\b/i;
    const match = text.match(totalRegex);

    if (match && match[1]) {
        let numStr = match[1].replace(/\s/g, ''); // Remove empty spaces
        // If comma is the decimal separator (Portuguese format)
        if (numStr.lastIndexOf(',') > numStr.lastIndexOf('.')) {
            numStr = numStr.replace(/\./g, '').replace(',', '.');
        } else {
            // If dot is the decimal separator
            numStr = numStr.replace(/,/g, '');
        }
        finalAmount = parseFloat(numStr);
    }

    // Step B: FALLBACK (If keywords fail or get destroyed by crumpled paper)
    if (!finalAmount || finalAmount <= 0) {
        const amountRegex = /\b\d{1,3}(?:[., ]\d{3})*[.,]\d{2}\b/g;
        const amountMatches = text.match(amountRegex);
        if(amountMatches) {
            let maxAmt = 0;
            amountMatches.forEach(amtStr => {
               let cleanN = amtStr.replace(/\s/g, '');
               if (cleanN.lastIndexOf(',') > cleanN.lastIndexOf('.')) {
                   cleanN = cleanN.replace(/\./g, '').replace(',', '.');
               } else {
                   cleanN = cleanN.replace(/,/g, '');
               }
               let val = parseFloat(cleanN);
               if (val > maxAmt && val < 5000) maxAmt = val; // Max sanity check 5000 euros
            });
            finalAmount = maxAmt;
        }
    }
    
    if(finalAmount > 0) guessAmount = finalAmount.toFixed(2);

    return { success: true, data: { vendor: guessVendor, date: guessDate, amount: guessAmount, rawText: text } };

  } catch (err) {
    return { success: false, message: "GENERAL ERROR: " + err.message };
  }
}

function submitDespesaToDrive(payload) {
  try {
    const erpSs = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    let despSheet = erpSs.getSheetByName("DB-Despesas");
    if(!despSheet) {
        despSheet = erpSs.insertSheet("DB-Despesas");
        despSheet.appendRow(["Timestamp", "Colaborador", "Data Fatura", "Fornecedor", "Tipo", "Valor Total", "Obras Imputadas", "Valor por Obra", "Notas", "PDF Link"]);
    }

    // 1. Generate HTML for the PDF
    let html = `
      <div style="font-family: Arial, sans-serif; padding: 20px; color: #333;">
        <h2 style="color: #0056b3; border-bottom: 2px solid #0056b3; padding-bottom: 10px;">Registo de Despesa</h2>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
          <tr><td style="padding: 8px; border: 1px solid #ccc; background: #f9f9f9; width: 30%;"><strong>Colaborador:</strong></td><td style="padding: 8px; border: 1px solid #ccc;">${payload.userNome}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ccc; background: #f9f9f9;"><strong>Fornecedor:</strong></td><td style="padding: 8px; border: 1px solid #ccc;">${payload.fornecedor}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ccc; background: #f9f9f9;"><strong>Data Fatura:</strong></td><td style="padding: 8px; border: 1px solid #ccc;">${payload.data}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ccc; background: #f9f9f9;"><strong>Tipo de Despesa:</strong></td><td style="padding: 8px; border: 1px solid #ccc;">${payload.tipo}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ccc; background: #f9f9f9;"><strong>Valor Total:</strong></td><td style="padding: 8px; border: 1px solid #ccc; font-weight: bold; color:#dc3545;">€ ${payload.valor.toFixed(2)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ccc; background: #f9f9f9;"><strong>Obras Imputadas:</strong></td><td style="padding: 8px; border: 1px solid #ccc;">${payload.obras.map(o => o.projeto).join('<br>')}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ccc; background: #f9f9f9;"><strong>Notas:</strong></td><td style="padding: 8px; border: 1px solid #ccc;">${payload.notas || '-'}</td></tr>
        </table>
        <h3 style="color: #666; margin-top: 30px;">Comprovativo:</h3>
        <img src="${payload.imagemBase64}" style="max-width: 100%; border: 1px solid #ddd; padding: 5px;">
      </div>
    `;

    const fileName = `Despesa_${payload.userNome.split(' ')[0]}_${payload.data}_${payload.fornecedor}.pdf`;
    const pdfBlob = Utilities.newBlob(html, MimeType.HTML).getAs(MimeType.PDF).setName(fileName);
   
    // 2. Save to Internal Drive (ConcreteCare Internal Records)
    const masterDespFolder = DriveApp.getFolderById("1wpi_0PZ2gt_QhaSfrQE8RSCqOX8_887c");
    const pdfFile = masterDespFolder.createFile(pdfBlob);
    const pdfUrl = pdfFile.getUrl();

    // 🚀 3. REAL-TIME ACCOUNTANT SYNC 🚀
    try {
        // Parse the invoice date to route to the correct folder
        const d = new Date(payload.data);
        const year = d.getFullYear().toString();
        const monthStr = (d.getMonth() + 1).toString().padStart(2, '0'); // e.g., "03" for March

        // Pick the correct parent folder based on the year
        let accRootId = "";
        if (year === "2026") accRootId = "1FPN9MHAyHAxX-oGrnzDDXV0EXNGdrd-m";
        else if (year === "2027") accRootId = "1Dm-Pv1ZXGLpdemLu3IknpXw03nPUL8YF";

        if (accRootId) {
            const accRootFolder = DriveApp.getFolderById(accRootId);
            
            // Search for the specific month folder (e.g., "03_Março")
            const folders = accRootFolder.searchFolders(`title contains '${monthStr}_'`);
            
            // If the month folder exists, use it. Otherwise, drop it in the parent year folder as a failsafe.
            let targetFolder = folders.hasNext() ? folders.next() : accRootFolder;
            
            // Make the copy in the accountant's workspace!
            pdfFile.makeCopy(fileName, targetFolder);
        }
    } catch(syncErr) {
        // If the sync fails (e.g., permissions issue), it won't crash the internal save.
        console.log("Aviso: Falha ao sincronizar com contabilidade - " + syncErr.message);
    }

    // 4. Log to Database (splitting cost)
    const valorDividido = payload.valor / payload.obras.length;
   
    payload.obras.forEach(o => {
        despSheet.appendRow([
            new Date(), payload.userNome, payload.data, payload.fornecedor, payload.tipo,
            payload.valor, o.pcRef + " - " + o.projeto, valorDividido, payload.notas, pdfUrl
        ]);
    });

    return { success: true, url: pdfUrl };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// =========================================================
// 18. ACCOUNTING BRIDGE (AUTO-SYNC EXPENSES)
// =========================================================

const ACCOUNTING_ROOT_ID = "1OFHN-pU-JSghvzQhXdxdxs3RgOk5MOxW";

function syncExpensesToAccounting() {
 try {
   const internalFolder = DriveApp.getFolderById(DESPESAS_INTERNAL_FOLDER_ID);
   const accRoot = DriveApp.getFolderById(ACCOUNTING_ROOT_ID);
  
   const files = internalFolder.getFilesByType(MimeType.PDF);
   let copiedCount = 0;
  
   const monthNames = [
     "01_Janeiro", "02_Fevereiro", "03_Março", "04_Abril",
     "05_Maio", "06_Junho", "07_Julho", "08_Agosto",
     "09_Setembro", "10_Outubro", "11_Novembro", "12_Dezembro"
   ];

   let folderCache = {};

   while (files.hasNext()) {
     const file = files.next();
     const fileName = file.getName();
    
     let fileDate = file.getDateCreated();
     const dateMatch = fileName.match(/_(\d{4}-\d{2}-\d{2})_/);
     if (dateMatch) {
       fileDate = new Date(dateMatch[1]);
     }
    
     const yearStr = fileDate.getFullYear().toString();
     const monthIndex = fileDate.getMonth();
     const monthStr = monthNames[monthIndex];
    
     const cacheKey = `${yearStr}_${monthStr}`;
     let targetFolder = folderCache[cacheKey];
    
     if (!targetFolder) {
       let yearFolder;
       const yearSearch = accRoot.searchFolders(`title = '${yearStr}'`);
       if (yearSearch.hasNext()) yearFolder = yearSearch.next();
       else yearFolder = accRoot.createFolder(yearStr);

       let cdFolder;
       const cdSearch = yearFolder.searchFolders(`title = 'Compras-Despesas'`);
       if (cdSearch.hasNext()) cdFolder = cdSearch.next();
       else cdFolder = yearFolder.createFolder('Compras-Despesas');

       let monthFolder;
       const monthSearch = cdFolder.searchFolders(`title = '${monthStr}'`);
       if (monthSearch.hasNext()) monthFolder = monthSearch.next();
       else monthFolder = cdFolder.createFolder(monthStr);
      
       targetFolder = monthFolder;
       folderCache[cacheKey] = targetFolder;
     }
    
     const existing = targetFolder.searchFiles(`title = '${fileName}'`);
     if (!existing.hasNext()) {
       file.makeCopy(fileName, targetFolder);
       copiedCount++;
     }
   }
  
   console.log(`Sincronização concluída. ${copiedCount} novas despesas enviadas para a Contabilidade.`);
 } catch (err) {
   console.error("Erro ao sincronizar com contabilidade: " + err.message);
 }
}

// =========================================================
// ONE-TIME SCRIPT: FIX MISSING IDs IN DATABASE
// =========================================================
function fixMissingDatabaseIDs() {
 const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  // Define which sheets to scan, the prefix to use, and which column proves the row has real data
 const sheetsToFix = [
   { name: 'DB-Clientes', prefix: 'CLI', checkCol: 2 },     // Check Col C (Nome)
   { name: 'DB-Contactos', prefix: 'CNT', checkCol: 2 },    // Check Col C (Nome)
   { name: 'DB-Projetos', prefix: 'PRJ', checkCol: 1 },     // Check Col B (Nome do Projeto)
   { name: 'DB-Fornecedores', prefix: 'FORN', checkCol: 1 } // Check Col B (Nome)
 ];
  let totalFixed = 0;
  sheetsToFix.forEach(config => {
   const sheet = ss.getSheetByName(config.name);
   if (sheet && sheet.getLastRow() > 1) {
     const data = sheet.getDataRange().getValues();
    
     for (let i = 1; i < data.length; i++) {
       let id = String(data[i][0]).trim();
       let hasData = String(data[i][config.checkCol]).trim() !== "";
      
       // If column A is blank, but there is actually a name typed in the row
       if (id === "" && hasData) {
         // Generate a unique ID (adding 'i' ensures no exact duplicates if processed instantly)
         let newId = config.prefix + "-" + new Date().getTime() + "-" + i;
        
         // Write it directly to the spreadsheet (Column A)
         sheet.getRange(i + 1, 1).setValue(newId);
         totalFixed++;
        
         // Tiny pause to ensure the timestamp moves forward safely
         Utilities.sleep(5);
       }
     }
   }
 });
  // Show the result in the Execution Log
 console.log("LIMPEZA CONCLUÍDA! Foram criados " + totalFixed + " IDs em falta.");
}

// =========================================================
// ONE-TIME SCRIPT: SYNC ALL CLIENTS TO DRIVE FOLDERS (FAST VERSION)
// =========================================================
function syncAllClientFolders() {
 const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
 const sheet = ss.getSheetByName('DB-Clientes');
 const data = sheet.getDataRange().getValues();
  const root = DriveApp.getFolderById(CLIENT_ROOT_FOLDER_ID);
  // 1. FAST CACHE: Read all existing folders ONCE and memorize their codes
 let existingFolders = {};
 const folders = root.getFolders();
 while(folders.hasNext()) {
    let f = folders.next();
    let fName = f.getName();
    // Extracts the "150" from "150 - Forum Tivoli"
    if (fName.includes(" - ")) {
      let folderCode = fName.split(" - ")[0].trim();
      existingFolders[folderCode] = true;
    }
 }

 let maxCod = 0;
  // 2. Find the current highest internal code
 for(let i = 1; i < data.length; i++) {
    let c = parseInt(data[i][1], 10);
    if(!isNaN(c) && c > maxCod) maxCod = c;
 }

 let updatedCount = 0;
 let foldersCreated = 0;

 // 3. Fix missing codes and create folders using the fast memory cache
 for(let i = 1; i < data.length; i++) {
    let cod = String(data[i][1]).trim();
    let nome = String(data[i][2]).trim();

    if (!nome) continue; // Skip empty rows

    if (!cod || cod === "000") {
       maxCod++;
       cod = String(maxCod).padStart(3, '0');
       sheet.getRange(i+1, 2).setValue(cod); // Save new code to spreadsheet
       updatedCount++;
    } else {
       // Just format existing codes to 3 digits (e.g., 12 -> 012)
       let formattedCod = cod.padStart(3, '0');
       if (formattedCod !== cod) {
           sheet.getRange(i+1, 2).setValue(formattedCod);
           cod = formattedCod;
       }
    }

    // 4. INSTANT CHECK: Does it exist in our memory? If not, create it!
    if (!existingFolders[cod]) {
        root.createFolder(cod + " - " + nome);
        existingFolders[cod] = true; // Add it to memory so we don't duplicate it
        foldersCreated++;
    }
 }
  console.log(`Sync Concluído! ${updatedCount} códigos gerados. ${foldersCreated} novas pastas criadas.`);
}

// =========================================================
// 24. NOTIFICATIONS ENGINE (IN-APP + EMAIL PUSH)
// =========================================================

function sendEmailNotification(destinatario, titulo, mensagem) {
 try {
   let emailsToNotify = [];
   let destLower = String(destinatario).toLowerCase().trim();

   // If the recipient is already a direct email address
   if (destLower.includes("@")) {
     emailsToNotify.push(destLower);
   } else {
     // It's a role (e.g., "armazém", "coordenador"), so we find their emails in the DB
     const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
     const colabSheet = ss.getSheetByName("DB-Colaboradores");
     if (colabSheet && colabSheet.getLastRow() > 1) {
       const data = colabSheet.getDataRange().getValues();
       for (let i = 1; i < data.length; i++) {
         let role = String(data[i][2]).toLowerCase().trim(); // Column C: Cargo
         let email = String(data[i][4]).toLowerCase().trim(); // Column E: Email
        
         if (email !== "") {
           if (destLower === "todos") {
             emailsToNotify.push(email);
           } else if (role.includes(destLower) || destLower.includes(role)) {
             emailsToNotify.push(email);
           }
         }
       }
     }
   }
  
   // Remove duplicate emails
   emailsToNotify = [...new Set(emailsToNotify)];
  
   // Send the email if we found matches
   if (emailsToNotify.length > 0) {
     // --- HERE IS YOUR CUSTOM EMAIL TEXT ---
     const subject = `Tens uma nova notificação no CONCRETEcare ERP`;
     const body = `Olá,\n\nTens uma nova notificação pendente no sistema:\n\n📌 ${titulo}\n💬 ${mensagem}\n\nPor favor, aceda ao portal para verificar: ${WEB_APP_URL}`;
    
     MailApp.sendEmail(emailsToNotify.join(","), subject, body);
   }
  
 } catch (e) {
   console.log("Erro ao enviar email de notificação: " + e.message);
 }
}

function createNotification(destinatario, titulo, mensagem, acao) {
 try {
   const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const sheet = ss.getSheetByName("DB-Notificacoes");
   if (!sheet) return;
  
   // 1. Save to the database (for the in-app Bell Icon & Red Dot)
   sheet.appendRow([new Date(), destinatario, titulo, mensagem, false, acao || ""]);

   // 2. Fire the push notification to Cellphones (via Email)
   sendEmailNotification(destinatario, titulo, mensagem);

 } catch (e) {
   console.log("Erro ao criar notificação: " + e.message);
 }
}

function getUserPermissions(identifier) {
  const query = String(identifier || "sistema@concretecare.pt").trim();
  const queryLower = query.toLowerCase();
  let userEmail = query.includes("@") ? query : "";
  let userRole = "Sem Acesso";
  let userZona = "";
  let isLeader = false;

  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");

    // 1. Build Leader Map from DB-Cargos
    const cargosSheet = ss.getSheetByName("DB-Cargos");
    let cargosMap = {};
    if (cargosSheet && cargosSheet.getLastRow() > 1) {
      const cData = cargosSheet.getDataRange().getValues();
      for (let c = 1; c < cData.length; c++) {
        let cName = String(cData[c][1] || "").trim().toLowerCase();
        let cLider = String(cData[c][3] || "").trim().toLowerCase();
        if (cName) cargosMap[cName] = (cLider === "sim");
      }
    }

    // 2. Match by Email, Name, or Cargo in DB-Colaboradores
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    if (colabSheet && colabSheet.getLastRow() > 1) {
      const data = colabSheet.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        const rowNome = String(data[i][1] || "").trim();
        const rowCargo = String(data[i][2] || "").trim();
        const rowEmail = String(data[i][4] || "").toLowerCase().trim();
        const rowZona = String(data[i][5] || "").trim();

        if ((rowEmail !== "" && rowEmail === queryLower) || (rowNome !== "" && rowNome.toLowerCase() === queryLower)) {
          userRole = rowCargo || "Sem Acesso";
          userEmail = rowEmail || userEmail;
          userZona = rowZona;
          break;
        }
      }
      // If not matched by email or name, check if identifier is directly a Cargo name
      if (userRole === "Sem Acesso" && query !== "") {
        for (let i = 1; i < data.length; i++) {
          const rowCargo = String(data[i][2] || "").trim();
          if (rowCargo.toLowerCase() === queryLower) {
            userRole = rowCargo;
            break;
          }
        }
      }
    }

    if (userRole === "Sem Acesso" && !query.includes("@") && query !== "") {
      userRole = query;
    }

    const roleLower = userRole.toLowerCase().trim();
    isLeader = cargosMap[roleLower] === true || roleLower.includes("encarregado") || roleLower.includes("chefe") || roleLower.includes("lider") || roleLower.includes("líder");

    let allowedModules = [];
    let permissoesMap = {};
    ALL_MODULES.forEach(m => { permissoesMap[m] = false; });

    const isAdmin = roleLower.includes("admin") || roleLower.includes("dire") || roleLower.includes("ceo") || roleLower.includes("gerente");
    const isCoord = roleLower.includes("coord") || roleLower.includes("engenh") || roleLower.includes("gestor") || roleLower.includes("comercial") || roleLower.includes("orçament") || roleLower.includes("orcament") || roleLower.includes("rh") || roleLower.includes("administrativ");
    const financialCloak = !(isAdmin || isCoord);

    let permSheet = ss.getSheetByName("DB-Permissoes");
    if (!permSheet) {
      permSheet = ss.insertSheet("DB-Permissoes");
      permSheet.appendRow(["Categoria"].concat(ALL_MODULES));
    }

    if (permSheet.getLastRow() > 0) {
      const pData = permSheet.getDataRange().getValues();
      const headers = pData[0];

      for (let i = 1; i < pData.length; i++) {
        if (String(pData[i][0]).toLowerCase().trim() === roleLower) {
          for (let j = 1; j < headers.length; j++) {
            const modKey = String(headers[j]).trim();
            const isAllowed = (pData[i][j] === true || String(pData[i][j]).toUpperCase() === "TRUE");
            if (modKey) {
              permissoesMap[modKey] = isAllowed;
              if (isAllowed) allowedModules.push(modKey);
            }
          }
          break;
        }
      }
    }

    // Default fallback modules for Encarregado / Team Leader if DB-Permissoes has no active checkboxes yet
    if (!isAdmin && allowedModules.length === 0 && (roleLower.includes("encarregado") || isLeader)) {
      const defaultFieldModules = ["obras", "terreno", "inventario-obra", "assiduidade", "guia-transporte", "despesas"];
      defaultFieldModules.forEach(m => {
        permissoesMap[m] = true;
        allowedModules.push(m);
      });
    }

    if (isAdmin && allowedModules.length === 0) {
      allowedModules = ALL_MODULES.slice();
      ALL_MODULES.forEach(m => { permissoesMap[m] = true; });
    }

    return Object.assign({}, permissoesMap, {
      email: userEmail || query,
      role: userRole,
      zona: userZona,
      isLeader: isLeader,
      financialCloak: financialCloak,
      modules: allowedModules,
      permissoes: permissoesMap,
      isAdmin: isAdmin
    });
  } catch(e) {
    console.log("Erro getUserPermissions: " + e);
    const isFallbackAdmin = userRole.toLowerCase().includes("admin") || userRole.toLowerCase().includes("dire");
    let fallbackMap = {};
    ALL_MODULES.forEach(m => { fallbackMap[m] = isFallbackAdmin; });
    return Object.assign({}, fallbackMap, {
      email: userEmail || query,
      role: userRole,
      zona: userZona,
      isLeader: isLeader,
      financialCloak: !isFallbackAdmin,
      modules: isFallbackAdmin ? ALL_MODULES : [],
      permissoes: fallbackMap,
      isAdmin: isFallbackAdmin
    });
  }
}


function getMyNotifications(userEmail) {
 try {
   const email = userEmail || "sistema@concretecare.pt"; // 🚀 THE FIX
   const perms = getUserPermissions(email); // 🚀 THE FIX: Pass email to internal function
   const role = String(perms.role).toLowerCase().trim();
  
   const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const sheet = ss.getSheetByName("DB-Notificacoes");
   if (!sheet || sheet.getLastRow() < 2) return { success: true, notifications: [], unreadCount: 0 };
  
   const data = sheet.getDataRange().getValues();
   let myNotifs = [];
  
   for (let i = data.length - 1; i >= 1; i--) {
     let rowDest = String(data[i][1]).toLowerCase().trim();
     let isRead = (data[i][4] === true || String(data[i][4]).toUpperCase() === "TRUE");
    
     if (!isRead) {
       let isForMe = false;
      
       if (perms.isAdmin) isForMe = true; 
       else if (rowDest === email.toLowerCase()) isForMe = true; 
       else if (rowDest === "todos") isForMe = true; 
       else if (role.includes("armaz") && rowDest.includes("armaz")) isForMe = true; 
       else if (role.includes("rh") && rowDest.includes("rh")) isForMe = true; 
       else if (role.includes("admin") && rowDest.includes("admin")) isForMe = true; 
       else if (role.includes("coord") && rowDest.includes("coord")) isForMe = true; 
       else if (role.includes("encarregado") && rowDest.includes("encarregado")) isForMe = true; 
      
       if (isForMe) {
         myNotifs.push({
           rowIdx: i + 1,
           timestamp: Utilities.formatDate(new Date(data[i][0]), "Europe/Lisbon", "dd/MM HH:mm"),
           titulo: data[i][2],
           mensagem: data[i][3],
           acao: data[i][5]
         });
       }
     }
   }
  
   return { success: true, notifications: myNotifs, unreadCount: myNotifs.length };
 } catch (e) {
   return { success: false, message: e.message };
 }
}

function markNotificationAsRead(rowIdx) {
 try {
   const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const sheet = ss.getSheetByName("DB-Notificacoes");
   sheet.getRange(rowIdx, 5).setValue(true); // Column E is 'Lida'
   return { success: true };
 } catch (e) {
   return { success: false, message: e.message };
 }
}

function markAllMyNotificationsAsRead(rowIndices) {
 try {
   const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const sheet = ss.getSheetByName("DB-Notificacoes");
   // Mark all provided rows as Read
   if(rowIndices && rowIndices.length > 0) {
     rowIndices.forEach(idx => {
        sheet.getRange(idx, 5).setValue(true);
     });
   }
   return { success: true };
 } catch (e) {
   return { success: false, message: e.message };
 }
}

// =========================================================
// 25. AUTOMATED REPORTS (DAILY & WEEKLY CRON JOBS)
// =========================================================

function getEmailsByRole(roleKeyword) {
 let emails = [];
 try {
   const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const colabSheet = ss.getSheetByName("DB-Colaboradores");
   if (colabSheet && colabSheet.getLastRow() > 1) {
     const data = colabSheet.getDataRange().getValues();
     for (let i = 1; i < data.length; i++) {
       let role = String(data[i][2]).toLowerCase().trim();
       let email = String(data[i][4]).toLowerCase().trim();
       if (email !== "" && role.includes(roleKeyword.toLowerCase())) {
         emails.push(email);
       }
     }
   }
 } catch (e) {}
 return [...new Set(emails)];
}

function sendDailyReports() {
 try {
   const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const regSheet = ss.getSheetByName("DB-Registo_Obra");
   if (!regSheet || regSheet.getLastRow() < 2) return;
  
   const data = regSheet.getDataRange().getValues();
   const todayStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy");
  
   let dailyLogs = [];
  
   // Find all records from today
   for (let i = 1; i < data.length; i++) {
     let rDate = String(data[i][3]).trim(); // Date string
     if (rDate === todayStr) {
       dailyLogs.push({
         obra: data[i][2], // ObraName
         nome: data[i][4], // Colaborador
         atividade: data[i][7], // Atividade
         estado: data[i][11], // Estado (e.g. Concluída, Suspensa)
         horas: data[i][10] || 0 // Horas gastas
       });
     }
   }
  
   if (dailyLogs.length === 0) return; // Nobody logged anything today
  
   // Format the email
   let htmlBody = `<div style="font-family: Arial, sans-serif; color: #333;">
                     <h2 style="color: #0056b3;">📊 Relatório Diário de Obra - ${todayStr}</h2>
                     <p>Resumo das atividades submetidas hoje através da App de Terreno:</p>
                     <table style="width: 100%; border-collapse: collapse; margin-top: 15px;">
                       <tr style="background-color: #f8f9fa; text-align: left;">
                         <th style="padding: 10px; border: 1px solid #ddd;">Obra</th>
                         <th style="padding: 10px; border: 1px solid #ddd;">Colaborador</th>
                         <th style="padding: 10px; border: 1px solid #ddd;">Atividade</th>
                         <th style="padding: 10px; border: 1px solid #ddd;">Estado</th>
                         <th style="padding: 10px; border: 1px solid #ddd;">Tempo (h)</th>
                       </tr>`;
                      
   dailyLogs.forEach(log => {
     let color = log.estado === "Concluída" ? "green" : (log.estado === "Suspensa" ? "red" : "#333");
     htmlBody += `<tr>
                   <td style="padding: 10px; border: 1px solid #ddd;"><strong>${log.obra}</strong></td>
                   <td style="padding: 10px; border: 1px solid #ddd;">${log.nome}</td>
                   <td style="padding: 10px; border: 1px solid #ddd;">${log.atividade}</td>
                   <td style="padding: 10px; border: 1px solid #ddd; color: ${color}; font-weight: bold;">${log.estado}</td>
                   <td style="padding: 10px; border: 1px solid #ddd; text-align: center;">${log.horas}</td>
                 </tr>`;
   });
   htmlBody += `</table><br><p><a href="${WEB_APP_URL}">Aceder ao Portal ConcreteCare</a></p></div>`;
  
   // Send to Coordinators and Foremen
   let coords = getEmailsByRole("coord");
   let admins = getEmailsByRole("admin");
   let recipients = [...new Set([...coords, ...admins])].join(",");
  
   if (recipients) {
     MailApp.sendEmail({
       to: recipients,
       subject: `📊 Relatório Diário de Obra - ${todayStr}`,
       htmlBody: htmlBody
     });
   }
 } catch (e) { console.log("Erro no Relatório Diário: " + e.message); }
 
 // Trigger absence cascade after daily reports
 dailyAbsenceDateCascade();
}

function sendWeeklyReports() {
 try {
   const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
   const obrasSheet = ss.getSheetByName("DB-Obras");
   if (!obrasSheet || obrasSheet.getLastRow() < 2) return;
  
   const data = obrasSheet.getDataRange().getValues();
  
   let htmlBody = `<div style="font-family: Arial, sans-serif; color: #333;">
                     <h2 style="color: #28a745;">📈 Ponto de Situação Semanal - Obras</h2>
                     <p>Resumo executivo do estado atual de todas as obras.</p>`;
                    
   let emExecucao = [];
   let planeamento = [];
   let concluidas = [];
  
   for (let i = 1; i < data.length; i++) {
     let estado = String(data[i][19]).trim(); // Kanban State
     let obraInfo = `<strong>${data[i][5]} - ${data[i][3]}</strong> (Cliente: ${data[i][2]})`;
    
     if (estado === "Em Execução") {
       emExecucao.push(`<li>${obraInfo} - <span style="color:#0056b3;">Progresso: ${data[i][18]}</span> | Enc: ${data[i][12] || 'N/D'}</li>`);
     } else if (estado === "Planeamento" || estado === "Garantia") {
       planeamento.push(`<li>${obraInfo} - <em>A aguardar preparação/início</em></li>`);
     } else if (estado === "Concluída" || estado === "Terminada") {
       concluidas.push(`<li>${obraInfo} - <span style="color:green;">Pronto para Faturação</span></li>`);
     }
   }
  
   if (emExecucao.length > 0) htmlBody += `<h3 style="color:#0056b3;">🏗️ Obras em Curso</h3><ul>${emExecucao.join('')}</ul>`;
   if (planeamento.length > 0) htmlBody += `<h3 style="color:#ffc107;">⏳ Planeamento / Pendentes</h3><ul>${planeamento.join('')}</ul>`;
   if (concluidas.length > 0) htmlBody += `<h3 style="color:#28a745;">✅ Obras Concluídas</h3><ul>${concluidas.join('')}</ul>`;
  
   htmlBody += `<br><p>Por favor, aceda ao ERP para gerir faturamentos e novos planeamentos: <a href="${WEB_APP_URL}">Portal ConcreteCare</a></p></div>`;
  
   // Send to Admins and Coordinators
   let admins = getEmailsByRole("admin");
   let coords = getEmailsByRole("coord");
   let recipients = [...new Set([...admins, ...coords])].join(",");
  
   if (recipients) {
     MailApp.sendEmail({
       to: recipients,
       subject: `📈 Ponto de Situação Semanal - Obras`,
       htmlBody: htmlBody
     });
   }
 } catch (e) { console.log("Erro no Relatório Semanal: " + e.message); }
}

// RUN THIS FUNCTION ONCE MANUALLY TO INSTALL THE AUTOMATIONS
function setupReportTriggers() {
 // Clear any existing triggers to avoid duplicates
 const triggers = ScriptApp.getProjectTriggers();
 for (let i = 0; i < triggers.length; i++) {
   let handler = triggers[i].getHandlerFunction();
   if (handler === "sendDailyReports" || handler === "sendWeeklyReports") {
     ScriptApp.deleteTrigger(triggers[i]);
   }
 }
  // Create Daily Trigger (Every Day at 18:00 / 6 PM)
 ScriptApp.newTrigger("sendDailyReports")
          .timeBased()
          .everyDays(1)
          .atHour(18)
          .create();
         
 // Create Weekly Trigger (Every Friday at 17:00 / 5 PM)
 ScriptApp.newTrigger("sendWeeklyReports")
          .timeBased()
          .onWeekDay(ScriptApp.WeekDay.FRIDAY)
          .atHour(17)
          .create();
         
 console.log("Triggers Automáticos instalados com sucesso!");
}

// =========================================================
// 26. CONFIGURAÇÕES (SETTINGS & MASTER DATA)
// =========================================================

function getConfigCargos() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB-Cargos");
    if (!sheet || sheet.getLastRow() < 2) return { success: true, cargos: [] };

    const data = sheet.getDataRange().getValues();
    let cargos = [];
    
    for (let i = 1; i < data.length; i++) {
      if (data[i][0] && data[i][1]) {
        cargos.push({ id: String(data[i][0]).trim(), nome: String(data[i][1]).trim() });
      }
    }
    return { success: true, cargos: cargos };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function saveNewCargo(cargoNome) {
  try {
    if (!cargoNome || cargoNome.trim() === "") throw new Error("O nome do cargo não pode estar vazio.");
    
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB-Cargos");
    if (!sheet) throw new Error("Aba DB-Cargos não encontrada na base de dados.");

    const newId = "CRG-" + new Date().getTime(); // Automatically generates the unique ID
    sheet.appendRow([newId, cargoNome.trim()]);

    return { success: true, message: "Novo Cargo adicionado com sucesso!" };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// =================================================================
// RGPD / CNPD - GPS CONSENT ENGINE (MAIN ERP)
// =================================================================

function checkUserGPSConsentERP(identificador) {
  try {
    if (!identificador) return { consented: true }; // Prevent blocking if no user is provided yet
    
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    
    if (!colabSheet) return { consented: false };
    
    const data = colabSheet.getDataRange().getValues();
    const target = String(identificador).trim().toLowerCase();

    for (let i = 1; i < data.length; i++) {
      let nome = String(data[i][1]).trim().toLowerCase();
      let email = String(data[i][4]).trim().toLowerCase();

      if (nome === target || (email !== "" && email === target)) {
        // Coluna I (Index 8) holds the consent timestamp
        let consentValue = String(data[i][8] || "").trim();
        if (consentValue !== "") {
          return { consented: true, timestamp: consentValue };
        }
        return { consented: false };
      }
    }
    return { consented: false };
  } catch (e) {
    return { consented: false, message: e.message };
  }
}

function saveGPSConsentERP(identificador) {
  try {
    if (!identificador) return { success: false, message: "Identificador não fornecido." };

    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const colabSheet = ss.getSheetByName("DB-Colaboradores");
    const data = colabSheet.getDataRange().getValues();
    
    // Check if header exists in Column I, if not, create it
    if (String(data[0][8] || "").trim() === "") {
        colabSheet.getRange(1, 9).setValue("Consentimento_GPS_RGPD");
    }

    const timestamp = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy HH:mm:ss");
    const target = String(identificador).trim().toLowerCase();

    for (let i = 1; i < data.length; i++) {
      let nome = String(data[i][1]).trim().toLowerCase();
      let email = String(data[i][4]).trim().toLowerCase();

      if (nome === target || (email !== "" && email === target)) {
        colabSheet.getRange(i + 1, 9).setValue("Aceite em: " + timestamp + " via ERP");
        return { success: true };
      }
    }
    return { success: false, message: "Colaborador não encontrado na base de dados." };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// ==========================================
// 📥 DIGITAL TAKEOFF: GUARDAR PLANTA E MATEMÁTICA
// ==========================================

function saveDigitalTakeoff(payload) {
  try {
    const projectName = payload.projeto;
    const medicoes = payload.medicoes;
    const imageBase64 = payload.imagemBase64;
    const timestamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");
    
    let imageUrl = "";

    // 1. SAFE DRIVE SAVE (No more crashing if the folder is missing!)
    try {
      if (imageBase64 && imageBase64.includes(",")) {
        let targetFolder = null;
        const folders = DriveApp.searchFolders("title contains '" + projectName.replace(/'/g, "\\'") + "' and mimeType = 'application/vnd.google-apps.folder'");
        
        if (folders.hasNext()) {
          const projectFolder = folders.next();
          const subFolders = projectFolder.searchFolders("title = '02_Plantas_e_Medicoes'");
          targetFolder = subFolders.hasNext() ? subFolders.next() : projectFolder.createFolder("02_Plantas_e_Medicoes");
        }
        
        // Only try to save the picture if we successfully found/created the folder
        if (targetFolder) {
          const base64Data = imageBase64.split(",")[1];
          const blob = Utilities.newBlob(Utilities.base64Decode(base64Data), 'image/jpeg', 'Planta_Medida_' + timestamp.replace(/[:\/ ]/g, "_") + '.jpg');
          const savedImage = targetFolder.createFile(blob);
          imageUrl = savedImage.getUrl();
        }
      }
    } catch(driveError) {
      // If Drive fails for any permissions/path reason, we silently catch it so the DB save still works!
      console.warn("Aviso Drive: Não foi possível guardar a imagem.", driveError);
    }

    // 2. SAVE DIRECTLY TO DATABASE (Google Sheets)
    // Connect to the main CRM DB
    const dbId = typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E";
    const crmSs = SpreadsheetApp.openById(dbId);
    
    let medSheet = crmSs.getSheetByName("DB-Medicoes");
    
    // Auto-create the table if it's the very first time!
    if (!medSheet) {
      medSheet = crmSs.insertSheet("DB-Medicoes");
      medSheet.appendRow(["Data", "Processo", "Categoria", "Descrição", "Volume (m3)", "Área (m2)", "Perímetro (ml)", "Link Planta"]);
      medSheet.getRange("A1:H1").setFontWeight("bold").setBackground("#d9edf7");
      medSheet.setFrozenRows(1);
    }
    
    // 3. Inject each measurement as a row in the Database!
    medicoes.forEach(m => {
      medSheet.appendRow([
        timestamp,
        projectName,
        m.categoria,
        m.descricao,
        m.m3,
        m.m2,
        m.ml,
        imageUrl || "Sem Imagem"
      ]);
    });

    return { 
      success: true, 
      message: "Medições guardadas com sucesso na Base de Dados!",
      url: imageUrl
    };
    
  } catch (error) {
    return { success: false, message: error.message };
  }
}

// ==========================================
// 📥 VISTORIAS: GUARDAR FOTOS E CROQUI NO DRIVE
// ==========================================

function saveVistoriaDrive(payload) {
  try {
    const projectName = payload.projeto;
    const croquiBase64 = payload.croqui;
    const fotosBase64 = payload.fotos || [];
    
    // 1. Point directly to the new 01.04 - Processos Root Folder
    const rootFolder = DriveApp.getFolderById(typeof PROCESSOS_ROOT_FOLDER_ID !== 'undefined' ? PROCESSOS_ROOT_FOLDER_ID : "1DXrLQsa3S_HowyIoGZddcjGTMqEDzScU");
    let projectFolder = null;
    
    // 2. Find or Create the Process Folder
    const safeProjectName = projectName.replace(/'/g, "\\'");
    const processSearch = rootFolder.searchFolders(`title = '${safeProjectName}' and trashed = false`);
    
    if (processSearch.hasNext()) {
      projectFolder = processSearch.next();
    } else {
      projectFolder = rootFolder.createFolder(projectName);
    }
    
    // 3. Ensure all 3 required subfolders exist inside this Process Folder
    const subFoldersToEnsure = ["1 - Fotos Terreno", "2 - Plantas e Medições", "3 - Autos e Entregas"];
    let fotosFolder = null;

    subFoldersToEnsure.forEach(folderName => {
      let search = projectFolder.searchFolders(`title = '${folderName}' and trashed = false`);
      let foundFolder = null;
      if (search.hasNext()) {
        foundFolder = search.next();
      } else {
        foundFolder = projectFolder.createFolder(folderName);
      }
      // Keep a reference to the Fotos folder to save the images
      if (folderName === "1 - Fotos Terreno") {
        fotosFolder = foundFolder;
        // Ensures the folder is readable for the UI
        fotosFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      }
    });

    const timestamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyyMMdd_HHmmss");
    let filesSaved = 0;

    // 4. Save the Sketch (Croqui) into '1 - Fotos Terreno'
    if (croquiBase64 && croquiBase64.includes(",")) {
      const base64Data = croquiBase64.split(",")[1];
      const blob = Utilities.newBlob(Utilities.base64Decode(base64Data), 'image/jpeg', 'Croqui_Vistoria_' + timestamp + '.jpg');
      const newFile = fotosFolder.createFile(blob);
      newFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      filesSaved++;
    }

    // 5. Save the Gallery Photos & Videos into '1 - Fotos Terreno'
    for (let i = 0; i < fotosBase64.length; i++) {
      if (fotosBase64[i] && fotosBase64[i].includes(",")) {
        const header = fotosBase64[i].split(",")[0] || "";
        const base64Data = fotosBase64[i].split(",")[1];
        const isVideo = header.includes("data:video");
        const mimeType = isVideo ? (header.includes("video/quicktime") ? "video/quicktime" : "video/mp4") : "image/jpeg";
        const ext = isVideo ? (header.includes("video/quicktime") ? ".mov" : ".mp4") : ".jpg";
        const prefix = isVideo ? "Video_Local_" : "Foto_Local_";
        const blob = Utilities.newBlob(Utilities.base64Decode(base64Data), mimeType, prefix + timestamp + '_media' + (i+1) + ext);
        const newFile = fotosFolder.createFile(blob);
        newFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        filesSaved++;
      }
    }

    return { 
      success: true, 
      message: "Processo estruturado e Vistoria guardada! (" + filesSaved + " ficheiros)"
    };
    
  } catch (error) {
    return { success: false, message: error.message };
  }
}

function saveNewLocation(tipo, nome) {
  try {
    const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const locSheet = ss.getSheetByName("DB-Locations");
    if (!locSheet) throw new Error("Aba DB-Locations não encontrada no Inventário.");

    const data = locSheet.getDataRange().getValues();
    let maxId = 0;
    
    // Determine the prefix based on the dropdown choice
    const prefix = (tipo === "Van") ? "VAN-" : "LOC-";

    // Scan for the highest existing ID with that prefix
    for (let i = 1; i < data.length; i++) {
      let idStr = String(data[i][0]).trim();
      if (idStr.startsWith(prefix)) {
        let num = parseInt(idStr.replace(prefix, ""), 10);
        if (!isNaN(num) && num > maxId) maxId = num;
      }
    }

    // Generate the new formatted ID (e.g., VAN-004)
    const newId = prefix + String(maxId + 1).padStart(3, '0');
    
    // Inject the perfect row
    locSheet.appendRow([
      newId,                                                  // Col A: ID
      tipo,                                                   // Col B: Type (Van or Warehouse)
      nome.trim(),                                            // Col C: Name
      "Active",                                               // Col D: Status
      "CONCRETECARE LDA",                                     // Col E: Entidade
      "518 494 071",                                          // Col F: NIF
      "Rua Terceira Idade 155 Arm 2, 2645-260 Alcabideche",   // Col G: HQ Address
      "Rua Terceira Idade 155 Arm 2, 2645-260 Alcabideche"    // Col H: Local/Discharge Address
    ]);

    return { success: true, newId: newId };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function getConfigLocais() {
  try {
    const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const sheet = ss.getSheetByName("DB-Locations");
    if (!sheet) throw new Error("Aba DB-Locations não encontrada no Inventário.");

    const data = sheet.getDataRange().getValues();
    const locais = [];

    // Loop through the data (skipping the header row)
    for (let i = 1; i < data.length; i++) {
      const id = String(data[i][0]).trim();
      const tipo = String(data[i][1]).trim();
      const nome = String(data[i][2]).trim();
      const status = String(data[i][3]).trim();

      // 🚀 FIX: Now it looks for "Fixed" AND "Warehouse"
      if ((tipo === "Van" || tipo === "Warehouse" || tipo === "Fixed") && status !== "Closed" && status !== "Inativo") {
        locais.push({
          id: id,
          tipo: tipo,
          nome: nome
        });
      }
    }

    return { success: true, data: locais };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function getConfigPagamentos() {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB_Condicoes_Pagamento");
    
    if (!sheet) {
      throw new Error("Aba DB_Condicoes_Pagamento não encontrada.");
    }
    
    if (sheet.getLastRow() < 2) {
      return { success: true, data: [] };
    }

    const data = sheet.getDataRange().getValues();
    const pagamentos = [];
    
    // Loop through the data (skipping the header row)
    for (let i = 1; i < data.length; i++) {
      const id = String(data[i][0] || "").trim();
      const opcaoCurta = String(data[i][1] || "").trim();
      const textoLongo = String(data[i][2] || "").trim();
      const wtsAplicaveis = String(data[i][3] || "").trim();
      const wtsDefeito = String(data[i][4] || "").trim();

      // Only add rows that have at least an ID and a Short Name
      if (id !== "" && opcaoCurta !== "") {
        pagamentos.push({
          id: id,
          opcaoCurta: opcaoCurta,
          textoLongo: textoLongo,
          wtsAplicaveis: wtsAplicaveis,
          wtsDefeito: wtsDefeito
        });
      }
    }
    
    return { success: true, data: pagamentos };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function saveCondicaoPagamentoBackend(payload) {
  try {
    const ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
    const sheet = ss.getSheetByName("DB_Condicoes_Pagamento");
    
    if (!sheet) {
      throw new Error("Aba DB_Condicoes_Pagamento não encontrada.");
    }

    const data = sheet.getDataRange().getValues();
    
    // If the payload has an ID, we are EDITING an existing row
    if (payload.id && payload.id !== 'NOVO' && payload.id !== '') {
      let rowIndex = -1;
      // Loop through data to find the matching ID (skip header row 0)
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() === payload.id) {
          rowIndex = i + 1; // +1 because Google Sheets rows are 1-indexed
          break;
        }
      }
      
      if (rowIndex !== -1) {
        // Update the existing row
        sheet.getRange(rowIndex, 2).setValue(payload.opcaoCurta);
        sheet.getRange(rowIndex, 3).setValue(payload.textoLongo);
        sheet.getRange(rowIndex, 4).setValue(payload.wtsAplicaveis);
        sheet.getRange(rowIndex, 5).setValue(payload.wtsDefeito);
        return { success: true, message: "Condição atualizada com sucesso." };
      } else {
        throw new Error("Registo com o ID fornecido não encontrado na base de dados.");
      }
    } 
    // If no ID, we are CREATING a new row
    else {
      // Generate a new sequential ID (e.g., PAY-001, PAY-002)
      let newIdNumber = 1;
      if (data.length > 1) {
        // Find the highest existing ID number
        for (let i = 1; i < data.length; i++) {
          const currentIdStr = String(data[i][0] || "").trim();
          if (currentIdStr.startsWith('PAY-')) {
            const num = parseInt(currentIdStr.replace('PAY-', ''), 10);
            if (!isNaN(num) && num >= newIdNumber) {
              newIdNumber = num + 1;
            }
          }
        }
      }
      
      // Format the new ID to always have 3 digits (e.g., PAY-005)
      const newId = 'PAY-' + String(newIdNumber).padStart(3, '0');
      
      // Append the new row to the bottom of the sheet
      sheet.appendRow([
        newId,
        payload.opcaoCurta,
        payload.textoLongo,
        payload.wtsAplicaveis,
        payload.wtsDefeito
      ]);
      
      return { success: true, message: "Nova condição criada com sucesso." };
    }
    
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function inativarLocalizacao(id) {
  try {
    const ss = SpreadsheetApp.openById(INVENTORY_DB_ID);
    const sheet = ss.getSheetByName("DB-Locations");
    if (!sheet) throw new Error("Aba DB-Locations não encontrada no Inventário.");

    const data = sheet.getDataRange().getValues();
    let rowIndex = -1;

    // Loop through the data to find the matching ID in Column A
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === id.trim()) {
        rowIndex = i + 1; // +1 because arrays start at 0 but sheet rows start at 1
        break;
      }
    }

    if (rowIndex === -1) {
      throw new Error(`A localização ${id} não foi encontrada na base de dados.`);
    }

    // Column D (4) is the Status column. Change it to "Inativo"
    sheet.getRange(rowIndex, 4).setValue("Inativo");

    return { success: true };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// =================================================================
// 🚀 MASTER AUTHENTICATION ENGINE (LOGIN & COOKIES)
// =================================================================

function getAuthDropdownNomes() {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Colaboradores");
    const data = sheet.getDataRange().getValues();
    let nomes = [];
    for (let i = 1; i < data.length; i++) {
      let n = String(data[i][1]).trim(); 
      if (n) nomes.push(n);
    }
    return nomes.sort();
  } catch(e) { return []; }
}

function validarLoginColaborador(nome, pin, deviceId) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    
    // 1. First, build the "Leader Map" from DB-Cargos
    const cargosSheet = ss.getSheetByName("DB-Cargos");
    let cargosMap = {};
    if (cargosSheet && cargosSheet.getLastRow() > 1) {
       const cData = cargosSheet.getDataRange().getValues();
       for(let c = 1; c < cData.length; c++) {
          let cName = String(cData[c][1]).trim().toLowerCase();  // Column B
          let cLider = String(cData[c][3]).trim().toLowerCase(); // Column D
          cargosMap[cName] = (cLider === "sim");
       }
    }

    // 2. Now check the actual user trying to log in
    const sheet = ss.getSheetByName("DB-Colaboradores");
    const data = sheet.getDataRange().getValues();

    for (let i = 1; i < data.length; i++) {
      let dbNome = String(data[i][1]).trim();
      let dbCargo = String(data[i][2]).trim();
      let dbPin = String(data[i][3]).trim();
      let dbEmail = String(data[i][4] || "").trim();
      let dbZona = String(data[i][5] || "").trim();
      let dbDeviceId = String(data[i][9] || "").trim(); // Column J = index 9 

      if (dbNome === nome) {
        // 🚀 THE MAGIC: Instantly check if this role is marked "Sim" in DB-Cargos
        let cLower = dbCargo.toLowerCase();
        let isLeaderFlag = cargosMap[cLower] === true || cLower.includes("encarregado") || cLower.includes("chefe") || cLower.includes("lider") || cLower.includes("líder");
        let isAdminOrCoord = cLower.includes("admin") || cLower.includes("dire") || cLower.includes("coord") || cLower.includes("engenh") || cLower.includes("comercial");
        let financialCloak = !isAdminOrCoord;

        // Case 1: Auto-login via Device Cookie (PIN bypassed!)
        if (deviceId && deviceId === dbDeviceId && dbDeviceId !== "") {
           return { success: true, nome: dbNome, cargo: dbCargo, email: dbEmail, zona: dbZona, isLeader: isLeaderFlag, financialCloak: financialCloak, method: "cookie" };
        }
        
        // Case 2: Manual Login via PIN
        if (pin !== "" && pin === dbPin) {
           // Success! Update Device ID so tomorrow they auto-login
           if (deviceId && deviceId !== dbDeviceId) {
              sheet.getRange(i + 1, 10).setValue(deviceId);
           }
           return { success: true, nome: dbNome, cargo: dbCargo, email: dbEmail, zona: dbZona, isLeader: isLeaderFlag, financialCloak: financialCloak, method: "pin" };
        }
        
        return { success: false, message: "PIN incorreto ou dispositivo não reconhecido." };
      }
    }
    return { success: false, message: "Colaborador não encontrado." };
  } catch(e) { return { success: false, message: "Erro no servidor: " + e.message }; }
}

// =================================================================
// 🚀 ADMIN AUTHENTICATION ENGINE
// =================================================================
function validarLoginAdmin(email, password) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Colaboradores");
    const data = sheet.getDataRange().getValues();

    const cargosSheet = ss.getSheetByName("DB-Cargos");
    let cargosMap = {};
    if (cargosSheet && cargosSheet.getLastRow() > 1) {
       const cData = cargosSheet.getDataRange().getValues();
       for(let c = 1; c < cData.length; c++) {
          let cName = String(cData[c][1] || "").trim().toLowerCase();
          let cLider = String(cData[c][3] || "").trim().toLowerCase();
          if (cName) cargosMap[cName] = (cLider === "sim");
       }
    }

    for (let i = 1; i < data.length; i++) {
      let dbEmail = String(data[i][4]).trim().toLowerCase(); // Coluna E (Index 4)
      let dbCargo = String(data[i][2]).trim();               // Coluna C (Index 2)
      let dbZona = String(data[i][5] || "").trim();          // Coluna F (Index 5)
      let dbPass = String(data[i][10] || "").trim();         // Coluna K (Index 10) - PASSWORD

      if (dbEmail === email.toLowerCase()) {
        if (dbPass !== "" && dbPass === password) {
           let cLower = dbCargo.toLowerCase();
           let isLeaderFlag = cargosMap[cLower] === true || cLower.includes("encarregado") || cLower.includes("chefe") || cLower.includes("lider") || cLower.includes("líder");
           let isAdminOrCoord = cLower.includes("admin") || cLower.includes("dire") || cLower.includes("coord") || cLower.includes("engenh") || cLower.includes("comercial");
           // 🚀 THE FIX: Unified Identity Model
           // Anyone with a valid password can log in. The frontend will dynamically 
           // build their sidebar based on the DB-Permissoes matrix!
           return { success: true, nome: String(data[i][1]).trim(), cargo: dbCargo, email: dbEmail, zona: dbZona, isLeader: isLeaderFlag, financialCloak: !isAdminOrCoord };

        } else {
           return { success: false, message: "Palavra-passe incorreta." };
        }
      }
    }
    return { success: false, message: "Email não encontrado na base de dados." };
  } catch(e) { 
    return { success: false, message: "Erro no servidor: " + e.message }; 
  }
}

// =================================================================
// RELÓGIO DE PONTO - SEDE (OFFICE APP) via DB-Registos
// =================================================================

function autoClockInOffice(nome, email) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Registos");
    if (!sheet) return "Erro: DB-Registos não encontrada.";
    
    const now = new Date();
    const todayStr = Utilities.formatDate(now, "Europe/Lisbon", "dd/MM/yyyy");
    
    // Check if this person already clocked an "Entrada" today
    const data = sheet.getDataRange().getValues();
    for (let i = data.length - 1; i >= 1; i--) {
        let rowDateObj = data[i][0];
        let rowDataStr = "";
        
        if (rowDateObj instanceof Date) {
            rowDataStr = Utilities.formatDate(rowDateObj, "Europe/Lisbon", "dd/MM/yyyy");
        } else if (rowDateObj) {
            try { rowDataStr = Utilities.formatDate(new Date(rowDateObj), "Europe/Lisbon", "dd/MM/yyyy"); } 
            catch(e) { rowDataStr = String(rowDateObj).split(" ")[0]; }
        }
        
        let rowNome = String(data[i][1]).trim();
        let rowEvento = String(data[i][4]).trim();
        
        // If we find an Entrada for today, stop. We don't want duplicates!
        if (rowNome === nome && rowDataStr === todayStr && rowEvento === "Entrada") {
            return "Já registado hoje.";
        }
    }
    
    // If no Entrada exists for today, log it perfectly matched to DB-Registos columns
    const timestampStr = Utilities.formatDate(now, "Europe/Lisbon", "MM/dd/yyyy HH:mm:ss"); 
    sheet.appendRow([
        timestampStr,           // Data/Hora
        nome,                   // Colaborador
        email || "",            // Email
        "Estaleiro / Sede",     // Obra
        "Entrada",              // Evento
        "N/A",                  // Coordenadas
        "N/A",                  // Link Mapa
        "",                     // Distância
        "✅ Remoto / Sede",      // Status
        ""                      // Alocação Diária
    ]);
    return "Entrada registada com sucesso.";
  } catch(e) {
    return e.message;
  }
}

function registerClockOutOffice(nome, email) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Registos");
    if (!sheet) return "Erro: DB-Registos não encontrada.";
    
    const now = new Date();
    const timestampStr = Utilities.formatDate(now, "Europe/Lisbon", "MM/dd/yyyy HH:mm:ss");
    
    sheet.appendRow([
        timestampStr,           // Data/Hora
        nome,                   // Colaborador
        email || "",            // Email
        "Estaleiro / Sede",     // Obra
        "Saída",                // Evento
        "N/A",                  // Coordenadas
        "N/A",                  // Link Mapa
        "",                     // Distância
        "✅ Remoto / Sede",      // Status
        ""                      // Alocação Diária
    ]);
    return "Saída registada";
  } catch(e) {
    return e.message;
  }
}

// =================================================================
// 🚀 SMART GATE HELPER: BUSCA O PIN SECRETAMENTE (SEAMLESS OPTION B)
// =================================================================
function getUserPinSeamless(nome) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Colaboradores");
    const data = sheet.getDataRange().getValues();
    
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][1]).trim() === nome) {
        return String(data[i][3]).trim(); // A Coluna D (índice 3) é onde está o PIN
      }
    }
    return "0000"; // Failsafe caso não tenha PIN
  } catch(e) {
    return "0000";
  }
}

/**
 * 🚀 Fetches the exact permissions array for a specific job title (Cargo)
 */
function getCargoPermissions(cargo) {
  try {
    let allData = getPermissionsMatrix();
    let userPerms = allData.matrix.find(p => p.categoria.toLowerCase() === String(cargo).trim().toLowerCase());
    return userPerms ? userPerms.permissoes : null;
  } catch (e) {
    return null;
  }
}

/**
 * 🚀 Overwrites the user's password in DB-Colaboradores (Column K / Index 10)
 */
function atualizarPasswordColaborador(email, newPassword) {
  try {
    if (!email || email === "") throw new Error("Email não identificado.");
    
    const db = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = db.getSheetByName("DB-Colaboradores");
    if (!sheet) throw new Error("Aba DB-Colaboradores não encontrada.");

    const data = sheet.getDataRange().getValues();
    let targetRow = -1;

    // Search for the exact email match (Column E is index 4)
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][4]).trim().toLowerCase() === email.toLowerCase()) {
        targetRow = i + 1; // +1 because array is 0-indexed, rows are 1-indexed
        break;
      }
    }

    if (targetRow === -1) {
      throw new Error("Utilizador não encontrado na base de dados.");
    }

    // Column K is the 11th column
    sheet.getRange(targetRow, 11).setValue(newPassword);

    return { success: true, message: "Palavra-passe atualizada com sucesso." };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// =================================================================================
// 🚚 LOGÍSTICA E DESLOCAÇÕES (CUSTOS) - MASTER DB
// =================================================================================

function getConfigLogistica() {
    try {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const sheet = ss.getSheetByName('Config_Logistica');
        
        if (!sheet) {
            throw new Error("A aba 'Config_Logistica' não foi encontrada na Master DB.");
        }

        // Read values from Row 2
        // B=Alimentação(2), C=Alojamento(3), D=Km(4)
        const alimentacao = parseFloat(sheet.getRange(2, 2).getValue()) || 25.00;
        const alojamento = parseFloat(sheet.getRange(2, 3).getValue()) || 75.00;
        const km = parseFloat(sheet.getRange(2, 4).getValue()) || 0.40;

        return {
            success: true,
            data: {
                alimentacao: alimentacao,
                alojamento: alojamento,
                km: km
            }
        };
    } catch (e) {
        return { success: false, error: e.toString() };
    }
}

function saveConfigLogistica(payload) {
    try {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const sheet = ss.getSheetByName('Config_Logistica');
        
        if (!sheet) {
            throw new Error("A aba 'Config_Logistica' não foi encontrada na Master DB.");
        }

        // Write the new values to Row 2
        sheet.getRange(2, 2).setValue(payload.alimentacao);
        sheet.getRange(2, 3).setValue(payload.alojamento);
        sheet.getRange(2, 4).setValue(payload.km);
        
        // Update the "Last_Updated" timestamp in column E
        sheet.getRange(2, 5).setValue(new Date()); 

        return { success: true };
    } catch (e) {
        return { success: false, error: e.toString() };
    }
}

function buildMasterIDMap() {
  // 1. List all your frontend HTML files
  const htmlFiles = ['Index_Transfer', 'JS_Main', 'JS_Core', 'JS_CRM', 'JS_UI', 'CSS_Global'];
  let idMap = [];

  htmlFiles.forEach(fileName => {
    try {
      // 2. Read the raw code of the file
      const content = HtmlService.createHtmlOutputFromFile(fileName).getContent();
      
      // 3. Regex to aggressively hunt down id="anything" or id='anything'
      const regex = /id=["']([^"']+)["']/g;
      let match;
      
      while ((match = regex.exec(content)) !== null) {
        idMap.push([fileName, match[1]]); // Store [FileName, ID_Name]
      }
    } catch (e) {
      Logger.log("Could not scan file (might not exist): " + fileName);
    }
  });

  // 4. Remove duplicates (in case an ID is manipulated multiple times in JS)
  let uniqueIds = {};
  idMap.forEach(item => {
    if (!uniqueIds[item[1]]) {
      uniqueIds[item[1]] = item[0];
    }
  });

  // 5. Format the data for Google Sheets
  let finalData = [["File Location", "HTML Element ID"]];
  for (let id in uniqueIds) {
    finalData.push([uniqueIds[id], id]);
  }

  // 6. Create a brand new Google Sheet automatically
  const ss = SpreadsheetApp.create("🗺️ ERP Master ID Map - Auto Generated");
  const sheet = ss.getActiveSheet();
  
  // Format the headers
  sheet.getRange(1, 1, 1, 2).setFontWeight("bold").setBackground("#d9ead3");
  sheet.getRange(1, 1, finalData.length, 2).setValues(finalData);
  sheet.autoResizeColumns(1, 2);

  // 7. Output the link so you can click it!
  Logger.log("✅ Master ID Map generated successfully!");
  Logger.log("🔗 CLICK HERE TO OPEN IT: " + ss.getUrl());
}

// ==========================================
// FETCH ATIVIDADES PARA CONFIGURADOR (DB-Atividades)
// ==========================================
function getAtividadesList() {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName('DB-Atividades');
    if (!sheet) return { success: false, message: "Aba DB-Atividades não encontrada." };

    const data = sheet.getDataRange().getValues();
    data.shift(); // Remove headers

    const atividades = [];
    data.forEach(row => {
      if (row[0] && String(row[0]).trim() !== "") {
        atividades.push({
          codigo: String(row[0]).trim(),
          descricao: String(row[1]).trim()
        });
      }
    });

    return { success: true, data: atividades };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// ==========================================
// APAGAR PERGUNTA DA CHECKLIST BASE
// ==========================================
function deleteChecklistBackend(pergunta) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName('DB-Checklist');
    
    if (!sheet) return { success: false, message: "Aba 'DB-Checklist' não encontrada." };

    const data = sheet.getDataRange().getValues();
    
    // Loop through rows to find the exact question (starting at index 1 to skip headers)
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === pergunta.trim()) {
        sheet.deleteRow(i + 1); // +1 because array is 0-indexed but sheet rows are 1-indexed
        return { success: true };
      }
    }
    
    return { success: false, message: "Pergunta não encontrada na base de dados." };
  } catch (e) {
    return { success: false, message: e.message };
  }
}
function forceFix26593_DB() {
  const targetStatus = "Adjudicadas";
  const searchId = "26593";
  let logs = [];
  
  try {
    const ssProp = SpreadsheetApp.openById("1T9Kmx3PiZ347-2VEwqIQSOTFjK_zGJFMtq8L6hwbic4");
    const sheetVal = ssProp.getSheetByName("DB-Propostas_Valores");
    const dataVal = sheetVal.getDataRange().getValues();
    const cEst = dataVal[0].findIndex(h => String(h).trim().toLowerCase().includes('estado')) > -1 ? dataVal[0].findIndex(h => String(h).trim().toLowerCase().includes('estado')) : 4;
    for (let i = dataVal.length - 1; i > 0; i--) {
        let rowId = String(dataVal[i][0]).trim().toLowerCase();
        if (rowId.includes(searchId)) {
            if (String(dataVal[i][cEst]).trim() !== targetStatus) {
                sheetVal.getRange(i + 1, cEst + 1).setValue(targetStatus); 
                logs.push("Fixed Prop row " + (i+1));
            }
        }
    }
  } catch(e) { logs.push("Err prop: " + e.message); }

  try {
    const pipeSs = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
    const pipeSheet = pipeSs.getSheetByName("Pipeline");
    const pipeData = pipeSheet.getDataRange().getValues();
    for(let i = pipeData.length - 1; i >= 1; i--) {
        let rowPc = String(pipeData[i][1]).trim().toLowerCase();
        let rowObra = String(pipeData[i][5]).trim().toLowerCase();
        if (rowPc.includes(searchId) || rowObra.includes(searchId)) {
            if (String(pipeData[i][0]).trim() !== targetStatus) {
                pipeSheet.getRange(i + 1, 1).setValue(targetStatus); 
                logs.push("Fixed Pipe row " + (i+1));
            }
        }
    }
  } catch(e) { logs.push("Err pipe: " + e.message); }

  try {
    const ssObras = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheetObras = ssObras.getSheetByName("DB-Obras");
    const obrasData = sheetObras.getDataRange().getValues();
    for(let i = 1; i < obrasData.length; i++) {
        let rowId = String(obrasData[i][0]).trim().toLowerCase();
        let rowPc = String(obrasData[i][4]).trim().toLowerCase();
        let rowObraId = String(obrasData[i][5]).trim().toLowerCase();
        if(rowPc.includes(searchId) || rowObraId.includes(searchId) || rowId.includes(searchId)) {
            if (String(obrasData[i][20]).trim() !== targetStatus) {
                sheetObras.getRange(i+1, 21).setValue(targetStatus); 
                let pcReferencia = String(obrasData[i][4]).trim();
                if (typeof syncObraStateToPipeline === 'function') syncObraStateToPipeline(pcReferencia, targetStatus);
                logs.push("Fixed Obras row " + (i+1));
            }
        }
    }
  } catch(e) { logs.push("Err obras: " + e.message); }

  return logs.join(", ");
}

function forceFix26593_V2() {
  const targetStatus = "Adjudicadas";
  const searchId = "26593";
  let logs = [];
  
  // Obras DB Only check
  try {
    const ssObras = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheetObras = ssObras.getSheetByName("DB-Obras");
    const obrasData = sheetObras.getDataRange().getValues();
    for(let i = 1; i < obrasData.length; i++) {
        let rowId = String(obrasData[i][0]).trim().toLowerCase();
        let rowPc = String(obrasData[i][4]).trim().toLowerCase();
        let rowObraId = String(obrasData[i][5]).trim().toLowerCase();
        let projectName = String(obrasData[i][2]).trim().toLowerCase(); // Antoine
        
        if(rowPc.includes(searchId) || rowObraId.includes(searchId) || rowId.includes(searchId) || projectName.includes("antoin")) {
            sheetObras.getRange(i+1, 21).setValue(targetStatus); 
            let pcReferencia = String(obrasData[i][4]).trim();
            if (typeof syncObraStateToPipeline === 'function') syncObraStateToPipeline(pcReferencia, targetStatus);
            logs.push("Fixed Obras row " + (i+1));
        }
    }
  } catch(e) { logs.push("Err obras: " + e.message); }

  return logs.join(", ");
}

function getColaboradorHeadersAndData(nome) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Colaboradores");
    if (!sheet) return { success: false, message: "Sheet DB-Colaboradores não encontrada." };
    const data = sheet.getDataRange().getValues();
    const headers = (data[0] || []).map(h => String(h || "").trim());
    let rowData = null;
    let rowIndex = -1;
    const targetNome = String(nome || "").trim().toLowerCase();
    for (let i = 1; i < data.length; i++) {
       if (String(data[i][1] || "").trim().toLowerCase() === targetNome) {
          // Sanitize Date objects so google.script.run never returns null
          rowData = data[i].map(cell => {
             if (cell instanceof Date) {
                try { return Utilities.formatDate(cell, "Europe/Lisbon", "dd/MM/yyyy"); }
                catch (err) { return String(cell); }
             }
             return cell;
          });
          rowIndex = i + 1;
          break;
       }
    }
    if (!rowData) return { success: false, message: "Colaborador não encontrado em DB-Colaboradores." };
    return { success: true, headers: headers, data: rowData, rowIndex: rowIndex };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function updateColaboradorData(rowIndex, rowDataArray) {
  try {
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Colaboradores");
    if (!sheet) return { success: false, message: "Sheet DB-Colaboradores não encontrada." };
    // Assuming rowDataArray maps directly to columns starting at A
    sheet.getRange(rowIndex, 1, 1, rowDataArray.length).setValues([rowDataArray]);
    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function saveWorkerProfileBackend(payload) {
  try {
    if (!payload) return { success: false, message: "Dados inválidos." };
    const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
    const sheet = ss.getSheetByName("DB-Colaboradores");
    if (!sheet) return { success: false, message: "Sheet DB-Colaboradores não encontrada." };

    let rowIndex = Number(payload.rowIndex) || -1;
    const data = sheet.getDataRange().getValues();
    if (rowIndex < 2) {
      const targetNome = String(payload.nome || "").trim().toLowerCase();
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][1] || "").trim().toLowerCase() === targetNome) {
          rowIndex = i + 1;
          break;
        }
      }
    }
    if (rowIndex < 2) return { success: false, message: "Colaborador não encontrado." };

    // Targeted updates using exact live DB-Colaboradores column indices (so KPI formulas AL-AP are never touched)
    const folderUrl = String(data[rowIndex - 1][5] || "").trim(); // Col F [5]: Link Pasta Drive
    const safeNome = String(data[rowIndex - 1][1] || payload.nome || "Colab").replace(/[^\w\- ]+/g, "").trim();

    const maybeUpload = (b64, suffix) => {
      if (b64 && typeof b64 === "string" && b64.includes("base64,")) {
        const up = uploadProfileFile(b64, `${safeNome}_${suffix}_${Date.now()}.jpg`, "image/jpeg", folderUrl);
        if (up && up.success && up.url) return up.url;
      }
      return null;
    };

    const setCol = (col1Based, val) => {
      if (val !== undefined && val !== null) {
        sheet.getRange(rowIndex, col1Based).setValue(String(val).trim());
      }
    };

    if (payload.pin !== undefined && String(payload.pin).trim() !== "") setCol(4, payload.pin); // Col D: Pin
    if (payload.email !== undefined) setCol(5, payload.email);                                  // Col E: Email
    if (payload.telefone !== undefined) setCol(7, payload.telefone);                            // Col G: Phone
    if (payload.aniversario !== undefined) setCol(8, payload.aniversario);                      // Col H: Aniversario
    if (payload.nacionalidade !== undefined) setCol(16, payload.nacionalidade);                 // Col P: Nacionalidade
    if (payload.estadoCivil !== undefined) setCol(17, payload.estadoCivil);                     // Col Q: Estado_Civil
    if (payload.idioma !== undefined) setCol(18, payload.idioma);                               // Col R: Idioma_Preferencia
    if (payload.docIdTipo !== undefined) setCol(19, payload.docIdTipo);                         // Col S: Doc_ID_Tipo
    if (payload.docIdNumero !== undefined) setCol(20, payload.docIdNumero);                     // Col T: Doc_ID_Numero
    if (payload.docIdValidade !== undefined) setCol(21, payload.docIdValidade);                 // Col U: Doc_ID_Validade
    if (payload.docNif !== undefined) setCol(24, payload.docNif);                               // Col X: Doc_NIF
    if (payload.docNiss !== undefined) setCol(25, payload.docNiss);                             // Col Y: Doc_NISS
    if (payload.docArNumero !== undefined) setCol(26, payload.docArNumero);                     // Col Z: Doc_AR_Numero
    if (payload.docArValidade !== undefined) setCol(27, payload.docArValidade);                 // Col AA: Doc_AR_Validade
    if (payload.tipoSanguineo !== undefined) setCol(29, payload.tipoSanguineo);                 // Col AC: Tipo_Sanguineo
    if (payload.alergias !== undefined) setCol(30, payload.alergias);                           // Col AD: Alergias_Condicoes
    if (payload.contactoEmergencia !== undefined) setCol(31, payload.contactoEmergencia);       // Col AE: Contacto_Emergencia_Nome
    if (payload.telefoneEmergencia !== undefined) setCol(32, payload.telefoneEmergencia);       // Col AF: Contacto_Emergencia_Tel
    if (payload.docEmValidade !== undefined) setCol(33, payload.docEmValidade);                 // Col AG: Doc_EM_Validade
    if (payload.tamanhoCamisa !== undefined) setCol(35, payload.tamanhoCamisa);                 // Col AI: Tamanho_Camisa
    if (payload.tamanhoCalca !== undefined) setCol(36, payload.tamanhoCalca);                   // Col AJ: Tamanho_Calca
    if (payload.tamanhoCalcado !== undefined) setCol(37, payload.tamanhoCalcado);               // Col AK: Tamanho_Calcado

    // Photos uploaded directly into the employee's Google Drive folder (Col F)
    const uploadedFotoPerfil = maybeUpload(payload.fotoPerfilBase64, "Foto_Perfil");
    if (uploadedFotoPerfil) setCol(14, uploadedFotoPerfil);                                     // Col N: Foto_Perfil_URL
    else if (payload.fotoUrl !== undefined && String(payload.fotoUrl).trim() !== "") setCol(14, payload.fotoUrl);

    const uploadedDocFrente = maybeUpload(payload.fotoDocFrenteBase64, "ID_Frente");
    if (uploadedDocFrente) setCol(22, uploadedDocFrente);                                       // Col V: Foto_Doc_Frente_URL

    const uploadedDocVerso = maybeUpload(payload.fotoDocVersoBase64, "ID_Verso");
    if (uploadedDocVerso) setCol(23, uploadedDocVerso);                                         // Col W: Foto_Doc_Verso_URL

    const uploadedDocAr = maybeUpload(payload.docArFicheiroBase64, "Doc_AR");
    if (uploadedDocAr) setCol(28, uploadedDocAr);                                               // Col AB: Doc_AR_Ficheiro_URL

    const uploadedDocEm = maybeUpload(payload.docEmFicheiroBase64, "Exame_Medico");
    if (uploadedDocEm) setCol(34, uploadedDocEm);                                               // Col AH: Doc_EM_Ficheiro_URL

    return {
      success: true,
      message: "Perfil atualizado com sucesso!",
      urls: {
        fotoUrl: uploadedFotoPerfil || undefined,
        fotoDocFrenteUrl: uploadedDocFrente || undefined,
        fotoDocVersoUrl: uploadedDocVerso || undefined,
        docArFicheiroUrl: uploadedDocAr || undefined,
        docEmFicheiroUrl: uploadedDocEm || undefined
      }
    };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function uploadProfileFile(base64Data, fileName, mimeType, folderUrl) {
  try {
    let folder;
    if (folderUrl) {
      let folderId = folderUrl.match(/[-\w]{25,}/);
      if (folderId) {
         folder = DriveApp.getFolderById(folderId[0]);
      }
    }
    
    if (!folder) {
      folder = DriveApp.getFolderById("1xffmpyG6sfl5lxJYDdaYGxWH4zumUsYp"); // fallback root
    }

    let b64 = base64Data;
    if (base64Data.includes("base64,")) {
        b64 = base64Data.split("base64,")[1];
    }
    
    let blob = Utilities.newBlob(Utilities.base64Decode(b64), mimeType, fileName);
    let file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return { success: true, url: file.getUrl() };
  } catch(e) {
    return { success: false, message: e.message };
  }
}




// NOVO CRON: Rearranjo de datas por faltas ou trabalho não realizado
function dailyAbsenceDateCascade() {
    try {
        const ss = SpreadsheetApp.openById(typeof DB_SPREADSHEET_ID !== 'undefined' ? DB_SPREADSHEET_ID : "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
        const zSheet = ss.getSheetByName("DB-Zonas_Obra");
        const regSheet = ss.getSheetByName("DB-Registo_Obra");
        
        if (!zSheet || !regSheet) return;
        
        const zData = zSheet.getDataRange().getValues();
        const regData = regSheet.getDataRange().getValues();
        
        let today = new Date();
        today.setHours(0,0,0,0);
        let todayStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "dd/MM/yyyy");
        let timestampStr = Utilities.formatDate(new Date(), "GMT+1", "MM/dd/yyyy HH:mm:ss");
        
        // 1. Coletar o que foi efetivamente trabalhado hoje
        let workedTodayMap = {}; 
        for (let i = 1; i < regData.length; i++) {
            let rDate = String(regData[i][3]).trim();
            if (rDate === todayStr || rDate.includes(todayStr)) {
                let worker = String(regData[i][4]).trim();
                let obraFull = String(regData[i][2]).trim();
                let pcId = obraFull.includes(" - ") ? obraFull.split(" - ")[0].trim() : obraFull.trim();
                let atividadeFull = String(regData[i][7]).trim(); 
                
                let match = atividadeFull.match(/^(.*?) \(([^)]+)\)$/);
                let ativ = atividadeFull, area = "";
                if (match) {
                    ativ = match[1].trim();
                    area = match[2].trim();
                }
                
                let key = `${worker}_${pcId.toUpperCase()}_${ativ}_${area}`;
                workedTodayMap[key] = true;
            }
        }
        
        // 2. Verificar tarefas pendentes
        let cascadeWorkers = {}; 
        
        for (let i = 1; i < zData.length; i++) {
            let pcId = String(zData[i][0]).trim().toUpperCase();
            let ativ = String(zData[i][2]).trim();
            let area = String(zData[i][3]).trim();
            let worker = String(zData[i][6]).trim();
            
            if (!worker) continue;
            
            let startRaw = zData[i][7];
            let endRaw = zData[i][8];
            
            let taskStart = new Date(startRaw);
            let taskEnd = new Date(endRaw);
            
            if (!isNaN(taskStart.getTime())) {
                taskStart.setHours(0,0,0,0);
                taskEnd.setHours(0,0,0,0);
                
                if (taskStart <= today && taskEnd >= today) {
                    let key = `${worker}_${pcId}_${ativ}_${area}`;
                    
                    if (!workedTodayMap[key]) {
                        // Trabalhador faltou ou não registou a tarefa
                        
                        // REGISTAR A FALTA NO DIÁRIO PARA AFETAR KPI
                        regSheet.appendRow([
                            timestampStr,       // 1
                            pcId,               // 2
                            pcId,               // 3 (ObraName fallback)
                            todayStr,           // 4
                            worker,             // 5
                            "N/A",              // 6
                            area,               // 7
                            ativ + " (" + area + ")", // 8
                            "00:00",            // 9
                            "00:00",            // 10
                            "0",                // 11
                            "Falta",            // 12 Estado
                            "",                 // 13
                            "",                 // 14
                            "",                 // 15
                            "Falta não registada - afeta KPI_Assiduidade e KPI_Performance", // 16 Notas
                            "0%",               // 17
                            "",                 // 18
                            "Sistema Automático"// 19
                        ]);

                        let newStart = new Date(taskStart);
                        if (taskStart.getTime() === today.getTime()) {
                             newStart.setDate(newStart.getDate() + 1);
                             while (newStart.getDay() === 0 || newStart.getDay() === 6) newStart.setDate(newStart.getDate() + 1);
                             zSheet.getRange(i + 1, 8).setValue(newStart.toISOString().split('T')[0]);
                        }
                        
                        let newEnd = new Date(taskEnd);
                        newEnd.setDate(newEnd.getDate() + 1);
                        while (newEnd.getDay() === 0 || newEnd.getDay() === 6) newEnd.setDate(newEnd.getDate() + 1);
                        zSheet.getRange(i + 1, 9).setValue(newEnd.toISOString().split('T')[0]);
                        
                        if (!cascadeWorkers[worker]) cascadeWorkers[worker] = [];
                        cascadeWorkers[worker].push({ pcId: pcId });
                    }
                }
            }
        }
        
        // As we cascaded the CURRENT tasks, we also need to push all FUTURE tasks for these workers
        for (let worker in cascadeWorkers) {
            let affectedProjects = [...new Set(cascadeWorkers[worker].map(x => x.pcId))];
            
            for (let proj of affectedProjects) {
                let workerTasks = [];
                for (let i = 1; i < zData.length; i++) {
                    if (String(zData[i][0]).trim().toUpperCase() === proj && String(zData[i][6]).trim() === worker) {
                        let st = new Date(zSheet.getRange(i + 1, 8).getValue()); 
                        let en = new Date(zSheet.getRange(i + 1, 9).getValue());
                        if (!isNaN(st.getTime())) {
                            workerTasks.push({
                                rowIdx: i + 1,
                                start: st,
                                end: en,
                                duration: Math.max(1, Math.round((en - st)/(1000*60*60*24)))
                            });
                        }
                    }
                }
                
                workerTasks.sort((a,b) => a.start - b.start);
                
                let cascadeDate = null;
                for (let j = 0; j < workerTasks.length; j++) {
                    let task = workerTasks[j];
                    if (!cascadeDate) {
                        cascadeDate = new Date(task.end);
                        cascadeDate.setDate(cascadeDate.getDate() + 1);
                        while (cascadeDate.getDay() === 0 || cascadeDate.getDay() === 6) cascadeDate.setDate(cascadeDate.getDate() + 1);
                        continue;
                    }
                    
                    if (task.start > today) { 
                        let newStart = new Date(cascadeDate);
                        zSheet.getRange(task.rowIdx, 8).setValue(newStart.toISOString().split('T')[0]);
                        
                        let newEnd = new Date(newStart);
                        let durationCount = 0;
                        while(durationCount < task.duration) {
                            newEnd.setDate(newEnd.getDate() + 1);
                            if(newEnd.getDay() !== 0 && newEnd.getDay() !== 6) durationCount++;
                        }
                        zSheet.getRange(task.rowIdx, 9).setValue(newEnd.toISOString().split('T')[0]);
                        
                        cascadeDate = new Date(newEnd);
                        cascadeDate.setDate(cascadeDate.getDate() + 1);
                        while (cascadeDate.getDay() === 0 || cascadeDate.getDay() === 6) cascadeDate.setDate(cascadeDate.getDate() + 1);
                    } else {
                        cascadeDate = new Date(task.end);
                        cascadeDate.setDate(cascadeDate.getDate() + 1);
                        while (cascadeDate.getDay() === 0 || cascadeDate.getDay() === 6) cascadeDate.setDate(cascadeDate.getDate() + 1);
                    }
                }
            }
        }
    } catch (e) {
        console.error("Erro no cron de faltas: " + e.message);
    }
}
