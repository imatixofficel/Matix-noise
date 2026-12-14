const $=s=>document.querySelector(s),SR=48000,CDN='https://cdn.jsdelivr.net/npm/';
const DF=CDN+'@lofcz/deepfilternet-web@0.1.0/dist/';
let file,mode='auto',res,view='out',ac,node,startAt=0,pos=0,playing=false,job=0,worker,wasmUrl;
const fa=n=>n.toLocaleString('fa-IR'),tick=()=>new Promise(r=>setTimeout(r));
const status=t=>$('#status').textContent=t;

const intro=$('#intro'),hide=()=>{intro.style.opacity=0;setTimeout(()=>intro.hidden=true,600)};
intro.onclick=hide;setTimeout(hide,3200);
[...'Generating...'].forEach((c,i)=>{const s=document.createElement('span');s.className='gl-l';s.textContent=c;s.style.animationDelay=i/10+'s';$('#gl').append(s)});

function seg(id,fn){$(id).onclick=e=>{const v=e.target.dataset.v;if(!v)return;$(id+' .sel').classList.remove('sel');e.target.classList.add('sel');fn(v)}}
seg('#mode',v=>mode=v);
const showStr=()=>$('#sv').textContent=fa(+$('#str').value)+'٪';$('#str').oninput=showStr;showStr();
function pick(f){if(!f)return;file=f;$('#name').textContent=f.name;$('#go').disabled=false;$('#err').textContent=''}
$('#file').onchange=e=>pick(e.target.files[0]);
const drop=$('#drop');
['dragover','dragleave','drop'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.toggle('on',t=='dragover');if(t=='drop')pick(e.dataTransfer.files[0])}));

/* خواندن فایل: اول دیکودر مرورگر، اگر نشد ffmpeg */
const decode=buf=>new OfflineAudioContext(2,1,SR).decodeAudioData(buf);
async function blobURL(url,type){const r=await fetch(url);if(!r.ok)throw Error('دانلود ناموفق');return URL.createObjectURL(new Blob([await r.arrayBuffer()],{type}))}
async function load(f){
  try{return await decode(await f.arrayBuffer())}catch{}
  status('فرمت خاص است؛ مبدل دانلود می‌شود…');
  const {FFmpeg}=await import(CDN+'@ffmpeg/ffmpeg@0.12.15/dist/esm/index.js');
  const ff=new FFmpeg(),core=CDN+'@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.';
  const w=URL.createObjectURL(new Blob([`import "${CDN}@ffmpeg/ffmpeg@0.12.15/dist/esm/worker.js"`],{type:'text/javascript'}));
  await ff.load({classWorkerURL:w,coreURL:await blobURL(core+'js','text/javascript'),wasmURL:await blobURL(core+'wasm','application/wasm')});
  try{
    await ff.writeFile('in',new Uint8Array(await f.arrayBuffer()));
    await ff.exec(['-i','in','-vn','-ar','48000','-ac','2','out.wav']);
    return await decode((await ff.readFile('out.wav')).buffer);
  }finally{ff.terminate()}
}

