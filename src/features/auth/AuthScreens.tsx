import { useState } from "react";
import { ShieldCheck, Users, ScanLine, UserRound } from "lucide-react";
import { Brand, Notice, field, button, card } from "@/components/workforce/primitives";

type AccessMode = "attendance" | "employee" | "admin";

export function Gate({onLogin,onBootstrap,setup,backendError}:{onLogin:(email:string,password:string,accessMode:AccessMode,branchId:string)=>Promise<void>;onBootstrap:(v:any)=>Promise<void>;setup:any;backendError:string}) {
  const [mode,setMode]=useState<"login"|"setup">("login");
  const [accessMode,setAccessMode]=useState<AccessMode>("admin");
  const [selectedBranch,setSelectedBranch]=useState(()=>typeof window!=="undefined"?(window.localStorage.getItem("kw.activeBranchId")||"branch-1"):"branch-1");
  const [email,setEmail]=useState(""),[password,setPassword]=useState(""),[fullName,setFullName]=useState(""),[secret,setSecret]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const accessOptions=[
    {id:"attendance" as const,title:"Staff Attendance",detail:"Open the branch attendance scanner",Icon:ScanLine,classes:"border-emerald-200 bg-emerald-50 text-emerald-900"},
    {id:"employee" as const,title:"Employee",detail:"View your own attendance and reports",Icon:UserRound,classes:"border-blue-200 bg-blue-50 text-blue-900"},
    {id:"admin" as const,title:"Admin",detail:"Manage employees, branches and settings",Icon:Users,classes:"border-violet-200 bg-violet-50 text-violet-900"}
  ];
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError("");
    try{
      if(mode==="setup")await onBootstrap({email,password,fullName,bootstrapSecret:secret});
      else await onLogin(email,password,accessMode,selectedBranch);
    }catch(err){setError(err instanceof Error?err.message:"Unable to continue.");}
    finally{setBusy(false);}
  };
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
    <section className="kw-auth-form-wrap"><div className="w-full max-w-[430px]">
      <div className="mb-9 lg:hidden"><Brand/></div>
      <p className="kw-kicker kw-kicker-accent">{mode==="setup"?"FIRST-TIME CONFIGURATION":"CHOOSE YOUR WORKSPACE"}</p>
      <h2 className="mt-3 text-[28px] font-semibold tracking-tight text-slate-900 sm:text-[32px]">{mode==="setup"?"Set up the owner account":"Welcome back"}</h2>
      <p className="mt-2 text-sm leading-6 text-slate-500">{mode==="setup"?"Create the first administrator account for this business.":"Choose how you are accessing Kids World, then sign in with your assigned account."}</p>
      {mode==="login"&&<div className="mt-6 grid gap-2 sm:grid-cols-3">
        {accessOptions.map(({id,title,detail,Icon,classes})=><button key={id} type="button" aria-pressed={accessMode===id} onClick={()=>{setAccessMode(id);setError("");}} className={"min-w-0 rounded-2xl border p-3 text-left transition "+classes+(accessMode===id?" ring-2 ring-slate-800 ring-offset-2":" opacity-75 hover:opacity-100")}>
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/80"><Icon size={19}/></span>
          <span className="mt-2 block text-sm font-extrabold">{title}</span>
          <span className="mt-1 block text-[10px] leading-4 opacity-80">{detail}</span>
        </button>)}
      </div>}
      {mode==="login"&&<section className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">Select branch workspace</p><p className="mt-1 text-[11px] leading-4 text-slate-500">Admins choose the branch to manage. Employee and operator accounts remain tied to their assigned branch.</p></div>
          <span className="rounded-full bg-white px-2 py-1 text-[10px] font-bold text-slate-500">One shared database</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {([{id:"branch-1",name:"Branch 1",detail:"First workplace",tone:"blue"},{id:"branch-2",name:"Branch 2",detail:"Second workplace",tone:"violet"}] as const).map(item=><button key={item.id} type="button" aria-pressed={selectedBranch===item.id} onClick={()=>{setSelectedBranch(item.id);setError("");}} className={"rounded-xl border p-3 text-left transition "+(selectedBranch===item.id?"border-slate-800 bg-white ring-2 ring-slate-800/10":"border-slate-200 bg-white/60 hover:bg-white")}>
            <span className={"block text-sm font-extrabold "+(item.tone==="blue"?"text-blue-800":"text-violet-800")}>{item.name}</span>
            <span className="mt-1 block text-[11px] text-slate-500">{item.detail}</span>
            {selectedBranch===item.id&&<span className="mt-2 block text-[10px] font-bold text-emerald-700">Selected</span>}
          </button>)}
        </div>
      </section>}
      {backendError&&<div className="mt-5"><Notice tone="error" message={backendError}/></div>}
      {error&&<div className="mt-5"><Notice tone="error" message={error}/></div>}
      {mode==="setup"&&setup?.bootstrapAvailable===false&&<div className="mt-5"><Notice tone="error" message="The one-time BOOTSTRAP_SECRET has not been configured in Cloudflare."/></div>}
      <form onSubmit={submit} className="mt-7 space-y-4">
        {mode==="setup"&&<label className="kw-label">Owner name<input className="kw-field mt-2" value={fullName} onChange={e=>setFullName(e.target.value)} required minLength={2} autoComplete="name"/></label>}
        <label className="kw-label">Email address<input className="kw-field mt-2" type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="username"/></label>
        <label className="kw-label">Password<input className="kw-field mt-2" type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={mode==="setup"?12:1} autoComplete={mode==="setup"?"new-password":"current-password"}/>{mode==="setup"&&<span className="mt-1 block text-xs font-normal text-slate-500">Use at least 12 characters.</span>}</label>
        {mode==="setup"&&<label className="kw-label">One-time setup secret<input className="kw-field mt-2" type="password" value={secret} onChange={e=>setSecret(e.target.value)} required autoComplete="off"/><span className="mt-1 block text-xs font-normal text-slate-500">Matches the secret configured in Cloudflare. It is not saved in the browser.</span></label>}
        <button className="kw-button mt-2 w-full py-3.5" disabled={busy||(mode==="setup"&&setup?.bootstrapAvailable===false)}>{busy?"Please wait…":mode==="setup"?"Create owner account":accessMode==="attendance"?"Open staff attendance":accessMode==="employee"?"Employee sign in":"Admin sign in"} <span aria-hidden="true">→</span></button>
      </form>
      {mode==="login"&&setup?.needsSetup&&<button className="mt-5 text-sm font-semibold text-[#9b553a] hover:underline" onClick={()=>{setMode("setup");setAccessMode("admin");setError("");}}>First-time owner setup</button>}
      {mode==="setup"&&<button className="mt-5 text-sm font-semibold text-[#9b553a] hover:underline" onClick={()=>{setMode("login");setError("");}}>Back to sign in</button>}
      <p className="mt-8 text-xs leading-5 text-slate-400">Access is checked against the role and branch permissions on your account.</p>
    </div></section>
  </div></div>;
}

