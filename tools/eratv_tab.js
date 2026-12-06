// ---------- ERATV register (tools/eratv_tab.js; data: tools/era_mirror.py snapshot format 3) ----------
// Data: tools/era_mirror.py publishes it as static files (docs/era-data). latest.json points to the current
// version folder. The online edition fetches from ER_DATA; the local edition loads era-data/*.js next to the page
// (written by tools/era_data_fetch.py; <script> tags work from file://) and falls back to ER_DATA.
const ER_DATA=(()=>{let u='';try{u=localStorage.getItem('railcert-era-data')||'';}catch(e){}return (u||'https://data.rail.simenf.com').replace(/\/+$/,'');})();
let ER=null,erLoad=null,erRows=[],erById=new Map(),erByVer=new Map(),erByType=new Map(),erParams=new Map(),erPOrder=[];
let erLevel='reg',erSort='id',erDir=1,erSel=null,erShown=[],erRendered=0,erTimer=0,erTab='over',erFilters=new Map(),erCmp=[],erBase=0;
const ER_PAGE=200,ER_MAX_CMP=12,erColl=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const erHay=new Map();
const $er=id=>document.getElementById(id);
const erShowId=id=>{try{return decodeURIComponent(id);}catch(e){return id;}};
const erSiteUrl=r=>'https://eratv.era.europa.eu/Eratv/Home/View/'+encodeURIComponent(r.ver);
const erText=i=>typeof i==='number'?(i>=0?(ER.texts[i]||''):''):(i||'');
const ER_FACETS=[['src','Data source',r=>[r.src==='site'?'ERATV website only':'Knowledge graph']],['sub','Category',r=>[r.sub||r.cat].filter(Boolean)],['mfr','Manufacturer',r=>r.mfr],['p:energySupplySystem','Energy supply'],['p:gaugingProfile','Gauging'],['p:wheelSetGaugeTransformationMethod','Track gauge'],['p:etcsEquipmentOnBoardLevel','ETCS on-board'],['p:etcsBaseline','ETCS baseline'],['p:protectionLegacySystem','Class B train protection'],['p:trainDetectionSystemType','Train detection'],['p:maximumDesignSpeed','Max design speed (km/h)']];
function erValues(r,k){if(k.startsWith('p:')){const key=k.slice(2),out=[...(r.p[key]||[])];for(const [,vals] of (r.cp[key]||[]))for(const v of vals)if(!out.includes(v))out.push(v);return out;}const f=ER_FACETS.find(x=>x[0]===k);return f&&f[2]?f[2](r):[];}
function erFacetLabel(k){const f=ER_FACETS.find(x=>x[0]===k);if(f)return f[1];const p=erParams.get(k.slice(2));return p?p.l:k;}
let erLatest=null;
function erScript(src){return new Promise((ok,ko)=>{const s=document.createElement('script');s.src=src;s.onload=()=>ok();s.onerror=()=>{s.remove();ko(new Error('missing '+src));};document.head.appendChild(s);});}
const erGunzip=bytes=>new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
async function erFetchGz(url){const res=await fetch(url);if(!res.ok)throw new Error('HTTP '+res.status+' for '+url);
 const enc=res.headers.get('Content-Encoding')||'';const buf=new Uint8Array(await res.arrayBuffer());
 // R2 serves .json.gz as raw gzip bytes; a host that sets Content-Encoding: gzip has already decoded them.
 if(buf[0]===0x1f&&buf[1]===0x8b&&!/gzip/.test(enc))return erGunzip(buf);
 return JSON.parse(new TextDecoder().decode(buf));}
async function erGetLatest(){if(erLatest)return erLatest;
 if(LOCAL){try{await erScript('era-data/index.js');if(window.ERA_DATA&&ERA_DATA.latest){erLatest={...ERA_DATA.latest,local:true};return erLatest;}}catch(e){}}
 const res=await fetch(ER_DATA+'/latest.json',{cache:'no-cache'});if(!res.ok)throw new Error('HTTP '+res.status+' for '+ER_DATA+'/latest.json');
 erLatest=await res.json();return erLatest;}
// name: 'eratv' or 'rinf/<ISO3>'
async function erGet(name){const L=await erGetLatest();
 if(L.local){if(!(name in ERA_DATA))await erScript('era-data/'+name+'.js');return erGunzip(Uint8Array.from(atob(ERA_DATA[name]),c=>c.charCodeAt(0)));}
 return erFetchGz(ER_DATA+'/'+L.base+name+'.json.gz');}