/* گفتار: DeepFilterNet3 داخل ورکر */
async function getWasm(){
  if(wasmUrl)return wasmUrl;
  for(const u of [DF+'df_bg.wasm','https://unpkg.com/@lofcz/deepfilternet-web@0.1.0/dist/df_bg.wasm']){
    try{
      const r=await fetch(u);if(!r.ok)continue;
      const rd=r.body.getReader(),parts=[];let got=0;
      for(;;){const {done,value}=await rd.read();if(done)break;parts.push(value);got+=value.length;status('دانلود موتور: '+fa(Math.round(got/1048576))+' مگابایت')}
      return wasmUrl=URL.createObjectURL(new Blob(parts,{type:'application/wasm'}));
    }catch{}
  }
  throw Error('موتور هوش مصنوعی دانلود نشد. اینترنت را بررسی کن.');
}
async function deep(x,limit,label){
  const url=await getWasm();
  const code=`import {DeepFilter} from "${DF}index.js";
onmessage=async({data:{x,url,limit}})=>{try{
const df=await DeepFilter.create({wasmUrl:url,attenuationLimit:limit}),n=df.frameLength,D=1440,y=new Float32Array(x.length),f=new Float32Array(n);
for(let i=0,k=0;i<x.length+D;i+=n,k++){f.fill(0);f.set(x.subarray(i,i+n));const o=df.process(f);
for(let j=0;j<n;j++){const p=i+j-D;if(p>=0&&p<y.length)y[p]=o[j]}
if(k%100==0)postMessage({p:Math.min(1,i/x.length)})}
df.destroy();postMessage({y},[y.buffer])}catch(e){postMessage({e:String(e)})}}`;
  worker=new Worker(URL.createObjectURL(new Blob([code],{type:'text/javascript'})),{type:'module'});
  return new Promise((ok,no)=>{
    worker.onerror=()=>no(Error('موتور اجرا نشد. مرورگر را به‌روز کن.'));
    worker.onmessage=({data:d})=>{if(d.y){worker.terminate();ok(d.y)}else if(d.e)no(Error(d.e));else status(label+fa(Math.round(d.p*100))+'٪')};
    worker.postMessage({x,url,limit});
  });
}

/* تشخیص: گفتار بعد از مدل سالم می‌ماند و مکث دارد */
async function detect(m){
  const len=Math.min(m.length,SR*20),s=Math.max(0,(m.length-len)>>1),x=m.slice(s,s+len),y=await deep(x,100,'تشخیص نوع صدا: ');
  const fr=[];for(let i=0;i+960<=len;i+=960){let a=0,b=0;for(let j=i;j<i+960;j++){a+=x[j]*x[j];b+=y[j]*y[j]}fr.push([a,b])}
  const loud=[...fr].sort((p,q)=>q[0]-p[0]).slice(0,Math.ceil(fr.length*.3));
  const kept=loud.reduce((t,f)=>t+f[1],0)/(loud.reduce((t,f)=>t+f[0],0)||1);
  const peak=Math.max(...fr.map(f=>f[1])),pauses=fr.filter(f=>f[1]<peak*.003).length/fr.length;
  return kept>.08&&pauses>.15?'speech':'music';
}

