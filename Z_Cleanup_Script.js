function fixMissingObraIDs() {
  const CRM_SS_ID = "186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E"; 
  const crmSS = SpreadsheetApp.openById(CRM_SS_ID);
  const sheetObras = crmSS.getSheetByName("DB-Obras");
  const dbObras = sheetObras.getDataRange().getValues();
  
  let fixedCount = 0;

  for (let i = 1; i < dbObras.length; i++) {
    let idObra = String(dbObras[i][0]).trim(); // Column A (ID_Obra)
    let obraNo = String(dbObras[i][5]).trim(); // Column F (Obra No)
    
    // If Column A is empty but we have a valid Obra No in Column F
    if (!idObra && obraNo) {
      sheetObras.getRange(i + 1, 1).setValue(obraNo);
      fixedCount++;
    }
  }

  console.log(`✅ Sucesso! Foram preenchidos ${fixedCount} IDs em falta na DB-Obras.`);
}

function cacarFantasma() {
  const files = ['JS_Main', 'JS_Core', 'JS_CRM', 'JS_UI', 'JS_Mod_Obras', 'JS_Mod_Engenharia', 'JS_Assiduidade', 'JS_Login', 'Index_Transfer'];
  let encontrou = false;
  
  files.forEach(f => {
    try {
      let content = HtmlService.createHtmlOutputFromFile(f).getContent();
      if (content.indexOf('terrenoState') !== -1) {
        encontrou = true;
        Logger.log('👻 FANTASMA ENCONTRADO EM: ' + f + '.html');
        
        let lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
           if (lines[i].indexOf('terrenoState') !== -1) {
              Logger.log('Linha ' + (i+1) + ': ' + lines[i].trim());
           }
        }
        Logger.log('-----------------------------------');
      }
    } catch(e) {}
  });
  
  if (!encontrou) {
    Logger.log('✅ O CÓDIGO ESTÁ LIMPO NO SERVIDOR! O problema é apenas o Link (URL).');
  }
}