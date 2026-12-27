const $=(s,p=document)=>p.querySelector(s), $$=(s,p=document)=>[...p.querySelectorAll(s)];
const el=(t,x,c)=>{const e=document.createElement(t); if(x!=null)e.textContent=x; if(c)e.className=c; return e};
const API="/api/patrick-refs";
async function api(rota,op){
  const q=await fetch(API+rota,{cache:"no-store",...op});
  if(q.status===401){location.replace("/login.html?volta=/refs/"); return new Promise(()=>{})}
  const d=await q.json(); if(!q.ok)throw Error(d.erro); return d;
}
const calmo=matchMedia("(prefers-reduced-motion:reduce)"), cartoes=new Map(), ocupadas=new Set();
let refs=[], aba=["ver","aprovada","reprovada"].includes(location.hash.slice(1))?location.hash.slice(1):"ver", caiu=false;
const VAZIO={ver:"Nenhuma ref esperando você. As próximas que eu buscar aparecem aqui.",aprovada:"Nenhuma aprovada ainda. A ref que você aprovar vai para o grupo Refs e brutos.",reprovada:"Nenhuma reprovada."};
const curtidas=n=>n>=1e6?(n/1e6).toLocaleString("pt-BR",{maximumFractionDigits:1})+" mi":Math.floor(n/1e3)+" mil";

function avisa(t,cod,dur){const a=$("#aviso"), b=$("button",a); $("span",a).textContent=t; b.hidden=!cod; b.onclick=()=>{a.className=""; responde(cod,"desfazer")}; a.className="vai"; clearTimeout(avisa.t); avisa.t=setTimeout(()=>a.className="",dur||(cod?7000:5000))}

function cria(r){
  const c=$("#molde").content.firstElementChild.cloneNode(true), t=$(".tela",c), v=$("video",c), i=$("input",c), b=$(".toca",c);
  c.style.viewTransitionName="r-"+r.cod; v.poster=API+"/"+r.cod+".jpg"; v.src=API+"/"+r.cod+".mp4";
  const rot=()=>b.setAttribute("aria-label",(v.paused?"Tocar ":"Pausar ")+r.nome); rot();
  b.onclick=()=>v.paused?v.play().catch(()=>avisa("Esse vídeo não abriu.")):v.pause();
  v.onplay=()=>{$$("video").forEach(o=>o!==v&&o.pause()); t.classList.add("tocando","andou"); rot()};
  v.onpause=()=>{t.classList.remove("tocando"); rot()};
  v.ontimeupdate=()=>{const p=v.duration?v.currentTime/v.duration:0; i.value=p*1000; i.style.setProperty("--p",p*100+"%")};
  i.oninput=()=>{if(v.duration)v.currentTime=i.value/1000*v.duration};
  $(".dura",c).textContent=Math.round(r.dura)+" s"; $("h2",c).textContent=r.nome; $(".assunto",c).textContent=r.assunto;
  const a=el("a","@"+r.conta); a.href="https://www.instagram.com/reel/"+r.cod+"/"; a.target="_blank"; a.rel="noreferrer"; a.title="Abrir no Instagram";
  $(".meta",c).append(curtidas(r.curtidas)+" de curtidas".replace("de ",r.curtidas>=1e6?"de ":"")+(r.postado?", "+r.postado:""),el("br"),a);
  return c;
}
function preenche(c,r){
  const s=$(".sinais",c), a=$(".acoes",c); s.replaceChildren(); a.replaceChildren();
  if(r.ate&&r.lugar!=="reprovada"){const p=el("p"); p.append(el("i",null,"juiz a"),"Gravar até "+r.ate); s.append(p)}
  if(r.aviso)s.append(el("p",r.aviso,r.erro?"erro":"no")); s.hidden=!s.childElementCount;
  const bt=(t,acao,cls)=>{const b=el("button",null,cls); b.type="button"; if(acao==="reprovar")b.append(el("i",null,"juiz v")); b.append(t); b.onclick=()=>responde(r.cod,acao); a.append(b)};
  if(r.erro)bt("Tentar de novo","tentar");
  if(r.lugar!=="aprovada"&&!(r.erro&&r.travada))bt(r.lugar==="ver"?"Aprovar":"Aprovar mesmo assim","aprovar",r.lugar==="ver"?"sim":"");
  if(r.lugar!=="reprovada"&&!r.travada){bt("Reprovar","reprovar"); if(r.lugar==="ver")a.prepend(a.lastChild)}
  a.hidden=!a.childElementCount;
}
function pinta(){
  const n={ver:0,aprovada:0,reprovada:0}; refs.forEach(r=>n[r.lugar]++);
  $$("nav button").forEach(b=>{b.setAttribute("aria-selected",b.dataset.aba===aba); $("span",b).textContent=" "+n[b.dataset.aba]});
  document.title=(n.ver?"("+n.ver+") ":"")+"Refs do Patrick";
  const g=$("#grade"), lista=refs.filter(r=>r.lugar===aba).sort((a,b)=>aba==="ver"?!!b.ate-!!a.ate:0), quer=new Set(lista.map(r=>r.cod));
  for(const [k,c] of cartoes)if(!quer.has(k)&&c.isConnected){$("video",c).pause(); c.remove()}
  lista.forEach((r,i)=>{let c=cartoes.get(r.cod); if(!c)cartoes.set(r.cod,c=cria(r)); const ass=JSON.stringify(r); if(c.dataset.ass!==ass){preenche(c,r); c.dataset.ass=ass} if(g.children[i]!==c)g.insertBefore(c,g.children[i]||null)});
  $("#vazio").hidden=lista.length>0; $("#vazio").textContent=VAZIO[aba];
}
function recebe(r,anima){refs=r; anima&&document.startViewTransition&&!calmo.matches?document.startViewTransition(pinta):pinta()}