async function erFetchSnapshot(){return erGet('eratv');}
async function initEratv(){if(erLoad)return erLoad;erLoad=(async()=>{
 $er('er-detail').innerHTML='<div class="empty">Loading the ERATV register…</div>';
 try{ER=await erFetchSnapshot();}catch(e){ER={format:3,params:[],texts:[],eradis:[],regs:[]};$er('er-empty').innerHTML=`Could not load the ERATV register from ${esc(LOCAL?'era-data/ next to this page or '+ER_DATA:ER_DATA)} (${esc(e.message)}).${LOCAL?' Run <code>python3 tools/era_data_fetch.py</code> to save an offline copy.':''}`;}
 erRows=Array.isArray(ER.regs)?ER.regs:[];erPOrder=ER.params||[];erParams=new Map(erPOrder.map(p=>[p.k,p]));
 for(const r of erRows){erById.set(r.id,r);(erByVer.get(r.ver)||erByVer.set(r.ver,[]).get(r.ver)).push(r);(erByType.get(r.type)||erByType.set(r.type,[]).get(r.type)).push(r);
  erHay.set(r,[r.id,erShowId(r.id),r.ver,r.type,r.name,r.platform,r.ein,r.msName,r.holder,...r.alt,...r.mfr,...r.certs].join(' \u0001 ').toLowerCase());}
 for(const list of [...erByVer.values(),...erByType.values()])list.sort((a,b)=>erColl.compare(a.id,b.id));
 const ms=[...new Map(erRows.map(r=>[r.ms,r.msName])).entries()].filter(x=>x[0]).sort((a,b)=>erColl.compare(a[1],b[1]));ms.forEach(([c,n])=>$er('er-ms').add(new Option(`${n} (${c})`,c)));
 [...new Set(erRows.map(r=>r.status).filter(Boolean))].sort().forEach(s=>$er('er-status').add(new Option(s,s)));
 $er('er-updated').textContent=ER.updatedAt?new Date(ER.updatedAt).toLocaleString():'not yet';
 if(ER.source)$er('er-src').title=ER.source;
 erRenderHead();erRender();
 if(!erHashApply())$er('er-detail').innerHTML='<div class="empty">Select a registration to see its parameters, authorisation history and restrictions.</div>';
})();return erLoad;}
// ----- list -----
const ER_COLS={reg:[['cb',''],['id','Registration'],['name','Vehicle type'],['ms','Member state'],['status','Status'],['ein','EIN'],['modified','Updated']],
 ver:[['ver','Version'],['name','Vehicle type'],['msl','Member states'],['status','Status'],['modified','Updated']],
 type:[['type','Type'],['name','Vehicle type'],['nver','Versions'],['msl','Member states'],['modified','Updated']]};
function erRenderHead(){$er('er-table').tHead.innerHTML='<tr>'+ER_COLS[erLevel].map(([k,l])=>k==='cb'?'<th class="cb"><span class="sr">Compare</span></th>':`<th data-ek="${k}" aria-sort="${erSort===k?(erDir>0?'ascending':'descending'):'none'}">${l}${erSort===k?(erDir>0?' ↑':' ↓'):''}</th>`).join('')+'</tr>';}
function erMatch(r,q,ms,st){if(q&&!erHay.get(r).includes(q))return false;if(ms&&r.ms!==ms)return false;if(st&&r.status!==st)return false;for(const [k,set] of erFilters){const vals=erValues(r,k);if(!vals.some(v=>set.has(v)))return false;}return true;}
function erGroupRows(rows,key){const m=new Map();for(const r of rows){const k=r[key];(m.get(k)||m.set(k,[]).get(k)).push(r);}return [...m.entries()].map(([k,rs])=>({key:k,rows:rs,name:rs.find(x=>x.name)?.name||'',modified:rs.reduce((a,x)=>x.modified>a?x.modified:a,''),status:[...new Set(rs.map(x=>x.status).filter(Boolean))].join(', '),msl:[...new Set(rs.map(x=>x.ms))].sort(),nver:new Set(rs.map(x=>x.ver)).size}));}
function erSortVal(x,k){if(erLevel==='reg')return x[k]??'';if(k==='msl')return x.msl.join(' ');if(k==='nver')return String(x.nver).padStart(5,'0');if(k==='ver'||k==='type')return x.key;return x[k]??'';}
function erRender(){clearTimeout(erTimer);if(!ER)return;const q=$er('er-q').value.trim().toLowerCase(),ms=$er('er-ms').value,st=$er('er-status').value;
 const rows=erRows.filter(r=>erMatch(r,q,ms,st));
 erShown=erLevel==='reg'?rows:erGroupRows(rows,erLevel==='ver'?'ver':'type');
 if(erLevel!=='reg'&&erSort==='id')erSort=erLevel;if(erLevel==='reg'&&(erSort==='ver'||erSort==='type'||erSort==='msl'||erSort==='nver'))erSort='id';
 erShown.sort((a,b)=>erColl.compare(String(erSortVal(a,erSort)),String(erSortVal(b,erSort)))*erDir);
 const n=erLevel==='reg'?rows.length:erShown.length,unit={reg:'registrations',ver:'versions',type:'types'}[erLevel];
 $er('er-count').textContent=`${n.toLocaleString()} ${unit}${erLevel!=='reg'?` · ${rows.length.toLocaleString()} registrations`:''} of ${erRows.length.toLocaleString()}`;
 $er('er-empty').hidden=erRows.length>0;erBody().innerHTML='';erRendered=0;$er('er-list').scrollTop=0;erMore();erRenderChips();if(!$er('er-facets').hidden)erRenderFacets(rows);}
const erBody=()=>$er('er-table').tBodies[0];
const erStatus=s=>s?`<span class="er-st ${esc(s.split(/[ ,]/)[0])}">${esc(s)}</span>`:'';
function erRowHtml(x){if(erLevel==='reg'){const on=erCmp.includes(x.id);return `<tr data-id="${esc(x.id)}" class="${erSel===x?'sel':''}"><td class="cb"><input type="checkbox" data-cmp="${esc(x.id)}" ${on?'checked':''} aria-label="Add ${esc(erShowId(x.id))} to comparison"></td><td class="id">${esc(erShowId(x.id))}</td><td>${esc(x.name)}${x.src==='site'?' <span class="er-ms" title="Only on the ERATV website; not yet in ERA\'s knowledge graph">website only</span>':''}</td><td title="${esc(x.msName)}">${esc(x.ms)}</td><td>${erStatus(x.status)}</td><td class="ein">${esc(x.ein)}</td><td class="n">${esc(x.modified)}</td></tr>`;}
 const first=x.rows[0],sel=erSel&&x.rows.includes(erSel);const msl=x.msl.map(m=>`<span class="er-ms">${esc(m)}</span>`).join('');
 return erLevel==='ver'?`<tr data-id="${esc(first.id)}" class="${sel?'sel':''}"><td class="id">${esc(x.key)}</td><td>${esc(x.name)}</td><td>${msl}</td><td>${erStatus(x.status)}</td><td class="n">${esc(x.modified)}</td></tr>`
  :`<tr data-id="${esc(first.id)}" class="${sel?'sel':''}"><td class="id">${esc(x.key)}</td><td>${esc(x.name)}</td><td class="n">${x.nver}</td><td>${msl}</td><td class="n">${esc(x.modified)}</td></tr>`;}
