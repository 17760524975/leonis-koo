import fs from 'node:fs';
import path from 'node:path';
import { MPEGDecoder } from 'mpg123-decoder';
const ROOT = path.resolve('.', '../..');
function mono(ch, n){const L=ch[0],R=ch[1]||ch[0];const o=new Float32Array(n);for(let i=0;i<n;i++)o[i]=(L[i]+R[i])*0.5;return o;}
function win(pcm,sr,a,b){a=Math.max(0,Math.round(a*sr));b=Math.min(pcm.length,Math.round(b*sr));let s=0,p=0;for(let i=a;i<b;i++){s+=pcm[i]*pcm[i];const v=Math.abs(pcm[i]);if(v>p)p=v;}const n=Math.max(1,b-a);return [20*Math.log10(Math.sqrt(s/n)+1e-9),p];}
for (const f of ['audio/主页音乐.mp3','audio/关卡音乐.mp3']) {
  const p=path.join(ROOT,f);const d=new MPEGDecoder();await d.ready;
  const r=d.decode(new Uint8Array(fs.readFileSync(p)));
  const pcm=mono(r.channelData,r.samplesDecoded);const sr=r.sampleRate;const T=r.samplesDecoded/sr;
  console.log('==',f,T.toFixed(2)+'s');
  let line='HEAD: ';
  for(let t=0;t<6;t+=0.5){const [db,pk]=win(pcm,sr,t,t+0.5);line+=`${t}-${t+0.5}:${db.toFixed(1)}/${pk.toFixed(2)} `;}
  console.log(line);
  line='TAIL: ';
  for(let t=T-6;t<T-0.01;t+=0.5){const [db,pk]=win(pcm,sr,t,t+0.5);line+=`${t.toFixed(1)}:${db.toFixed(1)}/${pk.toFixed(2)} `;}
  console.log(line);
}
