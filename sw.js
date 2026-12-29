// Bump CACHE (e.g. espeeunit-v5 -> espeeunit-v6) with every deployment so
// returning visitors pick up the new app shell.
const CACHE='espeeunit-v8';
const FILES=['./','./index.html','./manifest.webmanifest','./icon.svg','./icon-maskable.svg','./icon-192.png','./icon-512.png','./icon-maskable-512.png','./apple-touch-icon.png'];

self.addEventListener('install',e=>{
  e.waitUntil(
    caches.open(CACHE)
      // cache:'reload' bypasses the browser HTTP cache (GitHub Pages sends max-age=600),
      // so a freshly installed worker never pre-caches an outdated page.
      .then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'}))))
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

function store(req,res){
  if(res&&res.ok&&res.type==='basic'){
    const copy=res.clone();
    return caches.open(CACHE).then(c=>c.put(req,copy)).then(()=>res);
  }
  return res;
}

// Online launches always get the latest page: navigations are network-first
// (revalidating past the HTTP cache) with the cached shell as offline fallback.
// Everything else is stale-while-revalidate: instant from cache, refreshed in
// the background.
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET')return;
  const url=new URL(req.url);
  if(url.origin!==self.location.origin)return;

  if(req.mode==='navigate'){
    e.respondWith(
      fetch(req,{cache:'no-cache'}).then(res=>store(req,res)).catch(()=>
        caches.match(req,{ignoreSearch:true})
          .then(cached=>cached||caches.match('./index.html'))
          .then(cached=>cached||Response.error())
      )
    );
    return;
  }

  const revalidate=fetch(req).then(res=>store(req,res));
  e.respondWith(caches.match(req,{ignoreSearch:true}).then(cached=>{
    if(cached){
      e.waitUntil(revalidate.catch(()=>{}));
      return cached;
    }
    return revalidate.catch(()=>Response.error());
  }));
});
