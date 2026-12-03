import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, ArrowDownToLine, CalendarDays, Camera, Check, CheckCircle2,
  ChevronDown, Clock3, FileBarChart, Fingerprint, LayoutDashboard, LogOut,
  MapPin, Menu, Plus, Search, Settings, ShieldCheck, Users, X, XCircle
} from "lucide-react";
import * as XLSX from "xlsx";
import { api, jsonBody } from "@/lib/api";
import { captureFrame, openFrontCamera, stopCamera } from "@/lib/camera";
import { captureLocation } from "@/lib/location";

type User = { id:string; employeeId:string|null; employeeCode?:string|null; designation?:string|null; email:string; fullName:string; role:"admin"|"employee"; mustChangePassword:boolean };
type Row = Record<string, any>;
const todayKey = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone:"Asia/Kolkata", year:"numeric", month:"2-digit", day:"2-digit" }).formatToParts(new Date());
  const v:Record<string,string> = {}; parts.forEach((p) => v[p.type]=p.value);
  return v.year+"-"+v.month+"-"+v.day;
};
const monthKey = () => todayKey().slice(0,7);
const labelDate = (value:string) => value ? new Date(value+"T12:00:00Z").toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}) : "—";
const labelTime = (value:string) => value ? new Date(value).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"}) : "—";
const currencySafe = (value:any) => value === null || value === undefined ? "—" : String(value);
const field = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100";
const button = "inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50";
const outline = "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50";
const card = "rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm";

function Notice({message,tone="info"}:{message:string;tone?:string}) {
  if(!message) return null;
  const cls=tone==="error"?"border-rose-200 bg-rose-50 text-rose-700":tone==="success"?"border-emerald-200 bg-emerald-50 text-emerald-700":"border-blue-200 bg-blue-50 text-blue-700";
  return <div role="status" className={"rounded-xl border px-4 py-3 text-sm "+cls}>{message}</div>;
}
function Brand() {
  return <div className="flex items-center gap-3">
    <div className="grid h-11 w-11 place-items-center rounded-2xl bg-blue-700 text-white shadow-lg shadow-blue-900/15"><Fingerprint size={23}/></div>
    <div><div className="text-lg font-extrabold tracking-tight text-slate-900">KIDS WORLD</div><div className="text-[10px] font-bold tracking-[0.22em] text-slate-400">WORKFORCE MANAGEMENT</div></div>
  </div>;
}

function Gate({onLogin,onBootstrap,setup,backendError}:{onLogin:(email:string,password:string)=>Promise<void>;onBootstrap:(v:any)=>Promise<void>;setup:any;backendError:string}) {
  const [mode,setMode]=useState("login"),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[fullName,setFullName]=useState(""),[secret,setSecret]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const submit=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError("");try{if(mode==="setup")await onBootstrap({email, password, fullName, bootstrapSecret:secret});else await onLogin(email,password);}catch(err){setError(err instanceof Error?err.message:"Unable to continue.");}finally{setBusy(false);}};
  return <div className="min-h-screen bg-slate-950 px-4 py-8 text-slate-900">
    <div className="mx-auto grid min-h-[calc(100vh-4rem)] max-w-6xl overflow-hidden rounded-[2rem] bg-white shadow-2xl lg:grid-cols-[1.05fr_.95fr]">
      <section className="relative hidden overflow-hidden bg-gradient-to-br from-slate-900 via-blue-950 to-blue-800 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-28 -top-24 h-96 w-96 rounded-full border border-white/10"/><div className="absolute -bottom-40 -left-32 h-[32rem] w-[32rem] rounded-full border border-white/10"/>
        <Brand/>
        <div className="relative z-10 max-w-lg"><div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-blue-100"><span className="h-2 w-2 rounded-full bg-emerald-400"/> BUSINESS WORKSPACE</div><h1 className="text-5xl font-black leading-[1.06] tracking-tight">Every shift.<br/><span className="text-blue-300">Accounted for.</span></h1><p className="mt-6 max-w-md text-base leading-7 text-blue-100/80">Employee attendance, location verification and workforce records in one secure workspace for Kids World.</p></div>
        <div className="relative z-10 flex items-center gap-3 text-sm text-blue-100/70"><ShieldCheck size={18}/> Secure owner and employee access</div>
      </section>
      <section className="flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md">
          <div className="mb-9 lg:hidden"><Brand/></div>
          <div className="mb-7"><p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-700">{mode==="setup"?"First-time configuration":"Welcome back"}</p><h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{mode==="setup"?"Create owner account":"Sign in to Kids World"}</h2><p className="mt-2 text-sm leading-6 text-slate-500">{mode==="setup"?"Create the first administrator account. No default credentials are built into this application.":"Use the account credentials provided by the business administrator."}</p></div>
          {backendError && <div className="mb-5"><Notice tone="error" message={backendError}/></div>}
          {error && <div className="mb-5"><Notice tone="error" message={error}/></div>}
          {mode==="setup" && setup?.bootstrapAvailable===false && <div className="mb-5"><Notice tone="error" message="The BOOTSTRAP_SECRET Worker secret is not configured. Set it in Cloudflare before creating the owner account."/></div>}
          <form onSubmit={submit} className="space-y-4">
            {mode==="setup" && <label className="block text-sm font-semibold text-slate-700">Owner name<input className={field+" mt-2"} value={fullName} onChange={e=>setFullName(e.target.value)} required minLength={2} autoComplete="name"/></label>}
            <label className="block text-sm font-semibold text-slate-700">Email address<input className={field+" mt-2"} type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="username"/></label>
            <label className="block text-sm font-semibold text-slate-700">Password<input className={field+" mt-2"} type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={mode==="setup"?12:1} autoComplete={mode==="setup"?"new-password":"current-password"}/>{mode==="setup"&&<span className="mt-1 block text-xs font-normal text-slate-500">Use at least 12 characters.</span>}</label>
            {mode==="setup" && <label className="block text-sm font-semibold text-slate-700">One-time setup secret<input className={field+" mt-2"} type="password" value={secret} onChange={e=>setSecret(e.target.value)} required autoComplete="off"/><span className="mt-1 block text-xs font-normal text-slate-500">This must match the secret configured in Cloudflare Workers. It is not saved in the browser.</span></label>}
            <button className={button+" w-full py-3.5"} disabled={busy || (mode==="setup"&&setup?.bootstrapAvailable===false)}>{busy?"Please wait…":mode==="setup"?"Create owner account":"Sign in"} <span aria-hidden="true">→</span></button>
          </form>
          {setup?.needsSetup && mode!=="setup" && <button className="mt-5 w-full text-center text-sm font-semibold text-blue-700 hover:text-blue-900" onClick={()=>{setMode("setup");setError("");}}>First-time owner setup</button>}
          <p className="mt-8 text-center text-xs leading-5 text-slate-400">Access is controlled by the Kids World administrator. There are no demo accounts or sample employee records in this application.</p>
        </div>
      </section>
    </div>
  </div>;
}