export function ChangePassword({onSave,onLogout}:{onSave:(a:string,b:string)=>Promise<void>;onLogout:()=>void}) {
  const [current,setCurrent]=useState(""),[next,setNext]=useState(""),[confirm,setConfirm]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const submit=async(e:React.FormEvent)=>{e.preventDefault();setError("");if(next.length<12){setError("New password must contain at least 12 characters.");return;}if(next!==confirm){setError("New passwords do not match.");return;}setBusy(true);try{await onSave(current,next);}catch(err){setError(err instanceof Error?err.message:"Unable to update password.");}finally{setBusy(false);}};
  return <div className="grid min-h-screen place-items-center bg-slate-50 p-4"><div className={card+" w-full max-w-md"}><Brand/><h1 className="mt-8 text-2xl font-extrabold text-slate-900">Change your initial password</h1><p className="mt-2 text-sm text-slate-500">For account security, you must set a new password before continuing.</p>{error&&<div className="mt-4"><Notice tone="error" message={error}/></div>}<form onSubmit={submit} className="mt-6 space-y-4"><label className="block text-sm font-semibold">Current password<input className={field+" mt-2"} type="password" value={current} onChange={e=>setCurrent(e.target.value)} required/></label><label className="block text-sm font-semibold">New password<input className={field+" mt-2"} type="password" value={next} onChange={e=>setNext(e.target.value)} required minLength={12}/></label><label className="block text-sm font-semibold">Confirm new password<input className={field+" mt-2"} type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} required minLength={12}/></label><button className={button+" w-full"} disabled={busy}>{busy?"Saving…":"Update password"}</button></form><button className="mt-4 w-full text-sm font-semibold text-slate-500" onClick={onLogout}>Sign out</button></div></div>;
}
