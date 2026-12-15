// Run from client with Playwright available. All data and requests are mocked.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
const code=require('esbuild').buildSync({stdin:{contents:`
import {createRoot} from 'react-dom/client';
import {Office} from './src/pages/Office';
import {api} from './src/api/client';
const contact={title:'Giovanni',id:'decf3253-84f3-4f2e-bd58-c6845a2c6e4a'};
api.commercialCrmSearch=async()=>({results:[contact]});
api.office=async p=>!p?{settings:{next_scan:new Date().toISOString()},actions:[],checks:[],report:{},notices:[],crm:true}:p.action==='contactSummary'?{...contact,drafts:[],timeline:['2000-01-01','2099-01-01','2001-01-01'].map((day,i)=>({kind:'event',title:'Visita '+i,day,status:i===2?'Annullato':''}))}:p.action==='followups'?{rows:[contact]}:p.action==='debrief'?{esito:[p.text]}:null;
createRoot(document.body).render(<Office/>);`,loader:'tsx',resolveDir:process.cwd()},bundle:true,jsx:'automatic',write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});try{
const p=await b.newPage();p.setDefaultTimeout(2500);p.on('pageerror',e=>console.log(e.message));p.on('dialog',d=>d.accept());let requests=0;
await p.route('**/*',r=>{requests++;return r.abort()});await p.route('https://test.invalid/',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}));await p.goto('https://test.invalid/');await p.addScriptTag({content:code});
const click=name=>p.getByRole('button',{name,exact:true}).click();
await click('Eco CRM');await p.getByPlaceholder('Nome, azienda o email').fill('Giovanni');await click('Cerca in Eco CRM');await click('Seleziona');
await click('Si è svolto · racconta l’incontro');
await p.getByLabel('Resoconto originale').fill('Mandare una proposta venerdì');await click('Organizza il resoconto');await click('Controlla la nota per Giovanni');
const draft=JSON.parse(await p.locator('input[name=draft]').inputValue());assert.equal(draft.contact,'decf3253-84f3-4f2e-bd58-c6845a2c6e4a');assert.equal(draft.kind,'note');assert.equal(draft.title,'Resoconto incontro · 2000-01-01 · Visita 0');
if(process.env.PRINT_SYNTHETIC_DRAFT) console.log(JSON.stringify(draft));assert.match(draft.body,/venerdì/);await click('Follow-up');await click('Leggi i primi 30 contatti per scadenza');await click('Racconta l’incontro');
await p.getByLabel('Resoconto originale').fill('Appuntamento giovedì');await click('Organizza il resoconto');await p.getByLabel('Data incontro').fill('2099-01-01');
assert.equal(await p.getByRole('button',{name:'Controlla la nota per Giovanni'}).isDisabled(),true);
await p.getByLabel('Data incontro').fill('2025-01-01');
await p.getByLabel('Oggetto').fill('Secondo incontro');
await click('Scollega e scegli un altro contatto');assert.match(await p.getByLabel('Bozza della nota').inputValue(),/giovedì/);await p.getByLabel('Cerca contatto').fill('Maria');await click('Prepara nota e scegli il contatto');assert.equal(await p.locator('input[name=draft]').count(),0);assert.equal(requests,0);console.log('PASS agenda, exclusions, contact, note, zero requests')
}finally{await b.close()}
})()
