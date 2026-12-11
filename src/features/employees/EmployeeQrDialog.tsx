import { useEffect, useState } from "react";
import { Download, LoaderCircle, X } from "lucide-react";
import { Notice, button, outline } from "@/components/workforce/primitives";

declare global {
  interface Window {
    qrcode?: (typeNumber:number,errorCorrectionLevel:"L"|"M"|"Q"|"H")=>{
      addData(data:string):void;
      make():void;
      createSvgTag(options?:{cellSize?:number;margin?:number;scalable?:boolean}):string;
    };
  }
}

let loader:Promise<void>|null=null;
async function loadQrFactory(){
  if(window.qrcode)return;
  if(!loader){
    loader=new Promise<void>((resolve,reject)=>{
      const script=document.createElement("script");
      script.src="https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.js";
      script.async=true;script.dataset.kwQrcode="true";
      script.onload=()=>resolve();
      script.onerror=()=>{loader=null;reject(new Error("QR generator could not be loaded. Check your internet connection."));};
      document.head.appendChild(script);
    });
  }
  await loader;
  if(!window.qrcode)throw new Error("QR generator did not initialize.");
}

export function EmployeeQrDialog({employee,onClose}:{employee:{fullName:string;employeeCode:string;qrValue:string}|null;onClose:()=>void}){
  const [src,setSrc]=useState("");const [error,setError]=useState("");const [loading,setLoading]=useState(false);
  useEffect(()=>{
    let active=true;
    if(!employee)return;
    setLoading(true);setError("");setSrc("");
    void (async()=>{
      try{
        await loadQrFactory();
        const qr=window.qrcode!(0,"M");qr.addData(employee.qrValue);qr.make();
        const svg=qr.createSvgTag({cellSize:6,margin:4,scalable:true});
        if(active)setSrc("data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg));
      }catch(e){if(active)setError(e instanceof Error?e.message:"QR code generation failed.");}
      finally{if(active)setLoading(false);}
    })();
    return()=>{active=false;};
  },[employee]);
  if(!employee)return null;
  return <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-slate-950/55 p-4">
    <div className="my-6 w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
      <div className="flex items-start justify-between">
        <div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Employee identity badge</p><h2 className="mt-1 text-xl font-extrabold text-slate-900">{employee.fullName}</h2><p className="mt-1 text-sm text-slate-500">{employee.employeeCode}</p></div>
        <button className="rounded-xl p-2 hover:bg-slate-100" onClick={onClose} aria-label="Close QR dialog"><X size={19}/></button>
      </div>
      <div className="mt-5 grid min-h-64 place-items-center rounded-2xl bg-slate-50 p-5">
        {loading?<LoaderCircle className="animate-spin text-slate-400" size={28}/>:src?<img src={src} alt={"Unique attendance QR for "+employee.employeeCode} className="h-56 w-56"/>:<Notice tone="error" message={error}/>}
      </div>
      <p className="mt-4 text-xs leading-5 text-slate-500">This QR contains a revocable attendance credential. Generating a replacement invalidates the previous badge. Keep it private and show it only to the authorized operator.</p>
      <div className="mt-5 flex justify-end gap-2"><button className={outline} onClick={onClose}>Close</button>{src&&<a className={button} href={src} download={employee.employeeCode+"-attendance-qr.svg"}><Download size={15}/> Download QR</a>}</div>
    </div>
  </div>;
}
