function debugAdjudicadasCount() {
  const crmSs = SpreadsheetApp.openById("1p6y-e44T8X78wGIfK7eJqYk4zRlyLqJ9e5Qz4BssF-8");
  const obrasSheet = crmSs.getSheetByName("DB-Obras");
  const obrasData = obrasSheet.getDataRange().getValues();
  
  const pipeSs = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  const pipeSheet = pipeSs.getSheetByName("Pipeline");
  const pipeData = pipeSheet.getDataRange().getValues();

  let adminAdjudicadas = [];
  let adminAllPcs = new Set();
  let inProdPcs = new Set();
  
  for(let i=1; i<obrasData.length; i++) {
     let pcFull = String(obrasData[i][4]).trim();
     let pcBase = pcFull.split(" - ")[0].trim();
     let estado = String(obrasData[i][20]).trim(); // Col U
     
     if (pcBase) adminAllPcs.add(pcBase);
     
     if (estado.toLowerCase() === "adjudicadas" || estado.toLowerCase() === "adjudicada") {
         adminAdjudicadas.push({ pc: pcBase, row: i+1 });
     } else if (estado !== "auto inicial" && estado !== "por planear" && estado !== "") {
         inProdPcs.add(pcBase);
     }
  }

  let comercialAdjudicadas = [];
  let comercialRawAdjudicadas = []; // Before shielding

  for(let i=1; i<pipeData.length; i++) {
     let pc = String(pipeData[i][4]).trim();
     let estado = String(pipeData[i][8]).trim(); // Col I
     
     if (estado.toLowerCase() === "adjudicadas" || estado.toLowerCase() === "ganha") {
         comercialRawAdjudicadas.push(pc);
         // Apply the shield logic
         if (!inProdPcs.has(pc)) {
             comercialAdjudicadas.push(pc);
         }
     }
  }

  console.log("Admin Adjudicadas count:", adminAdjudicadas.length);
  console.log("Admin Adjudicadas PCs:", JSON.stringify(adminAdjudicadas.map(a => a.pc)));
  
  console.log("Comercial RAW Adjudicadas (In DB) count:", comercialRawAdjudicadas.length);
  
  console.log("Comercial DISPLAYED Adjudicadas count:", comercialAdjudicadas.length);
  console.log("Comercial DISPLAYED Adjudicadas PCs:", JSON.stringify(comercialAdjudicadas));
  
  let difference = comercialAdjudicadas.filter(x => !adminAdjudicadas.map(a=>a.pc).includes(x));
  console.log("PCs in Comercial DISPLAYED but not in Admin Adjudicadas:", JSON.stringify(difference));
}