function erMore(){if(erRendered>=erShown.length)return;const next=erShown.slice(erRendered,erRendered+ER_PAGE);erRendered+=next.length;erBody().insertAdjacentHTML('beforeend',next.map(erRowHtml).join(''));}
$er('er-list').addEventListener('scroll',()=>{const l=$er('er-list');if(l.scrollTop+l.clientHeight>l.scrollHeight-600)erMore();},{passive:true});
$er('er-table').addEventListener('click',e=>{const th=e.target.closest('th[data-ek]');if(th){erDir=erSort===th.dataset.ek?-erDir:1;erSort=th.dataset.ek;erRenderHead();erRender();return;}
 const cb=e.target.closest('input[data-cmp]');if(cb){erToggleCmp(cb.dataset.cmp,cb.checked);return;}
 const tr=e.target.closest('tr[data-id]');if(tr)erSelect(tr.dataset.id,{scroll:false});});
$er('er-level').addEventListener('click',e=>{const b=e.target.closest('button[data-l]');if(!b)return;erLevel=b.dataset.l;$er('er-level').querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b));erSort=erLevel==='reg'?'id':erLevel;erDir=1;erRenderHead();erRender();});
$er('er-q').addEventListener('input',()=>{clearTimeout(erTimer);erTimer=setTimeout(erRender,120);});
['er-ms','er-status'].forEach(id=>$er(id).addEventListener('change',erRender));
// ----- facets -----
$er('er-ftoggle').addEventListener('click',()=>{const f=$er('er-facets'),open=f.hidden;f.hidden=!open;$er('er-ftoggle').setAttribute('aria-expanded',open);if(open)erRender();});
function erCounts(rows,k){const c=new Map();for(const r of rows)for(const v of new Set(erValues(r,k)))c.set(v,(c.get(v)||0)+1);return [...c.entries()].sort((a,b)=>b[1]-a[1]||erColl.compare(a[0],b[0]));}
function erRenderFacets(rows){const f=$er('er-facets');let h='';for(const [k,l] of ER_FACETS){const c=erCounts(rows,k).slice(0,150);h+=`<label>${esc(l)}<select data-facet="${esc(k)}"><option value="">Any (${c.length})</option>${c.map(([v,n])=>`<option value="${esc(v)}">${esc(v)} (${n.toLocaleString()})</option>`).join('')}</select></label>`;}
 const anyKey=f.dataset.any||'';const used=erPOrder.filter(p=>!ER_FACETS.some(x=>x[0]==='p:'+p.k));
 h+=`<div class="er-any"><label>Any parameter<select id="er-anyk"><option value="">Choose a parameter…</option>${used.map(p=>`<option value="${esc(p.k)}" ${p.k===anyKey?'selected':''}>${esc((p.i?p.i+' ':'')+p.l)}</option>`).join('')}</select></label>`;
 if(anyKey){const c=erCounts(rows,'p:'+anyKey).slice(0,300);h+=`<label>Value<select data-facet="p:${esc(anyKey)}"><option value="">Any (${c.length})</option>${c.map(([v,n])=>`<option value="${esc(v)}">${esc(v)} (${n.toLocaleString()})</option>`).join('')}</select></label>`;}
 f.innerHTML=h+'</div>';}
$er('er-facets').addEventListener('change',e=>{const s=e.target;if(s.id==='er-anyk'){$er('er-facets').dataset.any=s.value;erRender();return;}const k=s.dataset.facet;if(!k||!s.value)return;(erFilters.get(k)||erFilters.set(k,new Set()).get(k)).add(s.value);erRender();});
function erRenderChips(){$er('er-chips').innerHTML=[...erFilters.entries()].flatMap(([k,set])=>[...set].map(v=>`<span class="er-chip">${esc(erFacetLabel(k))}: <b>${esc(v)}</b><button type="button" data-rm="${esc(k)}" data-v="${esc(v)}" aria-label="Remove filter ${esc(erFacetLabel(k))} ${esc(v)}">×</button></span>`)).join('')+(erFilters.size?'<button type="button" class="lk" id="er-chips-clear">Clear filters</button>':'');}
$er('er-chips').addEventListener('click',e=>{if(e.target.id==='er-chips-clear'){erFilters.clear();erRender();return;}const b=e.target.closest('button[data-rm]');if(!b)return;const set=erFilters.get(b.dataset.rm);set?.delete(b.dataset.v);if(set&&!set.size)erFilters.delete(b.dataset.rm);erRender();});
// ----- selection + detail -----
function erSelect(id,{scroll=true,push=true,tab}={}){const r=erById.get(id);if(!r)return false;erSel=r;if(tab)erTab=tab;
 erBody().querySelectorAll('tr.sel').forEach(t=>t.classList.remove('sel'));
 let tr=erBody().querySelector(`tr[data-id="${CSS.escape(id)}"]`);
 if(!tr&&scroll){const i=erShown.findIndex(x=>(x.rows?x.rows.includes(r):x===r));if(i>=0){while(i>=erRendered&&erRendered<erShown.length)erMore();tr=erBody().querySelector(`tr[data-id="${CSS.escape(erLevel==='reg'?id:erShown[i].rows[0].id)}"]`);}}
 if(!tr&&erLevel!=='reg'){const i=erShown.findIndex(x=>x.rows&&x.rows.includes(r));if(i>=0&&i<erRendered)tr=erBody().children[i];}
 tr?.classList.add('sel');if(scroll)tr?.scrollIntoView({block:'nearest'});
 erDetail(r);if(push)erHashSet('#eratv='+encodeURIComponent(id));return true;}