async function responde(cod,acao){
  if(ocupadas.has(cod))return; ocupadas.add(cod);
  const r=refs.find(x=>x.cod===cod), c=cartoes.get(cod), bs=c?$$(".acoes button",c):[]; bs.forEach(b=>b.disabled=true); let selo;
  try{
    if(c&&(acao==="aprovar"||acao==="reprovar")){$("video",c).pause(); selo=el("i",null,"apito "+acao); $(".tela",c).append(selo)}
    const [d]=await Promise.all([api("/responder",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({cod,acao})}),new Promise(k=>setTimeout(k,selo&&!calmo.matches?520:0))]);
    ocupadas.delete(cod); selo?.remove(); recebe(d.refs,true);
    if(acao==="aprovar")avisa(r.nome+": aprovada",cod); else if(acao==="reprovar")avisa(r.nome+": reprovada",cod); else if(acao==="desfazer")avisa("Desfeito",null,2200);
  }catch(e){avisa(e instanceof TypeError||e instanceof SyntaxError?"Não salvou. Vê a internet e tenta de novo.":e.message)}
  finally{ocupadas.delete(cod); selo?.remove(); bs.forEach(b=>b.disabled=false)}
}
$$("nav button").forEach(b=>b.onclick=()=>{aba=b.dataset.aba; history.replaceState(null,"","#"+aba); pinta(); scrollTo(0,0)});
$("nav").onkeydown=e=>{const d={ArrowRight:1,ArrowLeft:-1}[e.key]; if(d){const t=$$("nav button"), k=t[(t.indexOf(document.activeElement)+d+3)%3]; k.focus(); k.click()}};
async function busca(){
  if(document.hidden&&refs.length)return;
  try{const d=await api(""); caiu=false; if(!ocupadas.size&&JSON.stringify(d.refs)!==JSON.stringify(refs))recebe(d.refs,false)}
  catch(e){if(!caiu)avisa(e instanceof TypeError?"Sem internet. Tento de novo sozinho.":"O painel não respondeu ("+e.message+")."); caiu=true}
}
busca(); setInterval(busca,8000); document.addEventListener("visibilitychange",()=>document.hidden||busca());
