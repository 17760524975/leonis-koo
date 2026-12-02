const fs=require('fs'),path=require('path'),{spawnSync}=require('child_process');
const ROOT=path.join(__dirname,'..');
const files=fs.readdirSync(__dirname).filter(f=>/^verify_.*\.js$/.test(f)).sort();
let bad=[];
for(const f of files){
  const r=spawnSync(process.execPath,[path.join(__dirname,f)],{encoding:'utf8',cwd:ROOT,maxBuffer:1<<26});
  const out=(r.stdout||'')+(r.stderr||'');
  const ok=r.status===0;
  if(!ok){ bad.push(f); console.log('=== FAIL '+f); console.log(out.split('\n').filter(l=>/^\s*\[x\]|^!!|Error|error/.test(l)).slice(0,14).join('\n')); }
  else console.log('ok   '+f);
}
console.log('\n失败 '+bad.length+' / '+files.length+(bad.length?'\n'+bad.join(' '):''));
