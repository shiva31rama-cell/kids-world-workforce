import { useState } from "react";
import { api, jsonBody } from "@/lib/api";
import { Notice, field, button, card } from "@/components/workforce/primitives";

export function EmployeeRequestForm({onDone}:{onDone:()=>void}) {
  const [file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const submit=async(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();setBusy(true);setError("");setMessage("");try{
    const f=new FormData(e.currentTarget);let evidenceKey:string|undefined;
    if(file){const upload=new FormData();upload.append("purpose","request-evidence");upload.append("file",file);const result=await api<any>("files",{method:"POST",body:upload});evidenceKey=result.key;}
    await api("requests",{method:"POST",body:jsonBody({requestType:f.get("requestType"),startDate:f.get("startDate"),endDate:f.get("endDate"),reason:f.get("reason"),description:f.get("description"),evidenceKey})});
    e.currentTarget.reset();setFile(null);setMessage("Your request has been submitted to the administrator.");onDone();
  }catch(err){setError(err instanceof Error?err.message:"Request could not be submitted.");}finally{setBusy(false);}};
  return <div className={card}><h3 className="text-lg font-bold">New request</h3><p className="mt-1 text-sm text-slate-500">Request planned leave or explain a missed day.</p>
    <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-semibold">Request type<select name="requestType" className={field+" mt-2"}><option value="leave">Planned leave</option><option value="absence">Absence explanation</option></select></label>
      <label className="text-sm font-semibold">Reason<input name="reason" className={field+" mt-2"} required minLength={3} maxLength={100} placeholder="Personal, medical, family…"/></label>
      <label className="text-sm font-semibold">Start date<input name="startDate" type="date" className={field+" mt-2"} required/></label>
      <label className="text-sm font-semibold">End date<input name="endDate" type="date" className={field+" mt-2"} required/></label>
      <label className="text-sm font-semibold sm:col-span-2">Additional details<textarea name="description" className={field+" mt-2 min-h-24"} maxLength={1000} placeholder="Add information for the administrator."/></label>
      <label className="text-sm font-semibold sm:col-span-2">Supporting image (optional)<input type="file" accept="image/jpeg,image/png,image/webp" className={field+" mt-2"} onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
      <div className="sm:col-span-2"><button className={button} disabled={busy}>{busy?"Submitting…":"Submit request"}</button></div>
    </form>
    {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}{message&&<div className="mt-4"><Notice tone="success" message={message}/></div>}
  </div>;
}


export function EmployeeWorkflowRequestForm({onDone}:{onDone:()=>void}) {
  const [kind,setKind]=useState<"attendance_correction"|"profile_change"|"general">("attendance_correction");
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const submit=async(e:React.FormEvent<HTMLFormElement>)=>{
    e.preventDefault();setBusy(true);setError("");setMessage("");
    try{
      const formElement=e.currentTarget;const form=new FormData(formElement);let evidenceKey:string|undefined;
      const file=form.get("evidence");
      if(file instanceof File&&file.size>0){
        const upload=new FormData();upload.append("purpose","request-evidence");upload.append("file",file);
        const uploaded=await api<any>("files",{method:"POST",body:upload});evidenceKey=uploaded.key;
      }
      const data:any={requestType:kind,reason:form.get("reason"),evidenceKey};
      if(kind==="attendance_correction"){
        data.workDate=form.get("workDate");data.checkInTime=form.get("checkInTime");data.checkOutTime=form.get("checkOutTime");
      }else if(kind==="profile_change"){
        data.phone=form.get("phone");data.address=form.get("address");
      }else data.description=form.get("description");
      await api("workflow-requests",{method:"POST",body:jsonBody(data)});
      formElement.reset();setMessage("Request submitted. The administrator will review it.");onDone();
    }catch(cause){setError(cause instanceof Error?cause.message:"The request could not be submitted.");}
    finally{setBusy(false);}
  };
  return <div className={card}>
    <h3 className="text-lg font-bold text-slate-900">Other workplace requests</h3>
    <p className="mt-1 text-sm leading-6 text-slate-500">Request an attendance-time correction, update your contact details, or send another request. The administrator must approve changes.</p>
    <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-semibold sm:col-span-2">What do you need?
        <select value={kind} onChange={e=>setKind(e.target.value as typeof kind)} className={field+" mt-2"}>
          <option value="attendance_correction">Correct my attendance time</option>
          <option value="profile_change">Update my phone or address</option>
          <option value="general">General workplace request</option>
        </select>
      </label>
      {kind==="attendance_correction"&&<>
        <label className="text-sm font-semibold">Work date<input type="date" name="workDate" className={field+" mt-2"} required/></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-sm font-semibold">Correct check-in<input type="time" name="checkInTime" className={field+" mt-2"}/></label>
          <label className="text-sm font-semibold">Correct check-out<input type="time" name="checkOutTime" className={field+" mt-2"}/></label>
        </div>
        <p className="text-xs leading-5 text-slate-500 sm:col-span-2">Enter only the time that needs correction. At least one time is required. The date must already have an attendance record.</p>
      </>}
      {kind==="profile_change"&&<>
        <label className="text-sm font-semibold">New phone number<input name="phone" type="tel" inputMode="tel" maxLength={30} className={field+" mt-2"} placeholder="Leave blank to keep current"/></label>
        <label className="text-sm font-semibold">New address<input name="address" maxLength={500} className={field+" mt-2"} placeholder="Leave blank to keep current"/></label>
      </>}
      {kind==="general"&&<label className="text-sm font-semibold sm:col-span-2">Request details<textarea name="description" className={field+" mt-2 min-h-24"} minLength={5} maxLength={1500} required placeholder="Explain what you need help with."/></label>}
      <label className="text-sm font-semibold sm:col-span-2">Reason for this request<textarea name="reason" className={field+" mt-2 min-h-20"} minLength={12} maxLength={500} required placeholder="Explain why this request is needed (at least 12 characters)."/></label>
      <label className="text-sm font-semibold sm:col-span-2">Supporting image (optional)<input name="evidence" type="file" accept="image/jpeg,image/png,image/webp" className={field+" mt-2"}/></label>
      <div className="sm:col-span-2"><button className={button} disabled={busy}>{busy?"Submitting…":"Submit for administrator review"}</button></div>
    </form>
    {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}
    {message&&<div className="mt-4"><Notice tone="success" message={message}/></div>}
  </div>;
}