const ER_TABS=[['over','Overview'],['params','Parameters'],['hist','Authorisation history'],['restr','Restrictions'],['certs','Certificates'],['route','Where it can run']];
function erDetail(r){const el=$er('er-detail');const prev=erPrevVersion(r),sibs=(erByVer.get(r.ver)||[]);
 const counts={params:Object.keys(r.p).length+Object.keys(r.cp).length,hist:r.hist.length,restr:r.restr.length,certs:r.certs.length};
 let h=`<div class="er-head"><div><div class="kick">ERATV REGISTRATION · ${esc(r.msName||r.ms)}</div><h2>${esc(r.name||r.ver)}</h2><div class="meta"><code>${esc(erShowId(r.id))}</code> · type ${esc(r.type)} · version ${esc(r.ver.slice(r.type.length+1)||r.ver)}</div></div>${erStatus(r.status)}</div>`;
 h+=`<a class="open" href="${esc(erSiteUrl(r))}" target="_blank" rel="noopener">Open on the ERATV website ↗</a>`;
 if(r.src==='site')h+=`<div class="er-warn">Listed on the ERATV website but not yet in ERA's knowledge graph, so only the public list data is shown (name, EIN, status, last update). The full entry is on the ERATV website.</div>`;
 h+=`<div class="er-actions"><button type="button" class="er-btn" data-act="cmp" aria-pressed="${erCmp.includes(r.id)}">${erCmp.includes(r.id)?'✓ In comparison':'Add to compare'}</button>`;
 if(sibs.length>1)h+=`<button type="button" class="er-btn" data-act="cmp-ms">Compare ${sibs.length} member states</button>`;
 if(prev)h+=`<button type="button" class="er-btn" data-act="cmp-prev" data-prev="${esc(prev.id)}">Compare with previous version</button>`;
 h+=`<button type="button" class="er-btn" data-act="cmp-type">Compare all versions of the type</button></div>`;
 h+=`<div class="er-tabs" role="tablist" aria-label="Registration details">${ER_TABS.map(([k,l])=>`<button role="tab" data-tab="${k}" aria-selected="${erTab===k}">${l}${counts[k]!==undefined?`<span class="n">${counts[k]}</span>`:''}</button>`).join('')}</div><div id="er-tabbody" role="tabpanel"></div>`;
 el.innerHTML=h;el.scrollTop=0;erTabBody(r);}
function erTabBody(r){const b=$er('er-tabbody');if(!b)return;
 if(erTab==='over')b.innerHTML=erOverview(r);
 else if(erTab==='params'){b.innerHTML=`<input type="search" class="er-pfind" id="er-pfind" placeholder="Filter parameters (name or number)" aria-label="Filter parameters">`+erParamTable(r,'');$er('er-pfind').addEventListener('input',e=>{b.querySelector('.er-pt')?.remove();b.insertAdjacentHTML('beforeend',erParamTable(r,e.target.value.trim().toLowerCase()));});}
 else if(erTab==='hist')b.innerHTML=erHistory(r);
 else if(erTab==='restr')b.innerHTML=erRestrictions(r);
 else if(erTab==='certs')erCerts(r,b);
 else if(erTab==='route')erRoute(r,b);}
