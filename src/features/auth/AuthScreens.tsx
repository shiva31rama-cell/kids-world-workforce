import { useEffect, useState } from "react";
import { ShieldCheck, Users, ScanLine, UserRound } from "lucide-react";
import { Brand, Notice, field, button, outline, card } from "@/components/workforce/primitives";
import { api, jsonBody } from "@/lib/api";
import type { User } from "@/types/workforce";

type AccessMode = "attendance" | "employee" | "admin";

export function Gate({onLogin,onBootstrap,setup,backendError}:{onLogin:(loginId:string,password:string,accessMode:AccessMode,branchId:string,totpCode:string)=>Promise<void>;onBootstrap:(v:any)=>Promise<void>;setup:any;backendError:string}) {
  const [mode,setMode]=useState<"login"|"setup">("login");
  const [stage,setStage]=useState<"choose"|"signin">("choose");
  const [accessMode,setAccessMode]=useState<AccessMode>("admin");
  const [selectedBranch,setSelectedBranch]=useState(()=>typeof window!=="undefined"?(window.localStorage.getItem("kw.activeBranchId")||"branch-1"):"branch-1");
  const [loginId,setLoginId]=useState(""),[password,setPassword]=useState(""),[totpCode,setTotpCode]=useState("");
  const [fullName,setFullName]=useState(""),[ownerEmail,setOwnerEmail]=useState(""),[secret,setSecret]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const accessOptions=[
    {id:"admin" as const,title:"Admin / Owner",detail:"Manage both branches, staff, settings and reports",Icon:Users,classes:"border-violet-200 bg-violet-50 text-violet-900"},
    {id:"attendance" as const,title:"Staff Attendance",detail:"Dedicated scanner operator · face attendance only",Icon:ScanLine,classes:"border-emerald-200 bg-emerald-50 text-emerald-900"},
    {id:"employee" as const,title:"Employee",detail:"View personal attendance, requests and reports",Icon:UserRound,classes:"border-blue-200 bg-blue-50 text-blue-900"}
  ];
  const selectPortal=(selected:AccessMode)=>{
    setAccessMode(selected);setLoginId("");setPassword("");setTotpCode("");setError("");setStage("signin");
  };
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError("");
    try{
      if(mode==="setup")await onBootstrap({email:ownerEmail,password,fullName,bootstrapSecret:secret});
      else await onLogin(loginId,password,accessMode,selectedBranch,totpCode);
    }catch(err){setError(err instanceof Error?err.message:"Unable to continue.");}
    finally{setBusy(false);}
  };
  const loginLabel=accessMode==="admin"?"Admin login ID":accessMode==="attendance"?"Operator login ID":"Employee login ID";
  const expectedId=accessMode==="admin"?"KW-ADMIN-001":accessMode==="attendance"?"KW-ATT-001":"KW-B1-001 / KW-B2-001";
  return <div className="kw-auth-page"><div className="kw-auth-layout">
    <section className="kw-auth-story"><Brand/><div className="max-w-lg">
      <p className="kw-kicker">THE DAILY WORKSPACE</p>
      <h1 className="mt-5 text-4xl font-semibold leading-[1.12] tracking-tight text-white sm:text-5xl">A clearer view<br/><span className="text-[#dca58c]">of every shift.</span></h1>
      <p className="mt-5 max-w-md text-sm leading-7 text-slate-300">Attendance, employee records and time-off requests in one secure workspace for the Kids World team.</p>
      <div className="mt-9 border-t border-white/15 pt-6">
        <div className="flex items-start gap-3 py-2"><span className="kw-story-index">01</span><div><p className="text-sm font-semibold text-white">Reliable attendance records</p><p className="mt-1 text-xs text-slate-400">Operator-confirmed punches with GPS and audit evidence.</p></div></div>
        <div className="flex items-start gap-3 py-2"><span className="kw-story-index">02</span><div><p className="text-sm font-semibold text-white">One source of truth</p><p className="mt-1 text-xs text-slate-400">Branch-separated accounts, employee workflows and reports.</p></div></div>
      </div>
    </div><div className="flex items-center gap-2 text-xs text-slate-400"><ShieldCheck size={16}/> Private access for authorized team members</div></section>
    <section className="kw-auth-form-wrap"><div className="w-full max-w-[430px]">
      <div className="mb-9 lg:hidden"><Brand/></div>
      <p className="kw-kicker kw-kicker-accent">{mode==="setup"?"FIRST-TIME CONFIGURATION":stage==="choose"?"CHOOSE YOUR WORKSPACE":accessMode==="admin"?"ADMINISTRATOR ACCESS":accessMode==="attendance"?"ATTENDANCE OPERATOR ACCESS":"EMPLOYEE ACCESS"}</p>
      <h2 className="mt-3 text-[28px] font-semibold tracking-tight text-slate-900 sm:text-[32px]">{mode==="setup"?"Set up the owner account":stage==="choose"?"Welcome to Kids World":accessMode==="admin"?"Admin sign in":accessMode==="attendance"?"Staff attendance sign in":"Employee sign in"}</h2>
      <p className="mt-2 text-sm leading-6 text-slate-500">{mode==="setup"?"Create the first administrator account for this business.":stage==="choose"?"Choose the correct account type. Each portal has its own permissions.":accessMode==="admin"?"Use the owner login ID and password. An authenticator code is required after enrollment.":accessMode==="attendance"?"Use the dedicated KW-ATT operator credentials. This portal only opens the face attendance scanner.":"Use your branch-coded employee login ID and personal password."}</p>
      {mode==="login"&&stage==="choose"&&<div className="mt-7 grid gap-3">
        {accessOptions.map(({id,title,detail,Icon,classes})=><button key={id} type="button" onClick={()=>selectPortal(id)} className={"flex min-w-0 items-center gap-3 rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-sm "+classes}>
          <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-white/80"><Icon size={21}/></span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-extrabold">{title}</span><span className="mt-1 block text-xs leading-5 opacity-80">{detail}</span></span>
          <span className="text-lg font-bold">→</span>
        </button>)}
      </div>}
      {backendError&&<div className="mt-5"><Notice tone="error" message={backendError}/></div>}
      {error&&<div className="mt-5"><Notice tone="error" message={error}/></div>}
      {mode==="setup"&&setup?.bootstrapAvailable===false&&<div className="mt-5"><Notice tone="error" message="The one-time BOOTSTRAP_SECRET has not been configured in Cloudflare."/></div>}
      {(mode==="setup"||(mode==="login"&&stage==="signin"))&&<form onSubmit={submit} className="mt-7 space-y-4">
        {mode==="setup"&&<label className="kw-label">Owner name<input className="kw-field mt-2" value={fullName} onChange={e=>setFullName(e.target.value)} required minLength={2} autoComplete="name"/></label>}
        {mode==="setup"?<label className="kw-label">Owner email / login address<input className="kw-field mt-2" type="email" value={ownerEmail} onChange={e=>setOwnerEmail(e.target.value)} required autoComplete="username"/></label>:<label className="kw-label">{loginLabel}<input className="kw-field mt-2" type="text" value={loginId} onChange={e=>setLoginId(e.target.value.toUpperCase())} required autoComplete="username" placeholder={expectedId}/></label>}
        <label className="kw-label">Password<input className="kw-field mt-2" type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={mode==="setup"?12:1} autoComplete={mode==="setup"?"new-password":"current-password"}/>{mode==="setup"&&<span className="mt-1 block text-xs font-normal text-slate-500">Use at least 12 characters.</span>}</label>
        {mode==="login"&&accessMode!=="employee"&&<label className="kw-label">Authenticator code <span className="font-normal text-slate-400">(required after enrollment)</span><input className="kw-field mt-2 tracking-[0.35em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" value={totpCode} onChange={e=>setTotpCode(e.target.value.replace(/\D/g,"").slice(0,6))} placeholder="000000"/></label>}
        {mode==="setup"&&<label className="kw-label">One-time setup secret<input className="kw-field mt-2" type="password" value={secret} onChange={e=>setSecret(e.target.value)} required autoComplete="off"/><span className="mt-1 block text-xs font-normal text-slate-500">Matches the secret configured in Cloudflare. It is not saved in the browser.</span></label>}
        {mode==="login"&&(accessMode==="admin"||accessMode==="attendance")&&<section className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs font-bold text-slate-700">Select branch workspace</p><div className="mt-2 grid grid-cols-2 gap-2">{([{id:"branch-1",name:"Branch 1"},{id:"branch-2",name:"Branch 2"}] as const).map(item=><button key={item.id} type="button" aria-pressed={selectedBranch===item.id} onClick={()=>setSelectedBranch(item.id)} className={"rounded-lg border p-3 text-left text-sm font-semibold "+(selectedBranch===item.id?"border-slate-800 bg-white":"border-slate-200 bg-white/60")}>{item.name}{selectedBranch===item.id&&<span className="mt-1 block text-[10px] text-emerald-700">Selected</span>}</button>)}</div></section>}
        <button className="kw-button mt-2 w-full py-3.5" disabled={busy||(mode==="setup"&&setup?.bootstrapAvailable===false)}>{busy?"Please wait…":mode==="setup"?"Create owner account":accessMode==="attendance"?"Open attendance scanner":accessMode==="employee"?"Employee sign in":"Admin sign in"} <span aria-hidden="true">→</span></button>
      </form>}
      {mode==="login"&&stage==="signin"&&<button className="mt-5 text-sm font-semibold text-slate-500 hover:underline" onClick={()=>{setStage("choose");setError("");}}>← Back to portal selection</button>}
      {mode==="login"&&setup?.needsSetup&&<button className="mt-5 block text-sm font-semibold text-[#9b553a] hover:underline" onClick={()=>{setMode("setup");setStage("signin");setAccessMode("admin");setError("");}}>First-time owner setup</button>}
      {mode==="setup"&&<button className="mt-5 text-sm font-semibold text-[#9b553a] hover:underline" onClick={()=>{setMode("login");setStage("choose");setError("");}}>Back to sign in</button>}
      <p className="mt-8 text-xs leading-5 text-slate-400">Access is validated by the server against your account and authorized branch.</p>
    </div></section>
  </div></div>;
}

