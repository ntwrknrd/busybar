const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const root=path.join(__dirname,'../device-apps/app.ntwrknrd.stocks');
const source=fs.readFileSync(root+'/scripts/main.js','utf8');
const schema=JSON.parse(fs.readFileSync(root+'/appmeta/settings.json'));
const defaults=Object.fromEntries(Object.entries(schema.fields).map(([k,v])=>[k,v.default]));
const epoch=1800000000000;
function payload(symbol='AAPL') {return {chart:{result:[{meta:{symbol,currency:'USD',regularMarketPrice:105,chartPreviousClose:100,regularMarketTime:epoch/1000,currentTradingPeriod:{regular:{start:epoch/1000-3600,end:epoch/1000+3600}},instrumentType:'EQUITY'},timestamp:[1,2,3],indicators:{quote:[{close:[100,null,105]}]}}]}};}
function boot(cache={},bad=false,settings={}) {
 const s={now:epoch,cache:{...cache},draws:[],urls:[],bad};
 class Clock extends Date {static now(){return s.now;}}
 s.cleared=[];s.settings={version:1,values:{...defaults,...settings}};
 s.ctx=vm.createContext({Date:Clock,
 listen:(type,handler)=>{assert.equal(type,'input');s.input=handler;return ()=>s.input=null;},
 clearInterval:id=>s.cleared.push(id),console:{info(){},error(){}},localStorage:{getItem:k=>s.cache[k]||null,setItem:(k,v)=>{if(s.diskFail)throw Error('full');s.cache[k]=v;}},setInterval:(f,ms)=>{if(ms===5000)s.tick=f;else if(ms===10000)s.poll=f;else s.frame=f;return ms;},fetch:(url,options)=>{
 if(url.includes("/api/apps/settings"))return Promise.resolve({json:async()=>s.settings});
 if(options&&options.method){s.draws.push(JSON.parse(options.body));return Promise.resolve({json:async()=>({result:'OK'})});}
 s.urls.push(url); if(s.bad)return Promise.reject(Error('offline'));
 const symbol=decodeURIComponent(url.split('/').pop().split('?')[0]);return Promise.resolve({json:async()=>payload(symbol)});
 }});vm.runInContext(source,s.ctx);return s;
}
const settle=()=>new Promise(r=>setImmediate(r));
const run=(s,code)=>vm.runInContext(code,s.ctx);
test('manifest and original watchlist',async()=>{const s=boot();await settle();assert.equal(run(s,'SYMBOLS.length'),31);assert.equal(JSON.parse(fs.readFileSync(root+'/appmeta/manifest.json')).heap_size_kib,256);assert.ok(fs.statSync(root+'/appmeta/manifest.json').size<=512);});
test('direct HTTPS fetch, cache and complete bitmap rendering',async()=>{const s=boot();await settle();assert.match(s.urls[0],/^https:\/\/query2/);const q=JSON.parse(s.cache['quote-v1-AAPL']);assert.equal(q.price,105);assert.deepEqual(q.points,[100,105]);assert.equal(run(s,'state(quotes.AAPL,Date.now())'),'OPEN');const bmp=s.draws.at(-1).elements[0].data.split('\n');assert.equal(bmp[1],'72 16 6 1');assert.ok(bmp.slice(8,24).every(l=>l.length===72));});
test('prefetches next symbol and holds the current page until it is ready',async()=>{
 const s=boot();await settle();s.frame();await settle();
 const a=run(s,'front("AAPL",quotes.AAPL,Date.now())');
 s.now+=10000;assert.equal(run(s,'selection(Date.now())'),0);
 assert.equal(run(s,'front("AAPL",quotes.AAPL,Date.now())'),a);
 s.tick();await settle();assert.match(s.urls.at(-1),/AMZN/);
 s.frame();await settle();assert.equal(run(s,'currentIndex'),1);
 s.now+=9999;assert.equal(run(s,'selection(Date.now())'),1);
});
test('closed, delayed, stale and fund states differ',async()=>{const s=boot();await settle();assert.equal(run(s,'state(quotes.AAPL,quotes.AAPL.close)'), 'STALE');run(s,'quotes.AAPL.fetchedAt=quotes.AAPL.close');assert.equal(run(s,'state(quotes.AAPL,quotes.AAPL.close)'),'CLOSED');run(s,'quotes.AAPL.fetchedAt=Date.now(); quotes.AAPL.quoteTime=Date.now()-21*60000');assert.equal(run(s,'state(quotes.AAPL,Date.now())'),'DELAYED');run(s,'quotes.AAPL.fund=true');assert.equal(run(s,'state(quotes.AAPL,Date.now())'),'DAILY NAV');});
test('fund NAV may lack intraday chart, equities may not',async()=>{const s=boot();await settle();const p=payload();p.chart.result[0].meta.instrumentType='MUTUALFUND';delete p.chart.result[0].timestamp;p.chart.result[0].indicators.quote=[{}];s.ctx.body=p;assert.equal(run(s,'parse(body,"AAPL",Date.now()).points.length'),0);p.chart.result[0].meta.instrumentType='EQUITY';assert.throws(()=>run(s,'parse(body,"AAPL",Date.now())'));});
test('invalid, wrong-symbol and future quotes are rejected',async()=>{const s=boot();await settle();for(const mutate of [p=>p.chart.result[0].meta.symbol='MSFT',p=>p.chart.result[0].meta.regularMarketPrice=null,p=>p.chart.result[0].meta.regularMarketTime=epoch/1000+400,p=>p.chart.result[0].meta.chartPreviousClose=0]){const p=payload();mutate(p);s.ctx.body=p;assert.throws(()=>run(s,'parse(body,"AAPL",Date.now())'));}});
test('restart uses marked cache; fetch failure preserves it and recovery clears stale',async()=>{const a=boot();await settle();const s=boot(a.cache,true);await settle();assert.equal(run(s,'state(quotes.AAPL,Date.now())'),'STALE');assert.equal(JSON.parse(s.cache['quote-v1-AAPL']).price,105);s.bad=false;s.now+=60000;run(s,'due.AAPL=0; due.AMZN=Date.now()+60000');s.tick();await settle();assert.equal(run(s,'state(quotes.AAPL,Date.now())'),'OPEN');});
test('cache write failure retains quote; corrupted cache is ignored',async()=>{const s=boot({'quote-v1-MSFT':'bad'});s.diskFail=true;await settle();assert.equal(run(s,'quotes.AAPL.price'),105);assert.equal(run(s,'quotes.MSFT'),undefined);});
test('bounds chart samples and renders a flat series',async()=>{const s=boot();await settle();const p=payload();p.chart.result[0].timestamp=Array.from({length:400},(_,i)=>i);p.chart.result[0].indicators.quote[0].close=Array(400).fill(105);s.ctx.body=p;assert.equal(run(s,'parse(body,"AAPL",Date.now()).points.length'),72);run(s,'quotes.AAPL=parse(body,"AAPL",Date.now())');assert.match(run(s,'front("AAPL",quotes.AAPL,Date.now()+5000)'),/G/);});
test('only refreshes current and next pages, keeping the parsed cache bounded',async()=>{
 const s=boot();await settle();s.frame();await settle();
 s.now+=5000;s.tick();await settle();assert.equal(s.urls.length,2);
 assert.ok(s.urls[1].includes('AMZN'));
 s.tick();await settle();assert.equal(s.urls.length,2);
 for(let i=0;i<35;i++){
  s.now+=10000;s.frame();await settle();s.tick();await settle();s.frame();await settle();
  assert.ok(run(s,'Object.keys(quotes).length')<=2);
 }
 assert.ok(Object.keys(s.cache).length>=31);
});


