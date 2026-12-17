import{g as t}from"./index.CQpRpYNk.js";
import{S as d}from"./ScrollTrigger.CezCZ8EY.js";
import{S as r}from"./SplitText.Dg80axqL.js";
import{S as p}from"./ScrollToPlugin.B1gEB020.js";
t.registerPlugin(d,r,p);

function a(){
  const h=document.querySelector(".hero .hero-heading");
  if(!h)return;
  if(window.__ssHeroRotator){window.__ssHeroRotator.kill();window.__ssHeroRotator=null}
  if(window.__ssHeroIntro){window.__ssHeroIntro.kill();window.__ssHeroIntro=null}
  const s=new r(".hero .hero-heading",{type:"lines",linesClass:"split-child"});
  new r(".hero .hero-heading",{type:"lines",linesClass:"split-parent"});
  const intro=t.timeline().from(s.lines,{duration:1.05,yPercent:100,ease:"power4",stagger:.1}).set(".hero .hero-heading",{visibility:"visible"},"<");
  window.__ssHeroIntro=intro;
  intro.then(()=>{
    const o=document.querySelectorAll(".hero .rotator > span");
    if(!o.length)return;
    let n=t.timeline({repeat:-1,delay:2.2});
    n.timeScale(.5);
    for(let e=0;e<o.length;e++){
      let l=e-1,i=t.timeline();
      if(e!==0){
        t.set(o[e],{opacity:1});
        i.from(o[e],{duration:1,yPercent:100,opacity:0,ease:"power4.out"});
      }else{
        l+=1;
        t.set(o[0],{opacity:1,yPercent:0});
      }
      if(e!==o.length-1){
        i.to(o[e],{duration:1,yPercent:-100,opacity:0,ease:"power4.out"});
      }
      n.add(i,l);
    }
    window.__ssHeroRotator=n;
  });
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
