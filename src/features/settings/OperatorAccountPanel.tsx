import { useEffect, useState } from "react";
import { Copy, RefreshCw, ShieldCheck, UserPlus, XCircle } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { Notice, field, button, outline, card } from "@/components/workforce/primitives";

type OperatorAccount = {
  userId:string;
  operatorCode:string;
  loginId:string;
  fullName:string;
  branch1Access:boolean;
  branch2Access:boolean;
  createdAt:string;
};

export function OperatorAccountPanel({onNotice}:{onNotice:(message:string)=>void}) {
  const [operator,setOperator]=useState<OperatorAccount|null>(null);
  const [name,setName]=useState("");
  const [branch1,setBranch1]=useState(true);
  const [branch2,setBranch2]=useState(true);
  const [temporaryPassword,setTemporaryPassword]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");

  const load=async()=>{
    setLoading(true);
    try{
      const result=await api<any>("operators");
      setOperator(result.operator||null);if(result.operator){setBranch1(Boolean(result.operator.branch1Access));setBranch2(Boolean(result.operator.branch2Access));}
    }catch(e){
      setError(e instanceof Error?e.message:"Operator account could not be loaded.");
    }finally{setLoading(false);}
  };

  useEffect(()=>{void load();},[]);

  const create=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError("");setTemporaryPassword("");
    try{
      const result=await api<any>("operators",{method:"POST",body:jsonBody({fullName:name,branch1Access:branch1,branch2Access:branch2})});
      setOperator(result.operator);
      setTemporaryPassword(String(result.temporaryPassword||""));
      setName("");
      onNotice("Dedicated attendance operator created. Copy the temporary password now.");
    }catch(e){
      setError(e instanceof Error?e.message:"Operator account could not be created.");
    }finally{setBusy(false);}
  };

  const saveAccess=async()=>{
    if(!operator)return;
    setBusy(true);setError("");
    try{
      await api("operators/"+operator.userId,{method:"PATCH",body:jsonBody({branch1Access:branch1,branch2Access:branch2})});
      setOperator({...operator,branch1Access:branch1,branch2Access:branch2});
      onNotice("Attendance operator branch access updated.");
    }catch(e){setError(e instanceof Error?e.message:"Branch permissions could not be saved.");}
    finally{setBusy(false);}
  };

  const revoke=async()=>{
    if(!operator||!window.confirm("Revoke this attendance operator account? Its active sessions will be ended immediately."))return;
    setBusy(true);setError("");
    try{
      await api("operators/"+operator.userId,{method:"DELETE"});
      setOperator(null);setTemporaryPassword("");
      onNotice("Attendance operator access revoked.");
    }catch(e){setError(e instanceof Error?e.message:"Operator account could not be revoked.");}
    finally{setBusy(false);}
  };

  return <section className={card+" space-y-4"}>
    <div className="flex items-start gap-3">
      <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><ShieldCheck size={19}/></span>
      <div className="min-w-0">
        <h2 className="font-bold text-slate-900">Dedicated attendance operator</h2>
        <p className="mt-1 text-xs leading-5 text-slate-500">This is a separate scanner-only account, not an employee login. One active operator can be authorized for either or both branches.</p>
      </div>
    </div>

    {error&&<Notice tone="error" message={error}/>}
    {loading?<p className="text-sm text-slate-500">Loading operator account…</p>:operator?<div className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-sm font-bold text-slate-900">{operator.fullName}</p><p className="mt-1 text-xs text-slate-500">Operator ID · {operator.operatorCode}</p><p className="mt-1 text-xs text-slate-500">Login ID · <strong>{operator.loginId}</strong></p></div>
        <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">Active</span>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm font-semibold"><input type="checkbox" checked={branch1} onChange={e=>setBranch1(e.target.checked)}/> Branch 1 access</label>
        <label className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm font-semibold"><input type="checkbox" checked={branch2} onChange={e=>setBranch2(e.target.checked)}/> Branch 2 access</label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy||(!branch1&&!branch2)} onClick={saveAccess}>Save branch access</button>
        <button type="button" className={outline+" border-rose-200 text-rose-700"} disabled={busy} onClick={revoke}><XCircle size={15}/> Revoke operator</button>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-500">The operator can only use the central scanner, change their own password and enroll an authenticator. They cannot open employee/payroll administration.</p>
    </div>:<form onSubmit={create} className="space-y-3 rounded-xl border border-slate-200 p-4">
      <p className="text-sm font-bold text-slate-900">Create the attendance operator account</p>
      <label className="block text-sm font-semibold">Operator full name<input className={field+" mt-1"} value={name} onChange={e=>setName(e.target.value)} minLength={2} maxLength={120} required placeholder="Attendance staff name"/></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm font-semibold"><input type="checkbox" checked={branch1} onChange={e=>setBranch1(e.target.checked)}/> Branch 1 access</label>
        <label className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm font-semibold"><input type="checkbox" checked={branch2} onChange={e=>setBranch2(e.target.checked)}/> Branch 2 access</label>
      </div>
      <button className={button} disabled={busy||(!branch1&&!branch2)}><UserPlus size={15}/>{busy?"Creating…":"Create operator account"}</button>
      <p className="text-xs leading-5 text-slate-500">The system generates a unique KW-ATT login ID and random temporary password. The operator must change the password and enroll an authenticator before using the scanner.</p>
    </form>}

    {temporaryPassword&&operator&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm font-bold text-amber-950">Temporary password — show once</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2 text-sm">{temporaryPassword}</code>
        <button type="button" className={outline} onClick={()=>{void navigator.clipboard.writeText(temporaryPassword);onNotice("Temporary password copied.");}}><Copy size={15}/> Copy</button>
      </div>
      <p className="mt-2 text-xs text-amber-900">Save this securely and give it directly to the operator. It will not be shown again.</p>
      <button type="button" className="mt-2 text-xs font-semibold text-amber-900 underline" onClick={()=>setTemporaryPassword("")}>Hide temporary password</button>
    </div>}

    <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
      <p className="text-xs text-slate-500">Admin can revoke access at any time.</p>
      <button type="button" className={outline} onClick={()=>void load()} disabled={loading||busy}><RefreshCw size={14}/> Refresh</button>
    </div>
  </section>;
}
