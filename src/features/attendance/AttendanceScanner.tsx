import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, MapPin, QrCode, ShieldCheck, XCircle } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { captureLocation } from "@/lib/location";
import { Notice, button, card, field, outline } from "@/components/workforce/primitives";

type ScanEvent = "check_in" | "check_out";
type ScanResult = {
  employee:{employeeCode:string;fullName:string;designation:string};
  event:string;
  timestamp:string;
  state?:string;
  distanceMeters:number;
};

export function AttendanceScanner({onDone}:{onDone:()=>void}) {
  const video=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);
  const frame=useRef<number|null>(null);
  const busyFrame=useRef(false);
  const handled=useRef(false);
  const [mode,setMode]=useState<ScanEvent>("check_in");
  const [open,setOpen]=useState(false);
  const [manual,setManual]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [result,setResult]=useState<ScanResult|null>(null);

  const stop=()=>{
    if(frame.current!==null)cancelAnimationFrame(frame.current);
    frame.current=null;
    stream.current?.getTracks().forEach(track=>track.stop());
    stream.current=null;
    setOpen(false);
  };

  useEffect(()=>()=> {
    if(frame.current!==null)cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach(track=>track.stop());
  },[]);

  const submit=async(qrValue:string)=>{
    if(busy||handled.current)return;
    handled.current=true;
    setBusy(true);setError("");setResult(null);
    try{
      if(!qrValue.startsWith("KW1:"))throw new Error("This is not a Kids World employee QR code.");
      const fix=await captureLocation();
      const response=await api<ScanResult>("operator/scan",{
        method:"POST",
        body:jsonBody({...fix,qrValue,eventType:mode})
      });
      setResult(response);setManual("");stop();onDone();
    }catch(e){
      handled.current=false;
      setError(e instanceof Error?e.message:"Attendance scan failed.");
    }finally{setBusy(false);}
  };

  const start=async()=>{
    setError("");setResult(null);handled.current=false;
    const Detector=(window as any).BarcodeDetector;
    if(!navigator.mediaDevices?.getUserMedia){
      setError("Camera access is not available in this browser. Use the manual QR-value fallback.");
      return;
    }
    if(!Detector){
      setError("This browser does not support native QR scanning. Use a supported Chromium browser or the manual QR-value fallback.");
      return;
    }
    try{
      const media=await navigator.mediaDevices.getUserMedia({
        video:{facingMode:{ideal:"environment"}},
        audio:false
      });
      stream.current=media;
      setOpen(true);
      const detector=new Detector({formats:["qr_code"]});
      const scan=async()=>{
        if(!video.current||!stream.current||handled.current)return;
        if(video.current.readyState>=2&&!busyFrame.current){
          busyFrame.current=true;
          try{
            const codes=await detector.detect(video.current);
            const value=codes?.[0]?.rawValue;
            if(value){await submit(value);if(handled.current)return;}
          }catch{/* Continue scanning while the camera is active. */}
          finally{busyFrame.current=false;}
        }
        frame.current=requestAnimationFrame(scan);
      };
      window.setTimeout(()=>{
        if(video.current&&stream.current){
          video.current.srcObject=media;
          void video.current.play().catch(()=>{});
          frame.current=requestAnimationFrame(scan);
        }
      },150);
    }catch(e){
      setError(e instanceof Error?e.message:"Camera permission was denied.");
    }
  };

  return <div className="space-y-5">
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-blue-700">Central attendance desk</p>
          <h2 className="mt-1 text-xl font-extrabold text-slate-900">Employee scanner</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">
            One authorized operator records attendance for employees. Employees retain their own login to view personal attendance history; they cannot mark their own attendance.
          </p>
        </div>
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-700"><QrCode size={22}/></span>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button className={mode==="check_in"?button:outline} type="button" onClick={()=>{setMode("check_in");setError("");setResult(null);}}>
          <CheckCircle2 size={16}/> Morning check-in
        </button>
        <button className={mode==="check_out"?button:outline} type="button" onClick={()=>{setMode("check_out");setError("");setResult(null);}}>
          <XCircle size={16}/> Evening check-out
        </button>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
        <div className="overflow-hidden rounded-2xl bg-slate-950">
          {open
            ? <video ref={video} autoPlay muted playsInline className="aspect-video w-full object-cover"/>
            : <div className="grid aspect-video place-items-center p-6 text-center text-slate-300">
                <div><Camera size={42} className="mx-auto mb-3 text-slate-500"/><p className="font-semibold">QR camera is off</p><p className="mt-1 text-xs text-slate-500">Use the rear camera to scan one employee QR badge at a time.</p></div>
              </div>}
        </div>
        <div className="flex flex-col justify-center gap-3">
          <div className="rounded-xl bg-slate-50 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><MapPin size={16}/> Workplace geofence</div>
            <p className="mt-1 text-xs leading-5 text-slate-500">The operator device must be within the owner-configured shop boundary. Location is checked by the server when the scan is submitted.</p>
          </div>
          {!open
            ? <button type="button" className={button+" w-full"} onClick={start}><Camera size={16}/> Open QR scanner</button>
            : <button type="button" className={outline+" w-full"} onClick={stop}>Stop camera</button>}
          <label className="text-xs font-semibold text-slate-600">Manual QR fallback
            <input className={field+" mt-1"} value={manual} onChange={e=>setManual(e.target.value)} placeholder="KW1:..."/>
          </label>
          <button type="button" className={outline+" w-full"} disabled={busy||!manual.trim()} onClick={()=>submit(manual.trim())}>
            {busy?"Verifying and saving…":"Submit QR value"}
          </button>
          <p className="text-xs leading-5 text-slate-400">QR identification is not face recognition and a static badge can be copied. The operator must visually confirm the person. Use the business-approved fallback if identity is uncertain.</p>
        </div>
      </div>

      {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}
      {result&&<div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <div className="flex items-center gap-2 font-bold text-emerald-900"><CheckCircle2 size={18}/> Attendance recorded</div>
        <p className="mt-2 text-sm font-semibold text-slate-800">{result.employee.fullName} · {result.employee.employeeCode}</p>
        <p className="mt-1 text-xs text-slate-600">{mode==="check_in"?"Checked in":"Checked out"} at {new Date(result.timestamp).toLocaleTimeString("en-IN",{timeZone:"Asia/Kolkata",hour:"2-digit",minute:"2-digit"})} · {result.distanceMeters} m from shop location.</p>
      </div>}
    </section>

    <section className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
      <ShieldCheck className="mt-0.5 flex-none" size={19}/>
      <p>The first centralized identification method is QR-based. Automated facial identification and liveness/presentation-attack detection are not enabled yet.</p>
    </section>
  </div>;
}
