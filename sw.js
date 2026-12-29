// Bump CACHE (e.g. espeeunit-v2 -> espeeunit-v3) with every deployment so
// returning visitors pick up the new app shell.
const CACHE='espeeunit-v3';
const FILES=['./','./index.html','./manifest.webmanifest','./icon.svg','./icon-maskable.svg','./icon-192.png','./icon-512.png','./icon-maskable-512.png','./apple-touch-icon.png'];

self.addEventListener('install',e=>{
  e.waitUntil(
    caches.open(CACHE)
      .then(c=>c.addAll(FILES))
      .then(()=>self.skipWaiting())
  );
});

self.addEventListener('activate',e=>{
  e.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
      .then(()=>self.clients.claim())
  );
});

// Stale-while-revalidate for same-origin GET requests: answer from cache
// immediately, refresh the cache in the background, and fall back to the
// cached app shell when offline.
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET')return;
  const url=new URL(req.url);
  if(url.origin!==self.location.origin)return;

  const revalidate=fetch(req).then(res=>{
    if(res&&res.ok&&res.type==='basic'){
      const copy=res.clone();
      return caches.open(CACHE).then(c=>c.put(req,copy)).then(()=>res);
    }
    return res;
  });

  e.respondWith(caches.match(req,{ignoreSearch:true}).then(cached=>{
    if(cached){
      e.waitUntil(revalidate.catch(()=>{}));
      return cached;
    }
    return revalidate.catch(()=>
      req.mode==='navigate'
        ?caches.match('./index.html').then(r=>r||Response.error())
        :Response.error()
    );
  }));
});
