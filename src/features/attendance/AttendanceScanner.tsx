import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Clock3, MapPin, QrCode, ScanFace, ShieldCheck, UserRoundCheck } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { captureLocation } from "@/lib/location";
import { captureLiveFaceDescriptor } from "@/lib/face-recognition";
import { Notice, button, card, field, outline } from "@/components/workforce/primitives";

type JsQRFunction = (data:Uint8ClampedArray,width:number,height:number,options?:{inversionAttempts?:string})=>{data:string}|null;
declare global { interface Window { jsQR?: JsQRFunction } }
let jsQrLoadPromise:Promise<JsQRFunction>|null=null;
function loadJsQR():Promise<JsQRFunction>{
  if(window.jsQR)return Promise.resolve(window.jsQR);
  if(jsQrLoadPromise)return jsQrLoadPromise;
  jsQrLoadPromise=new Promise<JsQRFunction>((resolve,reject)=>{
    const script=document.createElement("script");
    script.src="https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js";
    script.async=true;
    script.onload=()=>window.jsQR?resolve(window.jsQR):reject(new Error("QR decoder loaded but its API was unavailable."));
    script.onerror=()=>reject(new Error("Could not load the QR decoder. Check the internet connection or use manual QR entry."));
    document.head.appendChild(script);
  }).catch(error=>{jsQrLoadPromise=null;throw error;});
  return jsQrLoadPromise;
}

type ScanEvent = "check_in" | "check_out";
type ScanMethod = "face" | "qr";
type EmployeeMatch = { id:string; employeeCode:string; fullName:string; designation:string };
type Candidate = { employee:EmployeeMatch; similarity:number; margin:number; confirmationToken:string; expiresAt:string };
type ScanResult = { event:ScanEvent; attendanceId?:string; eventId?:string; date:string; timestamp:string; state?:string; distanceMeters:number; employee:EmployeeMatch };