/* موزیک: کاهش طیفی بر اساس نویز قسمت‌های آرام */
const N=2048,H=512,win=Float32Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/N));
function fft(re,im,inv){
  for(let i=1,j=0;i<N;i++){let b=N>>1;for(;j&b;b>>=1)j^=b;j|=b;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]]}}
  for(let l=2;l<=N;l*=2){const a=(inv?2:-2)*Math.PI/l,c=Math.cos(a),s=Math.sin(a);
    for(let i=0;i<N;i+=l){let wr=1,wi=0;for(let k=i;k<i+l/2;k++){const m=k+l/2,r=re[m]*wr-im[m]*wi,q=re[m]*wi+im[m]*wr;re[m]=re[k]-r;im[m]=im[k]-q;re[k]+=r;im[k]+=q;[wr,wi]=[wr*c-wi*s,wr*s+wi*c]}}}
}
function frame(x,s,re,im){for(let i=0;i<N;i++){re[i]=(x[s+i]||0)*win[i];im[i]=0}fft(re,im)}
async function spectral(chs,mid,strength){
  const re=new Float64Array(N),im=new Float64Array(N),B=N/2+1,E=[];
  for(let s=0;s+N<=mid.length;s+=H){let e=0;for(let i=s;i<s+N;i++)e+=mid[i]*mid[i];if(e>1e-7)E.push([e,s])}
  E.sort((a,b)=>a[0]-b[0]);
  if(!E.length)return{out:chs,quiet:false};
  const quiet=E[E.length*.05|0][0]<E[E.length*.9|0][0]*.03;
  const q=E.slice(0,Math.max(1,E.length*.05|0)),noise=new Float64Array(B);
  for(const[,s]of q){frame(mid,s,re,im);for(let k=0;k<B;k++)noise[k]+=(re[k]**2+im[k]**2)/q.length}
  /* بدون قسمت آرام، خیلی محتاط عمل می‌کنیم */
  const over=quiet?2:.5,floor=10**(-(quiet?30:6)*strength/20);
  const out=chs.map(c=>new Float32Array(c.length)),g=new Float64Array(B).fill(1),raw=new Float64Array(B);
  for(let s=-N+H,n=0;s<mid.length;s+=H,n++){
    frame(mid,s,re,im);
    for(let k=0;k<B;k++)raw[k]=Math.max(floor,1-over*noise[k]/(re[k]**2+im[k]**2+1e-12));
    for(let k=0;k<B;k++){const v=(raw[Math.max(0,k-1)]+raw[k]+raw[Math.min(B-1,k+1)])/3;g[k]=v>g[k]?v:.7*g[k]+.3*v}
    chs.forEach((c,ci)=>{frame(c,s,re,im);
      for(let k=0;k<N;k++){const a=g[k<B?k:N-k];re[k]*=a;im[k]*=a}
      fft(re,im,true);
      for(let i=0;i<N;i++){const p=s+i;if(p>=0&&p<c.length)out[ci][p]+=re[i]/N*win[i]/1.5}});
    if(n%200==0){status('پاک‌سازی موزیک: '+fa(Math.max(0,Math.round(s/mid.length*100)))+'٪');await tick()}
  }
  return{out,quiet};
}

/* استودیو: اکولایزر، کمپرسور، بلندی و لیمیتر */
async function studio(chs,speech){
  const c=new OfflineAudioContext(chs.length,chs[0].length,SR),b=c.createBuffer(chs.length,chs[0].length,SR);
  chs.forEach((d,i)=>b.copyToChannel(d,i));
  const src=c.createBufferSource();src.buffer=b;let last=src;
  const add=n=>{last.connect(n);last=n};
  const eq=(type,f,gain=0,Q=.7)=>{const n=c.createBiquadFilter();n.type=type;n.frequency.value=f;n.gain.value=gain;n.Q.value=Q;add(n)};
  if(speech){
    eq('highpass',75);eq('peaking',300,-2.5,1);eq('peaking',3500,2.5,.9);eq('highshelf',9000,2.5);
    const k=c.createDynamicsCompressor();k.threshold.value=-24;k.ratio.value=3;k.knee.value=10;k.attack.value=.008;k.release.value=.2;add(k);
  }else{eq('highpass',25);eq('highshelf',10000,1)}
  last.connect(c.destination);src.start();
  const r=await c.startRendering(),out=chs.map((_,i)=>r.getChannelData(i).slice());
  let sum=0,n=0,peak=1e-9;
  for(let i=0;i<out[0].length;i+=4800){let e=0,m=0;for(const d of out)for(let j=i;j<Math.min(i+4800,d.length);j++){e+=d[j]*d[j];m++;peak=Math.max(peak,Math.abs(d[j]))}
    if(e/m>1e-4){sum+=e/m;n++}}
  let gain=n?(speech?.14:.18)/Math.sqrt(sum/n):1;
  gain=Math.min(gain,speech?10:1.4/peak);
  let lim=1;const rel=1-Math.exp(-1/(SR*.08));
  for(let i=0;i<out[0].length;i++){
    let m=0;for(const d of out)m=Math.max(m,Math.abs(d[i]*gain));
    const t=m>.89?.89/m:1;lim=t<lim?t:lim+(t-lim)*rel;
    for(const d of out)d[i]*=gain*lim;
  }
  return out;
}

