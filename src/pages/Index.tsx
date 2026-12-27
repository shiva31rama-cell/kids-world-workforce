import { useEffect, useRef, useState } from "react";
import { WorkplaceLocationSetup } from "@/features/settings/WorkplaceLocationSetup";
import {
  Activity, ArrowDownToLine, CalendarDays, Camera, Check, CheckCircle2, Clock3, Database, ScanLine,
  FileBarChart, LayoutDashboard, LogOut, MapPin, Menu, Plus, Search, Settings,
  ShieldCheck, Trash2, UserRound, Users, X, XCircle
} from "lucide-react";
import * as XLSX from "xlsx";
import { api, jsonBody } from "@/lib/api";
import { APP_BUILD_ID, APP_BUILD_COMMIT } from "@/lib/build-info";
import { extractFaceDescriptorsFromSamples } from "@/lib/face-recognition";
import { Gate, ChangePassword } from "@/features/auth/AuthScreens";
import { EmployeeRequestForm, EmployeeWorkflowRequestForm } from "@/features/attendance/AttendanceActions";
import { SettingsPanel } from "@/features/settings/SettingsPanel";
import { AttendanceDataManagement } from "@/features/admin/AttendanceDataManagement";
import { AttendanceScanner } from "@/features/attendance/AttendanceScanner";
import { EmployeePayrollActions } from "@/features/payroll/EmployeePayrollActions";
import { EmployeeAdvanceRequestForm } from "@/features/payroll/EmployeeAdvanceRequestForm";
import { Brand, Notice, StatusPill, card, button, outline, field, todayKey, monthKey, labelDate, labelTime } from "@/components/workforce/primitives";
import type { User, Row } from "@/types/workforce";

const PROFILE_PHOTO_MAX_BYTES = 700 * 1024;

/**
 * Front/primary employee photos are limited to 700 KB by the upload API.
 * Large camera and gallery photos are resized and converted to JPEG in the
 * browser before they are selected for saving. Face-angle samples and
 * supporting documents keep their own separate size limits.
 */
