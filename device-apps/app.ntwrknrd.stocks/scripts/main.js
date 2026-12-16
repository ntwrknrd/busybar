// BUSY Bar 1.6.2. Direct HTTPS, automatic rotation; no host required.
let SYMBOLS = ["AAPL", "AMZN", "AMD", "ANET", "AVGO", "CCJ", "CEG", "CSCO", "DBRG", "DELL", "DLR", "^DJI", "EQIX", "GOOG", "HPE", "IBM", "INTC", "LRCX", "META", "MU", "NVDA", "QTUM", "SMR", "^GSPC", "TSM", "VFIAX", "VIGAX", "VLXVX", "VWUAX", "VBTLX", "VWILX"];
const PIXEL_FONT = {"=":"000111000111000","A":"010101111101101","B":"110101110101110","C":"011100100100011","D":"110101101101110","E":"111100110100111","F":"111100110100100","G":"011100101101011","H":"101101111101101","I":"111010010010111","J":"001001001101010","K":"101101110101101","L":"100100100100111","M":"101111111101101","N":"101111111111101","O":"010101101101010","P":"110101110100100","Q":"010101101111011","R":"110101110101101","S":"011100010001110","T":"111010010010010","U":"101101101101111","V":"101101101101010","W":"101101111111101","X":"101101010101101","Y":"101101010010010","Z":"111001010100111","0":"111101101101111","1":"010110010010111","2":"110001010100111","3":"110001010001110","4":"101101111001001","5":"111100110001110","6":"011100111101111","7":"111001010010010","8":"111101111101111","9":"111101111001110","+":"000010111010000","-":"000000111000000",".":"000000000000010","^":"010101000000000","/":"001001010100100","~":"000000010101000","%":"101001010100101","?":"110001010000010"," ":"000000000000000"};
const APP_ID = "app.ntwrknrd.stocks";
let refreshMs=300000, rotationMs=10000, pointsMode=false, animate=true;
let aliases={}, configured=false, readingSettings=false, pendingSettings=null;
let settingsError=false, lastSettings="";
const ranges=["1d","5d","1mo","1y"], intervals=["5m","1h","1d","1wk"];
const captions=["1D","5D","1M","1Y"];
let range=0, wanted=0;
function cacheKey(symbol) {
    // Keep the daily cache and at most one historical range per symbol.
    return (range?"history-v1-":"quote-v1-")+symbol;
}
const quotes = {};
const summaries = {};
const pages=["quote","watchlist","breadth","movers"];
let priceMode=false, rear="quote", pageStart=0;

const due = {};
const misses = {};
const unavailable = {};
const failed = {};
let fetching = false, drawing = false;
const cacheTried = {};
let sceneSymbol = null, lastDrawAt = 0;
// Hold the last frame through slow requests; stopped apps still expire.
const DISPLAY_TIMEOUT = 60;
let currentIndex = 0, displayedAt = null;
let requested = null, holdUntil = 0, settleUntil = 0;
let paused = false, shownPaused = false, exiting = false;

function parseSettings(doc) {
    const v=doc.values;
    if(doc.version!==1 || !v || typeof v.watchlist!=="string" || v.watchlist.length>255 ||
       !number(v.rotation) || v.rotation%1 || v.rotation<5 || v.rotation>120 ||
       !number(v.refresh) || v.refresh%1 || v.refresh<1 || v.refresh>60 ||
       (v.front!=="chart" && v.front!=="price") ||
       (pages.indexOf(v.rear)<0 && v.rear!=="rotate") ||
       (v.change!=="percent" && v.change!=="points") || typeof v.animation!=="boolean")
        throw new Error("Invalid settings");
    const list=[], labels={};
    v.watchlist.split(",").forEach(function(entry){
        const parts=entry.trim().toUpperCase().split(":");
        const symbol=parts[0].trim(), label=parts.length===2?parts[1].trim():symbol;
        if(parts.length>2 || !/^[A-Z0-9^][A-Z0-9.=^-]{0,19}$/.test(symbol) ||
           !/^[A-Z0-9.=^ -]{1,6}$/.test(label) || list.indexOf(symbol)>=0 || list.length>=31)
            throw new Error("Invalid watchlist");
        list.push(symbol);
        labels[symbol]=label;
    });
    return {list:list,labels:labels,values:v};
}

