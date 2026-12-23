import { useState } from "react";
import { Banknote, Clock3, Plus, Wallet } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { Notice, field, button, outline, card, todayKey } from "@/components/workforce/primitives";

type PayrollAction = "overtime" | "advance" | "adjustment" | null;

export function EmployeePayrollActions({employee,onSaved}:{employee:{id:string;full_name:string;employee_code:string};onSaved:()=>void}) {
  const [action,setAction]=useState<PayrollAction>(null);
  const [workDate,setWorkDate]=useState(todayKey());
  const [minutes,setMinutes]=useState("60");
  const [hourlyRate,setHourlyRate]=useState("");
  const [amount,setAmount]=useState("");
  const [direction,setDirection]=useState<"addition"|"deduction">("addition");
  const [note,setNote]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");

  const reset=()=>{setAction(null);setError("");setMessage("");setNote("");setAmount("");setMinutes("60");setHourlyRate("");setWorkDate(todayKey());};
  const submit=async(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();setBusy(true);setError("");setMessage("");
    try{
      if(action==="overtime"){
        await api("payroll/overtime",{method:"POST",body:jsonBody({employeeId:employee.id,workDate,minutes:Number(minutes),hourlyRate:Number(hourlyRate),note})});
        setMessage("Overtime saved. It will appear in the selected employee's payroll report.");
      }else if(action==="advance"){
        await api("payroll/advance",{method:"POST",body:jsonBody({employeeId:employee.id,paidOn:workDate,amount:Number(amount),note})});
        setMessage("Advance saved. It will appear as an advance deduction in the payroll report.");
      }else if(action==="adjustment"){
        await api("payroll/adjustment",{method:"POST",body:jsonBody({employeeId:employee.id,adjustmentDate:workDate,direction,amount:Number(amount),reason:note})});
        setMessage("Payroll adjustment saved.");
      }
      setNote("");setAmount("");setHourlyRate("");setMinutes("60");
      onSaved();
    }catch(cause){setError(cause instanceof Error?cause.message:"Payroll entry could not be saved.");}
    finally{setBusy(false);}
  };

  return <section className={card+" border-blue-100 bg-blue-50/40"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-bold text-slate-900">Employee payroll actions</h3><p className="mt-1 text-xs text-slate-500">{employee.full_name} · {employee.employee_code}</p></div>
      <span className="rounded-full bg-blue-100 px-3 py-1 text-[11px] font-bold text-blue-800">Admin only</span>
    </div>
    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
      <button type="button" className={outline+" justify-center border-violet-200 bg-violet-50 text-violet-800"} onClick={()=>{setAction(action==="overtime"?null:"overtime");setError("");setMessage("");}}><Clock3 size={16}/> Add OT</button>
      <button type="button" className={outline+" justify-center border-emerald-200 bg-emerald-50 text-emerald-800"} onClick={()=>{setAction(action==="advance"?null:"advance");setError("");setMessage("");}}><Wallet size={16}/> Record advance</button>
      <button type="button" className={outline+" justify-center border-amber-200 bg-amber-50 text-amber-800"} onClick={()=>{setAction(action==="adjustment"?null:"adjustment");setError("");setMessage("");}}><Banknote size={16}/> Adjustment</button>
    </div>
    {error&&<div className="mt-3"><Notice tone="error" message={error}/></div>}
    {message&&<div className="mt-3"><Notice tone="success" message={message}/></div>}
    {action&&<form className="mt-4 rounded-xl border border-slate-200 bg-white p-3" onSubmit={submit}>
      <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-bold text-slate-900">{action==="overtime"?"Record overtime":action==="advance"?"Record employee advance":"Payroll addition / deduction"}</h4><button type="button" className="text-xs font-bold text-slate-500" onClick={reset}>Close</button></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-slate-600">{action==="overtime"?"Overtime date":action==="advance"?"Advance paid date":"Adjustment date"}<input type="date" className={field+" mt-1"} value={workDate} onChange={e=>setWorkDate(e.target.value)} required/></label>
        {action==="overtime"?<>
          <label className="text-xs font-semibold text-slate-600">Overtime minutes<input type="number" min="1" max="720" className={field+" mt-1"} value={minutes} onChange={e=>setMinutes(e.target.value)} required/></label>
          <label className="text-xs font-semibold text-slate-600">Hourly rate (₹)<input type="number" min="0" max="10000000" step="0.01" className={field+" mt-1"} value={hourlyRate} onChange={e=>setHourlyRate(e.target.value)} required/></label>
        </>:<>
          {action==="adjustment"&&<label className="text-xs font-semibold text-slate-600">Direction<select className={field+" mt-1"} value={direction} onChange={e=>setDirection(e.target.value as "addition"|"deduction")}><option value="addition">Add to pay</option><option value="deduction">Deduct from pay</option></select></label>}
          <label className="text-xs font-semibold text-slate-600">Amount (₹)<input type="number" min="0.01" max="10000000" step="0.01" className={field+" mt-1"} value={amount} onChange={e=>setAmount(e.target.value)} required/></label>
        </>}
        <label className="text-xs font-semibold text-slate-600 sm:col-span-2">{action==="adjustment"?"Reason":"Note (optional)"}<textarea className={field+" mt-1 min-h-16"} value={note} onChange={e=>setNote(e.target.value)} maxLength={240} placeholder={action==="overtime"?"Extra hours / reason":action==="advance"?"Advance details":"Reason for adjustment"} required={action==="adjustment"}/></label>
      </div>
      <div className="mt-3 flex justify-end"><button className={button} disabled={busy}>{busy?"Saving…":<><Plus size={15}/> Save payroll entry</>}</button></div>
    </form>}
  </section>;
}