test('graph uses full height on right, with percentage at bottom left',async()=>{
 const s=boot();await settle();
 const rows=run(s,'front("AAPL",quotes.AAPL,Date.now())').trimEnd().split('\n').slice(8);
 assert.ok(rows[0].slice(28).includes('G'));
 assert.ok(rows[15].slice(28).includes('G'));
 assert.ok(rows.slice(11).some(r=>r.slice(0,24).includes('G')));
 assert.ok(rows.every(r=>r.slice(24,28)==='....'));
 run(s,'quotes.AAPL.fund=true; quotes.AAPL.points=[]');
 const fund=run(s,'front("AAPL",quotes.AAPL,Date.now())').trimEnd().split('\n').slice(8);
 assert.ok(fund.every(r=>!/[GR]/.test(r.slice(28))));
});


test('transitions preserve complete charts with a single native reveal',async()=>{
 const s=boot();await settle();
 s.frame();await settle();
 run(s,'quotes.AMZN=Object.assign({},quotes.AAPL,{symbol:"AMZN"})');
 s.now+=10000;s.frame();await settle();
 const page=s.draws.at(-1);
 const animations=page.elements.filter(e=>e.type==='animation');
 assert.equal(animations.length,1);
 assert.equal(animations[0].path,'scripts/reveal.anim');
 assert.equal(animations[0].loop,false);
 assert.equal(page.elements[0].data,run(s,'front("AMZN",quotes.AMZN,Date.now())'));
 const count=s.draws.length;s.now+=250;s.frame();await settle();assert.equal(s.draws.length,count);
 s.now+=5000;s.frame();await settle();assert.ok(!s.draws.at(-1).elements.some(e=>e.id==='reveal'));
 assert.ok(s.draws.at(-1).elements.every(e=>e.timeout===60));
 run(s,'quotes.AMZN.fund=true; quotes.AMZN.points=[]');
 assert.ok(!run(s,'elements(Date.now(),true)').some(e=>e.id==='reveal'));
});

