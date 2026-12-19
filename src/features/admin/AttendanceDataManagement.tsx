import { useEffect, useState } from "react";
import { AlertTriangle, CalendarDays, Clock3, Database, History, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { Notice, button, card, field, outline } from "@/components/workforce/primitives";
import { monthKey, todayKey, labelDate, labelTime } from "@/components/workforce/primitives";

type PeriodMode = "day" | "month" | "range";
function completedDayKey() {
  const date=new Date(todayKey()+"T12:00:00Z");
  date.setUTCDate(date.getUTCDate()-1);
  return date.toISOString().slice(0,10);
}
type Preview = {
  startDate:string; endDate:string; calendarDays:number; attendanceDays:number;
  attendanceEvents:number; employeesAffected:number; currentDate:string;
};
type Deletion = {
  id:string; actor_name:string; start_date:string; end_date:string;
  attendance_days_deleted:number; attendance_events_deleted:number; reason:string; deleted_at:string;
};

function selectedRange(mode:PeriodMode,day:string,month:string,start:string,end:string) {
  if (mode==="day") return {startDate:day,endDate:day};
  if (mode==="month") {
    const [year,monthNumber]=month.split("-").map(Number);
    const last=new Date(Date.UTC(year,monthNumber,0)).getUTCDate();
    const lastOfMonth=month+"-"+String(last).padStart(2,"0");
    const endDate=month===monthKey()?completedDayKey():lastOfMonth;
    return {startDate:month+"-01",endDate};
  }
  return {startDate:start,endDate:end};
}

export function AttendanceDataManagement({onNotice}:{onNotice:(message:string)=>void}) {
  const [mode,setMode]=useState<PeriodMode>("month");
  const [day,setDay]=useState(completedDayKey());
  const [month,setMonth]=useState(monthKey());
  const [start,setStart]=useState(completedDayKey());
  const [end,setEnd]=useState(completedDayKey());
  const [preview,setPreview]=useState<Preview|null>(null);
  const [reason,setReason]=useState("");
  const [confirmation,setConfirmation]=useState("");
  const [history,setHistory]=useState<Deletion[]>([]);
  const [loading,setLoading]=useState(false);
  const [deleting,setDeleting]=useState(false);
  const [error,setError]=useState("");

  const loadHistory=async()=>{
    try { const result=await api<{deletions:Deletion[]}>("admin/attendance-data/history"); setHistory(result.deletions||[]); }
    catch(e){setError(e instanceof Error?e.message:"Deletion history could not be loaded.");}
  };
  useEffect(()=>{void loadHistory();},[]);

  const previewSelected=async()=>{
    setLoading(true);setError("");setPreview(null);
    try {
      const range=selectedRange(mode,day,month,start,end);
      const qs=new URLSearchParams(range);
      const result=await api<Preview>("admin/attendance-data/preview?"+qs.toString());
      setPreview(result);
    } catch(e){setError(e instanceof Error?e.message:"Attendance data could not be previewed.");}
    finally{setLoading(false);}
  };

  const deleteSelected=async()=>{
    if(!preview)return;
    if(confirmation!=="DELETE ATTENDANCE"){setError("Type DELETE ATTENDANCE exactly to continue.");return;}
    if(reason.trim().length<12){setError("Enter a reason of at least 12 characters.");return;}
    const ok=window.confirm(
      "Permanently delete "+preview.attendanceDays+" daily attendance rows and "+
      preview.attendanceEvents+" attendance events from "+preview.startDate+" to "+preview.endDate+"? This cannot be undone."
    );
    if(!ok)return;
    setDeleting(true);setError("");
    try {
      const result=await api<{attendanceDaysDeleted:number;attendanceEventsDeleted:number}>(
        "admin/attendance-data",
        {method:"DELETE",body:jsonBody({startDate:preview.startDate,endDate:preview.endDate,reason:reason.trim(),confirmation})}
      );
      setPreview(null);setReason("");setConfirmation("");
      await loadHistory();
      onNotice("Deleted "+result.attendanceDaysDeleted+" daily records and "+result.attendanceEventsDeleted+" attendance events. The audit history was retained.");
    } catch(e){setError(e instanceof Error?e.message:"Attendance data could not be deleted.");}
    finally{setDeleting(false);}
  };

  return <div className="space-y-5">
    <section className={card}>
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-rose-50 text-rose-700"><Database size={21}/></span>
        <div>
          <h2 className="font-bold text-slate-900">Attendance cleanup</h2>
          <p className="mt-1 text-sm leading-6 text-slate-500">Remove selected completed attendance dates.</p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        {([{value:"day",label:"Day-wise",Icon:Clock3},{value:"month",label:"Month-wise",Icon:CalendarDays},{value:"range",label:"Custom range",Icon:History}] as const).map(item=>
          <button key={item.value} type="button" onClick={()=>{setMode(item.value);setPreview(null);setError("");}} className={"inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-sm font-semibold "+(mode===item.value?"border-blue-700 bg-blue-700 text-white":"border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}>
            <item.Icon size={15}/>{item.label}
          </button>
        )}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
        {mode==="day"&&<label className="text-xs font-semibold text-slate-600">Attendance date<input className={field+" mt-1"} type="date" value={day} max={completedDayKey()} onChange={e=>{setDay(e.target.value);setPreview(null);}}/></label>}
        {mode==="month"&&<label className="text-xs font-semibold text-slate-600">Attendance month<input className={field+" mt-1"} type="month" value={month} max={monthKey()} onChange={e=>{setMonth(e.target.value);setPreview(null);}}/></label>}
        {mode==="range"&&<>
          <label className="text-xs font-semibold text-slate-600">Start date<input className={field+" mt-1"} type="date" value={start} max={completedDayKey()} onChange={e=>{setStart(e.target.value);setPreview(null);}}/></label>
          <label className="text-xs font-semibold text-slate-600">End date<input className={field+" mt-1"} type="date" value={end} max={completedDayKey()} onChange={e=>{setEnd(e.target.value);setPreview(null);}}/></label>
        </>}
        <button className={button+" self-end"} type="button" onClick={previewSelected} disabled={loading}>
          {loading?"Checking…":"Preview records"}
        </button>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-400">Only completed dates before today can be deleted. The current business day is protected to prevent removal while attendance is still being recorded. Custom ranges are limited to 366 days.</p>
      {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}
    </section>

    {preview&&<section className={card}>
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 flex-none text-amber-600" size={20}/>
        <div><h3 className="font-bold text-slate-900">Deletion preview</h3><p className="mt-1 text-sm text-slate-500">{labelDate(preview.startDate)} – {labelDate(preview.endDate)} · {preview.calendarDays} calendar day(s)</p></div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Daily attendance rows</p><p className="mt-1 text-2xl font-extrabold">{preview.attendanceDays}</p></div>
        <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Attendance events</p><p className="mt-1 text-2xl font-extrabold">{preview.attendanceEvents}</p></div>
        <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Employees affected</p><p className="mt-1 text-2xl font-extrabold">{preview.employeesAffected}</p></div>
      </div>
      <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
        This removes attendance-day and attendance-event rows from the live D1 database. Cloudflare Time Travel snapshots may still restore recent data. Employee profiles, photos, supporting documents, face templates, leave requests, holidays and audit history are not removed. Linked legacy R2 evidence files are not deleted by this action.
      </div>
      <div className="mt-5 grid gap-3">
        <label className="text-xs font-semibold text-slate-600">Reason for deletion (required for audit)<textarea className={field+" mt-1 min-h-24"} value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} placeholder="Example: Duplicate test attendance records from the training period."/></label>
        <label className="text-xs font-semibold text-slate-600">Type DELETE ATTENDANCE to confirm<input className={field+" mt-1"} value={confirmation} onChange={e=>setConfirmation(e.target.value)} placeholder="DELETE ATTENDANCE" autoComplete="off"/></label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs leading-5 text-slate-400">The deletion is permanently recorded against the signed-in administrator.</p>
          <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-rose-700 px-4 text-sm font-bold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50" onClick={deleteSelected} disabled={deleting||(!preview.attendanceDays&&!preview.attendanceEvents)||confirmation!=="DELETE ATTENDANCE"||reason.trim().length<12}>
            <Trash2 size={16}/>{deleting?"Deleting…":"Delete selected attendance"}
          </button>
        </div>
      </div>
    </section>}

    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 className="font-bold text-slate-900">Deletion audit history</h3><p className="mt-1 text-xs text-slate-500">Deletion records are retained for accountability.</p></div><button type="button" className={outline} onClick={loadHistory}><RefreshCw size={14}/> Refresh</button></div>
      <div className="mt-4 space-y-3 md:hidden">
        {history.map(item=><article key={item.id} className="rounded-xl border border-slate-200 p-3 text-xs">
          <p className="font-bold text-slate-900">{labelDate(item.start_date)} – {labelDate(item.end_date)}</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div><p className="text-slate-400">Daily rows</p><p className="mt-1 font-semibold text-slate-800">{item.attendance_days_deleted}</p></div>
            <div><p className="text-slate-400">Events</p><p className="mt-1 font-semibold text-slate-800">{item.attendance_events_deleted}</p></div>
            <div className="min-w-0"><p className="text-slate-400">Administrator</p><p className="mt-1 break-words font-semibold text-slate-800">{item.actor_name}</p></div>
            <div><p className="text-slate-400">Deleted at</p><p className="mt-1 font-semibold text-slate-800">{labelDate(item.deleted_at.slice(0,10))} {labelTime(item.deleted_at)}</p></div>
          </div>
          <p className="mt-3 border-t border-slate-100 pt-3 leading-5 text-slate-600"><span className="font-semibold">Reason:</span> {item.reason}</p>
        </article>)}
        {!history.length&&<p className="py-8 text-center text-sm text-slate-400">No attendance-data deletion records.</p>}
      </div>
      <div className="mt-4 hidden overflow-x-auto md:block">
        <table className="data-table"><thead><tr><th>Period</th><th>Daily rows</th><th>Events</th><th>Administrator</th><th>Deleted at</th><th>Reason</th></tr></thead>
          <tbody>{history.map(item=><tr key={item.id}><td>{labelDate(item.start_date)} – {labelDate(item.end_date)}</td><td>{item.attendance_days_deleted}</td><td>{item.attendance_events_deleted}</td><td>{item.actor_name}</td><td>{labelDate(item.deleted_at.slice(0,10))} {labelTime(item.deleted_at)}</td><td>{item.reason}</td></tr>)}</tbody>
        </table>
        {!history.length&&<p className="py-8 text-center text-sm text-slate-400">No attendance-data deletion records.</p>}
      </div>
      </div>
    </section>
    <section className="flex gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">
      <ShieldCheck className="mt-0.5 flex-none" size={19}/>
      <p>Server-side authorization is enforced. Non-admin users cannot preview, inspect or delete attendance data through these endpoints.</p>
    </section>
  </div>;
}
