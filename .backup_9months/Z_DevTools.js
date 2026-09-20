function generateFunctionMap() {
  // 1. Your Google Drive JSON File ID:
  const jsonFileId = "1GJL1ZAeMtweTXs-GB1kbcY07xkNSDsTr"; 
  
  try {
    const file = DriveApp.getFileById(jsonFileId);
    const content = file.getBlob().getDataAsString();
    const projectData = JSON.parse(content);
    
    // 2. Create a brand new Google Sheet
    const ss = SpreadsheetApp.create("CONCRETEcare - Function Map");
    const sheet = ss.getActiveSheet();
    
    // Setup Headers
    sheet.appendRow(["File Name", "File Type", "Function Name"]);
    sheet.getRange("A1:C1").setFontWeight("bold").setBackground("#0056b3").setFontColor("white");
    
    let functionsFound = 0;
    let rowsToWrite = []; // 🚀 THE SPEED FIX: We collect data here to write it all at once
    
    // 🚀 THE REGEX FIX: TRIPLE ENGINE
    // Pass 1: Catches 'function myFunc()' and 'async function myFunc()'
    const regexStandard = /function\s+([a-zA-Z0-9_$]+)\s*\(/g; 
    
    // Pass 2: Catches 'const myFunc = () =>' and 'let myFunc = function()'
    const regexArrow = /(?:const|let|var)\s+([a-zA-Z0-9_$]+)\s*=\s*(?:async\s+)?(?:function|\(.*?\)\s*=>|[a-zA-Z0-9_$]+\s*=>)/g;

    // Pass 3 (NEW): Catches 'window.myFunc = function()' (Crucial for your frontend HTML scripts!)
    const regexWindow = /window\.([a-zA-Z0-9_$]+)\s*=\s*(?:async\s+)?(?:function|\(.*?\)\s*=>|[a-zA-Z0-9_$]+\s*=>)/g;

    // 3. Loop through every file in your project
    if(projectData.files && projectData.files.length > 0) {
      projectData.files.forEach(f => {
        const fileName = f.name;
        const fileType = f.type;
        const sourceCode = f.source || "";
        
        let uniqueFunctions = new Set(); // Prevents listing the same function twice
        let match;
        
        // Run Pass 1 (Standard)
        while ((match = regexStandard.exec(sourceCode)) !== null) {
          uniqueFunctions.add(match[1]);
        }
        
        // Run Pass 2 (Arrows/Variables)
        while ((match = regexArrow.exec(sourceCode)) !== null) {
          uniqueFunctions.add(match[1]);
        }

        // Run Pass 3 (Window objects)
        while ((match = regexWindow.exec(sourceCode)) !== null) {
          uniqueFunctions.add(match[1]);
        }
        
        // Push all found functions to our batch writer array
        uniqueFunctions.forEach(funcName => {
          rowsToWrite.push([fileName, fileType, funcName]);
          functionsFound++;
        });
      });
    }
    
    // 4. Write all rows instantly in a single Google Sheets API call
    if (rowsToWrite.length > 0) {
      sheet.getRange(2, 1, rowsToWrite.length, 3).setValues(rowsToWrite);
    }
    
    // Make the columns fit the text
    sheet.autoResizeColumns(1, 3);
    
    Logger.log("Success! " + functionsFound + " functions mapped.");
    Logger.log("Click here to open your Map: " + ss.getUrl());
    
  } catch (err) {
    Logger.log("Error: " + err.message);
  }
}