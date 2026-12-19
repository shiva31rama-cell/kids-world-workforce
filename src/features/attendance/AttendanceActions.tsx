import { useEffect, useRef, useState } from "react";
import { Camera, MapPin } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { captureFrame, openFrontCamera, stopCamera } from "@/lib/camera";
import { captureLocation } from "@/lib/location";
import { Notice, field, button, outline, card, StatusPill } from "@/components/workforce/primitives";
import type { Row } from "@/types/workforce";

export function CameraPunch({current,onDone}:{current:any;onDone:()=>void}) {
  const video=useRef<HTMLVideoElement>(null),stream=useRef<MediaStream|null>(null),[cameraOpen,setCameraOpen]=useState(false),[photo,setPhoto]=useState<Blob|null>(null),[photoUrl,setPhotoUrl]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  useEffect(()=>{if(cameraOpen&&stream.current&&video.current)video.current.srcObject=stream.current;},[cameraOpen]);
  useEffect(()=>()=>{stopCamera(stream.current);if(photoUrl)URL.revokeObjectURL(photoUrl);},[photoUrl]);
  const start=async()=>{setError("");try{const s=await openFrontCamera();stream.current=s;setCameraOpen(true);setPhoto(null);if(photoUrl){URL.revokeObjectURL(photoUrl);setPhotoUrl("");}}catch(e){setError(e instanceof Error?e.message:"Camera access failed.");}};
  const take=async()=>{try{if(!video.current)throw new Error("Camera preview is unavailable.");const blob=await captureFrame(video.current);setPhoto(blob);setPhotoUrl(URL.createObjectURL(blob));stopCamera(stream.current);stream.current=null;setCameraOpen(false);}catch(e){setError(e instanceof Error?e.message:"Photo capture failed.");}};
  const mark=async(kind:"check-in"|"check-out")=>{setError("");setMessage("");if(!photo){setError("Capture a fresh attendance selfie first.");return;}setBusy(true);try{
    const fix=await captureLocation();const form=new FormData();form.append("purpose","attendance");form.append("file",photo,"attendance-selfie.jpg");const uploaded=await api<any>("files",{method:"POST",body:form});
    const result=await api<any>("attendance/"+kind,{method:"POST",body:jsonBody({...fix,evidenceKey:uploaded.key})});
    setMessage((kind==="check-in"?"Check-in":"Check-out")+" recorded at "+new Date(result.timestamp).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})+". Location verified within shop boundary.");
    setPhoto(null);if(photoUrl){URL.revokeObjectURL(photoUrl);setPhotoUrl("");}onDone();
  }catch(e){setError(e instanceof Error?e.message:"Attendance could not be recorded.");}finally{setBusy(false);}};
  const checkedIn=Boolean(current?.check_in_at),checkedOut=Boolean(current?.check_out_at);
  return <div className={card}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Attendance action</p><h3 className="mt-1 text-lg font-bold text-slate-900">{checkedOut?"Shift completed":checkedIn?"You are checked in":"Start your shift"}</h3><p className="mt-1 text-sm text-slate-500">A current selfie and accurate device location are required for each punch.</p></div><StatusPill value={checkedOut?"Checked out":checkedIn?(current.state==="late"?"Late":"Present"):"Not checked in"}/></div>
    <div className="mt-5 grid gap-4 lg:grid-cols-[1.05fr_.95fr]">
      <div className="overflow-hidden rounded-2xl bg-slate-950">
        {cameraOpen?<video ref={video} autoPlay muted playsInline className="aspect-[4/3] w-full object-cover"/>:photoUrl?<img src={photoUrl} alt="Captured attendance selfie" className="aspect-[4/3] w-full object-contain"/>:<div className="grid aspect-[4/3] place-items-center p-6 text-center text-slate-300"><div><Camera size={38} className="mx-auto mb-3 text-slate-500"/><p className="font-semibold">Camera not active</p><p className="mt-1 text-xs text-slate-500">Open the front camera and capture a current selfie.</p></div></div>}
      </div>
      <div className="flex flex-col justify-center gap-3">
        <div className="rounded-xl bg-slate-50 p-4"><div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><MapPin size={17} className="text-blue-700"/> GPS geofence verification</div><p className="mt-1 text-xs leading-5 text-slate-500">Your device location, reported accuracy and distance from the configured shop are checked by the server.</p></div>
        {!cameraOpen&&!photo&&<button className={outline+" w-full"} onClick={start}><Camera size={17}/> Open front camera</button>}
        {cameraOpen&&<button className={button+" w-full"} onClick={take}><Camera size={17}/> Capture selfie</button>}
        {photo&&<><button className={outline+" w-full"} onClick={start}>Retake photo</button><button className={button+" w-full"} onClick={()=>mark(checkedIn?"check-out":"check-in")} disabled={busy||checkedOut}>{busy?"Verifying location and saving…":checkedIn?"Check out securely":"Check in securely"}</button></>}
        <p className="text-xs leading-5 text-slate-400">This release stores a selfie as attendance evidence. Automated facial identity matching and liveness detection are not enabled; the application does not claim that the selfie proves identity.</p>
      </div>
    </div>
    {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}{message&&<div className="mt-4"><Notice tone="success" message={message}/></div>}
  </div>;
}

