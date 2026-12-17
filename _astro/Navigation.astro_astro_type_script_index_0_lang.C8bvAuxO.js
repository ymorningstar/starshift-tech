import{g as s}from"./index.CQpRpYNk.js";import{S as v}from"./ScrollTrigger.CezCZ8EY.js";s.registerPlugin(v);
function u(){
  if(window.__ssNavCleanup){window.__ssNavCleanup();window.__ssNavCleanup=null}
  let a=!1,t=!1,delayTimer=null;
  const e=document.querySelector("header .nav-container nav ul"),
        cEl=document.querySelector("header .nav-container"),
        navWrap=document.querySelector("header .navigation");
  if(!e||!cEl)return;
  const lis=Array.from(e.querySelectorAll("li"));
  lis.forEach(li=>{li.classList.remove("ss-nav-active");s.set(li,{clearProps:"opacity,pointerEvents"})});
  const activeLink=e.querySelector("a.active")||e.querySelector('a[href="/ar/"], a[href="/"]');
  const activeLi=activeLink?activeLink.closest("li"):lis[0];
  if(activeLi)activeLi.classList.add("ss-nav-active");
  const others=lis.filter(li=>li!==activeLi);
  const m=window.matchMedia("(hover: none)").matches;
  const clearDelay=()=>{if(delayTimer){clearTimeout(delayTimer);delayTimer=null}};
  if(window.innerWidth>=768&&!m){
    s.set(cEl,{clearProps:"width"});
    s.set(e,{clearProps:"x"});
    const cRect=cEl.getBoundingClientRect();
    const uRect=e.getBoundingClientRect();
    const aRect=(activeLi||lis[0]).getBoundingClientRect();
    const fullW=Math.ceil(cRect.width);
    const targetW=Math.max(126,Math.ceil(aRect.width)+48);
    const uCenter=(uRect.left+uRect.right)/2;
    const aCenter=(aRect.left+aRect.right)/2;
    const gripOffset=8;
    const deltaX=Math.round(uCenter-aCenter+gripOffset);
    const tl=s.timeline({
      paused:!0,
      defaults:{ease:"power3.inOut",duration:.42},
      onStart:()=>{
        e.classList.add("collapsed");
        navWrap?.classList.add("collapsed");
        others.forEach(li=>{li.style.pointerEvents="none"});
      },
      onReverseComplete:()=>{
        e.classList.remove("collapsed");
        navWrap?.classList.remove("collapsed");
        s.set(cEl,{clearProps:"width"});
        s.set(e,{clearProps:"x"});
        s.set(others,{clearProps:"opacity,pointerEvents"});
      }
    });
    tl.fromTo(cEl,{width:fullW},{width:targetW},0)
      .fromTo(e,{x:0},{x:deltaX},0);
    if(others.length){
      tl.fromTo(others,{opacity:1},{opacity:0,duration:.25,ease:"power2.out"},0);
    }
    const expandNav=()=>{
      clearDelay();
      if(t||tl.progress()>0){tl.reverse();t=!1}
    };
    const collapseNav=()=>{
      clearDelay();
      if(window.scrollY<=200||a)return;
      if(!t){tl.play();t=!0}
    };
    const onEnter=()=>{a=!0;expandNav()};
    const onLeave=()=>{
      a=!1;clearDelay();
      if(window.scrollY>200){
        delayTimer=setTimeout(()=>{if(!a&&window.scrollY>200)collapseNav()},1000);
      }
    };
    const onScroll=()=>{
      if(window.scrollY>200&&!a&&!t)collapseNav();
      else if(window.scrollY<=200&&t)expandNav();
    };
    if(window.scrollY>200)collapseNav();
    cEl.addEventListener("mouseenter",onEnter);
    cEl.addEventListener("mouseleave",onLeave);
    window.addEventListener("scroll",onScroll,{passive:!0});
    window.__ssNavCleanup=()=>{
      clearDelay();
      tl.kill();
      cEl.removeEventListener("mouseenter",onEnter);
      cEl.removeEventListener("mouseleave",onLeave);
      window.removeEventListener("scroll",onScroll);
      e.classList.remove("collapsed");
      navWrap?.classList.remove("collapsed");
      s.set(cEl,{clearProps:"width"});
      s.set(e,{clearProps:"x"});
      s.set(others,{clearProps:"opacity,pointerEvents"});
    };
  }
}
let __lastW=window.innerWidth,__rzT=null;
window.addEventListener("resize",()=>{
  if(Math.abs(window.innerWidth-__lastW)<12)return;
  __lastW=window.innerWidth;
  clearTimeout(__rzT);
  __rzT=setTimeout(u,150);
},{passive:!0});
document.removeEventListener("astro:page-load",u);
document.addEventListener("astro:page-load",u);
if(document.readyState==="loading"){
  document.addEventListener("DOMContentLoaded",()=>queueMicrotask(u),{once:!0});
}else{
  queueMicrotask(u);
}
