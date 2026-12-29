const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
$('.menu').onclick=e=>{const o=$('#nav').classList.toggle('open');e.target.setAttribute('aria-expanded',o)};
// company finder: reads the same file the checklist uses, only when first needed
const HOW={online:'Online',phone:'By phone',post:'By post',branch:'In branch',store:'In store',app:'In the app',email:'By email',chat:'By chat'};
let ORGS, loading;
const load=()=>loading||(loading=fetch('/check/guidance.json').then(r=>{if(!r.ok)throw 0;return r.json()}).then(g=>{ORGS=Object.values(g.orgs).filter(o=>o.v===1&&o.m&&o.m.length).map(o=>{const m=o.m[0];return{n:o.n,c:(m.c||[]).map(c=>HOW[c]||c.replace(/_/g,' ')).join(', '),p:m.pr||'',t:m.t||'',u:m.u||o.h||'',d:o.d||''}})}).catch(e=>{loading=null;throw e}));
async function find(q){try{await load()}catch(e){$('#res').innerHTML='<p>The company search is not loading just now. Your checklist still covers each company.</p>';return}
 if(q===$('#q').value)show(q)}
function show(q){q=q.trim().toLowerCase();const r=$('#res');if(q.length<2){r.innerHTML='';return}
 const re=new RegExp('\\b'+q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
 const hits=ORGS.filter(o=>re.test(o.n)).sort((a,b)=>(a.n.toLowerCase().indexOf(q)-b.n.toLowerCase().indexOf(q))||a.n.length-b.n.length);
 if(!hits.length){r.innerHTML='<p>We have not checked that one yet. Your checklist still tells you what to take.</p>';return}
 const o=hits[0], row=(t,v)=>v?`<dt>${t}</dt><dd>${esc(v)}</dd>`:'';
 r.innerHTML=`<article><h3>${esc(o.n)}</h3><dl>${row('How',o.c)}${row('What they ask for',o.p)}${row('How long',o.t)}</dl><p class="fine">Checked ${new Date(o.d).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'})}. ${/^https:/.test(o.u)?`<a href="${esc(o.u)}" rel="noopener" target="_blank">Their page</a>`:''}</p></article>`+(hits.length>1?`<p class="fine">Also: ${hits.slice(1,4).map(h=>esc(h.n)).join(', ')}</p>`:'')}
const q=$('#q'); q.onfocus=()=>load().catch(()=>{}); q.oninput=()=>find(q.value); $$('.finder .chips button').forEach(b=>b.onclick=()=>{q.value=b.dataset.q;find(q.value)});
// planner (A)
const PLAN={marriage:[['Marriage certificate copies','Order spares from the General Register Office'],['HM Passport Office','New passport, £102 online'],['DVLA driving licence','Free, by post'],['HMRC','Online or in the app'],['Banks and cards','Each has its own process'],['Employer and pension','Payroll and records'],['GP and council','Records and council tax']],
 divorce:[['Final Order and certificate','These show how your names connect'],['Banks and cards','Ask which proof they accept'],['Employer and council','Builds proof you use your name'],['DVLA driving licence','Free, by post'],['HMRC','Online or in the app'],['HM Passport Office','Usually last, with proof of use']]};
if($('#tasks')){let tab='marriage';const done={marriage:new Set([0]),divorce:new Set()};const C=2*Math.PI*52;
 const draw=()=>{const l=PLAN[tab],d=done[tab];$('#tasks').innerHTML=l.map((t,i)=>`<li><label><input type="checkbox" data-i="${i}" ${d.has(i)?'checked':''}><span><b>${t[0]}</b><small>${t[1]}</small></span></label></li>`).join('');ring()};
 const ring=()=>{const n=done[tab].size,t=PLAN[tab].length;$('#arc').style.strokeDasharray=C;$('#arc').style.strokeDashoffset=C*(1-n/t);$('#pct').textContent=`${n} of ${t} done`};
 $('#tasks').onchange=e=>{const i=+e.target.dataset.i;done[tab][e.target.checked?'add':'delete'](i);ring()};
 $$('[role=tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;$$('[role=tab]').forEach(x=>x.setAttribute('aria-selected',x===b));draw()});draw()}
