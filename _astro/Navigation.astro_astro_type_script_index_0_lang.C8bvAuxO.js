import{g as s}from"./index.CQpRpYNk.js";
function u(){
  const hadCleanup=typeof window.__ssNavCleanup==="function";
  if(hadCleanup){window.__ssNavCleanup();window.__ssNavCleanup=null}
  let a=!1,t=!1,delayTimer=null;
  const e=document.querySelector("header .nav-container nav ul"),
        cEl=document.querySelector("header .nav-container"),
        navWrap=document.querySelector("header .navigation");
  if(!e||!cEl)return;
  const lis=Array.from(e.querySelectorAll("li"));
  const activeLink=e.querySelector("a.active")||e.querySelector('a[href="/ar/"], a[href="/"]');
  const activeLi=activeLink?activeLink.closest("li"):lis[0];
  const others=lis.filter(li=>li!==activeLi);
  const m=window.matchMedia("(hover: none)").matches;
  const isDesktop=window.innerWidth>=768&&!m;
  let fullW=0,targetW=126,deltaX=0;
  if(isDesktop){
    const cRect=cEl.getBoundingClientRect();
    const uRect=e.getBoundingClientRect();
    const aRect=(activeLi||lis[0]).getBoundingClientRect();
    fullW=Math.ceil(cRect.width);
    targetW=Math.max(78,Math.ceil(aRect.width)+24);
    deltaX=Math.round((uRect.left+uRect.right)/2-(aRect.left+aRect.right)/2);
  }
  const clearDelay=()=>{if(delayTimer){clearTimeout(delayTimer);delayTimer=null}};
  lis.forEach(li=>{li.classList.remove("ss-nav-active")});
  if(activeLi)activeLi.classList.add("ss-nav-active");
  const mBtn=document.getElementById("ss-menu-toggle"),mNav=document.getElementById("ss-mobile-nav"),mBox=document.getElementById("ss-nav-box");
  if(mBtn&&!mBtn.dataset.ssBound){
    mBtn.dataset.ssBound="1";
    let mOpen=!1;
    const setOpen=v=>{
      mOpen=v;
      mBtn.setAttribute("aria-expanded",v?"true":"false");
      mBtn.style.paddingTop=v?"1rem":"0.4rem";
      navWrap?.classList.toggle("w-full",v);
      navWrap?.classList.toggle("navbar-open",v);
      if(mBox){mBox.classList.toggle("w-full",v);mBox.classList.toggle("max-w-3xl",v);mBox.classList.toggle("max-w-[12.5rem]",!v)}
      if(mNav){mNav.classList.toggle("flex",v);mNav.classList.toggle("hidden",!v)}
      document.querySelectorAll(".ss-m-hide").forEach(el=>el.classList.toggle("hidden",v));
      mBtn.querySelector(".ss-ico-open")?.classList.toggle("hidden",v);
      mBtn.querySelector(".ss-ico-close")?.classList.toggle("hidden",!v);
    };
    mBtn.addEventListener("click",()=>setOpen(!mOpen));
    document.addEventListener("keydown",ev=>{if(ev.key==="Escape"&&mOpen)setOpen(!1)});
    mNav?.querySelectorAll("a").forEach(link=>link.addEventListener("click",()=>{if(mOpen)setOpen(!1)}));
  }
  if(isDesktop){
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
  __rzT=setTimeout(()=>requestAnimationFrame(u),150);
},{passive:!0});
document.removeEventListener("astro:page-load",u);
document.addEventListener("astro:page-load",u);
if(document.readyState==="loading"){
  document.addEventListener("DOMContentLoaded",()=>requestAnimationFrame(u),{once:!0});
}else{
  requestAnimationFrame(u);
}