test('slow quote fetch holds the current chart without concurrent display writes',async()=>{
 const s=boot();await settle();
 let finishDraw;
 s.ctx.fetch=(url,options)=>{
  if(url.includes("/api/apps/settings"))return Promise.resolve({json:async()=>s.settings});
 if(options&&options.method){s.draws.push(JSON.parse(options.body));return new Promise(r=>finishDraw=r);}
  return new Promise(()=>{});
 };
 s.now+=10000;s.tick();s.frame();const count=s.draws.length;
 for(let i=0;i<20;i++){s.now+=120;s.frame();}
 assert.equal(s.draws.length,count);
 finishDraw({json:async()=>({result:'OK'})});await settle();
 s.now+=10000;s.frame();assert.equal(s.draws.length,count+1);
 assert.match(s.draws.at(-1).elements[1].text,/AAPL/);
});

test('rejected display frames do not advance the reveal',async()=>{
 const s=boot();await settle();
 run(s,'sceneSymbol=null');
 s.ctx.fetch=()=>Promise.resolve({json:async()=>({result:'ERROR'})});
 s.frame();await settle();assert.equal(run(s,'sceneSymbol'),null);
 s.ctx.fetch=()=>Promise.resolve({json:async()=>({result:'OK'})});
 s.frame();await settle();assert.equal(run(s,'sceneSymbol'),'AAPL');
});


test('rising intraday chart starts at previous close and ends lower for a daily loss',async()=>{
 const s=boot();await settle();
 run(s,'quotes.AAPL.points=[95,96,97]; quotes.AAPL.price=98; quotes.AAPL.previous=100');
 const rows=run(s,'front("AAPL",quotes.AAPL,Date.now())').trimEnd().split('\n').slice(8);
 assert.equal(run(s,'percent(quotes.AAPL)'),'-2.00%');
 assert.equal(rows[0][28],'R');
 assert.ok(rows.every(r=>!r.slice(28).includes('C')));
 assert.equal(rows[6][71],'R');
});

test('chart starts at previous close for gains and handles unchanged prices',async()=>{
 const s=boot();await settle();
 run(s,'quotes.AAPL.points=[103,104]; quotes.AAPL.price=106; quotes.AAPL.previous=100');
 const rows=run(s,'front("AAPL",quotes.AAPL,Date.now())').trimEnd().split('\n').slice(8);
 assert.equal(rows[15][28],'G');
 assert.ok(rows.every(r=>!r.slice(28).includes('C')));
 assert.equal(rows[0][71],'G');
 run(s,'quotes.AAPL.points=[100,100]; quotes.AAPL.price=100');
 assert.ok(run(s,'front("AAPL",quotes.AAPL,Date.now())').split('\n')[16].slice(28).includes('G'));
});


test('failed next quote stays on current page and retries before advancing',async()=>{
 const s=boot();await settle();s.frame();await settle();
 s.bad=true;s.now+=10000;s.tick();await settle();s.frame();await settle();
 assert.equal(run(s,'currentIndex'),0);assert.equal(run(s,'failed.AMZN'),true);
 s.bad=false;s.now+=60000;s.tick();await settle();s.frame();await settle();
 assert.equal(run(s,'currentIndex'),1);
});

test('next quote is prefetched during the current chart dwell',async()=>{
 const s=boot();await settle();s.frame();await settle();
 s.now+=5000;s.tick();await settle();
 assert.match(s.urls.at(-1),/AMZN/);
 assert.ok(run(s,'quotes.AMZN'));
 assert.equal(run(s,'currentIndex'),0);
 s.now+=5000;s.frame();await settle();assert.equal(run(s,'currentIndex'),1);
});


test('restart with a full persistent watchlist only loads two parsed charts',async()=>{
 const seed=boot();await settle();const q=JSON.parse(seed.cache['quote-v1-AAPL']);
 const symbols=run(seed,'SYMBOLS'),cache={};
 for(const symbol of symbols)cache['quote-v1-'+symbol]=JSON.stringify({...q,symbol});
 const s=boot(cache,true);await settle();
 assert.equal(run(s,'Object.keys(quotes).length'),2);
 s.frame();await settle();s.now+=10000;s.frame();await settle();s.frame();await settle();
 assert.equal(run(s,'currentIndex'),1);
 assert.deepEqual(Array.from(run(s,'Object.keys(quotes).sort()')),['AMD','AMZN']);
 assert.equal(Object.keys(s.cache).length,31);
});

