// Inline, pre-hydration analytics glue for the root layout. Plain ES5 in a
// string, so it costs no React bundle and works on server-rendered markup.
//
// 1. window.evUmamiBeforeSend - Umami's `data-before-send` hook. The tracker
//    calls it with (type, payload) before every send; returning a falsy value
//    drops the send. It:
//      - drops everything on /ops (internal console; /ops/login carries the
//        operator's email in its query string) and on /pay and /api (route
//        handlers that never load the tracker, listed as a backstop);
//      - redacts secret-bearing query parameters in `url` and `referrer`. The
//        realistic leak is the referrer: the Earthling confirmation interstitial
//        lives at /api/earthling/verify?token=... and the profile it hands off
//        to would otherwise report that URL, token included, as its referrer;
//      - removes event props whose key or value looks personal.
//
// 2. A delegated click listener for two things the tracker does not do on its
//    own without side effects:
//      - `data-ev="event"` (+ `data-ev-<prop>="value"`) on any element sends
//        that event. Same idea as Umami's `data-umami-event`, which we avoid
//        on links on purpose: for a same-tab link the tracker calls
//        preventDefault() and then sets location.href, which turns every
//        next/link client navigation into a full page load.
//      - outbound_click {host} for any other link that leaves the site, so
//        official-source and portal clicks are counted without tagging each.
//    Both are forwarded to Clarity too when it is loaded, like lib/analytics.
export const ANALYTICS_INLINE = `(function(){
var DROP=/^\\/(ops|pay|api)(\\/|$)/;
var SECRET_KEY=/^(t|token|code|otp|key|sig|signature|secret|auth|session|email|phone)$/i;
var PII_KEY=/email|phone|token|secret|password|passport_?(no|num)/i;
var EMAIL=/[^\\s@]+@[^\\s@]+\\.[^\\s@]+/;
function scrub(u){
  if(!u||typeof u!=="string")return u;
  try{
    var x=new URL(u,location.origin),ks=[];
    x.searchParams.forEach(function(_,k){ks.push(k)});
    for(var i=0;i<ks.length;i++)if(SECRET_KEY.test(ks[i]))x.searchParams.set(ks[i],"redacted");
    return u.charAt(0)==="/"?x.pathname+x.search+x.hash:x.toString();
  }catch(e){return u}
}
window.evUmamiBeforeSend=function(type,p){
  if(!p||typeof p!=="object")return p;
  try{
    if(p.url&&DROP.test(new URL(p.url,location.origin).pathname))return false;
    if(type==="error")return p;
    p.url=scrub(p.url);
    if(p.referrer)p.referrer=scrub(p.referrer);
    var d=p.data;
    if(d&&typeof d==="object")for(var k in d){
      if(PII_KEY.test(k)||(typeof d[k]==="string"&&EMAIL.test(d[k])))delete d[k];
    }
  }catch(e){}
  return p;
};
function send(name,data){
  try{if(window.umami&&window.umami.track)window.umami.track(name,data)}catch(e){}
  try{
    var c=window.clarity;
    if(typeof c==="function"){for(var k in data)c("set",name+"_"+k,String(data[k]));c("event",name)}
  }catch(e){}
}
document.addEventListener("click",function(ev){
  var t=ev.target;
  if(!t||!t.closest)return;
  var el=t.closest("[data-ev]");
  if(el){
    var data={},a=el.attributes;
    for(var i=0;i<a.length;i++){var m=/^data-ev-([\\w-]+)$/.exec(a[i].name);if(m)data[m[1]]=a[i].value}
    send(el.getAttribute("data-ev"),data);
    return;
  }
  var l=t.closest("a[href]");
  if(!l||l.hasAttribute("data-umami-event"))return;
  try{
    var h=new URL(l.href,location.href);
    if((h.protocol==="https:"||h.protocol==="http:")&&h.host!==location.host)send("outbound_click",{host:h.hostname});
  }catch(e){}
},true);
})();`;