// Only swap watchlists between display writes, so a late draw cannot
// commit an index belonging to the previous list.
function applySettings(config) {
    const v=config.values, previous=sceneSymbol;
    SYMBOLS=config.list;
    aliases=config.labels;
    currentIndex=Math.max(0,SYMBOLS.indexOf(previous));
    requested=null;
    holdUntil=0;
    displayedAt=null;
    lastDrawAt=0;
    rotationMs=v.rotation*1000;
    pointsMode=v.change==="points";
    animate=v.animation;
    priceMode=v.front==="price";
    rear=v.rear;
    pageStart=Date.now();
    [due,misses,failed,unavailable,summaries].forEach(function(map){
        Object.keys(map).forEach(function(key){
            if(SYMBOLS.indexOf(key)<0)delete map[key];
        });
    });
    if(refreshMs!==v.refresh*60000) {
        refreshMs=v.refresh*60000;
        SYMBOLS.forEach(function(symbol){
            if(!misses[symbol])due[symbol]=quotes[symbol]?nextRefresh(quotes[symbol]):0;
        });
    }
}

function readSettings() {
    if(exiting || readingSettings)return;
    readingSettings=true;
    Promise.resolve().then(function(){
        return fetch("http://127.0.0.1/api/apps/settings?app_id="+APP_ID);
    }).then(function(r){return r.json();}).then(function(doc){
        const raw=JSON.stringify(doc);
        if(raw!==lastSettings) {
            pendingSettings=parseSettings(doc);
            lastSettings=raw;
        }
        settingsError=false;
    }).catch(function(){
        settingsError=true;
    }).then(function(){
        readingSettings=false;
        if(exiting)return;
        const startup=!configured;
        configured=true;
        draw();
        if(startup)refresh();
    });
}

function handleInput(event) {
    const now=Date.now();
    if(event.key==="encoder" && event.delta) {
        // Accumulate detents even while the last page is fetching or drawing.
        const base=requested===null?currentIndex:requested;
        requested=(base+event.delta%SYMBOLS.length+SYMBOLS.length)%SYMBOLS.length;
        settleUntil=now+120;
        holdUntil=now+30000;
    } else if(event.key==="start" && event.action==="short") {
        paused=!paused;
        if(!paused) {
            holdUntil=requested===null?0:now+rotationMs;
            if(displayedAt!==null)displayedAt=now;
        }
        draw();
    } else if(event.key==="ok" && event.action==="short") {
        wanted=(wanted+1)%ranges.length;
        draw();
    } else if(event.key==="back" && event.action==="short") {
        exiting=true;
        clearInterval(refreshTimer);
        clearInterval(drawTimer);
        clearInterval(settingsTimer);
        unbind();
    }
}

function targetIndex() {
    if(requested!==null)return requested;
    const now=Date.now();
    for(let step=1;step<SYMBOLS.length;step++) {
        const index=(currentIndex+step)%SYMBOLS.length, symbol=SYMBOLS[index];
        if(!unavailable[symbol] || now>=due[symbol])return index;
    }
    return currentIndex;
}