function turn(s,delta){s.input({key:'encoder',delta});}
function togglePause(s){s.input({key:'start',action:'short'});}
async function advance(s,ms){s.now+=ms;s.frame();await settle();}
async function started(){
 const s=boot();await settle();await advance(s,0);return s;
}
test('wheel wraps in both directions and resumes 30 seconds after the last turn',async()=>{
 const s=await started();
 turn(s,-1);await advance(s,250);
 assert.equal(run(s,'currentIndex'),30);
 await advance(s,20000);
 turn(s,1);await advance(s,250);
 assert.equal(run(s,'currentIndex'),0);
 s.tick();await settle();await advance(s,29749);
 assert.equal(run(s,'currentIndex'),0);
 await advance(s,1);assert.equal(run(s,'currentIndex'),1);
});
test('rapid wheel motion requests only the final symbol and leaves two charts',async()=>{
 const s=await started();
 turn(s,1);await advance(s,80);turn(s,1);turn(s,2);turn(s,-1);
 await advance(s,100);assert.equal(s.urls.length,1);
 await advance(s,150);
 assert.match(s.urls.at(-1),/ANET/);assert.equal(s.urls.length,2);
 assert.equal(run(s,'currentIndex'),3);
 assert.ok(run(s,'Object.keys(quotes).length')<=2);
});
test('short Start pauses rotation, keeps manual navigation and resumes with a full dwell',async()=>{
 const s=await started();
 for(const action of ['press','long','release'])s.input({key:'start',action});
 assert.equal(run(s,'paused'),false);
 togglePause(s);await settle();
 assert.match(s.draws.at(-1).elements[1].text,/PAUSED/);
 assert.equal(s.draws.at(-1).elements[0].data.split('\n')[8].slice(24,27),'W.W');
 turn(s,1);await advance(s,200);
 s.tick();await settle();await advance(s,35000);
 assert.equal(run(s,'currentIndex'),1);
 assert.match(s.draws.at(-1).elements[1].text,/AMZN.*PAUSED/);
 togglePause(s);await settle();
 assert.doesNotMatch(s.draws.at(-1).elements[1].text,/PAUSED/);
 await advance(s,9999);assert.equal(run(s,'currentIndex'),1);
 await advance(s,1);assert.equal(run(s,'currentIndex'),2);
});
test('a stale in-flight prefetch never replaces the final wheel target',async()=>{
 const s=await started(),fetch=s.ctx.fetch;
 let finish;
 s.ctx.fetch=(url,options)=>options.method?fetch(url,options):new Promise(r=>finish=r);
 s.tick();turn(s,2);await advance(s,250);
 assert.equal(run(s,'currentIndex'),0);
 s.ctx.fetch=fetch;
 finish({json:async()=>payload('AMZN')});await settle();
 assert.equal(run(s,'currentIndex'),2);
 assert.ok(!s.draws.some(d=>d.elements[1].text.startsWith('AMZN')));
});
test('turns during a display write accumulate from the pending page',async()=>{
 const s=await started();s.tick();await settle();
 const fetch=s.ctx.fetch;
 let finish;
 s.ctx.fetch=(url,options)=>new Promise(r=>finish=r);
 turn(s,1);await advance(s,250);turn(s,1);
 s.ctx.fetch=fetch;finish({json:async()=>({result:'OK'})});await settle();
 await advance(s,250);assert.equal(run(s,'currentIndex'),2);
});
test('offline manual selection holds the chart and allows another selection',async()=>{
 const s=await started();s.tick();await settle();s.bad=true;
 turn(s,2);await advance(s,250);assert.equal(run(s,'currentIndex'),0);
 turn(s,-1);await advance(s,250);assert.equal(run(s,'currentIndex'),1);
});
test('Back releases the listener and timers and prevents further draws',async()=>{
 const s=await started();const count=s.draws.length;
 s.input({key:'back',action:'short'});
 assert.deepEqual(s.cleared,[5000,250,10000]);assert.equal(s.input,null);
 await advance(s,15000);s.tick();assert.equal(s.draws.length,count);assert.equal(s.urls.length,1);
});

test('pause bars stay separate from the offline retry label',async()=>{
 const s=boot({},true);await settle();togglePause(s);await settle();
 const rows=s.draws.at(-1).elements[0].data.split('\n').slice(8,13);
 assert.ok(rows.every(row=>row.slice(24,28)==='W.W.'));
});