export function TotpEnrollment({onComplete,onLogout}:{onComplete:(user:User)=>void;onLogout:()=>void}) {
  const [secret,setSecret]=useState(""),[uri,setUri]=useState(""),[code,setCode]=useState("");
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    api<any>("auth/totp/setup",{method:"POST",body:jsonBody({})}).then(result=>{
      if(active){setSecret(result.secret);setUri(result.otpauthUri);}
    }).catch(e=>{if(active)setError(e instanceof Error?e.message:"Authenticator setup could not start.");})
     .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[]);
  const confirm=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError("");
    try{
      await api("auth/totp/confirm",{method:"POST",body:jsonBody({code})});
      const result=await api<any>("auth/me");
      onComplete(result.user as User);
    }catch(e){setError(e instanceof Error?e.message:"Authenticator code could not be verified.");}
    finally{setBusy(false);}
  };
  return <div className="grid min-h-screen place-items-center bg-slate-50 p-4"><div className={card+" w-full max-w-lg"}>
    <Brand/>
    <div className="mt-7 flex items-center gap-2"><ShieldCheck size={19} className="text-emerald-700"/><p className="text-xs font-bold uppercase tracking-widest text-emerald-800">Mandatory two-factor security</p></div>
    <h1 className="mt-3 text-2xl font-extrabold text-slate-900">Connect your authenticator</h1>
    <p className="mt-2 text-sm leading-6 text-slate-600">Use Aegis Authenticator or Microsoft Authenticator. This is an app-generated security code; it does not require a Google account.</p>
    {error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}
    {loading?<p className="mt-5 text-sm text-slate-500">Preparing secure authenticator setup…</p>:secret&&<>
      <div className="mt-5 rounded-xl border border-slate-200 p-4">
        <p className="text-xs font-bold text-slate-700">Manual setup key</p>
        <code className="mt-2 block break-all rounded-lg bg-slate-50 p-3 text-sm font-semibold tracking-wider">{secret}</code>
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={outline} onClick={()=>void navigator.clipboard.writeText(secret)}>Copy setup key</button><button type="button" className={outline} onClick={()=>void navigator.clipboard.writeText(uri)}>Copy authenticator URI</button></div>
        <p className="mt-3 text-xs leading-5 text-slate-500">In your authenticator app choose Add account → Enter setup key manually. Account: Kids World Workforce. Type: Time-based (TOTP). Digits: 6. Period: 30 seconds.</p>
      </div>
      <form className="mt-5 space-y-3" onSubmit={confirm}>
        <label className="block text-sm font-semibold">Enter the current six-digit authenticator code<input className={field+" mt-2 text-center text-xl tracking-[0.5em]"} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} required/></label>
        <button className={button+" w-full"} disabled={busy||code.length!==6}>{busy?"Verifying…":"Verify and enable authenticator"}</button>
      </form>
    </>}
    <button className="mt-4 w-full text-sm font-semibold text-slate-500" onClick={onLogout}>Sign out</button>
  </div></div>;
}

