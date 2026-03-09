(function(){
'use strict';
if(document.getElementById('__dsc__'))return;

// ═══ TOKEN ════════════════════════════════════════════
let _tok=null,_tokTs=0;
let _tokenRenovando=false;
let _tokenSessaoExpirou=false;
let _tokenUltimoErro=0;

// Token capturado pelo injector.js (world: MAIN) via window.__MGT__

function syncTok(){
  const t=window.__MGT__;
  if(t&&t!==_tok){
    _tok=t;_tokTs=window.__MGTS__||Date.now();
    if(_tokenSessaoExpirou){_tokenSessaoExpirou=false;_tokenUltimoErro=0;log('Sessão restaurada ✓','ok');}
    uiToken();
  }
}
window.addEventListener('__mgt__',e=>{_tok=e.detail;_tokTs=Date.now();_tokenSessaoExpirou=false;_tokenUltimoErro=0;uiToken();});
setInterval(syncTok,800);
function getTok(){return _tok;}
function tokMins(){
  try{const p=(_tok||'').replace('Bearer ','').split('.');if(p.length!==3)return null;
  const pl=JSON.parse(atob(p[1]));return pl.exp?Math.round((pl.exp*1000-Date.now())/60000):null;}
  catch{return null;}
}

async function _renovarTokenSilencioso(){
  if(_tokenRenovando)return false;
  if(_tokenSessaoExpirou&&Date.now()-_tokenUltimoErro<5*60*1000)return false;
  _tokenRenovando=true;
  try{
    const code=await new Promise((resolve,reject)=>{
      const state=Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2);
      const iframe=document.createElement('iframe');
      iframe.style.cssText='display:none;position:fixed;top:-9999px;';
      document.body.appendChild(iframe);
      const timeout=setTimeout(()=>{try{document.body.removeChild(iframe);}catch(_){}reject(new Error('Timeout ao renovar token'));},20000);
      const monitor=setInterval(()=>{
        try{
          const url=iframe.contentWindow.location.href;
          if(url.includes('baap-sso-login')||url.includes('/login')){
            clearInterval(monitor);clearTimeout(timeout);
            try{document.body.removeChild(iframe);}catch(_){}
            reject(new Error('SESSAO_EXPIROU'));return;
          }
          const c=url.match(/code=([a-f0-9-]+)/)?.[1];
          if(c){clearInterval(monitor);clearTimeout(timeout);try{document.body.removeChild(iframe);}catch(_){}resolve(c);}
        }catch(_){}
      },50);
      iframe.src=`https://baap-sso-api.magazineluiza.com.br/auth?application_id=61df0c4efa2156a81962dd3c&url_callback=https://gestaoativos.magazineluiza.com.br&state=${state}`;
    });
    const res=await fetch(`https://baap-sso-api.magazineluiza.com.br/token/${code}`,{credentials:'include',headers:{'accept':'application/json, text/plain, */*'}});
    const data=await res.json();
    if(data?.value?.access_token){
      _tok='Bearer '+data.value.access_token;_tokTs=Date.now();
      window.__MGT__=_tok;window.__MGTS__=_tokTs;
      _tokenSessaoExpirou=false;_tokenUltimoErro=0;uiToken();
      log('Token renovado automaticamente ✓','ok');return true;
    }
  }catch(e){
    if(e.message==='SESSAO_EXPIROU'){
      if(!_tokenSessaoExpirou){log('Sessão expirou — clique em qualquer menu do portal para restaurar','warn');uiToken();}
      _tokenSessaoExpirou=true;_tokenUltimoErro=Date.now();
    }else{
      _tokenRenovando=false;
      const retry=await _renovarTokenSilencioso();
      if(!retry)_tokenUltimoErro=Date.now();
      return retry;
    }
  }finally{_tokenRenovando=false;}
  return false;
}

async function ensureToken(){
  const m=tokMins();
  if(_tok&&m!==null&&m<2)await _renovarTokenSilencioso();
}

setInterval(async()=>{
  const m=tokMins();
  if(_tok&&m!==null&&m<=1)await _renovarTokenSilencioso();
},60000);

// ═══ HELPERS ══════════════════════════════════════════
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// ═══ STATE ════════════════════════════════════════════
const API='https://gestao-ativos-api.magazineluiza.com.br';
const S={running:false,stop:false,results:[],startTime:null};

// ═══ API ══════════════════════════════════════════════
// Delega comandos pro injector.js (world: MAIN)
function cmdInjector(cmd, payload){
  return new Promise(function(resolve,reject){
    const id='cmd_'+Math.random().toString(36).slice(2);
    function handler(e){
      if(e.detail.id!==id)return;
      window.removeEventListener('__dsc_cmd_res__',handler);
      if(e.detail.error)reject(new Error(e.detail.error));
      else resolve(e.detail.data);
    }
    window.addEventListener('__dsc_cmd_res__',handler);
    window.dispatchEvent(new CustomEvent('__dsc_cmd__',{detail:{id,cmd,payload}}));
    setTimeout(()=>{
      window.removeEventListener('__dsc_cmd_res__',handler);
      reject(new Error('Timeout na comunicação com injector'));
    },30000);
  });
}

async function buscarAtivo(serial, placa, branch){
  return cmdInjector('buscar',{serial,placa,branch});
}

async function enviarAnexo(solId){
  await ensureToken();
  const auth=getTok();
  const res=await fetch(`${API}/v1/solicitation-attachments/${solId}`,{
    method:'POST',
    headers:{'Authorization':auth},
    body:new FormData(),
    credentials:'include'
  });
  if(!res.ok){const t=await res.text().catch(()=>'');throw new Error('Anexo HTTP '+res.status+': '+t.slice(0,80));}
  return true;
}

// ═══ PARSE DA LISTA ═══════════════════════════════════
function parseLinhas(text){
  const result=[];
  text.split('\n').forEach(function(line){
    line=line.trim();if(!line)return;
    const parts=line.split(/\s+/);
    if(parts.length>=2){
      result.push({placa:parts[0],serial:parts[1],raw:line});
    } else if(parts.length===1){
      // Só um valor — decide pelo formato se é serial (alfanum longo) ou placa (numérico curto)
      const v=parts[0];
      if(/^\d{1,8}$/.test(v)){result.push({placa:v,serial:'',raw:line});}
      else{result.push({placa:'',serial:v,raw:line});}
    }
  });
  return result;
}

// ═══ LÓGICA PRINCIPAL ════════════════════════════════
async function start(){
  const raw=document.getElementById('dsc-ta').value||'';
  const branch='0038';
  const linhas=parseLinhas(raw);

  if(!getTok()){
    await modal({tipo:'err',icone:'🔐',titulo:'Token não capturado',mensagem:'Faça qualquer ação no site primeiro.',btns:[{t:'Ok',v:'ok',cls:'p'}]});return;
  }
  if(!linhas.length){
    await modal({tipo:'err',icone:'📝',titulo:'Lista vazia',mensagem:'Informe ao menos um ativo:\n244927 BE091410100011215858',btns:[{t:'Ok',v:'ok',cls:'p'}]});return;
  }

  // ── Fase 1: buscar todos os ativos ──────────────────
  log(`Buscando ${linhas.length} ativo(s)...`,'info');
  setSt('Buscando ativos...');setProg(5);
  const encontrados=[];
  const naoEncontrados=[];

  for(let i=0;i<linhas.length;i++){
    if(S.stop)break;
    const l=linhas[i];
    setSt(`Buscando ${i+1}/${linhas.length}...`);
    setProg(5+Math.round(i/linhas.length*40));
    const _lbl=l.placa&&l.serial?`placa+serial: ${l.placa} / ${l.serial}`:l.placa?`placa: ${l.placa}`:`serial: ${l.serial}`;
    log(`Buscando ${_lbl}`,'info');
    try{
      const res=await buscarAtivo(l.serial,l.placa,branch.padStart(4,'0'));
      if(res){
        const {itemCode, asset, modo} = res;
        encontrados.push({
          itemCode: String(itemCode),
          assetId: asset.assetId,
          description: asset.description||'—',
          plateNumber: asset.plateNumber||l.placa||'',
          serialNumber: asset.serialNumber||l.serial||'',
          username: asset.username||null,
          netBookValue: asset.netBookValue||0,
          acquisitionDate: asset.acquisitionDate||null,
          modo: modo,
          rawLine: l.raw
        });
        log(`✓ Encontrado: ${asset.description||'?'} (${modo})`,'ok');
      }else{
        naoEncontrados.push(l);
        log(`✗ Não encontrado: "${l.raw}"`,'err');
      }
    }catch(e){
      naoEncontrados.push(l);
      log(`✗ Erro ao buscar "${l.raw}": ${e.message}`,'err');
    }
    await sleep(400);
  }

  if(S.stop){setSt('Interrompido.',false);S.running=false;showBtns(false);return;}

  if(!encontrados.length){
    await modal({tipo:'err',icone:'🔍',titulo:'Nenhum ativo encontrado',mensagem:'Nenhum dos ativos informados foi localizado no sistema.',btns:[{t:'Ok',v:'ok',cls:'p'}]});
    setSt('Pronto.',false);setProg(null);S.running=false;showBtns(false);return;
  }

  // ── Fase 2: confirmação ─────────────────────────────
  let tabHtml='<table class="aa-rtable"><thead><tr><th>Patrimônio</th><th>Serial</th><th>Descrição</th><th>Encontrado por</th></tr></thead><tbody>';
  encontrados.forEach(function(a){
    tabHtml+=`<tr class="ok"><td>${a.plateNumber||'—'}</td><td style="font-size:10px">${a.serialNumber||'—'}</td><td>${a.description}</td><td><span class="tag-ok">${a.modo}</span></td></tr>`;
  });
  if(naoEncontrados.length){
    naoEncontrados.forEach(function(n){
      tabHtml+=`<tr class="fail"><td>${n.placa||'—'}</td><td style="font-size:10px">${n.serial||'—'}</td><td style="color:#fca5a5">Não encontrado</td><td><span class="tag-fail">—</span></td></tr>`;
    });
  }
  tabHtml+='</tbody></table>';

  const conf=await modal({
    icone:'🗑️',tipo:'warn',
    titulo:'Confirmar Descarte',
    wide:'aa-res-modal',
    html:`<div class="aa-res-sum">
      <div class="aa-res-cell"><div class="aa-res-val" style="color:#93c5fd">${linhas.length}</div><div class="aa-res-lbl">Total</div></div>
      <div class="aa-res-cell"><div class="aa-res-val" style="color:var(--green)">${encontrados.length}</div><div class="aa-res-lbl">Encontrados</div></div>
      <div class="aa-res-cell"><div class="aa-res-val" style="color:${naoEncontrados.length?'var(--red)':'var(--green)'}">${naoEncontrados.length}</div><div class="aa-res-lbl">Não achou</div></div>
    </div>
    <div style="font-size:10.5px;color:var(--t3);text-align:center;margin-bottom:10px">CD${branch} · Descrição: "itens que não chegaram ao cd${branch}"</div>
    <div style="max-height:220px;overflow-y:auto;border:1px solid var(--b1);border-radius:8px;margin-bottom:12px;">${tabHtml}</div>`,
    btns:[{t:'Cancelar',v:'n',cls:'d'},{t:`Descartar ${encontrados.length} ativo(s)`,v:'s',cls:'p'}]
  });
  if(conf!=='s'){setSt('Cancelado.',false);setProg(null);S.running=false;showBtns(false);return;}

  // ── Fase 3: montar body agrupado por itemCode ───────
  const solicitationBody={};
  encontrados.forEach(function(a){
    const key=String(a.itemCode);
    if(!solicitationBody[key])solicitationBody[key]=[];
    solicitationBody[key].push({
      assetId:a.assetId,
      description:a.description,
      plateNumber:a.plateNumber||'',
      serialNumber:a.serialNumber||'',
      username:a.username||null,
      netBookValue:a.netBookValue||0,
      acquisitionDate:a.acquisitionDate||null
    });
  });

  // ── Fase 4+5: descarte + anexo via injector ─────────
  setSt('Criando solicitação de descarte...');setProg(80);
  log('Enviando solicitação de descarte...','info');
  try{
    const solId=await cmdInjector('descartar',{solicitationBody,branch});
    log(`Solicitação criada #${solId} ✓`,'ok');
    S.results.push({solId,qtd:encontrados.length,status:'ok'});
    setProg(100);setTimeout(()=>setProg(null),600);
    setSt('Descarte finalizado!',false);
    await modalResultado(solId,encontrados,naoEncontrados,branch);
  }catch(e){
    log(`ERRO ao criar descarte: ${e.message}`,'err');
    await modal({tipo:'err',icone:'❌',titulo:'Erro ao criar descarte',mensagem:e.message,btns:[{t:'Ok',v:'ok',cls:'p'}]});
    setSt('Erro.',false);setProg(null);
  }

  S.running=false;showBtns(false);
}

async function modalResultado(solId,encontrados,naoEncontrados,branch){
  let tab='<table class="aa-rtable"><thead><tr><th>Patrimônio</th><th>Serial</th><th>Descrição</th><th>Status</th></tr></thead><tbody>';
  encontrados.forEach(function(a){
    tab+=`<tr class="ok"><td>${a.plateNumber||'—'}</td><td style="font-size:10px">${a.serialNumber||'—'}</td><td>${a.description}</td><td><span class="tag-ok">Descartado</span></td></tr>`;
  });
  naoEncontrados.forEach(function(n){
    tab+=`<tr class="fail"><td>${n.placa||'—'}</td><td style="font-size:10px">${n.serial||'—'}</td><td style="color:#fca5a5">Não encontrado</td><td><span class="tag-fail">Pulado</span></td></tr>`;
  });
  tab+='</tbody></table>';

  const v=await modal({
    icone:'🎉',tipo:'ok',titulo:'Descarte Concluído!',wide:'aa-res-modal',
    html:`<div class="aa-res-sum">
      <div class="aa-res-cell"><div class="aa-res-val" style="color:#93c5fd">${encontrados.length+naoEncontrados.length}</div><div class="aa-res-lbl">Total</div></div>
      <div class="aa-res-cell"><div class="aa-res-val" style="color:var(--green)">${encontrados.length}</div><div class="aa-res-lbl">Descartados</div></div>
      <div class="aa-res-cell"><div class="aa-res-val" style="color:${naoEncontrados.length?'var(--red)':'var(--green)'}">${naoEncontrados.length}</div><div class="aa-res-lbl">Pulados</div></div>
    </div>
    <div style="font-size:10.5px;color:var(--t3);text-align:center;margin-bottom:10px">Sol. #${solId} · CD${branch}</div>
    <div style="max-height:200px;overflow-y:auto;border:1px solid var(--b1);border-radius:8px;margin-bottom:12px;">${tab}</div>`,
    btns:[{t:'Copiar relatório',v:'copy',cls:'s'},{t:'Fechar',v:'close',cls:'p'}]
  });
  if(v==='copy'){
    const lines=[
      `DESCARTE - ${new Date().toLocaleString('pt-BR')}`,
      `Solicitação: #${solId} · CD${branch}`,
      `Total: ${encontrados.length+naoEncontrados.length} | Descartados: ${encontrados.length} | Pulados: ${naoEncontrados.length}`,
      ''
    ];
    encontrados.forEach(a=>lines.push(`OK  ${a.plateNumber||'—'}  ${a.serialNumber||'—'}  ${a.description}`));
    naoEncontrados.forEach(n=>lines.push(`NÃO ENCONTRADO  ${n.placa||'—'}  ${n.serial||'—'}`));
    navigator.clipboard.writeText(lines.join('\n'));
  }
}

// ═══ CSS ══════════════════════════════════════════════
function injectCSS(){
  if(document.getElementById('__dsc_css__'))return;
  if(!document.head)return setTimeout(injectCSS,10);
  const s=document.createElement('style');
  s.id='__dsc_css__';
  s.textContent=[
    "@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');",
    ":root{--bg:#0d0d0d;--s1:#161616;--s2:#1e1e1e;--s3:#282828;--b1:rgba(255,255,255,0.07);--b2:rgba(255,255,255,0.12);--t1:#f0f0f0;--t2:#a0a0a0;--t3:#606060;--blue:#3b82f6;--green:#22c55e;--red:#ef4444;--redlt:rgba(239,68,68,0.12);--bluelt:rgba(59,130,246,0.12);}",
    "#__dsc__{position:fixed;top:0;right:0;width:340px;height:100vh;background:var(--bg);border-left:1px solid var(--b1);font-family:'Inter',sans-serif;color:var(--t1);z-index:2147483646;display:flex;flex-direction:column;overflow:hidden;transition:transform .28s;}",

    "#__dsc__.off{transform:translateX(100%);}",
    "#__dsc_tab__{position:fixed;top:50%;right:0;transform:translateY(-50%);background:var(--s2);border:1px solid var(--b1);border-right:none;border-radius:8px 0 0 8px;padding:12px 7px;cursor:pointer;z-index:2147483645;writing-mode:vertical-lr;font-size:10px;font-weight:700;color:var(--t2);letter-spacing:1.5px;display:none;}",
    ".dsch{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 12px;border-bottom:1px solid var(--b1);flex-shrink:0;}",
    ".dsch-l{display:flex;align-items:center;gap:10px;}",
    ".dsch-ico{width:32px;height:32px;background:var(--redlt);border:1px solid rgba(239,68,68,0.3);border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:16px;}",
    ".dsch-title{font-size:13px;font-weight:700;}.dsch-sub{font-size:10px;color:var(--t3);margin-top:1px;}",
    ".dsch-btns{display:flex;gap:4px;}",
    ".dsch-btn{background:none;border:none;color:var(--t3);cursor:pointer;width:26px;height:26px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:14px;transition:all .15s;}",
    ".dsch-btn:hover{background:var(--s3);color:var(--t1);}.dsch-btn.cb:hover{background:var(--redlt);color:#fca5a5;}",
    ".dsc-tok{display:flex;align-items:center;gap:8px;padding:8px 16px;font-size:11px;border-bottom:1px solid var(--b1);flex-shrink:0;}",
    ".dsc-tok-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;}",
    ".dsc-tok.ok .dsc-tok-dot{background:var(--green);box-shadow:0 0 6px var(--green);}",
    ".dsc-tok.w .dsc-tok-dot{background:#f59e0b;animation:dscblink 1.2s infinite;}",
    ".dsc-tok.ex .dsc-tok-dot{background:var(--red);animation:dscblink .8s infinite;}",
    "@keyframes dscblink{0%,100%{opacity:1}50%{opacity:.3}}",
    ".dsc-tok.ok{color:var(--t2);}.dsc-tok.w,.dsc-tok.ex{color:#fcd34d;}",
    ".dscs{flex:1;overflow-y:auto;padding:14px 14px 10px;display:flex;flex-direction:column;gap:10px;scrollbar-width:thin;}",
    ".dsc-card{background:var(--s1);border:1px solid var(--b1);border-radius:10px;padding:12px 13px;}",
    ".dsc-card-label{font-size:9.5px;font-weight:600;color:var(--t3);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;}",
    ".dsc-ta{width:100%;background:var(--s2);border:1px solid var(--b1);border-radius:7px;color:var(--t1);font-size:12px;font-family:'JetBrains Mono',monospace;padding:9px 10px;box-sizing:border-box;resize:vertical;outline:none;line-height:1.6;}",
    ".dsc-ta:focus{border-color:rgba(239,68,68,.4);}.dsc-ta::placeholder{color:var(--t3);}",







    ".dsc-btn{width:100%;padding:11px;border-radius:8px;border:none;font-family:'Inter',sans-serif;font-weight:600;font-size:12.5px;cursor:pointer;transition:all .15s;display:flex;align-items:center;justify-content:center;gap:7px;}",
    ".dsc-btn-run{background:var(--red);color:#fff;}.dsc-btn-run:hover{background:#dc2626;}",
    ".dsc-btn-stop{background:var(--redlt);border:1px solid rgba(239,68,68,.3);color:#fca5a5;display:none;}",
    ".dsc-div{height:1px;background:var(--b1);margin:2px 0;}",
    ".dsc-st{font-size:11px;color:var(--t3);text-align:center;padding:4px 0;min-height:20px;}.dsc-st.on{color:#93c5fd;}",
    ".dsc-pw{height:3px;background:var(--s3);border-radius:2px;overflow:hidden;display:none;}.dsc-pw.on{display:block;}",
    ".dsc-pb{height:100%;background:var(--red);border-radius:2px;transition:width .3s;width:0%;}",
    ".dsc-log{border-top:1px solid var(--b1);flex-shrink:0;}",
    ".dsc-lh{display:flex;align-items:center;justify-content:space-between;padding:8px 14px 6px;cursor:pointer;user-select:none;}",
    ".dsc-ll{font-size:10px;font-weight:600;color:var(--t3);text-transform:uppercase;letter-spacing:1.2px;display:flex;align-items:center;gap:6px;}",
    ".dsc-lcount{background:var(--s3);color:var(--t3);font-size:9px;font-weight:700;padding:1px 5px;border-radius:9px;}",
    ".dsc-lclr{background:none;border:none;color:var(--t3);font-size:10.5px;cursor:pointer;padding:2px 7px;border-radius:5px;}",
    ".dsc-lclr:hover{color:var(--red);}",
    ".dsc-lb{max-height:150px;overflow-y:auto;padding:4px 12px 10px;scrollbar-width:thin;}",
    ".dsc-le{font-size:10.5px;font-family:'JetBrains Mono',monospace;padding:2px 0 2px 8px;border-left:2px solid;margin-bottom:3px;line-height:1.4;}",
    ".dsc-le.info{border-color:rgba(99,102,241,.6);color:#a5b4fc;}",
    ".dsc-le.ok{border-color:rgba(34,197,94,.5);color:#86efac;}",
    ".dsc-le.warn{border-color:rgba(245,158,11,.5);color:#fcd34d;}",
    ".dsc-le.err{border-color:rgba(239,68,68,.5);color:#fca5a5;}",
    ".aa-ov{position:fixed;inset:0;background:rgba(0,0,0,.75);backdrop-filter:blur(8px);z-index:2147483647;display:flex;align-items:center;justify-content:center;}",
    ".aa-modal *{color:var(--t1) !important;box-sizing:border-box;}",
    ".aa-modal{background:var(--s1);border:1px solid var(--b2);border-radius:14px;padding:22px 20px 18px;max-width:420px;width:92%;box-shadow:0 24px 60px rgba(0,0,0,.8);}",
    ".aa-res-modal{max-width:480px;width:95%;}",
    ".aa-m-ico{font-size:36px;text-align:center;margin-bottom:8px;}",
    ".aa-m-ttl{font-size:15px;font-weight:700;text-align:center;margin-bottom:6px;}",
    ".aa-m-msg{font-size:12.5px;color:var(--t2);text-align:center;line-height:1.55;margin-bottom:14px;white-space:pre-line;}",
    ".aa-m-btns{display:flex;gap:7px;}",
    ".aa-mb{flex:1;padding:10px;border-radius:8px;border:none;font-family:'Inter',sans-serif;font-weight:600;font-size:12.5px;cursor:pointer;transition:all .15s;}",
    ".aa-mb.p{background:var(--red);color:#fff;}.aa-mb.p:hover{background:#dc2626;}",
    ".aa-mb.s{background:var(--s3);border:1px solid var(--b1);color:var(--t2);}",
    ".aa-mb.d{background:var(--redlt);border:1px solid rgba(239,68,68,.3);color:#fca5a5;}",
    ".aa-res-sum{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:14px;}",
    ".aa-res-cell{background:var(--s2);border:1px solid var(--b1);border-radius:8px;padding:8px 4px;text-align:center;}",
    ".aa-res-val{font-size:20px;font-weight:700;font-family:'JetBrains Mono',monospace;}",
    ".aa-res-lbl{font-size:9px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-top:1px;}",
    ".aa-rtable{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:10px;}",
    ".aa-rtable thead th{text-align:left;color:var(--t3);font-size:9.5px;font-weight:600;text-transform:uppercase;padding:4px 8px;border-bottom:1px solid var(--b1);}",
    ".aa-rtable tbody td{padding:6px 8px;border-bottom:1px solid rgba(255,255,255,.03);}",
    ".aa-rtable tbody tr.ok td{background:rgba(34,197,94,.06);}",
    ".aa-rtable tbody tr.fail td{background:rgba(239,68,68,.06);}",
    ".tag-ok{color:var(--green);font-weight:700;font-size:10.5px;}",
    ".tag-fail{color:var(--red);font-weight:700;font-size:10.5px;}"
  ].join('\n');
  document.head.appendChild(s);
}

// ═══ PAINEL ══════════════════════════════════════════
function buildPanel(){
  if(document.getElementById('__dsc__'))return;
  if(!document.body)return setTimeout(buildPanel,10);
  const root=document.createElement('div');
  root.id='__dsc__';
  root.innerHTML=
    '<div class="dsch">'+
      '<div class="dsch-l">'+
        '<div class="dsch-ico">🗑️</div>'+
        '<div><div class="dsch-title">Auto Descarte</div><div class="dsch-sub">v1.0 · MAGALU</div></div>'+
      '</div>'+
      '<div class="dsch-btns">'+
        '<button class="dsch-btn" id="dsc-min">−</button>'+
        '<button class="dsch-btn cb" id="dsc-close">✕</button>'+
      '</div>'+
    '</div>'+
    '<div class="dsc-tok w" id="dsc-tok"><div class="dsc-tok-dot"></div><span id="dsc-tok-txt">Aguardando token...</span></div>'+
    '<div class="dscs">'+
      '<div class="dsc-card">'+
        '<div class="dsc-card-label">Ativos para descartar</div>'+
        '<textarea class="dsc-ta" id="dsc-ta" rows="5" placeholder="244927 BE091410100011215858&#10;282440 16830666&#10;123456&#10;BE091410100011215858"></textarea>'+

      '</div>'+

      '<button class="dsc-btn dsc-btn-run" id="dsc-run">🗑️ Iniciar Descarte</button>'+
      '<button class="dsc-btn dsc-btn-stop" id="dsc-stop">⏹ Parar</button>'+
      '<div class="dsc-div"></div>'+
      '<div class="dsc-st" id="dsc-st">Pronto para iniciar.</div>'+
      '<div class="dsc-pw" id="dsc-pw"><div class="dsc-pb" id="dsc-pb"></div></div>'+
    '</div>'+
    '<div class="dsc-log">'+
      '<div class="dsc-lh" id="dsc-lh"><span class="dsc-ll">Logs <span class="dsc-lcount" id="dsc-lc">0</span></span><button class="dsc-lclr" id="dsc-lclr">limpar</button></div>'+
      '<div class="dsc-lb" id="dsc-lb"><div class="dsc-le info">Aguardando...</div></div>'+
    '</div>';
  document.body.appendChild(root);

  const tab=document.createElement('button');
  tab.id='__dsc_tab__';tab.textContent='DSC';
  document.body.appendChild(tab);

  const setM=w=>document.body.style.setProperty('margin-right',w,'important');
  setM('340px');document.body.style.transition='margin-right .28s';

  document.getElementById('dsc-close').onclick=e=>{e.stopPropagation();root.classList.add('off');tab.style.display='flex';setM('0');};
  tab.onclick=()=>{root.classList.remove('off');tab.style.display='none';setM('340px');};

  let mini=false;
  document.getElementById('dsc-min').onclick=e=>{
    e.stopPropagation();mini=!mini;
    root.querySelectorAll('.dscs,.dsc-log,.dsc-tok').forEach(el=>el.style.display=mini?'none':'');
    root.style.height=mini?'52px':'100vh';setM(mini?'0':'340px');
    document.getElementById('dsc-min').textContent=mini?'□':'−';
  };

  document.getElementById('dsc-run').onclick=()=>{
    if(S.running)return;
    S.running=true;S.stop=false;S.results=[];S.startTime=Date.now();
    showBtns(true);
    start();
  };
  document.getElementById('dsc-stop').onclick=()=>{S.stop=true;setSt('Parando...','warn');log('Interrompido pelo usuário.','warn');};

  let logOpen=true;
  document.getElementById('dsc-lh').onclick=()=>{logOpen=!logOpen;document.getElementById('dsc-lb').style.display=logOpen?'':'none';};
  document.getElementById('dsc-lclr').onclick=e=>{e.stopPropagation();document.getElementById('dsc-lb').innerHTML='';_lc=0;document.getElementById('dsc-lc').textContent='0';};

  setInterval(uiToken,8000);
}

function showBtns(running){
  const r=document.getElementById('dsc-run');
  const s=document.getElementById('dsc-stop');
  if(!r||!s)return;
  r.style.display=running?'none':'flex';
  s.style.display=running?'flex':'none';
}

function uiToken(){
  const el=document.getElementById('dsc-tok'),tx=document.getElementById('dsc-tok-txt');
  if(!el||!tx)return;
  if(!getTok()){el.className='dsc-tok w';tx.textContent='Aguardando token — faça qualquer ação no site';return;}
  if(_tokenSessaoExpirou){el.className='dsc-tok w';tx.textContent='Sessão expirou — clique em qualquer menu';return;}
  const m=tokMins();
  if(m!==null&&m<2){el.className='dsc-tok ex';tx.textContent='Token expirando em '+m+'min...';}
  else{el.className='dsc-tok ok';tx.textContent=m!==null?'Token ativo - '+m+' min':'Token ativo';}
}

function setSt(t,on){const el=document.getElementById('dsc-st');if(!el)return;el.textContent=t;el.className='dsc-st'+(on!==false?' on':'');}
function setProg(p){const w=document.getElementById('dsc-pw'),b=document.getElementById('dsc-pb');if(!w||!b)return;if(p===null){w.classList.remove('on');return;}w.classList.add('on');b.style.width=p+'%';}
let _lc=0;
function log(msg,type){
  type=type||'info';
  const lb=document.getElementById('dsc-lb');if(!lb)return;
  _lc++;const lc=document.getElementById('dsc-lc');if(lc)lc.textContent=_lc;
  const t=new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const d=document.createElement('div');d.className='dsc-le '+type;
  d.textContent=t+'  '+msg;lb.appendChild(d);lb.scrollTop=lb.scrollHeight;
  if(lb.children.length>200)lb.removeChild(lb.children[0]);
}

function modal(cfg){
  return new Promise(function(res){
    const ov=document.createElement('div');ov.className='aa-ov';
    const m=document.createElement('div');m.className='aa-modal'+(cfg.wide?' '+cfg.wide:'');
    const ico=cfg.icone||(cfg.tipo==='err'?'⚠️':cfg.tipo==='ok'?'✅':'ℹ️');
    const tc=cfg.tipo==='err'?'#fca5a5':cfg.tipo==='ok'?'#86efac':cfg.tipo==='warn'?'#fcd34d':'#93c5fd';
    let h='<div class="aa-m-ico">'+ico+'</div><div class="aa-m-ttl" style="color:'+tc+'">'+cfg.titulo+'</div>';
    if(cfg.mensagem)h+='<div class="aa-m-msg">'+cfg.mensagem+'</div>';
    if(cfg.html)h+=cfg.html;
    h+='<div class="aa-m-btns">';
    (cfg.btns||[]).forEach(function(b){h+='<button class="aa-mb '+(b.cls||'s')+'" data-v="'+b.v+'">'+b.t+'</button>';});
    h+='</div>';
    m.innerHTML=h;ov.appendChild(m);document.body.appendChild(ov);
    m.querySelectorAll('[data-v]').forEach(function(btn){btn.addEventListener('click',function(){ov.remove();res(btn.dataset.v);});});
    ov.addEventListener('click',function(e){if(e.target===ov){ov.remove();res(null);}});
  });
}

// ═══ INIT ════════════════════════════════════════════
injectCSS();
if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',function(){setTimeout(buildPanel,600);});}
else{setTimeout(buildPanel,600);}
syncTok();

})();
