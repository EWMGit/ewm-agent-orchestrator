import {useEffect, useRef, useState} from 'react';
import {Button} from '../ui';

export function VoiceRecorder({disabled,submit}:{disabled:boolean;submit:(audio:Blob)=>void}) {
  const recorder=useRef<MediaRecorder|null>(null);
  const mounted=useRef(false);
  const [phase,setPhase]=useState<'idle'|'waiting'|'recording'>('idle');
  const [issue,setIssue]=useState('');
  const [preview,setPreview]=useState<Blob>();
  const [url,setUrl]=useState('');
  const [seconds,setSeconds]=useState(0);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{
      mounted.current=false;
      const r=recorder.current;
      if(r && r.state!=='inactive')r.stop();
      r?.stream.getTracks().forEach(t=>t.stop());
    };
  },[]);
  useEffect(()=>{
    if(!preview){setUrl('');return;}
    const source=URL.createObjectURL(preview);
    setUrl(source);
    return ()=>URL.revokeObjectURL(source);
  },[preview]);
  useEffect(()=>{
    if(phase!=='recording')return;
    const start=Date.now();
    const clock=setInterval(()=>setSeconds(Math.floor((Date.now()-start)/1000)),500);
    const stop=setTimeout(()=>{
      if(recorder.current?.state==='recording')recorder.current.stop();
    },115000);
    return ()=>{clearInterval(clock);clearTimeout(stop);};
  },[phase]);
  const supported=!!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder!=='undefined';

  async function begin(){
    setPhase('waiting');setIssue('');setSeconds(0);
    let stream:MediaStream|undefined;
    try {
      stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if(!mounted.current){stream.getTracks().forEach(t=>t.stop());return;}
      const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
      const r=new MediaRecorder(stream,{...(type?{mimeType:type}:{}),audioBitsPerSecond:48000});
      recorder.current=r;
      const chunks:Blob[]=[];
      let size=0, failed=false;
      r.ondataavailable=({data})=>{
        size+=data.size;
        if(size<=1350000)chunks.push(data);
        else if(r.state==='recording')r.stop();
      };
      r.onerror=()=>{
        failed=true;
        r.stream.getTracks().forEach(t=>t.stop());
        if(mounted.current){setIssue('Registrazione interrotta. Riprova.');setPhase('idle');}
      };
      r.onstop=()=>{
        r.stream.getTracks().forEach(t=>t.stop());
        if(!mounted.current || recorder.current!==r || failed)return;
        recorder.current=null;
        setPhase('idle');
        if(!size||size>1350000){setIssue('Registrazione vuota o troppo grande. Riprova con un vocale più breve.');return;}
        setPreview(new Blob(chunks,{type:r.mimeType || chunks[0]?.type}));
      };
      r.start();
      setPhase('recording');
    }catch{
      stream?.getTracks().forEach(t=>t.stop());
      if(mounted.current){setIssue('Microfono non disponibile. Controlla il permesso o carica un file.');setPhase('idle');}
    }
  }
  return <div className="space-y-2">
    {phase==='idle'&&!preview&&<input aria-label="Carica un vocale" type="file" accept="audio/*,.opus,.ogg,.m4a,.webm" disabled={disabled}
      onChange={event=>{
        const file=event.target.files?.[0];
        event.target.value='';
        if(file)submit(file);
      }}/>}
    {!supported?null:phase==='recording'?
      <Button onClick={()=>{if(recorder.current?.state==='recording')recorder.current.stop();}}>
        Ferma registrazione · {seconds} s
      </Button>:preview?
      <div className="space-y-2">
        {url&&<audio controls className="w-full" src={url}/>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={disabled} onClick={()=>submit(preview)}>Trascrivi sul server</Button>
          <Button variant="gray" disabled={disabled} onClick={()=>setPreview(undefined)}>Elimina registrazione</Button>
        </div>
      </div>:
      <Button disabled={disabled||phase==='waiting'} onClick={begin}>
        {phase==='waiting'?'Attendo il microfono…':'Registra vocale'}
      </Button>}
    {issue&&<p role="alert">{issue}</p>}
  </div>;
}
