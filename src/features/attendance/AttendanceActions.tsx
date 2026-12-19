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
