import fs from 'node:fs';
import path from 'node:path';
import { MPEGDecoder } from 'mpg123-decoder';
const ROOT = path.resolve('.', '../..');
const files = [
  'audio/主页音乐.mp3',
  'audio/关卡音乐.mp3',
  'miniprogram/assets/audio/bgm_home.mp3',
  'miniprogram/audio-pkg/assets/audio/bgm_lv.mp3',
];
for (const f of files) {
  const p = path.join(ROOT, f);
  const st = fs.statSync(p);
  const d = new MPEGDecoder();
  await d.ready;
  const r = d.decode(new Uint8Array(fs.readFileSync(p)));
  console.log(f, (st.size/1024).toFixed(0)+'KB', r.sampleRate+'Hz', (r.samplesDecoded/r.sampleRate).toFixed(2)+'s');
  d.free && d.free();
}
