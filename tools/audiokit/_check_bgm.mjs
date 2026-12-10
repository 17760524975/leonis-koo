import fs from 'node:fs';import path from 'node:path';import { MPEGDecoder } from 'mpg123-decoder';
const ROOT=path.resolve('.','../..');
const files=['miniprogram/assets/audio/bgm_home.mp3','miniprogram/audio-pkg/assets/audio/bgm_lv.mp3'];
for(const f of files){
  const p=path.join(ROOT,f); const st=fs.statSync(p);
  const d=new MPEGDecoder(); await d.ready;
  const r=d.decode(new Uint8Array(fs.readFileSync(p)));
  const ch=r.channelData[0]; const sr=r.sampleRate; const T=r.samplesDecoded/sr;
  const win=(a,b)=>{a=Math.max(0,Math.round(a*sr));b=Math.min(ch.length,Math.round(b*sr));let s=0;for(let i=a;i<b;i++)s+=ch[i]*ch[i];return 20*Math.log10(Math.sqrt(s/Math.max(1,b-a))+1e-9);};
  console.log(f, (st.size/1024).toFixed(0)+'KB', sr+'Hz', T.toFixed(2)+'s');
  console.log('  尾部 0.5s 能量', win(T-0.5,T).toFixed(1), 'dB   头部 0.5s 能量', win(0,0.5).toFixed(1),'dB');
  console.log('  尾部 0.10s', win(T-0.1,T).toFixed(1), ' 头部 0.10s', win(0,0.1).toFixed(1), '  (循环点两侧不应差太多，也不应为 -80 静音)');
  // 找静音段
  let silent=0;for(let i=0;i<ch.length;i+=Math.round(0.02*sr)){let s=0;for(let k=i;k<Math.min(ch.length,i+Math.round(0.02*sr));k++)s+=ch[k]*ch[k];if(20*Math.log10(Math.sqrt(s/Math.round(0.02*sr))+1e-9)<-60)silent++;}
  console.log('  -60dB 以下的 20ms 窗数量：', silent);
}
