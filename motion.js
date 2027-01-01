// Shared motion: the animated cursor and the circuit drawn on blue areas.
// Nothing here runs when the visitor asks the system for reduced motion.
const Motion=(()=>{
const calm=matchMedia('(prefers-reduced-motion:reduce)').matches,mouse=matchMedia('(hover:hover) and (pointer:fine)').matches;

// The cursor: an exact dot, a ring that wraps buttons, and a trail like a signal on a wire.
// cards: selector of large areas that show a word instead. word(el): that word.
function cursor({cards='',word=()=>''}={}){
 if(calm||!mouse||!HTMLElement.prototype.showPopover)return;
 const css=document.createElement('style');
 css.textContent=`html.cur,html.cur *{cursor:none!important}html.cur :is(input,textarea,video,select){cursor:auto!important}
#cur{position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:none;overflow:hidden;pointer-events:none;opacity:0;transition:opacity .2s;view-transition-name:cursor}
html.cur #cur{opacity:1}html.cur #cur.native{opacity:0}#cur svg{position:absolute;inset:0;width:100%;height:100%}
#cur polyline{fill:none;stroke-linecap:round;stroke-linejoin:round}#cur .a{stroke:#0b0d14;stroke-width:6;opacity:.25}#cur .b{stroke:#ffb800;stroke-width:3.500}
#cur i{position:absolute;left:0;top:0;display:block;box-sizing:border-box}#cur .ring{border:2px solid #1240e0;transition:border-color .2s,background-color .2s;display:grid;place-items:center;color:#0b0d14;font:600 15px "Space Grotesk",Inter,sans-serif}
#cur.blue .ring{border-color:#fff}#cur.word .ring{background:#ffb800;border-color:#0b0d14}#cur .ring span{opacity:0;transition:opacity .15s}#cur.word .ring span{opacity:1}
#cur .dot{width:14px;height:14px;margin:-7px;border-radius:50%;background:#ffb800;border:2px solid #0b0d14}#cur.word .dot,#cur.word svg{opacity:0}
#cur .hit{width:28px;height:28px;margin:-14px;border-radius:50%;border:3px solid #ffb800}`;
 document.head.append(css);
 const c=document.createElement('div');c.id='cur';c.popover='manual';c.setAttribute('aria-hidden','true');
 c.innerHTML='<svg><polyline class="a"/><polyline class="b"/></svg><i class="ring"><span></span></i><i class="dot"></i>';document.body.append(c);c.showPopover();
 const [a,b]=c.querySelectorAll('polyline'),ring=c.querySelector('.ring'),dot=c.querySelector('.dot'),label=ring.firstChild;
 let x=0,y=0,el=null,mode='',live=false,box=null;const tail=Array.from({length:12},()=>[0,0]);
 // A modal dialog opens above everything: put the cursor back on top of it.
 document.querySelectorAll('dialog').forEach(d=>new MutationObserver(()=>{if(d.open){c.hidePopover();c.showPopover()}look(document.elementFromPoint(x,y))}).observe(d,{attributes:true,attributeFilter:['open']}));
 function look(t){
  if(!t||!t.closest)return;
  const small=t.closest('a,button,label,[role=button]'),big=cards&&t.closest(cards),native=t.closest('input,textarea,video[controls],select');
  // Inside a card, only its own action button is wrapped. The rest of the card shows the word.
  const act=big&&t.closest('.try');
  mode=native?'native':big&&!act?'word':small?'hug':'';el=act||small;
  if(mode==='word')label.textContent=word(big);
  c.className=mode+(t.closest('.hero,.top,.talk,.school,header')&&!t.closest('form')?' blue':'');
 }
 function frame(){
  let moving=false;
  tail[0]=[x,y];for(let i=1;i<tail.length;i++){const p=tail[i],q=tail[i-1],k=.42;const dx=(q[0]-p[0])*k,dy=(q[1]-p[1])*k;p[0]+=dx;p[1]+=dy;if(Math.abs(dx)+Math.abs(dy)>.1)moving=true}
  const s=tail.map(p=>p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ');a.setAttribute('points',s);b.setAttribute('points',s);
  dot.style.transform=`translate(${x}px,${y}px)`;
  let g={x:x-19,y:y-19,w:38,h:38,r:19};
  if(mode==='word')g={x:x-38,y:y-38,w:76,h:76,r:38};
  else if(mode==='hug'&&el?.isConnected){const r=el.getBoundingClientRect();g={x:r.x-5,y:r.y-5,w:r.width+10,h:r.height+10,r:Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius)||4,r.height/2)+5}}
  if(!box)box={...g};for(const k in g){const d=(g[k]-box[k])*.24;box[k]+=d;if(Math.abs(d)>.05)moving=true}
  ring.style.cssText=`width:${box.w}px;height:${box.h}px;border-radius:${box.r}px;transform:translate(${box.x}px,${box.y}px)`;
  live=moving;if(live)requestAnimationFrame(frame);
 }
 const wake=()=>{if(!live){live=true;requestAnimationFrame(frame)}},root=document.documentElement;
 addEventListener('pointermove',e=>{
  if(e.pointerType!=='mouse'){root.classList.remove('cur');return}
  x=e.clientX;y=e.clientY;if(!root.classList.contains('cur')){tail.forEach(p=>{p[0]=x;p[1]=y});box=null;root.classList.add('cur')}
  look(e.target);wake()},{passive:true});
 root.addEventListener('pointerleave',()=>root.classList.remove('cur'));
 addEventListener('scroll',()=>{if(root.classList.contains('cur')){look(document.elementFromPoint(x,y));wake()}},{passive:true});
 addEventListener('click',()=>requestAnimationFrame(()=>{look(document.elementFromPoint(x,y));wake()}));
 addEventListener('pointerdown',e=>{if(e.pointerType!=='mouse'||mode==='native')return;const h=document.createElement('i');h.className='hit';c.append(h);
  h.animate([{transform:`translate(${x}px,${y}px) scale(.5)`,opacity:1},{transform:`translate(${x}px,${y}px) scale(3)`,opacity:0}],{duration:550,easing:'cubic-bezier(.2,.8,.2,1)'}).onfinish=()=>h.remove()});
 // Main buttons lean towards the pointer.
 document.addEventListener('pointermove',e=>{const m=e.target.closest?.('.btn');if(!m)return;const r=m.getBoundingClientRect();m.style.translate=`${((e.clientX-r.left)/r.width-.5)*8}px ${((e.clientY-r.top)/r.height-.5)*8}px`},{passive:true});
 document.addEventListener('pointerout',e=>{const m=e.target.closest?.('.btn');if(m&&!m.contains(e.relatedTarget))m.style.translate=''});
}

// The circuit: signals run on a grid, nodes light up near the pointer, a click sends new signals.
function circuit(canvas,running=()=>true){
 const host=canvas.parentElement,g=canvas.getContext('2d'),S=56,DIR=[[1,0],[0,1],[-1,0],[0,-1]];
 let W,H,seen=false,raf=0,last=0,px=-999,py=-999,sig=[],wires=[];
 let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
 function size(){
  const d=Math.min(devicePixelRatio||1,2);W=host.clientWidth;H=host.clientHeight;canvas.width=W*d;canvas.height=H*d;g.setTransform(d,0,0,d,0,0);
  seed=7;wires=[];const cols=Math.ceil(W/S),rows=Math.ceil(H/S);
  for(let n=0;n<Math.max(4,Math.round(rows*.75));n++){let cx=-1,cy=Math.floor(rnd()*rows);const w=[[cx,cy]];while(cx<cols+1){cx+=2+Math.floor(rnd()*5);w.push([cx,cy]);if(rnd()<.75){cy=Math.max(0,Math.min(rows,cy+(rnd()<.5?-1:1)*(1+Math.floor(rnd()*3))));w.push([cx,cy])}}wires.push(w)}
  paint(0);
 }
 const add=(x,y,d,life,sun)=>{if(sig.length<40)sig.push({p:[[x,y]],x,y,d,t:0,life,sun,v:5+Math.random()*3})};
 function spawn(){const r=Math.random(),rows=Math.ceil(H/S),cols=Math.ceil(W/S);r<.6?add(-1,Math.floor(Math.random()*rows),0,99,Math.random()<.45):add(Math.floor(Math.random()*cols),rows+1,3,99,Math.random()<.45)}
 function paint(dt){
  g.clearRect(0,0,W,H);g.lineWidth=2;g.strokeStyle='#ffffff1f';g.lineJoin='round';
  for(const w of wires){g.beginPath();g.moveTo(w[0][0]*S,w[0][1]*S);for(let i=1;i<w.length-1;i++)g.arcTo(w[i][0]*S,w[i][1]*S,w[i+1][0]*S,w[i+1][1]*S,18);g.lineTo(w.at(-1)[0]*S,w.at(-1)[1]*S);g.stroke()}
  const R=170;for(let i=Math.floor((px-R)/S);i<=(px+R)/S;i++)for(let j=Math.floor((py-R)/S);j<=(py+R)/S;j++){const k=1-Math.hypot(i*S-px,j*S-py)/R;if(k>0){g.globalAlpha=k*.8;g.fillStyle='#fff';const s=3+k*5;g.fillRect(i*S-s/2,j*S-s/2,s,s)}}
  g.lineWidth=3;g.lineCap='round';
  for(const s of sig){
   s.t+=dt*s.v;s.life-=dt;
   while(s.t>=1){s.t--;s.x+=DIR[s.d][0];s.y+=DIR[s.d][1];s.p.push([s.x,s.y]);if(s.p.length>4)s.p.shift();if(Math.random()<.32)s.d=(s.d+(Math.random()<.5?1:3))%4}
   const hx=s.x+DIR[s.d][0]*s.t,hy=s.y+DIR[s.d][1]*s.t,pts=[...s.p,[hx,hy]];g.strokeStyle=s.sun?'#ffb800':'#fff';
   // The tail fades with distance from the head.
   let far=0;for(let i=pts.length-1;i>0;i--){const A=pts[i],B=pts[i-1];g.globalAlpha=Math.max(0,1-far/3.200)*Math.min(1,s.life*2)*.9;g.beginPath();g.moveTo(A[0]*S,A[1]*S);g.lineTo(B[0]*S,B[1]*S);g.stroke();far+=Math.abs(A[0]-B[0])+Math.abs(A[1]-B[1])}
  }
  g.globalAlpha=1;sig=sig.filter(s=>s.life>0&&s.x>-4&&s.y>-4&&s.x<W/S+4&&s.y<H/S+5);
 }
 function tick(now){raf=0;const dt=Math.min(.05,(now-last)/1000);last=now;if(running()&&sig.length<9&&Math.random()<dt*3)spawn();paint(dt);if(seen&&(running()||sig.length))go()}
 function go(){if(!raf&&!calm&&seen&&!document.hidden)raf=requestAnimationFrame(tick)}
 new ResizeObserver(size).observe(host);
 if(calm)return()=>{};
 new IntersectionObserver(e=>{seen=e[0].isIntersecting;last=performance.now();go()}).observe(host);
 document.addEventListener('visibilitychange',()=>{last=performance.now();go()});
 if(mouse){host.addEventListener('pointermove',e=>{const r=host.getBoundingClientRect();px=e.clientX-r.left;py=e.clientY-r.top;if(!raf)paint(0)},{passive:true});host.addEventListener('pointerleave',()=>{px=py=-999;if(!raf)paint(0)})}
 host.addEventListener('pointerdown',e=>{const r=host.getBoundingClientRect(),x=Math.round((e.clientX-r.left)/S),y=Math.round((e.clientY-r.top)/S);for(let d=0;d<4;d++)add(x,y,d,1.400,true);last=performance.now();go()});
 return()=>{last=performance.now();go()};
}
return{calm,mouse,cursor,circuit};
})();
