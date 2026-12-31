function dumpAdjudicadas() {
  const pipeSs = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  const pipeSheet = pipeSs.getSheetByName("Pipeline");
  const pipeData = pipeSheet.getDataRange().getValues();

  let comAdj = [];
  for(let i=1; i<pipeData.length; i++) {
     let pc = String(pipeData[i][4]).trim();
     let proj = String(pipeData[i][5]).trim();
     let estado = String(pipeData[i][8]).trim(); 
     if (estado === "Adjudicadas" || estado === "Ganha") {
         comAdj.push(pc + " | " + proj);
     }
  }
  
  const crmSs = SpreadsheetApp.openById("1p6y-e44T8X78wGIfK7eJqYk4zRlyLqJ9e5Qz4BssF-8");
  const obrasSheet = crmSs.getSheetByName("DB-Obras");
  const obrasData = obrasSheet.getDataRange().getValues();

  let admAdj = [];
  for(let i=1; i<obrasData.length; i++) {
     let pc = String(obrasData[i][4]).trim();
     let proj = String(obrasData[i][3]).trim();
     let estado = String(obrasData[i][20]).trim(); 
     if (estado === "Adjudicadas" || estado === "Adjudicada") {
         admAdj.push(pc + " | " + proj);
     }
  }

  console.log("=== Comercial Adjudicadas (" + comAdj.length + ") ===");
  console.log(comAdj.join("\n"));
  
  console.log("=== Admin Adjudicadas (" + admAdj.length + ") ===");
  console.log(admAdj.join("\n"));
}
