import{g as t}from"./index.CQpRpYNk.js";
import{S as d}from"./ScrollTrigger.CezCZ8EY.js";
import{S as p}from"./ScrollToPlugin.B1gEB020.js";
t.registerPlugin(d,p);

function a(){
  const h=document.querySelector(".hero .hero-heading");
  if(!h||h.dataset.ssInit)return;
  h.dataset.ssInit="1";
  if(window.__ssHeroRotator){window.__ssHeroRotator.kill();window.__ssHeroRotator=null}
  // headline renders immediately at final position (no intro clip/slide) so
  // LCP fires with FCP; only the rotating word loop animates.
  h.style.visibility="visible";
  const rotEl=h.querySelector(".rotator");
  if(rotEl){rotEl.style.overflow="hidden"}
  const o=Array.from(document.querySelectorAll(".hero .rotator > span"));
  o.forEach((el,idx)=>{t.set(el,{opacity:idx===0?1:0,yPercent:0})});
  if(o.length>=2){
    const n=t.timeline({repeat:-1,delay:2.0});
    const step=2.1;
    for(let e=0;e<o.length-1;e++){
      const cur=o[e],nxt=o[e+1],at=e*step;
      n.to(cur,{duration:.3,yPercent:-72,opacity:0,ease:"power2.in"},at)
       .fromTo(nxt,{yPercent:72,opacity:0},{duration:.68,yPercent:0,opacity:1,ease:"power4.out"},at+.3);
    }
    const resetAt=(o.length-1)*step;
    n.set(o[0],{yPercent:0,opacity:1},resetAt)
     .set(o[o.length-1],{yPercent:0,opacity:0},resetAt);
    window.__ssHeroRotator=n;
  }
  const c=document.getElementById("go-projects-button");
  if(c&&!c.dataset.ssBound){
    c.dataset.ssBound="1";
    c.addEventListener("click",function(){t.to(window,{duration:.5,scrollTo:"#projects"})});
  }
}
document.removeEventListener("astro:page-load",a);
document.addEventListener("astro:page-load",a);
const boot=()=>{const run=()=>{if(document.fonts&&document.fonts.ready){document.fonts.ready.then(a)}else{a()}};run()};
if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",boot,{once:!0})}else{boot()}
