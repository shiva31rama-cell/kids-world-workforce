import { Fingerprint } from "lucide-react";

export const field = "kw-field";
export const button = "kw-button";
export const outline = "kw-button-secondary";
export const card = "kw-panel";

export const todayKey = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone:"Asia/Kolkata", year:"numeric", month:"2-digit", day:"2-digit" }).formatToParts(new Date());
  const values:Record<string,string> = {};
  parts.forEach(part => { values[part.type] = part.value; });
  return values.year + "-" + values.month + "-" + values.day;
};
export const monthKey = () => todayKey().slice(0,7);
export const labelDate = (value:string) => value ? new Date(value+"T12:00:00Z").toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}) : "—";
export const labelTime = (value:string) => value ? new Date(value).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"}) : "—";

export function Notice({message,tone="info"}:{message:string;tone?:string}) {
  if(!message) return null;
  const cls=tone==="error"?"kw-notice kw-notice-error":tone==="success"?"kw-notice kw-notice-success":"kw-notice";
  return <div role="status" className={cls}>{message}</div>;
}
export function Brand() {
  return <div className="flex items-center gap-3">
    <div className="kw-brand-mark"><Fingerprint size={21} strokeWidth={2.1}/></div>
    <div><div className="text-[17px] font-extrabold tracking-[0.11em] text-slate-900">KIDS WORLD</div><div className="mt-0.5 text-[9px] font-bold tracking-[0.19em] text-slate-500">WORKFORCE MANAGEMENT</div></div>
  </div>;
}
export function StatusPill({value}:{value:string}) {
  const good=["Present","Checked out","approved"].includes(value);
  const bad=["rejected","Absent"].includes(value);
  const warn=["Late","On leave","pending","Not checked in","Holiday","Late · Checked out"].includes(value);
  return <span className={"kw-status "+(good?"kw-status-good":bad?"kw-status-bad":warn?"kw-status-warn":"kw-status-neutral")}>{value}</span>;
}
