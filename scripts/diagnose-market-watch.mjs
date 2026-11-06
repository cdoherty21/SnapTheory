import { chromium } from 'playwright';

const base = process.env.TEST_URL || 'https://snaptheory.app/edges';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
page.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') console.log('BROWSER '+msg.type()+': '+msg.text().slice(0,800)); });
page.on('pageerror', err => console.log('PAGE ERROR: '+err.stack));
page.on('requestfailed', request => console.log('FAILED REQUEST '+request.url()+' '+request.failure()?.errorText));
page.on('response', response => { if (response.status() >= 400) console.log('HTTP '+response.status()+' '+response.url()); });
const response = await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(err => { console.log('NAVIGATION ERROR '+err); return null; });
console.log('PAGE STATUS',response?.status(),'URL',page.url());
await page.waitForTimeout(2300);
const observed = await page.evaluate(() => ({
 title:document.title, ready:document.readyState, loading:document.body.hasAttribute('data-loading'),
 summary:document.getElementById('vw-summary')?.textContent,
 result:document.getElementById('vw-results')?.innerText.slice(0,500),
 scripts:[...document.querySelectorAll('script[type="module"]')].map(x=>x.src),
 opacity:getComputedStyle(document.querySelector('main')).opacity,
 pointerEvents:getComputedStyle(document.querySelector('main')).pointerEvents
}));
console.log('DOM', JSON.stringify(observed));
try {
 const target = page.locator('[data-kind="total"]');
 await target.click({ timeout: 3000 });
 const clicked=await target.evaluate(e=>({active:e.classList.contains('active'),pressed:e.getAttribute('aria-pressed')}));
 console.log('FILTER CLICKED',JSON.stringify(clicked));
 if(base.includes('localhost') && (!clicked.active || clicked.pressed !== 'true')) throw Error('Filter does not respond');
} catch(err){console.log('FILTER CLICK ERROR '+err);}
await page.screenshot({ path: 'market-watch.png', fullPage: false });
await browser.close();
if(base.includes('localhost') && (observed.summary?.includes('Checking') || observed.result?.includes('Comparing history'))) throw Error('Market Watch still stuck loading after module execution');