function erOverview(r){const f=[['Vehicle type',r.name],['Name in the knowledge graph',r.kgName],['Status on the ERATV website',r.site?`${r.site.status} · updated ${r.site.updated}`:''],['Registration regime',r.site?.regime],['Alternative names',r.alt.join('; ')],['Platform',r.platform],['Category',[r.cat,r.sub].filter(Boolean).join(' · ')],['Manufacturer',r.mfr.join('; ')],['Member state',`${r.msName} (${r.ms})`],['Authorisation status',r.status],['Authorisation (EIN)',r.ein],['Type registration',[r.method,r.kind].filter(Boolean).join(' · ')],['Area of use',r.area.join('; ')],['Valid from',r.valid],['Issued',r.issued],['Last modified',r.modified],['Authorisation holder',r.holder],['Configurations',r.cfgs.join(' · ')],['Checked against',r.req.map(erEli).join('<br>')]].filter(x=>x[1]);
 let h=`<dl class="eratv-fields">${f.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${k==='Checked against'?v:esc(v)}</dd>`).join('')}</dl>`;
 const note=erText(r.note);if(note)h+=`<h3 class="eratv-section">Authorisation note</h3><div class="er-restr plain">${esc(note)}</div>`;
 return h+erFamily(r);}
function erEli(u){const m=String(u).match(/eli\/(reg_impl|reg_del|reg|dec_impl|dec_del|dec|dir_impl|dir)\/(\d{4})\/(\d+)/);if(!m)return esc(u);const kind={reg:'Regulation',reg_impl:'Implementing Regulation',reg_del:'Delegated Regulation',dec:'Decision',dec_impl:'Implementing Decision',dec_del:'Delegated Decision',dir:'Directive',dir_impl:'Implementing Directive'}[m[1]];const y=+m[2];const label=`${kind} ${m[1].startsWith('dec')&&y<2015?`${y}/${m[3]}`:`(EU) ${y}/${m[3]}`}`;return `<a href="${esc(u.replace(/^http:/,'https:'))}" target="_blank" rel="noopener">${esc(label)} ↗</a>`;}
function erFamily(r){const vers=[...new Set((erByType.get(r.type)||[]).map(x=>x.ver))].sort(erColl.compare);
 let h=`<section class="er-family"><h3 class="eratv-section">Type ${esc(r.type)} · ${vers.length} version${vers.length===1?'':'s'}</h3>`;
 for(const v of vers){const regs=erByVer.get(v)||[];const cur=v===r.ver;h+=`<div class="er-fam-ver${cur?' cur':''}"><div class="h"><code>${esc(v)}</code><span>${esc(regs.find(x=>x.name)?.name||'')}</span></div><div class="er-fam-regs">${regs.map(x=>`<button type="button" class="er-regbtn${x===r?' cur':''}" data-sel="${esc(x.id)}" title="${esc(x.msName)} · ${esc(x.status)}">${esc(x.ms)}${x.status&&x.status!=='Active'?' · '+esc(x.status):''}</button>`).join('')}</div></div>`;}
 return h+'</section>';}
function erFmtVals(p,vals){const u=p&&p.u?`<span class="u">${esc(p.u)}</span>`:'';return vals.map(v=>esc(v)+(u&&/^-?[\d.]+$/.test(v)?u:'')).join('<br>');}
function erParamRows(r){const keys=new Set([...Object.keys(r.p),...Object.keys(r.cp)]);return erPOrder.filter(p=>keys.has(p.k));}
function erParamTable(r,q){let h='<div class="er-pt">',sec='';const rows=erParamRows(r).filter(p=>!q||(p.l+' '+p.i+' '+p.k).toLowerCase().includes(q));
 if(!rows.length)return h+`<div class="er-note">${erSel&&erSel.src==='site'?'No parameters: this version is not in ERA\'s knowledge graph yet. See the ERATV website.':'No parameters match.'}</div></div>`;
 for(const p of rows){if(p.s!==sec){if(sec)h+='</table>';sec=p.s;h+=`<h3 class="eratv-section">${esc(sec)}</h3><table class="er-ptable">`;}
  let v=r.p[p.k]?erFmtVals(p,r.p[p.k]):'';for(const [cfg,vals] of (r.cp[p.k]||[]))v+=`${v?'<br>':''}<span class="cfg">${esc(cfg)}</span>${erFmtVals(p,vals)}`;
  h+=`<tr><td class="ix">${esc(p.i)}</td><td title="${esc(p.c)}">${esc(p.l)}</td><td class="v">${v}</td></tr>`;}
 return h+'</table></div>';}
function erHistory(r){if(!r.hist.length)return '<div class="er-note">No authorisation cases are published for this registration.</div>';
 const fields=[['status','Status'],['ein','EIN'],['holder','Holder'],['valid','Valid from']];let h='<ol class="er-hist">';
 r.hist.forEach((c,i)=>{const older=r.hist[i+1];const chg=older?fields.filter(([k])=>c[k]!==older[k]&&older[k]!==undefined).map(([k,l])=>`${l}: <s>${esc(older[k]||'–')}</s> → ${esc(c[k]||'–')}`):[];
  h+=`<li class="${c.hist?'':'cur'}"><div class="when">${esc(c.issued||'date not published')}${c.modified&&c.modified!==c.issued?` · modified ${esc(c.modified)}`:''}</div><div class="what">${c.hist?`Earlier authorisation (${esc(c.hist)})`:'Current authorisation'} · ${erStatus(c.status)}</div>`;
  h+=`<div class="chg">EIN ${esc(c.ein||'–')}${c.holder?` · holder ${esc(c.holder)}`:''}${c.valid?` · valid from ${esc(c.valid)}`:''}</div>`;
  if(chg.length)h+=`<div class="chg">${chg.join('<br>')}</div>`;
  if(c.note!==undefined&&erText(c.note))h+=`<div class="chg er-note">${esc(erText(c.note))}</div>`;
  if(c.restr&&c.restr.length)h+=`<div class="chg">${c.restr.length} restriction${c.restr.length===1?'':'s'} at the time</div>`;
  if(c.certs&&c.certs.length)h+=`<div class="chg er-note">Certificates: ${esc(c.certs.join(' · '))}</div>`;
  h+='</li>';});
 return h+'</ol><div class="er-note">Earlier entries are the history ERA keeps for this registration (H1, H2 … replaced by later authorisations).</div>';}
function erRestrictions(r){if(!r.restr.length)return '<div class="er-note">No restrictions are published for the current authorisation.</div>';
 const by=new Map();for(const [cfg,t] of r.restr)(by.get(t)||by.set(t,[]).get(t)).push(cfg);
 return `<div class="er-note">${by.size} non-coded restriction${by.size===1?'':'s'}, with the configurations they apply to.</div>`+[...by.entries()].map(([t,cfgs])=>`<div class="er-restr"><small>${esc([...new Set(cfgs)].join(' · ')||'All configurations')}</small>${esc(erText(t))}</div>`).join('');}
const ERADIS_URL='https://eradis.era.europa.eu/';
function erCerts(r,b){if(!r.certs.length){b.innerHTML='<div class="er-note">No certificates or declarations are referenced.</div>';return;}
 // r.cm: [[index in r.certs, index in ER.eradis]] matched by tools/era_kg/publicdata.match_certs when the data was built
 const by=new Map();for(const [ci,di] of (r.cm||[]))(by.get(ci)||by.set(ci,[]).get(ci)).push(ER.eradis[di]);
 const m=([kind,ident,title,issued,valid,state,url,bodies])=>`<span class="m">→ <a href="${esc(url||ERADIS_URL)}" target="_blank" rel="noopener">${esc(kind)} ${esc(ident)} ↗</a>${title?` · ${esc(title)}`:''}${issued?` · issued ${esc(issued)}`:''}${valid?` · valid ${esc(valid)}`:''}${state?` · ${esc(state)}`:''}${bodies?`<br><span class="er-note">${esc(bodies)}</span>`:''}</span>`;
 const when=ER.eradisMeta&&ER.eradisMeta.updatedAt?` (ERADIS as of ${esc(new Date(ER.eradisMeta.updatedAt).toLocaleDateString())})`:'';
 b.innerHTML=`<div class="er-note">Certificates and declarations referenced by the authorisation, matched to ERADIS where the identifier is recognisable.</div><div id="er-certlist">${r.certs.map((c,i)=>`<div class="er-cert">${esc(c)}${(by.get(i)||[]).map(m).join('')}</div>`).join('')}</div><div class="er-note">${by.size} of ${r.certs.length} found in ERADIS${when}. Others: search manually in <a href="${ERADIS_URL}" target="_blank" rel="noopener">ERADIS ↗</a>.</div>`;}
const ER_CRIT={gauge:'Track gauge',gauging:'Gauging',energy:'Energy supply',detection:'Train detection',protection:'Train protection'};
const erDot=s=>`<span class="er-dot ${s}" title="${s}"></span>`;
const erRinf=new Map();
function erRinfFile(c){if(!erRinf.has(c))erRinf.set(c,erGet('rinf/'+c).catch(e=>{erRinf.delete(c);throw e;}));return erRinf.get(c);}
async function erRoute(r,b,country){b.innerHTML=`<div class="er-warn">Indicative only: compares published ERATV values with RINF track data for five parameters. It is not the route compatibility check of Directive (EU) 2016/797 Art. 23 / OPE TSI 4.2.2.5.</div><div id="er-rc">Loading RINF…</div>`;
 try{const L=await erGetLatest(),list=L.rinf||[];if(erSel!==r||erTab!=='route')return;
  if(!list.length){$er('er-rc').innerHTML='<div class="er-note">No RINF data has been published yet.</div>';return;}
  const c=country||(list.some(x=>x.c===r.ms)?r.ms:list[0].c);
  const opts=list.map(x=>`<option value="${esc(x.c)}" ${x.c===c?'selected':''}>${esc(x.c)} (${x.n.toLocaleString()} sections)</option>`).join('');
  let h=`<label class="er-note">Country <select id="er-rc-c">${opts}</select></label>`;
  $er('er-rc').innerHTML=h+`<div class="er-note">Checking sections of line in ${esc(c)}…</div>`;
  $er('er-rc-c').addEventListener('change',e=>erRoute(r,b,e.target.value));
  const f=await erRinfFile(c);if(erSel!==r||erTab!=='route')return;
  const {summary:s,results}=ERC.routeCheck(r.codes||{},ERC.sectionsFromRows(c,f.sections)),km=s.km||1;
  if(!s.sections)h+='<div class="er-note">RINF has no sections of line for this country.</div>';
  else{h+=`<div class="er-rc-sum" role="img" aria-label="${s.ok.km} km compatible, ${s.fail.km} km not, ${s.unknown.km} km unknown"><i class="ok" style="width:${s.ok.km/km*100}%"></i><i class="fail" style="width:${s.fail.km/km*100}%"></i><i class="unknown" style="width:${s.unknown.km/km*100}%"></i></div>`;
   h+=`<div class="er-legend"><span>${erDot('ok')}${s.ok.sections.toLocaleString()} sections · ${s.ok.km.toLocaleString()} km match</span><span>${erDot('fail')}${s.fail.sections.toLocaleString()} · ${s.fail.km.toLocaleString()} km conflict</span><span>${erDot('unknown')}${s.unknown.sections.toLocaleString()} · ${s.unknown.km.toLocaleString()} km not enough data</span></div>`;
   h+=`<table class="er-rc-crit"><thead><tr><th>Criterion</th><th>${erDot('ok')}match</th><th>${erDot('fail')}conflict</th><th>${erDot('unknown')}unknown</th><th>${erDot('na')}n/a</th></tr></thead><tbody>${ERC.CRITERIA.map(k=>`<tr><td>${ER_CRIT[k]}</td>${['ok','fail','unknown','na'].map(x=>`<td class="n">${s.criteria[k][x].toLocaleString()}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
   const shown=results.slice(0,300);
   h+=`<h3 class="eratv-section">Sections of line (conflicts first, longest first${results.length>shown.length?`; first ${shown.length} of ${results.length.toLocaleString()}`:''})</h3><div class="er-rc-list">${shown.map(x=>`<div class="s">${erDot(x.overall)}<span class="l">${esc(x.sec.op_start)} – ${esc(x.sec.op_end)}<br><span class="er-note">${ERC.CRITERIA.map(k=>`${erDot(x.by[k])}${ER_CRIT[k]}`).join(' ')}</span></span><span class="k">${x.km} km${x.sec.max_speed?` · ${x.sec.max_speed} km/h`:''}</span></div>`).join('')}</div>`;
   h+=`<div class="er-note">RINF${f.updatedAt?` as of ${esc(new Date(f.updatedAt).toLocaleDateString())}`:''}.</div>`;}
  $er('er-rc').innerHTML=h;$er('er-rc-c').addEventListener('change',e=>erRoute(r,b,e.target.value));}
 catch(e){const x=$er('er-rc');if(x)x.innerHTML=`<div class="er-note">Could not load RINF data (${esc(e.message)}).</div>`;}}