function number(n) { return typeof n === "number" && isFinite(n); }
function valid(q, symbol) {
    return q && (q.range===ranges[range] || (!range && q.range===undefined)) &&
        (!q.session || (!range && (q.session==="PRE" || q.session==="AFTER") &&
            q.quoteTime>=q.open && q.quoteTime<q.close)) && q.symbol === symbol && number(q.price) && q.price > 0 &&
        number(q.previous) && q.previous > 0 && number(q.quoteTime) && q.quoteTime > 0 &&
        number(q.fetchedAt) && q.fetchedAt > 0 && number(q.open) && number(q.close) &&
        q.close > q.open && typeof q.currency === "string" && /^[A-Z]{3}$/.test(q.currency) &&
        typeof q.fund === "boolean" && Array.isArray(q.points) && (q.fund || q.points.length > 0) &&
        q.points.length <= 72 && q.points.every(function (n) {return number(n) && n > 0;});
}
function parse(body, symbol, now) {
    if (!body.chart || body.chart.error || !body.chart.result || !body.chart.result[0]) {
        throw new Error("Quote unavailable");
    }
    const result = body.chart.result[0], m = result.meta;
    const raw = result.indicators.quote[0].close || [], times = result.timestamp || [];
    if(m.range && m.range!==ranges[range])throw new Error("Wrong range");
    const periods=m.currentTradingPeriod, regular=periods.regular;
    const fund=m.instrumentType==="MUTUALFUND";
    const extended=!range && !fund && m.hasPrePostMarketData!==false;
    const before=now<regular.start*1000;
    const window=before?periods.pre:periods.post;
    const active=extended && window && now>=window.start*1000 && now<window.end*1000 &&
        (before?window.end<=regular.start && m.regularMarketTime<regular.start:
            window.start>=regular.end && m.regularMarketTime>=regular.start && m.regularMarketTime*1000<=now);
    const regularBars=[], trades=[];
    let last=0;
    for(let i=0;i<raw.length && i<times.length;i++) {
        const t=times[i], value=raw[i];
        if(!number(value) || value<=0 || !number(t) || t<=0 || t*1000>now)continue;
        if(active && t>=window.start && t<window.end && t>last) {
            trades.push(value);
            last=t;
        } else if(range || fund || (!periods.pre && !periods.post) ||
                  (t>=regular.start && t<=regular.end))regularBars.push(value);
    }
    const clean=last?trades:regularBars;
    // Before the open Yahoo may only supply yesterday's close and pre-market bars.
    if(extended && before && !last && !clean.length && raw.length && m.regularMarketTime<regular.start)
        clean.push(m.regularMarketPrice);
    if(range && !clean.length)throw new Error("No history");
    const session=last?window:regular;
    if(last)clean.unshift(m.regularMarketPrice);
    const points = [];
    for (let i = 0; i < Math.min(72, clean.length); i++) {
        points.push(clean[Math.floor(i * (clean.length-1) / Math.max(1,Math.min(72,clean.length)-1))]);
    }

    const q = {symbol:m.symbol, currency:m.currency, range:ranges[range],
        price:last?clean[clean.length-1]:m.regularMarketPrice,
        previous:range || last?clean[0]:m.chartPreviousClose || m.previousClose,
        quoteTime:(last || m.regularMarketTime)*1000,
        fetchedAt:now, open:session.start*1000, close:session.end*1000,
        fund:fund, points:points};
    if(last)q.session=before?"PRE":"AFTER";
    if(active && !last)q.retrySession=true;
    if(extended && periods.pre && periods.pre.start*1000>now && periods.pre.start<regular.start)
        q.nextPre=periods.pre.start*1000;
    if (!valid(q,symbol) || q.quoteTime > now+300000) throw new Error("Invalid quote");
    return q;
}
function nextRefresh(q) {
    const closedMs=q.retrySession?refreshMs:refreshMs*2;
    if(q.fetchedAt<q.open)return Math.min(q.nextPre || q.open,q.fetchedAt+closedMs);
    if(q.fetchedAt>=q.close)return q.fetchedAt+closedMs;
    return Math.min(q.close,q.fetchedAt+refreshMs);
}
function state(q, now) {
    if (failed[q.symbol] || now < q.fetchedAt || now-q.fetchedAt > refreshMs*3) return "STALE";
    if (q.fund) return "DAILY NAV";
    if(q.session) {
        if(now<q.open || now>=q.close)return "STALE";
        return q.session+(now-q.quoteTime>20*60000?" DELAYED":"");
    }
    if (now < q.open || now >= q.close) return "CLOSED";
    return now-q.quoteTime > 20*60000 ? "DELAYED" : "OPEN";
}
function change(q) {return (q.price/q.previous-1)*100;}
function percent(q) {const n=change(q); return (n>=0?"+":"")+n.toFixed(2)+"%";}
function points(q,compact) {
    const n=q.price-q.previous, a=Math.abs(n), sign=n>=0?"+":"-";
    if(!compact || a<999.995)return sign+a.toFixed(2);
    if(a<999999.5)return sign+a.toFixed(0);
    return sign+a.toExponential(1).replace("e+","E");
}
function frontPercent(q) {
    const n=change(q), sign=n>=0?"+":"-", a=Math.abs(n);
    return sign+(a>999?"999":a>=100?a.toFixed(0):a>=10?a.toFixed(1):a.toFixed(2))+"%";
}
function preparePages() {
    const current=SYMBOLS[currentIndex], next=SYMBOLS[targetIndex()];
    // Keep only two parsed charts in the JS heap. All others remain on storage.
    Object.keys(quotes).forEach(function(symbol){
        if(symbol!==current && symbol!==next) delete quotes[symbol];
    });
    Object.keys(cacheTried).forEach(function(symbol){
        if(symbol!==current && symbol!==next) delete cacheTried[symbol];
    });
    [current,next].forEach(function(symbol){
        if(quotes[symbol] || cacheTried[symbol])return;
        cacheTried[symbol]=true;
        try {
            const q=JSON.parse(localStorage.getItem(cacheKey(symbol)));
            if(valid(q,symbol)){quotes[symbol]=q;failed[symbol]=!due[symbol] || failed[symbol];}
        } catch(error){console.error("Cache unavailable: "+symbol+": "+String(error));}
        unavailable[symbol]=!!misses[symbol] && !quotes[symbol];
    });
}
function selection(now) {
    if(requested!==null)return now>=settleUntil && quotes[SYMBOLS[requested]]?requested:currentIndex;
    if(paused || now<holdUntil)return currentIndex;
    const next=targetIndex();
    const advance=displayedAt===null?unavailable[SYMBOLS[currentIndex]]:now-displayedAt>=rotationMs;
    return advance && quotes[SYMBOLS[next]]?next:currentIndex;
}
function front(symbol, q, now) {
    const pixels = [];
    for (let i=0;i<72*16;i++) pixels.push(".");
    function dot(x,y,c) {if(x>=0&&x<72&&y>=0&&y<16) pixels[y*72+x]=c;}
    function label(value,x,y,c,scale,height,step) {
        height=height||scale;
        step=step||4*scale;
        for(let n=0;n<value.length;n++) {
            const glyph=PIXEL_FONT[value[n]]||PIXEL_FONT["?"];
            for(let r=0;r<5;r++) for(let col=0;col<3;col++) if(glyph[r*3+col]==="1") {
                for(let dy=0;dy<height;dy++) for(let dx=0;dx<scale;dx++) dot(x+n*step+col*scale+dx,y+r*height+dy,c);
            }
        }
    }
    label(aliases[symbol]||symbol,0,0,"W",1);
    label(captions[range]+(q && q.session?(q.session==="PRE"?" PRE":" AFT"):""),0,5,"C",1);
    if(paused)for(let y=0;y<5;y++){dot(24,y,"W");dot(26,y,"W");}
    if(!q) {
        label(failed[symbol]?"RETRYING":"LOADING",28,0,"Y",1);
        label("YAHOO FINANCE",0,10,"C",1);
    } else {
        const status=state(q,now), c=status==="STALE"?"Y":change(q)>=0?"G":"R";
        label(pointsMode?points(q,true):frontPercent(q),0,11,c,1);
        if(priceMode) {
            let value=q.price.toFixed(2);
            if(value.length>11 || value==="0.00")value=q.price.toExponential(2).replace("e+","E").replace("e","E");
            const width=value.length<=6?2:1, step=width===2?7:4;
            label(value,50-Math.floor(value.length*step/2),0,status==="STALE"?"Y":"W",width,2,step);
            label(q.currency,44,11,"C",1);
        } else if(q.points.length < 2) {
            label(q.fund?"DAILY":"NO",28,2,"C",1);
            label(q.fund?"NAV":"CHART",28,10,"C",1);
        } else {
            // The plotted endpoints match the reported change.
            const series=[q.previous].concat(q.points);series.push(q.price);
            const min=Math.min.apply(null,series), max=Math.max.apply(null,series);
            let last=null;
            for(let x=28;x<72;x++) {
                const v=series[Math.floor((x-28)*(series.length-1)/43)];
                const y=max===min?8:15-Math.round((v-min)/(max-min)*15);
                if(last!==null) for(let j=Math.min(last,y);j<=Math.max(last,y);j++) dot(x,j,c);
                dot(x,y,c);last=y;
            }
        }
    }
    let data="! XPM2\n72 16 6 1\n. c #000000\nW c #FFFFFF\nC c #899BAD\nG c #32D17C\nR c #FF6666\nY c #FFD43B\n";
    for(let y=0;y<16;y++) data+=pixels.slice(y*72,y*72+72).join("")+"\n";
    return data;
}
function text(id,value,y) {return {id:id,type:"text",text:value||" ",x:3,y:y,font:"small",color:"#FFFFFFFF",align:"top_left",display:"back",timeout:DISPLAY_TIMEOUT};}
function overview(page,index,now) {
    const rows=[], fresh={};
    let up=0,down=0,flat=0,best=null,worst=null;
    SYMBOLS.forEach(function(symbol){
        const q=summaries[symbol];
        if(!q)return;
        const status=state(q,now);
        if(status==="STALE" || status.indexOf("DELAYED")>=0)return;
        fresh[symbol]=q;
        if(q.price>q.previous) {
            up++;
            if(!best || change(q)>change(best))best=q;
        } else if(q.price<q.previous) {
            down++;
            if(!worst || change(q)<change(worst))worst=q;
        } else flat++;
    });
    const count=up+down+flat;
    rows.push(captions[range]+" "+page.toUpperCase()+" "+count+"/"+SYMBOLS.length+(paused?" II":""));
    if(page==="watchlist") {
        for(let i=0;i<Math.min(4,SYMBOLS.length);i++) {
            const symbol=SYMBOLS[(index-i+SYMBOLS.length)%SYMBOLS.length], q=fresh[symbol];
            rows.push((aliases[symbol]||symbol)+"  "+(q?q.price.toFixed(2)+" "+q.currency:"--"));
        }
    } else if(page==="breadth") {
        rows.push("Gaining   "+up,"Losing    "+down,"Flat      "+flat,"Excluded  "+(SYMBOLS.length-count));
    } else {
        function mover(q) {return q?(aliases[q.symbol]||q.symbol)+"  "+percent(q):"--";}
        rows.push("Top gainer",mover(best),"Top loser",mover(worst));
    }
    return rows;
}
function elements(now, reveal, index) {
    if(index===undefined)index=selection(now);
    const symbol=SYMBOLS[index], q=quotes[symbol];
    const e=[{id:"front",type:"xpmbitmap",data:front(symbol,q,now),x:0,y:0,z_index:0,align:"top_left",timeout:DISPLAY_TIMEOUT}];
    const page=rear==="rotate"?pages[Math.floor(Math.max(0,now-pageStart)/5000)%pages.length]:rear;
    if(page==="quote" || settingsError) {
        e.push(text("source",symbol+(paused?" / PAUSED":" / Yahoo Finance"),2));
        e.push(text("price",q?q.price.toFixed(2)+" "+q.currency+"  "+(pointsMode?points(q,false):percent(q)):"Waiting for quote",18));
        e.push(text("state",q?state(q,now):failed[symbol]?"Fetch failed; retrying":"Loading watchlist",34));
        e.push(text("stamp",q?"Quote UTC "+new Date(q.quoteTime).toISOString().slice(5,16).replace("T"," "):" ",50));
        e.push(text("range",settingsError?"CHECK SETTINGS":captions[range]+(range?" / first close":" / prior close"),66));
    } else {
        const rows=overview(page,index,now);
        ["source","price","state","stamp","range"].forEach(function(id,i){
            e.push(text(id,rows[i],2+i*16));
        });
    }
    if(!priceMode && animate && reveal && q && q.points.length>=2) e.push({id:"reveal",type:"animation",
        path:"scripts/reveal.anim",x:28,y:0,z_index:1,align:"top_left",loop:false,timeout:2});
    return e;
}
function draw() {
    if(exiting || !configured || drawing || Date.now()<settleUntil)return;
    if(pendingSettings) {
        applySettings(pendingSettings);
        pendingSettings=null;
    }
    if(range!==wanted) {
        range=wanted;
        [quotes,cacheTried,summaries,due,failed,misses,unavailable].forEach(function(map){
            Object.keys(map).forEach(function(k){delete map[k];});
        });
        displayedAt=null;
        sceneSymbol=null;
        refresh();
    }
    if(requested===currentIndex || (!paused && Date.now()>=holdUntil))requested=null;
    preparePages();
    if(requested!==null && !quotes[SYMBOLS[requested]])refresh(true);
    const now=Date.now(), index=selection(now), symbol=SYMBOLS[index];
    const changed=symbol!==sceneSymbol || (displayedAt===null && !!quotes[symbol]);
    const drawPaused=paused;
    if(!changed && drawPaused===shownPaused && now-lastDrawAt<5000 && !(displayedAt===null && quotes[symbol]))return;
    const ready=!!quotes[symbol];
    drawing=true;
    fetch("http://127.0.0.1/api/display/draw",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({application_name:APP_ID,priority:50,elements:elements(now,changed,index)})})
    .then(function(r){return r.json();}).then(function(b){
        if(b.result!=="OK")throw new Error("Display rejected");
        if(ready && (changed || displayedAt===null)) displayedAt=Date.now();
        shownPaused=drawPaused;
        if(requested===index)requested=null;
        currentIndex=index;sceneSymbol=symbol;lastDrawAt=now;
    })
    .catch(function(error){console.error("Display unavailable: "+String(error));lastDrawAt=now;})
    .then(function(){drawing=false;});
}
function fetchQuote(symbol,host,selected) {
    const url="https://"+host+".finance.yahoo.com/v8/finance/chart/"+
        encodeURIComponent(symbol)+"?interval="+intervals[selected]+"&range="+ranges[selected]+
        "&includePrePost="+(selected===0);
    // A synchronous fetch error must also release the single request slot.
    return Promise.resolve().then(function(){
        return fetch(url,{headers:{"User-Agent":"busybar/0.1","Accept":"application/json"}});
    })
    .then(function(r){return r.json();})
    .then(function(body){
        if(selected!==range)throw new Error("Range changed");
        return parse(body,symbol,Date.now());
    });
}

