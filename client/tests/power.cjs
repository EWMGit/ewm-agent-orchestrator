// Run from client with Playwright available. All data and requests are mocked.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
const code=require('esbuild').buildSync({stdin:{contents:`
import {createRoot} from 'react-dom/client';
import {CommercialQueue} from './src/pages/CommercialQueue';
import {api} from './src/api/client';

const data={cases:[],paused:false,power:'idle',lm_priority:true,held:true,lm:'loaded'};
api.cases=async()=>({...data});
api.timedPause=async m=>{if(m!==60)throw Error();data.paused=true;data.resume_at='2026-12-15T13:00:00Z';};
api.pause=async()=>{data.paused=true;data.resume_at=null;};
api.resume=async()=>{data.paused=false;data.resume_at=null;};
api.lmPriority=async enabled=>{data.lm_priority=enabled;data.held=enabled;data.power=enabled?'idle':'active';};
createRoot(document.body).render(<CommercialQueue/>);`,loader:'tsx',resolveDir:process.cwd()},bundle:true,jsx:'automatic',write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});try{
const p=await b.newPage();p.setDefaultTimeout(2500);p.on('pageerror',e=>console.log(e.message));p.on('dialog',d=>d.accept());let requests=0;
await p.route('**/*',r=>{requests++;return r.abort()});await p.route('https://test.invalid/',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}));await p.goto('https://test.invalid/');await p.addScriptTag({content:code});
const click=name=>p.getByRole('button',{name,exact:true}).click();

await click('1 ora');
await p.getByText(/Ripresa programmata/).waitFor();
await click('Resta in pausa senza timer');
await click('Togli pausa manuale');
await p.getByText('Modelli scaricati dalla RAM').waitFor();
await p.getByRole('switch').click();
await p.getByText('Attivo',{exact:true}).waitFor();
assert.equal(requests,0);
console.log('PASS timer, manual, LM switch');
}finally{await b.close()}
})()
