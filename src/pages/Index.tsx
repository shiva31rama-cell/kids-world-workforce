import { useEffect, useState } from "react";
import {
  Activity, ArrowDownToLine, CalendarDays, Check, CheckCircle2, Clock3, Database, ScanLine,
  FileBarChart, LayoutDashboard, LogOut, MapPin, Menu, Plus, Search, Settings,
  ShieldCheck, Trash2, UserRound, Users, X, XCircle
} from "lucide-react";
import * as XLSX from "xlsx";
import { api, jsonBody } from "@/lib/api";
import { extractFaceDescriptor } from "@/lib/face-recognition";
import { Gate, ChangePassword } from "@/features/auth/AuthScreens";
import { EmployeeRequestForm } from "@/features/attendance/AttendanceActions";
import { SettingsPanel } from "@/features/settings/SettingsPanel";
import { AttendanceDataManagement } from "@/features/admin/AttendanceDataManagement";
import { AttendanceScanner } from "@/features/attendance/AttendanceScanner";
import { EmployeeQrDialog } from "@/features/employees/EmployeeQrDialog";
import { Brand, Notice, StatusPill, card, button, outline, field, todayKey, monthKey, labelDate, labelTime } from "@/components/workforce/primitives";
import type { User, Row } from "@/types/workforce";