$er('er-detail').addEventListener('click',e=>{const t=e.target.closest('[data-tab]');if(t){erTab=t.dataset.tab;$er('er-detail').querySelectorAll('[data-tab]').forEach(x=>x.setAttribute('aria-selected',x===t));erTabBody(erSel);return;}
 const s=e.target.closest('[data-sel]');if(s){erSelect(s.dataset.sel);return;}
 const a=e.target.closest('[data-act]');if(!a||!erSel)return;const r=erSel;
 if(a.dataset.act==='cmp'){erToggleCmp(r.id,!erCmp.includes(r.id));erDetail(r);}
 else if(a.dataset.act==='cmp-ms')erOpenCompare((erByVer.get(r.ver)||[]).map(x=>x.id));
 else if(a.dataset.act==='cmp-prev')erOpenCompare([a.dataset.prev,r.id]);
 else if(a.dataset.act==='cmp-type'){const vs=[...new Set((erByType.get(r.type)||[]).map(x=>x.ver))].sort(erColl.compare);erOpenCompare(vs.map(v=>{const regs=erByVer.get(v);return (regs.find(x=>x.ms===r.ms)||regs[0]).id;}));}});
function erPrevVersion(r){const vers=[...new Set((erByType.get(r.type)||[]).map(x=>x.ver))].sort(erColl.compare);const i=vers.indexOf(r.ver);if(i<=0)return null;const regs=erByVer.get(vers[i-1])||[];return regs.find(x=>x.ms===r.ms)||regs[0]||null;}
// ----- compare -----
function erToggleCmp(id,on){erCmp=erCmp.filter(x=>x!==id);if(on){if(erCmp.length>=ER_MAX_CMP){alert(`Compare up to ${ER_MAX_CMP} registrations at a time.`);}else erCmp.push(id);}
 erBody().querySelectorAll(`input[data-cmp="${CSS.escape(id)}"]`).forEach(x=>x.checked=erCmp.includes(id));erTray();}