export function ChangePassword({onSave,onLogout}:{onSave:(a:string,b:string)=>Promise<void>;onLogout:()=>void}) {
  const [current,setCurrent]=useState(""),[next,setNext]=useState(""),[confirm,setConfirm]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const submit=async(e:React.FormEvent)=>{e.preventDefault();setError("");if(next.length<12){setError("New password must contain at least 12 characters.");return;}if(next!==confirm){setError("New passwords do not match.");return;}setBusy(true);try{await onSave(current,next);}catch(err){setError(err instanceof Error?err.message:"Unable to update password.");}finally{setBusy(false);}};
  return <div className="grid min-h-screen place-items-center bg-slate-50 p-4"><div className={card+" w-full max-w-md"}><Brand/><h1 className="mt-8 text-2xl font-extrabold text-slate-900">Change your initial password</h1><p className="mt-2 text-sm text-slate-500">For account security, you must set a new password before continuing.</p>{error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}<form onSubmit={submit} className="mt-6 space-y-4"><label className="block text-sm font-semibold">Current password<input className={field+" mt-2"} type="password" value={current} onChange={e=>setCurrent(e.target.value)} required/></label><label className="block text-sm font-semibold">New password<input className={field+" mt-2"} type="password" value={next} onChange={e=>setNext(e.target.value)} required minLength={12}/></label><label className="block text-sm font-semibold">Confirm new password<input className={field+" mt-2"} type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} required minLength={12}/></label><button className={button+" w-full"} disabled={busy}>{busy?"Saving…":"Update password"}</button></form><button className="mt-4 w-full text-sm font-semibold text-slate-500" onClick={onLogout}>Sign out</button></div></div>;
}