function ChangePassword({onSave,onLogout}:{onSave:(a:string,b:string)=>Promise<void>;onLogout:()=>void}) {
  const [current,setCurrent]=useState(""),[next,setNext]=useState(""),[confirm,setConfirm]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const submit=async(e:React.FormEvent)=>{e.preventDefault();setError("");if(next.length<12){setError("New password must contain at least 12 characters.");return;}if(next!==confirm){setError("New passwords do not match.");return;}setBusy(true);try{await onSave(current,next);}catch(err){setError(err instanceof Error?err.message:"Unable to update password.");}finally{setBusy(false);}};
  return <div className="grid min-h-screen place-items-center bg-slate-50 p-4"><div className={card+" w-full max-w-md"}><Brand/><h1 className="mt-8 text-2xl font-extrabold text-slate-900">Change your initial password</h1><p className="mt-2 text-sm text-slate-500">For account security, you must set a new password before continuing.</p>{error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}<form onSubmit={submit} className="mt-6 space-y-4"><label className="block text-sm font-semibold">Current password<input className={field+" mt-2"} type="password" value={current} onChange={e=>setCurrent(e.target.value)} required/></label><label className="block text-sm font-semibold">New password<input className={field+" mt-2"} type="password" value={next} onChange={e=>setNext(e.target.value)} required minLength={12}/></label><label className="block text-sm font-semibold">Confirm new password<input className={field+" mt-2"} type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} required minLength={12}/></label><button className={button+" w-full"} disabled={busy}>{busy?"Saving…":"Update password"}</button></form><button className="mt-4 w-full text-sm font-semibold text-slate-500" onClick={onLogout}>Sign out</button></div></div>;
}

function StatusPill({value}:{value:string}) {
  const good=["Present","Checked out","approved"].includes(value),bad=["rejected","Absent"].includes(value),warn=["Late","On leave","pending","Not checked in","Holiday","Late · Checked out"].includes(value);
  return <span className={"inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold "+(good?"bg-emerald-50 text-emerald-700":bad?"bg-rose-50 text-rose-700":warn?"bg-amber-50 text-amber-700":"bg-slate-100 text-slate-600")}>{value}</span>;
}