function quoteResponses(s,reply){
 const original=s.ctx.fetch;
 s.ctx.fetch=(url,options)=>{
  if(options.method)return original(url,options);
  s.urls.push(url);
  const symbol=decodeURIComponent(url.split('/').pop().split('?')[0]);
  return Promise.resolve({json:async()=>reply(symbol,new URL(url).hostname)});
 };
}
async function tick(s,ms=5000){
 s.now+=ms;s.tick();await settle();s.frame();await settle();
}
test('invalid primary response falls back to validated data from the alternate host',async()=>{
 const s=await started();
 quoteResponses(s,(symbol,host)=>payload(host.startsWith('query2')?'WRONG':symbol));
 await tick(s);
 assert.deepEqual(s.urls.slice(1).map(url=>new URL(url).hostname),
  ['query2.finance.yahoo.com','query1.finance.yahoo.com']);
 assert.equal(JSON.parse(s.cache['quote-v1-AMZN']).symbol,'AMZN');
 assert.equal(run(s,'failed.AMZN'),false);
});
test('cold start skips missing first and consecutive unavailable symbols',async()=>{
 const s=boot({},true);await settle();
 assert.equal(s.urls.length,2);
 quoteResponses(s,symbol=>symbol==='AMD'?payload(symbol):{chart:{error:'missing'}});
 await tick(s);assert.equal(run(s,'currentIndex'),0);
 await tick(s);assert.equal(run(s,'currentIndex'),2);
 assert.equal(s.urls.length,5);
 assert.match(s.draws.at(-1).elements[1].text,/AMD/);
});
test('a bad next symbol cannot stall rotation and recovers on an idle tick',async()=>{
 const s=await started();
 s.bad=true;await tick(s);s.bad=false;
 assert.equal(run(s,'currentIndex'),0);
 await tick(s);assert.equal(run(s,'currentIndex'),2);
 togglePause(s);await settle();await tick(s);
 await tick(s,50000);
 assert.match(s.urls.at(-1),/AMZN/);
 assert.equal(run(s,'misses.AMZN'),0);
 assert.equal(run(s,'currentIndex'),2);
 assert.equal(run(s,'Object.keys(quotes).length'),2);
 turn(s,-1);await advance(s,250);
 assert.equal(run(s,'currentIndex'),1);
 assert.equal(run(s,'state(quotes.AMZN,Date.now())'),'OPEN');
});
test('outage keeps cached pages rotating and marks them stale until recovery',async()=>{
 const seed=await started();await tick(seed);
 const s=boot(seed.cache,true);await settle();
 await tick(s);await advance(s,5000);
 assert.equal(run(s,'currentIndex'),1);
 assert.equal(run(s,'state(quotes.AMZN,Date.now())'),'STALE');
 assert.equal(s.cache['quote-v1-AMZN'],seed.cache['quote-v1-AMZN']);
 togglePause(s);await settle();s.bad=false;
 await tick(s,55000);
 assert.equal(run(s,'state(quotes.AMZN,Date.now())'),'OPEN');
 assert.equal(run(s,'paused'),true);
});
test('per-symbol failures back off at one, two, four and eight minutes then reset',async()=>{
 const s=boot({},true);await settle();togglePause(s);await settle();
 const attempts=()=>s.urls.filter(url=>url.includes('/AAPL?')).length;
 for(const minutes of [1,2,4,8,8]){
  assert.equal(run(s,'due.AAPL-Date.now()'),minutes*60000);
  const before=attempts();
  await tick(s,minutes*60000-1);assert.equal(attempts(),before);
  await tick(s,1);assert.equal(attempts(),before+2);
 }
 s.bad=false;await tick(s,480000);
 assert.equal(run(s,'misses.AAPL'),0);
 assert.equal(run(s,'due.AAPL-Date.now()'),300000);
});
test('closed quotes poll less often and pre-open refresh respects the session boundary',async()=>{
 const s=await started();
 assert.equal(run(s,'nextRefresh(quotes.AAPL)-Date.now()'),300000);
 run(s,'quotes.AAPL.close=Date.now()');
 assert.equal(run(s,'nextRefresh(quotes.AAPL)-Date.now()'),600000);
 run(s,'quotes.AAPL.open=Date.now()+80000;quotes.AAPL.close=Date.now()+3600000');
 assert.equal(run(s,'nextRefresh(quotes.AAPL)-Date.now()'),80000);
});
test('synchronous fetch errors free the request slot and manual retries respect backoff',async()=>{
 const s=await started(),fetch=s.ctx.fetch;
 let failures=0;
 s.ctx.fetch=(url,options)=>{
  if(options.method)return fetch(url,options);
  failures++;throw Error('no network');
 };
 turn(s,2);await advance(s,250);
 for(let i=0;i<10;i++)await advance(s,250);
 assert.equal(failures,2);assert.equal(run(s,'fetching'),false);
 assert.equal(run(s,'currentIndex'),0);
 s.ctx.fetch=fetch;turn(s,1);await advance(s,250);
 assert.equal(run(s,'currentIndex'),3);
});
test('all unavailable symbols recover without restarting',async()=>{
 const s=boot({},true);await settle();
 run(s,'SYMBOLS.length=3');
 await tick(s);await tick(s);
 const attempts=s.urls.length;
 await tick(s);assert.equal(s.urls.length,attempts);
 assert.equal(run(s,'currentIndex'),0);
 s.bad=false;await tick(s,45000);assert.ok(run(s,'quotes.AAPL'));
 await tick(s);await advance(s,5000);assert.equal(run(s,'currentIndex'),1);
});

