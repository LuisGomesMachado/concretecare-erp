function checkAdjudicadasCards() {
  const pipeSs = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  const pipeSheet = pipeSs.getSheetByName("Pipeline");
  const pipeData = pipeSheet.getDataRange().getValues();

  let adjudicadas = [];
  for(let i=1; i<pipeData.length; i++) {
      let pc = String(pipeData[i][4]).trim();
      let proj = String(pipeData[i][5]).trim();
      let estado = String(pipeData[i][8]).trim().toLowerCase(); 
      
      if (estado === "adjudicadas" || estado === "adjudicada" || estado === "ganha" || estado === "auto inicial" || estado === "em execução" || estado === "faturas por emitir") {
          adjudicadas.push({row: i+1, pc: pc, proj: proj, estado: estado});
      }
  }

  let grouped = {};
  adjudicadas.forEach(x => {
      // THE SAME LOGIC THE FRONTEND USES TO GROUP: by Project Name
      let key = x.proj.toLowerCase().trim();
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(x);
  });

  let sheet = pipeSs.getSheetByName("DEBUG_LOG");
  if (!sheet) sheet = pipeSs.insertSheet("DEBUG_LOG");
  sheet.clear();
  sheet.appendRow(["TOTAL ROWS IN SPREADSHEET", adjudicadas.length]);
  sheet.appendRow(["TOTAL CARDS ON SCREEN", Object.keys(grouped).length]);
  sheet.appendRow([]);
  
  for (let key in grouped) {
      if (grouped[key].length > 1) {
          sheet.appendRow(["STACKED CARD", key.toUpperCase(), "(" + grouped[key].length + " rows in this stack)"]);
          grouped[key].forEach(r => sheet.appendRow(["   ", r.row, r.pc, r.estado]));
      }
  }
}
