import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Brand, Notice, field, button, card } from "@/components/workforce/primitives";

export function Gate({onLogin,onBootstrap,setup,backendError}:{onLogin:(email:string,password:string)=>Promise<void>;onBootstrap:(v:any)=>Promise<void>;setup:any;backendError:string}) {
  const [mode,setMode]=useState("login"),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[fullName,setFullName]=useState(""),[secret,setSecret]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const submit=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError("");try{if(mode==="setup")await onBootstrap({email,password,fullName,bootstrapSecret:secret});else await onLogin(email,password);}catch(err){setError(err instanceof Error?err.message:"Unable to continue.");}finally{setBusy(false);}};
  return <div className="kw-auth-page"><div className="kw-auth-layout">
    <section className="kw-auth-story"><Brand/><div className="max-w-lg">
      <p className="kw-kicker">THE DAILY WORKSPACE</p>
      <h1 className="mt-5 text-4xl font-semibold leading-[1.12] tracking-tight text-white sm:text-5xl">A clearer view<br/><span className="text-[#dca58c]">of every shift.</span></h1>
      <p className="mt-5 max-w-md text-sm leading-7 text-slate-300">Attendance, employee records and time-off requests in one considered workspace for the Kids World team.</p>
      <div className="mt-9 border-t border-white/15 pt-6">
        <div className="flex items-start gap-3 py-2"><span className="kw-story-index">01</span><div><p className="text-sm font-semibold text-white">Reliable attendance records</p><p className="mt-1 text-xs text-slate-400">Server-timestamped punches with location evidence.</p></div></div>
        <div className="flex items-start gap-3 py-2"><span className="kw-story-index">02</span><div><p className="text-sm font-semibold text-white">One source of truth</p><p className="mt-1 text-xs text-slate-400">Employee accounts, requests and monthly reports.</p></div></div>
      </div>
    </div><div className="flex items-center gap-2 text-xs text-slate-400"><ShieldCheck size={16}/> Private access for authorized team members</div></section>
    <section className="kw-auth-form-wrap"><div className="w-full max-w-[410px]">
      <div className="mb-9 lg:hidden"><Brand/></div>
      <p className="kw-kicker kw-kicker-accent">{mode==="setup"?"FIRST-TIME CONFIGURATION":"TEAM ACCESS"}</p>
      <h2 className="mt-3 text-[28px] font-semibold tracking-tight text-slate-900 sm:text-[32px]">{mode==="setup"?"Set up the owner account":"Welcome back"}</h2>
      <p className="mt-2 text-sm leading-6 text-slate-500">{mode==="setup"?"Create the first administrator account for this business.":"Sign in with the credentials provided by your administrator."}</p>
      {backendError&&<div className="mt-5"><Notice tone="error" message={backendError}/></div>}
      {error&&<div className="mt-5"><Notice tone="error" message={error}/></div>}
      {mode==="setup"&&setup?.bootstrapAvailable===false&&<div className="mt-5"><Notice tone="error" message="The one-time BOOTSTRAP_SECRET has not been configured in Cloudflare."/></div>}
      <form onSubmit={submit} className="mt-7 space-y-4">
        {mode==="setup"&&<label className="kw-label">Owner name<input className="kw-field mt-2" value={fullName} onChange={e=>setFullName(e.target.value)} required minLength={2} autoComplete="name"/></label>}
        <label className="kw-label">Email address<input className="kw-field mt-2" type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="username"/></label>
        <label className="kw-label">Password<input className="kw-field mt-2" type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={mode==="setup"?12:1} autoComplete={mode==="setup"?"new-password":"current-password"}/>{mode==="setup"&&<span className="mt-1 block text-xs font-normal text-slate-500">Use at least 12 characters.</span>}</label>
        {mode==="setup"&&<label className="kw-label">One-time setup secret<input className="kw-field mt-2" type="password" value={secret} onChange={e=>setSecret(e.target.value)} required autoComplete="off"/><span className="mt-1 block text-xs font-normal text-slate-500">Matches the secret configured in Cloudflare. It is not saved in the browser.</span></label>}
        <button className="kw-button mt-2 w-full py-3.5" disabled={busy||(mode==="setup"&&setup?.bootstrapAvailable===false)}>{busy?"Please wait…":mode==="setup"?"Create owner account":"Sign in"} <span aria-hidden="true">→</span></button>
      </form>
      {setup?.needsSetup&&mode!=="setup"&&<button className="mt-5 text-sm font-semibold text-[#9b553a] hover:underline" onClick={()=>{setMode("setup");setError("");}}>First-time owner setup</button>}
      <p className="mt-8 text-xs leading-5 text-slate-400">No default credentials or sample employee records are included in this application.</p>
    </div></section>
  </div></div>;
}

export function ChangePassword({onSave,onLogout}:{onSave:(a:string,b:string)=>Promise<void>;onLogout:()=>void}) {
  const [current,setCurrent]=useState(""),[next,setNext]=useState(""),[confirm,setConfirm]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const submit=async(e:React.FormEvent)=>{e.preventDefault();setError("");if(next.length<12){setError("New password must contain at least 12 characters.");return;}if(next!==confirm){setError("New passwords do not match.");return;}setBusy(true);try{await onSave(current,next);}catch(err){setError(err instanceof Error?err.message:"Unable to update password.");}finally{setBusy(false);}};
  return <div className="grid min-h-screen place-items-center bg-slate-50 p-4"><div className={card+" w-full max-w-md"}><Brand/><h1 className="mt-8 text-2xl font-extrabold text-slate-900">Change your initial password</h1><p className="mt-2 text-sm text-slate-500">For account security, you must set a new password before continuing.</p>{error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}<form onSubmit={submit} className="mt-6 space-y-4"><label className="block text-sm font-semibold">Current password<input className={field+" mt-2"} type="password" value={current} onChange={e=>setCurrent(e.target.value)} required/></label><label className="block text-sm font-semibold">New password<input className={field+" mt-2"} type="password" value={next} onChange={e=>setNext(e.target.value)} required minLength={12}/></label><label className="block text-sm font-semibold">Confirm new password<input className={field+" mt-2"} type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} required minLength={12}/></label><button className={button+" w-full"} disabled={busy}>{busy?"Saving…":"Update password"}</button></form><button className="mt-4 w-full text-sm font-semibold text-slate-500" onClick={onLogout}>Sign out</button></div></div>;
}
