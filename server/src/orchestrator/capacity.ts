import {readFile, statfs} from 'node:fs/promises';
import os from 'node:os';
import {getConfig} from '../config.js';
import {ollamaClient} from '../llm/ollamaClient.js';

const mib=1024**2;
type Capacity = {ramMiB:number; diskMiB:number; logical:number; loaded:boolean};
export function canRunVoice(c:Capacity) {
  // 3 GiB cap plus 2 GiB available to the system. Keep a margin for image layers.
  return c.loaded && c.ramMiB>=5120 && c.diskMiB>=12288 && c.logical>=4;
}
export async function inspectCapacity() {
  const [mem,disk,state]=await Promise.all([
    readFile('/proc/meminfo','utf8').catch(()=>''),statfs('/').catch(()=>null),ollamaClient.healthCheck()
  ]);
  const cpu=os.cpus();
  const ramMiB=Math.floor(Number(mem.match(/^MemAvailable:\s+(\d+) kB/m)?.[1]??0)/1024);
  const diskMiB=disk?Math.floor(disk.bavail*disk.bsize/mib):0;
  const config=getConfig();
  const model=config.COMMERCIAL_REVIEW_MODEL || config.DEFAULT_MODEL;
  const loaded=state.running.some(x=>x.name===model||x.name===model+':latest');
  const metrics={ramMiB,diskMiB,logical:cpu.length,loaded};
  return {...metrics,cpu:cpu[0]?.model,model,context:config.COMMERCIAL_CONTEXT,
    installed:state.models.map(x=>({name:x.name,mib:Math.ceil(x.size/mib),quantization:x.details?.quantization_level})),
    running:state.running.map(x=>({name:x.name,mib:Math.ceil(x.size/mib),vramMiB:Math.ceil(x.size_vram/mib)})),
    voiceCapacity:canRunVoice(metrics),checked:new Date().toISOString()};
}
let snapshot:Awaited<ReturnType<typeof inspectCapacity>>|undefined;
export function getCapacity(){return snapshot;}
export function startCapacityChecks(){
  const update=async()=>{try{snapshot=await inspectCapacity();}catch{snapshot=undefined;}};
  void update();
  setInterval(update,60000).unref();
}
