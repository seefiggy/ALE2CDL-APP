const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
let mainWindow; let expanded = false;
const COMPACT_SIZE = { width: 520, height: 380 };
const EXPANDED_SIZE = { width: 900, height: 760 };
function createWindow() {
  mainWindow = new BrowserWindow({
    width: COMPACT_SIZE.width, height: COMPACT_SIZE.height, minWidth: 460, minHeight: 320,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default', backgroundColor: '#161514',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}
function setExpandedWindowState(shouldExpand) {
  if (!mainWindow) return;
  if (shouldExpand && !expanded) { expanded = true; mainWindow.setMinimumSize(720,560); mainWindow.setSize(EXPANDED_SIZE.width, EXPANDED_SIZE.height, true); mainWindow.center(); }
  else if (!shouldExpand && expanded) { expanded = false; mainWindow.setMinimumSize(460,320); mainWindow.setSize(COMPACT_SIZE.width, COMPACT_SIZE.height, true); mainWindow.center(); }
}
app.whenReady().then(() => { createWindow(); app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); }); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
function normalizeKey(key){ return String(key||'').replace(/^﻿/,'').trim().toLowerCase().replace(/[\s_*]+/g,''); }
function getField(row,candidates){ const normalized=new Map(); for(const [k,v] of Object.entries(row)){ normalized.set(normalizeKey(k),v); } for(const key of candidates){ const found=normalized.get(normalizeKey(key)); if(found!==undefined&&found!=='') return found; } return ''; }
function parseALE(raw){ const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/); let headers=[], dataStart=-1, inColumn=false; for(let i=0;i<lines.length;i++){ const t=lines[i].trim(); if(t==='Column'){ inColumn=true; continue; } if(inColumn && headers.length===0){ headers=lines[i].split('	').map(h=>h.replace(/^﻿/,'').trim()); inColumn=false; continue; } if(t==='Data'){ dataStart=i+1; break; } } if(!headers.length||dataStart<0) return null; const rows=[]; for(let i=dataStart;i<lines.length;i++){ if(!lines[i].trim()) continue; const cells=lines[i].split('	'); const row={}; headers.forEach((h,idx)=>row[h]=(cells[idx]||'').replace(/^﻿/,'').trim()); rows.push(row); } return {headers,rows}; }
function parseEDL(raw){ const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/); const events=[]; let cur=null; for(const line of lines){ const t=line.trim(); if(!t||t.startsWith('TITLE:')||t.startsWith('FCM:')) continue; if(/^\d{3,}/.test(t)){ if(cur) events.push(cur); cur={clipName:'',sourceFile:'',sop:'',sat:''}; continue; } if(!cur) continue; if(t.startsWith('* FROM CLIP NAME:')||t.startsWith('*FROM CLIP NAME:')) cur.clipName=t.replace(/^\*\s*FROM CLIP NAME:\s*/i,'').trim(); else if(t.startsWith('* SOURCE FILE:')||t.startsWith('*SOURCE FILE:')) cur.sourceFile=t.replace(/^\*\s*SOURCE FILE:\s*/i,'').trim(); else if(t.startsWith('*ASC_SOP')||t.startsWith('* ASC_SOP')) cur.sop=t.replace(/^\*\s*ASC_SOP\s*/i,'').trim(); else if(t.startsWith('*ASC_SAT')||t.startsWith('* ASC_SAT')) cur.sat=t.replace(/^\*\s*ASC_SAT\s*/i,'').trim(); }
if(cur) events.push(cur); const seen=new Map(); for(const ev of events){ const key=ev.sourceFile||ev.clipName; if(key) seen.set(key,ev); } return Array.from(seen.values()).filter(e=>e.sop); }
const SOP_RE=/\(\s*([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s*\)\s*\(\s*([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s*\)\s*\(\s*([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s*\)/;
const fmt=v=>Number.parseFloat(v||0).toFixed(5);
function defaultSOP(){ return '(1.0 1.0 1.0)(0.0 0.0 0.0)(1.0 1.0 1.0)'; }
function defaultSAT(){ return '1.0'; }
function parseSOPParts(sopStr){ const m=SOP_RE.exec((sopStr||'').trim()); if(!m) return null; const [,sr,sg,sb,or_,og,ob,pr,pg,pb]=m; return { slope:[fmt(sr),fmt(sg),fmt(sb)], offset:[fmt(or_),fmt(og),fmt(ob)], power:[fmt(pr),fmt(pg),fmt(pb)] }; }
function isNeutralCDL(parts, sat) {
  if (!parts) return false;
  const n = v => Number.parseFloat(v || 0).toFixed(5);
  return (
    n(parts.slope[0])  === '1.00000' && n(parts.slope[1])  === '1.00000' && n(parts.slope[2])  === '1.00000' &&
    n(parts.offset[0]) === '0.00000' && n(parts.offset[1]) === '0.00000' && n(parts.offset[2]) === '0.00000' &&
    n(parts.power[0])  === '1.00000' && n(parts.power[1])  === '1.00000' && n(parts.power[2])  === '1.00000' &&
    n(sat) === '1.00000'
  );
}
function xmlEscape(value){ return String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;'); }
function buildCDLFromParts(desc,parts,sat){ return `<?xml version="1.0" encoding="UTF-8"?>
<ColorDecisionList xmlns="urn:ASC:CDL:v1.01">
    <ColorDecision>
        <ColorCorrection>
            <SOPNode>
                <Description>${xmlEscape(desc)}</Description>
                <Slope>${parts.slope.join(' ')}</Slope>
                <Offset>${parts.offset.join(' ')}</Offset>
                <Power>${parts.power.join(' ')}</Power>
            </SOPNode>
            <SATNode>
                <Saturation>${fmt(sat)}</Saturation>
            </SATNode>
        </ColorCorrection>
    </ColorDecision>
</ColorDecisionList>
`; }
function shotIdFrom(row,index=0){ const raw=getField(row,['Tape','Name','Input','Source File','SourceFile','Clip Name']) || `ROW_${String(index+1).padStart(4,'0')}`; return raw.replace(/\.[^.]+$/,'').replace(/[^\w-]/g,'_').toUpperCase(); }
function processALE(raw){ const parsed=parseALE(raw); if(!parsed) return { error:'Could not parse ALE — missing Column/Data sections.' }; const results=[], report=[]; let defaultsUsed=0, embeddedUsed=0; parsed.rows.forEach((row,index)=>{ const shotId=shotIdFrom(row,index); const desc=getField(row,['Tape','Name','Input','Source File','LUT2']) || shotId; const rawSOP=getField(row,['*ASC_SOP','ASC_SOP','asc_sop','CDL','SOP']); const rawSAT=getField(row,['*ASC_SAT','ASC_SAT','asc_sat','SAT']); let sopSource='embedded', satSource='embedded'; let sopParts=parseSOPParts(rawSOP); if(!sopParts){ sopParts=parseSOPParts(defaultSOP()); sopSource='default'; } let satValue=rawSAT; if(satValue===''||satValue==null||Number.isNaN(Number.parseFloat(satValue))){ satValue=defaultSAT(); satSource='default'; } let source=sopSource==='embedded'&&satSource==='embedded' ? 'embedded' : (sopSource==='default'&&satSource==='default' ? 'full default' : sopSource==='default' ? 'default SOP' : 'default SAT'); if(source==='embedded'&&isNeutralCDL(sopParts,satValue)){source='default';} const xml=buildCDLFromParts(desc,sopParts,satValue); if(source==='embedded') embeddedUsed++; else defaultsUsed++; report.push({shotId,rowNumber:index+1,sopSource,satSource,source}); results.push({shotId,xml,filename:`${shotId}.cdl`,source,rowNumber:index+1}); }); return { results, report, total:parsed.rows.length, skipped:0, defaultsUsed, embeddedUsed }; }
function processEDL(raw){ const events=parseEDL(raw); if(!events.length) return { error:'No CDL events found in EDL.' }; const results=[]; let skipped=0; for(const ev of events){ const rawId=ev.sourceFile||ev.clipName||'UNKNOWN'; const shotId=rawId.replace(/\.[^.]+$/,'').replace(/[^\w-]/g,'_').toUpperCase(); const sopParts=parseSOPParts(ev.sop); if(!sopParts){ skipped++; continue; } const xml=buildCDLFromParts(ev.clipName||shotId,sopParts,ev.sat||defaultSAT()); results.push({shotId,xml,filename:`${shotId}.cdl`,source:'embedded'}); } return { results, skipped, total:events.length, report:[] }; }
ipcMain.handle('process-files', async (_event, filePaths) => { const output=filePaths.map(fp=>{ const ext=path.extname(fp).toLowerCase(); if(ext!=='.ale'&&ext!=='.edl') return { file:path.basename(fp), error:'Only .ale and .edl files are supported.', skipped:true }; let raw; try { raw=fs.readFileSync(fp,'utf8'); } catch(e){ return { file:path.basename(fp), error:e.message }; } const result=ext==='.edl' ? processEDL(raw) : processALE(raw); return { file:path.basename(fp), type:ext.slice(1).toUpperCase(), ...result }; }); const hasResults=output.some(item=>item.results&&item.results.length); if(hasResults) setExpandedWindowState(true); return output; });
ipcMain.handle('save-cdls', async (_event, fileResults) => { const { filePaths:selected } = await dialog.showOpenDialog(mainWindow, { title:'Choose Output Folder', properties:['openDirectory','createDirectory'] }); if(!selected||!selected[0]) return { cancelled:true }; const outputDir=selected[0]; const gradedDir=path.join(outputDir,'Graded'); const defaultDir=path.join(outputDir,'Default'); let saved=0; const errors=[]; for(const fr of fileResults){ if(!fr.results) continue; for(const cdl of fr.results){ const dest=cdl.source==='embedded' ? gradedDir : defaultDir; if(!fs.existsSync(dest)) fs.mkdirSync(dest,{recursive:true}); try { fs.writeFileSync(path.join(dest, cdl.filename), cdl.xml, 'utf8'); saved++; } catch(e){ errors.push(`${cdl.filename}: ${e.message}`); } } } if(saved>0) shell.openPath(outputDir); return { saved, errors, outputDir }; });
ipcMain.handle('save-cdls-alongside', async (_event, filePaths, fileResults) => { let saved=0; const errors=[]; for(let i=0;i<filePaths.length;i++){ const fr=fileResults[i]; if(!fr||!fr.results) continue; const dir=path.dirname(filePaths[i]); const base=path.basename(filePaths[i], path.extname(filePaths[i])); const outDir=path.join(dir, `${base}_CDLs`); const gradedDir=path.join(outDir,'Graded'); const defaultDir=path.join(outDir,'Default'); for(const cdl of fr.results){ const dest=cdl.source==='embedded' ? gradedDir : defaultDir; if(!fs.existsSync(dest)) fs.mkdirSync(dest,{recursive:true}); try { fs.writeFileSync(path.join(dest, cdl.filename), cdl.xml, 'utf8'); saved++; } catch(e){ errors.push(`${cdl.filename}: ${e.message}`); } } if(saved>0) shell.openPath(outDir); } return { saved, errors }; });
ipcMain.handle('open-file-dialog', async () => { const { filePaths } = await dialog.showOpenDialog(mainWindow, { title:'Open ALE or EDL Files', filters:[{ name:'Grade Files', extensions:['ale','edl'] }, { name:'ALE Files', extensions:['ale'] }, { name:'EDL Files', extensions:['edl'] }, { name:'All Files', extensions:['*'] }], properties:['openFile','multiSelections'] }); return filePaths || []; });
ipcMain.handle('set-compact-window', async () => { setExpandedWindowState(false); return { ok:true }; });