function erTray(){$er('er-tray').hidden=!erCmp.length;$er('er-tray-n').textContent=`${erCmp.length} registration${erCmp.length===1?'':'s'} selected${erCmp.length<2?' · pick at least 2':''}`;$er('er-tray-go').disabled=erCmp.length<2;}
$er('er-tray-go').addEventListener('click',()=>erOpenCompare(erCmp));
$er('er-tray-clear').addEventListener('click',()=>{erCmp=[];erBody().querySelectorAll('input[data-cmp]').forEach(x=>x.checked=false);erTray();if(erSel)erDetail(erSel);});
function erCmpRows(regs){const sum=[['Member state',r=>[`${r.msName} (${r.ms})`]],['Vehicle type',r=>[r.name]],['Version',r=>[r.ver]],['Status',r=>[r.status]],['EIN',r=>[r.ein]],['Issued',r=>[r.issued]],['Valid from',r=>[r.valid]],['Holder',r=>[r.holder]],['Manufacturer',r=>r.mfr],['Category',r=>[r.sub||r.cat]],['Configurations',r=>r.cfgs],['Restrictions',r=>[...new Set(r.restr.map(x=>erText(x[1])))]],['Certificates',r=>r.certs]];
 const rows=[{sec:'Registration'}];for(const [l,f] of sum)rows.push({label:l,ix:'',vals:regs.map(r=>({plain:f(r).filter(Boolean)}))});
 const keys=new Set(regs.flatMap(r=>[...Object.keys(r.p),...Object.keys(r.cp)]));let sec='';
 for(const p of erPOrder){if(!keys.has(p.k))continue;if(p.s!==sec){sec=p.s;rows.push({sec});}
  rows.push({label:p.l,ix:p.i,p,vals:regs.map(r=>({plain:r.p[p.k]||[],cfg:(r.cp[p.k]||[]).map(([c,v])=>[c,v])}))});}
 return rows;}
const erSig=v=>JSON.stringify([[...v.plain].sort(),[...(v.cfg||[])].map(([c,x])=>c+'='+[...x].sort().join('|')).sort()]);
function erCell(v,p){const parts=[];if(v.plain.length)parts.push(p?erFmtVals(p,v.plain):v.plain.map(x=>esc(x).replace(/\n/g,'<br>')).join('<br>'));for(const [c,x] of (v.cfg||[]))parts.push(`<span class="cfg">${esc(c)}</span>${erFmtVals(p,x)}`);return parts.join('<br>')||'<span class="none">—</span>';}
function erOpenCompare(ids,{push=true}={}){ids=[...new Set(ids)].filter(id=>erById.has(id)).slice(0,ER_MAX_CMP);if(ids.length<2){alert('Pick at least two registrations to compare.');return;}
 erCmp=ids;erTray();erBase=0;$er('er-browse').hidden=true;$er('er-facets').hidden=true;$er('er-ftoggle').setAttribute('aria-expanded','false');$er('er-chips').hidden=true;
 const c=$er('er-compare');c.hidden=false;c.dataset.only=c.dataset.only||'1';erRenderCompare();if(push)erHashSet('#eratv-compare='+ids.map(encodeURIComponent).join(','));c.scrollIntoView({block:'start'});}