export default function Index() {
  const [user,setUser]=useState<User|null>(null),[setup,setSetup]=useState<any>(null),[booting,setBooting]=useState(true),[backendError,setBackendError]=useState("");
  const [page,setPage]=useState("Overview"),[mobileOpen,setMobileOpen]=useState(false),[payload,setPayload]=useState<any>(null),[loading,setLoading]=useState(false),[pageError,setPageError]=useState(""),[notice,setNotice]=useState("");
  const [date,setDate]=useState(todayKey()),[month,setMonth]=useState(monthKey()),[reload,setReload]=useState(0);
  const [employeeSearch,setEmployeeSearch]=useState(""),[employeeModal,setEmployeeModal]=useState(false),[editing,setEditing]=useState<Row|null>(null),[saving,setSaving]=useState(false),[formError,setFormError]=useState("");
  const [employeeForm,setEmployeeForm]=useState({employeeCode:"",fullName:"",email:"",phone:"",designation:"Store Associate",joinedOn:todayKey(),dailyWage:"0",initialPassword:""});
  const [profileFile,setProfileFile]=useState<File|null>(null),[profilePreviewUrl,setProfilePreviewUrl]=useState(""),[documentFile,setDocumentFile]=useState<File|null>(null),[faceConsentConfirmed,setFaceConsentConfirmed]=useState(false),[qrEmployee,setQrEmployee]=useState<{fullName:string;employeeCode:string;qrValue:string}|null>(null);
  useEffect(()=>{if(!profileFile){setProfilePreviewUrl("");return;}const url=URL.createObjectURL(profileFile);setProfilePreviewUrl(url);return()=>URL.revokeObjectURL(url);},[profileFile]);
  useEffect(()=>{let active=true;(async()=>{try{const status=await api<any>("setup/status");if(!active)return;setSetup(status);try{const result=await api<any>("auth/me");if(active)setUser(result.user);setPage(result.user.role==="admin"?"Overview":"My Attendance");}catch{ /* No existing session: show sign-in. */ } }catch(e){if(active)setBackendError(e instanceof Error?e.message:"Backend could not be reached.");}finally{if(active)setBooting(false);}})();return()=>{active=false;};},[]);
  useEffect(()=>{if(!user||user.mustChangePassword)return;let active=true;setLoading(true);setPayload(null);setPageError("");
    const run=async()=>{try{
      let result:any=null;
      if(page==="Overview"&&user.role==="admin"){const [dashboard,team]=await Promise.all([api<any>("dashboard"),api<any>("employees")]);result={...dashboard,team:team.employees||[]};}
      else if(page==="Employees"||page==="Team Directory")result=await api("employees");
      else if(page==="Attendance"||page==="My Attendance")result=await api("attendance?date="+encodeURIComponent(date));
      else if(page==="Requests"||page==="My Requests")result=await api("requests");
      else if(page==="Holidays")result=await api("holidays");
      else if(page==="Settings")result=await api("settings");
      else if(page==="Trash")result=await api("trash");
      else if(page==="Reports"||page==="Monthly Report")result=await api("reports/monthly?month="+encodeURIComponent(month));
      else if(page==="Activity")result=await api("activity");
      if(active)setPayload(result);
    }catch(e){if(active)setPageError(e instanceof Error?e.message:"Unable to load this page.");}finally{if(active)setLoading(false);}};
    run();
    let timer:any=null;if(page==="Overview"&&user.role==="admin")timer=setInterval(()=>run(),45000);
    return()=>{active=false;if(timer)clearInterval(timer);};
  },[user,page,date,month,reload]);
  const refresh=()=>setReload(x=>x+1);
  const showNotice=(value:string)=>{setNotice(value);setTimeout(()=>setNotice(""),3500);};
  const login=async(email:string,password:string)=>{const result=await api<any>("auth/login",{method:"POST",body:jsonBody({email,password})});setUser(result.user);setPage(result.user.role==="admin"?"Overview":"My Attendance");};
  const bootstrap=async(value:any)=>{const result=await api<any>("setup/bootstrap",{method:"POST",body:jsonBody(value)});setUser(result.user);setPage("Overview");};
  const logout=async()=>{try{await api("auth/logout",{method:"POST",body:"{}"});}catch{}setUser(null);setPayload(null);setPage("Overview");};
  const changePassword=async(currentPassword:string,newPassword:string)=>{await api("auth/change-password",{method:"POST",body:jsonBody({currentPassword,newPassword})});setUser(u=>u?{...u,mustChangePassword:false}:u);showNotice("Password updated successfully.");};
  const startEdit=(employee?:Row)=>{setEditing(employee||null);setEmployeeForm(employee?{employeeCode:employee.employee_code,fullName:employee.full_name,email:employee.email,phone:employee.phone||"",designation:employee.designation||"Employee",joinedOn:employee.joined_on,dailyWage:String((Number(employee.daily_wage_paise||0)/100).toFixed(2)),initialPassword:""}:{employeeCode:"",fullName:"",email:"",phone:"",designation:"Store Associate",joinedOn:todayKey(),dailyWage:"0",initialPassword:""});setProfileFile(null);setDocumentFile(null);setFaceConsentConfirmed(false);setFormError("");setEmployeeModal(true);};
  const saveEmployee=async(e:React.FormEvent)=>{e.preventDefault();setSaving(true);setFormError("");try{
    if(!editing&&!profileFile)throw new Error("A clear employee profile photo is required to complete a new registration. Select or capture the photo before saving.");
    if(faceConsentConfirmed&&!profileFile)throw new Error("Select the employee's reference profile photo before enrolling or refreshing face matching.");
    // Validate the reference image in browser memory before creating/changing the employee record.
    const faceDescriptor=profileFile&&faceConsentConfirmed?await extractFaceDescriptor(profileFile):null;
    let employeeId=editing?.id;
    if(editing){await api("employees/"+editing.id,{method:"PATCH",body:jsonBody({...employeeForm})});}
    else{const created=await api<any>("employees",{method:"POST",body:jsonBody(employeeForm)});employeeId=created.employee.id;}
    try{
      if(profileFile&&employeeId){
        const form=new FormData();form.append("purpose","profile");form.append("employeeId",employeeId);form.append("file",profileFile);
        await api("files",{method:"POST",body:form});
        // A changed reference photo invalidates the previous descriptor unless it is re-enrolled now.
        if(faceDescriptor){
          await api("employees/"+employeeId+"/face-template",{method:"POST",body:jsonBody({descriptor:faceDescriptor,consentConfirmed:true})});
        }
      }
      if(documentFile&&employeeId){const form=new FormData();form.append("purpose","employee-document");form.append("employeeId",employeeId);form.append("file",documentFile);await api("files",{method:"POST",body:form});}
    }catch(uploadError){
      setEmployeeModal(false);setProfileFile(null);setDocumentFile(null);setFaceConsentConfirmed(false);
      showNotice("Employee details were saved, but a photo, face enrollment or document step failed: "+(uploadError instanceof Error?uploadError.message:"unknown upload error"));
      refresh();return;
    }
    setEmployeeModal(false);setProfileFile(null);setDocumentFile(null);setFaceConsentConfirmed(false);
    showNotice(faceDescriptor?"Employee saved and face template enrolled.":editing?"Employee details and files saved.":"Employee registered. Share the initial login password securely; it must be changed at first sign-in.");
    refresh();
  }catch(err){setFormError(err instanceof Error?err.message:"Employee could not be saved.");}finally{setSaving(false);}};
  const enrollFace=async(employee:Row)=>{
    if(!employee.profile_image_key){setPageError("Upload a clear employee profile photo before face enrollment.");return;}
    const consent=window.confirm("Has this employee been clearly informed and freely agreed to face-based attendance matching? Continue only after recording that consent. The reference descriptor will be encrypted; the source photo remains private.");
    if(!consent)return;
    try{
      const response=await fetch("/api/files?key="+encodeURIComponent(employee.profile_image_key),{credentials:"same-origin"});
      if(!response.ok)throw new Error("Could not load the saved reference photo (HTTP "+response.status+").");
      const descriptor=await extractFaceDescriptor(await response.blob());
      await api("employees/"+employee.id+"/face-template",{method:"POST",body:jsonBody({descriptor,consentConfirmed:true})});
      showNotice("Face reference enrolled successfully. Test with a fresh live camera frame; Admin confirmation is still required.");
      refresh();
    }catch(e){setPageError(e instanceof Error?e.message:"Face enrollment failed.");}
  };
  const restoreEmployee=async(id:string)=>{
    try{await api("employees/"+id+"/restore",{method:"POST",body:"{}"});showNotice("Employee restored. Re-enrol their face reference and generate a new QR badge before using those methods.");refresh();}
    catch(e){setPageError(e instanceof Error?e.message:"Could not restore employee.");}
  };
  const restoreHoliday=async(id:string)=>{
    try{await api("holidays/"+id+"/restore",{method:"POST",body:"{}"});showNotice("Holiday restored.");refresh();}
    catch(e){setPageError(e instanceof Error?e.message:"Could not restore holiday.");}
  };
  const deactivate=async(id:string)=>{if(!window.confirm("Move this employee to Trash? Their login and QR credential will be disabled. Historical attendance and audit records will be retained."))return;try{await api("employees/"+id,{method:"DELETE"});showNotice("Employee moved to Trash. You can restore them from the Trash page.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Unable to move employee to Trash.");}};
  if(booting)return <div className="grid min-h-screen place-items-center bg-slate-50 text-sm font-semibold text-slate-500">Connecting to Kids World secure workspace…</div>;
  if(!user)return <Gate setup={setup} backendError={backendError} onLogin={login} onBootstrap={bootstrap}/>;
  if(user.mustChangePassword)return <ChangePassword onSave={changePassword} onLogout={logout}/>;

  const admin=user.role==="admin";
  const navigation=admin?[
    ["Overview",LayoutDashboard],["Employees",Users],["Team Directory",Users],["Scanner",ScanLine],["Attendance",Clock3],["Requests",CalendarDays],["Holidays",CalendarDays],["Reports",FileBarChart],["Settings",Settings],["Trash",Trash2],["Data Management",Database],["Activity",Activity]
  ] as const:[
    ...(user.canOperateAttendance?[["Scanner",ScanLine] as const]:[]),
    ["My Attendance",Clock3],["My Requests",CalendarDays],["Monthly Report",FileBarChart],["My Profile",UserRound]
  ] as const;
  const heading=page==="Overview"?"Business overview":page==="Employees"?"Employee management":page==="Team Directory"?"Team directory":page==="Attendance"?"Attendance records":page==="Scanner"?"Central attendance scanner":page==="My Attendance"?"My attendance":page==="Requests"?"Leave and absence requests":page==="My Requests"?"My requests":page==="Holidays"?"Holiday calendar":page==="Reports"?"Monthly attendance report":page==="Monthly Report"?"My attendance history":page==="Settings"?"Business settings":page==="Trash"?"Trash and restore":page==="Data Management"?"Data management":"Activity log";

  const exportReport=()=>{const rows=payload?.reports||[];if(!rows.length){showNotice("There are no report rows to export.");return;}const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Monthly attendance");XLSX.writeFile(wb,"kids-world-attendance-"+month+".xlsx");};
  const exportDaily=()=>{const rows=(payload?.attendance||[]).map((r:Row)=>({Employee:r.full_name,EmployeeID:r.employee_code,Date:date,Status:r.status,CheckIn:r.check_in_at||"",CheckOut:r.check_out_at||"",Latitude:r.check_in_latitude??"",Longitude:r.check_in_longitude??"",GPSAccuracy:r.check_in_accuracy??""}));const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Daily attendance");XLSX.writeFile(wb,"kids-world-daily-"+date+".xlsx");};

  return <div className="min-h-screen bg-slate-50 text-slate-800">
    {mobileOpen&&<button aria-label="Close navigation" className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden" onClick={()=>setMobileOpen(false)}/>}
    <aside className={"kw-sidebar fixed inset-y-0 left-0 z-40 flex w-[264px] flex-col border-r border-slate-200 bg-white px-5 py-6 transition-transform lg:translate-x-0 "+(mobileOpen?"translate-x-0":"-translate-x-full")}>
      <Brand/>
      <div className="mt-8 rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold uppercase tracking-wider text-blue-800"><span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-500"/> LIVE WORKSPACE <span className="ml-1 font-medium normal-case tracking-normal text-blue-600">· {admin?"OWNER":"EMPLOYEE"}</span></div>
      <div className="mt-7 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">Workspace</div>
      <nav className="mt-3 grid gap-1">
        {navigation.map(([name,Icon])=><button key={name} onClick={()=>{setPage(name);setMobileOpen(false);}} className={"flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold transition "+(page===name?"bg-blue-700 text-white shadow-md shadow-blue-900/15":"text-slate-600 hover:bg-slate-100 hover:text-slate-900")}><Icon size={18}/>{name}</button>)}
      </nav>
      <div className="mt-auto rounded-2xl bg-slate-50 p-4"><div className="flex items-center gap-2 text-sm font-bold text-slate-800"><ShieldCheck size={17} className="text-emerald-600"/> Protected workspace</div><p className="mt-2 text-xs leading-5 text-slate-500">Personal attendance records are visible only to the employee and authorized administrators.</p></div>
      <button onClick={logout} className="mt-4 flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold text-slate-500 hover:bg-rose-50 hover:text-rose-700"><LogOut size={18}/> Sign out</button>
    </aside>
    <main className="min-h-screen lg:pl-[264px]">
      <header className="sticky top-0 z-20 flex h-[68px] sm:h-[74px] items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-7">
        <div className="flex items-center gap-3"><button className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={()=>setMobileOpen(true)}><Menu size={21}/></button><div><p className="text-xs font-semibold text-slate-400">KIDS WORLD / WORKFORCE</p><h1 className="mt-0.5 text-lg font-extrabold tracking-tight text-slate-900">{heading}</h1></div></div>
        <div className="flex items-center gap-3"><div className="hidden text-right sm:block"><p className="text-sm font-bold text-slate-800">{user.fullName}</p><p className="text-xs capitalize text-slate-400">{user.role}{user.employeeCode?" · "+user.employeeCode:""}</p></div><div className="grid h-10 w-10 place-items-center rounded-full bg-blue-100 text-sm font-extrabold text-blue-800">{user.fullName.split(" ").map(x=>x[0]).slice(0,2).join("")}</div></div>
      </header>
      <div className="mx-auto max-w-[1540px] min-w-0 p-3 sm:p-6 xl:p-8">
        {notice&&<div className="mb-5"><Notice tone="success" message={notice}/></div>}
        {pageError&&<div className="mb-5"><Notice tone="error" message={pageError}/></div>}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm text-slate-500">{admin?"Monitor your store team and attendance activity.":"Check in, submit requests and review your own records."}</p></div><div className="flex items-center gap-2">{admin&&page==="Overview"&&<button className={button} onClick={()=>setPage("Employees")}><Plus size={15}/> Add employee</button>}<span className="hidden rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 sm:inline-flex"><span className="mr-2 mt-1 h-1.5 w-1.5 rounded-full bg-emerald-500"/> Live mode</span><button className={outline} onClick={refresh}><Activity size={15}/> Refresh</button></div></div>
        {loading&&!payload?<div className={card+" py-16 text-center text-sm text-slate-500"}>Loading secure records…</div>:null}
        {!loading&&page==="Overview"&&admin&&payload&&<section>
          {!payload.configured&&<div className="mb-5"><Notice tone="error" message="Shop location is not configured. Open Settings and enter the real shop latitude, longitude and geofence radius before employees can check in."/></div>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[
              ["Active employees",payload.metrics.totalEmployees,Users,"blue"],
              ["Present today",payload.metrics.present,CheckCircle2,"green"],
              ["On leave",payload.metrics.onLeave,CalendarDays,"amber"],
              ["Not checked in",payload.metrics.notCheckedIn,Clock3,"slate"],
              ["Pending requests",payload.metrics.pendingRequests,FileBarChart,"violet"],
            ].map(([name,value,Icon,color]:any)=><div key={name} className={card}><div className="flex items-center justify-between"><p className="text-xs font-semibold text-slate-500">{name}</p><span className={"grid h-9 w-9 place-items-center rounded-xl "+(color==="green"?"bg-emerald-50 text-emerald-700":color==="amber"?"bg-amber-50 text-amber-700":color==="violet"?"bg-violet-50 text-violet-700":color==="slate"?"bg-slate-100 text-slate-700":"bg-blue-50 text-blue-700")}><Icon size={18}/></span></div><p className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900">{value}</p><p className="mt-1 text-[11px] text-slate-400">{payload.date===todayKey()?"Today · Asia/Kolkata":"Selected business day"}</p></div>)}
          </div>
          <p className="mt-3 text-xs leading-5 text-slate-500">Active employees counts registered, active accounts. “Present today” counts only employees with a successfully saved check-in. Registering an employee or uploading a photo does not mark attendance; use the central Scanner to record it.</p>

          {!!payload.team?.length&&<div className={card+" mt-5"}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="font-bold text-slate-900">Our registered team</h2><p className="mt-1 text-xs text-slate-500">{payload.team.filter((e:Row)=>e.status==="active").length} active employee profiles · Photos and employee IDs</p></div>
              <button className={outline} onClick={()=>setPage("Team Directory")}>Open team directory <span aria-hidden="true">→</span></button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {payload.team.filter((e:Row)=>e.status==="active").slice(0,6).map((e:Row)=><article key={e.id} className="flex min-w-0 items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                {e.profile_image_key?<img src={"/api/files?key="+encodeURIComponent(e.profile_image_key)} alt={e.full_name+" profile"} loading="lazy" className="h-16 w-16 flex-none rounded-xl bg-white object-cover"/>:<div className="grid h-16 w-16 flex-none place-items-center rounded-xl bg-blue-100 text-lg font-extrabold text-blue-800">{String(e.full_name||"?").split(" ").map((x:string)=>x[0]).slice(0,2).join("")}</div>}
                <div className="min-w-0"><p className="truncate font-bold text-slate-900">{e.full_name}</p><p className="mt-0.5 text-xs font-semibold text-blue-700">{e.employee_code}</p><p className="mt-1 truncate text-xs text-slate-500">{e.designation||"Employee"}</p></div>
              </article>)}
            </div>
          </div>}
          <div className="mt-5 grid gap-5 xl:grid-cols-2">
            <div className={card}>
              <div className="flex items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Waiting to check in</h2><p className="mt-1 text-xs text-slate-500">Employees remain here until a check-in is successfully recorded.</p></div><span className="rounded-full bg-amber-50 px-3 py-1 text-sm font-bold text-amber-800">{payload.attendance.filter((r:Row)=>r.status==="Not checked in").length}</span></div>
              <div className="mt-4 divide-y divide-slate-100">
                {payload.attendance.filter((r:Row)=>r.status==="Not checked in").map((r:Row)=><div key={r.employee_id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{r.full_name}</p><p className="mt-1 text-xs text-slate-400">{r.employee_code} · {r.designation}</p></div><StatusPill value="Not checked in"/></div>)}
                {!payload.attendance.length&&<p className="py-8 text-center text-sm text-slate-400">No active employees have been registered.</p>}
                {payload.attendance.length>0&&!payload.attendance.some((r:Row)=>r.status==="Not checked in")&&<p className="py-6 text-center text-sm text-emerald-700">Everyone eligible has checked in, is on leave, or is covered by a holiday.</p>}
              </div>
            </div>
            <div className={card}>
              <div className="flex items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Present today</h2><p className="mt-1 text-xs text-slate-500">Includes employees who have already checked out.</p></div><span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800">{payload.attendance.filter((r:Row)=>Boolean(r.check_in_at)).length}</span></div>
              <div className="mt-4 divide-y divide-slate-100">
                {payload.attendance.filter((r:Row)=>Boolean(r.check_in_at)).map((r:Row)=><div key={r.employee_id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{r.full_name}</p><p className="mt-1 text-xs text-slate-400">{r.employee_code} · In {labelTime(r.check_in_at)} · Out {labelTime(r.check_out_at)}</p></div><StatusPill value={r.status}/></div>)}
                {!payload.attendance.some((r:Row)=>Boolean(r.check_in_at))&&<p className="py-6 text-center text-sm text-slate-400">No successful check-ins recorded yet.</p>}
              </div>
              {payload.attendance.some((r:Row)=>!r.check_in_at&&(r.status==="On leave"||r.status==="Holiday"))&&<div className="mt-4 border-t border-slate-100 pt-3"><p className="text-xs font-semibold text-slate-500">Not expected to check in today</p><div className="mt-2 flex flex-wrap gap-2">{payload.attendance.filter((r:Row)=>!r.check_in_at&&(r.status==="On leave"||r.status==="Holiday")).map((r:Row)=><span key={r.employee_id} className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">{r.full_name} · {r.status}</span>)}</div></div>}
            </div>
            <div className={card+" xl:col-span-2"}><h2 className="font-bold text-slate-900">Recent activity</h2><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{(payload.activity||[]).map((a:Row)=><div key={a.id} className="flex gap-3"><span className="mt-1 grid h-7 w-7 flex-none place-items-center rounded-full bg-blue-50 text-blue-700"><Activity size={14}/></span><div className="min-w-0"><p className="text-sm font-semibold text-slate-700">{a.action}</p><p className="mt-0.5 text-xs text-slate-400">{a.actor_name} · {labelTime(a.created_at)}</p></div></div>)}{!payload.activity?.length&&<p className="text-sm text-slate-400">Activity will appear here.</p>}</div></div>
            <div className="flex justify-end xl:col-span-2"><button className={outline} onClick={()=>setPage("Attendance")}>View full attendance records →</button></div>
          </div>
        </section>}

        {page==="Team Directory"&&admin&&payload&&<section className="space-y-5">
          <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Registered workforce</h2><p className="mt-1 text-xs text-slate-500">A visual directory of employee profiles. Use Employee Management to create, edit or move accounts to Trash.</p></div><div className="rounded-xl bg-blue-50 px-4 py-2 text-sm font-bold text-blue-800">{(payload.employees||[]).filter((e:Row)=>e.status==="active").length} active</div></div>
            <div className="mt-5 max-w-sm"><label className="relative block"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="kw-search-input" value={employeeSearch} onChange={e=>setEmployeeSearch(e.target.value)} placeholder="Find by name, employee ID or email" aria-label="Search team directory"/></label></div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {(payload.employees||[]).filter((e:Row)=>e.status==="active"&&[e.full_name,e.employee_code,e.email,e.designation,e.phone].some(v=>String(v||"").toLowerCase().includes(employeeSearch.toLowerCase()))).map((e:Row)=><article key={e.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center gap-4 bg-slate-50 p-4">
                  {e.profile_image_key?<img src={"/api/files?key="+encodeURIComponent(e.profile_image_key)} alt={e.full_name+" profile photo"} loading="lazy" className="h-20 w-20 flex-none rounded-2xl border border-white bg-white object-cover shadow-sm"/>:<div className="grid h-20 w-20 flex-none place-items-center rounded-2xl bg-blue-100 text-xl font-extrabold text-blue-800">{String(e.full_name||"?").split(" ").map((x:string)=>x[0]).slice(0,2).join("")}</div>}
                  <div className="min-w-0"><p className="truncate text-base font-extrabold text-slate-900">{e.full_name}</p><p className="mt-1 inline-flex rounded-lg bg-blue-100 px-2 py-1 text-xs font-bold text-blue-800">{e.employee_code}</p><p className="mt-2 truncate text-xs font-semibold text-slate-600">{e.designation||"Employee"}</p></div>
                </div>
                <div className="space-y-2 p-4 text-xs text-slate-600">
                  <p className="truncate"><span className="font-semibold text-slate-800">Email:</span> {e.email}</p>
                  <p><span className="font-semibold text-slate-800">Phone:</span> {e.phone||"Not provided"}</p>
                  <p><span className="font-semibold text-slate-800">Joined:</span> {e.joined_on?labelDate(e.joined_on):"Not recorded"}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1"><StatusPill value={e.status}/>{e.face_enrolled?<span className="rounded-full bg-emerald-50 px-2 py-1 font-semibold text-emerald-700">Face enrolled</span>:<span className="rounded-full bg-slate-100 px-2 py-1 font-semibold text-slate-500">Face not enrolled</span>}{e.profile_image_key?<span className="rounded-full bg-blue-50 px-2 py-1 font-semibold text-blue-700">Photo saved</span>:<span className="rounded-full bg-amber-50 px-2 py-1 font-semibold text-amber-700">Photo missing</span>}</div>
                  <button className="mt-2 text-xs font-bold text-blue-700 hover:text-blue-900" onClick={()=>startEdit(e)}>Edit employee details →</button>
                </div>
              </article>)}
            </div>
            {!(payload.employees||[]).some((e:Row)=>e.status==="active"&&[e.full_name,e.employee_code,e.email,e.designation,e.phone].some(v=>String(v||"").toLowerCase().includes(employeeSearch.toLowerCase())))&&<div className="py-12 text-center"><Users className="mx-auto text-slate-300" size={32}/><p className="mt-3 text-sm font-semibold text-slate-700">{employeeSearch?"No team members match that search.":"No employees registered yet."}</p><p className="mt-1 text-xs text-slate-500">Register employees in Employee Management and their profiles will appear here.</p><button className={button+" mt-4"} onClick={()=>setPage("Employees")}>Open employee management</button></div>}
          </div>
        </section>}
        {page==="Employees"&&admin&&payload&&<section className="space-y-5">
          <div className={card}><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Employee accounts</h2><p className="mt-1 text-xs text-slate-500">Each employee receives a personal login to view their own attendance. Attendance is recorded centrally by an authorized operator.</p></div><button className={button} onClick={()=>startEdit()}><Plus size={16}/> Add employee</button></div>
            <div className="mb-4 mt-5 max-w-sm"><label className="relative block"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="kw-search-input" value={employeeSearch} onChange={e=>setEmployeeSearch(e.target.value)} placeholder="Search name, ID or email" aria-label="Search employees"/></label></div><div className="mt-4 overflow-x-auto"><table className="data-table"><thead><tr><th>Employee</th><th>Contact</th><th>Designation</th><th>Wage / day</th><th>Files</th><th>Face template</th><th>State</th><th>Actions</th></tr></thead><tbody>{(payload.employees||[]).filter((e:Row)=>[e.full_name,e.employee_code,e.email,e.designation].some(v=>String(v||"").toLowerCase().includes(employeeSearch.toLowerCase()))).map((e:Row)=><tr key={e.id}><td><div className="font-semibold">{e.full_name}</div><div className="text-xs text-slate-400">{e.employee_code}</div></td><td>{e.email}<div className="text-xs text-slate-400">{e.phone||"No phone"}</div></td><td>{e.designation}</td><td className="whitespace-nowrap font-semibold">{Number(e.daily_wage_paise||0)>0?"₹"+(Number(e.daily_wage_paise)/100).toFixed(2):<span className="text-amber-700">Not set</span>}</td><td><div className="text-xs">{e.profile_image_key?"Profile photo saved":"No profile photo"}</div><div className="text-xs text-slate-400">{e.document_count||0} document(s)</div></td><td>{e.face_enrolled?<span className="kw-status kw-status-good">Enrolled</span>:<span className="text-xs text-slate-400">Not enrolled</span>}</td><td><StatusPill value={e.status}/></td><td><div className="flex flex-wrap gap-2"><button className="text-xs font-bold text-blue-700" onClick={()=>startEdit(e)}>Edit</button>{e.status==="active"&&<>{e.profile_image_key&&<button className="text-xs font-bold text-emerald-700" onClick={()=>enrollFace(e)}>{e.face_enrolled?"Re-enroll face":"Enroll face"}</button>}<button className="text-xs font-bold text-indigo-700" onClick={async()=>{try{const q=await api<any>("employees/"+e.id+"/qr",{method:"POST",body:"{}"});setQrEmployee({fullName:e.full_name,employeeCode:e.employee_code,qrValue:q.qrValue});}catch(err){setPageError(err instanceof Error?err.message:"QR could not be generated.");}}}>QR badge</button>{e.face_enrolled&&<button className="text-xs font-bold text-amber-700" onClick={async()=>{if(!window.confirm("Remove this employee's encrypted face template? Face matching will no longer identify this employee until they are enrolled again."))return;try{await api("employees/"+e.id+"/face-template",{method:"DELETE"});showNotice("Employee face template removed.");refresh();}catch(err){setPageError(err instanceof Error?err.message:"Face template could not be removed.");}}}>Remove face data</button>}<button className="text-xs font-bold text-rose-600" onClick={()=>deactivate(e.id)}>Move to Trash</button></>}{e.status!=="active"&&<button className="text-xs font-bold text-rose-600" onClick={()=>deactivate(e.id)}>Move to Trash</button>}</div></td></tr>)}</tbody></table>{!payload.employees?.length&&<p className="py-10 text-center text-sm text-slate-400">No employees have been registered. Add the first employee to begin.</p>}</div>
          </div>
        </section>}
        {(page==="Attendance"||page==="My Attendance")&&<section className="space-y-5">
          {!admin&&<div className={card}><p className="text-sm font-semibold text-slate-800">Employee self-service</p><p className="mt-1 text-xs text-slate-500">Your attendance is recorded by the authorized operator. You can review your own daily status here; self check-in is disabled.</p></div>}
          <div className={card}><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-bold text-slate-900">{admin?"Daily attendance register":"Your attendance record"}</h2><p className="mt-1 text-xs text-slate-500">All timestamps use the Asia/Kolkata business timezone.</p></div><div className="flex gap-2"><label className="text-xs font-semibold text-slate-500">Date<input className={field+" mt-1"} type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>{admin&&<button className={outline+" h-11"} onClick={exportDaily}><ArrowDownToLine size={15}/> Excel</button>}</div></div><div className="mt-4 overflow-x-auto"><table className="data-table"><thead><tr><th>Employee</th><th>Check in</th><th>Check out</th><th>GPS distance</th><th>Status</th></tr></thead><tbody>{(payload?.attendance||[]).map((r:Row)=><tr key={r.employee_id}><td><div className="font-semibold">{r.full_name}</div><div className="text-xs text-slate-400">{r.employee_code}</div></td><td>{labelTime(r.check_in_at)}</td><td>{labelTime(r.check_out_at)}</td><td>{r.check_in_distance_meters==null?"—":Math.round(r.check_in_distance_meters)+" m"}</td><td><StatusPill value={r.status}/></td></tr>)}</tbody></table>{!payload?.attendance?.length&&<p className="py-8 text-center text-sm text-slate-400">No attendance rows for this date.</p>}</div></div>
          {admin&&<div className={card}><div className="flex items-start gap-3"><MapPin size={19} className="mt-0.5 text-blue-700"/><div><h3 className="font-bold">Location evidence</h3><p className="mt-1 text-sm text-slate-500">Attendance rows preserve the operator-submitted coordinates, GPS accuracy, measured distance and operator account. QR attendance does not create an event photograph. Browser GPS is a signal, not tamper-proof location attestation.</p></div></div></div>}
        </section>}
        {(page==="Requests"||page==="My Requests")&&<section className="space-y-5">
          {admin&&<div className={card}><h2 className="font-bold text-slate-900">How to review requests</h2><div className="mt-3 grid gap-3 sm:grid-cols-2"><div className="rounded-xl bg-blue-50 p-3 text-xs leading-5 text-blue-900"><strong>Leave request:</strong> A planned time-off request. Approving it marks the dates as “On leave” in reports. It does not create attendance check-ins.</div><div className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900"><strong>Absence explanation:</strong> An explanation for dates already missed. Approving it labels those dates “Excused absence”; they remain non-attendance days and are not counted in this initial wage estimate.</div></div><p className="mt-3 text-xs text-slate-500">Rejecting a request leaves the employee’s attendance classification unchanged. Review the date range and reason before approving.</p></div>}
          {!admin&&<EmployeeRequestForm onDone={refresh}/>}
          <div className={card}><h2 className="font-bold text-slate-900">{admin?"Requests awaiting review and request history":"Your submitted requests"}</h2><div className="mt-4 space-y-3">{(payload?.requests||[]).map((r:Row)=><div key={r.id} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="font-bold text-slate-800">{admin?r.full_name:user.fullName} · {r.request_type==="leave"?"Leave request":"Absence explanation"}</div><p className="mt-1 text-xs text-slate-500">{labelDate(r.start_date)} – {labelDate(r.end_date)} · {r.reason}</p></div><StatusPill value={r.status}/></div>{r.description&&<p className="mt-3 text-sm leading-6 text-slate-600">{r.description}</p>}{r.review_note&&<p className="mt-2 text-xs text-slate-500">Administrator note: {r.review_note}</p>}{r.evidence_key&&<a className="mt-3 inline-block text-xs font-bold text-blue-700" href={"/api/files?key="+encodeURIComponent(r.evidence_key)} target="_blank" rel="noreferrer">Open private evidence image</a>}{admin&&r.status==="pending"&&<div className="mt-4 flex flex-wrap gap-2"><button className={button} onClick={async()=>{try{await api("requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"approved"})});showNotice("Request approved.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Approval failed.");}}}><Check size={15}/> Approve</button><button className={outline} onClick={async()=>{const note=window.prompt("Reason for rejection (optional):")||"";try{await api("requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"rejected",reviewNote:note})});showNotice("Request rejected.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Rejection failed.");}}}><XCircle size={15}/> Reject</button></div>}</div>)}{!payload?.requests?.length&&<p className="py-8 text-center text-sm text-slate-400">No requests have been submitted.</p>}</div></div>
        </section>}
        {page==="Holidays"&&admin&&payload&&<section className={card}><div><h2 className="font-bold text-slate-900">Special holidays</h2><p className="mt-1 text-xs text-slate-500">Weekly holidays are configured under Settings. Special dates are deducted only once in monthly reports.</p></div><form className="mt-5 grid gap-3 sm:grid-cols-[1fr_2fr_auto]" onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await api("holidays",{method:"POST",body:jsonBody({date:f.get("date"),name:f.get("name")})});e.currentTarget.reset();showNotice("Holiday added.");refresh();}catch(err){setPageError(err instanceof Error?err.message:"Holiday could not be added.");}}}><label className="text-xs font-semibold">Date<input className={field+" mt-1"} type="date" name="date" required/></label><label className="text-xs font-semibold">Holiday name<input className={field+" mt-1"} name="name" required maxLength={120} placeholder="Festival / store closure"/></label><button className={button+" self-end"}><Plus size={15}/> Add holiday</button></form><div className="mt-5 divide-y divide-slate-100">{(payload.holidays||[]).map((h:Row)=><div key={h.id} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-semibold">{h.name}</p><p className="text-xs text-slate-400">{labelDate(h.holiday_date)}</p></div><button className="text-xs font-bold text-rose-600" onClick={async()=>{try{await api("holidays/"+h.id,{method:"DELETE"});refresh();}catch(e){setPageError(e instanceof Error?e.message:"Unable to remove holiday.");}}}>Remove</button></div>)}</div></section>}
        {page==="Settings"&&admin&&payload&&<SettingsPanel data={payload} onSaved={()=>{showNotice("Store settings saved.");refresh();}}/>}
        {page==="Trash"&&admin&&payload&&<section className="space-y-5">
          <div className={card}>
            <h2 className="font-bold text-slate-900">Trash and restore</h2>
            <p className="mt-1 text-sm leading-6 text-slate-500">Items moved here are hidden from normal lists. Employee attendance history is retained. Restoring an employee reactivates their login, but face enrollment and QR credentials must be recreated.</p>
          </div>
          <div className={card}>
            <div className="flex items-center justify-between gap-3"><div><h3 className="font-bold text-slate-900">Deleted employees</h3><p className="mt-1 text-xs text-slate-500">Restore an employee account and preserve their historical attendance.</p></div><span className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-bold">{(payload.employees||[]).length}</span></div>
            <div className="mt-4 divide-y divide-slate-100">
              {(payload.employees||[]).map((e:Row)=><div key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div><p className="font-semibold text-slate-800">{e.full_name} · {e.employee_code}</p><p className="mt-1 text-xs text-slate-500">{e.email} · {e.designation||"Employee"}</p><p className="mt-1 text-xs text-slate-400">Moved to Trash: {labelDate(String(e.deleted_at||"").slice(0,10))}</p></div>
                <button className={outline} onClick={()=>restoreEmployee(e.id)}>Restore employee</button>
              </div>)}
              {!(payload.employees||[]).length&&<p className="py-6 text-sm text-slate-400">No deleted employees.</p>}
            </div>
          </div>
          <div className={card}>
            <div className="flex items-center justify-between gap-3"><div><h3 className="font-bold text-slate-900">Deleted holidays</h3><p className="mt-1 text-xs text-slate-500">Restore a special holiday to include it in attendance and reports again.</p></div><span className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-bold">{(payload.holidays||[]).length}</span></div>
            <div className="mt-4 divide-y divide-slate-100">
              {(payload.holidays||[]).map((h:Row)=><div key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div><p className="font-semibold text-slate-800">{h.name}</p><p className="mt-1 text-xs text-slate-500">{labelDate(h.holiday_date)}</p></div>
                <button className={outline} onClick={()=>restoreHoliday(h.id)}>Restore holiday</button>
              </div>)}
              {!(payload.holidays||[]).length&&<p className="py-6 text-sm text-slate-400">No deleted holidays.</p>}
            </div>
          </div>
        </section>}
        {(page==="Reports"||page==="Monthly Report")&&payload&&<section className={card}><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-bold text-slate-900">Monthly attendance report</h2><p className="mt-1 text-xs text-slate-500">Present includes late arrivals. Approved leave is separate from absence. Completed monthly figures stop at the previous day; today's attendance remains in progress.</p></div><div className="flex gap-2"><label className="text-xs font-semibold text-slate-500">Month<input type="month" className={field+" mt-1"} value={month} onChange={e=>setMonth(e.target.value)}/></label><button className={button+" h-11"} onClick={exportReport}><ArrowDownToLine size={15}/> Export Excel</button></div></div><div className="mt-5 rounded-xl border border-amber-100 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Wage estimate = present days × the employee’s fixed daily rate. This is an estimate, not a complete payroll calculation: paid holidays, paid leave, overtime, deductions, advances, incentives and statutory rules are not included. Confirm your pay policy before using it for payments.</div><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Working days elapsed</p><p className="mt-1 text-2xl font-extrabold">{admin?payload.workingDays:(payload.reports?.[0]?.workingDays??0)}</p></div><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Holidays elapsed</p><p className="mt-1 text-2xl font-extrabold">{admin?payload.holidayDays:(payload.reports?.[0]?.holidayDays??0)}</p></div><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Calculated through</p><p className="mt-1 text-lg font-extrabold">{labelDate(payload.elapsedThrough||"")}</p></div></div>{!admin&&payload.reports?.[0]&&<><div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6"><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-xs text-slate-500">Daily wage</p><p className="mt-1 text-2xl font-extrabold">₹{(Number(payload.reports[0].dailyWagePaise||0)/100).toFixed(2)}</p></div><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-xs text-slate-500">Wage estimate</p><p className="mt-1 text-2xl font-extrabold">₹{(Number(payload.reports[0].earnedWagesPaise||0)/100).toFixed(2)}</p></div><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-xs text-slate-500">Present</p><p className="mt-1 text-2xl font-extrabold text-emerald-700">{payload.reports[0].presentDays}</p></div><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-xs text-slate-500">Late</p><p className="mt-1 text-2xl font-extrabold text-amber-700">{payload.reports[0].lateDays}</p></div><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-xs text-slate-500">Approved leave</p><p className="mt-1 text-2xl font-extrabold">{payload.reports[0].leaveDays}</p></div><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-xs text-slate-500">Excused</p><p className="mt-1 text-2xl font-extrabold">{payload.reports[0].excusedAbsenceDays||0}</p></div><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-xs text-slate-500">Absent</p><p className="mt-1 text-2xl font-extrabold text-rose-700">{payload.reports[0].absentDays}</p></div><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-xs text-slate-500">Attendance rate</p><p className="mt-1 text-2xl font-extrabold text-blue-700">{payload.reports[0].attendancePercentage}%</p></div></div><div className="mt-6"><h3 className="font-bold text-slate-900">Day-by-day attendance</h3><p className="mt-1 text-xs text-slate-500">The current day remains in progress until the business day is complete; it is not counted as an absence.</p><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{(payload.reports[0].days||[]).map((d:Row)=><div key={d.date} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-white p-3"><div><p className="text-sm font-semibold">{labelDate(d.date)}</p><p className="mt-1 text-xs text-slate-500">In: {labelTime(d.checkInAt)} · Out: {labelTime(d.checkOutAt)}</p></div><StatusPill value={d.status}/></div>)}</div>{!payload.reports[0].days?.length&&<p className="mt-3 text-sm text-slate-400">No dates to display for this month yet.</p>}</div></>}<div className="mt-5 overflow-x-auto"><table className="data-table"><thead><tr><th>Employee</th><th>Present</th><th>Late</th><th>Leave</th><th>Excused</th><th>Absent</th><th>Working days</th><th>Daily wage</th><th>Wage estimate</th><th>Attendance</th></tr></thead><tbody>{(payload.reports||[]).map((r:Row)=><tr key={r.employeeId}><td><div className="font-semibold">{r.employeeName}</div><div className="text-xs text-slate-400">{r.employeeCode}</div></td><td>{r.presentDays}</td><td>{r.lateDays}</td><td>{r.leaveDays}</td><td>{r.excusedAbsenceDays||0}</td><td>{r.absentDays}</td><td>{r.workingDays}</td><td>{Number(r.dailyWagePaise||0)>0?"₹"+(Number(r.dailyWagePaise)/100).toFixed(2):"Not set"}</td><td className="font-semibold">{Number(r.dailyWagePaise||0)>0?"₹"+(Number(r.earnedWagesPaise||0)/100).toFixed(2):"—"}</td><td><span className="font-bold text-blue-700">{r.attendancePercentage}%</span></td></tr>)}</tbody></table></div></section>}
        {page==="Data Management"&&admin&&<AttendanceDataManagement onNotice={showNotice}/>} 
        {page==="Scanner"&&(admin||user.canOperateAttendance)&&<AttendanceScanner onDone={refresh}/>} 
        {page==="Activity"&&admin&&payload&&<section className={card}><h2 className="font-bold text-slate-900">Administrative audit history</h2><p className="mt-1 text-xs text-slate-500">A record of application actions. This is an application-level audit trail, not a tamper-proof external ledger.</p><div className="mt-4 divide-y divide-slate-100">{(payload.activity||[]).map((a:Row)=><div key={a.id} className="flex flex-wrap justify-between gap-2 py-3"><div><p className="text-sm font-semibold">{a.action}</p><p className="mt-1 text-xs text-slate-500">{a.actor_name} · {a.entity_type} {a.entity_id||""}</p></div><time className="text-xs text-slate-400">{labelDate((a.created_at||"").slice(0,10))} {labelTime(a.created_at)}</time></div>)}{!payload.activity?.length&&<p className="py-8 text-center text-sm text-slate-400">No audit events yet.</p>}</div></section>}
        {page==="My Profile"&&user.role==="employee"&&<section className="space-y-5"><div className={card}><div className="flex flex-wrap items-center gap-5"><div className="h-24 w-24 overflow-hidden rounded-2xl bg-blue-100">{user.profileImageUrl?<img src={user.profileImageUrl} alt="Your employee profile" className="h-full w-full object-cover"/>:<div className="grid h-full w-full place-items-center text-2xl font-extrabold text-blue-800">{user.fullName.split(" ").map(x=>x[0]).slice(0,2).join("")}</div>}</div><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Employee profile</p><h2 className="mt-1 text-2xl font-extrabold text-slate-900">{user.fullName}</h2><p className="mt-1 text-sm text-slate-500">{user.designation||"Employee"} · {user.employeeCode||"Employee ID unavailable"}</p></div></div><div className="mt-6 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Email address</p><p className="mt-1 break-all text-sm font-semibold text-slate-800">{user.email}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Phone number</p><p className="mt-1 text-sm font-semibold text-slate-800">{user.phone||"Not provided"}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Joining date</p><p className="mt-1 text-sm font-semibold text-slate-800">{user.joinedOn?labelDate(user.joinedOn):"Not available"}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Account type</p><p className="mt-1 text-sm font-semibold capitalize text-slate-800">{user.role}</p></div></div><p className="mt-5 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500">Your profile details are maintained by the administrator. Contact the administrator if your name, contact number, designation or joining date needs correction.</p></div></section>}
        <footer className="mt-8 border-t border-slate-200 pt-5 text-xs leading-5 text-slate-400">Kids World Workforce · Admin-only centralized attendance · Encrypted employee face templates · Temporary live-frame matching · QR fallback · Asia/Kolkata timezone.</footer>
      </div>
    </main>
    {qrEmployee&&<EmployeeQrDialog employee={qrEmployee} onClose={()=>setQrEmployee(null)}/> }
    {employeeModal&&<div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/45 p-4"><div className="my-8 w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8"><div className="flex items-start justify-between"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Employee management</p><h2 className="mt-1 text-xl font-extrabold">{editing?"Edit employee":"Create employee account"}</h2><p className="mt-1 text-xs text-slate-500">Initial passwords are shown only to the administrator who creates the account.</p><p className="mt-2 text-xs font-medium text-slate-600">Fields marked <span className="font-bold text-rose-600">*</span> are compulsory. Supporting documents are optional.</p></div><button onClick={()=>setEmployeeModal(false)} className="rounded-xl p-2 hover:bg-slate-100"><X size={20}/></button></div>
      {formError&&<div className="mt-4"><Notice tone="error" message={formError}/></div>}
      <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={saveEmployee}>
        {!editing&&<div className="rounded-xl bg-blue-50 p-3 text-xs leading-5 text-blue-800 sm:col-span-2">Employee ID is generated automatically after registration (KW-0001, KW-0002, …).</div>}
        <label className="text-sm font-semibold">Full name <span className="text-rose-600">*</span><input className={field+" mt-1"} value={employeeForm.fullName} onChange={e=>setEmployeeForm({...employeeForm,fullName:e.target.value})} required/></label>
        <label className="text-sm font-semibold">Email <span className="text-rose-600">*</span><input className={field+" mt-1"} type="email" value={employeeForm.email} onChange={e=>setEmployeeForm({...employeeForm,email:e.target.value})} required/></label>
        <label className="text-sm font-semibold">Phone number <span className="text-rose-600">*</span><input className={field+" mt-1"} type="tel" autoComplete="tel" inputMode="tel" value={employeeForm.phone} onChange={e=>setEmployeeForm({...employeeForm,phone:e.target.value})} required minLength={7} maxLength={30} placeholder="Employee contact number"/></label>
        <label className="text-sm font-semibold">Designation <span className="text-rose-600">*</span><input className={field+" mt-1"} value={employeeForm.designation} onChange={e=>setEmployeeForm({...employeeForm,designation:e.target.value})} required/></label>
        <label className="text-sm font-semibold">Joining date <span className="text-rose-600">*</span><input className={field+" mt-1"} type="date" value={employeeForm.joinedOn} onChange={e=>setEmployeeForm({...employeeForm,joinedOn:e.target.value})} required/></label>
        <label className="text-sm font-semibold">Fixed daily wage (₹) <span className="text-rose-600">*</span><input className={field+" mt-1"} type="number" min="0" max="10000000" step="0.01" inputMode="decimal" value={employeeForm.dailyWage} onChange={e=>setEmployeeForm({...employeeForm,dailyWage:e.target.value})} required/><span className="mt-1 block text-xs font-normal text-slate-400">Set each employee’s agreed gross wage per payable workday. Enter 0 only when no wage has been configured.</span></label>
        {!editing&&<label className="text-sm font-semibold sm:col-span-2">Initial password <span className="text-rose-600">*</span><input className={field+" mt-1"} type="password" minLength={12} value={employeeForm.initialPassword} onChange={e=>setEmployeeForm({...employeeForm,initialPassword:e.target.value})} required/><span className="mt-1 block text-xs font-normal text-slate-400">At least 12 characters. Employee must change it on first login.</span></label>}
        <div className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <label className="block text-sm font-semibold">Employee profile photo <span className="text-rose-600">{editing?"(optional while editing)":"*"}</span> · JPEG, PNG or WebP · maximum 500 KB
            <input className={field+" mt-2 bg-white"} type="file" accept="image/jpeg,image/png,image/webp" capture="user" required={!editing} onChange={e=>setProfileFile(e.target.files?.[0]||null)}/>
          </label>
          {profilePreviewUrl?(
            <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950 p-2">
                <img src={profilePreviewUrl} alt="Selected employee reference photo preview" className="mx-auto max-h-72 w-full object-contain"/>
              </div>
              <div className="text-sm">
                <p className="font-semibold text-emerald-700">Photo captured / selected</p>
                <p className="mt-1 max-w-xs break-all text-xs text-slate-500">{profileFile?.name}</p>
                <button type="button" className={outline+" mt-3"} onClick={()=>setProfileFile(null)}>Remove / retake photo</button>
              </div>
            </div>
          ):(
            <p className="mt-2 text-xs leading-5 text-slate-500">A clear reference photo is compulsory when creating a new employee. When editing, you may leave the existing photo unchanged. This is separate from the optional supporting document. On a phone, choose the camera when prompted. Check the preview before saving. The reference photo is stored privately; live attendance frames are not uploaded.</p>
          )}
        </div>
        <label className="sm:col-span-2 flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm">
          <input type="checkbox" className="mt-1" checked={faceConsentConfirmed} onChange={e=>setFaceConsentConfirmed(e.target.checked)}/>
          <span><span className="font-semibold text-slate-800">Face matching consent confirmed</span><span className="mt-1 block text-xs leading-5 font-normal text-slate-600">Required only if you choose to enroll face matching now. Without this checkbox, the profile photo is saved but no face template is created. The reference descriptor will be encrypted; live attendance frames are not stored.</span></span>
        </label>
        <label className="text-sm font-semibold sm:col-span-2">Supporting document (optional · PDF or image · maximum 5 MB)
          <input className={field+" mt-1"} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e=>setDocumentFile(e.target.files?.[0]||null)}/>
          <span className="mt-1 block text-xs font-normal text-slate-400">Optional employee document stored privately in R2.</span>
        </label>
        <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" className={outline} onClick={()=>setEmployeeModal(false)}>Cancel</button><button className={button} disabled={saving}>{saving?"Saving…":editing?"Save changes":"Create employee"}</button></div>
      </form>
    </div></div>}
  </div>;
}