function needsQuote(symbol,now) {
    return !due[symbol] || now>=due[symbol] || (!quotes[symbol] && !failed[symbol]);
}

function refresh(manual) {
    const now=Date.now();
    if(exiting || !configured || fetching || now<settleUntil)return;
    preparePages();
    const current=SYMBOLS[currentIndex], next=SYMBOLS[targetIndex()];
    let symbol=null;
    if(requested!==null && needsQuote(next,now))symbol=next;
    else if(manual===true)return;
    else if(needsQuote(current,now))symbol=current;
    else if(needsQuote(next,now))symbol=next;
    else {
        // Use idle refresh ticks for the oldest failed symbol, even while paused.
        for(let i=0;i<SYMBOLS.length;i++) {
            const candidate=SYMBOLS[i];
            if(misses[candidate] && now>=due[candidate] && (!symbol || due[candidate]<due[symbol]))symbol=candidate;
        }
    }
    if(!symbol)return;
    fetching=true;
    const selected=range;
    fetchQuote(symbol,"query2",selected).catch(function(error){
        if(exiting || range!==selected)throw error;
        return fetchQuote(symbol,"query1",selected);
    }).then(function(q){
        if(range!==selected || SYMBOLS.indexOf(symbol)<0)return;
        if(symbol===SYMBOLS[currentIndex] || symbol===SYMBOLS[targetIndex()])quotes[symbol]=q;
        // Keep scalars for watchlist views. Never retain the chart here.
        summaries[symbol]={symbol:symbol,price:q.price,previous:q.previous,currency:q.currency,
            quoteTime:q.quoteTime,fetchedAt:q.fetchedAt,open:q.open,close:q.close,
            session:q.session,fund:q.fund};
        failed[symbol]=false;
        unavailable[symbol]=false;
        misses[symbol]=0;
        due[symbol]=nextRefresh(q);
        try{localStorage.setItem(cacheKey(symbol),JSON.stringify(q));}catch(error){console.error("Cache write failed: "+String(error));}
    }).catch(function(error){
        if(range!==selected || SYMBOLS.indexOf(symbol)<0)return;
        failed[symbol]=true;
        // Retain stale cached charts. Only skip a confirmed cache miss.
        if(cacheTried[symbol])unavailable[symbol]=!quotes[symbol];
        misses[symbol]=Math.min(4,(misses[symbol]||0)+1);
        due[symbol]=Date.now()+60000*Math.pow(2,misses[symbol]-1);
        console.error("Quote failed: "+symbol+": "+String(error));
    }).then(function(){fetching=false;draw();if(range!==selected)refresh();});
}
console.info("Stocks 0.8.0 started");
const settingsTimer=setInterval(readSettings,10000);
const refreshTimer=setInterval(refresh,5000);
const drawTimer=setInterval(draw,250);
const unbind=listen("input",handleInput);
readSettings();
