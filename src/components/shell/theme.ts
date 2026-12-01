/**
 * Theme ("house lights") and the first-paint script.
 * The inline script runs while the HTML is parsed, so there is no flash: it sets data-theme from localStorage (dark by default)
 * and decides, once per browser session, whether the opening curtain plays (data-curtain="on" on <html>).
 * Everything in it is wrapped in try/catch: a blocked storage never breaks the page.
 */
export const THEME_KEY = "cc-theme";
export const CURTAIN_KEY = "cc-curtain";

export const HEAD_SCRIPT = `(function(){var d=document.documentElement;try{
var t=null;try{t=localStorage.getItem('${THEME_KEY}')}catch(e){}
if(t!=='light'&&t!=='dark')t='dark';
d.setAttribute('data-theme',t);
}catch(e){d.setAttribute('data-theme','dark')}
try{
var go=location.pathname==='/'&&!location.hash&&!navigator.webdriver&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if(go){if(sessionStorage.getItem('${CURTAIN_KEY}'))go=false;else sessionStorage.setItem('${CURTAIN_KEY}','1')}
if(go){d.setAttribute('data-curtain','on');setTimeout(function(){d.removeAttribute('data-curtain')},3300)}
}catch(e){}
try{
if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches){d.classList.add('cc-anim');setTimeout(function(){if(!window.__ccReveal)d.classList.remove('cc-anim')},4500)}
}catch(e){}})();`;

export type Theme = "dark" | "light";

export function readTheme(): Theme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

export function applyTheme(t: Theme): void {
  document.documentElement.setAttribute("data-theme", t);
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    /* storage blocked: the choice lasts for this page view only */
  }
  // A short-lived class lets every colour glide to the new theme (see globals.css); reduced motion switches it off in CSS.
  const root = document.documentElement;
  root.classList.add("cc-theming");
  window.clearTimeout(themingTimer);
  themingTimer = window.setTimeout(() => root.classList.remove("cc-theming"), 520);
  window.dispatchEvent(new Event("cc-theme-change"));
}
let themingTimer = 0;

export function subscribeTheme(cb: () => void): () => void {
  window.addEventListener("cc-theme-change", cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener("cc-theme-change", cb);
    window.removeEventListener("storage", cb);
  };
}
