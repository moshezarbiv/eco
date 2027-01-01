(() => {
'use strict';
// Everything this page downloads is encrypted. The family key is typed once per device; after that a 4-digit code opens it.
const $=id=>document.getElementById(id),text=new TextEncoder(),subtle=window.crypto?.subtle;
const RSA={name:'RSA-OAEP',hash:'SHA-256'},FILES='eco-data-1',unbase=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const random=n=>crypto.getRandomValues(new Uint8Array(n));
let step='',secret=null,first='',lastActivity=Date.now(),opened=false;

// ---------- This device's own storage ----------
const connect=()=>new Promise((resolve,reject)=>{const r=indexedDB.open('eco-github',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const run=async(mode,work)=>{const db=await connect();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('kv',mode),request=work(tx.objectStore('kv'));tx.oncomplete=()=>resolve(request?.result);tx.onabort=tx.onerror=()=>reject(tx.error);});}finally{db.close();}};
const read=key=>run('readonly',kv=>kv.get(key)),write=(key,value)=>run('readwrite',kv=>{kv.put(value,key);});
const forget=async()=>{await run('readwrite',kv=>kv.clear());await caches.delete(FILES);};

// A 4-digit code is easy to guess, so on the device it is mixed with a key that cannot be copied out of it.
const derive=async(password,salt,bound)=>{
 const bits=await subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},await subtle.importKey('raw',text.encode(password),'PBKDF2',false,['deriveBits']),256);
 return subtle.importKey('raw',bound?await subtle.sign('HMAC',bound,bits):bits,'AES-GCM',false,['encrypt','decrypt']);
};
const tidyKey=value=>value.toUpperCase().replace(/O/g,'0').replace(/[IL]/g,'1').replace(/[^0-9A-Z]/g,'');

