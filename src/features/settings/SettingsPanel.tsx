import { useState } from "react";
import { MapPin } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { Notice, field, button, outline, card } from "@/components/workforce/primitives";

export function SettingsPanel({data,onSaved}:{data:any;onSaved:()=>void}) {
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