export function AttendanceScanner({onDone}:{onDone:()=>void}) {
  const video=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);
  const frame=useRef<number|null>(null);
  const qrBusy=useRef(false);
  const [method,setMethod]=useState<ScanMethod>("face");
  const [cameraFacing,setCameraFacing]=useState<"user"|"environment">("user");
  const [locationStatus,setLocationStatus]=useState("");
  const [mode,setMode]=useState<ScanEvent>("check_in");
  const [open,setOpen]=useState(false);
  const [capturedFrame,setCapturedFrame]=useState<Blob|null>(null);
  const [capturedPreviewUrl,setCapturedPreviewUrl]=useState("");
  const [manual,setManual]=useState("");
  useEffect(()=>{
    if(!capturedFrame){setCapturedPreviewUrl("");return;}
    const url=URL.createObjectURL(capturedFrame);
    setCapturedPreviewUrl(url);
    return()=>URL.revokeObjectURL(url);
  },[capturedFrame]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [candidate,setCandidate]=useState<Candidate|null>(null);
  const [result,setResult]=useState<ScanResult|null>(null);
  const [faceProgress,setFaceProgress]=useState(0);
  const [faceProgressMessage,setFaceProgressMessage]=useState("Position one face inside the circle.");
  const [candidateDetectedAt,setCandidateDetectedAt]=useState("");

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

  useEffect(()=>{
    if(!open||method!=="qr")return;
    let cancelled=false;
    let detector:any=null;
    let decoder:JsQRFunction|null=null;
    let lastScanAt=0;
    const canvas=document.createElement("canvas");
    const context=canvas.getContext("2d",{willReadFrequently:true});
    const prepare=async()=>{
      try{
        const NativeDetector=(window as any).BarcodeDetector;
        if(NativeDetector){
          try{detector=new NativeDetector({formats:["qr_code"]});}catch{detector=null;}
        }
        if(!detector)decoder=await loadJsQR();
        if(cancelled)return;
        const scan=async()=>{
          if(cancelled||!video.current||!stream.current)return;
          const current=video.current;
          const now=performance.now();
          if(current.readyState>=2&&!qrBusy.current&&!busy&&now-lastScanAt>=140){
            lastScanAt=now;qrBusy.current=true;
            try{
              let value:string|undefined;
              if(detector){
                const codes=await detector.detect(current);
                value=codes?.[0]?.rawValue;
              }else if(decoder&&context&&current.videoWidth>0&&current.videoHeight>0){
                const scale=Math.min(1,960/current.videoWidth);
                const width=Math.max(1,Math.round(current.videoWidth*scale));
                const height=Math.max(1,Math.round(current.videoHeight*scale));
                canvas.width=width;canvas.height=height;
                context.drawImage(current,0,0,width,height);
                const pixels=context.getImageData(0,0,width,height);
                value=decoder(pixels.data,width,height,{inversionAttempts:"attemptBoth"})?.data;
              }
              if(value){
                if(!value.startsWith("KW1:")){setError("A QR code was detected, but it is not a Kids World employee badge.");}
                else{await submitQr(value);return;}
              }
            }catch(error){
              if(detector){
                try{
                  decoder=await loadJsQR();
                  detector=null;
                }catch(fallbackError){
                  setError(fallbackError instanceof Error?fallbackError.message:"The native QR scanner failed and the fallback decoder could not load. Use manual QR entry.");
                }
              }else if(error instanceof Error&&error.message.includes("NotAllowed")){
                setError("Camera permission is unavailable. Allow camera access and retry.");
              }
            }finally{qrBusy.current=false;}
          }
          if(!cancelled)frame.current=requestAnimationFrame(scan);
        };
        frame.current=requestAnimationFrame(scan);
      }catch(error){
        setError(error instanceof Error?error.message:"QR camera scanning is unavailable. Use the manual QR entry below.");
      }
    };
    void prepare();
    return()=>{cancelled=true;if(frame.current!==null)cancelAnimationFrame(frame.current);frame.current=null;};
  },[open,method,busy]);

  useEffect(()=>{
    if(open&&video.current&&stream.current){
      video.current.srcObject=stream.current;
      void video.current.play().catch(()=>setError("The camera preview could not start."));
    }
  },[open,method]);

  const start=async(facing:"user"|"environment"=cameraFacing)=>{
    setError("");setCandidate(null);setResult(null);setCapturedFrame(null);setFaceProgress(0);setFaceProgressMessage("Position one face inside the circle.");
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error("Camera access is not available in this browser.");
      const media=await navigator.mediaDevices.getUserMedia({
        video:{facingMode:{ideal:facing},width:{ideal:1920},height:{ideal:1080}},
        audio:false
      });
      stream.current=media;
      const track=media.getVideoTracks()[0];
      const actualFacing=track?.getSettings().facingMode;
      setCameraFacing(actualFacing==="environment"?"environment":actualFacing==="user"?"user":facing);
      setOpen(true);
      if(!actualFacing&&facing==="environment")setError("Your browser opened an available camera, but did not confirm it is the rear camera. Check the preview before scanning.");
    }catch(e){setError(e instanceof Error?e.message:"Camera permission was denied.");}
  };

  const switchCamera=async()=>{
    const next:"user"|"environment"=cameraFacing==="user"?"environment":"user";
    stop();
    setCapturedFrame(null);
    await start(next);
  };

  const captureFaceFrame=()=>{
    const currentVideo=video.current;
    if(!currentVideo||currentVideo.readyState<2||!currentVideo.videoWidth||!currentVideo.videoHeight){
      setError("The camera is not ready yet. Wait for the preview and try again.");
      return;
    }
    const canvas=document.createElement("canvas");
    canvas.width=currentVideo.videoWidth;
    canvas.height=currentVideo.videoHeight;
    const context=canvas.getContext("2d");
    if(!context){setError("The camera frame could not be captured. Try again.");return;}
    context.drawImage(currentVideo,0,0,canvas.width,canvas.height);
    canvas.toBlob(blob=>{
      if(!blob){setError("The camera image could not be captured. Try again.");return;}
      setCapturedFrame(blob);
      setError("");
      stop();
    },"image/jpeg",0.92);
  };

  const matchFace=async()=>{
    if(!video.current||!open||busy)return;
    setBusy(true);setError("");setCandidate(null);setResult(null);setFaceProgress(0);
    try{
      const descriptor=await captureLiveFaceDescriptor(video.current,(message,percent)=>{
        setFaceProgressMessage(message);
        setFaceProgress(percent);
      });
      stop();
      setLocationStatus("Loading workplace GPS rules…");
      const rules=await api<any>("settings");
      const fix=await captureLocation(Number(rules.maxAccuracyMeters)||35,(accuracy)=>setLocationStatus(`Finding a precise GPS fix… current best ±${accuracy} m; required ±${Number(rules.maxAccuracyMeters)||35} m or better.`));
      setLocationStatus("");
      const response=await api<any>("operator/face-match",{method:"POST",body:jsonBody({...fix,descriptor,eventType:mode})});
      if(!response.matched){
        const score=typeof response.topSimilarity==="number"?` Closest reference score: ${(response.topSimilarity*100).toFixed(0)}%; separation from the next match: ${((response.margin||0)*100).toFixed(0)}%.`:"";
        throw new Error((response.reason||"No confident employee match was found.")+score+" Check the saved reference photo and face enrollment, improve lighting and framing, or use the QR fallback.");
      }
      setCandidate(response as Candidate);
      setCandidateDetectedAt(new Date().toISOString());
    }catch(e){
      setLocationStatus("");
      setError(e instanceof Error?e.message:"Live face verification could not be completed.");
    }finally{setBusy(false);}
  };

  const confirmFace=async()=>{
    if(!candidate||busy)return;
    setBusy(true);setError("");
    try{
      setLocationStatus("Loading workplace GPS rules…");
      const rules=await api<any>("settings");
      const fix=await captureLocation(Number(rules.maxAccuracyMeters)||35,(accuracy)=>setLocationStatus(`Finding a precise GPS fix… current best ±${accuracy} m; required ±${Number(rules.maxAccuracyMeters)||35} m or better.`));
      setLocationStatus("");
      const saved=await api<ScanResult>("operator/face-confirm",{method:"POST",body:jsonBody({...fix,confirmationToken:candidate.confirmationToken})});
      setResult(saved);setCandidate(null);onDone();
    }catch(e){setLocationStatus("");setError(e instanceof Error?e.message:"Attendance could not be confirmed.");}
    finally{setBusy(false);}
  };

  const submitQr=async(value:string)=>{
    if(busy)return;
    setBusy(true);setError("");setCandidate(null);setResult(null);
    try{
      if(!value.startsWith("KW1:"))throw new Error("This is not a Kids World employee QR code.");
      setLocationStatus("Loading workplace GPS rules…");
      const rules=await api<any>("settings");
      const fix=await captureLocation(Number(rules.maxAccuracyMeters)||35,(accuracy)=>setLocationStatus(`Finding a precise GPS fix… current best ±${accuracy} m; required ±${Number(rules.maxAccuracyMeters)||35} m or better.`));
      setLocationStatus("");
      const saved=await api<ScanResult>("operator/scan",{method:"POST",body:jsonBody({...fix,qrValue:value,eventType:mode})});
      setResult(saved);setManual("");stop();onDone();
    }catch(e){setLocationStatus("");setError(e instanceof Error?e.message:"QR attendance could not be recorded.");}
    finally{setBusy(false);}
  };

  const changeMethod=(next:ScanMethod)=>{
    stop();setMethod(next);setCameraFacing(next==="qr"?"environment":"user");setCandidate(null);setResult(null);setError("");setLocationStatus("");setManual("");setFaceProgress(0);setFaceProgressMessage("Position one face inside the circle.");
  };

  return <div className="space-y-5">
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-blue-700">Admin attendance desk</p>
          <h2 className="mt-1 text-xl font-extrabold text-slate-900">Central attendance scanner</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">The signed-in Admin records attendance for employees. Employees cannot mark their own attendance. There is one workspace and one configured workplace geofence.</p>
        </div>
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-700"><ScanFace size={22}/></span>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button className={mode==="check_in"?button:outline} type="button" onClick={()=>{setMode("check_in");setError("");setCandidate(null);setResult(null);}}>
          <CheckCircle2 size={16}/> Morning check-in
        </button>
        <button className={mode==="check_out"?button:outline} type="button" onClick={()=>{setMode("check_out");setError("");setCandidate(null);setResult(null);}}>
          <Clock3 size={16}/> Afternoon check-out
        </button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={method==="face"?button:outline} onClick={()=>changeMethod("face")}><ScanFace size={16}/> Face match</button>
        <button type="button" className={method==="qr"?button:outline} onClick={()=>changeMethod("qr")}><QrCode size={16}/> QR fallback</button>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1.25fr_.75fr]">
        <div className="overflow-hidden rounded-2xl bg-slate-950">
          {open
            ? <div className="relative">
                <video ref={video} autoPlay muted playsInline className="mx-auto h-[min(76vh,820px)] min-h-[360px] w-full object-contain"/>
                {method==="face"&&<div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <div className="h-64 w-64 rounded-full p-[6px] shadow-[0_0_0_999px_rgba(2,6,23,0.10)]" style={{background:`conic-gradient(#22c55e ${faceProgress}%, rgba(148,163,184,0.72) 0)`}}>
                    <div className="h-full w-full rounded-full border-[5px] border-slate-950/70"/>
                  </div>
                </div>}
              </div>
            : <div className="grid min-h-[300px] place-items-center p-6 text-center text-slate-300">
                <div>{method==="face"?<ScanFace size={42} className="mx-auto mb-3 text-slate-500"/>:<Camera size={42} className="mx-auto mb-3 text-slate-500"/>}<p className="font-semibold">{method==="face"?"Live face camera is off":"QR camera is off"}</p><p className="mt-1 text-xs text-slate-500">{method==="face"?"Open the front camera and complete the live blink check.":"Use the rear camera to scan one employee QR badge at a time."}</p></div>
              </div>}
        </div>
        <div className="flex flex-col justify-center gap-3">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
            <div><p className="text-sm font-semibold text-slate-800">Camera</p><p className="text-xs text-slate-500">{cameraFacing==="user"?"Front camera":"Back camera"}</p></div>
            <button type="button" className={outline} onClick={switchCamera} disabled={busy}>
              <Camera size={15}/> Switch to {cameraFacing==="user"?"back":"front"} camera
            </button>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><MapPin size={16}/> Single workplace geofence</div>
            <p className="mt-1 text-xs leading-5 text-slate-500">The Admin device location, reported accuracy and distance are checked by the server when matching and confirming attendance.</p>
          </div>
          {open&&method==="face"&&<div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3">
            <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold text-emerald-950">Live face check</p><span className="text-xs font-bold text-emerald-800">{faceProgress}%</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-emerald-100"><div className="h-full rounded-full bg-emerald-600 transition-all duration-300" style={{width:`${faceProgress}%`}}/></div>
            <p className="mt-2 text-xs leading-5 text-emerald-900">{faceProgressMessage}</p>
          </div>}
          {!open
            ? <button type="button" className={button+" w-full"} onClick={()=>start(method==="face"?"user":"environment")}><Camera size={16}/> Open {method==="face"?"live face camera":"QR scanner"}</button>
            : method==="face"
              ? <><button type="button" className={button+" w-full"} onClick={matchFace} disabled={busy}>{busy?"Verifying live face…":"Start live blink verification"}</button><p className="text-xs leading-5 text-slate-500">Keep one face centred, look at the camera and blink slowly when prompted. The green ring shows progress.</p></>
              : <><button type="button" className={outline+" w-full"} onClick={stop}>Stop QR camera</button><p className="text-xs text-slate-500">The camera scans for an employee QR code automatically.</p></>}
          {method==="qr"&&<label className="text-xs font-semibold text-slate-600">Manual QR fallback
            <input className={field+" mt-1"} value={manual} onChange={e=>setManual(e.target.value)} placeholder="KW1:..."/>
          </label>}
          {method==="qr"&&<button type="button" className={outline+" w-full"} disabled={busy||!manual.trim()} onClick={()=>submitQr(manual.trim())}>{busy?"Saving…":"Submit QR value"}</button>}
          {method==="face"&&<p className="text-xs leading-5 text-slate-400">The camera runs a live blink challenge and compares a numerical descriptor from the live frame. Camera images are not uploaded as attendance evidence. Browser-side liveness checks are experimental and must be combined with Admin visual confirmation.</p>}
        </div>
      </div>

      {candidate&&<div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <div className="flex items-center gap-2 font-bold text-emerald-950"><UserRoundCheck size={18}/> Face check passed — confirm this employee</div>
        <p className="mt-2 text-base font-bold text-slate-900">{candidate.employee.fullName}</p>
        <p className="mt-1 text-sm text-slate-600">{candidate.employee.employeeCode} · {candidate.employee.designation}</p>
        <p className="mt-2 text-xs text-slate-600">Descriptor similarity: {(candidate.similarity*100).toFixed(0)}%. Live blink and prototype anti-spoof checks passed; these are not proof of identity.</p>
        <p className="mt-1 text-xs text-slate-600">Match checked: {new Date(candidateDetectedAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={button} onClick={confirmFace} disabled={busy}>{busy?"Saving attendance…":mode==="check_in"?"Confirm morning check-in":"Confirm afternoon check-out"}</button>
          <button type="button" className={outline} onClick={()=>{setCandidate(null);setCapturedFrame(null);setError("");void start();}}>Reject and retake</button>
        </div>
        <p className="mt-2 text-xs text-slate-500">This one-use match confirmation expires at {new Date(candidate.expiresAt).toLocaleTimeString("en-IN",{timeZone:"Asia/Kolkata",hour:"2-digit",minute:"2-digit",second:"2-digit"})}.</p>
      </div>}

      {result&&<div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <div className="flex items-center gap-2 font-bold text-emerald-900"><CheckCircle2 size={18}/> Attendance recorded</div>
        <p className="mt-2 text-sm font-semibold text-slate-800">{result.employee.fullName} · {result.employee.employeeCode}</p>
        <p className="mt-1 text-xs text-slate-600">{result.event==="check_in"?"Morning check-in":"Afternoon check-out"} · {new Date(result.timestamp).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}</p>
        <p className="mt-1 text-xs text-slate-600">{result.attendanceId&&<>Attendance ID: {result.attendanceId}</>} {result.eventId&&<>· Event ID: {result.eventId}</>}</p>
        <p className="mt-1 text-xs text-slate-600">{result.distanceMeters} m from configured workplace.</p>
      </div>}
      {locationStatus&&<div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">{locationStatus}</div>}
      {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}
    </section>

    <section className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
      <ShieldCheck className="mt-0.5 flex-none" size={19}/>
      <p>Face matching now requires one centred face, a live blink challenge, and Human's prototype anti-spoof/liveness scores before comparing the descriptor. These browser-side checks can still be bypassed and are not security-grade proof of identity or liveness. The Admin must visually verify the person and confirm every record. Keep QR fallback available.</p>
    </section>
  </div>;
}