// ---------- Downloading: the newest version, or the last one kept on this device ----------
async function download(path,fresh=true){
 const url=new URL('data/'+path,document.baseURI).href,kept=await caches.open(FILES);
 if(fresh){
  const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),12000);
  try{const response=await fetch(url,{cache:'no-cache',signal:stop.signal});if(response.ok){await kept.put(url,response.clone());return response;}}
  catch{}finally{clearTimeout(timer);}
 }
 return await kept.match(url)||null;
}
async function openFile(name,key,fresh){
 const response=await download(name+'.enc',fresh);if(!response)return null;
 const raw=new Uint8Array(await response.arrayBuffer());
 const once=await subtle.importKey('raw',await subtle.decrypt(RSA,key,raw.slice(0,384)),'AES-GCM',false,['decrypt']);
 const body=await subtle.decrypt({name:'AES-GCM',iv:raw.slice(384,396),additionalData:text.encode(name)},once,raw.slice(396));
 return JSON.parse(await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
const PROBLEMS={auth:'החיבור לנתוני הבנקים פג. צריך לחדש אותו במק.',scope:'לחיבור לנתוני הבנקים חסרה הרשאה, או שהמנוי הסתיים.',rate_limit:'יש כרגע יותר מדי בקשות לנתוני הבנקים. ננסה שוב בעדכון הבא.',unavailable:'הנתונים לא היו זמינים בעדכון האחרון.'};
async function loadRiseup(key,base){
 // The Mac's last copy fills older months; for each part the newer version wins.
 const result={...base,sections:{...base?.sections},budgets:{...base?.budgets},syncing:false};
 let index={files:{},errors:{}};try{index=await (await download('index.json')).json();}catch{}
 // Which company is used, and since when, is decided on the Mac. Months that RiseUp sorted are never replaced.
 const {provider,rules}=base||{},moneytor=provider?.name==='moneytor';
 if(moneytor && index.files?.moneytor){
  const [raw,{toEco}]=await Promise.all([openFile('moneytor',key),import(new URL('moneytor.mjs',document.baseURI).href)]),eco=raw&&toEco(raw,rules,provider.since);
  if(eco)for(const group of ['sections','budgets'])for(const [id,entry] of Object.entries(eco[group]))if(Date.parse(result[group][id]?.syncedAt||0)<Date.parse(raw.at))result[group][id]=entry;
 }
 await Promise.all(Object.entries(index.files||{}).filter(([name])=>name!=='moneytor'&&!moneytor).map(async([name,at])=>{
  const month=name.startsWith('budget-')?name.slice(7):'',group=month?result.budgets:result.sections,id=month||name;
  if(Date.parse(group[id]?.syncedAt||0)>=Date.parse(at))return;
  const data=await openFile(name,key);if(data)group[id]={data,syncedAt:at,attemptedAt:index.at,error:null};
 }));
 for(const [name,kind] of Object.entries(index.errors||{})){
  if(name==='moneytor'){if(moneytor)for(const entry of Object.values(result.sections))entry.error=PROBLEMS[kind]||PROBLEMS.unavailable;continue;}if(moneytor)continue;
 const month=name.startsWith('budget-')?name.slice(7):'',entry=(month?result.budgets:result.sections)[month||name];if(entry)entry.error=PROBLEMS[kind]||PROBLEMS.unavailable;}
 result.updated=Object.values(result.sections).concat(Object.values(result.budgets)).map(e=>e.syncedAt).filter(Boolean).sort((a,b)=>Date.parse(a)-Date.parse(b)).pop();
 return result;
}
const when=time=>time?new Date(time).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'}):'עדיין לא ידוע';

// ---------- Opening Eco ----------
async function start(key){
 const [app,base,history]=await Promise.all([openFile('app',key),openFile('base',key),openFile('history',key).catch(()=>null)]);
 if(!app || !base)throw Error('missing');
 let riseup=await loadRiseup(key,history);
 const status=()=>{$('sync-message').textContent='התזרים מעודכן ל־'+when(riseup.updated)+' · לצפייה בלבד';};
 const answer=(value,code=200)=>new Response(JSON.stringify(value),{status:code,headers:{'Content-Type':'application/json'}}),net=window.fetch.bind(window);
 window.ECO_REMOTE=async()=>{const before=riseup.updated;riseup=await loadRiseup(key,history);status();return (riseup.updated===before?'אין עדכון חדש יותר. ':'נטען עדכון חדש. ')+'התזרים מעודכן ל־'+when(riseup.updated)+'. עדכון אוטומטי פעמיים ביום.';};
 window.fetch=async(input,options)=>{
  const url=new URL(typeof input==='string'?input:input.url,document.baseURI),method=options?.method||'GET';
  if(url.origin!==location.origin || !url.pathname.startsWith('/api/'))return net(input,options);
  if(method==='GET' && url.pathname==='/api/riseup')return answer(riseup);
  if(method==='GET' && url.pathname==='/api/assets')return answer(base.assets);
  if(method==='POST' && url.pathname==='/api/riseup/sync'){await window.ECO_REMOTE();return answer({syncing:false},202);}
  return answer({error:'הפעולה הזו זמינה רק ב־Eco שבמק.'},503);
 };
 let data=base.profile;const listeners=new Set();
 window.PRIVATE_BOOTSTRAP=app.bootstrap;window.PWA_CSRF='';
 window.profileStore={get:name=>data[name],subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},set(name,value){data={...data,[name]:typeof value==='function'?value(data[name]):value};listeners.forEach(fn=>fn());$('sync-message').textContent='השינוי מוצג רק עכשיו ולא יישמר. שינויים קבועים עושים במק.';}};
 window.useSharedState=name=>[React.useSyncExternalStore(window.profileStore.subscribe,()=>window.profileStore.get(name)),React.useCallback(next=>window.profileStore.set(name,next),[name])];
 // Made-up data: the same screens with invented names and sums. The real screen is closed first and everything it used is put back afterwards, so the code is not asked for again.
 const SHARED=['fetch','alert','confirm','PRIVATE_BOOTSTRAP','PWA_CSRF','profileStore','useSharedState','mountPortfolio','ECO_REMOTE'],create=ReactDOM.createRoot.bind(ReactDOM),swap=$('demo-switch')||document.createElement('button'); // an older page kept on the phone may not have the button yet
 let screen=null,real=null;
 ReactDOM.createRoot=(...args)=>screen=create(...args);
 window.ecoSwitch=on=>setTimeout(()=>{
  if(on===Boolean(real))return;
  screen.unmount();
  if(on){real={click:HTMLAnchorElement.prototype.click,shared:Object.fromEntries(SHARED.map(name=>[name,window[name]]))};window.ECO_REMOTE=undefined;window.ECO_DEMO_ON=true;window.mountDemo();$('sync-message').textContent='נתוני דמה: כל השמות והסכומים כאן מומצאים.';}
  else{Object.assign(window,real.shared);HTMLAnchorElement.prototype.click=real.click;real=null;window.ECO_DEMO_ON=false;window.mountPortfolio();status();}
  document.body.classList.toggle('eco-demo-on',on);swap.textContent=on?'חזרה לנתונים שלי':'נתוני דמה';window.scrollTo(0,0);
 });
 swap.onclick=()=>window.ecoSwitch(!real);
 const script=document.createElement('script'),source=URL.createObjectURL(new Blob([app.code],{type:'text/javascript'}));
 await new Promise((resolve,reject)=>{script.src=source;script.onload=resolve;script.onerror=reject;document.head.appendChild(script);});URL.revokeObjectURL(source);
 $('auth').hidden=true;$('root').hidden=false;$('sessionbar').hidden=false;status();window.mountPortfolio();opened=true;lastActivity=Date.now();
}

// ---------- Sign-in screen ----------
const SCREENS={
 key:['חיבור ראשון של המכשיר הזה.','מפתח משפחתי, 16 תווים','המשך'],
 choose:['המפתח נכון. עכשיו בוחרים קוד לכניסה מהמכשיר הזה.','קוד חדש, 4 ספרות','המשך'],
 repeat:['עוד פעם אחת, כדי לוודא.','שוב אותו קוד','סיום'],
 code:['קצת יותר שקט. הרבה יותר בהירות.','קוד כניסה','כניסה']
};
function ask(next,message=''){
 step=next;const [help,label,button]=SCREENS[next],input=$('password'),key=next==='key';
 $('auth-help').textContent=help;$('auth-label').textContent=label;$('login-button').textContent=button;$('login-button').disabled=false;$('auth-error').textContent=message;
 input.value='';input.type=key?'text':'password';input.inputMode=key?'text':'numeric';input.dir='ltr';input.autocomplete=key?'off':next==='code'?'current-password':'new-password';input.autocapitalize='characters';input.spellcheck=false;
}
const steps={
 async key(value){
  const response=await download('keys.json');if(!response)return ask('key','צריך אינטרנט בחיבור הראשון. נסו שוב.');
  const keys=await response.json();
  try{secret={raw:await subtle.decrypt({name:'AES-GCM',iv:unbase(keys.iv)},await derive(tidyKey(value),unbase(keys.salt)),unbase(keys.wrapped)),open:keys.open};}
  catch{return ask('key','המפתח לא נכון. בדקו שהעתקתם את כל 16 התווים.');}
  ask('choose');
 },
 async choose(value){if(!/^\d{4}$/.test(value))return ask('choose','הקוד צריך להיות בדיוק 4 ספרות.');first=value;ask('repeat');},
 async repeat(value){
  if(value!==first)return ask('choose','הקודים לא זהים. נסו שוב.');
  const bound=await subtle.generateKey({name:'HMAC',hash:'SHA-256',length:256},false,['sign']),salt=random(16),iv=random(12);
  const wrapped=await subtle.encrypt({name:'AES-GCM',iv},await derive(value,salt,bound),secret.raw);
  await write('keys',{salt,iv,wrapped,bound,open:secret.open});await write('misses',0);navigator.storage?.persist?.().catch(()=>{});
  const key=await subtle.importKey('pkcs8',secret.raw,RSA,false,['decrypt']);secret=null;first='';
  await enter(key);
 },
 async code(value){
  // Counted before trying, so closing the app does not reset it. After 10 misses this device needs the family key again.
  const keys=await read('keys'),misses=(await read('misses')||0)+1;await write('misses',misses);
  let raw;try{raw=await subtle.decrypt({name:'AES-GCM',iv:keys.iv},await derive(value,keys.salt,keys.bound),keys.wrapped);}
  catch{if(misses>=10){await forget();return ask('key','היו יותר מדי ניסיונות. צריך להזין שוב את המפתח המשפחתי.');}return ask('code','הקוד לא נכון.');}
  await write('misses',0);
  const now=await download('keys.json').then(r=>r&&r.json()).catch(()=>null);
  if(now && now.open!==keys.open){await forget();return ask('key','המפתח המשפחתי הוחלף. הזינו את המפתח החדש.');}
  await enter(await subtle.importKey('pkcs8',raw,RSA,false,['decrypt']));
 }
};
async function enter(key){
 $('login-button').textContent='פותח…';
 try{await start(key);}catch{ask('code',navigator.onLine?'הנתונים לא נטענו. נסו שוב בעוד דקה.':'אין אינטרנט, ואין עדיין עותק שמור במכשיר הזה.');}
}
$('login-form').addEventListener('submit',async event=>{
 event.preventDefault();if($('login-button').disabled)return;$('login-button').disabled=true;$('auth-error').textContent='';
 try{await steps[step]($('password').value.trim());}catch{ask(step,'משהו לא עבד. נסו שוב.');}
});

// ---------- Leaving ----------
$('logout').onclick=()=>location.reload();
const idle=()=>opened && Date.now()-lastActivity>900000;
for(const name of ['pointerdown','keydown','touchstart'])document.addEventListener(name,()=>{lastActivity=Date.now();},{passive:true});
document.addEventListener('visibilitychange',()=>{document.body.classList.toggle('privacy',document.hidden);if(!document.hidden && idle())location.reload();});
setInterval(()=>{if(!document.hidden && idle())location.reload();},5000);
if('serviceWorker' in navigator && window.isSecureContext)navigator.serviceWorker.register('sw.js').catch(()=>{});
if(!subtle || !window.indexedDB || !window.caches || !window.DecompressionStream)$('auth-error').textContent='צריך לעדכן את מערכת ההפעלה של המכשיר כדי לפתוח את Eco.';
else read('keys').then(keys=>ask(keys?'code':'key')).catch(()=>ask('key'));
})();
