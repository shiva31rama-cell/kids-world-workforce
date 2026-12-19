import { useState } from "react";
import { MapPin, Clock3, CalendarDays, ShieldCheck, LocateFixed } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { captureBestLocation } from "@/lib/location";
import { Notice, field, button, outline, card } from "@/components/workforce/primitives";

type SettingsForm = {
  shopName: string;
  latitude: string;
  longitude: string;
  radiusMeters: number;
  maxAccuracyMeters: number;
  shiftStart: string;
  lateGraceMinutes: number;
};

export function SettingsPanel({data,onSaved}:{data:any;onSaved:()=>void}) {
  const [busy,setBusy]=useState(false),[locating,setLocating]=useState(false),[error,setError]=useState("");
  const [locationMessage,setLocationMessage]=useState("");
  const [locationAccuracy,setLocationAccuracy]=useState<number|null>(null);
  const [weekly,setWeekly]=useState<string[]>(data.weeklyHolidays||["Sunday"]);
  const [form,setForm]=useState<SettingsForm>({
    shopName:data.shopName||"Kids World",
    latitude:data.latitude==null?"":String(data.latitude),
    longitude:data.longitude==null?"":String(data.longitude),
    radiusMeters:Number(data.radiusMeters??100),
    maxAccuracyMeters:Number(data.maxAccuracyMeters??35),
    shiftStart:data.shiftStart||"09:00",
    lateGraceMinutes:Number(data.lateGraceMinutes??10),
  });
  const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  const update=<K extends keyof SettingsForm>(key:K,value:SettingsForm[K])=>setForm(current=>({...current,[key]:value}));

  const useCurrent=async()=>{
    setError("");setLocationMessage("Waiting for a precise GPS fix… keep Location/GPS enabled and stay outdoors.");
    setLocationAccuracy(null);setLocating(true);
    const requiredAccuracy=Math.max(1,Number(form.maxAccuracyMeters)||35);
    try{
      const fix=await captureBestLocation(45000,requiredAccuracy,(accuracy)=>setLocationMessage(`Improving GPS accuracy… best reading ±${accuracy} m; this workplace requires ±${requiredAccuracy} m or better.`));
      if(fix.accuracy>requiredAccuracy){
        throw new Error(`This device only achieved GPS accuracy of about ±${Math.round(fix.accuracy)} m; the configured limit is ±${requiredAccuracy} m. The workplace pin was not changed. Move outdoors and retry, or enter verified workplace coordinates manually.`);
      }
      update("latitude",String(fix.latitude));
      update("longitude",String(fix.longitude));
      setLocationAccuracy(Math.round(fix.accuracy));
      setLocationMessage(`Coordinates captured with estimated accuracy ±${Math.round(fix.accuracy)} m. Verify the pin is exactly at the workplace before saving.`);
    }catch(err){
      setError(err instanceof Error?err.message:"Could not read this device's location.");
      setLocationMessage("");
    }finally{setLocating(false);}
  };

  const save=async(e:React.FormEvent<HTMLFormElement>)=>{
    e.preventDefault();setBusy(true);setError("");
    const lat=form.latitude.trim(),lng=form.longitude.trim();
    if((lat==="")!==(lng==="")){setError("Enter both workplace latitude and longitude, or clear both.");setBusy(false);return;}
    if(form.radiusMeters<=form.maxAccuracyMeters){
      setError("The geofence radius must be larger than the maximum GPS accuracy. For example, use a 200 m radius with a 50 m accuracy limit.");
      setBusy(false);return;
    }
    try{
      await api("settings",{method:"PATCH",body:jsonBody({
        shopName:form.shopName,
        latitude:lat===""?null:Number(lat),
        longitude:lng===""?null:Number(lng),
        radiusMeters:form.radiusMeters,
        maxAccuracyMeters:form.maxAccuracyMeters,
        shiftStart:form.shiftStart,
        lateGraceMinutes:form.lateGraceMinutes,
        weeklyHolidays:weekly
      })});
      onSaved();
    }catch(err){setError(err instanceof Error?err.message:"Settings could not be saved.");}
    finally{setBusy(false);}
  };

  return <form className={card+" space-y-6"} onSubmit={save}>
    <div>
      <p className="text-xs font-bold uppercase tracking-widest text-blue-700">Workplace configuration</p>
      <h2 className="mt-1 text-xl font-extrabold text-slate-900">Attendance settings</h2>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">Set the one workplace location used by the central Admin scanner, then define how close the Admin device must be and what GPS quality is acceptable.</p>
    </div>
    {error&&<Notice tone="error" message={error}/>}

    <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-blue-50 text-blue-700"><MapPin size={18}/></span>
        <div><h3 className="font-bold text-slate-900">1. Workplace location</h3><p className="text-xs text-slate-500">Enter the actual workplace coordinates.</p></div>
      </div>
      <label className="mt-4 block text-sm font-semibold">Business / workplace name
        <input name="shopName" className={field+" mt-1"} value={form.shopName} onChange={e=>update("shopName",e.target.value)} required/>
      </label>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">Latitude
          <input id="shop-latitude" name="latitude" type="number" step="any" className={field+" mt-1"} value={form.latitude} onChange={e=>update("latitude",e.target.value)} placeholder="Example: 16.5"/>
        </label>
        <label className="text-sm font-semibold">Longitude
          <input id="shop-longitude" name="longitude" type="number" step="any" className={field+" mt-1"} value={form.longitude} onChange={e=>update("longitude",e.target.value)} placeholder="Example: 81.5"/>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className={outline} onClick={useCurrent} disabled={locating}><LocateFixed size={16}/>{locating?"Finding best GPS fix…":"Use this device's location"}</button>
        {locationAccuracy!==null&&<span className={locationAccuracy<=Number(form.maxAccuracyMeters)?"text-xs font-semibold text-emerald-700":"text-xs font-semibold text-amber-700"}>GPS estimate: ±{locationAccuracy} m</span>}
      </div>
      {locationMessage&&<p className="mt-2 text-xs leading-5 text-slate-600">{locationMessage}</p>}
      <p className="mt-2 text-xs leading-5 text-slate-500">Stand at the workplace when capturing this point. The coordinates become the centre of the attendance geofence. GPS uncertainty (± metres) is different from distance to the workplace. Verify this pin on a map before saving; you can paste verified latitude and longitude when the phone cannot get a precise fix.</p>
    </section>

    <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><ShieldCheck size={18}/></span>
        <div><h3 className="font-bold text-slate-900">2. Attendance location rules</h3><p className="text-xs text-slate-500">These values control GPS acceptance.</p></div>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold">Allowed workplace radius (metres)
          <input name="radiusMeters" type="number" min="25" max="1000" className={field+" mt-1"} value={form.radiusMeters} onChange={e=>update("radiusMeters",Number(e.target.value))} required/>
          <span className="mt-1 block text-xs font-normal leading-5 text-slate-500">How far from the saved workplace centre the Admin device may be. A larger radius is more permissive.</span>
        </label>
        <label className="text-sm font-semibold">Maximum GPS uncertainty (metres)
          <input name="maxAccuracyMeters" type="number" min="5" max="200" className={field+" mt-1"} value={form.maxAccuracyMeters} onChange={e=>update("maxAccuracyMeters",Number(e.target.value))} required/>
          <span className="mt-1 block text-xs font-normal leading-5 text-slate-500">The phone must report this accuracy or better. Lower is stricter; higher accepts less precise GPS.</span>
        </label>
      </div>
      <div className="mt-3 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">
        <strong>Important:</strong> The maximum GPS uncertainty must be smaller than the workplace radius. Example: 200 m radius and 50 m uncertainty. Do not increase these values blindly; a larger radius weakens the location boundary.
      </div>
    </section>

    <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-violet-50 text-violet-700"><Clock3 size={18}/></span>
        <div><h3 className="font-bold text-slate-900">3. Shift and holidays</h3><p className="text-xs text-slate-500">Used for late status and monthly reports.</p></div>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold">Shift start time
          <input name="shiftStart" type="time" className={field+" mt-1"} value={form.shiftStart} onChange={e=>update("shiftStart",e.target.value)} required/>
          <span className="mt-1 block text-xs font-normal leading-5 text-slate-500">Check-ins after this time plus the grace period are marked late.</span>
        </label>
        <label className="text-sm font-semibold">Late grace period (minutes)
          <input name="lateGraceMinutes" type="number" min="0" max="180" className={field+" mt-1"} value={form.lateGraceMinutes} onChange={e=>update("lateGraceMinutes",Number(e.target.value))} required/>
          <span className="mt-1 block text-xs font-normal leading-5 text-slate-500">Extra minutes allowed after shift start before a check-in is marked late.</span>
        </label>
      </div>
      <div className="mt-4">
        <p className="flex items-center gap-2 text-sm font-semibold"><CalendarDays size={16}/> Weekly holidays</p>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {days.map(day=><label key={day} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm">
            <input type="checkbox" checked={weekly.includes(day)} onChange={e=>setWeekly(old=>e.target.checked?[...old,day]:old.filter(x=>x!==day))}/>{day}
          </label>)}
        </div>
      </div>
    </section>

    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
      <p className="text-xs text-slate-400">Timezone: Asia/Kolkata</p>
      <button className={button} disabled={busy||locating}>{busy?"Saving settings…":"Save attendance settings"}</button>
    </div>
  </form>;
}