$('#go').onclick=async()=>{
  const id=++job,check=()=>{if(id!=job)throw 0};
  stop();ac=ac||new AudioContext();$('#busy').hidden=false;$('#err').textContent='';status('خواندن فایل…');
  try{
    const a=await load(file);check();
    if(a.duration>1200)throw Error('فایل بیشتر از ۲۰ دقیقه است؛ برای جلوگیری از پر شدن حافظه آن را تکه کن.');
    const chs=[...Array(Math.min(2,a.numberOfChannels))].map((_,i)=>a.getChannelData(i));
    const mid=chs.length>1?chs[0].map((v,i)=>(v+chs[1][i])/2):chs[0].slice();
    const m=mode=='auto'?await detect(mid):mode;check();
    const strength=$('#str').value/100;
    let clean,orig,note='';
    if(m=='speech'){orig=[mid];clean=[await deep(mid.slice(),6+strength*94,'حذف نویز: ')]}
    else{orig=chs;const r=await spectral(chs,mid,strength);clean=r.out;if(!r.quiet)note=' قسمت آرامی پیدا نشد، پس برای سالم ماندن آهنگ ملایم عمل شد.'}
    check();
    const noise=orig.map((d,c)=>d.map((v,i)=>v-clean[c][i]));
    status('استودیویی کردن…');
    const out=await studio(clean,m=='speech');check();
    res={orig,out,noise};pos=0;
    $('#info').textContent='تشخیص/انتخاب: '+(m=='speech'?'گفتار (خروجی تک‌کاناله)':'موزیک')+'. اگر اشتباه است، نوع صدا را دستی انتخاب کن و دوباره بساز.'+note;
    $('#result').hidden=false;draw();$('#result').scrollIntoView({behavior:'smooth'});
  }catch(e){if(e)$('#err').textContent='انجام نشد: '+(e.message||'فایل قابل خواندن نیست.')}
  if(id==job)$('#busy').hidden=true;
};
$('#cancel').onclick=()=>{job++;worker?.terminate();$('#busy').hidden=true};

/* پخش و موج صدا */
const dur=()=>res.out[0].length/SR,now=()=>playing?Math.min(dur(),ac.currentTime-startAt):pos;
function stop(){if(!playing)return;pos=now();playing=false;node.onended=null;node.stop();$('#play').textContent='پخش'}
function play(){
  ac.resume();const d=res[view],b=ac.createBuffer(d.length,d[0].length,SR);d.forEach((x,i)=>b.copyToChannel(x,i));
  node=ac.createBufferSource();node.buffer=b;node.connect(ac.destination);if(pos>=dur()-.05)pos=0;
  startAt=ac.currentTime-pos;node.start(0,pos);playing=true;$('#play').textContent='توقف';
  node.onended=()=>{playing=false;pos=0;$('#play').textContent='پخش';draw()};
  (function loop(){if(playing){draw();requestAnimationFrame(loop)}})();
}
$('#play').onclick=()=>playing?stop():play();
seg('#ab',v=>{const p=playing;stop();view=v;draw();if(p)play()});
function draw(){
  const c=$('#wave'),w=c.width=c.clientWidth*2,h=c.height=192,g=c.getContext('2d'),d=res[view][0],step=Math.floor(d.length/(w/6))||1;
  for(let x=0,i=0;x<w;x+=6,i+=step){let m=0;for(let j=i;j<i+step&&j<d.length;j+=8)m=Math.max(m,Math.abs(d[j]));
    g.fillStyle=getComputedStyle(document.documentElement).getPropertyValue(x/w<now()/dur()?'--blue':'--wave');const y=Math.max(4,m*h);g.fillRect(x,(h-y)/2,4,y)}
}
$('#wave').onclick=e=>{const p=playing,r=e.target.getBoundingClientRect();stop();pos=(e.clientX-r.left)/r.width*dur();draw();if(p)play()};

