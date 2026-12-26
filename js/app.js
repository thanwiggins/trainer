// Cima Trainer: entry point and router.
import { ctx } from './ctx.js';
import { LOGO_SVG, toast } from './ui/dom.js';
import * as home from './ui/home.js';
import * as free from './ui/free.js';
import * as route from './ui/route.js';
import * as ftp from './ui/ftp.js';
import * as test from './ui/testrun.js';
import * as summary from './ui/summary.js';
import * as history from './ui/history.js';
import * as settings from './ui/settings.js';
import * as plan from './ui/plan.js';
import * as workout from './ui/workout.js';

const screens = { home, plan, workout, free, route, ftp, test, summary, history, settings };
const app = document.getElementById('app');
let unmount = null;
let token = 0;

async function render() {
  const my = ++token;
  const [name = 'home', param] = location.hash.replace(/^#\/?/, '').split('/');
  const screen = screens[name] || home;
  if (typeof unmount === 'function') {
    try {
      unmount();
    } catch (e) {
      console.error(e);
    }
  }
  unmount = null;
  document.body.classList.toggle('home', screen === home);
  closeSheetIfOpen();
  app.innerHTML = '';
  try {
    const u = await screen.mount(app, param);
    if (my === token) unmount = u;
    else if (typeof u === 'function') u();
  } catch (e) {
    console.error(e);
    toast('Something went wrong: ' + (e.message || e), 6000);
  }
}

function closeSheetIfOpen() {
  ctx.closeSheet();
}

async function boot() {
  document.getElementById('wm').innerHTML = LOGO_SVG('#E8ECEF', '#E8ECEF', '#0B0D10', 414, 276);
  await ctx.init();
  window.addEventListener('hashchange', render);
  window.addEventListener('error', (e) => ctx.log('Error: ' + e.message));
  window.addEventListener('unhandledrejection', (e) => ctx.log('Error: ' + (e.reason?.message || e.reason)));
  render();
}

boot();
