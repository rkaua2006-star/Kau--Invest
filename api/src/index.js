const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const APP_ORIGIN = "https://rkaua2006-star.github.io";

function response(data, status = 200, origin = APP_ORIGIN) {
  return new Response(JSON.stringify(data), { status, headers: {
    ...JSON_HEADERS, "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-api-key,idempotency-key",
    "vary": "Origin"
  }});
}
function fail(message, status = 400, origin) { return response({ ok:false, error:message }, status, origin); }
function b64url(bytes) { return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_"); }
function fromB64url(value) { const s=value.replace(/-/g,"+").replace(/_/g,"/"); return Uint8Array.from(atob(s+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0)); }
async function sign(value, secret) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return b64url(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value)));
}
async function issueToken(secret) {
  const payload=b64url(new TextEncoder().encode(JSON.stringify({sub:"kaua-invest",exp:Math.floor(Date.now()/1000)+60*60*24*7})));
  const input="v1."+payload;
  return input+"."+await sign(input,secret);
}
async function validToken(token, secret) {
  try {
    const [v,p,s]=token.split(".");
    if(v!=="v1"||!p||!s) return false;
    const expected=await sign(v+"."+p,secret);
    if(expected!==s) return false;
    const data=JSON.parse(new TextDecoder().decode(fromB64url(p)));
    return data.sub==="kaua-invest"&&data.exp>Math.floor(Date.now()/1000);
  } catch { return false; }
}
function safeEqual(a,b) {
  if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function readJson(request) {
  const length=Number(request.headers.get("content-length")||0);
  if(length>1_000_000) throw new Error("Corpo muito grande.");
  return await request.json();
}
function normalizeTransaction(input) {
  if(!input||typeof input!=="object") throw new Error("Lançamento inválido.");
  const desc=String(input.desc||input.description||"").trim().slice(0,140);
  const value=Number(input.value);
  const date=String(input.date||new Date().toISOString().slice(0,10));
  if(!desc||!Number.isFinite(value)||value===0||Math.abs(value)>100000000) throw new Error("Informe descrição e valor válido (positivo para entrada, negativo para saída).");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Data inválida.");
  return {id:String(input.id||crypto.randomUUID()).slice(0,80),desc,cat:String(input.cat||input.category||"Outros").slice(0,60),value,date,method:String(input.method||"WhatsApp").slice(0,60),kind:String(input.kind||"transaction").slice(0,30),source:String(input.source||"xara-whatsapp").slice(0,40)};
}
async function authorized(request, env, mode) {
  if(mode==="xara") return safeEqual(request.headers.get("x-api-key")||"",env.XARA_API_KEY||"");
  const auth=request.headers.get("authorization")||"";
  return auth.startsWith("Bearer ")&&await validToken(auth.slice(7),env.SESSION_SECRET||"");
}
export default {
 async fetch(request, env) {
  const url=new URL(request.url), origin=request.headers.get("origin")||APP_ORIGIN;
  if(request.method==="OPTIONS") return new Response(null,{status:204,headers:{
    "access-control-allow-origin":origin===APP_ORIGIN?origin:APP_ORIGIN,
    "access-control-allow-methods":"GET,POST,OPTIONS",
    "access-control-allow-headers":"content-type,authorization,x-api-key,idempotency-key",
    "access-control-max-age":"86400","vary":"Origin"
  }});
  if(origin!==APP_ORIGIN && origin!=="null") return fail("Origem não permitida.",403,APP_ORIGIN);
  if(url.pathname==="/health"&&request.method==="GET") return response({ok:true,service:"kaua-invest-api",version:1});
  if(url.pathname==="/v1/auth/session"&&request.method==="POST") {
    if(!env.APP_PASSWORD||!env.SESSION_SECRET) return fail("Autenticação ainda não configurada.",503);
    let body; try{body=await readJson(request)}catch{return fail("JSON inválido.");}
    if(!safeEqual(String(body.password||""),env.APP_PASSWORD)) return fail("Senha incorreta.",401);
    return response({ok:true,token:await issueToken(env.SESSION_SECRET),expiresIn:604800});
  }
  const isTransactionPost=url.pathname==="/v1/transactions"&&request.method==="POST";
  const isXaraRead=(url.pathname==="/v1/state"||url.pathname==="/v1/summary")&&request.method==="GET";
  const appAuth=await authorized(request,env,"app");
  const xaraAuth=(isTransactionPost||isXaraRead)&&await authorized(request,env,"xara");
  if(!appAuth&&!xaraAuth) return fail("Não autorizado.",401);
  if(url.pathname==="/v1/state"&&request.method==="GET") {
    const [entries,bills,pots]=await Promise.all([
      env.DB.prepare("SELECT data FROM entries ORDER BY date DESC, created_at DESC").all(),
      env.DB.prepare("SELECT data FROM bills ORDER BY due ASC, created_at DESC").all(),
      env.DB.prepare("SELECT data FROM pots ORDER BY created_at ASC").all()
    ]);
    return response({ok:true,entries:entries.results.map(x=>JSON.parse(x.data)),bills:bills.results.map(x=>JSON.parse(x.data)),pots:pots.results.map(x=>JSON.parse(x.data))});
  }
  if(url.pathname==="/v1/sync"&&request.method==="POST") {
    let body; try{body=await readJson(request)}catch{return fail("JSON inválido ou muito grande.");}
    const batch=[];
    for(const [kind,table] of [["entries","entries"],["bills","bills"],["pots","pots"]]) {
      if(body[kind]!==undefined&&!Array.isArray(body[kind])) return fail(kind+" deve ser uma lista.");
      for(const item of (body[kind]||[])) {
        const id=String(item.id||crypto.randomUUID()).slice(0,80);
        batch.push(env.DB.prepare(`INSERT INTO ${table}(id,data,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`).bind(id,JSON.stringify({...item,id}),new Date().toISOString()));
      }
    }
    for(let i=0;i<batch.length;i+=50) await env.DB.batch(batch.slice(i,i+50));
    return response({ok:true,saved:batch.length,note:"Sincronização por inclusão/atualização; nenhum registro remoto foi apagado."});
  }
  if(url.pathname==="/v1/transactions"&&request.method==="POST") {
    let body; try{body=await readJson(request)}catch{return fail("JSON inválido ou muito grande.");}
    let item; try{item=normalizeTransaction(body)}catch(e){return fail(e.message);}
    const key=String(request.headers.get("idempotency-key")||item.id).slice(0,120);
    const existing=await env.DB.prepare("SELECT transaction_id FROM idempotency WHERE request_key=?").bind(key).first();
    if(existing) return response({ok:true,id:existing.transaction_id,duplicate:true});
    const result=await env.DB.prepare("INSERT INTO entries(id,data,created_at) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING").bind(item.id,JSON.stringify(item),new Date().toISOString()).run();
    await env.DB.prepare("INSERT INTO idempotency(request_key,transaction_id,created_at) VALUES(?,?,?)").bind(key,item.id,new Date().toISOString()).run();
    return response({ok:true,id:item.id,duplicate:!result.meta.changes,transaction:item},result.meta.changes?201:200);
  }
  if(url.pathname==="/v1/summary"&&request.method==="GET") {
    const rows=await env.DB.prepare("SELECT data FROM entries").all();
    const entries=rows.results.map(x=>JSON.parse(x.data));
    const start=new Date(); start.setDate(1); const month=start.toISOString().slice(0,10);
    const current=entries.filter(e=>e.date>=month&&e.kind!=="adjustment");
    const income=current.filter(e=>Number(e.value)>0).reduce((s,e)=>s+Number(e.value),0);
    const expenses=-current.filter(e=>Number(e.value)<0).reduce((s,e)=>s+Number(e.value),0);
    return response({ok:true,month,income,expenses,net:income-expenses,entries:current.length});
  }
  return fail("Rota não encontrada.",404);
 }
};
