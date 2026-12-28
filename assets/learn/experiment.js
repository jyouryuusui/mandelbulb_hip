'use strict';
(() => {
const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s));
const q=new URLSearchParams(location.search);
const choice=(k,opts,fallback)=>opts.includes(q.get(k))?q.get(k):fallback;
const def={p:8,c:0,f:40};
const cams=['2.7 / 1.42 / 2.85','0 / 0 / 4.17','0 / 4.15 / 0.40'];
const axes=['斜め','正面','真上付近'];
let state={...def}, pin=null;
let work=choice('work',all('[data-work]').map(b=>b.dataset.work),'009');
let messageTimer;
function feedback(msg){
  $('#toast').textContent=msg;
  clearTimeout(messageTimer);
  messageTimer=setTimeout(()=>$('#toast').textContent='',3000);
}
async function copyString(text) {
  try{await navigator.clipboard.writeText(text);feedback('コピーしました');return}
  catch(e){
    const input=document.createElement('textarea');
    input.value=text;input.style.position='fixed';input.style.left='-200vw';
    document.body.append(input);input.select();
    let ok=false;
    try{ok=document.execCommand('copy')}catch(err){}
    input.remove();
    if(ok)feedback('コピーしました');else window.prompt('選択してコピーしてください',text);
  }
}
all('[data-copy]').forEach(b=>b.onclick=()=>copyString(document.getElementById(b.dataset.copy).textContent));
const photo=s=>'assets/learn/p'+s.p+'-c'+s.c+'-f'+s.f+'.webp';
const caption=s=>s.p+'乗　'+axes[s.c]+'　'+s.f+'°';
const setPush=(btn,value)=>btn.setAttribute('aria-pressed',String(value));
const groups={p:'degree',c:'angle',f:'zoom'};
function query(where) {
  const url=new URL('learn.html','https://jyouryuusui.github.io/mandelbulb_hip/');
  for(const k of Object.keys(groups))url.searchParams.set(k,state[k]);
  url.searchParams.set('work',work);
  if(pin){url.searchParams.set('a',[pin.p,pin.c,pin.f].join('-'));url.searchParams.set('split',$('#divider').value)}
  url.hash=where;return url;
}
function updateURL(where){
  if(!/^https?:$/.test(location.protocol))return;
  const url=query(where);
  history.replaceState(null,'',url.search+url.hash);
}
function validate(k,n){
  return all('#'+groups[k]+' button').some(b=>b.dataset.value===String(n));
}
for (const k of Object.keys(groups)){
  if(validate(k,q.get(k)))state[k]=Number(q.get(k));
  all('#'+groups[k]+' button').forEach(b=>b.onclick=()=>{
    state[k]=Number(b.dataset.value);paint();updateURL('try');
  });
}
if(q.has('a')){
  const a=q.get('a').split('-');
  if(a.length===3 && validate('p',a[0]) && validate('c',a[1]) && validate('f',a[2])){
    pin={p:+a[0],c:+a[1],f:+a[2]};
    if(q.has('split'))$('#divider').value=q.get('split');
  }
}
function wipe(){
  $('#plate').style.setProperty('--wipe',$('#divider').value+'%');
}
function paint(){
  for(const k of Object.keys(groups)){
    all('#'+groups[k]+' button').forEach(b=>setPush(b,+b.dataset.value===state[k]));
  }
  const {p,c,f}=state;
  $('#bulb').src=photo(state);$('#bulb').alt=caption(state)+' のマンデルバルブ';
  $('#fullImage').href=photo(state);$('#plateLabel').textContent=(pin?'B　':'')+caption(state);
  $('#readFov').textContent=f+'°';$('#readCamera').textContent=cams[c];
  $('#editTitle').textContent=p===8?'8乗のままなら、ここは飛ばせます':p+'乗の形に変える';
  $('#vexTitle').textContent=p+'乗用の4行';
  $('#powerVex').textContent=[
    'float a=acos(clamp(z.y/max(r,1e-7),-1.,1.))*'+p+';',
    'float b=atan2(z.z,z.x)*'+p+';',
    'dr='+p+'*pow(r,'+(p-1)+')*dr+1;',
    'z=pow(r,'+p+')*set(sin(a)*cos(b),cos(a),sin(a)*sin(b))+p;'
  ].join('\n');
  for(const e of ['#pinned','#leftLabel','.splitline','#wipe'])$(e).hidden=!pin;
  setPush($('#pin'),!!pin);
  $('#pin').textContent=pin?'比較を終了':'今の絵を比較用に固定';
  const hints=[
    '同じ視点で画角を14°に。中央の房を見てください。',
    '上と下で、模様は同じに見えますか。斜めからも見比べてみましょう。',
    '中心を囲む輪に注目。何乗するかを変えて、輪の角を数えてみましょう。'
  ];
  let hint=c===0 && f!==40?'画角を保って、今度は「真上付近」へ。輪郭に隠れた規則が見えてきます。':hints[c];
  if(pin){
    $('#pinned').src=photo(pin);$('#pinned').alt='比較用 '+caption(pin);
    $('#leftLabel').textContent='A　'+caption(pin);wipe();
    hint=photo(pin)===photo(state)?'Aに固定しました。値をひとつ変えてください。':'画像の下のつまみを動かすと、左のAと右のBを比較できます。';
  }
  $('#hint').textContent=hint;
}
$('#pin').onclick=()=>{pin=pin?null:{...state};$('#divider').value=50;paint();updateURL('try')};
$('#restore').onclick=()=>{state={...def};pin=null;paint();updateURL('try')};
$('#divider').oninput=wipe;$('#divider').onchange=()=>updateURL('try');
$('#surprise').onclick=()=>{
  const before=photo(state);
  do { state={p:3+Math.floor(Math.random()*8),c:Math.floor(Math.random()*3),f:[40,24,14][Math.floor(Math.random()*3)]} } while(photo(state)===before);
  paint();updateURL('try')
};
$('#share').onclick=()=>copyString(query('try').href);
paint();
function promptText(){
 const item=$('#subject').selectedOptions[0];
 const panel=document.getElementById('case-'+item.value);
 const code=panel.querySelector('.original').textContent;
 const f=panel.dataset.frame;
 $('#prompt').textContent=[
  'Houdini の '+item.textContent+' を使っています。目的は「'+($('#goal').value.trim()||'構図を改善する')+'」。',
  '残す条件は「'+($('#keep').value.trim()||'元の構図と照明を保つ')+'」。',
  '変更候補は '+code+' です。第'+f+'フレーム、384×240、画角'+panel.dataset.fov+'度、カメラと照明を固定します。',
  'まずこの値の働きを説明し、他の値を固定したまま試す3案を、元の値を含めて提案してください。',
  '各案の変更箇所、予想される見た目、崩れそうな箇所、比較に使う目印を表にしてください。変更する行だけを示し、実測した事実と予想を分けてください。',
  '次に私が比較画像を渡すまで、どの案が良いかは決めないでください。'
 ].join('\n');
}
function pick(id){
 work=id;
 all('[data-work]').forEach(b=>setPush(b,b.dataset.work===id));
 all('.cases .recipe').forEach(el=>el.hidden=el.id!=='case-'+id);
}
all('[data-work]').forEach(b=>b.onclick=()=>{pick(b.dataset.work);updateURL('recipes')});
pick(work);
for(const item of ['#goal','#keep','#subject'])$(item).addEventListener('input',promptText);
promptText();
const canvas=$('#plane'),ctx=canvas.getContext('2d',{alpha:false});
const W=canvas.width,H=canvas.height;
let cx=-.54,cy=0,span=3.6,u=-1,v=0,limit=96;
function draw(){
 const grid=ctx.createImageData(W,H);
 const palette=[[3,11,17],[9,29,46],[13,72,92],[30,139,149],[134,215,195],[253,223,162]];
 limit=Math.min(512,96+Math.round(22*Math.log2(3.6/span)));
 const lut=Array.from({length:limit+1},(_,i)=>{
   const t=5*(1-Math.exp(-i/Math.sqrt(limit*2.3))), j=Math.min(4,Math.floor(t));
   return palette[j].map((a,k)=>Math.round(a+(palette[j+1][k]-a)*(t-j)));
 });
 for(let row=0;row<H;row++){
    const b=cy+(H*.5-row-.5)*span/W;
    for(let col=0;col<W;col++){
      const a=cx+(col+.5-W*.5)*span/W;
      let x=0,y=0,i=0;
      while(i<limit && x*x+y*y<=4){
        const nx=x*x-y*y+a;y=2*x*y+b;x=nx;i++;
      }
      const color=x*x+y*y>4?lut[i]:lut[0], j=4*(row*W+col);
      grid.data[j]=color[0];grid.data[j+1]=color[1];grid.data[j+2]=color[2];grid.data[j+3]=255;
    }
 }
 ctx.putImageData(grid,0,0);
 $('#zoomIn').disabled=span<.000005;
 setPush($('#whole'),span===3.6);setPush($('#valley'),span===.058);
 describe();
}
function fmt(n){return String(Number(n.toFixed(5))).replace('-','−')}
function pair(x,y){return fmt(x)+(Math.abs(y)<1e-7?'':(y<0?' − ':' + ')+fmt(Math.abs(y))+'i')}
function describe(){
 const a=.5+(u-cx)/span,b=.5-(v-cy)/span*W/H;
 const mark=$('#mark');
 mark.style.left=a*100+'%';mark.style.top=b*100+'%';
 mark.hidden=a<0||a>1||b<0||b>1;
 let x=0,y=0,n=0;const trace=['0'];
 while(n<limit && x*x+y*y<=4){
   let nx=x*x-y*y+u;y=2*x*y+v;x=nx;n++;
   if(n<=4)trace.push(pair(x,y));
 }
 const escaped=x*x+y*y>4;
 $('#complex').textContent='c = '+(span<.0001?u.toFixed(10)+(v<0?' − ':' + ')+Math.abs(v).toFixed(10)+'i':pair(u,v));
 $('#track').textContent=trace.join(' → ')+(n>4?' → …':'');
 let note=escaped?n+'回目に半径2を超えました。':limit+'回まで半径2を超えていません。';
 if(u===-2&&v===0)note='2に着いたら、次も2。ちょうど境界にいます。';
 if(u===-1&&v===0)note='0と−1を往復するので、いつまで続けても外に出ません。';
 $('#answer').textContent=note;
 all('[data-c]').forEach(el=>setPush(el,el.dataset.c===u+','+v));
}
function home(){cx=-.54;cy=0;span=3.6;draw()}
$('#whole').onclick=home;
$('#valley').onclick=()=>{cx=u=-.745;cy=v=.113;span=.058;draw()};
$('#zoomIn').onclick=()=>{cx=u;cy=v;span/=4;draw()};
all('[data-c]').forEach(el=>el.onclick=()=>{[u,v]=el.dataset.c.split(',').map(Number);home()});
canvas.onclick=e=>{
 const r=canvas.getBoundingClientRect();
 u=cx+((e.clientX-r.left)/r.width-.5)*span;v=cy+(.5-(e.clientY-r.top)/r.height)*span*H/W;describe();
};
canvas.addEventListener('keydown',e=>{
 const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key];
 if(!d)return;
 e.preventDefault();
 u=Math.max(cx-span/2,Math.min(cx+span/2,u+d[0]*span/100));
 v=Math.max(cy-span*H/(2*W),Math.min(cy+span*H/(2*W),v+d[1]*span/100));describe();
});
draw();
})();