function erCloseCompare(push=true){$er('er-compare').hidden=true;$er('er-browse').hidden=false;$er('er-chips').hidden=false;if(push)erHashSet(erSel?'#eratv='+encodeURIComponent(erSel.id):'#eratv');}
function erRenderCompare(){const c=$er('er-compare'),regs=erCmp.map(id=>erById.get(id)),only=c.dataset.only==='1',q=(c.dataset.q||'').toLowerCase();
 const rows=erCmpRows(regs);let ndiff=0,nrows=0,body='',pendingSec=null;
 for(const row of rows){if(row.sec){pendingSec=row.sec;continue;}const sigs=row.vals.map(erSig),diff=new Set(sigs).size>1;nrows++;if(diff)ndiff++;
  if(only&&!diff)continue;if(q&&!(row.label+' '+row.ix).toLowerCase().includes(q))continue;
  if(pendingSec){body+=`<tr class="sec"><td colspan="${regs.length+1}">${esc(pendingSec)}</td></tr>`;pendingSec=null;}
  body+=`<tr class="${diff?'diff':''}"><td class="p">${esc(row.label)}${row.ix?`<small>${esc(row.ix)}${row.p&&row.p.u?' · '+esc(row.p.u):''}</small>`:''}</td>${row.vals.map((v,i)=>`<td class="${i===erBase?'base':diff&&sigs[i]!==sigs[erBase]?'chg':''}">${erCell(v,row.p)}</td>`).join('')}</tr>`;}
 const head=`<tr><th class="p">Parameter</th>${regs.map((r,i)=>`<th><div class="er-colh"><code>${esc(erShowId(r.id))}</code><span class="t">${esc(r.name)}</span><span>${esc(r.msName)} · ${erStatus(r.status)}</span><span class="a">${i===erBase?'<span class="er-note">Baseline</span>':`<button type="button" class="lk" data-base="${i}">Set as baseline</button>`}<button type="button" class="lk" data-open="${esc(r.id)}">Open</button><button type="button" class="lk" data-rmc="${esc(r.id)}" aria-label="Remove ${esc(erShowId(r.id))} from comparison">Remove</button></span></div></th>`).join('')}</tr>`;
 c.innerHTML=`<div class="er-cbar"><button type="button" class="er-btn" id="er-cback">← Back to register</button><h2>Comparing ${regs.length} registrations</h2><label><input type="checkbox" id="er-conly" ${only?'checked':''}> Only differences</label><input type="search" id="er-cq" placeholder="Filter parameters" aria-label="Filter parameters" value="${esc(c.dataset.q||'')}"><button type="button" class="er-btn" id="er-ccsv">Download CSV</button><button type="button" class="er-btn" id="er-clink">Copy link</button><span class="note">${ndiff} of ${nrows} rows differ · highlighted cells differ from the baseline column</span></div><div class="er-cwrap"><table class="er-ctable"><thead>${head}</thead><tbody>${body||`<tr><td class="p">No rows</td><td colspan="${regs.length}">${only?'These registrations have identical published values.':'No parameters match the filter.'}</td></tr>`}</tbody></table></div>`;}
$er('er-compare').addEventListener('click',e=>{const t=e.target,c=$er('er-compare');
 if(t.id==='er-cback')erCloseCompare();
 else if(t.dataset.base!==undefined){erBase=+t.dataset.base;erRenderCompare();}
 else if(t.dataset.rmc){erCmp=erCmp.filter(x=>x!==t.dataset.rmc);if(erCmp.length<2){erCloseCompare();erTray();}else{erBase=Math.min(erBase,erCmp.length-1);erRenderCompare();erHashSet('#eratv-compare='+erCmp.map(encodeURIComponent).join(','));}}
 else if(t.dataset.open){erCloseCompare(false);erSelect(t.dataset.open);}
 else if(t.id==='er-clink'){const url=location.href.split('#')[0]+'#eratv-compare='+erCmp.map(encodeURIComponent).join(',');navigator.clipboard?.writeText(url).then(()=>{t.textContent='Link copied';setTimeout(()=>t.textContent='Copy link',1500);});}
 else if(t.id==='er-ccsv')erCsv();
 else if(t.id==='er-conly'){c.dataset.only=t.checked?'1':'0';erRenderCompare();}});
$er('er-compare').addEventListener('input',e=>{if(e.target.id!=='er-cq')return;const c=$er('er-compare');c.dataset.q=e.target.value;const pos=e.target.selectionStart;erRenderCompare();const q=$er('er-cq');q.focus();q.setSelectionRange(pos,pos);});
function erCsv(){const regs=erCmp.map(id=>erById.get(id)),rows=erCmpRows(regs).filter(r=>!r.sec);const q=s=>'"'+String(s).replace(/"/g,'""')+'"';
 const lines=[['Index','Parameter','Unit',...regs.map(r=>erShowId(r.id))].map(q).join(',')];
 for(const row of rows)lines.push([row.ix,row.label,row.p?.u||'',...row.vals.map(v=>[...v.plain,...(v.cfg||[]).map(([c,x])=>`${c}: ${x.join(', ')}`)].join(' | '))].map(q).join(','));
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv'}));a.download=`eratv-compare-${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
// ----- deep links: #eratv=<id>, #eratv-compare=<id>,<id>… -----
let erFromHash=false;
function erHashSet(h){if(erFromHash)return;if(location.hash!==h)history.pushState(null,'',h);}
function erHashApply(){const h=location.hash;let m=h.match(/^#eratv-compare=(.+)$/);erFromHash=true;try{
 if(m){erOpenCompare(m[1].split(',').map(decodeURIComponent),{push:false});return true;}
 m=h.match(/^#eratv=(.+)$/);if(m){if(!$er('er-compare').hidden)erCloseCompare(false);return erSelect(decodeURIComponent(m[1]),{push:false});}
 if(h==='#eratv'&&!$er('er-compare').hidden)erCloseCompare(false);return false;}finally{erFromHash=false;}}
function erShowTab(){const b=document.querySelector('header nav button[data-v="eratv"]');if(b&&!b.classList.contains('on'))b.click();}
window.addEventListener('popstate',()=>{if(/^#eratv/.test(location.hash)){erShowTab();initEratv().then(erHashApply);}});
if(/^#eratv/.test(location.hash))setTimeout(erShowTab,0);