function CameraPunch({current,onDone}:{current:any;onDone:()=>void}) {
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

function EmployeeRequestForm({onDone}:{onDone:()=>void}) {
  const [file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const submit=async(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();setBusy(true);setError("");setMessage("");try{
    const f=new FormData(e.currentTarget);let evidenceKey:string|undefined;
    if(file){const upload=new FormData();upload.append("purpose","request-evidence");upload.append("file",file);const result=await api<any>("files",{method:"POST",body:upload});evidenceKey=result.key;}
    await api("requests",{method:"POST",body:jsonBody({requestType:f.get("requestType"),startDate:f.get("startDate"),endDate:f.get("endDate"),reason:f.get("reason"),description:f.get("description"),evidenceKey})});
    e.currentTarget.reset();setFile(null);setMessage("Your request has been submitted to the administrator.");onDone();
  }catch(err){setError(err instanceof Error?err.message:"Request could not be submitted.");}finally{setBusy(false);}};
  return <div className={card}><h3 className="text-lg font-bold">Submit a leave or absence request</h3><p className="mt-1 text-sm text-slate-500">You can submit a request from any location. Shop geofencing does not apply to leave requests.</p>
    <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-semibold">Request type<select name="requestType" className={field+" mt-2"}><option value="leave">Planned leave</option><option value="absence">Absence explanation</option></select></label>
      <label className="text-sm font-semibold">Reason<input name="reason" className={field+" mt-2"} required minLength={3} maxLength={100} placeholder="Personal, medical, family…"/></label>
      <label className="text-sm font-semibold">Start date<input name="startDate" type="date" min={todayKey()} className={field+" mt-2"} required/></label>
      <label className="text-sm font-semibold">End date<input name="endDate" type="date" min={todayKey()} className={field+" mt-2"} required/></label>
      <label className="text-sm font-semibold sm:col-span-2">Additional details<textarea name="description" className={field+" mt-2 min-h-24"} maxLength={1000} placeholder="Add information for the administrator."/></label>
      <label className="text-sm font-semibold sm:col-span-2">Optional supporting photograph<input type="file" accept="image/jpeg,image/png,image/webp" className={field+" mt-2"} onChange={e=>setFile(e.target.files?.[0]||null)}/><span className="mt-1 block text-xs font-normal text-slate-400">JPEG, PNG or WebP, maximum 4 MB. Stored privately.</span></label>
      <div className="sm:col-span-2"><button className={button} disabled={busy}>{busy?"Submitting…":"Submit request"}</button></div>
    </form>
    {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}{message&&<div className="mt-4"><Notice tone="success" message={message}/></div>}
  </div>;
}

function Index() {
  const [user,setUser]=useState<User|null>(null),[setup,setSetup]=useState<any>(null),[booting,setBooting]=useState(true),[backendError,setBackendError]=useState("");
  const [page,setPage]=useState("Overview"),[mobileOpen,setMobileOpen]=useState(false),[payload,setPayload]=useState<any>(null),[loading,setLoading]=useState(false),[pageError,setPageError]=useState(""),[notice,setNotice]=useState("");
  const [date,setDate]=useState(todayKey()),[month,setMonth]=useState(monthKey()),[reload,setReload]=useState(0);
  const [employeeModal,setEmployeeModal]=useState(false),[editing,setEditing]=useState<Row|null>(null),[saving,setSaving]=useState(false),[formError,setFormError]=useState("");
  const [employeeForm,setEmployeeForm]=useState({employeeCode:"",fullName:"",email:"",phone:"",designation:"Store Associate",joinedOn:todayKey(),initialPassword:""});
  useEffect(()=>{let active=true;(async()=>{try{const status=await api<any>("setup/status");if(!active)return;setSetup(status);try{const result=await api<any>("auth/me");if(active)setUser(result.user);}catch{} }catch(e){if(active)setBackendError(e instanceof Error?e.message:"Backend could not be reached.");}finally{if(active)setBooting(false);}})();return()=>{active=false;};},[]);
  useEffect(()=>{if(!user||user.mustChangePassword)return;let active=true;setLoading(true);setPageError("");
    const run=async()=>{try{
      let result:any=null;
      if(page==="Overview"&&user.role==="admin")result=await api("dashboard");
      else if(page==="Employees")result=await api("employees");
      else if(page==="Attendance"||page==="My Attendance")result=await api("attendance?date="+encodeURIComponent(date));
      else if(page==="Requests"||page==="My Requests")result=await api("requests");
      else if(page==="Holidays")result=await api("holidays");
      else if(page==="Settings")result=await api("settings");
      else if(page==="Reports"||page==="My History")result=await api("reports/monthly?month="+encodeURIComponent(month));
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
  const startEdit=(employee?:Row)=>{setEditing(employee||null);setEmployeeForm(employee?{employeeCode:employee.employee_code,fullName:employee.full_name,email:employee.email,phone:employee.phone||"",designation:employee.designation||"Employee",joinedOn:employee.joined_on,initialPassword:""}:{employeeCode:"",fullName:"",email:"",phone:"",designation:"Store Associate",joinedOn:todayKey(),initialPassword:""});setFormError("");setEmployeeModal(true);};
  const saveEmployee=async(e:React.FormEvent)=>{e.preventDefault();setSaving(true);setFormError("");try{if(editing){await api("employees/"+editing.id,{method:"PATCH",body:jsonBody({...employeeForm})});}else{await api("employees",{method:"POST",body:jsonBody(employeeForm)});}setEmployeeModal(false);showNotice(editing?"Employee details updated.":"Employee account created. Share the initial password securely; it must be changed at first sign-in.");refresh();}catch(err){setFormError(err instanceof Error?err.message:"Employee could not be saved.");}finally{setSaving(false);}};
  const deactivate=async(id:string)=>{if(!window.confirm("Deactivate this employee account? Historical attendance will be retained."))return;try{await api("employees/"+id,{method:"DELETE"});showNotice("Employee deactivated. Attendance history was retained.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Unable to deactivate employee.");}};
  if(booting)return <div className="grid min-h-screen place-items-center bg-slate-50 text-sm font-semibold text-slate-500">Connecting to Kids World secure workspace…</div>;
  if(!user)return <Gate setup={setup} backendError={backendError} onLogin={login} onBootstrap={bootstrap}/>;
  if(user.mustChangePassword)return <ChangePassword onSave={changePassword} onLogout={logout}/>;

  const admin=user.role==="admin";
  const navigation=admin?[
    ["Overview",LayoutDashboard],["Employees",Users],["Attendance",Clock3],["Requests",CalendarDays],["Holidays",CalendarDays],["Reports",FileBarChart],["Settings",Settings],["Activity",Activity]
  ] as const:[
    ["My Attendance",Clock3],["My Requests",CalendarDays],["My History",FileBarChart]
  ] as const;
  const heading=page==="Overview"?"Business overview":page==="Employees"?"Employee directory":page==="Attendance"?"Attendance records":page==="My Attendance"?"My attendance":page==="Requests"?"Leave and absence requests":page==="My Requests"?"My requests":page==="Holidays"?"Holiday calendar":page==="Reports"?"Monthly attendance report":page==="My History"?"My attendance history":page==="Settings"?"Business settings":"Activity log";

  const exportReport=()=>{const rows=payload?.reports||[];if(!rows.length){showNotice("There are no report rows to export.");return;}const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Monthly attendance");XLSX.writeFile(wb,"kids-world-attendance-"+month+".xlsx");};
  const exportDaily=()=>{const rows=(payload?.attendance||[]).map((r:Row)=>({Employee:r.full_name,EmployeeID:r.employee_code,Date:date,Status:r.status,CheckIn:r.check_in_at||"",CheckOut:r.check_out_at||"",Latitude:r.check_in_latitude??"",Longitude:r.check_in_longitude??"",GPSAccuracy:r.check_in_accuracy??""}));const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Daily attendance");XLSX.writeFile(wb,"kids-world-daily-"+date+".xlsx");};

  return <div className="min-h-screen bg-slate-50 text-slate-800">
    {mobileOpen&&<button aria-label="Close navigation" className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden" onClick={()=>setMobileOpen(false)}/>}
    <aside className={"fixed inset-y-0 left-0 z-40 flex w-[278px] flex-col border-r border-slate-200 bg-white px-5 py-6 transition-transform lg:translate-x-0 "+(mobileOpen?"translate-x-0":"-translate-x-full")}>
      <Brand/>
      <div className="mt-8 rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold uppercase tracking-wider text-blue-800"><span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-500"/> LIVE WORKSPACE <span className="ml-1 font-medium normal-case tracking-normal text-blue-600">· {admin?"OWNER":"EMPLOYEE"}</span></div>
      <div className="mt-7 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">Workspace</div>
      <nav className="mt-3 grid gap-1">
        {navigation.map(([name,Icon])=><button key={name} onClick={()=>{setPage(name);setMobileOpen(false);}} className={"flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold transition "+(page===name?"bg-blue-700 text-white shadow-md shadow-blue-900/15":"text-slate-600 hover:bg-slate-100 hover:text-slate-900")}><Icon size={18}/>{name}</button>)}
      </nav>
      <div className="mt-auto rounded-2xl bg-slate-50 p-4"><div className="flex items-center gap-2 text-sm font-bold text-slate-800"><ShieldCheck size={17} className="text-emerald-600"/> Protected workspace</div><p className="mt-2 text-xs leading-5 text-slate-500">Personal attendance records are visible only to the employee and authorized administrators.</p></div>
      <button onClick={logout} className="mt-4 flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold text-slate-500 hover:bg-rose-50 hover:text-rose-700"><LogOut size={18}/> Sign out</button>
    </aside>
    <main className="min-h-screen lg:pl-[278px]">
      <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-7">
        <div className="flex items-center gap-3"><button className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={()=>setMobileOpen(true)}><Menu size={21}/></button><div><p className="text-xs font-semibold text-slate-400">KIDS WORLD / WORKFORCE</p><h1 className="mt-0.5 text-lg font-extrabold tracking-tight text-slate-900">{heading}</h1></div></div>
        <div className="flex items-center gap-3"><div className="hidden text-right sm:block"><p className="text-sm font-bold text-slate-800">{user.fullName}</p><p className="text-xs capitalize text-slate-400">{user.role}{user.employeeCode?" · "+user.employeeCode:""}</p></div><div className="grid h-10 w-10 place-items-center rounded-full bg-blue-100 text-sm font-extrabold text-blue-800">{user.fullName.split(" ").map(x=>x[0]).slice(0,2).join("")}</div></div>
      </header>
      <div className="mx-auto max-w-[1500px] p-4 sm:p-7">
        {notice&&<div className="mb-5"><Notice tone="success" message={notice}/></div>}
        {pageError&&<div className="mb-5"><Notice tone="error" message={pageError}/></div>}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm text-slate-500">{admin?"Monitor your store team and attendance activity.":"Check in, submit requests and review your own records."}</p></div><div className="flex items-center gap-2"><span className="hidden rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 sm:inline-flex"><span className="mr-2 mt-1 h-1.5 w-1.5 rounded-full bg-emerald-500"/> Live mode</span><button className={outline} onClick={refresh}><Activity size={15}/> Refresh</button></div></div>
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
          <div className="mt-5 grid gap-5 xl:grid-cols-[1.5fr_.8fr]">
            <div className={card}><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Today’s team attendance</h2><p className="mt-1 text-xs text-slate-500">{labelDate(payload.date)} · {payload.shopName}</p></div><button className={outline} onClick={()=>setPage("Attendance")}>View records</button></div><div className="mt-4 overflow-x-auto"><table className="data-table"><thead><tr><th>Employee</th><th>Check in</th><th>Check out</th><th>Status</th></tr></thead><tbody>{payload.attendance.map((r:Row)=><tr key={r.employee_id}><td><div className="font-semibold text-slate-800">{r.full_name}</div><div className="text-xs text-slate-400">{r.employee_code} · {r.designation}</div></td><td>{labelTime(r.check_in_at)}</td><td>{labelTime(r.check_out_at)}</td><td><StatusPill value={r.status}/></td></tr>)}</tbody></table>{!payload.attendance.length&&<p className="py-8 text-center text-sm text-slate-400">No active employees have been registered.</p>}</div></div>
            <div className={card}><h2 className="font-bold text-slate-900">Recent activity</h2><div className="mt-4 space-y-4">{(payload.activity||[]).map((a:Row)=><div key={a.id} className="flex gap-3"><span className="mt-1 grid h-7 w-7 flex-none place-items-center rounded-full bg-blue-50 text-blue-700"><Activity size={14}/></span><div className="min-w-0"><p className="text-sm font-semibold text-slate-700">{a.action}</p><p className="mt-0.5 text-xs text-slate-400">{a.actor_name} · {labelTime(a.created_at)}</p></div></div>)}{!payload.activity?.length&&<p className="text-sm text-slate-400">Activity will appear here.</p>}</div></div>
          </div>
        </section>}
        {page==="Employees"&&admin&&payload&&<section className="space-y-5">
          <div className={card}><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Employee accounts</h2><p className="mt-1 text-xs text-slate-500">Each employee receives an individual login. Initial passwords must be changed on first sign-in.</p></div><button className={button} onClick={()=>startEdit()}><Plus size={16}/> Add employee</button></div>
            <div className="mt-4 overflow-x-auto"><table className="data-table"><thead><tr><th>Employee</th><th>Contact</th><th>Designation</th><th>Joined</th><th>State</th><th>Actions</th></tr></thead><tbody>{(payload.employees||[]).map((e:Row)=><tr key={e.id}><td><div className="font-semibold">{e.full_name}</div><div className="text-xs text-slate-400">{e.employee_code}</div></td><td>{e.email}<div className="text-xs text-slate-400">{e.phone||"No phone"}</div></td><td>{e.designation}</td><td>{labelDate(e.joined_on)}</td><td><StatusPill value={e.status}/></td><td><div className="flex gap-2"><button className="text-xs font-bold text-blue-700" onClick={()=>startEdit(e)}>Edit</button>{e.status==="active"&&<button className="text-xs font-bold text-rose-600" onClick={()=>deactivate(e.id)}>Deactivate</button>}</div></td></tr>)}</tbody></table>{!payload.employees?.length&&<p className="py-10 text-center text-sm text-slate-400">No employees yet. Add the first employee account.</p>}</div>
          </div>
        </section>}
        {(page==="Attendance"||page==="My Attendance")&&<section className="space-y-5">
          {!admin&&<CameraPunch current={payload?.attendance?.[0]} onDone={refresh}/>}
          <div className={card}><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-bold text-slate-900">{admin?"Daily attendance register":"Your attendance record"}</h2><p className="mt-1 text-xs text-slate-500">All timestamps use the Asia/Kolkata business timezone.</p></div><div className="flex gap-2"><label className="text-xs font-semibold text-slate-500">Date<input className={field+" mt-1"} type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>{admin&&<button className={outline+" h-11"} onClick={exportDaily}><ArrowDownToLine size={15}/> Excel</button>}</div></div><div className="mt-4 overflow-x-auto"><table className="data-table"><thead><tr><th>Employee</th><th>Check in</th><th>Check out</th><th>GPS distance</th><th>Status</th></tr></thead><tbody>{(payload?.attendance||[]).map((r:Row)=><tr key={r.employee_id}><td><div className="font-semibold">{r.full_name}</div><div className="text-xs text-slate-400">{r.employee_code}</div></td><td>{labelTime(r.check_in_at)}</td><td>{labelTime(r.check_out_at)}</td><td>{r.check_in_distance_meters==null?"—":Math.round(r.check_in_distance_meters)+" m"}</td><td><StatusPill value={r.status}/></td></tr>)}</tbody></table>{!payload?.attendance?.length&&<p className="py-8 text-center text-sm text-slate-400">No attendance rows for this date.</p>}</div></div>
          {admin&&<div className={card}><div className="flex items-start gap-3"><MapPin size={19} className="mt-0.5 text-blue-700"/><div><h3 className="font-bold">Location evidence</h3><p className="mt-1 text-sm text-slate-500">Attendance rows preserve the reported coordinates, GPS accuracy, measured distance and evidence image reference. Open an employee’s evidence through the authenticated record. Browser GPS is a signal, not tamper-proof location attestation.</p></div></div></div>}
        </section>}
        {(page==="Requests"||page==="My Requests")&&<section className="space-y-5">
          {!admin&&<EmployeeRequestForm onDone={refresh}/>}
          <div className={card}><h2 className="font-bold text-slate-900">{admin?"Requests awaiting review and request history":"Your submitted requests"}</h2><div className="mt-4 space-y-3">{(payload?.requests||[]).map((r:Row)=><div key={r.id} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="font-bold text-slate-800">{admin?r.full_name:user.fullName} · {r.request_type==="leave"?"Leave request":"Absence explanation"}</div><p className="mt-1 text-xs text-slate-500">{labelDate(r.start_date)} – {labelDate(r.end_date)} · {r.reason}</p></div><StatusPill value={r.status}/></div>{r.description&&<p className="mt-3 text-sm leading-6 text-slate-600">{r.description}</p>}{r.review_note&&<p className="mt-2 text-xs text-slate-500">Administrator note: {r.review_note}</p>}{r.evidence_key&&<a className="mt-3 inline-block text-xs font-bold text-blue-700" href={"/api/files?key="+encodeURIComponent(r.evidence_key)} target="_blank" rel="noreferrer">Open private evidence image</a>}{admin&&r.status==="pending"&&<div className="mt-4 flex flex-wrap gap-2"><button className={button} onClick={async()=>{try{await api("requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"approved"})});showNotice("Request approved.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Approval failed.");}}}><Check size={15}/> Approve</button><button className={outline} onClick={async()=>{const note=window.prompt("Reason for rejection (optional):")||"";try{await api("requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"rejected",reviewNote:note})});showNotice("Request rejected.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Rejection failed.");}}}><XCircle size={15}/> Reject</button></div>}</div>)}{!payload?.requests?.length&&<p className="py-8 text-center text-sm text-slate-400">No requests have been submitted.</p>}</div></div>
        </section>}
        {page==="Holidays"&&admin&&payload&&<section className={card}><div><h2 className="font-bold text-slate-900">Special holidays</h2><p className="mt-1 text-xs text-slate-500">Weekly holidays are configured under Settings. Special dates are deducted only once in monthly reports.</p></div><form className="mt-5 grid gap-3 sm:grid-cols-[1fr_2fr_auto]" onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await api("holidays",{method:"POST",body:jsonBody({date:f.get("date"),name:f.get("name")})});e.currentTarget.reset();showNotice("Holiday added.");refresh();}catch(err){setPageError(err instanceof Error?err.message:"Holiday could not be added.");}}}><label className="text-xs font-semibold">Date<input className={field+" mt-1"} type="date" name="date" required/></label><label className="text-xs font-semibold">Holiday name<input className={field+" mt-1"} name="name" required maxLength={120} placeholder="Festival / store closure"/></label><button className={button+" self-end"}><Plus size={15}/> Add holiday</button></form><div className="mt-5 divide-y divide-slate-100">{(payload.holidays||[]).map((h:Row)=><div key={h.id} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-semibold">{h.name}</p><p className="text-xs text-slate-400">{labelDate(h.holiday_date)}</p></div><button className="text-xs font-bold text-rose-600" onClick={async()=>{try{await api("holidays/"+h.id,{method:"DELETE"});refresh();}catch(e){setPageError(e instanceof Error?e.message:"Unable to remove holiday.");}}}>Remove</button></div>)}</div></section>}
        {page==="Settings"&&admin&&payload&&<SettingsPanel data={payload} onSaved={()=>{showNotice("Store settings saved.");refresh();}}/>}
        {(page==="Reports"||page==="My History")&&payload&&<section className={card}><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-bold text-slate-900">Monthly attendance report</h2><p className="mt-1 text-xs text-slate-500">Present includes late arrivals. Approved leave is separate from absence. Current-month figures are calculated through today.</p></div><div className="flex gap-2"><label className="text-xs font-semibold text-slate-500">Month<input type="month" className={field+" mt-1"} value={month} onChange={e=>setMonth(e.target.value)}/></label><button className={button+" h-11"} onClick={exportReport}><ArrowDownToLine size={15}/> Export Excel</button></div></div><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Working days elapsed</p><p className="mt-1 text-2xl font-extrabold">{payload.workingDays}</p></div><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Holidays elapsed</p><p className="mt-1 text-2xl font-extrabold">{payload.holidayDays}</p></div><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Calculated through</p><p className="mt-1 text-lg font-extrabold">{labelDate(payload.elapsedThrough||"")}</p></div></div><div className="mt-5 overflow-x-auto"><table className="data-table"><thead><tr><th>Employee</th><th>Present</th><th>Late</th><th>Leave</th><th>Absent</th><th>Working days</th><th>Attendance</th></tr></thead><tbody>{(payload.reports||[]).map((r:Row)=><tr key={r.employeeId}><td><div className="font-semibold">{r.employeeName}</div><div className="text-xs text-slate-400">{r.employeeCode}</div></td><td>{r.presentDays}</td><td>{r.lateDays}</td><td>{r.leaveDays}</td><td>{r.absentDays}</td><td>{r.workingDays}</td><td><span className="font-bold text-blue-700">{r.attendancePercentage}%</span></td></tr>)}</tbody></table></div></section>}
        {page==="Activity"&&admin&&payload&&<section className={card}><h2 className="font-bold text-slate-900">Administrative audit history</h2><p className="mt-1 text-xs text-slate-500">A record of application actions. This is an application-level audit trail, not a tamper-proof external ledger.</p><div className="mt-4 divide-y divide-slate-100">{(payload.activity||[]).map((a:Row)=><div key={a.id} className="flex flex-wrap justify-between gap-2 py-3"><div><p className="text-sm font-semibold">{a.action}</p><p className="mt-1 text-xs text-slate-500">{a.actor_name} · {a.entity_type} {a.entity_id||""}</p></div><time className="text-xs text-slate-400">{labelDate((a.created_at||"").slice(0,10))} {labelTime(a.created_at)}</time></div>)}{!payload.activity?.length&&<p className="py-8 text-center text-sm text-slate-400">No audit events yet.</p>}</div></section>}
        <footer className="mt-8 border-t border-slate-200 pt-5 text-xs leading-5 text-slate-400">Kids World Workforce · Live records · Timezone: Asia/Kolkata · Selfie evidence and GPS checks are active. Automated face identity matching and liveness are not part of this release.</footer>
      </div>
    </main>
    {employeeModal&&<div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/45 p-4"><div className="my-8 w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8"><div className="flex items-start justify-between"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Employee management</p><h2 className="mt-1 text-xl font-extrabold">{editing?"Edit employee":"Create employee account"}</h2><p className="mt-1 text-xs text-slate-500">Initial passwords are shown only to the administrator who creates the account.</p></div><button onClick={()=>setEmployeeModal(false)} className="rounded-xl p-2 hover:bg-slate-100"><X size={20}/></button></div>
      {formError&&<div className="mt-4"><Notice tone="error" message={formError}/></div>}
      <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={saveEmployee}>
        {!editing&&<label className="text-sm font-semibold">Employee ID<input className={field+" mt-1"} value={employeeForm.employeeCode} onChange={e=>setEmployeeForm({...employeeForm,employeeCode:e.target.value})} required placeholder="KW101"/></label>}
        <label className="text-sm font-semibold">Full name<input className={field+" mt-1"} value={employeeForm.fullName} onChange={e=>setEmployeeForm({...employeeForm,fullName:e.target.value})} required/></label>
        <label className="text-sm font-semibold">Email<input className={field+" mt-1"} type="email" value={employeeForm.email} onChange={e=>setEmployeeForm({...employeeForm,email:e.target.value})} required/></label>
        <label className="text-sm font-semibold">Phone<input className={field+" mt-1"} value={employeeForm.phone} onChange={e=>setEmployeeForm({...employeeForm,phone:e.target.value})}/></label>
        <label className="text-sm font-semibold">Designation<input className={field+" mt-1"} value={employeeForm.designation} onChange={e=>setEmployeeForm({...employeeForm,designation:e.target.value})} required/></label>
        <label className="text-sm font-semibold">Joining date<input className={field+" mt-1"} type="date" value={employeeForm.joinedOn} onChange={e=>setEmployeeForm({...employeeForm,joinedOn:e.target.value})} required/></label>
        {!editing&&<label className="text-sm font-semibold sm:col-span-2">Initial password<input className={field+" mt-1"} type="password" minLength={12} value={employeeForm.initialPassword} onChange={e=>setEmployeeForm({...employeeForm,initialPassword:e.target.value})} required/><span className="mt-1 block text-xs font-normal text-slate-400">At least 12 characters. Employee must change it on first login.</span></label>}
        <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" className={outline} onClick={()=>setEmployeeModal(false)}>Cancel</button><button className={button} disabled={saving}>{saving?"Saving…":editing?"Save changes":"Create employee"}</button></div>
      </form>
    </div></div>}
  </div>;
}

function SettingsPanel({data,onSaved}:{data:any;onSaved:()=>void}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [weekly,setWeekly]=useState<string[]>(data.weeklyHolidays||["Sunday"]);
  const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  const save=async(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();setBusy(true);setError("");const f=new FormData(e.currentTarget);const lat=String(f.get("latitude")||""),lng=String(f.get("longitude")||"");
    try{await api("settings",{method:"PATCH",body:jsonBody({shopName:f.get("shopName"),latitude:lat===""?null:Number(lat),longitude:lng===""?null:Number(lng),radiusMeters:Number(f.get("radiusMeters")),maxAccuracyMeters:Number(f.get("maxAccuracyMeters")),shiftStart:f.get("shiftStart"),lateGraceMinutes:Number(f.get("lateGraceMinutes")),weeklyHolidays:weekly})});onSaved();}
    catch(err){setError(err instanceof Error?err.message:"Settings could not be saved.");}finally{setBusy(false);}
  };
  const useCurrent=()=>{if(!navigator.geolocation){setError("This browser does not support location.");return;}navigator.geolocation.getCurrentPosition(p=>{const lat=document.querySelector<HTMLInputElement>("#shop-latitude"),lng=document.querySelector<HTMLInputElement>("#shop-longitude");if(lat)lat.value=String(p.coords.latitude);if(lng)lng.value=String(p.coords.longitude);},()=>setError("Could not read this device's location. Allow permission and retry."),{enableHighAccuracy:true,timeout:15000,maximumAge:0});};
  return <form className={card} onSubmit={save}><h2 className="font-bold text-slate-900">Store and attendance rules</h2><p className="mt-1 text-xs text-slate-500">Configure the real Kids World shop. Attendance is disabled until a valid shop location is saved.</p>{error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}
    <div className="mt-5 grid gap-4 sm:grid-cols-2"><label className="text-sm font-semibold sm:col-span-2">Business name<input name="shopName" className={field+" mt-1"} defaultValue={data.shopName} required/></label>
      <label className="text-sm font-semibold">Shop latitude<input id="shop-latitude" name="latitude" type="number" step="any" className={field+" mt-1"} defaultValue={data.latitude??""} placeholder="Example: 16.5"/></label>
      <label className="text-sm font-semibold">Shop longitude<input id="shop-longitude" name="longitude" type="number" step="any" className={field+" mt-1"} defaultValue={data.longitude??""} placeholder="Example: 81.5"/></label>
      <div className="sm:col-span-2"><button type="button" className={outline} onClick={useCurrent}><MapPin size={15}/> Use this device's current location</button><p className="mt-1 text-xs text-slate-400">Use this only when physically at the shop. Confirm the coordinates before saving.</p></div>
      <label className="text-sm font-semibold">Geofence radius (metres)<input name="radiusMeters" type="number" min="25" max="1000" className={field+" mt-1"} defaultValue={data.radiusMeters} required/></label>
      <label className="text-sm font-semibold">Maximum GPS accuracy (metres)<input name="maxAccuracyMeters" type="number" min="5" max="200" className={field+" mt-1"} defaultValue={data.maxAccuracyMeters} required/></label>
      <label className="text-sm font-semibold">Shift start time<input name="shiftStart" type="time" className={field+" mt-1"} defaultValue={data.shiftStart} required/></label>
      <label className="text-sm font-semibold">Late grace period (minutes)<input name="lateGraceMinutes" type="number" min="0" max="180" className={field+" mt-1"} defaultValue={data.lateGraceMinutes} required/></label>
      <div className="sm:col-span-2"><p className="text-sm font-semibold">Weekly holidays</p><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{days.map(day=><label key={day} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={weekly.includes(day)} onChange={e=>setWeekly(old=>e.target.checked?[...old,day]:old.filter(x=>x!==day))}/>{day}</label>)}</div></div>
    </div>
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-400">Timezone is fixed to Asia/Kolkata in this release.</p><button className={button} disabled={busy}>{busy?"Saving…":"Save store settings"}</button></div>
  </form>;
}

export default Index;