test('settings select real symbols, render aliases and points, and disable reveals',async()=>{
 const s=boot({},false,{watchlist:' nvda:chip, ^gspc:SP500 ',rotation:6,refresh:2,change:'points',animation:false});
 await settle();await advance(s,0);
 assert.match(s.urls[0],/NVDA\?/);
 assert.deepEqual(Array.from(run(s,'SYMBOLS')),['NVDA','^GSPC']);
 assert.equal(run(s,'due.NVDA-Date.now()'),120000);
 assert.equal(run(s,'nextRefresh({...quotes.NVDA,close:Date.now()})-Date.now()'),240000);
 assert.equal(run(s,'points({...quotes.NVDA,price:96.5},true)'),'-3.50');
 assert.equal(run(s,'points({price:99.1,previous:95.5},true)'),'+3.60');
 const page=s.draws.at(-1);
 assert.equal(page.elements[0].data,run(s,'front("CHIP",quotes.NVDA,Date.now())'));
 assert.match(page.elements[1].text,/NVDA/);
 assert.match(page.elements[2].text,/\+5\.00$/);
 await tick(s);await advance(s,999);
 assert.equal(run(s,'currentIndex'),0);
 await advance(s,1);
 assert.equal(run(s,'currentIndex'),1);
 assert.match(s.urls.at(-1),/%5EGSPC/);
 assert.ok(s.draws.every(d=>d.elements.every(e=>e.type!=='animation')));
 assert.ok(s.cache['quote-v1-NVDA']);
});
test('hot settings preserve pause and the selected symbol across edits and restart',async()=>{
 const s=await started();togglePause(s);await settle();
 s.settings.values.watchlist='MSFT,AAPL:APPLE';
 s.poll();await settle();
 assert.equal(run(s,'currentIndex'),1);
 assert.equal(run(s,'paused'),true);
 s.settings.values.watchlist='MSFT';
 s.poll();await settle();await tick(s);
 assert.equal(run(s,'currentIndex'),0);
 assert.match(s.draws.at(-1).elements[1].text,/MSFT.*PAUSED/);
 turn(s,-1);await advance(s,250);
 assert.equal(run(s,'currentIndex'),0);
 const restart=boot(s.cache,false,s.settings.values);await settle();
 assert.deepEqual(Array.from(run(restart,'SYMBOLS')),['MSFT']);
 assert.match(restart.urls[0],/MSFT/);
});
test('invalid documents leave the last good settings in effect',async()=>{
 const s=boot({},false,{watchlist:'AMD'});await settle();
 for(const bad of [{watchlist:''},{watchlist:'aapl,AAPL'},{watchlist:'AMP,'},{watchlist:'FOO:TOOLONG'},
  {watchlist:'X?foo'},{watchlist:'X:Y:Z'},{watchlist:Array.from({length:32},(_,i)=>'A'+i).join(',')},
  {rotation:4},{rotation:121},{refresh:0},{refresh:2.5},{change:'price'},{animation:1},{front:'movers'},{rear:'chart'}]){
  s.settings.values={...defaults,...bad};s.poll();await settle();
  assert.equal(run(s,'settingsError'),true);
  assert.deepEqual(Array.from(run(s,'SYMBOLS')),['AMD']);
 }
 s.settings.values={...defaults};s.poll();await settle();
 assert.equal(run(s,'settingsError'),false);
 assert.equal(run(s,'SYMBOLS.length'),31);
});
test('settings received during a display write wait for its old index to commit',async()=>{
 const s=await started();await tick(s);
 const original=s.ctx.fetch;let finish;
 s.ctx.fetch=(url,options)=>options?.method==='POST'?new Promise(r=>finish=r):original(url,options);
 await advance(s,5000);
 s.settings.values.watchlist='AMZN';s.poll();await settle();
 assert.equal(run(s,'SYMBOLS.length'),31);
 s.ctx.fetch=original;finish({json:async()=>({result:'OK'})});await settle();
 await advance(s,250);
 assert.equal(run(s,'SYMBOLS.length'),1);
 assert.equal(run(s,'currentIndex'),0);
 assert.match(s.draws.at(-1).elements[1].text,/AMZN/);
});

test('restart begins with the first configured ticker even when AAPL is later',async()=>{
 const s=boot({},false,{watchlist:'MSFT,AAPL'});
 await settle();
 assert.equal(run(s,'currentIndex'),0);
 assert.match(s.urls[0],/MSFT/);
});
test('settings change drops late data from a removed symbol',async()=>{
 const s=await started(),original=s.ctx.fetch;
 let finish;
 s.ctx.fetch=(url,options)=>url.includes('AMZN')?new Promise(r=>finish=r):original(url,options);
 s.tick();await settle();
 s.settings.values.watchlist='AAPL,AMD';s.poll();await settle();
 finish({json:async()=>payload('AMZN')});await settle();
 assert.equal(run(s,'quotes.AMZN'),undefined);
 assert.equal(run(s,'due.AMZN'),undefined);
 assert.equal(s.cache['quote-v1-AMZN'],undefined);
 await tick(s);assert.match(s.urls.at(-1),/AMD/);
});
test('point changes fit seven front characters without clipping the chart',async()=>{
 const s=await started();
 for(const n of [999.99,999.999,-10000,999999.9,1000000]){
  s.ctx.n=n;
  assert.ok(run(s,'points({price:100000+ n,previous:100000},true)').length<=7);
 }
});