async function compressProfilePhoto(file: File): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type.toLowerCase())) {
    throw new Error("Choose a JPEG, PNG or WebP photo.");
  }
  if (file.size <= PROFILE_PHOTO_MAX_BYTES) return file;

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The selected photo could not be opened. Choose another image."));
      image.src = objectUrl;
    });

    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error("The selected photo has invalid image dimensions.");
    }

    const maxDimension = 1800;
    const initialScale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    let width = Math.max(1, Math.round(image.naturalWidth * initialScale));
    let height = Math.max(1, Math.round(image.naturalHeight * initialScale));
    let quality = 0.88;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Photo compression is unavailable in this browser.");

    for (let attempt = 0; attempt < 16; attempt += 1) {
      canvas.width = width;
      canvas.height = height;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => result
            ? resolve(result)
            : reject(new Error("The browser could not compress this photo.")),
          "image/jpeg",
          quality,
        );
      });

      if (blob.size <= PROFILE_PHOTO_MAX_BYTES) {
        const dot = file.name.lastIndexOf(".");
        const baseName = (dot > 0 ? file.name.slice(0, dot) : file.name) || "employee-photo";
        return new File([blob], baseName + ".jpg", {
          type: "image/jpeg",
          lastModified: Date.now(),
        });
      }

      if (quality > 0.64) {
        quality = Math.max(0.64, quality - 0.08);
      } else {
        const shrink = Math.min(0.88, Math.max(0.68, Math.sqrt(PROFILE_PHOTO_MAX_BYTES / blob.size) * 0.92));
        const nextWidth = Math.max(1, Math.floor(width * shrink));
        const nextHeight = Math.max(1, Math.floor(height * shrink));
        if (nextWidth === width && nextHeight === height) break;
        width = nextWidth;
        height = nextHeight;
        quality = 0.82;
      }
    }

    throw new Error("This photo could not be reduced below 700 KB. Please choose another photo.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

type ReportPeriod = "daily" | "weekly" | "monthly";
function reportRange(period:ReportPeriod,month:string,anchor:string):{startDate:string;endDate:string}{
  if(period==="monthly"){
    const [year,monthNumber]=month.split("-").map(Number);
    const lastDay=new Date(Date.UTC(year,monthNumber,0)).getUTCDate();
    return {startDate:month+"-01",endDate:month+"-"+String(lastDay).padStart(2,"0")};
  }
  const [year,monthNumber,day]=anchor.split("-").map(Number);
  const selected=new Date(Date.UTC(year,monthNumber-1,day));
  if(period==="daily")return {startDate:anchor,endDate:anchor};
  const mondayOffset=(selected.getUTCDay()+6)%7;
  selected.setUTCDate(selected.getUTCDate()-mondayOffset);
  const startDate=selected.toISOString().slice(0,10);
  selected.setUTCDate(selected.getUTCDate()+6);
  return {startDate,endDate:selected.toISOString().slice(0,10)};
}

export default function Index() {
  const [user,setUser]=useState<User|null>(null),[setup,setSetup]=useState<any>(null),[booting,setBooting]=useState(true),[backendError,setBackendError]=useState("");
  const [page,setPage]=useState("Overview"),[mobileOpen,setMobileOpen]=useState(false),[payload,setPayload]=useState<any>(null),[loading,setLoading]=useState(false),[pageError,setPageError]=useState(""),[notice,setNotice]=useState("");
  const [showLocationSetup,setShowLocationSetup]=useState(false);
  const [date,setDate]=useState(todayKey()),[month,setMonth]=useState(monthKey()),[reportPeriod,setReportPeriod]=useState<ReportPeriod>("monthly"),[reportAnchorDate,setReportAnchorDate]=useState(todayKey()),[reportCategoryFilter,setReportCategoryFilter]=useState("all"),[reload,setReload]=useState(0);
  const [branches,setBranches]=useState<Row[]>([]),[activeBranchId,setActiveBranchId]=useState(()=>typeof window!=="undefined"?(window.localStorage.getItem("kw.activeBranchId")||"branch-1"):"branch-1");
  const [employeeSearch,setEmployeeSearch]=useState(""),[employeeCategoryFilter,setEmployeeCategoryFilter]=useState("all"),[activityView,setActivityView]=useState<"active"|"trash">("active"),[employeeModal,setEmployeeModal]=useState(false),[editing,setEditing]=useState<Row|null>(null),[selectedEmployee,setSelectedEmployee]=useState<Row|null>(null),[selectedReportEmployee,setSelectedReportEmployee]=useState<Row|null>(null),[attendanceTarget,setAttendanceTarget]=useState<Row|null>(null),[correctionTarget,setCorrectionTarget]=useState<Row|null>(null),[correctionCheckIn,setCorrectionCheckIn]=useState(""),[correctionCheckOut,setCorrectionCheckOut]=useState(""),[correctionReason,setCorrectionReason]=useState(""),[correcting,setCorrecting]=useState(false),[manualAttendanceTarget,setManualAttendanceTarget]=useState<Row|null>(null),[manualAttendanceEventType,setManualAttendanceEventType]=useState<"check_in"|"check_out">("check_in"),[manualAttendanceTime,setManualAttendanceTime]=useState(""),[manualAttendanceReason,setManualAttendanceReason]=useState(""),[manualAttendanceSaving,setManualAttendanceSaving]=useState(false),[saving,setSaving]=useState(false),[formError,setFormError]=useState("");
  const [employeeMedia,setEmployeeMedia]=useState<{samples:Row[];documents:Row[]}>({samples:[],documents:[]}),[employeeMediaLoading,setEmployeeMediaLoading]=useState(false),[showFaceSamples,setShowFaceSamples]=useState(false);
  const [employeeForm,setEmployeeForm]=useState({employeeCode:"",fullName:"",email:"",phone:"",address:"",designation:"Store Associate",joinedOn:todayKey(),dailyWage:"0",status:"active",initialPassword:"",branchId:"branch-1",staffCategory:"service",staffSubcategory:"",employmentType:"full_time",shiftStartOverride:"",shiftEndOverride:"",lateDeductionOverride:""});
  const [profileFile,setProfileFile]=useState<File|null>(null),[profilePreviewUrl,setProfilePreviewUrl]=useState(""),[compressingProfile,setCompressingProfile]=useState(false),[documentFiles,setDocumentFiles]=useState<File[]>([]),[faceSampleFiles,setFaceSampleFiles]=useState<File[]>([]),[faceSamplePreviewUrls,setFaceSamplePreviewUrls]=useState<string[]>([]),[faceConsentConfirmed,setFaceConsentConfirmed]=useState(false);
  const profileUploadInput=useRef<HTMLInputElement>(null),profileCameraInput=useRef<HTMLInputElement>(null),faceSamplesUploadInput=useRef<HTMLInputElement>(null),faceSampleCameraInput=useRef<HTMLInputElement>(null),documentUploadInput=useRef<HTMLInputElement>(null),documentCameraInput=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(!profileFile){setProfilePreviewUrl("");return;}const url=URL.createObjectURL(profileFile);setProfilePreviewUrl(url);return()=>URL.revokeObjectURL(url);},[profileFile]);
  useEffect(()=>{const urls=faceSampleFiles.map(file=>URL.createObjectURL(file));setFaceSamplePreviewUrls(urls);return()=>urls.forEach(url=>URL.revokeObjectURL(url));},[faceSampleFiles]);
  useEffect(()=>{
    if(!selectedEmployee){setEmployeeMedia({samples:[],documents:[]});setEmployeeMediaLoading(false);setShowFaceSamples(false);return;}
    let active=true;setEmployeeMediaLoading(true);setShowFaceSamples(false);
    Promise.all([
      api<any>("employees/"+selectedEmployee.id+"/face-samples"),
      api<any>("employees/"+selectedEmployee.id+"/documents")
    ]).then(([sampleResult,documentResult])=>{
      if(active)setEmployeeMedia({samples:sampleResult.samples||[],documents:documentResult.documents||[]});
    }).catch(error=>{
      if(active)setPageError(error instanceof Error?error.message:"Employee images and documents could not be loaded.");
    }).finally(()=>{if(active)setEmployeeMediaLoading(false);});
    return()=>{active=false;};
  },[selectedEmployee?.id,reload]);
  useEffect(()=>{if(!user||user.role!=="admin"||user.mustChangePassword)return;let active=true;api<any>("branches").then(result=>{if(!active)return;const available=Array.isArray(result.branches)?result.branches:[];setBranches(available);const stored=typeof window!=="undefined"?window.localStorage.getItem("kw.activeBranchId"):null;const selected=available.some((item:Row)=>item.id===stored)?stored:available[0]?.id||"branch-1";setActiveBranchId(selected);if(typeof window!=="undefined")window.localStorage.setItem("kw.activeBranchId",selected);}).catch(error=>{if(active)setPageError(error instanceof Error?error.message:"Branch workspaces could not be loaded.");});return()=>{active=false;};},[user?.id,user?.role,user?.mustChangePassword]);
  useEffect(()=>{if(user?.role==="admin"&&typeof window!=="undefined"&&activeBranchId)window.localStorage.setItem("kw.activeBranchId",activeBranchId);},[activeBranchId,user?.role]);
  useEffect(()=>{let active=true;(async()=>{try{const status=await api<any>("setup/status");if(!active)return;setSetup(status);try{const result=await api<any>("auth/me");if(active)setUser(result.user);setPage(result.user.role==="admin"?"Overview":"My Attendance");}catch{ /* No existing session: show sign-in. */ } }catch(e){if(active)setBackendError(e instanceof Error?e.message:"Backend could not be reached.");}finally{if(active)setBooting(false);}})();return()=>{active=false;};},[]);
  useEffect(()=>{if(!user||user.mustChangePassword)return;let active=true;setLoading(true);setPayload(null);setPageError("");
    const run=async()=>{try{
      let result:any=null;
      if(page==="Overview"&&user.role==="admin"){const [dashboard,team]=await Promise.all([api<any>("dashboard"),api<any>("employees")]);const metrics=dashboard.metrics||{};result={...dashboard,metrics:{totalEmployees:Number(metrics.totalEmployees||0),present:Number(metrics.present||0),checkedOut:Number(metrics.checkedOut||0),onLeave:Number(metrics.onLeave||0),notCheckedIn:Number(metrics.notCheckedIn||0),pendingRequests:Number(metrics.pendingRequests||0)},attendance:Array.isArray(dashboard.attendance)?dashboard.attendance:[],activity:Array.isArray(dashboard.activity)?dashboard.activity:[],team:Array.isArray(team.employees)?team.employees:[]};}
      else if(page==="Employees"||page==="Team Directory")result=await api("employees");
      else if(page==="Attendance")result=await api("attendance?date="+encodeURIComponent(date)+((user.role==="admin"||user.canOperateAttendance)?"&roster=1":""));
      else if(page==="My Attendance"){
        const [attendanceResult,reportResult]=await Promise.all([
          api<any>("attendance?date="+encodeURIComponent(date)),
          api<any>("reports/monthly?month="+encodeURIComponent(month))
        ]);
        result={...attendanceResult,employeeSummary:reportResult.reports?.[0]||null,reportMonth:reportResult.month};
      }
      else if(page==="Requests"||page==="My Requests")result=await api("requests");
      else if(page==="Holidays")result=await api("holidays");
      else if(page==="Settings")result=await api("settings");
      else if(page==="Trash")result=await api("trash");
      else if(page==="Reports"||page==="Monthly Report"){
        if(user.role==="admin"){
          const range=reportRange(reportPeriod,month,reportAnchorDate);
          result=await api("reports/monthly?startDate="+encodeURIComponent(range.startDate)+"&endDate="+encodeURIComponent(range.endDate));
        }else result=await api("reports/monthly?month="+encodeURIComponent(month));
      }
      else if(page==="Activity"){const [activeActivity,trashedActivity,deletionHistory]=await Promise.all([api<any>("activity"),api<any>("activity/trash"),api<any>("activity/deletion-history")]);result={activity:activeActivity.activity||[],activityTrash:trashedActivity.activity||[],activityDeletionHistory:deletionHistory.records||[]};}
      if(active)setPayload(result);
    }catch(e){if(active)setPageError(e instanceof Error?e.message:"Unable to load this page.");}finally{if(active)setLoading(false);}};
    run();
    let timer:any=null;let visibilityHandler:(()=>void)|null=null;if(page==="Overview"&&user.role==="admin"){visibilityHandler=()=>{if(document.visibilityState==="visible")void run();};timer=setInterval(visibilityHandler,180000);document.addEventListener("visibilitychange",visibilityHandler);}
    return()=>{active=false;if(timer)clearInterval(timer);if(visibilityHandler)document.removeEventListener("visibilitychange",visibilityHandler);};
  },[user,page,date,month,reload,activeBranchId,reportPeriod,reportAnchorDate]);
  useEffect(()=>{
    if(user?.role==="admin"&&page==="Overview"&&payload&&payload.configured===false)setShowLocationSetup(true);
    if(payload?.configured===true)setShowLocationSetup(false);
  },[user?.role,page,payload?.configured,activeBranchId]);
  const refresh=()=>setReload(x=>x+1);
  const navigateTo=(nextPage:string)=>{setPageError("");setPayload(null);setLoading(true);if(nextPage===page)setReload(x=>x+1);else setPage(nextPage);};
  const showNotice=(value:string)=>{setNotice(value);setTimeout(()=>setNotice(""),3500);};
  const chooseProfilePhoto=async(file:File|null)=>{
    if(!file){setProfileFile(null);return;}
    setProfileFile(null);
    setCompressingProfile(true);
    setFormError("");
    try{
      const optimized=await compressProfilePhoto(file);
      setProfileFile(optimized);
      const sizeKb=Math.ceil(optimized.size/1024);
      const originalKb=Math.ceil(file.size/1024);
      showNotice(file.size>PROFILE_PHOTO_MAX_BYTES
        ?`Front photo compressed from ${originalKb} KB to ${sizeKb} KB.`
        :`Front photo ready (${sizeKb} KB).`);
    }catch(error){
      setProfileFile(null);
      setFormError(error instanceof Error?error.message:"The front photo could not be prepared.");
    }finally{
      setCompressingProfile(false);
    }
  };
  const login=async(email:string,password:string,accessMode:"attendance"|"employee"|"admin",selectedBranchId:string)=>{const result=await api<any>("auth/login",{method:"POST",body:jsonBody({email,password})});const signedIn=result.user as User;if(accessMode==="admin"&&signedIn.role!=="admin")throw new Error("This account is not an administrator account. Choose Employee or Staff Attendance.");if(accessMode==="employee"&&signedIn.role!=="employee")throw new Error("This is an administrator account. Choose Admin or Staff Attendance.");if(accessMode==="attendance"&&signedIn.role!=="admin"&&!signedIn.canOperateAttendance)throw new Error("This employee has not been authorized as the attendance operator. Ask the Admin to grant Staff Attendance access.");const resolvedBranchId=signedIn.role==="admin"?selectedBranchId:signedIn.branchId;if(!resolvedBranchId)throw new Error("Your employee account has not been assigned to a branch. Ask the Admin to assign Branch 1 or Branch 2.");window.localStorage.setItem("kw.activeBranchId",resolvedBranchId);setActiveBranchId(resolvedBranchId);setUser(signedIn);setPage(accessMode==="attendance"?"Scanner":signedIn.role==="admin"?"Overview":"My Attendance");};
  const bootstrap=async(value:any)=>{const result=await api<any>("setup/bootstrap",{method:"POST",body:jsonBody(value)});setUser(result.user);setPage("Overview");};
  const logout=async()=>{try{await api("auth/logout",{method:"POST",body:"{}"});}catch{}setUser(null);setPayload(null);setPage("Overview");};
  const changePassword=async(currentPassword:string,newPassword:string)=>{await api("auth/change-password",{method:"POST",body:jsonBody({currentPassword,newPassword})});setUser(u=>u?{...u,mustChangePassword:false}:u);showNotice("Password updated successfully.");};
  const startEdit=(employee?:Row)=>{setEditing(employee||null);setEmployeeForm(employee?{employeeCode:employee.employee_code,fullName:employee.full_name,email:employee.email,phone:employee.phone||"",address:employee.address||"",designation:employee.designation||"Employee",joinedOn:employee.joined_on,dailyWage:String((Number(employee.daily_wage_paise||0)/100).toFixed(2)),status:employee.status==="inactive"?"inactive":"active",initialPassword:"",branchId:employee.branch_id||activeBranchId,staffCategory:employee.staff_category||"service",staffSubcategory:employee.staff_subcategory||"",employmentType:employee.employment_type||"full_time",shiftStartOverride:employee.shift_start_override||"",shiftEndOverride:employee.shift_end_override||"",lateDeductionOverride:employee.late_deduction_override_paise==null?"":String((Number(employee.late_deduction_override_paise)/100).toFixed(2))}:{employeeCode:"",fullName:"",email:"",phone:"",address:"",designation:"Store Associate",joinedOn:todayKey(),dailyWage:"0",status:"active",initialPassword:"",branchId:activeBranchId,staffCategory:"service",staffSubcategory:"",employmentType:"full_time",shiftStartOverride:"",shiftEndOverride:"",lateDeductionOverride:""});setProfileFile(null);setCompressingProfile(false);setDocumentFiles([]);setFaceSampleFiles([]);setFaceConsentConfirmed(false);setFormError("");setEmployeeModal(true);};
  const saveEmployee=async(e:React.FormEvent)=>{e.preventDefault();if(editing&&employeeForm.branchId!==String(editing.branch_id||"")){const target=branches.find((item:Row)=>item.id===employeeForm.branchId);if(!window.confirm("Transfer "+editing.full_name+" to "+(target?.name||"the selected branch")+"? New attendance and requests will use the new branch. Existing attendance history will remain in the branch where it was recorded."))return;}setSaving(true);setFormError("");try{
    if(compressingProfile)throw new Error("Wait for the front photo compression to finish.");
    if(profileFile&&profileFile.size>PROFILE_PHOTO_MAX_BYTES)throw new Error("The front photo must be 700 KB or smaller.");
    if(!editing&&!profileFile)throw new Error("Select the employee's front profile photo.");
    if(employeeForm.status==="inactive"&&faceSampleFiles.length)throw new Error("Face samples cannot be enrolled while the employee is Inactive. Set their status to Active first.");
    const wantsFaceEnrollment=employeeForm.status==="active"&&Boolean(profileFile||faceSampleFiles.length);
    if(wantsFaceEnrollment&&faceSampleFiles.length<2)throw new Error("Add two side photos: select the left view first and the right view second.");
    if(wantsFaceEnrollment&&!faceConsentConfirmed)throw new Error("Confirm the employee's informed face-matching consent before enrollment.");
    if(faceSampleFiles.length>4)throw new Error("Select no more than four side-view face photos.");
    if(faceSampleFiles.some(file=>file.size>5*1024*1024))throw new Error("Each face photo must be 5 MB or smaller.");
    if(documentFiles.length>10)throw new Error("Upload no more than 10 supporting documents at a time.");
    if(documentFiles.some(file=>file.size>5*1024*1024))throw new Error("Each supporting document must be 5 MB or smaller.");
    let faceDescriptors:number[][]=[];
    if(wantsFaceEnrollment){
      let primarySample:Blob;
      if(profileFile)primarySample=profileFile;
      else if(editing?.profile_image_key){
        const response=await fetch("/api/files?key="+encodeURIComponent(editing.profile_image_key),{credentials:"same-origin",cache:"no-store"});
        if(!response.ok)throw new Error("Could not load the saved front profile photo. Upload it again and retry.");
        primarySample=await response.blob();
      }else throw new Error("Upload or select a front profile photo before enrolling face matching.");
      faceDescriptors=await extractFaceDescriptorsFromSamples([primarySample,...faceSampleFiles]);
    }
    let employeeId=editing?.id;
    if(editing){await api("employees/"+editing.id,{method:"PATCH",body:jsonBody({...employeeForm})});if(employeeForm.branchId!==activeBranchId&&typeof window!=="undefined"){window.localStorage.setItem("kw.activeBranchId",employeeForm.branchId);setActiveBranchId(employeeForm.branchId);setSelectedEmployee(null);}}
    else{
      const created=await api<any>("employees",{method:"POST",body:jsonBody(employeeForm)});
      employeeId=created.employee.id;
      setEditing({id:employeeId,employee_code:created.employee.employeeCode,full_name:created.employee.fullName,email:created.employee.email,phone:created.employee.phone,address:created.employee.address||"",designation:created.employee.designation,joined_on:created.employee.joinedOn,daily_wage_paise:created.employee.dailyWagePaise,status:created.employee.status,branch_id:created.employee.branchId,profile_image_key:null,face_enrolled:0,face_sample_count:0} as Row);
    }
    try{
      if(profileFile&&employeeId){
        const form=new FormData();form.append("purpose","profile");form.append("employeeId",employeeId);form.append("file",profileFile);
        await api("files",{method:"POST",body:form});
      }
      if(faceDescriptors.length&&employeeId){
        const additionalSamples:{storageKey:string;viewType:string;descriptor:number[]}[]=[];
        for(let index=0;index<faceSampleFiles.length;index+=1){
          const viewType=index===0?"left":index===1?"right":"other";
          const upload=new FormData();upload.append("purpose","face-sample");upload.append("employeeId",employeeId);upload.append("viewType",viewType);upload.append("file",faceSampleFiles[index]);
          const uploaded=await api<any>("files",{method:"POST",body:upload});
          if(!uploaded?.key)throw new Error("Cloud storage did not return a saved key for the "+viewType+" view.");
          additionalSamples.push({storageKey:uploaded.key,viewType,descriptor:faceDescriptors[index+1]});
        }
        const enrolled=await api<any>("employees/"+employeeId+"/face-template",{method:"POST",body:jsonBody({descriptor:faceDescriptors[0],samples:additionalSamples,consentConfirmed:true})});
        if(!enrolled?.enrolled||Number(enrolled.savedViews)<3)throw new Error("The server did not confirm all three face references.");
        const refreshed=await api<any>("employees");
        const savedEmployee=(refreshed.employees||[]).find((row:Row)=>row.id===employeeId);
        if(!savedEmployee?.face_enrolled||Number(savedEmployee.face_sample_count)<3)throw new Error("Photos were sent, but the saved front/left/right references could not be verified. Keep this form open and retry.");
      }
      for(const file of documentFiles){
        if(!employeeId)throw new Error("Employee ID is missing; supporting documents were not saved.");
        const form=new FormData();form.append("purpose","employee-document");form.append("employeeId",employeeId);form.append("file",file);
        await api("files",{method:"POST",body:form});
      }
    }catch(uploadError){
      const detail=uploadError instanceof Error?uploadError.message:"unknown upload error";
      throw new Error("Employee details may already be saved, but one or more photos or documents were not confirmed: "+detail+" Your selections are still in this form. Correct the issue and press Save again; the existing employee record will be updated rather than duplicated.");
    }
    setEmployeeModal(false);setEditing(null);setProfileFile(null);setDocumentFiles([]);setFaceSampleFiles([]);setFaceConsentConfirmed(false);
    showNotice(faceDescriptors.length?"Employee and front/left/right face photos saved and verified.":editing?"Employee details and supporting documents saved.":"Employee registered. Save face references when ready.");
    refresh();
  }catch(err){setFormError(err instanceof Error?err.message:"Employee could not be saved.");}finally{setSaving(false);}};  const enrollFace=(employee:Row)=>{
    if(!employee.profile_image_key){setPageError("Upload a clear employee profile photo before face enrollment.");return;}
    setFormError("Select at least two additional face samples below, confirm the employee consent, then choose Save changes to complete multi-sample enrollment.");
    document.getElementById("employee-face-samples")?.scrollIntoView({behavior:"smooth",block:"center"});
    document.getElementById("employee-face-samples")?.focus();
  };
  const setAttendanceOperator=async(employee:Row,grant:boolean)=>{
    try{
      await api("employees/"+employee.id+"/operator",{method:grant?"PUT":"DELETE",body:grant?"{}":"{}"});
      setEditing(current=>current&&current.id===employee.id?{...current,can_operate_attendance:grant?1:0}:current);
      showNotice(grant?"Staff Attendance access granted for this branch.":"Staff Attendance access revoked for this branch.");
      refresh();
    }catch(error){setFormError(error instanceof Error?error.message:"Attendance operator access could not be changed.");}
  };
  const restoreEmployee=async(id:string)=>{
    try{
      const result=await api<any>("employees/"+id+"/restore",{method:"POST",body:"{}"});
      showNotice(result.status==="inactive"
        ?"Employee restored as inactive. Set the status to Active in Edit when they return."
        :"Employee restored. Re-enrol their face reference before using attendance.");
      refresh();
    }catch(e){setPageError(e instanceof Error?e.message:"Could not restore employee.");}
  };
  const restoreHoliday=async(id:string)=>{
    try{await api("holidays/"+id+"/restore",{method:"POST",body:"{}"});showNotice("Holiday restored.");refresh();}
    catch(e){setPageError(e instanceof Error?e.message:"Could not restore holiday.");}
  };
  const moveActivityToTrash=async(id:string)=>{
    if(!window.confirm("Move this activity record to Trash? You can restore it later."))return;
    try{await api("activity/"+id,{method:"DELETE"});showNotice("Activity record moved to Trash.");refresh();}
    catch(e){setPageError(e instanceof Error?e.message:"Activity record could not be moved to Trash.");}
  };
  const restoreActivity=async(id:string)=>{
    try{await api("activity/"+id+"/restore",{method:"POST",body:"{}"});showNotice("Activity record restored.");refresh();}
    catch(e){setPageError(e instanceof Error?e.message:"Activity record could not be restored.");}
  };
  const permanentlyDeleteActivity=async(row:Row)=>{
    const confirmation=window.prompt("This permanently removes one activity log. Type DELETE ACTIVITY to continue.");
    if(confirmation!=="DELETE ACTIVITY")return;
    const reason=window.prompt("Enter a reason of at least 12 characters. A separate deletion audit will be retained.")||"";
    if(reason.trim().length<12){setPageError("Permanent deletion cancelled: enter a reason of at least 12 characters.");return;}
    if(!window.confirm("Final confirmation: permanently delete this trashed activity record?"))return;
    try{await api("activity/"+row.id+"/permanent",{method:"DELETE",body:jsonBody({confirmation,reason:reason.trim()})});showNotice("Activity record permanently deleted. A deletion audit was retained.");refresh();}
    catch(e){setPageError(e instanceof Error?e.message:"Activity record could not be permanently deleted.");}
  };
  const deactivate=async(id:string)=>{if(!window.confirm("Move this employee to Trash? Login and face attendance will be disabled, but attendance history will be retained until permanent deletion."))return;try{await api("employees/"+id,{method:"DELETE"});setEmployeeModal(false);setSelectedEmployee(null);showNotice("Employee moved to Trash. Their previous Active/Inactive status is preserved.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Unable to move employee to Trash.");}};
  const permanentlyDeleteEmployee=async(employee:Row)=>{
    const typedCode=window.prompt("This permanently removes the employee, their attendance history, leave requests, documents, profile photo and biometric data. Type the employee ID exactly to continue: "+employee.employee_code);
    if(typedCode!==employee.employee_code)return;
    const reason=window.prompt("Enter the reason for permanent deletion (at least 12 characters).")||"";
    if(reason.trim().length<12){setPageError("Permanent deletion cancelled: enter a reason of at least 12 characters.");return;}
    if(!window.confirm("Final confirmation: permanently delete "+employee.full_name+" ("+employee.employee_code+") and all linked records? This cannot be undone."))return;
    try{
      const result=await api<any>("employees/"+employee.id+"/permanent",{method:"DELETE",body:jsonBody({confirmation:typedCode,reason:reason.trim()})});
      showNotice(result.mediaCleanupPending?"Employee permanently deleted. "+result.mediaObjectsQueued+" private media cleanup job(s) were queued; some still need retry. The deletion audit was retained.":"Employee permanently deleted. "+result.mediaObjectsQueued+" private media object(s) were queued for cleanup, and no pending cleanup jobs remain. The deletion audit was retained.");
      refresh();
    }catch(e){setPageError(e instanceof Error?e.message:"Employee could not be permanently deleted.");}
  };
  const permanentlyDeleteHoliday=async(holiday:Row)=>{
    const confirmation=window.prompt("Permanently delete holiday "+holiday.name+" ("+holiday.holiday_date+")? Type DELETE HOLIDAY to continue.");
    if(confirmation!=="DELETE HOLIDAY")return;
    const reason=window.prompt("Enter the reason for permanent deletion (at least 12 characters).")||"";
    if(reason.trim().length<12){setPageError("Permanent deletion cancelled: enter a reason of at least 12 characters.");return;}
    if(!window.confirm("Final confirmation: permanently delete this holiday record?"))return;
    try{
      await api("holidays/"+holiday.id+"/permanent",{method:"DELETE",body:jsonBody({confirmation,reason:reason.trim()})});
      showNotice("Holiday permanently deleted. The deletion audit was retained.");
      refresh();
    }catch(e){setPageError(e instanceof Error?e.message:"Holiday could not be permanently deleted.");}
  };
  const openCorrection=(row:Row)=>{
    const localClock=(value:string|null)=>value?new Date(value).toLocaleTimeString("en-GB",{timeZone:"Asia/Kolkata",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}):"";
    setCorrectionTarget(row);setCorrectionCheckIn(localClock(row.check_in_at));setCorrectionCheckOut(localClock(row.check_out_at));setCorrectionReason("");
  };
  const submitCorrection=async(e:React.FormEvent)=>{
    e.preventDefault();if(!correctionTarget)return;
    if(correctionReason.trim().length<12){setPageError("Enter a correction reason of at least 12 characters.");return;}
    setCorrecting(true);setPageError("");
    try{
      await api("attendance/"+correctionTarget.attendance_id+"/correct",{method:"POST",body:jsonBody({checkInTime:correctionCheckIn,checkOutTime:correctionCheckOut||null,reason:correctionReason.trim()})});
      setCorrectionTarget(null);setCorrectionReason("");showNotice("Attendance time corrected and audit record saved.");refresh();
    }catch(e){setPageError(e instanceof Error?e.message:"Attendance could not be corrected.");}
    finally{setCorrecting(false);}
  };
  const openManualAttendance=(row:Row)=>{
    if(date!==todayKey()){setPageError("Manual fallback can only be recorded for the current business date.");return;}
    if(row.check_in_at&&row.check_out_at){showNotice("This employee has completed both attendance events today.");return;}
    const kind: "check_in"|"check_out"=row.check_in_at?"check_out":"check_in";
    const timezone=String(payload?.timezone||"Asia/Kolkata");
    const clock=new Date().toLocaleTimeString("en-GB",{timeZone:timezone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
    setManualAttendanceTarget(row);setManualAttendanceEventType(kind);setManualAttendanceTime(clock);setManualAttendanceReason("");setPageError("");
  };
  const submitManualAttendance=async(e:React.FormEvent)=>{
    e.preventDefault();if(!manualAttendanceTarget)return;
    if(manualAttendanceReason.trim().length<12){setPageError("Enter a reason of at least 12 characters for manual attendance.");return;}
    setManualAttendanceSaving(true);setPageError("");
    try{
      const result=await api<any>("attendance/manual",{method:"POST",body:jsonBody({employeeId:manualAttendanceTarget.employee_id,eventType:manualAttendanceEventType,time:manualAttendanceTime,workDate:date,reason:manualAttendanceReason.trim()})});
      setManualAttendanceTarget(null);setManualAttendanceReason("");showNotice(result.message||"Manual attendance saved and audited.");refresh();
    }catch(e){setPageError(e instanceof Error?e.message:"Manual attendance could not be saved.");}
    finally{setManualAttendanceSaving(false);}
  };
  if(booting)return <div className="grid min-h-screen place-items-center bg-slate-50 text-sm font-semibold text-slate-500">Connecting to Kids World secure workspace…</div>;
  if(!user)return <Gate setup={setup} backendError={backendError} onLogin={login} onBootstrap={bootstrap}/>;
  if(user.mustChangePassword)return <ChangePassword onSave={changePassword} onLogout={logout}/>;

  const admin=user.role==="admin";
  const canManageAttendance=admin||Boolean(user.canOperateAttendance);
  const navigation=admin?[
    ["Overview",LayoutDashboard],["Employees",Users],["Team Directory",Users],["Scanner",ScanLine],["Attendance",Clock3],["Requests",CalendarDays],["Holidays",CalendarDays],["Reports",FileBarChart],["Settings",Settings],["Trash",Trash2],["Attendance cleanup",Database],["Activity",Activity]
  ] as const:[
    ...(user.canOperateAttendance?[["Attendance",Clock3] as const,["Scanner",ScanLine] as const]:[]),
    ["My Attendance",Clock3],["My Requests",CalendarDays],["Monthly Report",FileBarChart],["My Profile",UserRound]
  ] as const;
  const heading=page==="Overview"?"Business overview":page==="Employees"?"Employee management":page==="Team Directory"?"Team directory":page==="Attendance"?"Attendance records":page==="Scanner"?"Central attendance scanner":page==="My Attendance"?"My attendance":page==="Requests"?"Leave and absence requests":page==="My Requests"?"My requests":page==="Holidays"?"Holiday calendar":page==="Reports"?"Monthly attendance report":page==="Monthly Report"?"My attendance history":page==="Settings"?"Business settings":page==="Trash"?"Trash and restore":page==="Attendance cleanup"?"Attendance cleanup":"Activity log";

  const reportRows=(payload?.reports||[]).filter((row:Row)=>reportCategoryFilter==="all"||row.staffCategory===reportCategoryFilter);
  const exportReport=()=>{if(!reportRows.length){showNotice("There are no report rows to export.");return;}const rows=reportRows.map((r:Row)=>({Employee:r.employeeName,EmployeeID:r.employeeCode,Designation:r.designation,Category:r.staffCategory,Subcategory:r.staffSubcategory,EmploymentType:r.employmentType,Present:r.presentDays,Late:r.lateDays,Leave:r.leaveDays,Excused:r.excusedAbsenceDays,Absent:r.absentDays,WorkingDays:r.workingDays,Attendance:r.attendancePercentage===null?"N/A":r.attendancePercentage+"%",DailyWageINR:Number(r.dailyWagePaise||0)/100,EarnedWagesINR:Number(r.earnedWagesPaise||0)/100,OvertimeMinutes:r.overtimeMinutes,OvertimeINR:Number(r.overtimePaise||0)/100,LateDeductionINR:Number(r.lateDeductionPaise||0)/100,AdvanceINR:Number(r.advancePaise||0)/100,AdjustmentsAddedINR:Number(r.adjustmentAdditionsPaise||0)/100,AdjustmentsDeductedINR:Number(r.adjustmentDeductionsPaise||0)/100,NetPayINR:Number(r.netPayPaise||0)/100}));const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Workforce payroll");const range=reportRange(reportPeriod,month,reportAnchorDate);XLSX.writeFile(wb,"kids-world-"+reportPeriod+"-report-"+range.startDate+"-to-"+range.endDate+".xlsx");};
  const exportDaily=()=>{const rows=(payload?.attendance||[]).map((r:Row)=>({Employee:r.full_name,EmployeeID:r.employee_code,Date:date,Status:r.status,CheckIn:r.check_in_at||"",CheckOut:r.check_out_at||"",Latitude:r.check_in_latitude??"",Longitude:r.check_in_longitude??"",GPSAccuracy:r.check_in_accuracy??"",CheckInMethod:r.check_in_method||"legacy",CheckOutMethod:r.check_out_method||"",ManualCheckInReason:r.check_in_manual_reason||"",ManualCheckOutReason:r.check_out_manual_reason||""}));const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Daily attendance");XLSX.writeFile(wb,"kids-world-daily-"+date+".xlsx");};
  const activityRows=activityView==="trash"?(payload?.activityTrash||[]):(payload?.activity||[]);
  const exportActivityBackup=()=>{const rows=activityRows;if(!rows.length){showNotice("No activity records to export.");return;}const blob=new Blob([JSON.stringify(rows,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="kids-world-activity-backup-"+todayKey()+".json";a.click();URL.revokeObjectURL(url);};

  return <div className="min-h-screen bg-slate-50 text-slate-800">
    {showLocationSetup&&admin&&<WorkplaceLocationSetup branchName={branches.find((item:Row)=>item.id===activeBranchId)?.name||"selected branch"} onSaved={()=>{setShowLocationSetup(false);showNotice("Workplace GPS pin saved for this branch.");refresh();}} onOpenSettings={()=>{setShowLocationSetup(false);navigateTo("Settings");}} onDismiss={()=>setShowLocationSetup(false)}/>} 
    {mobileOpen&&<button aria-label="Close navigation" className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden" onClick={()=>setMobileOpen(false)}/>}
    <aside className={"kw-sidebar fixed inset-y-0 left-0 z-40 flex w-[264px] flex-col overflow-y-auto overscroll-contain border-r border-slate-200 bg-white px-5 py-6 transition-transform lg:translate-x-0 "+(mobileOpen?"translate-x-0":"-translate-x-full")}>
      <Brand/>
      <div className="mt-8 rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold uppercase tracking-wider text-blue-800"><span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-500"/> LIVE WORKSPACE <span className="ml-1 font-medium normal-case tracking-normal text-blue-600">· {admin?"OWNER":"EMPLOYEE"}</span></div>
      <div className="mt-7 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">Workspace</div>
      <nav className="mt-3 grid gap-1">
        {navigation.map(([name,Icon])=><button key={name} onClick={()=>{if(name==="Activity")setActivityView("active");if(name==="Scanner")setAttendanceTarget(null);navigateTo(name);setMobileOpen(false);}} className={"flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold transition "+(page===name?"bg-blue-700 text-white shadow-md shadow-blue-900/15":"text-slate-600 hover:bg-slate-100 hover:text-slate-900")}><Icon size={18}/>{name}</button>)}
      </nav>
      <div className="mt-auto rounded-2xl bg-slate-50 p-4"><div className="flex items-center gap-2 text-sm font-bold text-slate-800"><ShieldCheck size={17} className="text-emerald-600"/> Protected workspace</div><p className="mt-2 text-xs leading-5 text-slate-500">Personal attendance records are visible only to the employee and authorized administrators.</p></div>
    </aside>
    <main className="min-h-screen w-full min-w-0 overflow-x-clip lg:pl-[264px]">
      <header className="sticky top-0 z-20 flex h-[64px] sm:h-[74px] min-w-0 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur sm:px-7">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3"><button type="button" aria-label="Open navigation" className="shrink-0 rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={()=>setMobileOpen(true)}><Menu size={21}/></button><div className="min-w-0"><p className="truncate text-[10px] font-semibold text-slate-400 sm:text-xs">KIDS WORLD / WORKFORCE</p><h1 className="mt-0.5 truncate text-base font-extrabold tracking-tight text-slate-900 sm:text-lg">{heading}</h1><p className="mt-0.5 truncate text-[9px] leading-3 text-slate-400" title={APP_BUILD_ID}>Build {APP_BUILD_COMMIT}</p></div></div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">{admin&&<label className="hidden sm:flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-semibold text-slate-600">Branch<select aria-label="Active branch workspace" className="max-w-[132px] bg-transparent font-bold text-slate-900 outline-none" value={activeBranchId} onChange={e=>{setActiveBranchId(e.target.value);setPayload(null);setPageError("");}}>{branches.map((item:Row)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}<button type="button" onClick={logout} aria-label="Sign out" title="Sign out" className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 sm:px-3 sm:text-sm"><LogOut size={16}/><span className="hidden min-[380px]:inline">Sign out</span></button><div className="hidden text-right sm:block"><p className="text-sm font-bold text-slate-800">{user.fullName}</p><p className="text-xs capitalize text-slate-400">{user.role}{user.employeeCode?" · "+user.employeeCode:""}</p></div><div className="hidden h-10 w-10 place-items-center rounded-full bg-blue-100 text-sm font-extrabold text-blue-800 sm:grid">{user.fullName.split(" ").map(x=>x[0]).slice(0,2).join("")}</div></div>
      </header>
      <div className="mx-auto w-full max-w-[1540px] min-w-0 p-3 sm:p-6 xl:p-8">
        {notice&&<div className="mb-5"><Notice tone="success" message={notice}/></div>}
        {pageError&&<div className="mb-5"><Notice tone="error" message={pageError}/></div>}
        {(admin||user.branchName)&&<div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900"><ShieldCheck size={15}/><span>{admin?<><strong>{branches.find((item:Row)=>item.id===activeBranchId)?.name||"Branch workspace"}</strong> · {Number(branches.find((item:Row)=>item.id===activeBranchId)?.active_employee_count||0)} active employees · Only this branch's operational records are shown.</>:<>Your account is assigned to <strong>{user.branchName}</strong>. Your attendance and requests belong to this branch.</>}</span>{admin&&<label className="ml-auto flex items-center gap-2 font-semibold sm:hidden">Switch<select aria-label="Switch branch workspace" className="rounded-lg border border-blue-200 bg-white px-2 py-1 font-bold" value={activeBranchId} onChange={e=>{setActiveBranchId(e.target.value);setPayload(null);setPageError("");}}>{branches.map((item:Row)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}</div>}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm text-slate-500">{admin?"Monitor your store team and attendance activity.":"Check in, submit requests and review your own records."}</p></div><div className="flex items-center gap-2">{admin&&page==="Overview"&&<button className={button} onClick={()=>navigateTo("Employees")}><Plus size={15}/> Add employee</button>}<span className="hidden rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 sm:inline-flex"><span className="mr-2 mt-1 h-1.5 w-1.5 rounded-full bg-emerald-500"/> Live mode</span><button className={outline} onClick={refresh}><Activity size={15}/> Refresh</button></div></div>
        {loading&&!payload?<div className={card+" py-16 text-center text-sm text-slate-500"}>Loading secure records…</div>:null}
        {!loading&&!payload&&page==="Overview"&&admin?<section className={card+" py-10 text-center"}><p className="text-sm font-bold text-slate-800">The overview could not be loaded.</p><p className="mt-2 text-xs text-slate-500">{pageError||"The dashboard returned no data. Try refreshing."}</p><button type="button" className={button+" mt-4"} onClick={refresh}>Retry overview</button></section>:null}
        {!loading&&page==="Overview"&&admin&&payload&&<section>
          {!payload.configured&&<div className="mb-5"><Notice tone="error" message="Shop location is not configured. Open Settings and enter the real shop latitude, longitude and geofence radius before employees can check in."/></div>}
          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3 xl:grid-cols-5">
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
              <button className={outline} onClick={()=>navigateTo("Team Directory")}>Open team directory <span aria-hidden="true">→</span></button>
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
              <div className="flex items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Waiting to check in</h2><p className="mt-1 text-xs text-slate-500">Employees remain here until a check-in is successfully recorded.</p></div><span className="rounded-full bg-amber-50 px-3 py-1 text-sm font-bold text-amber-800">{(payload.attendance||[]).filter((r:Row)=>r.status==="Not checked in").length}</span></div>
              <div className="mt-4 divide-y divide-slate-100">
                {(payload.attendance||[]).filter((r:Row)=>r.status==="Not checked in").map((r:Row)=><div key={r.employee_id} className="flex flex-col items-start gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0 w-full"><p className="break-words text-sm font-semibold text-slate-800">{r.full_name}</p><p className="mt-1 text-xs text-slate-400">{r.employee_code} · {r.designation}</p></div><StatusPill value="Not checked in"/></div>)}
                {!payload.attendance.length&&<p className="py-8 text-center text-sm text-slate-400">No active employees have been registered.</p>}
                {payload.attendance.length>0&&!(payload.attendance||[]).some((r:Row)=>r.status==="Not checked in")&&<p className="py-6 text-center text-sm text-emerald-700">Everyone eligible has checked in, is on leave, or is covered by a holiday.</p>}
              </div>
            </div>
            <div className={card}>
              <div className="flex items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Present today</h2><p className="mt-1 text-xs text-slate-500">Includes employees who have already checked out.</p></div><span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800">{(payload.attendance||[]).filter((r:Row)=>Boolean(r.check_in_at)).length}</span></div>
              <div className="mt-4 divide-y divide-slate-100">
                {(payload.attendance||[]).filter((r:Row)=>Boolean(r.check_in_at)).map((r:Row)=><div key={r.employee_id} className="flex flex-col items-start gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0 w-full"><p className="break-words text-sm font-semibold text-slate-800">{r.full_name}</p><p className="mt-1 break-words text-xs text-slate-400">{r.employee_code} · In {labelTime(r.check_in_at)} · Out {labelTime(r.check_out_at)}</p></div><StatusPill value={r.status}/></div>)}
                {!(payload.attendance||[]).some((r:Row)=>Boolean(r.check_in_at))&&<p className="py-6 text-center text-sm text-slate-400">No successful check-ins recorded yet.</p>}
              </div>
              {(payload.attendance||[]).some((r:Row)=>!r.check_in_at&&(r.status==="On leave"||r.status==="Holiday"))&&<div className="mt-4 border-t border-slate-100 pt-3"><p className="text-xs font-semibold text-slate-500">Not expected to check in today</p><div className="mt-2 flex flex-wrap gap-2">{(payload.attendance||[]).filter((r:Row)=>!r.check_in_at&&(r.status==="On leave"||r.status==="Holiday")).map((r:Row)=><span key={r.employee_id} className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">{r.full_name} · {r.status}</span>)}</div></div>}
            </div>
            <div className={card+" xl:col-span-2"}><div className="flex items-center justify-between gap-3"><h2 className="font-bold text-slate-900">Recent activity</h2><button type="button" className="text-xs font-bold text-blue-700" onClick={()=>{setActivityView("active");navigateTo("Activity");}}>Manage activity →</button></div><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{(payload.activity||[]).map((a:Row)=><div key={a.id} className="flex gap-3"><span className="mt-1 grid h-7 w-7 flex-none place-items-center rounded-full bg-blue-50 text-blue-700"><Activity size={14}/></span><div className="min-w-0"><p className="text-sm font-semibold text-slate-700">{a.action}</p><p className="mt-0.5 text-xs text-slate-400">{a.actor_name} · {labelTime(a.created_at)}</p></div></div>)}{!payload.activity?.length&&<p className="text-sm text-slate-400">Activity will appear here.</p>}</div></div>
            <div className="flex justify-end xl:col-span-2"><button className={outline} onClick={()=>navigateTo("Attendance")}>View full attendance records →</button></div>
          </div>
        </section>}

        {page==="Team Directory"&&admin&&payload&&<section className="space-y-4">
          <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="font-bold text-slate-900">Team directory</h2><p className="mt-1 text-xs text-slate-500">Tap an employee photo to see their details and take attendance.</p></div>
              <span className="rounded-lg bg-blue-50 px-3 py-2 text-sm font-bold text-blue-800">{(payload.employees||[]).filter((e:Row)=>e.status==="active").length} active</span>
            </div>
            <div className="mt-4 max-w-sm"><label className="relative block"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="kw-search-input" value={employeeSearch} onChange={e=>setEmployeeSearch(e.target.value)} placeholder="Search name, ID or email" aria-label="Search team directory"/></label></div>
            <div className="mt-4 grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6">
              {(payload.employees||[]).filter((e:Row)=>e.status==="active"&&(employeeCategoryFilter==="all"||e.staff_category===employeeCategoryFilter)&&[e.full_name,e.employee_code,e.email,e.designation,e.phone].some(v=>String(v||"").toLowerCase().includes(employeeSearch.toLowerCase()))).map((e:Row)=>
                <button type="button" key={e.id} onClick={()=>setSelectedEmployee(e)} className="group flex min-w-0 flex-col items-center rounded-2xl border border-slate-200 bg-white px-2 py-3 text-center transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md">
                  {e.profile_image_key?<img src={"/api/files?key="+encodeURIComponent(e.profile_image_key)} alt={e.full_name+" profile"} loading="lazy" className="h-16 w-16 rounded-full border-2 border-white object-cover shadow-sm"/>:<span className="grid h-16 w-16 place-items-center rounded-full bg-blue-50 text-lg font-bold text-blue-800">{String(e.full_name||"?").split(" ").map((x:string)=>x[0]).slice(0,2).join("")}</span>}
                  <span className="mt-2 block w-full truncate text-xs font-bold text-slate-900">{e.full_name}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-slate-500">{e.employee_code}</span>
                  <span className="mt-0.5 block w-full truncate text-[10px] text-blue-700">{e.designation||"Employee"}</span>
                  <span className="mt-1 block w-full truncate text-[10px] font-semibold capitalize text-violet-700">{String(e.staff_category||"service").replace("_"," ")}{e.staff_subcategory?" · "+e.staff_subcategory:""}</span>
                  <span className="mt-0.5 block w-full truncate text-[10px] text-slate-500">{e.employment_type==="part_time"?"Part-time":"Full-time"}</span>
                  <span className="mt-0.5 block w-full truncate text-[10px] text-slate-500">{e.branch_name||"Unassigned"}</span>
                  <span className={"mt-2 rounded-full px-2 py-0.5 text-[10px] font-bold "+(e.face_enrolled?"bg-emerald-50 text-emerald-700":"bg-amber-50 text-amber-700")}>{e.face_enrolled?"Face ready":"Face setup needed"}</span>
                </button>
              )}
            </div>
            {!(payload.employees||[]).some((e:Row)=>e.status==="active"&&[e.full_name,e.employee_code,e.email,e.designation,e.phone].some(v=>String(v||"").toLowerCase().includes(employeeSearch.toLowerCase())))&&<p className="py-10 text-center text-sm text-slate-400">{employeeSearch?"No matching active employees.":"No active employees registered yet."}</p>}
          </div>
        </section>}
        {page==="Employees"&&admin&&payload&&<section className="space-y-4">
          {!!payload.unassignedEmployees?.length&&<div className={card+" border-amber-200 bg-amber-50/70"}><div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-bold text-amber-950">Employees awaiting branch assignment</h2><p className="mt-1 text-xs text-amber-800">These existing records have no branch yet. Their unassigned historical attendance will be linked to the branch you choose; later transfers will not move that history.</p></div><span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">{payload.unassignedEmployees.length} unassigned</span></div><div className="mt-3 grid gap-2 sm:grid-cols-2">{payload.unassignedEmployees.map((employee:Row)=><div key={employee.id} className="flex items-center justify-between gap-3 rounded-xl border border-amber-100 bg-white p-3"><div className="min-w-0"><p className="truncate text-sm font-bold text-slate-900">{employee.full_name}</p><p className="text-xs text-slate-500">{employee.employee_code} · {employee.designation||"Employee"}</p></div><button type="button" className={outline+" shrink-0"} onClick={async()=>{try{await api("employees/"+employee.id,{method:"PATCH",body:jsonBody({branchId:activeBranchId})});showNotice(employee.full_name+" assigned to "+(branches.find((item:Row)=>item.id===activeBranchId)?.name||"this branch")+".");refresh();}catch(error){setPageError(error instanceof Error?error.message:"Branch assignment failed.");}}}>Assign here</button></div>)}</div></div>}
          <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Employee registry</h2><p className="mt-1 text-xs text-slate-500">Manage employee records or open the central scanner to identify anyone from the camera.</p></div><div className="flex flex-wrap gap-2"><button type="button" className={outline} onClick={()=>{setAttendanceTarget(null);navigateTo("Scanner");}}><ScanLine size={15}/> Start attendance</button><button className={button} onClick={()=>startEdit()}><Plus size={16}/> Add employee</button></div></div>
            <div className="mt-4 grid gap-2 sm:max-w-2xl sm:grid-cols-[minmax(0,1fr)_220px]">
              <label className="relative block"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="kw-search-input" value={employeeSearch} onChange={e=>setEmployeeSearch(e.target.value)} placeholder="Search name, ID or email" aria-label="Search employees"/></label>
              <label className="text-xs font-semibold text-slate-500">Category<select className={field+" mt-1"} value={employeeCategoryFilter} onChange={e=>setEmployeeCategoryFilter(e.target.value)}><option value="all">All categories</option><option value="girls">Girls</option><option value="supervisor">Supervisors</option><option value="manager">Managers</option><option value="service">Service</option></select></label>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6">
              {(payload.employees||[]).filter((e:Row)=>[e.full_name,e.employee_code,e.email,e.designation,e.phone].some(v=>String(v||"").toLowerCase().includes(employeeSearch.toLowerCase()))).map((e:Row)=>
                <button type="button" key={e.id} onClick={()=>setSelectedEmployee(e)} className="group flex min-w-0 flex-col items-center rounded-2xl border border-slate-200 bg-white px-2 py-3 text-center transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md">
                  {e.profile_image_key?<img src={"/api/files?key="+encodeURIComponent(e.profile_image_key)} alt={e.full_name+" profile"} loading="lazy" className="h-16 w-16 rounded-full border-2 border-white object-cover shadow-sm"/>:<span className="grid h-16 w-16 place-items-center rounded-full bg-blue-50 text-lg font-bold text-blue-800">{String(e.full_name||"?").split(" ").map((x:string)=>x[0]).slice(0,2).join("")}</span>}
                  <span className="mt-2 block w-full truncate text-xs font-bold text-slate-900">{e.full_name}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-slate-500">{e.employee_code}</span>
                  <span className="mt-0.5 block w-full truncate text-[10px] text-blue-700">{e.designation||"Employee"}</span>
                  <span className="mt-1 block w-full truncate text-[10px] font-semibold capitalize text-violet-700">{String(e.staff_category||"service").replace("_"," ")}{e.staff_subcategory?" · "+e.staff_subcategory:""}</span>
                  <span className="mt-0.5 block w-full truncate text-[10px] text-slate-500">{e.employment_type==="part_time"?"Part-time":"Full-time"}</span>
                  <span className={"mt-2 rounded-full px-2 py-0.5 text-[10px] font-bold "+(e.status==="active"?"bg-emerald-50 text-emerald-700":"bg-slate-100 text-slate-600")}>{e.status==="active"?"Active":"Inactive"}</span>
                  <span className={"mt-1 text-[10px] font-semibold "+(e.face_enrolled?"text-emerald-700":"text-amber-700")}>{e.face_enrolled?"Face enrolled":"Face not enrolled"}</span>
                  <span className="mt-2 text-[10px] font-bold text-blue-700">View / Edit →</span>
                </button>
              )}
            </div>
            {!(payload.employees||[]).length&&<p className="py-10 text-center text-sm text-slate-400">No employees yet. Add the first employee.</p>}
            {!!payload.employees?.length&&!(payload.employees||[]).some((e:Row)=>[e.full_name,e.employee_code,e.email,e.designation,e.phone].some(v=>String(v||"").toLowerCase().includes(employeeSearch.toLowerCase())))&&<p className="py-10 text-center text-sm text-slate-400">No employees match this search.</p>}
          </div>
        </section>}
        {(page==="Attendance"||page==="My Attendance")&&<section className="space-y-5">
          {!admin&&<div className={card}><p className="text-sm font-semibold text-slate-800">My attendance</p><p className="mt-1 text-xs text-slate-500">Your daily attendance record and status.</p></div>}
          {!admin&&payload?.employeeSummary&&<div className={card+" border-blue-100 bg-gradient-to-br from-blue-50 via-white to-violet-50"}>
            <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-bold uppercase tracking-wide text-blue-700">My earnings snapshot</p><h3 className="mt-1 text-lg font-extrabold text-slate-900">{labelDate((payload.reportMonth||month)+"-01").slice(3)}</h3><p className="mt-1 text-xs text-slate-500">Attendance-linked estimate · not a payslip or final payroll settlement.</p></div><button type="button" className={outline+" min-h-9"} onClick={()=>navigateTo("Monthly Report")}>Full report →</button></div>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
              {[
                ["Earned wages",Number(payload.employeeSummary.earnedWagesPaise||0),"bg-emerald-100 text-emerald-900"],
                ["Overtime",Number(payload.employeeSummary.overtimePaise||0),"bg-violet-100 text-violet-900"],
                ["Late deduction",Number(payload.employeeSummary.lateDeductionPaise||0),"bg-amber-100 text-amber-900"],
                ["Advance",Number(payload.employeeSummary.advancePaise||0),"bg-rose-100 text-rose-900"],
                ["Additions",Number(payload.employeeSummary.adjustmentAdditionsPaise||0),"bg-cyan-100 text-cyan-900"],
                ["Net estimate",Number(payload.employeeSummary.netPayPaise||0),"bg-blue-100 text-blue-900"]
              ].map(([label,value,classes])=><div key={String(label)} className={"rounded-xl p-3 "+classes}><p className="text-[10px] font-bold uppercase tracking-wide">{label}</p><p className="mt-1 text-base font-extrabold">₹{(Number(value)/100).toFixed(2)}</p></div>)}
            </div>
            <p className="mt-3 text-[11px] leading-5 text-slate-500">Daily rate ₹{(Number(payload.employeeSummary.dailyWagePaise||0)/100).toFixed(2)} · Present {payload.employeeSummary.presentDays} days · Late {payload.employeeSummary.lateDays} days · Approved leave {payload.employeeSummary.leaveDays} days.</p>
          </div>}
          <div className={card}><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-bold text-slate-900">{canManageAttendance?"Daily attendance register":"Your attendance record"}</h2><p className="mt-1 text-xs text-slate-500">All timestamps use the Asia/Kolkata business timezone.</p></div><div className="flex w-full flex-wrap items-end gap-2 sm:w-auto"><label className="min-w-0 flex-1 text-xs font-semibold text-slate-500 sm:flex-none">Date<input className={field+" mt-1"} type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>{admin&&<button className={outline+" h-11 shrink-0"} onClick={exportDaily}><ArrowDownToLine size={15}/> Excel</button>}</div></div>{admin&&<div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[
              ["Attended",(payload?.attendance||[]).filter((r:Row)=>["Present","Late","Checked out","Late · Checked out"].includes(r.status)).length],
              ["Late",(payload?.attendance||[]).filter((r:Row)=>String(r.status).startsWith("Late")).length],
              ["Absent",(payload?.attendance||[]).filter((r:Row)=>r.status==="Absent").length],
              ["On leave",(payload?.attendance||[]).filter((r:Row)=>r.status==="On leave").length],
              ["Excused",(payload?.attendance||[]).filter((r:Row)=>r.status==="Excused absence").length],
              ["Holiday",(payload?.attendance||[]).filter((r:Row)=>r.status==="Holiday").length]
            ].map(([label,value])=><div key={String(label)} className="rounded-xl border border-slate-100 bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-extrabold text-slate-900">{value}</p></div>)}
          </div>}
          <div className="mt-4 space-y-3 md:hidden">
            {(payload?.attendance||[]).map((r:Row)=><article key={r.employee_id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex min-w-0 items-start gap-3">
                {r.profile_image_key?<img src={"/api/files?key="+encodeURIComponent(r.profile_image_key)} alt="" loading="lazy" className="h-10 w-10 flex-none rounded-lg object-cover"/>:<span className="grid h-10 w-10 flex-none place-items-center rounded-lg bg-blue-50 text-xs font-bold text-blue-700">{String(r.full_name||"?").split(" ").map((x:string)=>x[0]).slice(0,2).join("")}</span>}
                <div className="min-w-0 flex-1"><p className="break-words text-sm font-bold text-slate-900">{r.full_name}</p><p className="mt-0.5 text-xs text-slate-500">{r.employee_code}</p><div className="mt-2"><StatusPill value={r.status}/></div></div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs">
                <div><p className="text-slate-400">Check in</p><p className="mt-1 font-semibold text-slate-800">{labelTime(r.check_in_at)}</p>{r.check_in_method==="manual"&&<span className="mt-1 inline-block rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">Manual · no GPS</span>}</div>
                <div><p className="text-slate-400">Check out</p><p className="mt-1 font-semibold text-slate-800">{labelTime(r.check_out_at)}</p>{r.check_out_method==="manual"&&<span className="mt-1 inline-block rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">Manual · no GPS</span>}</div>
                <div><p className="text-slate-400">GPS distance</p><p className="mt-1 font-semibold text-slate-800">{r.check_in_distance_meters==null?"—":Math.round(r.check_in_distance_meters)+" m"}</p></div>
              </div>
              {canManageAttendance&&<div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">{admin&&r.attendance_id&&<button type="button" className={outline+" min-h-10 flex-1"} onClick={()=>openCorrection(r)}>Correct attendance</button>}{date===todayKey()&&!r.check_out_at&&<button type="button" className={outline+" min-h-10 flex-1"} onClick={()=>openManualAttendance(r)}>{r.check_in_at?"Manual check-out":"Manual check-in"}</button>}</div>}
            </article>)}
          </div>
          <div className="mt-4 hidden overflow-x-auto md:block"><table className="data-table"><thead><tr><th>Employee</th><th>Check in</th><th>Check out</th><th>GPS distance</th><th>Status</th>{canManageAttendance&&<th>Action</th>}</tr></thead><tbody>{(payload?.attendance||[]).map((r:Row)=><tr key={r.employee_id}><td><div className="flex items-center gap-3">{r.profile_image_key?<img src={"/api/files?key="+encodeURIComponent(r.profile_image_key)} alt="" loading="lazy" className="h-9 w-9 rounded-lg object-cover"/>:<span className="grid h-9 w-9 place-items-center rounded-lg bg-blue-50 text-xs font-bold text-blue-700">{String(r.full_name||"?").split(" ").map((x:string)=>x[0]).slice(0,2).join("")}</span>}<span><span className="block font-semibold">{r.full_name}</span><span className="text-xs text-slate-400">{r.employee_code}</span></span></div></td><td><div>{labelTime(r.check_in_at)}</div>{r.check_in_method==="manual"&&<span className="mt-1 inline-block rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">Manual · no GPS</span>}</td><td><div>{labelTime(r.check_out_at)}</div>{r.check_out_method==="manual"&&<span className="mt-1 inline-block rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">Manual · no GPS</span>}</td><td>{r.check_in_distance_meters==null?"—":Math.round(r.check_in_distance_meters)+" m"}</td><td><StatusPill value={r.status}/></td>{canManageAttendance&&<td><div className="flex flex-wrap gap-1">{admin&&r.attendance_id&&<button type="button" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-50" onClick={()=>openCorrection(r)}>Correct</button>}{date===todayKey()&&!r.check_out_at&&<button type="button" className="rounded-lg border border-amber-200 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-50" onClick={()=>openManualAttendance(r)}>{r.check_in_at?"Manual out":"Manual in"}</button>}</div></td>}</tr>)}</tbody></table></div>
          {!(payload?.attendance||[]).length&&<p className="py-8 text-center text-sm text-slate-400">No employees to show for this date.</p>}
        </div>
        </section>}
        {(page==="Requests"||page==="My Requests")&&<section className="space-y-5">
          {!admin&&<><EmployeeRequestForm onDone={refresh}/><EmployeeWorkflowRequestForm onDone={refresh}/><EmployeeAdvanceRequestForm onDone={refresh}/></>}
          <div className={card}><h2 className="font-bold text-slate-900">{admin?"Requests awaiting review and request history":"Your submitted requests"}</h2><div className="mt-4 space-y-3">{(payload?.requests||[]).map((r:Row)=><div key={r.id} className="min-w-0 rounded-xl border border-slate-200 p-3 sm:p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><div className="break-words font-bold text-slate-800">{admin?r.full_name:user.fullName} · {r.request_type==="leave"?"Leave request":"Absence explanation"}</div><p className="mt-1 break-words text-xs leading-5 text-slate-500">{labelDate(r.start_date)} – {labelDate(r.end_date)} · {r.reason}</p></div><StatusPill value={r.status}/></div>{r.description&&<p className="mt-3 text-sm leading-6 text-slate-600">{r.description}</p>}{r.review_note&&<p className="mt-2 text-xs text-slate-500">Administrator note: {r.review_note}</p>}{r.evidence_key&&<a className="mt-3 inline-block text-xs font-bold text-blue-700" href={"/api/files?key="+encodeURIComponent(r.evidence_key)} target="_blank" rel="noreferrer">Open private evidence image</a>}{admin&&r.status==="pending"&&<div className="mt-4 flex flex-wrap gap-2"><button className={button} onClick={async()=>{try{await api("requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"approved"})});showNotice("Request approved.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Approval failed.");}}}><Check size={15}/> Approve</button><button className={outline} onClick={async()=>{const note=window.prompt("Reason for rejection (optional):")||"";try{await api("requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"rejected",reviewNote:note})});showNotice("Request rejected.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Rejection failed.");}}}><XCircle size={15}/> Reject</button></div>}</div>)}{!payload?.requests?.length&&<p className="py-8 text-center text-sm text-slate-400">No leave or absence requests have been submitted.</p>}</div></div>
          <div className={card}>
            <h2 className="font-bold text-slate-900">{admin?"Salary advance requests":"Your salary advance requests"}</h2>
            <div className="mt-4 space-y-3">
              {(payload?.advanceRequests||[]).map((r:Row)=><article key={r.id} className="rounded-xl border border-slate-200 p-3 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0"><p className="break-words font-bold text-slate-800">{admin?r.full_name:user.fullName} · ₹{(Number(r.amount_paise||0)/100).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}</p><p className="mt-1 text-xs text-slate-500">Needed by {labelDate(r.needed_by)} · Submitted {labelDate(String(r.submitted_at||"").slice(0,10))}</p></div>
                  <StatusPill value={r.status}/>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{r.reason}</p>
                {r.review_note&&<p className="mt-2 text-xs text-slate-500">Administrator note: {r.review_note}</p>}
                {r.created_advance_id&&<p className="mt-2 text-xs text-emerald-700">Recorded in payroll as advance {r.created_advance_id}.</p>}
                {admin&&r.status==="pending"&&<div className="mt-4 flex flex-wrap gap-2">
                  <button className={button} onClick={async()=>{const paidOn=window.prompt("Actual payment date (YYYY-MM-DD):",todayKey());if(!paidOn)return;const reviewNote=window.prompt("Administrator note (optional):")||"";try{await api("payroll/advance-requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"approved",paidOn,reviewNote})});showNotice("Advance approved and recorded in payroll.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Advance approval failed.");}}}><Check size={15}/> Approve and record payment</button>
                  <button className={outline} onClick={async()=>{const reviewNote=window.prompt("Reason for rejection:");if(reviewNote===null)return;try{await api("payroll/advance-requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"rejected",reviewNote})});showNotice("Advance request rejected.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Rejection failed.");}}}><XCircle size={15}/> Reject</button>
                </div>}
                {!admin&&r.status==="pending"&&<div className="mt-3"><button className={outline} onClick={async()=>{try{await api("payroll/advance-requests/"+r.id+"/cancel",{method:"POST",body:jsonBody({})});showNotice("Advance request cancelled.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Rejection failed.");}}}>Cancel request</button></div>}
              </article>)}
              {!payload?.advanceRequests?.length&&<p className="py-8 text-center text-sm text-slate-400">No salary advance requests have been submitted.</p>}
            </div>
          </div>
          <div className={card}><h2 className="font-bold text-slate-900">{admin?"Attendance, profile and general requests":"Your attendance, profile and general requests"}</h2><div className="mt-4 space-y-3">{(payload?.workflowRequests||[]).map((r:Row)=>{let details:any={};try{details=JSON.parse(r.payload_json||"{}");}catch{/* Invalid stored JSON is shown as an empty detail block. */}return <article key={r.id} className="rounded-xl border border-slate-200 p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div className="font-bold text-slate-800">{admin?r.full_name:user.fullName} · {r.request_type==="attendance_correction"?"Attendance correction":r.request_type==="profile_change"?"Profile update":"General request"}</div><StatusPill value={r.status}/></div><p className="mt-2 text-xs text-slate-500">{r.work_date?labelDate(r.work_date)+" · ":""}Submitted {labelDate(String(r.submitted_at||"").slice(0,10))}</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{r.reason}</p>{r.request_type==="attendance_correction"&&<p className="mt-2 text-xs text-slate-600">Requested check-in: {details.checkInTime||"No change"} · Check-out: {details.checkOutTime||"No change"}</p>}{r.request_type==="general"&&<p className="mt-2 text-sm text-slate-600">{details.description}</p>}{r.request_type==="profile_change"&&<p className="mt-2 text-xs text-slate-600">Requested phone: {details.phone||"No change"} · Address: {details.address||"No change"}</p>}{r.review_note&&<p className="mt-2 text-xs text-slate-500">Administrator note: {r.review_note}</p>}{r.evidence_key&&<a className="mt-3 inline-block text-xs font-bold text-blue-700" href={"/api/files?key="+encodeURIComponent(r.evidence_key)} target="_blank" rel="noreferrer">Open private evidence</a>}{admin&&r.status==="pending"&&<div className="mt-4 flex flex-wrap gap-2"><button className={button} onClick={async()=>{try{await api("workflow-requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"approved"})});showNotice("Request approved and applied.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Approval failed.");}}}><Check size={15}/> Approve and apply</button><button className={outline} onClick={async()=>{const note=window.prompt("Reason for rejection:")||"";try{await api("workflow-requests/"+r.id+"/review",{method:"PATCH",body:jsonBody({status:"rejected",reviewNote:note})});showNotice("Request rejected.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Rejection failed.");}}}><XCircle size={15}/> Reject</button></div>}{!admin&&r.status==="pending"&&<div className="mt-3"><button className={outline} onClick={async()=>{try{await api("workflow-requests/"+r.id+"/cancel",{method:"POST",body:jsonBody({})});showNotice("Request cancelled.");refresh();}catch(e){setPageError(e instanceof Error?e.message:"Cancellation failed.");}}}>Cancel request</button></div>}</article>;})}{!payload?.workflowRequests?.length&&<p className="py-8 text-center text-sm text-slate-400">No other requests have been submitted.</p>}</div></div>
        </section>}
        {page==="Holidays"&&admin&&payload&&<section className={card}><div><h2 className="font-bold text-slate-900">Special holidays</h2><p className="mt-1 text-xs text-slate-500">Add or remove business closure dates.</p></div><form className="mt-5 grid gap-3 sm:grid-cols-[1fr_2fr_auto]" onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await api("holidays",{method:"POST",body:jsonBody({date:f.get("date"),name:f.get("name")})});e.currentTarget.reset();showNotice("Holiday added.");refresh();}catch(err){setPageError(err instanceof Error?err.message:"Holiday could not be added.");}}}><label className="text-xs font-semibold">Date<input className={field+" mt-1"} type="date" name="date" required/></label><label className="text-xs font-semibold">Holiday name<input className={field+" mt-1"} name="name" required maxLength={120} placeholder="Festival / store closure"/></label><button className={button+" self-end"}><Plus size={15}/> Add holiday</button></form><div className="mt-5 divide-y divide-slate-100">{(payload.holidays||[]).map((h:Row)=><div key={h.id} className="flex flex-wrap items-start justify-between gap-3 py-3"><div className="min-w-0"><p className="break-words text-sm font-semibold">{h.name}</p><p className="text-xs text-slate-400">{labelDate(h.holiday_date)}</p></div><button className="text-xs font-bold text-rose-600" onClick={async()=>{try{await api("holidays/"+h.id,{method:"DELETE"});refresh();}catch(e){setPageError(e instanceof Error?e.message:"Unable to remove holiday.");}}}>Remove</button></div>)}</div></section>}
        {page==="Settings"&&admin&&payload&&<SettingsPanel data={payload} onSaved={()=>{showNotice("Store settings saved.");refresh();}}/>}
        {page==="Trash"&&admin&&payload&&<section className="space-y-5">
          <div className={card}>
            <h2 className="font-bold text-slate-900">Trash and restore</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">Restore keeps the employee's last Active/Inactive status. Permanent deletion removes the employee's attendance history, requests, photos, documents and biometric data. A minimal admin deletion audit remains.</p>
            <p className="mt-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-900">Permanent deletion cannot be undone. Before removing an employee, check any employment, payroll or statutory record-retention obligations that apply to this business.</p>
          </div>
           {Number(payload.mediaCleanupPending||0)>0&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">{payload.mediaCleanupPending} private face-image cleanup item(s) are still pending in R2. Refresh Trash to retry after storage connectivity is restored.</div>}
          <div className={card}>
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 className="font-bold text-slate-900">Deleted employees</h3><p className="mt-1 text-xs text-slate-500">Restore records or permanently erase the employee and linked operational data.</p></div><span className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-bold">{(payload.employees||[]).length}</span></div>
            <div className="mt-4 divide-y divide-slate-100">
              {(payload.employees||[]).map((e:Row)=><div key={e.id} className="flex flex-wrap items-start justify-between gap-3 py-4">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold text-slate-800">{e.full_name} · {e.employee_code}</p>
                  <p className="mt-1 break-words text-xs text-slate-500">{e.email} · {e.designation||"Employee"}</p>
                  <p className="mt-1 text-xs text-slate-500">Status before / in Trash: <strong className="capitalize">{e.status||"inactive"}</strong> · Moved: {labelDate(String(e.deleted_at||"").slice(0,10))}</p>
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-600">
                    <span className="rounded-lg bg-slate-100 px-2 py-1">{e.attendance_days_count||0} attendance days</span>
                    <span className="rounded-lg bg-slate-100 px-2 py-1">{e.attendance_events_count||0} events</span>
                    <span className="rounded-lg bg-slate-100 px-2 py-1">{e.document_count||0} documents</span>
                    <span className="rounded-lg bg-slate-100 px-2 py-1">{e.request_count||0} requests</span>
                  </div>
                </div>
                <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                  <button type="button" className={outline} onClick={()=>restoreEmployee(e.id)}>Restore</button>
                  <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50" onClick={()=>void permanentlyDeleteEmployee(e)}><Trash2 size={14}/> Delete permanently</button>
                </div>
              </div>)}
              {!(payload.employees||[]).length&&<p className="py-6 text-sm text-slate-400">No deleted employees.</p>}
            </div>
          </div>
          <div className={card}>
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 className="font-bold text-slate-900">Deleted holidays</h3><p className="mt-1 text-xs text-slate-500">Restore the holiday or permanently remove its record.</p></div><span className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-bold">{(payload.holidays||[]).length}</span></div>
            <div className="mt-4 divide-y divide-slate-100">
              {(payload.holidays||[]).map((h:Row)=><div key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div><p className="font-semibold text-slate-800">{h.name}</p><p className="mt-1 text-xs text-slate-500">{labelDate(h.holiday_date)}</p></div>
                <div className="flex flex-wrap gap-2"><button type="button" className={outline} onClick={()=>restoreHoliday(h.id)}>Restore</button><button type="button" className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50" onClick={()=>void permanentlyDeleteHoliday(h)}><Trash2 size={14} className="mr-1 inline"/>Delete permanently</button></div>
              </div>)}
              {!(payload.holidays||[]).length&&<p className="py-6 text-sm text-slate-400">No deleted holidays.</p>}
            </div>
          </div>
        </section>}
        {(page==="Reports"||page==="Monthly Report")&&payload&&<section className="space-y-4">
          <div className={card}>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><h2 className="font-bold text-slate-900">{admin?reportPeriod[0].toUpperCase()+reportPeriod.slice(1)+" workforce report":"Monthly attendance"}</h2><p className="mt-1 text-xs text-slate-500">Attended includes late arrivals; attendance rate excludes approved leave and excused absence. Through {labelDate(payload.elapsedThrough||"")}.</p></div>
              <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
                {admin&&<div className="flex w-full gap-1 rounded-xl bg-slate-100 p-1 sm:w-auto">{(["daily","weekly","monthly"] as ReportPeriod[]).map(period=><button key={period} type="button" onClick={()=>setReportPeriod(period)} className={"min-h-9 flex-1 rounded-lg px-3 text-xs font-bold capitalize sm:flex-none "+(reportPeriod===period?"bg-white text-blue-800 shadow-sm":"text-slate-500 hover:text-slate-800")}>{period}</button>)}</div>}
                <label className="min-w-0 flex-1 text-xs font-semibold text-slate-500 sm:flex-none">{admin&&reportPeriod!=="monthly"?"Date":"Month"}<input type={admin&&reportPeriod!=="monthly"?"date":"month"} className={field+" mt-1"} value={admin&&reportPeriod!=="monthly"?reportAnchorDate:month} onChange={e=>admin&&reportPeriod!=="monthly"?setReportAnchorDate(e.target.value):setMonth(e.target.value)}/></label>
                {admin&&<button className={button+" h-11 shrink-0"} onClick={exportReport}><ArrowDownToLine size={15}/> Export</button>}
              </div>
            </div>
            {admin&&<div className="mt-4 flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold text-slate-600">Filter category
                <select className={field+" mt-1 min-w-44"} value={reportCategoryFilter} onChange={e=>setReportCategoryFilter(e.target.value)}><option value="all">All categories</option><option value="girls">Girls</option><option value="supervisor">Supervisors</option><option value="manager">Managers</option><option value="service">Service</option></select>
              </label>
              <p className="self-end pb-2 text-xs text-slate-500">{reportRows.length} employee report(s) · {payload.startDate||""} to {payload.endDate||""}</p>
            </div>}
            {admin&&<div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Employees</p><p className="mt-1 text-2xl font-extrabold">{reportRows.length}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Scheduled days</p><p className="mt-1 text-2xl font-extrabold">{payload.workingDays||0}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Holidays</p><p className="mt-1 text-2xl font-extrabold">{payload.holidayDays||0}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Report through</p><p className="mt-1 text-sm font-extrabold">{labelDate(payload.elapsedThrough||"—")}</p></div>
            </div>}
            {!admin&&payload.reports?.[0]&&<div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-100 p-3"><p className="text-xs text-slate-500">Attended</p><p className="mt-1 text-2xl font-extrabold text-emerald-700">{payload.reports[0].presentDays}</p></div>
              <div className="rounded-xl border border-slate-100 p-3"><p className="text-xs text-slate-500">Leave</p><p className="mt-1 text-2xl font-extrabold">{payload.reports[0].leaveDays}</p></div>
              <div className="rounded-xl border border-slate-100 p-3"><p className="text-xs text-slate-500">Absent</p><p className="mt-1 text-2xl font-extrabold text-rose-700">{payload.reports[0].absentDays}</p></div>
              <div className="rounded-xl border border-slate-100 p-3"><p className="text-xs text-slate-500">Attendance rate</p><p className="mt-1 text-2xl font-extrabold text-blue-700">{payload.reports[0].attendancePercentage===null?"N/A":payload.reports[0].attendancePercentage+"%"}</p></div>
            </div>}
            {!admin&&payload.reports?.[0]&&<section className="mt-3 space-y-3"><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Late days</p><p className="mt-1 text-xl font-bold">{payload.reports[0].lateDays}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Excused</p><p className="mt-1 text-xl font-bold">{payload.reports[0].excusedAbsenceDays||0}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Daily wage</p><p className="mt-1 text-xl font-bold">₹{(Number(payload.reports[0].dailyWagePaise||0)/100).toFixed(2)}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Earned wages</p><p className="mt-1 text-xl font-bold">₹{(Number(payload.reports[0].earnedWagesPaise||0)/100).toFixed(2)}</p></div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-violet-50 p-3"><p className="text-xs text-violet-700">Overtime</p><p className="mt-1 text-lg font-extrabold text-violet-900">₹{(Number(payload.reports[0].overtimePaise||0)/100).toFixed(2)}</p></div>
              <div className="rounded-xl bg-amber-50 p-3"><p className="text-xs text-amber-700">Late deduction</p><p className="mt-1 text-lg font-extrabold text-amber-900">₹{(Number(payload.reports[0].lateDeductionPaise||0)/100).toFixed(2)}</p></div>
              <div className="rounded-xl bg-rose-50 p-3"><p className="text-xs text-rose-700">Advances</p><p className="mt-1 text-lg font-extrabold text-rose-900">₹{(Number(payload.reports[0].advancePaise||0)/100).toFixed(2)}</p></div>
              <div className="rounded-xl bg-blue-50 p-3"><p className="text-xs text-blue-700">Net pay</p><p className="mt-1 text-lg font-extrabold text-blue-900">₹{(Number(payload.reports[0].netPayPaise||0)/100).toFixed(2)}</p></div>
            </div></section>}
            {admin&&<div className="mt-5 space-y-3 md:hidden">
              {reportRows.map((r:Row)=><article key={r.employeeId} className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex min-w-0 items-start justify-between gap-2"><button type="button" onClick={()=>setSelectedReportEmployee(r)} className="min-w-0 text-left"><span className="block break-words text-sm font-bold text-slate-900">{r.employeeName}</span><span className="mt-1 block break-words text-xs text-slate-500">{r.employeeCode} · {r.designation}</span></button><span className="shrink-0 text-sm font-extrabold text-blue-700">{r.attendancePercentage===null?"N/A":r.attendancePercentage+"%"}</span></div>
                <div className="mt-3 grid grid-cols-2 min-[420px]:grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-xs">
                  <div><p className="text-slate-400">Attended</p><p className="mt-1 font-bold text-emerald-700">{r.presentDays}</p></div><div><p className="text-slate-400">Late</p><p className="mt-1 font-bold text-slate-800">{r.lateDays}</p></div><div><p className="text-slate-400">Leave</p><p className="mt-1 font-bold text-slate-800">{r.leaveDays}</p></div><div><p className="text-slate-400">Excused</p><p className="mt-1 font-bold text-slate-800">{r.excusedAbsenceDays||0}</p></div><div><p className="text-slate-400">Absent</p><p className="mt-1 font-bold text-rose-700">{r.absentDays}</p></div><div><p className="text-slate-400">Working days</p><p className="mt-1 font-bold text-slate-800">{r.workingDays}</p></div>
                </div>
                <button type="button" onClick={()=>setSelectedReportEmployee(r)} className="mt-3 min-h-9 text-xs font-bold text-blue-700">View full report →</button>
              </article>)}
            </div>}
            {admin&&<div className="mt-5 hidden overflow-x-auto md:block"><table className="data-table"><thead><tr><th>Employee</th><th>Attended</th><th>Late</th><th>Leave</th><th>Excused</th><th>Absent</th><th>Working</th><th>Attendance</th></tr></thead><tbody>
              {reportRows.map((r:Row)=><tr key={r.employeeId} className="hover:bg-blue-50/50">
                <td><button type="button" className="text-left" onClick={()=>setSelectedReportEmployee(r)}><span className="block font-bold text-blue-700 hover:underline">{r.employeeName}</span><span className="text-xs text-slate-400">{r.employeeCode}</span></button></td>
                <td className="font-semibold text-emerald-700">{r.presentDays}</td><td>{r.lateDays}</td><td>{r.leaveDays}</td><td>{r.excusedAbsenceDays||0}</td><td className="font-semibold text-rose-700">{r.absentDays}</td><td>{r.workingDays}</td>
                <td><span className="font-bold text-blue-700">{r.attendancePercentage===null?"N/A":r.attendancePercentage+"%"}</span></td>
              </tr>)}
            </tbody></table></div>}
            {admin&&!reportRows.length&&<p className="mt-5 py-8 text-center text-sm text-slate-400">No employee reports for this period and category.</p>}
            {!admin&&payload.reports?.[0]&&<div className="mt-5"><h3 className="font-bold text-slate-900">Daily status</h3><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{(payload.reports[0].days||[]).map((d:Row)=><div key={d.date} className="flex flex-col items-start gap-2 rounded-xl border border-slate-100 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="text-sm font-semibold">{labelDate(d.date)}</p><p className="mt-1 break-words text-xs text-slate-500">In {labelTime(d.checkInAt)} · Out {labelTime(d.checkOutAt)}</p></div><StatusPill value={d.status}/></div>)}</div></div>}
          </div>
        </section>}
        {page==="Attendance cleanup"&&admin&&<AttendanceDataManagement onNotice={showNotice}/>} 
        {page==="Scanner"&&(admin||user.canOperateAttendance)&&<AttendanceScanner employee={attendanceTarget?{id:attendanceTarget.id,employeeCode:attendanceTarget.employee_code,fullName:attendanceTarget.full_name,designation:attendanceTarget.designation||"Employee",profileImageUrl:attendanceTarget.profile_image_key?"/api/files?key="+encodeURIComponent(attendanceTarget.profile_image_key):null}:undefined} onDone={refresh} onCancel={()=>{const returnPage=attendanceTarget?"Employees":"Overview";setAttendanceTarget(null);setPage(returnPage);}}/>} 
        {page==="Activity"&&admin&&payload&&<section className={card}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-bold text-slate-900">Activity log</h2><p className="mt-1 text-xs text-slate-500">Move records to Trash, restore them, or permanently remove a trashed log with an audit reason.</p></div>
            <button type="button" className={outline} onClick={exportActivityBackup}><ArrowDownToLine size={15}/> Export {activityView==="trash"?"trashed":"recent"} log</button>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={"min-h-10 rounded-xl px-4 text-sm font-bold "+(activityView==="active"?"bg-blue-700 text-white":"border border-slate-200 bg-white text-slate-600")} onClick={()=>setActivityView("active")}>Active log ({(payload.activity||[]).length})</button>
            <button type="button" className={"min-h-10 rounded-xl px-4 text-sm font-bold "+(activityView==="trash"?"bg-amber-600 text-white":"border border-slate-200 bg-white text-slate-600")} onClick={()=>setActivityView("trash")}>Trash ({(payload.activityTrash||[]).length})</button>
          </div>
          <div className="mt-4 divide-y divide-slate-100">
            {activityRows.map((a:Row)=><div key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold">{a.action}</p><p className="mt-1 break-words text-xs text-slate-500">{a.actor_name} · {a.entity_type} {a.entity_id||""}</p><time className="mt-1 block text-xs text-slate-400">{labelDate((a.created_at||"").slice(0,10))} {labelTime(a.created_at)}{a.deleted_at?" · Moved to Trash "+labelTime(a.deleted_at):""}</time></div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {activityView==="active"
                  ?<button type="button" className={outline+" min-h-9 text-rose-700"} onClick={()=>void moveActivityToTrash(a.id)}><Trash2 size={14}/> Move to Trash</button>
                  :<><button type="button" className={outline+" min-h-9"} onClick={()=>void restoreActivity(a.id)}>Restore</button><button type="button" className={outline+" min-h-9 text-rose-700"} onClick={()=>void permanentlyDeleteActivity(a)}>Delete permanently</button></>}
              </div>
            </div>)}
            {!activityRows.length&&<p className="py-8 text-center text-sm text-slate-400">{activityView==="trash"?"Trash is empty.":"No active audit events yet."}</p>}
          </div>
          <div className="mt-6 border-t border-slate-200 pt-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h3 className="font-bold text-slate-900">Permanent deletion history</h3><p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">A separate restricted ledger records the removed activity, deletion time, administrator and reason. Entries cannot be changed or deleted through the application.</p></div>
              <span className="rounded-lg bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">{(payload.activityDeletionHistory||[]).length} records</span>
            </div>
            <div className="mt-3 divide-y divide-slate-100">
              {(payload.activityDeletionHistory||[]).map((record:Row)=><article key={record.id} className="rounded-xl py-3">
                <div className="flex flex-wrap items-start justify-between gap-2"><p className="break-words text-sm font-semibold text-slate-800">{record.target_action}</p><span className="text-xs text-slate-500">Removed {labelDate(String(record.deleted_at||"").slice(0,10))} {labelTime(record.deleted_at)}</span></div>
                <p className="mt-1 break-words text-xs text-slate-500">{record.target_entity_type} · Original date: {labelDate(String(record.target_created_at||"").slice(0,10))}</p>
                <p className="mt-1 break-words text-xs text-slate-600">Removed by {record.deleted_by_name}. Reason: {record.reason}</p>
              </article>)}
              {!(payload.activityDeletionHistory||[]).length&&<p className="py-5 text-center text-xs text-slate-400">No permanent activity deletions recorded.</p>}
            </div>
          </div>
        </section>}
        {page==="My Profile"&&user.role==="employee"&&<section className="space-y-5"><div className={card}><div className="flex min-w-0 flex-wrap items-center gap-4 sm:gap-5"><div className="h-20 w-20 flex-none overflow-hidden rounded-2xl bg-blue-100 sm:h-24 sm:w-24">{user.profileImageUrl?<img src={user.profileImageUrl} alt="Your employee profile" className="h-full w-full object-cover"/>:<div className="grid h-full w-full place-items-center text-2xl font-extrabold text-blue-800">{user.fullName.split(" ").map(x=>x[0]).slice(0,2).join("")}</div>}</div><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Employee profile</p><h2 className="mt-1 break-words text-xl font-extrabold text-slate-900 sm:text-2xl">{user.fullName}</h2><p className="mt-1 text-sm text-slate-500">{user.designation||"Employee"} · {user.employeeCode||"Employee ID unavailable"}</p></div></div><div className="mt-6 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Email address</p><p className="mt-1 break-all text-sm font-semibold text-slate-800">{user.email}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Phone number</p><p className="mt-1 text-sm font-semibold text-slate-800">{user.phone||"Not provided"}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Joining date</p><p className="mt-1 text-sm font-semibold text-slate-800">{user.joinedOn?labelDate(user.joinedOn):"Not available"}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Account type</p><p className="mt-1 text-sm font-semibold capitalize text-slate-800">{user.role}</p></div></div><p className="mt-5 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500">Your profile details are maintained by the administrator. Contact the administrator if your name, contact number, designation or joining date needs correction.</p></div></section>}
        <footer className="mt-8 border-t border-slate-200 pt-5 text-xs leading-5 text-slate-400">Kids World Workforce · Face attendance · Encrypted reference templates · Asia/Kolkata timezone.</footer>
      </div>
    </main>
    {manualAttendanceTarget&&<div className="fixed inset-0 z-[85] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-3 sm:items-center sm:p-4">
      <form onSubmit={submitManualAttendance} className="my-3 w-full max-w-lg rounded-3xl bg-white p-5 shadow-2xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="manual-attendance-title">
        <div className="flex items-start justify-between gap-3">
          <div><p className="text-xs font-bold uppercase tracking-widest text-amber-700">Audited fallback · {manualAttendanceEventType==="check_in"?"Check-in":"Check-out"}</p><h2 id="manual-attendance-title" className="mt-1 text-xl font-extrabold text-slate-900">{manualAttendanceTarget.full_name}</h2><p className="mt-1 text-sm text-slate-500">{manualAttendanceTarget.employee_code} · {labelDate(date)}</p></div>
          <button type="button" aria-label="Close manual attendance" className="rounded-lg p-2 hover:bg-slate-100" onClick={()=>setManualAttendanceTarget(null)} disabled={manualAttendanceSaving}><X size={19}/></button>
        </div>
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
          Use this only when the camera or GPS workflow is unavailable and the operator has checked the employee against the branch's manual register. This entry will be marked Manual; GPS coordinates will remain empty, not fabricated.
        </div>
        <label className="mt-4 block text-sm font-semibold text-slate-700">Actual {manualAttendanceEventType==="check_in"?"check-in":"check-out"} time
          <input type="time" className={field+" mt-1"} value={manualAttendanceTime} onChange={e=>setManualAttendanceTime(e.target.value)} required/>
        </label>
        <label className="mt-4 block text-sm font-semibold text-slate-700">Reason for manual entry
          <textarea className={field+" mt-1 min-h-24"} value={manualAttendanceReason} onChange={e=>setManualAttendanceReason(e.target.value)} minLength={12} maxLength={500} required placeholder="Example: Branch camera unavailable; identity and time verified against the signed paper register."/>
        </label>
        <p className="mt-2 text-xs text-slate-500">The signed-in administrator or branch attendance operator is recorded as the actor. The event cannot be submitted by the employee.</p>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={outline} onClick={()=>setManualAttendanceTarget(null)} disabled={manualAttendanceSaving}>Cancel</button>
          <button type="submit" className={button} disabled={manualAttendanceSaving}>{manualAttendanceSaving?"Saving manual record…":"Save manual attendance"}</button>
        </div>
      </form>
    </div>}
    {correctionTarget&&<div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/55 p-3 sm:items-center sm:p-4" onMouseDown={e=>{if(e.target===e.currentTarget&&!correcting)setCorrectionTarget(null);}}><form onSubmit={submitCorrection} className="my-2 max-h-[calc(100dvh-1rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-3xl bg-white p-4 shadow-2xl sm:my-6 sm:max-h-[calc(100dvh-3rem)] sm:p-6">
      <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Attendance correction</p><h2 className="mt-1 text-xl font-extrabold text-slate-900">{correctionTarget.full_name}</h2><p className="mt-1 text-sm text-slate-500">{correctionTarget.employee_code} · {labelDate(correctionTarget.work_date||date)}</p></div><button type="button" aria-label="Close correction" className="rounded-lg p-2 hover:bg-slate-100" onClick={()=>setCorrectionTarget(null)} disabled={correcting}><X size={19}/></button></div>
      <p className="mt-3 text-xs text-slate-500">Correct a wrong punch. The original times, new times and reason are kept in the audit history.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-slate-600">Check-in time<input className={field+" mt-1"} type="time" value={correctionCheckIn} onChange={e=>setCorrectionCheckIn(e.target.value)} required/></label>
        <label className="text-xs font-semibold text-slate-600">Check-out time<input className={field+" mt-1"} type="time" value={correctionCheckOut} onChange={e=>setCorrectionCheckOut(e.target.value)}/><span className="mt-1 block text-[11px] font-normal text-slate-400">Leave empty to clear check-out.</span></label>
      </div>
      <label className="mt-4 block text-xs font-semibold text-slate-600">Reason<textarea className={field+" mt-1 min-h-24"} value={correctionReason} onChange={e=>setCorrectionReason(e.target.value)} minLength={12} maxLength={500} placeholder="Explain why this attendance time needs correction." required/></label>
      <div className="mt-5 flex justify-end gap-2"><button type="button" className={outline} onClick={()=>setCorrectionTarget(null)} disabled={correcting}>Cancel</button><button type="submit" className={button} disabled={correcting||correctionReason.trim().length<12}>{correcting?"Saving…":"Save correction"}</button></div>
    </form></div>}
    {selectedReportEmployee&&<div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-slate-950/55 p-3 sm:items-center sm:p-4" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedReportEmployee(null);}}><div className="my-2 max-h-[calc(100dvh-1rem)] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-3xl bg-white p-4 shadow-2xl sm:my-6 sm:max-h-[calc(100dvh-3rem)] sm:p-6">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Employee report</p><h2 className="mt-1 text-xl font-extrabold text-slate-900">{selectedReportEmployee.employeeName}</h2><p className="mt-1 text-sm text-slate-500">{selectedReportEmployee.employeeCode} · {selectedReportEmployee.designation} · {String(selectedReportEmployee.staffCategory||"service")} · {selectedReportEmployee.employmentType==="part_time"?"Part-time":"Full-time"}</p></div><button type="button" aria-label="Close report" className="rounded-lg p-2 hover:bg-slate-100" onClick={()=>setSelectedReportEmployee(null)}><X size={19}/></button></div>
      <div className="mt-4 flex items-center gap-3 rounded-2xl bg-slate-50 p-3">
        {selectedReportEmployee.profileImageUrl?<img src={selectedReportEmployee.profileImageUrl} alt={selectedReportEmployee.employeeName} className="h-16 w-16 rounded-xl object-cover"/>:<div className="grid h-16 w-16 place-items-center rounded-xl bg-blue-100 text-lg font-bold text-blue-800">{String(selectedReportEmployee.employeeName||"?").split(" ").map((x:string)=>x[0]).slice(0,2).join("")}</div>}
        <div className="min-w-0"><p className="text-sm font-bold text-slate-900">{selectedReportEmployee.employeeEmail}</p><p className="mt-1 text-xs text-slate-500">{selectedReportEmployee.employeePhone||"No phone"} · Joined {labelDate(selectedReportEmployee.joinedOn)}</p><p className="mt-1 text-xs text-slate-500">Daily rate ₹{(Number(selectedReportEmployee.dailyWagePaise||0)/100).toFixed(2)} · Earned ₹{(Number(selectedReportEmployee.earnedWagesPaise||0)/100).toFixed(2)}</p></div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[["Present",selectedReportEmployee.presentDays],["Late",selectedReportEmployee.lateDays],["Leave",selectedReportEmployee.leaveDays],["Excused",selectedReportEmployee.excusedAbsenceDays||0],["Absent",selectedReportEmployee.absentDays],["Holidays",selectedReportEmployee.holidayDays],["Working",selectedReportEmployee.workingDays],["Attendance",selectedReportEmployee.attendancePercentage===null?"N/A":selectedReportEmployee.attendancePercentage+"%"]].map(([label,value])=><div key={String(label)} className="rounded-xl border border-slate-100 p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 text-xl font-extrabold text-slate-900">{value}</p></div>)}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[["Overtime",Number(selectedReportEmployee.overtimePaise||0),"bg-violet-50 text-violet-800"],["Late deduction",Number(selectedReportEmployee.lateDeductionPaise||0),"bg-amber-50 text-amber-800"],["Advance",Number(selectedReportEmployee.advancePaise||0),"bg-rose-50 text-rose-800"],["Additions",Number(selectedReportEmployee.adjustmentAdditionsPaise||0),"bg-emerald-50 text-emerald-800"],["Net pay",Number(selectedReportEmployee.netPayPaise||0),"bg-blue-50 text-blue-900"]].map(([label,value,classes])=><div key={String(label)} className={"rounded-xl p-3 "+classes}><p className="text-[10px] font-bold uppercase tracking-wide">{label}</p><p className="mt-1 text-sm font-extrabold">₹{(Number(value)/100).toFixed(2)}</p></div>)}
      </div>
      <div className="mt-5"><h3 className="font-bold text-slate-900">Attendance breakdown</h3><div className="mt-3 space-y-3">
        {[["On time",Math.max(0,selectedReportEmployee.presentDays-selectedReportEmployee.lateDays)],["Late",selectedReportEmployee.lateDays],["Approved leave",selectedReportEmployee.leaveDays],["Excused absence",selectedReportEmployee.excusedAbsenceDays||0],["Unexcused absence",selectedReportEmployee.absentDays]].map(([label,value])=>{const count=Number(value)||0,scale=Math.max(1,Number(selectedReportEmployee.workingDays)||1);return <div key={String(label)}><div className="mb-1 flex justify-between text-xs"><span className="font-semibold text-slate-700">{label}</span><span className="text-slate-500">{count}</span></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-600" style={{width:Math.min(100,count/scale*100)+"%"}}/></div></div>;})}
      </div></div>
      <div className="mt-5"><h3 className="font-bold text-slate-900">Daily attendance</h3><div className="mt-3 max-h-64 space-y-2 overflow-y-auto">{(selectedReportEmployee.days||[]).map((d:Row)=><div key={d.date} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2"><div><p className="text-sm font-semibold">{labelDate(d.date)}</p><p className="text-xs text-slate-500">In {labelTime(d.checkInAt)} · Out {labelTime(d.checkOutAt)}</p></div><StatusPill value={d.status}/></div>)}</div></div>
      <div className="mt-5 flex justify-end"><button type="button" className={button} onClick={()=>setSelectedReportEmployee(null)}>Close report</button></div>
    </div></div>}
    {selectedEmployee&&<div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-950/55 p-3 sm:items-center sm:p-4" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedEmployee(null);}}><div className="my-2 max-h-[calc(100dvh-1rem)] w-full max-w-xl overflow-y-auto overscroll-contain rounded-3xl bg-white p-4 shadow-2xl sm:my-6 sm:max-h-[calc(100dvh-3rem)] sm:p-6">
    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Employee profile</p><h2 className="mt-1 text-xl font-extrabold text-slate-900">{selectedEmployee.full_name}</h2><p className="mt-1 text-sm text-slate-500">{selectedEmployee.employee_code} · {selectedEmployee.designation}</p></div><button type="button" aria-label="Close profile" className="rounded-lg p-2 hover:bg-slate-100" onClick={()=>setSelectedEmployee(null)}><X size={19}/></button></div>
    <div className="mt-4 flex flex-col items-center rounded-2xl bg-slate-50 p-4 text-center">
      {selectedEmployee.profile_image_key?<img src={"/api/files?key="+encodeURIComponent(selectedEmployee.profile_image_key)} alt={selectedEmployee.full_name} className="h-24 w-24 rounded-full border-4 border-white object-cover shadow"/>:<div className="grid h-24 w-24 place-items-center rounded-full bg-blue-100 text-2xl font-bold text-blue-800">{String(selectedEmployee.full_name||"?").split(" ").map((x:string)=>x[0]).slice(0,2).join("")}</div>}
      <p className="mt-3 text-base font-extrabold text-slate-900">{selectedEmployee.full_name}</p>
      <p className="mt-1 text-xs text-slate-500">{selectedEmployee.employee_code} · {selectedEmployee.designation}</p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2"><StatusPill value={selectedEmployee.status}/><span className={"rounded-full px-2 py-1 text-[11px] font-bold "+(selectedEmployee.face_enrolled?"bg-emerald-50 text-emerald-700":"bg-amber-50 text-amber-700")}>{selectedEmployee.face_enrolled?"Face enrolled":"Face not enrolled"}</span></div>
    </div>
    <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
      {[["Email",selectedEmployee.email],["Phone",selectedEmployee.phone||"—"],["Address",selectedEmployee.address||"—"],["Joining date",selectedEmployee.joined_on?labelDate(selectedEmployee.joined_on):"—"],["Fixed daily wage",Number(selectedEmployee.daily_wage_paise||0)>0?"₹"+(Number(selectedEmployee.daily_wage_paise)/100).toFixed(2):"—"]].map(([label,value])=><div key={label} className="rounded-xl border border-slate-100 p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 break-words text-sm font-semibold text-slate-800">{value}</p></div>)}
    </div>
    <div className="mt-5 rounded-2xl border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-3"><div><p className="text-sm font-bold text-slate-900">Face reference photos</p><p className="mt-1 text-[11px] text-slate-500">Only the front photo appears on employee cards. Other angles stay hidden here until opened.</p></div><button type="button" className={outline+" min-h-9"} onClick={()=>setShowFaceSamples(value=>!value)}>{showFaceSamples?"Hide photos":"Show photos"} ({employeeMedia.samples.length})</button></div>
      {employeeMediaLoading&&<p className="mt-3 text-xs text-slate-500">Loading uploaded images and documents…</p>}
      {showFaceSamples&&<div className="mt-3 grid grid-cols-3 gap-2">{employeeMedia.samples.map((sample:Row)=><div key={sample.id} className="min-w-0"><img src={sample.url} alt={String(sample.view_type)+" face view"} className="aspect-square w-full rounded-xl object-cover"/><p className="mt-1 truncate text-center text-[11px] font-semibold capitalize text-slate-600">{sample.view_type} view</p></div>)}{!employeeMedia.samples.length&&!employeeMediaLoading&&<p className="col-span-3 text-xs text-slate-400">No additional face images saved.</p>}</div>}
    </div>
    <div className="mt-4 rounded-2xl border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-3"><p className="text-sm font-bold text-slate-900">Supporting files and images</p><span className="text-[11px] text-slate-500">{employeeMedia.documents.length} uploaded</span></div>
      <div className="mt-2 space-y-2">{employeeMedia.documents.map((doc:Row)=><a key={doc.id} href={doc.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-3 rounded-xl bg-slate-50 p-2 text-xs hover:bg-blue-50">{String(doc.mime_type||"").startsWith("image/")&&<img src={doc.url} alt={doc.original_name||"Employee supporting image"} className="h-12 w-12 flex-none rounded-lg object-cover"/>}<span className="min-w-0 flex-1"><span className="block truncate font-semibold text-blue-700">{doc.original_name||"Uploaded file"}</span><span className="mt-1 block text-[10px] text-slate-500">{doc.mime_type||"File"} · {Math.max(1,Math.round(Number(doc.size_bytes||0)/1024))} KB</span></span><span className="shrink-0 font-semibold text-blue-700">Open</span></a>)}{!employeeMedia.documents.length&&!employeeMediaLoading&&<p className="text-xs text-slate-400">No supporting documents uploaded.</p>}</div>
    </div>
    {admin&&selectedEmployee.status==="active"&&<div className="mt-4"><EmployeePayrollActions employee={{id:selectedEmployee.id,full_name:selectedEmployee.full_name,employee_code:selectedEmployee.employee_code}} onSaved={refresh}/></div>}
    <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
      <button type="button" className={outline+" min-h-11"} onClick={()=>{setSelectedEmployee(null);startEdit(selectedEmployee);}}>Edit employee details</button>
      <button type="button" className={button+" min-h-11 sm:col-span-2"} disabled={selectedEmployee.status!=="active"||!selectedEmployee.face_enrolled} onClick={()=>{setAttendanceTarget(selectedEmployee);setSelectedEmployee(null);navigateTo("Scanner");}}>Take attendance</button>
    </div>
    {(selectedEmployee.status!=="active"||!selectedEmployee.face_enrolled)&&<p className="mt-2 text-center text-[11px] text-amber-700">{selectedEmployee.status!=="active"?"Set this employee to Active before attendance.":"Enroll the front, left and right face references before attendance."}</p>}
    <div className="mt-3 flex justify-end"><button type="button" className={outline} onClick={()=>setSelectedEmployee(null)}>Close profile</button></div>
  </div></div>}
  {employeeModal&&<div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 p-3 sm:items-center sm:p-4"><div className="my-2 max-h-[calc(100dvh-1rem)] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-3xl bg-white p-4 shadow-2xl sm:my-8 sm:max-h-[calc(100dvh-2rem)] sm:p-8"><div className="flex items-start justify-between"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Employee</p><h2 className="mt-1 text-xl font-extrabold">{editing?"Edit employee":"Add employee"}</h2><p className="mt-1 text-xs text-slate-500">Employee ID is automatic · used for records, not login.</p></div><button onClick={()=>setEmployeeModal(false)} className="rounded-xl p-2 hover:bg-slate-100"><X size={20}/></button></div>
      {formError&&<div className="mt-4"><Notice tone="error" message={formError}/></div>}
      <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={saveEmployee}>
        <section className="sm:col-span-2 rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-extrabold text-slate-900">1. Employee details</h3>
          <p className="mt-1 text-xs text-slate-500">Basic information and employment details.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-semibold">Full name <span className="text-rose-600">*</span><input className={field+" mt-1"} value={employeeForm.fullName} onChange={e=>setEmployeeForm({...employeeForm,fullName:e.target.value})} required/></label>
            <label className="text-sm font-semibold">Email <span className="text-rose-600">*</span><input className={field+" mt-1"} type="email" value={employeeForm.email} onChange={e=>setEmployeeForm({...employeeForm,email:e.target.value})} required/></label>
            <label className="text-sm font-semibold">Phone number <span className="text-rose-600">*</span><input className={field+" mt-1"} type="tel" autoComplete="tel" inputMode="tel" value={employeeForm.phone} onChange={e=>setEmployeeForm({...employeeForm,phone:e.target.value})} required minLength={7} maxLength={30} placeholder="Employee contact number"/></label>
            <label className="text-sm font-semibold">Designation <span className="text-rose-600">*</span><input className={field+" mt-1"} value={employeeForm.designation} onChange={e=>setEmployeeForm({...employeeForm,designation:e.target.value})} required/></label>
            <label className="text-sm font-semibold">Assigned branch <span className="text-rose-600">*</span><select className={field+" mt-1"} value={employeeForm.branchId} onChange={e=>setEmployeeForm({...employeeForm,branchId:e.target.value})} required><option value="">Select branch</option>{branches.map((branch:Row)=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select><span className="mt-1 block text-xs font-normal text-slate-500">New attendance and requests use this branch. Past attendance stays in its original branch after a transfer.</span></label>
            <label className="text-sm font-semibold">Joining date <span className="text-rose-600">*</span><input className={field+" mt-1"} type="date" value={employeeForm.joinedOn} onChange={e=>setEmployeeForm({...employeeForm,joinedOn:e.target.value})} required/></label>
            <label className="text-sm font-semibold">Fixed daily wage (₹) <span className="text-rose-600">*</span><input className={field+" mt-1"} type="number" min="0" max="10000000" step="0.01" inputMode="decimal" value={employeeForm.dailyWage} onChange={e=>setEmployeeForm({...employeeForm,dailyWage:e.target.value})} required/></label>
            <label className="text-sm font-semibold">Staff category
              <select className={field+" mt-1"} value={employeeForm.staffCategory} onChange={e=>setEmployeeForm({...employeeForm,staffCategory:e.target.value,staffSubcategory:e.target.value==="service"?employeeForm.staffSubcategory:""})}>
                <option value="girls">Girls</option><option value="supervisor">Supervisors</option><option value="manager">Managers</option><option value="service">Service</option>
              </select>
            </label>
            <label className="text-sm font-semibold">Service subcategory
              <select className={field+" mt-1"} value={employeeForm.staffSubcategory} onChange={e=>setEmployeeForm({...employeeForm,staffSubcategory:e.target.value})} disabled={employeeForm.staffCategory!=="service"}>
                <option value="">Not applicable</option><option value="housekeeping">Housekeeping</option><option value="security">Security</option><option value="maintenance">Maintenance</option>
              </select>
            </label>
            <label className="text-sm font-semibold">Employment type
              <select className={field+" mt-1"} value={employeeForm.employmentType} onChange={e=>setEmployeeForm({...employeeForm,employmentType:e.target.value})}>
                <option value="full_time">Full-time</option><option value="part_time">Part-time</option>
              </select>
            </label>
            <div className="rounded-xl border border-blue-100 bg-blue-50 p-3">
              <p className="text-xs font-bold text-blue-900">{employeeForm.employmentType==="full_time"?"Full-time":"Part-time"} shift override</p>
              <p className="mt-1 text-[11px] text-blue-800">Leave both empty to use the branch's {employeeForm.employmentType==="full_time"?"full-time":"part-time"} shift.</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-xs font-semibold">Starts<input type="time" className={field+" mt-1"} value={employeeForm.shiftStartOverride} onChange={e=>setEmployeeForm({...employeeForm,shiftStartOverride:e.target.value})}/></label>
                <label className="text-xs font-semibold">Ends<input type="time" className={field+" mt-1"} value={employeeForm.shiftEndOverride} onChange={e=>setEmployeeForm({...employeeForm,shiftEndOverride:e.target.value})}/></label>
              </div>
            </div>
            <label className="text-sm font-semibold">Late deduction override (₹)
              <input className={field+" mt-1"} type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={employeeForm.lateDeductionOverride} onChange={e=>setEmployeeForm({...employeeForm,lateDeductionOverride:e.target.value})} placeholder="Use branch default"/>
              <span className="mt-1 block text-xs font-normal text-slate-500">Optional. Admin-only employee-specific amount per late day.</span>
            </label>
            <label className="text-sm font-semibold sm:col-span-2">Address <textarea className={field+" mt-1 min-h-20"} value={employeeForm.address} onChange={e=>setEmployeeForm({...employeeForm,address:e.target.value})} maxLength={500} placeholder="Employee residential address"/></label>
            <div className="text-sm font-semibold">Employment status
              <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Employment status">
                <button type="button" aria-pressed={employeeForm.status==="active"} onClick={()=>setEmployeeForm({...employeeForm,status:"active"})} className={"min-h-11 rounded-xl border px-3 py-2 text-sm font-bold transition "+(employeeForm.status==="active"?"border-emerald-600 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-100":"border-slate-200 bg-white text-slate-500 hover:bg-slate-50")}>Active</button>
                <button type="button" aria-pressed={employeeForm.status==="inactive"} onClick={()=>{setEmployeeForm({...employeeForm,status:"inactive"});setFaceSampleFiles([]);setFaceConsentConfirmed(false);if(faceSamplesUploadInput.current)faceSamplesUploadInput.current.value="";if(faceSampleCameraInput.current)faceSampleCameraInput.current.value="";}} className={"min-h-11 rounded-xl border px-3 py-2 text-sm font-bold transition "+(employeeForm.status==="inactive"?"border-slate-600 bg-slate-100 text-slate-900 ring-2 ring-slate-200":"border-slate-200 bg-white text-slate-500 hover:bg-slate-50")}>Inactive</button>
              </div>
              <span className="mt-1 block text-xs font-normal text-slate-400">Inactive employees cannot sign in or take attendance.</span>
            </div>
            {!editing&&<label className="text-sm font-semibold sm:col-span-2">Initial password <span className="text-rose-600">*</span><input className={field+" mt-1"} type="password" minLength={12} value={employeeForm.initialPassword} onChange={e=>setEmployeeForm({...employeeForm,initialPassword:e.target.value})} required/><span className="mt-1 block text-xs font-normal text-slate-400">12+ characters · changed at first login.</span></label>}
          </div>
        </section>
        <section className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="text-sm font-extrabold text-slate-900">2. Face reference photos</h3>
          <p className="mt-1 text-xs text-slate-500">The front photo is the primary employee-card image. Add left and right views for matching. Save all photos together below.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-sm font-semibold">Front / primary photo <span className="text-rose-600">{editing?"(replace only when needed)":"*"}</span></p>
              <p className="mt-1 text-[11px] text-slate-500">This photo appears on the Team Directory card.</p>
              <input ref={profileUploadInput} className="hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const selected=e.currentTarget.files?.[0]||null;e.currentTarget.value="";void chooseProfilePhoto(selected);}}/>
              <input ref={profileCameraInput} className="hidden" type="file" accept="image/jpeg,image/png,image/webp" capture="user" onChange={e=>{const selected=e.currentTarget.files?.[0]||null;e.currentTarget.value="";void chooseProfilePhoto(selected);}}/>
              <div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={compressingProfile} className={outline+" min-h-10"} onClick={()=>profileUploadInput.current?.click()}>Upload front photo</button><button type="button" disabled={compressingProfile} className={outline+" min-h-10"} onClick={()=>profileCameraInput.current?.click()}><Camera size={15}/> Take front photo</button></div><p className="mt-2 text-[11px] text-slate-500">{compressingProfile?"Optimizing photo for upload…":"Photos larger than 700 KB are automatically compressed to fit the upload limit."}</p>
              {profilePreviewUrl?<div className="mt-3 flex items-center gap-3 rounded-xl bg-slate-50 p-2"><img src={profilePreviewUrl} alt="New front profile preview" className="h-20 w-20 rounded-xl object-cover"/><div className="min-w-0"><p className="text-xs font-bold text-emerald-700">New front photo selected</p><p className="truncate text-[11px] text-slate-500">{profileFile?.name} · {profileFile?Math.ceil(profileFile.size/1024):0} KB / 700 KB</p><button type="button" className="mt-1 text-xs font-bold text-rose-700" onClick={()=>setProfileFile(null)}>Remove selection</button></div></div>
                :editing?.profile_image_key?<div className="mt-3 flex items-center gap-3 rounded-xl bg-slate-50 p-2"><img src={"/api/files?key="+encodeURIComponent(editing.profile_image_key)} alt="Saved front profile" className="h-20 w-20 rounded-xl object-cover"/><div><p className="text-xs font-bold text-slate-800">Saved primary photo</p><p className="text-[11px] text-slate-500">Upload a replacement only when needed.</p></div></div>
                :<p className="mt-3 text-xs text-slate-500">No front photo selected.</p>}
            </div>
            <div id="employee-face-samples" tabIndex={-1} className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-sm font-semibold">Side-view photos <span className="text-rose-600">(left and right required)</span></p>
              <input ref={faceSamplesUploadInput} className="hidden" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={employeeForm.status==="inactive"} onChange={e=>{const incoming=Array.from(e.target.files||[]);setFaceSampleFiles(current=>[...current,...incoming].slice(0,4));e.currentTarget.value="";}}/>
              <input ref={faceSampleCameraInput} className="hidden" type="file" accept="image/jpeg,image/png,image/webp" capture="user" disabled={employeeForm.status==="inactive"} onChange={e=>{const incoming=e.target.files?.[0];if(incoming)setFaceSampleFiles(current=>[...current,incoming].slice(0,4));e.currentTarget.value="";}}/>
              <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={outline+" min-h-10"} onClick={()=>faceSamplesUploadInput.current?.click()} disabled={employeeForm.status==="inactive"}>Upload side photos</button><button type="button" className={outline+" min-h-10"} onClick={()=>faceSampleCameraInput.current?.click()} disabled={employeeForm.status==="inactive"}><Camera size={15}/> Take side photo</button></div>
              <p className="mt-2 text-[11px] text-slate-500">{employeeForm.status==="inactive"?"Set the employee to Active before enrolling face references.":"Choose the left-turned image first and right-turned image second. Use the same employee, bright even lighting and a clear full face."}</p>
              <p className="mt-2 text-xs font-bold text-slate-700">Saved references: {Number(editing?.face_sample_count||0)} · New side photos selected: {faceSampleFiles.length}</p>
              {!!faceSamplePreviewUrls.length&&<div className="mt-3 grid grid-cols-2 gap-2">{faceSamplePreviewUrls.map((url,index)=><div key={url} className="relative rounded-xl border border-slate-200 p-2"><img src={url} alt={"Side face view "+(index+1)} className="aspect-square w-full rounded-lg object-cover"/><p className="mt-1 truncate text-center text-[10px] font-semibold text-slate-600">{index===0?"Left view":index===1?"Right view":"Additional view"}</p><button type="button" aria-label={"Remove side photo "+(index+1)} className="absolute right-1 top-1 rounded-full bg-white/95 px-2 py-1 text-[10px] font-bold text-rose-700 shadow" onClick={()=>setFaceSampleFiles(current=>current.filter((_,i)=>i!==index))}>Remove</button></div>)}</div>}
            </div>
          </div>
          <label className="mt-4 flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm">
            <input type="checkbox" className="mt-1" checked={faceConsentConfirmed} disabled={employeeForm.status==="inactive"} onChange={e=>setFaceConsentConfirmed(e.target.checked)}/>
            <span><span className="font-semibold text-slate-800">The employee has been informed and agreed to face-based attendance *</span><span className="mt-1 block text-xs font-normal text-slate-600">Consent is time-stamped with the Admin account. Provide a non-biometric attendance option.</span></span>
          </label>
        </section>
        <section className="sm:col-span-2 rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-extrabold text-slate-900">3. Supporting documents</h3>
          <p className="mt-1 text-xs text-slate-500">Upload relevant employee documents only where the business has a clear reason and permission to retain them.</p>
          <input ref={documentUploadInput} className="hidden" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e=>{const incoming=Array.from(e.target.files||[]);setDocumentFiles(current=>[...current,...incoming].slice(0,10));e.currentTarget.value="";}}/>
          <input ref={documentCameraInput} className="hidden" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>{const incoming=e.target.files?.[0];if(incoming)setDocumentFiles(current=>[...current,incoming].slice(0,10));e.currentTarget.value="";}}/>
          <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={outline+" min-h-10"} onClick={()=>documentUploadInput.current?.click()}>Upload documents</button><button type="button" className={outline+" min-h-10"} onClick={()=>documentCameraInput.current?.click()}><Camera size={15}/> Take document photo</button></div>
          {documentFiles.length>0&&<div className="mt-3 space-y-2">{documentFiles.map((file,idx)=><div key={file.name+"-"+idx} className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-slate-50 p-2 text-xs"><span className="min-w-0 truncate font-semibold text-slate-700">{file.name}</span><button type="button" className="shrink-0 font-bold text-rose-700" onClick={()=>setDocumentFiles(current=>current.filter((_,i)=>i!==idx))}>Remove</button></div>)}</div>}
          <p className="mt-3 text-[11px] text-slate-500">PDF, JPEG, PNG or WebP · up to 5 MB each. Aadhaar/PAN images contain sensitive personal data; store them only if required by the employer's approved policy.</p>
        </section>
        {editing&&<div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4 sm:col-span-2"><p className="w-full text-xs text-slate-500">Staff Attendance is a branch-specific permission. Only one active operator can be assigned per branch.</p>
          {employeeForm.status==="active"&&<button type="button" className={outline} onClick={()=>void enrollFace(editing)} disabled={!editing.profile_image_key}>{editing.face_enrolled?"Re-enrol face":"Enrol face"}</button>}
          {employeeForm.status==="active"&&<button type="button" className={outline+(editing.can_operate_attendance?" text-emerald-700":" text-blue-700")} onClick={()=>void setAttendanceOperator(editing,!editing.can_operate_attendance)}>{editing.can_operate_attendance?"Revoke Staff Attendance access":"Grant Staff Attendance access"}</button>}
          {editing.face_enrolled&&<button type="button" className={outline+" text-amber-700"} onClick={async()=>{if(!window.confirm("Remove this employee's stored face template?"))return;try{await api("employees/"+editing.id+"/face-template",{method:"DELETE"});showNotice("Face template removed.");setEmployeeModal(false);refresh();}catch(err){setFormError(err instanceof Error?err.message:"Face template could not be removed.");}}}>Remove face data</button>}
          <button type="button" className={outline+" text-rose-700"} onClick={()=>void deactivate(editing.id)}>Move to Trash</button>
        </div>}
        <div className="flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-end"><button type="button" className={outline+" w-full sm:w-auto"} onClick={()=>setEmployeeModal(false)}>Cancel</button><button className={button+" w-full sm:w-auto"} disabled={saving||compressingProfile}>{compressingProfile?"Optimizing photo…":saving?"Saving…":editing?"Save changes & photos":"Save employee & photos"}</button></div>
      </form>
    </div></div>}
  </div>;
}
