// Keeps the empty shell for opening without internet. The encrypted data is kept by boot.js.
const CACHE='eco-shell-2';
const SHELL=['./','app.css','boot.js','moneytor.mjs','categories.mjs','manifest.webmanifest','vendor/react.min.js','vendor/react-dom.min.js','vendor/papaparse.min.js','icons/icon-192.png','icons/icon-512.png','icons/apple-touch-icon.png'].map(path=>new URL(path,self.registration.scope).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);await cache.addAll(SHELL);
 const css=await (await cache.match(SHELL[1])).text();
 await cache.addAll([...new Set(css.match(/fonts\/[a-f0-9]{16}\.(?:woff2?|ttf)/g)||[])].map(path=>new URL(path,self.registration.scope).href));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('eco-shell-') && key!==CACHE)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const url=event.request.url.split(/[?#]/)[0],font=url.startsWith(self.registration.scope+'fonts/');
 if(event.request.method!=='GET' || !(font || SHELL.includes(url)))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE),saved=await cache.match(url);
  if(saved && font)return saved;
  const network=fetch(event.request).then(async response=>{if(response.ok)await cache.put(url,response.clone());return response;});
  event.waitUntil(network.catch(()=>{}));
  if(!saved)return network;
  const response=await Promise.race([network.catch(()=>null),new Promise(resolve=>setTimeout(resolve,3000))]);
  return response?.ok?response:saved;
 })());
});