/* دانلود */
const pcm=d=>Int16Array.from(d,v=>Math.max(-1,Math.min(1,v))*32767);
function save(parts,ext){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(parts,{type:'audio/'+ext}));ext=ext=='mpeg'?'mp3':ext;a.download=file.name.replace(/\.[^.]+$/,'')+'-matix.'+ext;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
$('#wav').onclick=()=>{
  const ch=res.out.map(pcm),n=ch.length,len=ch[0].length,data=new Int16Array(len*n);
  ch.forEach((c,k)=>{for(let i=0;i<len;i++)data[i*n+k]=c[i]});
  const v=new DataView(new ArrayBuffer(44)),s=(o,t)=>[...t].forEach((x,i)=>v.setUint8(o+i,x.charCodeAt()));
  s(0,'RIFF');v.setUint32(4,36+data.byteLength,true);s(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,n,true);
  v.setUint32(24,SR,true);v.setUint32(28,SR*n*2,true);v.setUint16(32,n*2,true);v.setUint16(34,16,true);s(36,'data');v.setUint32(40,data.byteLength,true);
  save([v,data],'wav');
};
$('#mp3').onclick=async e=>{
  const btn=e.currentTarget;btn.disabled=true;
  try{
    if(!window.lamejs)await new Promise((ok,no)=>{const s=document.createElement('script');s.src=CDN+'lamejs@1.2.1/lame.min.js';s.onload=ok;s.onerror=no;document.head.append(s)});
    const ch=res.out.map(pcm),enc=new lamejs.Mp3Encoder(ch.length,SR,ch.length>1?256:192),parts=[];
    for(let i=0;i<ch[0].length;i+=1152){parts.push(new Uint8Array(enc.encodeBuffer(...ch.map(c=>c.subarray(i,i+1152)))));if(i%(1152*200)==0)await tick()}
    parts.push(new Uint8Array(enc.flush()));save(parts,'mpeg');
  }catch{$('#err').textContent='ساخت MP3 نشد؛ WAV را دانلود کن.'}
  btn.disabled=false;
};

/* حالت شب و روز */
$('#theme').onclick=()=>{const r=document.documentElement,t=r.dataset.theme=='dark'?'light':'dark';r.dataset.theme=t;try{localStorage.theme=t}catch{}if(res)draw()};

/* ضبط مستقیم؛ فیلترهای خود مرورگر خاموش است تا پردازش دست ما باشد */
let recorder,asking=false;
$('#rec').onclick=async()=>{
  if(recorder){recorder.stop();return}
  if(asking)return;asking=true;$('#err').textContent='';
  let stream;
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
    stop();ac=ac||new AudioContext();await ac.resume();
    const src=ac.createMediaStreamSource(stream),an=ac.createAnalyser(),buf=new Float32Array(an.fftSize),parts=[],t0=Date.now();src.connect(an);
    recorder=new MediaRecorder(stream);
    recorder.ondataavailable=e=>parts.push(e.data);
    const timer=setInterval(()=>{
      an.getFloatTimeDomainData(buf);$('#meter').style.width=Math.min(100,Math.max(...buf)*140)+'%';
      const s=(Date.now()-t0)/1000|0;$('#rt').textContent='توقف ضبط '+fa(s/60|0)+':'+fa(s%60).padStart(2,'۰');
      if(s>=1190)recorder?.stop();
    },100);
    recorder.onstop=()=>{
      clearInterval(timer);stream.getTracks().forEach(t=>t.stop());src.disconnect();
      const type=recorder.mimeType;recorder=null;
      pick(new File(parts,'recording.'+(type.includes('mp4')?'m4a':'webm'),{type}));
      $('#name').textContent='صدای ضبط‌شده آماده است';$('#rt').textContent='ضبط دوباره';$('#rec').classList.remove('live');$('#meter').style.width=0;
    };
    recorder.start();$('#rec').classList.add('live');
  }catch{stream?.getTracks().forEach(t=>t.stop());recorder=null;$('#err').textContent='دسترسی به میکروفون ممکن نشد. اجازه‌ی آن را در مرورگر بده.'}
  asking=false;
};