async function cycle(s) {
 s.input({key:'ok',action:'short'});
 await settle();await advance(s,250);
}
test('Wheel click cycles range and interval without changing pause, ticker or daily cache',async()=>{
 const s=await started();togglePause(s);await settle();
 const daily=s.cache['quote-v1-AAPL'];
 quoteResponses(s,symbol=>{
  const p=payload(symbol),r=p.chart.result[0];
  r.indicators.quote[0].close=[null,84,105];
  return p;
 });
 for(const [range,interval] of [['5d','1h'],['1mo','1d'],['1y','1wk'],['1d','5m']]){
  await cycle(s);
  const params=new URL(s.urls.at(-1)).searchParams;
  assert.equal(params.get('range'),range);
  assert.equal(params.get('interval'),interval);
  assert.equal(params.get('includePrePost'),String(range==='1d'));
  assert.equal(run(s,'paused && currentIndex===0'),true);
  assert.equal(run(s,'quotes.AAPL.range'),range);
  if(range!=='1d'){
   assert.equal(s.cache['quote-v1-AAPL'],daily);
   assert.equal(run(s,'change(quotes.AAPL)'),25);
   assert.equal(run(s,'points(quotes.AAPL,false)'),'+21.00');
  }
 }
});
test('offline range changes never present a different range as cached history',async()=>{
 const s=await started();await cycle(s);s.bad=true;await cycle(s);
 assert.equal(run(s,'quotes.AAPL'),undefined);
 await cycle(s);await cycle(s);
 assert.equal(run(s,'quotes.AAPL.range'),'1d');
 await cycle(s);
 assert.equal(run(s,'quotes.AAPL.range'),'5d');
 assert.equal(run(s,'state(quotes.AAPL,Date.now())'),'STALE');
});
test('late responses cannot overwrite the new range',async()=>{
 const s=await started();let release;
 quoteResponses(s,symbol=>new Promise(resolve=>release=()=>resolve(payload(symbol))));
 await cycle(s);await cycle(s);
 release();await settle();
 assert.equal(run(s,'quotes.AAPL'),undefined);
 assert.match(s.urls.at(-1),/range=1mo/);
 release();await settle();
 assert.equal(run(s,'quotes.AAPL.range'),'1mo');
});
function sessionQuote(s,offset) {
 const body=payload(),r=body.chart.result[0],t=epoch/1000;
 const periods=r.meta.currentTradingPeriod;
 periods.pre={start:t-7200,end:t-3600};
 periods.post={start:t+3600,end:t+7200};
 r.timestamp=[t-5500,t-5000,t-3000,t,t+4000,t+4500,t+4600,t+6900];
 r.indicators.quote[0].close=[106,107,103,105,102,101,null,90];
 r.meta.regularMarketTime=offset< -3600?t-86400:offset>3600?t+3601:t;
 s.ctx.body=body;s.now=epoch+offset*1000;
 return run(s,'parse(body,"AAPL",Date.now())');
}
test('pre and after hours use only active bars against the regular close',async()=>{
 const s=await started();
 for(const [offset,name,price] of [[-4800,'PRE',107],[4800,'AFTER',101]]){
  const q=sessionQuote(s,offset);s.ctx.q=q;
  assert.equal(q.previous,105);assert.equal(q.price,price);
  assert.equal(q.points.length,3);
  assert.equal(run(s,'state(q,Date.now())'),name);
  assert.equal(run(s,'q.quoteTime-=1100000;state(q,Date.now())'),name+' DELAYED');
  assert.equal(run(s,'state(q,q.close)'),'STALE');
  assert.equal(run(s,'nextRefresh(q)'),s.now+300000);
 }
});
test('open, closed and unsupported sessions exclude extended prices',async()=>{
 const s=await started();
 for(const offset of [100,3700,7300]){
  const q=sessionQuote(s,offset);
  assert.deepEqual([...q.points],[103,105]);assert.equal(q.previous,100);
  assert.equal(q.session,undefined);
 }
 sessionQuote(s,4800);
 s.ctx.body.chart.result[0].meta.hasPrePostMarketData=false;
 assert.equal(run(s,'parse(body,"AAPL",Date.now()).price'),105);
 s.ctx.body.chart.result[0].meta.range='5d';
 assert.throws(()=>run(s,'parse(body,"AAPL",Date.now())'),/Wrong range/);
});