export function EmployeeRequestForm({onDone}:{onDone:()=>void}) {
  const [file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const submit=async(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();setBusy(true);setError("");setMessage("");try{
    const f=new FormData(e.currentTarget);let evidenceKey:string|undefined;
    if(file){const upload=new FormData();upload.append("purpose","request-evidence");upload.append("file",file);const result=await api<any>("files",{method:"POST",body:upload});evidenceKey=result.key;}
    await api("requests",{method:"POST",body:jsonBody({requestType:f.get("requestType"),startDate:f.get("startDate"),endDate:f.get("endDate"),reason:f.get("reason"),description:f.get("description"),evidenceKey})});
    e.currentTarget.reset();setFile(null);setMessage("Your request has been submitted to the administrator.");onDone();
  }catch(err){setError(err instanceof Error?err.message:"Request could not be submitted.");}finally{setBusy(false);}};
  return <div className={card}><h3 className="text-lg font-bold">Submit a leave or absence request</h3><p className="mt-1 text-sm text-slate-500">Use this form for time away from work. You can submit from any location; the workplace GPS rule does not apply.</p><div className="mt-3 grid gap-3 sm:grid-cols-2"><div className="rounded-xl bg-blue-50 p-3 text-xs leading-5 text-blue-900"><strong>Planned leave:</strong> Request future time off. The administrator approves or rejects it. Approved leave is shown separately from attendance.</div><div className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900"><strong>Absence explanation:</strong> Explain dates you already missed. If approved, those days are marked “Excused absence”, not “Present”. They do not count as attended days in the current wage estimate.</div></div>
    <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-semibold">Request type<select name="requestType" className={field+" mt-2"}><option value="leave">Planned leave</option><option value="absence">Absence explanation</option></select></label>
      <label className="text-sm font-semibold">Reason<input name="reason" className={field+" mt-2"} required minLength={3} maxLength={100} placeholder="Personal, medical, family…"/></label>
      <label className="text-sm font-semibold">Start date<input name="startDate" type="date" className={field+" mt-2"} required/></label>
      <label className="text-sm font-semibold">End date<input name="endDate" type="date" className={field+" mt-2"} required/></label>
      <label className="text-sm font-semibold sm:col-span-2">Additional details<textarea name="description" className={field+" mt-2 min-h-24"} maxLength={1000} placeholder="Add information for the administrator."/></label>
      <label className="text-sm font-semibold sm:col-span-2">Optional supporting photograph<input type="file" accept="image/jpeg,image/png,image/webp" className={field+" mt-2"} onChange={e=>setFile(e.target.files?.[0]||null)}/><span className="mt-1 block text-xs font-normal text-slate-400">JPEG, PNG or WebP, maximum 4 MB. Stored privately.</span></label>
      <div className="sm:col-span-2"><button className={button} disabled={busy}>{busy?"Submitting…":"Submit request"}</button></div>
    </form>
    {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}{message&&<div className="mt-4"><Notice tone="success" message={message}/></div>}
  </div>;
}