test('rotating every range bounds parsed charts and stored history per ticker',async()=>{
 const s=await started();
 quoteResponses(s,symbol=>{
  const p=payload(symbol),r=p.chart.result[0];
  r.timestamp=Array.from({length:288},(_,i)=>epoch/1000-(287-i)*300);
  r.indicators.quote[0].close=r.timestamp.map((_,i)=>100+i/10);
  return p;
 });
 for(const range of ['5d','1mo','1y','1d']){
  await cycle(s);
  for(let i=0;i<31;i++){
   await tick(s);await tick(s);await advance(s,250);
   assert.equal(run(s,'range===wanted && quotes[SYMBOLS[currentIndex]].range'),range);
   assert.ok(run(s,'Object.keys(quotes).length<=2'));
   assert.ok(run(s,'Object.keys(quotes).every(k=>quotes[k].points.length<=72)'));
  }
 }
 assert.equal(Object.keys(s.cache).length,62);
});
test('wheel click on a selected stock preserves its position and ignores long presses',async()=>{
 const s=await started();
 turn(s,2);await advance(s,250);await advance(s,250);
 assert.equal(run(s,'currentIndex'),2);
 for(const action of ['press','long','release'])s.input({key:'ok',action});
 assert.equal(run(s,'wanted'),0);
 await cycle(s);
 assert.equal(run(s,'currentIndex'),2);
 assert.equal(run(s,'quotes.AMD.range'),'5d');
 assert.equal(run(s,'paused'),false);
});

test('price mode gives the quote its own space and suppresses chart animations',async()=>{
 const s=boot({},false,{front:'price'});await settle();await advance(s,0);
 for(const price of [326.89,14532.19,0.000031,1e12]){
  s.ctx.price=price;
  const page=run(s,'quotes.AAPL.price=price;elements(Date.now(),true)');
  assert.ok(!page.some(x=>x.type==='animation'));
  const rows=page[0].data.trimEnd().split('\n').slice(8);
  assert.ok(rows.every(r=>r.length===72 && r.slice(27,28)==='.'));
  assert.ok(rows.slice(0,10).every(r=>r.slice(28).includes('W')));
  assert.ok(rows[11].slice(28).includes('C'));
 }
 run(s,'failed.AAPL=true');
 assert.match(run(s,'front("AAPL",quotes.AAPL,Date.now())').split('\n')[8].slice(28),/Y/);
});
test('watchlist shows current and previous prices with aliases and empty slots',async()=>{
 const s=boot({},false,{watchlist:'AAPL:APPLE,AMZN,AMD',rear:'watchlist'});
 await settle();await tick(s);
 const rows=run(s,'overview("watchlist",1,Date.now())');
 assert.deepEqual([...rows],['1D WATCHLIST 2/3','AMZN  105.00 USD','APPLE  105.00 USD','AMD  --']);
 assert.ok(!run(s,'"points" in summaries.AAPL'));
 assert.equal(run(s,'elements(Date.now(),false,1)[5].text'),' ');
});
test('breadth and movers use fresh percentages and exclude failures and delays',async()=>{
 const s=boot({},false,{watchlist:'AAPL:A,AMZN,AMD,IBM,MU,GOOG',change:'points'});
 await settle();
 run(s,`SYMBOLS.forEach((symbol,i)=>{
  summaries[symbol]=Object.assign({},summaries.AAPL,{symbol,price:[105,90,100,1030,5,999][i],previous:i===3?1000:100});
 });failed.MU=true;summaries.GOOG.quoteTime-=1300000;`);
 const rows=page=>[...run(s,'overview("'+page+'",0,Date.now())')];
 assert.deepEqual(rows('breadth'),['1D BREADTH 4/6','Gaining   2','Losing    1','Flat      1','Excluded  2']);
 assert.deepEqual(rows('movers'),['1D MOVERS 4/6','Top gainer','A  +5.00%','Top loser','AMZN  -10.00%']);
 s.now+=901000;
 assert.deepEqual(rows('movers'),['1D MOVERS 0/6','Top gainer','--','Top loser','--']);
});
test('rear rotation works during pause and never fetches additional quotes',async()=>{
 const s=boot({},false,{rear:'rotate'});await settle();await advance(s,0);
 togglePause(s);await settle();
 for(const name of [/WATCHLIST/,/BREADTH/,/MOVERS/,/PAUSED/]){
  await advance(s,5000);
  assert.match(s.draws.at(-1).elements[1].text,name);
 }
 assert.equal(s.urls.length,1);
});
test('summaries reset on history changes and prune removed stocks',async()=>{
 const s=await started();await tick(s);assert.ok(run(s,'summaries.AMZN'));
 s.settings.values.watchlist='AAPL';s.poll();await settle();
 assert.equal(run(s,'summaries.AMZN'),undefined);
 s.bad=true;await cycle(s);
 assert.equal(run(s,'Object.keys(summaries).length'),0);
});
