import { defineHandler } from "nitro";
import { ApiError,amountToPaise,assertSameOrigin,audit,branchForWorkDate,canAccessEmployeeFile,hasConfiguredWorkplaceLocation,createSession,dateList,errorResponse,getDb,getEnv,getSessionUser,haversineMeters,evaluateGeofence,hashPassword,insertInitialAdmin,json,parseWeekly,randomId,readJson,requireAdmin,requireUser,sha256Hex,statusForTime,text,todayInZone,validDate,validDateRange,validClockTime,localDateTimeToIso,validEmail,verifyPassword,weekdayName,nextAttendanceAction,generateTotpSecret,encryptTotpSecret,decryptTotpSecret,verifyTotpCode } from "../../utils/workforce";
import { decryptFaceDescriptor,encryptFaceDescriptor,faceDescriptorSimilarity,FACE_MODEL_VERSION,FACE_DESCRIPTOR_LENGTH } from "../../utils/face";

async function settings(db:any,branchId:string){
 let row=await db.prepare("SELECT * FROM branch_settings WHERE branch_id=?").bind(branchId).first();
 if(row)return row;
 const now=new Date().toISOString();
 // A missing branch settings row must not make the GPS setup screen or payroll APIs crash.
 // Defaults intentionally keep coordinates NULL: no attendance until an Admin sets the real pin.
 await db.prepare("INSERT OR IGNORE INTO branch_settings(branch_id,shop_name,timezone,latitude,longitude,radius_meters,max_accuracy_meters,shift_start,late_grace_minutes,weekly_holidays_json,created_at,updated_at) VALUES(?,?,?,NULL,NULL,100,35,'09:00',10,'[\"Sunday\"]',?,?)").bind(branchId,"Kids World","Asia/Kolkata",now,now).run();
 row=await db.prepare("SELECT * FROM branch_settings WHERE branch_id=?").bind(branchId).first();
 if(!row)throw new ApiError(503,"Branch settings could not be initialized. Verify that database migrations 0009 and 0010 are applied.");
 return row;
}
async function resolveBranchContext(db:any,user:any,req:Request):Promise<string>{
 const requested=(req.headers.get("X-Branch-Id")||"branch-1").trim();
 if(user.role==="attendance_operator"){
  const grant=await db.prepare("SELECT branch_1_access,branch_2_access FROM attendance_operator_accounts WHERE user_id=? AND revoked_at IS NULL").bind(user.id).first();
  const allowed=requested==="branch-1"?grant?.branch_1_access===1:requested==="branch-2"?grant?.branch_2_access===1:false;
  if(!allowed)throw new ApiError(403,"This operator account is not authorized for the selected branch.");
  const selected=await db.prepare("SELECT id FROM branches WHERE id=? AND is_active=1").bind(requested).first();
  if(!selected)throw new ApiError(400,"Select an active authorized branch workspace.");
  return String(selected.id);
 }
 if(user.role==="employee"){
  const employee=await db.prepare("SELECT branch_id FROM employees WHERE id=? AND deleted_at IS NULL").bind(user.employee_id).first();
  if(!employee?.branch_id)throw new ApiError(409,"Your employee profile has not been assigned to Branch 1 or Branch 2. Ask the administrator to assign a branch.");
  return String(employee.branch_id);
 }
 const selected=await db.prepare("SELECT id FROM branches WHERE id=? AND is_active=1").bind(requested).first();
 if(!selected)throw new ApiError(400,"Select a valid active branch before opening this workspace.");
 return String(selected.id);
}
async function requireAttendanceOperator(db:any,user:any,branchId:string){
 if(user.role==="admin")return;
 if(user.role==="attendance_operator"){
  const grant=await db.prepare("SELECT 1 AS allowed FROM attendance_operator_accounts WHERE user_id=? AND revoked_at IS NULL AND ((?='branch-1' AND branch_1_access=1) OR (?='branch-2' AND branch_2_access=1))").bind(user.id,branchId,branchId).first();
  if(!grant)throw new ApiError(403,"This operator account is not authorized for the selected branch.");
  return;
 }
 if(user.role!=="employee"||!user.employee_id)throw new ApiError(403,"Only an administrator or authorized attendance operator can use the scanner.");
 const grant=await db.prepare("SELECT 1 AS allowed FROM attendance_operator_access WHERE user_id=? AND branch_id=? AND revoked_at IS NULL").bind(user.id,branchId).first();
 if(!grant)throw new ApiError(403,"This employee is not the authorized attendance operator for this branch. Ask the administrator for access.");
}
async function listEmployeeMediaKeys(bucket:any,employeeId:string):Promise<string[]>{
 const prefixes=[`profiles/${employeeId}/`,`employee-documents/${employeeId}/`,`face-samples/${employeeId}/`,`requests/${employeeId}/`,`attendance/${employeeId}/`];
 const keys=new Set<string>();
 for(const prefix of prefixes){
  let cursor:string|undefined;
  do{
   const page=await bucket.list({prefix,limit:1000,...(cursor?{cursor}:{})});
   for(const object of page.objects||[])if(object.key)keys.add(String(object.key));
   cursor=page.truncated&&page.cursor?String(page.cursor):undefined;
  }while(cursor);
 }
 return Array.from(keys);
}


async function makeEmployeeCode(db:any,branchId:string){
 const branchKey=branchId==="branch-1"?"B1":branchId==="branch-2"?"B2":"";
 if(!branchKey)throw new ApiError(400,"Choose a valid branch before generating an employee login ID.");
 const pattern="KW-"+branchKey+"-[0-9]*";
 const row=await db.prepare("SELECT MAX(CAST(SUBSTR(employee_code,7) AS INTEGER)) AS last_code FROM employees WHERE employee_code GLOB ?").bind(pattern).first();
 const next=Number(row?.last_code||0)+1;
 if(next>999)throw new ApiError(409,"This branch has reached its 999 employee login-ID limit.");
 return "KW-"+branchKey+"-"+String(next).padStart(3,"0");
}

function validTimeOfDay(value:string):boolean{
 return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
function validateAdminAttendanceRange(start:string,end:string,timezone:string){
 if(!validDate(start)||!validDate(end)||end<start)throw new ApiError(400,"Select a valid attendance date or date range.");
 const today=todayInZone(timezone||"Asia/Kolkata");
 if(end>=today)throw new ApiError(400,"The current and future business dates cannot be purged. Select completed attendance dates only.");
 const days=(Date.parse(end+"T00:00:00Z")-Date.parse(start+"T00:00:00Z"))/86400000+1;
 if(!Number.isInteger(days)||days<1||days>366)throw new ApiError(400,"Select a date range of no more than 366 completed days.");
 return days;
}
async function attendanceRows(db:any,user:any,date:string,branchId:string,timeZone="Asia/Kolkata"){
 const q=user.role==="admin"
 ? "SELECT e.id employee_id,e.branch_id,a.id attendance_id,e.employee_code,e.full_name,e.designation,e.joined_on,e.profile_image_key,e.status employee_status,a.work_date,a.branch_id attendance_branch_id,a.state,a.check_in_at,a.check_out_at,a.check_in_latitude,a.check_in_longitude,a.check_in_accuracy,a.check_in_distance_meters,a.check_in_evidence_key,a.check_out_evidence_key FROM employees e LEFT JOIN attendance_days a ON a.employee_id=e.id AND a.work_date=? AND a.branch_id=? WHERE (e.branch_id=? OR EXISTS(SELECT 1 FROM employee_branch_history h WHERE h.employee_id=e.id AND (h.from_branch_id=? OR h.to_branch_id=?))) AND e.status='active' AND e.deleted_at IS NULL ORDER BY e.full_name"
 : "SELECT e.id employee_id,e.branch_id,a.id attendance_id,e.employee_code,e.full_name,e.designation,e.joined_on,e.profile_image_key,e.status employee_status,a.work_date,a.branch_id attendance_branch_id,a.state,a.check_in_at,a.check_out_at,a.check_in_latitude,a.check_in_longitude,a.check_in_accuracy,a.check_in_distance_meters,a.check_in_evidence_key,a.check_out_evidence_key FROM employees e LEFT JOIN attendance_days a ON a.employee_id=e.id AND a.work_date=? AND a.branch_id=? WHERE e.id=? AND e.branch_id=? AND e.status='active' AND e.deleted_at IS NULL";
 const result=user.role==="admin"?await db.prepare(q).bind(date,branchId,branchId,branchId,branchId).all():await db.prepare(q).bind(date,branchId,user.employee_id,branchId).all();
 let rows=result.results||[];
 if(user.role==="admin"&&rows.length){
  const ids=rows.map((row:any)=>row.employee_id);
  const history=await db.prepare("SELECT employee_id,from_branch_id,to_branch_id,changed_at FROM employee_branch_history WHERE employee_id IN ("+ids.map(()=>"?").join(",")+") ORDER BY changed_at").bind(...ids).all();
  const byEmployee=new Map<string,any[]>();
  for(const entry of history.results||[]){const key=String(entry.employee_id);byEmployee.set(key,[...(byEmployee.get(key)||[]),entry]);}
  rows=rows.filter((row:any)=>branchForWorkDate(row,byEmployee.get(String(row.employee_id))||[],date,timeZone)===branchId||row.attendance_branch_id===branchId);
 }
 if(!rows.length)return rows;
 const cycleRows=await db.prepare("SELECT id,employee_id,cycle_number,state,check_in_at,check_out_at,check_in_accuracy,check_in_distance_meters,check_out_accuracy,check_out_distance_meters FROM attendance_cycles WHERE branch_id=? AND work_date=? ORDER BY employee_id,cycle_number").bind(branchId,date).all();
 const byEmployeeCycles=new Map<string,any[]>();
 for(const cycle of cycleRows.results||[]){
  const key=String(cycle.employee_id);
  byEmployeeCycles.set(key,[...(byEmployeeCycles.get(key)||[]),cycle]);
 }
 return rows.map((row:any)=>{
  const cycles=byEmployeeCycles.get(String(row.employee_id))||[];
  const totalWorkedMinutes=cycles.reduce((total:number,cycle:any)=>{if(!cycle.check_out_at)return total;const minutes=(Date.parse(String(cycle.check_out_at))-Date.parse(String(cycle.check_in_at)))/60000;return Number.isFinite(minutes)&&minutes>0?total+Math.floor(minutes):total;},0);
  return {...row,cycles,cycleCount:cycles.length,checkInCount:cycles.length,checkOutCount:cycles.filter((cycle:any)=>Boolean(cycle.check_out_at)).length,hasOpenCycle:cycles.some((cycle:any)=>!cycle.check_out_at),totalWorkedMinutes};
 });
}
async function verifyEvidence(env:any,key:string,employeeId:string,purpose:string){
 if(!env.MEDIA)throw new ApiError(503,"R2 private image storage is not configured.");
 if(!key||key.length>500||key.includes("..")||key.startsWith("/"))throw new ApiError(400,"Invalid image evidence reference.");
 const obj=await env.MEDIA.head(key);if(!obj)throw new ApiError(400,"Uploaded image evidence was not found.");
 const m=obj.customMetadata||{};if(m.employeeId!==employeeId||m.purpose!==purpose)throw new ApiError(403,"Image evidence does not belong to this employee and action.");
}
async function location(db:any,b:any,branchId?:string){
 const s=await settings(db,branchId);if(!s||s.latitude===null||s.longitude===null)throw new ApiError(409,"The owner must configure the shop coordinates before attendance can be marked.");
 const lat=Number(b.latitude),lng=Number(b.longitude),accuracy=Number(b.accuracy),capturedAt=Date.parse(String(b.capturedAt||"")),ageMs=Date.now()-capturedAt;
 if(!Number.isFinite(lat)||lat < -90||lat > 90||!Number.isFinite(lng)||lng < -180||lng > 180||!Number.isFinite(accuracy)||accuracy<1||accuracy>1000)throw new ApiError(400,"Valid GPS coordinates and accuracy are required.");
 if(!Number.isFinite(capturedAt)||ageMs < -5000||ageMs > 60000)throw new ApiError(422,"The GPS reading is missing, too old or has an invalid timestamp. Capture a fresh location and retry.");
 const maxAccuracy=Number(s.max_accuracy_meters);
 const distance=haversineMeters(lat,lng,Number(s.latitude),Number(s.longitude)),radius=Number(s.radius_meters);
 const geofence=evaluateGeofence(distance,accuracy,radius,maxAccuracy);
 if(!geofence.allowed){
  if(geofence.reason==="poor_accuracy")throw new ApiError(422,`GPS fix reports about ±${Math.round(accuracy)} m accuracy; this workplace allows ±${maxAccuracy} m. The reported point is about ${Math.round(distance)} m from the saved workplace pin, with a configured radius of ${radius} m. Improve the GPS fix or verify the saved coordinates; attendance was not marked.`);
  if(geofence.reason==="outside")throw new ApiError(403,`The reported point is about ${Math.round(distance)} m from the saved workplace pin (GPS uncertainty ±${Math.round(accuracy)} m); the allowed radius is ${radius} m. Verify the pin and retry from the workplace.`);
  if(geofence.reason==="uncertain")throw new ApiError(422,`The reported point is about ${Math.round(distance)} m from the saved workplace pin with ±${Math.round(accuracy)} m uncertainty. That uncertainty overlaps the ${radius} m geofence boundary. Get a more accurate fix or verify the workplace pin; attendance was not marked.`);
  throw new ApiError(503,"The branch geofence settings are invalid. Ask an administrator to review the GPS settings.");
 }
 return {s,lat,lng,accuracy,distance};
}
async function markAttendance(db:any,env:any,user:any,b:any,kind:"check_in"|"check_out"){
 if(user.role!=="employee"||!user.employee_id)throw new ApiError(403,"Only an employee can mark personal attendance.");
 const employee=await db.prepare("SELECT branch_id FROM employees WHERE id=? AND deleted_at IS NULL").bind(user.employee_id).first();
 if(!employee?.branch_id)throw new ApiError(409,"Your employee profile is not assigned to a branch.");
 const branchId=String(employee.branch_id),loc=await location(db,b,branchId),evidence=text(b.evidenceKey,500);
 await verifyEvidence(env,evidence,user.employee_id,"attendance");
 const now=new Date(),timestamp=now.toISOString(),day=todayInZone(loc.s.timezone||"Asia/Kolkata",now),eventId=randomId();
 if(kind==="check_in"){
  const state=statusForTime(now,loc.s.shift_start,Number(loc.s.late_grace_minutes),loc.s.timezone||"Asia/Kolkata");
  try{
   await db.batch([
     db.prepare("INSERT INTO attendance_days(id,employee_id,branch_id,work_date,state,check_in_at,check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,check_in_evidence_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(randomId(),user.employee_id,branchId,day,state,timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,evidence,timestamp,timestamp),
     db.prepare("INSERT INTO attendance_events(id,employee_id,branch_id,work_date,event_type,occurred_at,latitude,longitude,accuracy_meters,distance_meters,evidence_key,actor_user_id,metadata_json) VALUES(?,?,?,?,'check_in',?,?,?,?,?,?,?,?)").bind(eventId,user.employee_id,branchId,day,timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,evidence,user.id,JSON.stringify({state,radiusMeters:loc.s.radius_meters})),
     db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) VALUES(?,?,?,'Employee checked in','attendance',?,?,?,?)").bind(randomId(),user.id,user.full_name,eventId,JSON.stringify({date:day,state,distanceMeters:Math.round(loc.distance)}),timestamp,branchId)
   ]);
  }catch{throw new ApiError(409,"A check-in already exists for today. Contact the administrator if it needs correction.");}
  return {ok:true,event:kind,date:day,timestamp,state,distanceMeters:Math.round(loc.distance)};
 }
  const existing=await db.prepare("SELECT id,check_in_at,check_out_at FROM attendance_days WHERE employee_id=? AND work_date=? AND branch_id=?").bind(user.employee_id,day,branchId).first();
 if(!existing?.check_in_at)throw new ApiError(409,"You must check in before checking out.");
 if(existing.check_out_at)throw new ApiError(409,"You have already checked out today.");
  const updated=await db.prepare("UPDATE attendance_days SET check_out_at=?,check_out_latitude=?,check_out_longitude=?,check_out_accuracy=?,check_out_distance_meters=?,check_out_evidence_key=?,updated_at=? WHERE id=? AND branch_id=? AND check_out_at IS NULL").bind(timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,evidence,timestamp,existing.id,branchId).run();
 if(updated.meta?.changes!==1)throw new ApiError(409,"Attendance was updated by another request. Refresh and try again.");
 await db.batch([
   db.prepare("INSERT INTO attendance_events(id,employee_id,branch_id,work_date,event_type,occurred_at,latitude,longitude,accuracy_meters,distance_meters,evidence_key,actor_user_id,metadata_json) VALUES(?,?,?,?,'check_out',?,?,?,?,?,?,?,?)").bind(eventId,user.employee_id,branchId,day,timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,evidence,user.id,JSON.stringify({radiusMeters:loc.s.radius_meters})),
   db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) VALUES(?,?,?,'Employee checked out','attendance',?,?,?,?)").bind(randomId(),user.id,user.full_name,eventId,JSON.stringify({date:day,distanceMeters:Math.round(loc.distance)}),timestamp,branchId)
 ]);
 return {ok:true,event:kind,date:day,timestamp,distanceMeters:Math.round(loc.distance)};
}

export default defineHandler(async(event:any)=>{
 const req=event.req as Request,url=new URL(req.url),method=req.method.toUpperCase(),path=url.pathname.replace(/^\/api\/?/,"").replace(/\/+$/,""),parts=path?path.split("/").map(decodeURIComponent):[];
 try{
  const env=getEnv(event),db=getDb(env);
  if(method==="GET"&&path==="health")return json({ok:true,service:"Kids World Workforce API",databaseConfigured:Boolean(env.DB),imageStorageConfigured:Boolean(env.MEDIA),checkedAt:new Date().toISOString()});
  if(method==="GET"&&path==="setup/status"){const r=await db.prepare("SELECT COUNT(*) count FROM users WHERE role='admin'").first();return json({needsSetup:Number(r?.count||0)===0,bootstrapAvailable:Boolean(env.BOOTSTRAP_SECRET),faceEncryptionConfigured:Boolean(env.FACE_TEMPLATE_ENCRYPTION_KEY)});}
  if(method==="POST"&&path==="setup/bootstrap"){assertSameOrigin(req);
   const b=await readJson<any>(req);if(!env.BOOTSTRAP_SECRET)throw new ApiError(503,"Set BOOTSTRAP_SECRET before creating the first owner.");
   const supplied=text(b.bootstrapSecret,256);if(!supplied||await sha256Hex(supplied)!==await sha256Hex(env.BOOTSTRAP_SECRET))throw new ApiError(403,"The one-time setup secret is incorrect.");
   const email=text(b.email,254).toLowerCase(),name=text(b.fullName,120);if(!validEmail(email)||name.length<2)throw new ApiError(400,"Enter a valid owner name and email.");
   const pass=await hashPassword(String(b.password||"")),id=randomId(),now=new Date().toISOString();
   // The conditional INSERT is atomic, so concurrent bootstrap requests cannot
   // create more than one initial owner account.
   if(!await insertInitialAdmin(db,id,email,name,pass,now))throw new ApiError(409,"The owner account already exists. Initial setup is closed.");
   const setCookie=await createSession(db,id,req);await audit(db,{id,employee_id:null,email,full_name:name,role:"admin",must_change_password:0},"Initial owner created","user",id);
   return json({ok:true,user:{id,email,fullName:name,role:"admin",mustChangePassword:false}},201,{"Set-Cookie":setCookie});
  }
  if(method==="POST"&&path==="auth/login"){assertSameOrigin(req);
   const b=await readJson<any>(req),identity=text(b.loginId??b.email,254),password=String(b.password||""),accessMode=text(b.accessMode,20)||"employee",requestedBranch=text(b.branchId,80)||"branch-1",totpCode=text(b.totpCode,6);
   if(!identity||!password||password.length>128||!["admin","employee","attendance"].includes(accessMode))throw new ApiError(400,"Enter your assigned login ID, password and access portal.");
   const ip=req.headers.get("CF-Connecting-IP")||"unknown",ipHash=await sha256Hex(url.hostname+"|"+ip);
   const attempt=await db.prepare("SELECT failure_count,window_started_at,blocked_until FROM login_attempts WHERE ip_hash=?").bind(ipHash).first();
   if(attempt?.blocked_until&&new Date(attempt.blocked_until).getTime()>Date.now())throw new ApiError(429,"Too many unsuccessful attempts. Try later.");
   const u=await db.prepare("SELECT u.id,u.employee_id,u.email,u.full_name,u.role,u.password_hash,u.is_active,u.must_change_password,u.login_id,u.totp_enabled,u.totp_secret_ciphertext,u.totp_secret_iv,oa.operator_code,oa.branch_1_access,oa.branch_2_access,CASE WHEN oa.user_id IS NOT NULL THEN 1 ELSE 0 END is_standalone_operator FROM users u LEFT JOIN attendance_operator_accounts oa ON oa.user_id=u.id AND oa.revoked_at IS NULL WHERE lower(u.email)=lower(?) OR upper(COALESCE(u.login_id,''))=upper(?) LIMIT 1").bind(identity,identity).first();
   const ok=Boolean(u&&u.is_active===1&&await verifyPassword(password,u.password_hash));
   if(!ok){
    const now=new Date(),within=attempt?.window_started_at&&now.getTime()-new Date(attempt.window_started_at).getTime()<900000,count=within?Number(attempt.failure_count||0)+1:1,blocked=count>=8?new Date(now.getTime()+900000).toISOString():null;
    await db.prepare("INSERT INTO login_attempts(ip_hash,failure_count,window_started_at,blocked_until) VALUES(?,?,?,?) ON CONFLICT(ip_hash) DO UPDATE SET failure_count=excluded.failure_count,window_started_at=excluded.window_started_at,blocked_until=excluded.blocked_until").bind(ipHash,count,within?attempt.window_started_at:now.toISOString(),blocked).run();
    throw new ApiError(401,"Login ID or password is incorrect.");
   }
   const role=Boolean(u.is_standalone_operator)?"attendance_operator":String(u.role);
   let employee:any=null,canOperateAttendance=false,resolvedBranchId:string|null=null;
   if(role==="admin"){
    if(accessMode!=="admin"&&accessMode!=="attendance")throw new ApiError(403,"This account is an Admin account. Choose the Admin portal.");
    const branch=await db.prepare("SELECT id FROM branches WHERE id=? AND is_active=1").bind(requestedBranch).first();
    if(!branch)throw new ApiError(400,"Choose an active branch workspace.");
    resolvedBranchId=String(branch.id);canOperateAttendance=true;
   }else if(role==="attendance_operator"){
    if(accessMode!=="attendance")throw new ApiError(403,"This account is authorized for Staff Attendance only.");
    const branchAllowed=requestedBranch==="branch-1"?u.branch_1_access===1:requestedBranch==="branch-2"?u.branch_2_access===1:false;
    const branch=branchAllowed?await db.prepare("SELECT id FROM branches WHERE id=? AND is_active=1").bind(requestedBranch).first():null;
    if(!branch)throw new ApiError(403,"This operator account is not authorized for the selected branch.");
    resolvedBranchId=String(branch.id);canOperateAttendance=true;
   }else{
    if(accessMode==="admin")throw new ApiError(403,"This account is not an Admin account. Choose Employee or Staff Attendance.");
    employee=u.employee_id?await db.prepare("SELECT employee_code,designation,phone,joined_on,profile_image_key,branch_id,(SELECT name FROM branches WHERE id=employees.branch_id) branch_name FROM employees WHERE id=? AND deleted_at IS NULL").bind(u.employee_id).first():null;
    if(!employee?.branch_id)throw new ApiError(409,"Your employee profile is not assigned to Branch 1 or Branch 2. Ask the Admin to assign a branch.");
    resolvedBranchId=String(employee.branch_id);
    if(accessMode==="attendance"){
     const grant=await db.prepare("SELECT 1 AS allowed FROM attendance_operator_access WHERE user_id=? AND branch_id=? AND revoked_at IS NULL").bind(u.id,resolvedBranchId).first();
     if(!grant)throw new ApiError(403,"This employee has not been authorized for Staff Attendance. Ask the Admin to create the dedicated attendance operator account or grant access.");
     canOperateAttendance=true;
    }else if(accessMode!=="employee")throw new ApiError(403,"Choose the Employee portal.");
   }
   const requiresTotp=role==="admin"||role==="attendance_operator";
   if(requiresTotp&&Number(u.totp_enabled||0)===1){
    if(!env.AUTH_TOTP_ENCRYPTION_KEY)throw new ApiError(503,"Authenticator verification is temporarily unavailable. Configure AUTH_TOTP_ENCRYPTION_KEY.");
    const secret=await decryptTotpSecret(String(u.totp_secret_ciphertext||""),String(u.totp_secret_iv||""),env.AUTH_TOTP_ENCRYPTION_KEY,String(u.id));
    if(!await verifyTotpCode(secret,totpCode)){
     const now=new Date(),within=attempt?.window_started_at&&now.getTime()-new Date(attempt.window_started_at).getTime()<900000,count=within?Number(attempt.failure_count||0)+1:1,blocked=count>=8?new Date(now.getTime()+900000).toISOString():null;
     await db.prepare("INSERT INTO login_attempts(ip_hash,failure_count,window_started_at,blocked_until) VALUES(?,?,?,?) ON CONFLICT(ip_hash) DO UPDATE SET failure_count=excluded.failure_count,window_started_at=excluded.window_started_at,blocked_until=excluded.blocked_until").bind(ipHash,count,within?attempt.window_started_at:now.toISOString(),blocked).run();
     throw new ApiError(401,"The authenticator code is missing, expired or incorrect.");
    }
   }
   await db.prepare("DELETE FROM login_attempts WHERE ip_hash=?").bind(ipHash).run();
   const setCookie=await createSession(db,u.id,req);
   return json({ok:true,user:{id:u.id,employeeId:u.employee_id,employeeCode:employee?.employee_code||null,branchId:resolvedBranchId,branchName:employee?.branch_name||null,designation:employee?.designation||null,phone:employee?.phone||null,joinedOn:employee?.joined_on||null,profileImageUrl:employee?.profile_image_key?"/api/files?key="+encodeURIComponent(employee.profile_image_key):null,email:String(u.email||"").endsWith("@accounts.kidsworld.invalid")?"":u.email,loginId:u.login_id||employee?.employee_code||u.operator_code||null,fullName:u.full_name,role,mustChangePassword:Boolean(u.must_change_password),mustEnrollTotp:Boolean(requiresTotp&&Number(u.totp_enabled||0)!==1),totpEnabled:Boolean(u.totp_enabled),canOperateAttendance:Boolean(canOperateAttendance)}},200,{"Set-Cookie":setCookie});
  }
  if(method==="POST"&&path==="auth/logout"){assertSameOrigin(req);
   const c=(req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("KW_SESSION="));
   if(c){const token=decodeURIComponent(c.slice(11));await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256Hex(token)).run();}
   const secure=url.protocol==="https:"?"; Secure":"";return json({ok:true},200,{"Set-Cookie":"KW_SESSION=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"+secure});
  }
  if(method==="GET"&&path==="auth/me"){
   const u=await getSessionUser(db,req);if(!u)throw new ApiError(401,"You are not signed in.");
   const e=u.employee_id?await db.prepare("SELECT employee_code,designation,phone,joined_on,profile_image_key,branch_id,(SELECT name FROM branches WHERE id=employees.branch_id) branch_name FROM employees WHERE id=?").bind(u.employee_id).first():null;
   let branchId=e?.branch_id?String(e.branch_id):null,branchName=e?.branch_name||null,canOperateAttendance=u.role==="admin"||u.role==="attendance_operator";
   if(u.role==="attendance_operator"){
    const selected=(req.headers.get("X-Branch-Id")||"branch-1").trim();
    const access=await db.prepare("SELECT branch_1_access,branch_2_access FROM attendance_operator_accounts WHERE user_id=? AND revoked_at IS NULL").bind(u.id).first();
    const allowed=selected==="branch-1"?access?.branch_1_access===1:selected==="branch-2"?access?.branch_2_access===1:false;
    if(!allowed)throw new ApiError(403,"This operator account is not authorized for the selected branch.");
    const branch=await db.prepare("SELECT id,name FROM branches WHERE id=? AND is_active=1").bind(selected).first();
    if(!branch)throw new ApiError(403,"The selected operator branch is not active.");
    branchId=String(branch.id);branchName=String(branch.name);
   }else if(u.role==="employee"){
    canOperateAttendance=Boolean(e?.branch_id&&await db.prepare("SELECT 1 FROM attendance_operator_access WHERE user_id=? AND branch_id=? AND revoked_at IS NULL").bind(u.id,e.branch_id).first());
   }
   return json({user:{id:u.id,employeeId:u.employee_id,employeeCode:e?.employee_code||null,branchId,branchName,designation:e?.designation||null,phone:e?.phone||null,joinedOn:e?.joined_on||null,profileImageUrl:e?.profile_image_key?"/api/files?key="+encodeURIComponent(e.profile_image_key):null,email:String(u.email||"").endsWith("@accounts.kidsworld.invalid")?"":u.email,loginId:u.login_id||e?.employee_code||null,fullName:u.full_name,role:u.role,mustChangePassword:Boolean(u.must_change_password),mustEnrollTotp:(u.role==="admin"||u.role==="attendance_operator")&&!Number(u.totp_enabled||0),totpEnabled:Boolean(u.totp_enabled),canOperateAttendance:Boolean(canOperateAttendance)}});
  }
  if(method==="POST"&&path==="auth/totp/setup"){assertSameOrigin(req);
   const user=await requireUser(db,req);
   if(user.role!=="admin"&&user.role!=="attendance_operator")throw new ApiError(403,"Authenticator enrollment is required only for Admin and Attendance Operator accounts.");
   if(!env.AUTH_TOTP_ENCRYPTION_KEY)throw new ApiError(503,"Set AUTH_TOTP_ENCRYPTION_KEY in Cloudflare before enrolling an authenticator.");
   if(Number(user.totp_enabled||0)===1)throw new ApiError(409,"An authenticator is already enabled. Use the documented account recovery process before replacing it.");
   const secret=generateTotpSecret(),encrypted=await encryptTotpSecret(secret,env.AUTH_TOTP_ENCRYPTION_KEY,user.id),now=new Date().toISOString();
   await db.prepare("UPDATE users SET totp_secret_ciphertext=?,totp_secret_iv=?,totp_enabled=0,totp_verified_at=NULL,updated_at=? WHERE id=?").bind(encrypted.ciphertext,encrypted.iv,now,user.id).run();
   const label=encodeURIComponent("Kids World Workforce:"+String(user.login_id||user.email));
   const issuer=encodeURIComponent("Kids World Workforce");
   const otpauthUri="otpauth://totp/"+label+"?secret="+secret+"&issuer="+issuer+"&algorithm=SHA1&digits=6&period=30";
   await audit(db,user,"Authenticator enrollment started","account_security",user.id);
   return json({ok:true,secret,otpauthUri,issuer:"Kids World Workforce",account:String(user.login_id||user.email),periodSeconds:30,digits:6});
  }
  if(method==="POST"&&path==="auth/totp/confirm"){assertSameOrigin(req);
   const user=await requireUser(db,req),body=await readJson<any>(req),code=text(body.code,6);
   if(user.role!=="admin"&&user.role!=="attendance_operator")throw new ApiError(403,"This account does not require an authenticator.");
   if(!env.AUTH_TOTP_ENCRYPTION_KEY)throw new ApiError(503,"AUTH_TOTP_ENCRYPTION_KEY is not configured.");
   const row=await db.prepare("SELECT totp_secret_ciphertext,totp_secret_iv FROM users WHERE id=?").bind(user.id).first();
   if(!row?.totp_secret_ciphertext||!row?.totp_secret_iv)throw new ApiError(409,"Start authenticator enrollment before confirming a code.");
   const secret=await decryptTotpSecret(String(row.totp_secret_ciphertext),String(row.totp_secret_iv),env.AUTH_TOTP_ENCRYPTION_KEY,user.id);
   if(!await verifyTotpCode(secret,code))throw new ApiError(400,"The authenticator code is invalid or expired. Check your device clock and try the current six-digit code.");
   const now=new Date().toISOString();
   await db.prepare("UPDATE users SET totp_enabled=1,totp_verified_at=?,updated_at=? WHERE id=?").bind(now,now,user.id).run();
   await audit(db,user,"Authenticator enabled","account_security",user.id);
   return json({ok:true,totpEnabled:true,verifiedAt:now});
  }
  if(method==="POST"&&path==="auth/change-password"){assertSameOrigin(req);
   const u=await requireUser(db,req),b=await readJson<any>(req),row=await db.prepare("SELECT password_hash FROM users WHERE id=?").bind(u.id).first();
   if(!await verifyPassword(String(b.currentPassword||""),row?.password_hash||""))throw new ApiError(401,"Current password is incorrect.");
   const h=await hashPassword(String(b.newPassword||"")),now=new Date().toISOString();
   await db.prepare("UPDATE users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=?").bind(h,now,u.id).run();
   await db.prepare("DELETE FROM sessions WHERE user_id=?").bind(u.id).run();const setCookie=await createSession(db,u.id,req);await audit(db,u,"Password changed","user",u.id);
   return json({ok:true},200,{"Set-Cookie":setCookie});
  }
  if(["POST","PATCH","PUT","DELETE"].includes(method))assertSameOrigin(req);
  const user=await requireUser(db,req);
  const mfaEnrollmentRoute=path==="auth/totp/setup"||path==="auth/totp/confirm"||path==="auth/change-password"||path==="auth/logout";
  if((user.role==="admin"||user.role==="attendance_operator")&&!Number(user.totp_enabled||0)&&!mfaEnrollmentRoute)throw new ApiError(428,"Authenticator setup is mandatory for this account. Complete authenticator enrollment before continuing.");
  if(user.role==="attendance_operator"){
   const allowed=path==="operator/face-match"||path==="operator/face-confirm"||path==="auth/totp/setup"||path==="auth/totp/confirm"||path==="auth/change-password"||path==="auth/logout"||(method==="GET"&&path==="files")||(method==="GET"&&path.startsWith("attendance/receipt/"));
   if(!allowed)throw new ApiError(403,"Attendance Operator accounts have scanner-only access.");
  }
  if(user.must_change_password&&path!=="auth/change-password")throw new ApiError(428,"Change your initial password before using the application.");
  if(method==="GET"&&path==="branches"){
   requireAdmin(user);
   const [branches,unassigned]=await Promise.all([
    db.prepare("SELECT b.id,b.branch_key,b.name,b.is_active,COUNT(e.id) employee_count,SUM(CASE WHEN e.status='active' THEN 1 ELSE 0 END) active_employee_count FROM branches b LEFT JOIN employees e ON e.branch_id=b.id AND e.deleted_at IS NULL GROUP BY b.id ORDER BY b.branch_key").all(),
    db.prepare("SELECT id,employee_code,full_name,designation,status,joined_on FROM employees WHERE branch_id IS NULL AND deleted_at IS NULL ORDER BY full_name LIMIT 200").all()
   ]);
   return json({branches:branches.results||[],unassignedEmployees:unassigned.results||[]});
  }
  if(method==="GET"&&path==="operators"){
   requireAdmin(user);
   const operator=await db.prepare("SELECT oa.user_id,oa.operator_code,u.login_id,u.full_name,u.is_active,oa.branch_1_access,oa.branch_2_access,oa.created_at FROM attendance_operator_accounts oa JOIN users u ON u.id=oa.user_id WHERE oa.revoked_at IS NULL AND u.is_active=1 LIMIT 1").first();
   return json({operator:operator?{userId:operator.user_id,operatorCode:operator.operator_code,loginId:operator.login_id,fullName:operator.full_name,branch1Access:Boolean(operator.branch_1_access),branch2Access:Boolean(operator.branch_2_access),createdAt:operator.created_at}:null});
  }
  if(method==="POST"&&path==="operators"){
   requireAdmin(user);
   const body=await readJson<any>(req),name=text(body.fullName,120),branch1=body.branch1Access===true,branch2=body.branch2Access===true;
   if(name.length<2)throw new ApiError(400,"Enter the attendance operator's full name.");
   if(!branch1&&!branch2)throw new ApiError(400,"Authorize the attendance operator for at least one branch.");
   const active=await db.prepare("SELECT user_id FROM attendance_operator_accounts WHERE revoked_at IS NULL LIMIT 1").first();
   if(active)throw new ApiError(409,"An active dedicated attendance operator already exists. Update or revoke that account first.");
   const last=await db.prepare("SELECT MAX(CAST(SUBSTR(operator_code,8) AS INTEGER)) last_code FROM attendance_operator_accounts WHERE operator_code GLOB 'KW-ATT-[0-9]*'").first();
   const operatorCode="KW-ATT-"+String(Number(last?.last_code||0)+1).padStart(3,"0"),uid=randomId(),now=new Date().toISOString();
   const email=operatorCode.toLowerCase()+"@accounts.kidsworld.invalid";
   const secretBytes=crypto.getRandomValues(new Uint8Array(24)),temporaryPassword=Array.from(secretBytes).map((value:number)=>value.toString(16).padStart(2,"0")).join("");
   const passwordHash=await hashPassword(temporaryPassword);
   try{
    await db.batch([
     db.prepare("INSERT INTO users(id,employee_id,email,full_name,role,login_id,password_hash,is_active,must_change_password,created_at,updated_at) VALUES(?,NULL,?,?,'employee',?,?,1,1,?,?)").bind(uid,email,name,operatorCode,passwordHash,now,now),
     db.prepare("INSERT INTO attendance_operator_accounts(user_id,operator_code,branch_1_access,branch_2_access,created_by,created_at) VALUES(?,?,?,?,?,?)").bind(uid,operatorCode,branch1?1:0,branch2?1:0,user.id,now),
     db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at) VALUES(?,?,?,'Attendance operator account created','attendance_operator',?,?,?)").bind(randomId(),user.id,user.full_name,uid,JSON.stringify({operatorCode,branch1Access:branch1,branch2Access:branch2}),now)
    ]);
   }catch(error){
    if(String(error).includes("idx_one_active_standalone_attendance_operator")||String(error).includes("UNIQUE constraint"))throw new ApiError(409,"An active attendance operator already exists or the generated login ID is already used.");
    throw error;
   }
   return json({ok:true,operator:{userId:uid,operatorCode,loginId:operatorCode,fullName:name,branch1Access:branch1,branch2Access:branch2},temporaryPassword,initialPasswordMustBeChanged:true},201);
  }
  if(parts[0]==="operators"&&parts.length===2&&method==="PATCH"){
   requireAdmin(user);
   const body=await readJson<any>(req),operatorId=parts[1],branch1=body.branch1Access===true,branch2=body.branch2Access===true;
   if(!branch1&&!branch2)throw new ApiError(400,"Keep at least one branch authorized for the attendance operator.");
   const now=new Date().toISOString();
   const result=await db.prepare("UPDATE attendance_operator_accounts SET branch_1_access=?,branch_2_access=? WHERE user_id=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1)").bind(branch1?1:0,branch2?1:0,operatorId,operatorId).run();
   if(result.meta?.changes!==1)throw new ApiError(404,"Active attendance operator was not found.");
   await audit(db,user,"Attendance operator branch access updated","attendance_operator",operatorId,{branch1Access:branch1,branch2Access:branch2});
   return json({ok:true,branch1Access:branch1,branch2Access:branch2});
  }
  if(parts[0]==="operators"&&parts.length===2&&method==="DELETE"){
   requireAdmin(user);
   const operatorId=parts[1],now=new Date().toISOString();
   const result=await db.batch([
    db.prepare("UPDATE attendance_operator_accounts SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now,operatorId),
    db.prepare("UPDATE users SET is_active=0,updated_at=? WHERE id=? AND EXISTS(SELECT 1 FROM attendance_operator_accounts WHERE user_id=? AND revoked_at=?)").bind(now,operatorId,operatorId,now),
    db.prepare("DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM attendance_operator_accounts WHERE user_id=? AND revoked_at=?)").bind(operatorId,operatorId,now)
   ]);
   if(result[0]?.meta?.changes!==1)throw new ApiError(404,"Active attendance operator was not found.");
   await audit(db,user,"Attendance operator account revoked","attendance_operator",operatorId);
   return json({ok:true,revoked:true});
  }
  const branchId=await resolveBranchContext(db,user,req);
  (user as any).branch_id=branchId;

  if(method==="GET"&&path==="dashboard"){
   requireAdmin(user);const s=await settings(db,branchId),day=todayInZone(s?.timezone||"Asia/Kolkata"),rows=await attendanceRows(db,user,day,branchId,s?.timezone||"Asia/Kolkata");
   const leaves=await db.prepare("SELECT employee_id FROM absence_requests WHERE branch_id=? AND status='approved' AND request_type='leave' AND start_date<=? AND end_date>=?").bind(branchId,day,day).all(),leaveIds=new Set((leaves.results||[]).map((x:any)=>x.employee_id));
   const special=await db.prepare("SELECT name FROM branch_holidays WHERE branch_id=? AND holiday_date=? AND deleted_at IS NULL").bind(branchId,day).first(),weekly=parseWeekly(s?.weekly_holidays_json),holiday=Boolean(special||weekly.includes(weekdayName(day)));
   const activity=await db.prepare("SELECT id,actor_name,action,entity_type,created_at FROM audit_events WHERE branch_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 8").bind(branchId).all();
   const mapped=rows.map((r:any)=>({...r,status:r.check_out_at?(r.state==="late"?"Late · Checked out":"Checked out"):r.check_in_at?(r.state==="late"?"Late":"Present"):leaveIds.has(r.employee_id)?"On leave":holiday?"Holiday":"Not checked in",profileImageUrl:r.profile_image_key?"/api/files?key="+encodeURIComponent(r.profile_image_key):null}));
   return json({date:day,shopName:s?.shop_name||"Kids World",configured:hasConfiguredWorkplaceLocation(s),metrics:{totalEmployees:rows.length,present:rows.filter((r:any)=>Boolean(r.check_in_at)).length,checkedOut:mapped.filter((r:any)=>r.check_out_at).length,onLeave:mapped.filter((r:any)=>r.status==="On leave").length,notCheckedIn:mapped.filter((r:any)=>r.status==="Not checked in").length,pendingRequests:Number((await db.prepare("SELECT COUNT(*) count FROM absence_requests WHERE branch_id=? AND status='pending'").bind(branchId).first())?.count||0),holiday},attendance:mapped,activity:activity.results||[]});
  }
  if(method==="GET"&&path==="employees"){
   requireAdmin(user);
   const [r,unassigned]=await Promise.all([
    db.prepare("SELECT e.id,e.employee_code,e.full_name,e.email,e.phone,e.address,e.designation,e.joined_on,e.status,e.branch_id,b.name branch_name,e.profile_image_key,e.daily_wage_paise,e.staff_category,e.staff_subcategory,e.employment_type,e.shift_start_override,e.shift_end_override,e.late_deduction_override_paise,e.created_at,u.is_active account_active,CASE WHEN EXISTS(SELECT 1 FROM attendance_operator_access oa JOIN users ou ON ou.id=oa.user_id WHERE ou.employee_id=e.id AND oa.branch_id=e.branch_id AND oa.revoked_at IS NULL AND ou.is_active=1) THEN 1 ELSE 0 END can_operate_attendance,CASE WHEN ft.employee_id IS NOT NULL AND ft.model_version=? AND (SELECT COUNT(DISTINCT fs.view_type) FROM employee_face_samples fs WHERE fs.employee_id=e.id AND fs.model_version=? AND fs.view_type IN ('left','right'))=2 THEN 1 ELSE 0 END face_enrolled,(CASE WHEN e.profile_image_key IS NOT NULL THEN 1 ELSE 0 END)+(SELECT COUNT(*) FROM employee_face_samples fs WHERE fs.employee_id=e.id AND fs.model_version=?) face_sample_count,(SELECT COUNT(*) FROM employee_documents d WHERE d.employee_id=e.id) document_count FROM employees e LEFT JOIN users u ON u.employee_id=e.id LEFT JOIN employee_face_templates ft ON ft.employee_id=e.id LEFT JOIN branches b ON b.id=e.branch_id WHERE e.branch_id=? AND e.deleted_at IS NULL ORDER BY e.created_at DESC").bind(FACE_MODEL_VERSION,FACE_MODEL_VERSION,FACE_MODEL_VERSION,branchId).all(),
    db.prepare("SELECT id,employee_code,full_name,designation,status,joined_on FROM employees WHERE branch_id IS NULL AND deleted_at IS NULL ORDER BY full_name LIMIT 200").all()
   ]);
   return json({branchId,employees:r.results||[],unassignedEmployees:unassigned.results||[]});
  }
  if(method==="POST"&&path==="employees"){
   requireAdmin(user);
   const b=await readJson<any>(req),requestedCode=text(b.employeeCode,24).toUpperCase(),name=text(b.fullName,120),email=text(b.email,254).toLowerCase(),phone=text(b.phone,30),address=text(b.address??"",500),designation=text(b.designation,80)||"Employee",joined=text(b.joinedOn,10),dailyWage=Number(b.dailyWage??0),status=text(b.status??"active",16),assignedBranchId=text(b.branchId,80),staffCategory=text(b.staffCategory??"service",20),staffSubcategory=text(b.staffSubcategory??"",20),employmentType=text(b.employmentType??"full_time",20),shiftStartOverride=b.shiftStartOverride?text(b.shiftStartOverride,5):null,shiftEndOverride=b.shiftEndOverride?text(b.shiftEndOverride,5):null,lateDeductionOverride=b.lateDeductionOverride===null||b.lateDeductionOverride===""||b.lateDeductionOverride===undefined?null:Math.round(Number(b.lateDeductionOverride)*100);
   if(name.length<2||(email&&!validEmail(email))||phone.replace(/\D/g,"").length<7||!validDate(joined)||!Number.isFinite(dailyWage)||dailyWage<0||dailyWage>10000000||!["active","inactive"].includes(status))throw new ApiError(400,"Enter valid employee details, Active/Inactive status and a daily wage between ₹0 and ₹10,000,000.");
   if(!["girls","supervisor","manager","service"].includes(staffCategory)||!["","housekeeping","security","maintenance"].includes(staffSubcategory)||(!["","service"].includes(staffCategory)&&staffSubcategory!=="")||!["full_time","part_time"].includes(employmentType))throw new ApiError(400,"Choose a valid staff category, service subcategory and employment type.");
   if((shiftStartOverride&&!validTimeOfDay(shiftStartOverride))||(shiftEndOverride&&!validTimeOfDay(shiftEndOverride))||Boolean(shiftStartOverride)!==Boolean(shiftEndOverride))throw new ApiError(400,"Enter both a valid employee shift start and end time, or leave both blank.");
   if(lateDeductionOverride!==null&&(!Number.isSafeInteger(lateDeductionOverride)||lateDeductionOverride<0||lateDeductionOverride>100000000))throw new ApiError(400,"Late deduction must be between ₹0 and ₹1,000,000.");
   if(!assignedBranchId)throw new ApiError(400,"Choose Branch 1 or Branch 2 before registering the employee.");
   const assignedBranch=await db.prepare("SELECT id FROM branches WHERE id=? AND is_active=1").bind(assignedBranchId).first();if(!assignedBranch)throw new ApiError(400,"Choose a valid active branch for this employee.");
   if(requestedCode&&!/^[A-Z0-9-]{3,24}$/.test(requestedCode))throw new ApiError(400,"Employee ID must contain 3–24 letters, numbers or hyphens.");
   const code=requestedCode||await makeEmployeeCode(db,assignedBranchId),loginEmail=email||("employee-"+code.toLowerCase()+"@accounts.kidsworld.invalid"),dailyWagePaise=Math.round(dailyWage*100);
   const [existingEmployeeEmail,existingUserEmail,existingCode]=await Promise.all([
    db.prepare("SELECT id FROM employees WHERE lower(email)=lower(?) LIMIT 1").bind(loginEmail).first(),
    db.prepare("SELECT id FROM users WHERE lower(email)=lower(?) LIMIT 1").bind(loginEmail).first(),
    db.prepare("SELECT id FROM employees WHERE employee_code=? LIMIT 1").bind(code).first()
   ]);
   if(existingEmployeeEmail||existingUserEmail)throw new ApiError(409,"This email address is already used by an employee or account. Open the existing employee record to edit it, or use a different email address.");
   if(existingCode)throw new ApiError(409,"This employee ID is already in use. Refresh the employee list and try again.");
   const pass=await hashPassword(String(b.initialPassword||"")),id=randomId(),uid=randomId(),now=new Date().toISOString();
   try{
    await db.batch([
     db.prepare("INSERT INTO employees(id,employee_code,full_name,email,phone,address,designation,joined_on,daily_wage_paise,status,branch_id,staff_category,staff_subcategory,employment_type,shift_start_override,shift_end_override,late_deduction_override_paise,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,code,name,loginEmail,phone,address,designation,joined,dailyWagePaise,status,assignedBranchId,staffCategory,staffSubcategory,employmentType,shiftStartOverride,shiftEndOverride,lateDeductionOverride,now,now),
     db.prepare("INSERT INTO users(id,employee_id,email,full_name,role,login_id,password_hash,is_active,must_change_password,created_at,updated_at) VALUES(?,?,?,?,'employee',?,?,?,1,?,?)").bind(uid,id,loginEmail,name,code,pass,status==="active"?1:0,now,now),
      db.prepare("INSERT INTO employee_branch_history(id,employee_id,from_branch_id,to_branch_id,changed_by,changed_at) VALUES(?,?,NULL,?,?,?)").bind(randomId(),id,assignedBranchId,user.id,now),
      db.prepare("INSERT INTO employee_wage_history(id,employee_id,branch_id,daily_wage_paise,effective_from,created_by,created_at) VALUES(?,?,?,?,?,?,?)").bind(randomId(),id,assignedBranchId,dailyWagePaise,joined,user.id,now),
      db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) VALUES(?,?,?,'Employee registered','employee',?,?,?,?)").bind(randomId(),user.id,user.full_name,id,JSON.stringify({employeeCode:code,hasPersonalEmail:Boolean(email),branchId:assignedBranchId}),now,assignedBranchId)
    ]);
   }catch(error){
    if(error instanceof Error&&/UNIQUE constraint failed: (employees|users)\.(email|employee_code)/i.test(error.message)){
     throw new ApiError(409,"An employee with this email address or employee ID already exists. Refresh the employee list and check the existing record.");
    }
    throw error;
   }
   return json({ok:true,employee:{id,employeeCode:code,fullName:name,email:email||null,phone,address,designation,joinedOn:joined,dailyWagePaise,status,branchId:assignedBranchId,staffCategory,staffSubcategory,employmentType,shiftStartOverride,shiftEndOverride,lateDeductionOverridePaise:lateDeductionOverride,userId:uid},initialPasswordMustBeChanged:true},201);
  }
  if(parts[0]==="employees"&&parts.length===3&&parts[2]==="face-template"&&method==="POST"){
   requireAdmin(user);
   const employeeId=parts[1],body=await readJson<any>(req);
   const employee=await db.prepare("SELECT id,status,profile_image_key,deleted_at,branch_id FROM employees WHERE id=? AND branch_id=?").bind(employeeId,branchId).first();
   if(!employee||employee.status!=="active"||employee.deleted_at)throw new ApiError(404,"Active employee was not found.");
   if(!employee.profile_image_key)throw new ApiError(409,"Upload the employee's reference profile photo before enrolling face matching.");
   if(body.consentConfirmed!==true)throw new ApiError(400,"Confirm that the employee has been informed and has agreed to face matching.");
   if(!env.FACE_TEMPLATE_ENCRYPTION_KEY)throw new ApiError(503,"Set FACE_TEMPLATE_ENCRYPTION_KEY in Cloudflare before enrolling face templates.");

   const samples=Array.isArray(body.samples)?body.samples:[];
   if(samples.length<2||samples.length>4)throw new ApiError(400,"Store two to four additional face views (left and right at minimum).");
   const acceptedViews=new Set(["left","right","other"]);
   const preparedSamples:any[]=[];
   const seenKeys=new Set<string>();
   for(const sample of samples){
    const storageKey=text(sample?.storageKey,500),viewType=text(sample?.viewType,12),descriptor=sample?.descriptor;
    if(!acceptedViews.has(viewType)||!storageKey.startsWith(`face-samples/${employeeId}/`)||storageKey.includes("..")||seenKeys.has(storageKey))throw new ApiError(400,"A face sample upload reference or view type is invalid.");
    seenKeys.add(storageKey);
    await verifyEvidence(env,storageKey,employeeId,"face-sample");
    const object=await env.MEDIA.head(storageKey);
    if(object?.customMetadata?.viewType!==viewType)throw new ApiError(400,"The uploaded face sample view does not match its registration.");
    try{
     const encryptedSample=await encryptFaceDescriptor(descriptor,env.FACE_TEMPLATE_ENCRYPTION_KEY,{employeeId,modelVersion:FACE_MODEL_VERSION,viewType:viewType as "left"|"right"|"other"});
     preparedSamples.push({id:randomId(),storageKey,viewType,...encryptedSample});
    }catch(error){throw new ApiError(400,error instanceof Error?error.message:"A face sample descriptor could not be secured.");}
   }
   if(!preparedSamples.some(sample=>sample.viewType==="left")||!preparedSamples.some(sample=>sample.viewType==="right")){
    throw new ApiError(400,"At least one left-angle and one right-angle image are required for multi-view face enrollment.");
   }

   let encrypted:any;
   try{encrypted=await encryptFaceDescriptor(body.descriptor,env.FACE_TEMPLATE_ENCRYPTION_KEY,{employeeId,modelVersion:FACE_MODEL_VERSION,viewType:"front"});}
   catch(error){throw new ApiError(400,error instanceof Error?error.message:"The front-view face descriptor could not be secured.");}
   const oldSamples=await db.prepare("SELECT storage_key FROM employee_face_samples WHERE employee_id=?").bind(employeeId).all();
   const now=new Date().toISOString();
   const statements=[
    db.prepare("INSERT INTO employee_face_templates(employee_id,descriptor_ciphertext,descriptor_iv,model_version,encryption_version,consent_confirmed_at,consent_confirmed_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(employee_id) DO UPDATE SET descriptor_ciphertext=excluded.descriptor_ciphertext,descriptor_iv=excluded.descriptor_iv,model_version=excluded.model_version,encryption_version=excluded.encryption_version,consent_confirmed_at=excluded.consent_confirmed_at,consent_confirmed_by=excluded.consent_confirmed_by,updated_at=excluded.updated_at").bind(employeeId,encrypted.descriptorCiphertext,encrypted.descriptorIv,FACE_MODEL_VERSION,encrypted.encryptionVersion,now,user.id,now,now),
    db.prepare("DELETE FROM employee_face_samples WHERE employee_id=?").bind(employeeId),
    ...preparedSamples.map(sample=>db.prepare("INSERT INTO employee_face_samples(id,employee_id,storage_key,view_type,descriptor_ciphertext,descriptor_iv,model_version,encryption_version,created_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(sample.id,employeeId,sample.storageKey,sample.viewType,sample.descriptorCiphertext,sample.descriptorIv,FACE_MODEL_VERSION,sample.encryptionVersion,now)),
    db.prepare("DELETE FROM face_scan_challenges WHERE employee_id=?").bind(employeeId)
   ];
   await db.batch(statements);
   const savedViews=await db.prepare("SELECT COUNT(DISTINCT view_type) view_count,COUNT(*) sample_count FROM employee_face_samples WHERE employee_id=? AND model_version=? AND view_type IN ('left','right')").bind(employeeId,FACE_MODEL_VERSION).first();
   if(Number(savedViews?.view_count||0)!==2||Number(savedViews?.sample_count||0)<2)throw new ApiError(500,"Face photos were uploaded but the database could not confirm both left and right references. Reopen the employee profile and retry enrollment.");
   for(const old of oldSamples.results||[]){
    if(old.storage_key&&!seenKeys.has(String(old.storage_key))){
     try{await env.MEDIA.delete(String(old.storage_key));}catch(error){console.error("Old face sample cleanup failed",old.storage_key,error);}
    }
   }
   await audit(db,user,"Employee face views enrolled","employee_face_template",employeeId,{modelVersion:FACE_MODEL_VERSION,consentConfirmed:true,additionalViews:preparedSamples.length});
   return json({ok:true,employeeId,enrolled:true,modelVersion:FACE_MODEL_VERSION,additionalViews:preparedSamples.length,savedViews:Number(savedViews?.sample_count||0)+1,updatedAt:now},201);
  }
  if(parts[0]==="employees"&&parts.length===3&&parts[2]==="face-template"&&method==="DELETE"){
   requireAdmin(user);
   const employeeId=parts[1],existing=await db.prepare("SELECT ft.employee_id FROM employee_face_templates ft JOIN employees e ON e.id=ft.employee_id WHERE ft.employee_id=? AND e.branch_id=?").bind(employeeId,branchId).first();
   if(!existing)throw new ApiError(404,"This employee has no enrolled face template in this branch.");
   const samples=await db.prepare("SELECT storage_key FROM employee_face_samples WHERE employee_id=?").bind(employeeId).all();
   await db.batch([
    db.prepare("DELETE FROM employee_face_templates WHERE employee_id=?").bind(employeeId),
    db.prepare("DELETE FROM employee_face_samples WHERE employee_id=?").bind(employeeId),
    db.prepare("DELETE FROM face_scan_challenges WHERE employee_id=?").bind(employeeId)
   ]);
   for(const sample of samples.results||[])if(sample.storage_key){try{await env.MEDIA?.delete(String(sample.storage_key));}catch(error){console.error("Face sample cleanup failed",sample.storage_key,error);}}
   await audit(db,user,"Employee face template removed","employee_face_template",employeeId,{reason:"Reference photo changed or biometric enrollment withdrawn"});
   return json({ok:true,employeeId,enrolled:false});
  }
  if(parts[0]==="employees"&&parts.length===3&&parts[2]==="face-samples"&&method==="GET"){
   const employeeId=parts[1];
   if(user.role!=="admin"&&user.employee_id!==employeeId)throw new ApiError(403,"You cannot view another employee's face references.");
   const [employee,rows]=await Promise.all([
    db.prepare("SELECT profile_image_key,updated_at FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NULL").bind(employeeId,branchId).first(),
    db.prepare("SELECT fs.id,fs.storage_key,fs.view_type,fs.created_at FROM employee_face_samples fs JOIN employees e ON e.id=fs.employee_id WHERE fs.employee_id=? AND e.branch_id=? ORDER BY CASE fs.view_type WHEN 'left' THEN 1 WHEN 'right' THEN 2 ELSE 3 END,fs.created_at").bind(employeeId,branchId).all()
   ]);
   const front=employee?.profile_image_key?[{id:"front-"+employeeId,storage_key:employee.profile_image_key,view_type:"front",created_at:employee.updated_at}]:[];
   const side=(rows.results||[]).map((sample:any)=>({...sample}));
   return json({samples:[...front,...side].map((sample:any)=>({...sample,url:"/api/files?key="+encodeURIComponent(sample.storage_key)})),frontCount:front.length,sideCount:side.length,totalCount:front.length+side.length});
  }
  if(parts[0]==="employees"&&parts.length===3&&parts[2]==="qr"&&method==="POST"){
   requireAdmin(user);
   throw new ApiError(410,"QR attendance has been retired. Use face attendance from the central scanner.");
  }
  if(parts[0]==="employees"&&parts.length===3&&parts[2]==="operator"&&(method==="PUT"||method==="DELETE")){
   requireAdmin(user);
   const employeeId=parts[1],employee=await db.prepare("SELECT id,branch_id,status,deleted_at FROM employees WHERE id=? AND branch_id=?").bind(employeeId,branchId).first();
   if(!employee||employee.deleted_at||employee.status!=="active")throw new ApiError(404,"Only an active employee in this branch can be the attendance operator.");
   const account=await db.prepare("SELECT id FROM users WHERE employee_id=? AND is_active=1").bind(employeeId).first();
   if(!account)throw new ApiError(409,"This employee needs an active login before operator access can be granted.");
   const now=new Date().toISOString();
   if(method==="PUT"){
    try{
     await db.prepare("INSERT INTO attendance_operator_access(user_id,granted_by,granted_at,revoked_at,branch_id) VALUES(?,?,?,NULL,?) ON CONFLICT(user_id) DO UPDATE SET granted_by=excluded.granted_by,granted_at=excluded.granted_at,revoked_at=NULL,branch_id=excluded.branch_id").bind(account.id,user.id,now,branchId).run();
    }catch(error){
     if(String(error).includes("idx_single_active_attendance_operator_per_branch")||String(error).includes("UNIQUE constraint failed: attendance_operator_access.branch_id"))throw new ApiError(409,"This branch already has an active attendance operator. Revoke that operator first.");
     throw error;
    }
    await audit(db,user,"Attendance operator access granted","attendance_operator",String(account.id),{employeeId,branchId});
    return json({ok:true,granted:true,branchId,employeeId});
   }
   const revoked=await db.prepare("UPDATE attendance_operator_access SET revoked_at=? WHERE user_id=? AND branch_id=? AND revoked_at IS NULL").bind(now,account.id,branchId).run();
   if(revoked.meta?.changes!==1)throw new ApiError(404,"This employee does not have active attendance operator access in this branch.");
   await audit(db,user,"Attendance operator access revoked","attendance_operator",String(account.id),{employeeId,branchId});
   return json({ok:true,revoked:true,branchId,employeeId});
  }
  if(parts[0]==="employees"&&parts.length===2&&method==="PATCH"){
   requireAdmin(user);
   const id=parts[1],b=await readJson<any>(req),e=await db.prepare("SELECT * FROM employees WHERE id=? AND (branch_id=? OR branch_id IS NULL) AND deleted_at IS NULL").bind(id,branchId).first();
   if(!e)throw new ApiError(404,"Employee was not found.");
   const name=text(b.fullName??e.full_name,120),requestedEmail=text(b.email??e.email,254).toLowerCase(),email=requestedEmail||("employee-"+String(e.employee_code).toLowerCase()+"@accounts.kidsworld.invalid"),phone=text(b.phone??e.phone,30),address=text(b.address??e.address??"",500),job=text(b.designation??e.designation,80),joined=text(b.joinedOn??e.joined_on,10),dailyWage=Number(b.dailyWage??(Number(e.daily_wage_paise||0)/100)),status=text(b.status??e.status,16),staffCategory=text(b.staffCategory??e.staff_category??"service",20),staffSubcategory=text(b.staffSubcategory??e.staff_subcategory??"",20),employmentType=text(b.employmentType??e.employment_type??"full_time",20),shiftStartOverride=b.shiftStartOverride===undefined?e.shift_start_override:(b.shiftStartOverride?text(b.shiftStartOverride,5):null),shiftEndOverride=b.shiftEndOverride===undefined?e.shift_end_override:(b.shiftEndOverride?text(b.shiftEndOverride,5):null),lateDeductionOverride=b.lateDeductionOverride===undefined?e.late_deduction_override_paise:(b.lateDeductionOverride===null||b.lateDeductionOverride===""?null:Math.round(Number(b.lateDeductionOverride)*100));
   if(name.length<2||!validEmail(email)||phone.replace(/\D/g,"").length<7||!validDate(joined)||!Number.isFinite(dailyWage)||dailyWage<0||dailyWage>10000000||!["active","inactive"].includes(status))throw new ApiError(400,"Employee details or Active/Inactive status are invalid.");
   if(!["girls","supervisor","manager","service"].includes(staffCategory)||!["","housekeeping","security","maintenance"].includes(staffSubcategory)||(!["","service"].includes(staffCategory)&&staffSubcategory!=="")||!["full_time","part_time"].includes(employmentType))throw new ApiError(400,"Choose a valid staff category, service subcategory and employment type.");
   if((shiftStartOverride&&!validTimeOfDay(String(shiftStartOverride)))||(shiftEndOverride&&!validTimeOfDay(String(shiftEndOverride)))||Boolean(shiftStartOverride)!==Boolean(shiftEndOverride))throw new ApiError(400,"Enter both a valid employee shift start and end time, or leave both blank.");
   if(lateDeductionOverride!==null&&(!Number.isSafeInteger(Number(lateDeductionOverride))||Number(lateDeductionOverride)<0||Number(lateDeductionOverride)>100000000))throw new ApiError(400,"Late deduction must be between ₹0 and ₹1,000,000.");
   const nextBranchId=text(b.branchId??e.branch_id??branchId,80),nextBranch=await db.prepare("SELECT id FROM branches WHERE id=? AND is_active=1").bind(nextBranchId).first();if(!nextBranch)throw new ApiError(400,"Choose Branch 1 or Branch 2 for this employee.");
   const [otherEmployee,otherUser]=await Promise.all([
    db.prepare("SELECT id FROM employees WHERE lower(email)=lower(?) AND id<>? LIMIT 1").bind(email,id).first(),
    db.prepare("SELECT id FROM users WHERE lower(email)=lower(?) AND (employee_id IS NULL OR employee_id<>?) LIMIT 1").bind(email,id).first()
   ]);
   if(otherEmployee||otherUser)throw new ApiError(409,"This email address is already used by another employee or account. Use a different email address.");
   const now=new Date().toISOString(),isActive=status==="active"?1:0,statusChanged=status!==e.status,previousBranchId=String(e.branch_id||""),branchChanged=!e.branch_id||previousBranchId!==nextBranchId;
   let results:any[];
   try{
    const nextWagePaise=Math.round(dailyWage*100),previousWagePaise=Number(e.daily_wage_paise||0),wageChanged=nextWagePaise!==previousWagePaise;
    const updateStatements:any[]=[
     db.prepare("UPDATE employees SET full_name=?,email=?,phone=?,address=?,designation=?,joined_on=?,daily_wage_paise=?,status=?,branch_id=?,staff_category=?,staff_subcategory=?,employment_type=?,shift_start_override=?,shift_end_override=?,late_deduction_override_paise=?,updated_at=? WHERE id=? AND deleted_at IS NULL AND COALESCE(branch_id,'')=?").bind(name,email,phone,address,job,joined,nextWagePaise,status,nextBranchId,staffCategory,staffSubcategory,employmentType,shiftStartOverride,shiftEndOverride,lateDeductionOverride,now,id,previousBranchId),
     db.prepare("UPDATE users SET full_name=?,email=?,is_active=?,updated_at=? WHERE employee_id=? AND EXISTS(SELECT 1 FROM employees WHERE id=? AND deleted_at IS NULL AND updated_at=?)").bind(name,email,isActive,now,id,id,now),
     db.prepare("DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE employee_id=? LIMIT 1) AND (?='inactive' OR ?<>?) AND EXISTS(SELECT 1 FROM employees WHERE id=? AND deleted_at IS NULL AND updated_at=?)").bind(id,status,status,e.status,id,now),
     db.prepare("UPDATE attendance_operator_access SET revoked_at=COALESCE(revoked_at,?) WHERE user_id=(SELECT id FROM users WHERE employee_id=? LIMIT 1) AND ?='inactive' AND EXISTS(SELECT 1 FROM employees WHERE id=? AND deleted_at IS NULL AND updated_at=?)").bind(now,id,status,id,now),
     db.prepare("UPDATE employee_qr_credentials SET revoked_at=COALESCE(revoked_at,?) WHERE employee_id=? AND ?='inactive' AND EXISTS(SELECT 1 FROM employees WHERE id=? AND deleted_at IS NULL AND updated_at=?)").bind(now,id,status,id,now),
     db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?,'Employee updated','employee',?,?,?,? WHERE EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NULL AND updated_at=?)").bind(randomId(),user.id,user.full_name,id,JSON.stringify({name,email,designation:job,status,statusChanged,branchId:nextBranchId,staffCategory,staffSubcategory,employmentType}),now,branchId,id,nextBranchId,now)
    ];
    if(!e.branch_id){
     updateStatements.push(db.prepare("INSERT INTO employee_wage_history(id,employee_id,branch_id,daily_wage_paise,effective_from,created_by,created_at) SELECT ?,?,?,?,?,NULL,? WHERE EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?) AND NOT EXISTS(SELECT 1 FROM employee_wage_history WHERE employee_id=?)").bind(randomId(),id,nextBranchId,previousWagePaise,String(e.joined_on),now,id,nextBranchId,now,id));
    }
    if(wageChanged||(branchChanged&&Boolean(e.branch_id))){
     const effectiveDate=todayInZone((await settings(db,nextBranchId))?.timezone||"Asia/Kolkata");
     updateStatements.push(db.prepare("INSERT INTO employee_wage_history(id,employee_id,branch_id,daily_wage_paise,effective_from,created_by,created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?)").bind(randomId(),id,nextBranchId,nextWagePaise,effectiveDate,user.id,now,id,nextBranchId,now));
    }
    if(branchChanged){
     updateStatements.push(db.prepare("INSERT INTO employee_branch_history(id,employee_id,from_branch_id,to_branch_id,changed_by,changed_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?)").bind(randomId(),id,e.branch_id||null,nextBranchId,user.id,now,id,nextBranchId,now));
     updateStatements.push(db.prepare("UPDATE attendance_operator_access SET revoked_at=COALESCE(revoked_at,?) WHERE user_id=(SELECT id FROM users WHERE employee_id=? LIMIT 1) AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?)").bind(now,id,id,nextBranchId,now));
    }
    if(!e.branch_id){
     updateStatements.push(
      db.prepare("UPDATE attendance_days SET branch_id=? WHERE employee_id=? AND branch_id IS NULL AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?)").bind(nextBranchId,id,id,nextBranchId,now),
       db.prepare("UPDATE attendance_cycles SET branch_id=? WHERE employee_id=? AND branch_id IS NULL AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?)").bind(nextBranchId,id,id,nextBranchId,now),
      db.prepare("UPDATE attendance_events SET branch_id=? WHERE employee_id=? AND branch_id IS NULL AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?)").bind(nextBranchId,id,id,nextBranchId,now),
      db.prepare("UPDATE absence_requests SET branch_id=? WHERE employee_id=? AND branch_id IS NULL AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?)").bind(nextBranchId,id,id,nextBranchId,now),
      db.prepare("UPDATE audit_events SET branch_id=? WHERE branch_id IS NULL AND ((entity_type='employee' AND entity_id=?) OR entity_id IN (SELECT id FROM attendance_events WHERE employee_id=? AND branch_id=?) OR entity_id IN (SELECT id FROM attendance_days WHERE employee_id=? AND branch_id=?) OR entity_id IN (SELECT id FROM absence_requests WHERE employee_id=? AND branch_id=?)) AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND updated_at=?)").bind(nextBranchId,id,id,nextBranchId,id,nextBranchId,id,nextBranchId,id,nextBranchId,now)
     );
    }
    // The employee edit, access revocation, branch history and legacy data assignment are atomic.
    results=await db.batch(updateStatements);
   }catch(error){
    if(error instanceof Error&&/UNIQUE constraint failed: (employees|users)\.email/i.test(error.message)){
     throw new ApiError(409,"This email address is already used by another employee or account. Refresh the employee list and check the existing records.");
    }
    throw error;
   }
   if(results[0]?.meta?.changes!==1)throw new ApiError(409,"Employee changed while being updated. Refresh the employee list and try again.");
   return json({ok:true,status,branchId:nextBranchId,branchChanged,legacyHistoryAssigned:!e.branch_id,accountActive:Boolean(isActive),sessionsRevoked:statusChanged||status==="inactive"});
  }
   if(parts[0]==="employees"&&parts.length===2&&method==="DELETE"){
    requireAdmin(user);
    const id=parts[1],now=new Date().toISOString(),employee=await db.prepare("SELECT status FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NULL").bind(id,branchId).first();
    if(!employee)throw new ApiError(404,"Employee was not found or is already in Trash.");
    const faceSamples=await db.prepare("SELECT fs.storage_key FROM employee_face_samples fs JOIN employees e ON e.id=fs.employee_id WHERE fs.employee_id=? AND e.branch_id=?").bind(id,branchId).all();
    if((faceSamples.results||[]).length&&!env.MEDIA)throw new ApiError(503,"Private image storage is unavailable. The employee was not moved to Trash.");
    try{
     for(const sample of faceSamples.results||[])if(sample.storage_key)await env.MEDIA.delete(String(sample.storage_key));
    }catch(error){console.error("Could not remove employee face-angle images before Trash",id,error);throw new ApiError(503,"Some face-angle images could not be removed. The employee was not moved to Trash; retry after storage is available.");}
    const results=await db.batch([
     db.prepare("UPDATE employees SET deleted_at=?,deleted_by=?,updated_at=? WHERE id=? AND branch_id=? AND deleted_at IS NULL").bind(now,user.id,now,id,branchId),
     db.prepare("UPDATE users SET is_active=0,updated_at=? WHERE employee_id=? AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL)").bind(now,id,id,branchId),
     db.prepare("DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE employee_id=? LIMIT 1) AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL)").bind(id,id,branchId),
     db.prepare("UPDATE attendance_operator_access SET revoked_at=COALESCE(revoked_at,?) WHERE user_id=(SELECT id FROM users WHERE employee_id=? LIMIT 1) AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL)").bind(now,id,id,branchId),
     db.prepare("UPDATE employee_qr_credentials SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL)").bind(now,id,id,branchId),
     db.prepare("DELETE FROM employee_face_templates WHERE employee_id=? AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL)").bind(id,id,branchId),
     db.prepare("DELETE FROM employee_face_samples WHERE employee_id=? AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL)").bind(id,id,branchId),
     db.prepare("DELETE FROM face_scan_challenges WHERE employee_id=? AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL)").bind(id,id,branchId),
     db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?,'Employee moved to Trash','employee',?,?,?,? WHERE EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL)").bind(randomId(),user.id,user.full_name,id,JSON.stringify({previousStatus:employee.status,faceTemplateRemoved:true,faceAngleSamplesRemoved:Number((faceSamples.results||[]).length),qrRevoked:true,historyRetained:true}),now,branchId,id,branchId)
    ]);
    if(results[0]?.meta?.changes!==1)throw new ApiError(409,"Employee changed while being moved to Trash. Refresh and try again.");
    return json({ok:true,trashed:true,preservedStatus:employee.status});
   }
  if(method==="GET"&&path==="attendance"){
   const s=await settings(db,branchId),day=url.searchParams.get("date")||todayInZone(s?.timezone||"Asia/Kolkata");if(!validDate(day))throw new ApiError(400,"Select a valid date.");
   const rows=await attendanceRows(db,user,day,branchId,s?.timezone||"Asia/Kolkata"),weekly=parseWeekly(s?.weekly_holidays_json),special=await db.prepare("SELECT name FROM branch_holidays WHERE branch_id=? AND holiday_date=? AND deleted_at IS NULL").bind(branchId,day).first();
   const requests=await db.prepare("SELECT employee_id,request_type FROM absence_requests WHERE branch_id=? AND status='approved' AND start_date<=? AND end_date>=?").bind(branchId,day,day).all(),leaveIds=new Set((requests.results||[]).filter((x:any)=>x.request_type==="leave").map((x:any)=>x.employee_id)),excusedIds=new Set((requests.results||[]).filter((x:any)=>x.request_type==="absence").map((x:any)=>x.employee_id));
   const isHoliday=Boolean(special||weekly.includes(weekdayName(day))),today=todayInZone(s?.timezone||"Asia/Kolkata");
   return json({date:day,holiday:isHoliday?{name:special?.name||"Weekly holiday"}:null,attendance:rows.map((r:any)=>({...r,status:day<r.joined_on?"Not employed":r.check_out_at?(r.state==="late"?"Late · Checked out":"Checked out"):r.check_in_at?(r.state==="late"?"Late":"Present"):isHoliday?"Holiday":leaveIds.has(r.employee_id)?"On leave":excusedIds.has(r.employee_id)?"Excused absence":day>today?"Future":day===today?"In progress":"Absent"}))});
  }
  if(parts[0]==="attendance"&&parts.length===3&&parts[2]==="correct"&&method==="POST"){
   requireAdmin(user);
   const attendanceId=parts[1],body=await readJson<any>(req),reason=text(body.reason,500);
   if(reason.length<12)throw new ApiError(400,"Enter a correction reason of at least 12 characters.");
   const existing=await db.prepare("SELECT a.id,a.employee_id,a.work_date,a.check_in_at,a.check_out_at,a.state,e.employee_code,e.full_name,e.employment_type,e.shift_start_override FROM attendance_days a JOIN employees e ON e.id=a.employee_id WHERE a.id=? AND e.branch_id=?").bind(attendanceId,branchId).first();
   if(!existing)throw new ApiError(404,"Attendance record was not found.");
   const cycleRowsResult=await db.prepare("SELECT id,cycle_number,check_in_at,check_out_at FROM attendance_cycles WHERE employee_id=? AND branch_id=? AND work_date=? ORDER BY cycle_number").bind(existing.employee_id,branchId,existing.work_date).all();
   const cycleRows=cycleRowsResult.results||[];
   if(!cycleRows.length)throw new ApiError(409,"This attendance record has no cycle ledger. Run the attendance migration reconciliation before correcting it.");
   const hasIn=Object.prototype.hasOwnProperty.call(body,"checkInTime"),hasOut=Object.prototype.hasOwnProperty.call(body,"checkOutTime");
   if(!hasIn&&!hasOut)throw new ApiError(400,"Change the check-in or check-out time.");
   const s=await settings(db,branchId),nowDate=new Date(),now=nowDate.toISOString(),timezone=s?.timezone||"Asia/Kolkata",today=todayInZone(timezone,nowDate);
   const toTimestamp=(value:unknown)=>localDateTimeToIso(String(existing.work_date),String(value),timezone);
   const checkInAt=hasIn?toTimestamp(body.checkInTime):existing.check_in_at;
   const checkOutAt=hasOut?(body.checkOutTime===null||body.checkOutTime===""?null:toTimestamp(body.checkOutTime)):existing.check_out_at;
   const lastCycle=cycleRows[cycleRows.length-1],firstCycle=cycleRows[0];
   if(cycleRows.slice(1).some((cycle:any)=>Date.parse(checkInAt)>=Date.parse(String(cycle.check_in_at))))throw new ApiError(400,"The corrected first check-in must remain earlier than every later attendance cycle.");
   if(checkOutAt&&Date.parse(checkOutAt)<=Date.parse(String(lastCycle.check_in_at)))throw new ApiError(400,"Check-out must be later than the final cycle check-in.");
   if(existing.work_date>today)throw new ApiError(400,"Future attendance records cannot be corrected.");
   if(existing.work_date===today&&(Date.parse(checkInAt)>nowDate.getTime()||(checkOutAt&&Date.parse(checkOutAt)>nowDate.getTime())))throw new ApiError(400,"A corrected time cannot be in the future.");
   if(checkInAt===existing.check_in_at&&checkOutAt===existing.check_out_at)throw new ApiError(400,"No attendance time has changed.");
   const effectiveShiftStart=String(existing.shift_start_override||(existing.employment_type==="part_time"?s?.part_time_shift_start:s?.full_time_shift_start)||s?.shift_start||"09:00");
   const state=statusForTime(new Date(checkInAt),effectiveShiftStart,Number(s?.late_grace_minutes||0),timezone);
   const before={checkInAt:existing.check_in_at,checkOutAt:existing.check_out_at,state:existing.state};
   const after={checkInAt,checkOutAt,state};
   const metadata=JSON.stringify({method:"admin-correction",reason,before,after});
   const results=await db.batch([
    db.prepare("UPDATE attendance_days SET check_in_at=?,state=?,check_out_at=?,updated_at=? WHERE id=? AND branch_id=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'') AND EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND check_in_at=?) AND EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND COALESCE(check_out_at,'')=COALESCE(?,'') )").bind(checkInAt,state,checkOutAt,now,existing.id,branchId,existing.check_in_at,existing.check_out_at,firstCycle.id,firstCycle.check_in_at,lastCycle.id,lastCycle.check_out_at),
    db.prepare("UPDATE attendance_cycles SET check_in_at=?,state=?,updated_at=? WHERE id=? AND check_in_at=? AND EXISTS(SELECT 1 FROM attendance_days WHERE id=? AND branch_id=? AND updated_at=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'') )").bind(checkInAt,state,now,firstCycle.id,firstCycle.check_in_at,existing.id,branchId,now,checkInAt,checkOutAt),
    db.prepare("UPDATE attendance_cycles SET check_out_at=?,updated_at=? WHERE id=? AND COALESCE(check_out_at,'')=COALESCE(?,'') AND EXISTS(SELECT 1 FROM attendance_days WHERE id=? AND branch_id=? AND updated_at=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'') )").bind(checkOutAt,now,lastCycle.id,lastCycle.check_out_at,existing.id,branchId,now,checkInAt,checkOutAt),
    db.prepare("INSERT INTO attendance_events(id,employee_id,branch_id,work_date,event_type,occurred_at,actor_user_id,metadata_json) SELECT ?,?,?,?, 'correction',?,?,? WHERE EXISTS(SELECT 1 FROM attendance_days WHERE id=? AND branch_id=? AND updated_at=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'') )").bind(randomId(),existing.employee_id,branchId,existing.work_date,now,user.id,metadata,existing.id,branchId,now,checkInAt,checkOutAt),
    db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?, 'Attendance record corrected','attendance',?,?,?,? WHERE EXISTS(SELECT 1 FROM attendance_days WHERE id=? AND branch_id=? AND updated_at=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'') )").bind(randomId(),user.id,user.full_name,existing.id,metadata,now,branchId,existing.id,branchId,now,checkInAt,checkOutAt)
   ]);
   if(results[0]?.meta?.changes!==1)throw new ApiError(409,"This attendance record changed during correction. Refresh and try again.");
   if(results[1]?.meta?.changes!==1||results[2]?.meta?.changes!==1)throw new ApiError(409,"An attendance cycle changed during correction. Refresh the register and try again.");
   return json({ok:true,attendanceId:existing.id,employeeCode:existing.employee_code,employeeName:existing.full_name,workDate:existing.work_date,before,after,correctedAt:now});
  }
  if(method==="POST"&&(path==="attendance/check-in"||path==="attendance/check-out")){
   throw new ApiError(403,"Employees cannot submit their own attendance. Use the central face attendance scanner.");
  }
  if(method==="GET"&&parts.length===3&&parts[0]==="attendance"&&parts[1]==="receipt"){
   await requireAttendanceOperator(db,user,branchId);
   const eventId=text(parts[2],100);
   if(!eventId)throw new ApiError(400,"An attendance event reference is required.");
   const row=await db.prepare("SELECT ae.id event_id,ae.event_type,ae.work_date,ae.occurred_at,ae.accuracy_meters,ae.distance_meters,ae.actor_user_id,e.employee_code,e.full_name,ac.id attendance_id,ac.cycle_number FROM attendance_events ae JOIN employees e ON e.id=ae.employee_id JOIN attendance_cycles ac ON ac.id=json_extract(ae.metadata_json,'$.cycleId') WHERE ae.id=? AND e.branch_id=? AND ae.branch_id=? AND ac.branch_id=? AND ae.event_type IN ('check_in','check_out') AND json_extract(ae.metadata_json,'$.method')='face-match' LIMIT 1").bind(eventId,branchId,branchId,branchId).first();
   if(!row)throw new ApiError(404,"The face attendance event could not be found in the database.");
   const auditRow=await db.prepare("SELECT id,actor_name,action,created_at FROM audit_events WHERE entity_type='attendance' AND entity_id=? AND actor_user_id=? ORDER BY created_at DESC LIMIT 1").bind(eventId,row.actor_user_id).first();
   if(!auditRow)throw new ApiError(503,"The attendance event exists, but its audit receipt could not be verified.");
   return json({verified:true,attendanceId:row.attendance_id,eventId:row.event_id,eventType:row.event_type,workDate:row.work_date,occurredAt:row.occurred_at,employeeCode:row.employee_code,employeeName:row.full_name,gpsAccuracyMeters:Number(row.accuracy_meters),distanceMeters:Math.round(Number(row.distance_meters)),operatorName:auditRow.actor_name,auditAction:auditRow.action,auditAt:auditRow.created_at});
  }
  if(method==="POST"&&path==="operator/face-match"){
   await requireAttendanceOperator(db,user,branchId);
   const body=await readJson<any>(req);
   const descriptor=body.descriptor;
   if(!Array.isArray(descriptor)||descriptor.length!==FACE_DESCRIPTOR_LENGTH||!descriptor.every((value:any)=>Number.isFinite(Number(value))&&Math.abs(Number(value))<=10))throw new ApiError(400,"A valid live face descriptor is required.");
   const loc=await location(db,body,branchId);
   const gps={latitude:loc.lat,longitude:loc.lng,accuracyMeters:loc.accuracy,distanceMeters:Math.round(loc.distance),radiusMeters:Number(loc.s.radius_meters),maxAccuracyMeters:Number(loc.s.max_accuracy_meters),withinGeofence:true};

   // Identify the person against every active employee with a current-version,
   // complete front + left + right template. Never trust a client-selected ID.
   const enrolledRows=await db.prepare(`
    SELECT e.id employee_id,e.employee_code,e.full_name,e.designation,e.profile_image_key,
     'front' view_type,ft.descriptor_ciphertext,ft.descriptor_iv,ft.model_version,ft.encryption_version
    FROM employees e
    JOIN employee_face_templates ft ON ft.employee_id=e.id AND ft.model_version=?
    WHERE e.branch_id=? AND e.status='active' AND e.deleted_at IS NULL
    UNION ALL
    SELECT e.id employee_id,e.employee_code,e.full_name,e.designation,e.profile_image_key,
     fs.view_type,fs.descriptor_ciphertext,fs.descriptor_iv,fs.model_version,fs.encryption_version
    FROM employees e
    JOIN employee_face_samples fs ON fs.employee_id=e.id AND fs.model_version=?
    WHERE e.branch_id=? AND e.status='active' AND e.deleted_at IS NULL AND fs.view_type IN ('left','right')
    ORDER BY employee_id,view_type
   `).bind(FACE_MODEL_VERSION,branchId,FACE_MODEL_VERSION,branchId).all();
   const rows:any[]=enrolledRows.results||[];
   if(!rows.length)return json({matched:false,reason:"No active employees have a current-version face template. Complete face enrollment before taking attendance.",gps});

   // Decrypt in parallel to avoid a serial D1/crypto round-trip for every person.
   // A damaged record is skipped; if every record fails, report a key/configuration error.
   let decryptFailures=0;
   const decoded=await Promise.all(rows.map(async(row:any)=>{
    try{
     const face=await decryptFaceDescriptor(row.descriptor_ciphertext,row.descriptor_iv,env.FACE_TEMPLATE_ENCRYPTION_KEY,{employeeId:String(row.employee_id),modelVersion:String(row.model_version),viewType:row.view_type as "front"|"left"|"right"|"other"},Number(row.encryption_version||1));
     return {row,face};
    }catch(error){
     decryptFailures+=1;
     console.error("Employee face reference could not be decrypted",row.employee_id,error);
     return null;
    }
   }));
   const usable=decoded.filter(Boolean) as Array<{row:any;face:number[]}>;
   if(!usable.length&&decryptFailures)throw new ApiError(503,"Face references could not be decrypted. Check the configured face-template encryption key; no attendance was recorded.");

   const grouped=new Map<string,any>();
   for(const item of usable){
    const row=item.row;
    let candidate=grouped.get(row.employee_id);
    if(!candidate){
     candidate={
      employee:{id:row.employee_id,employeeCode:row.employee_code,fullName:row.full_name,designation:row.designation,profileImageUrl:row.profile_image_key?"/api/files?key="+encodeURIComponent(row.profile_image_key):null},
      bestSimilarity:0,sampleCount:0,views:new Set<string>(),viewScores:{} as Record<string,number>
     };
     grouped.set(row.employee_id,candidate);
    }
    candidate.sampleCount+=1;
    candidate.views.add(row.view_type);
    const viewScore=faceDescriptorSimilarity(descriptor,item.face);
    candidate.viewScores[row.view_type]=Math.max(candidate.viewScores[row.view_type]??0,viewScore);
   }
   // Avoid accepting an identity from one unusually high single-view score or
   // from multiple enrollment photos of the same angle. Score the best match
   // from each distinct view, then average the two strongest distinct views.
   // The threshold remains provisional until real false-match/false-reject tests.
   for(const candidate of grouped.values()){
    const distinctViewScores=Object.values(candidate.viewScores).sort((a:number,b:number)=>b-a);
    candidate.bestSimilarity=distinctViewScores.length>=2
     ?(distinctViewScores[0]+distinctViewScores[1])/2
     :distinctViewScores[0]||0;
   }
   const ranked=Array.from(grouped.values())
    .filter((candidate:any)=>candidate.views.has("front")&&candidate.views.has("left")&&candidate.views.has("right"))
    .sort((a:any,b:any)=>b.bestSimilarity-a.bestSimilarity);
   if(!ranked.length)return json({matched:false,reason:"No active employee has a complete front, left and right face enrollment. Complete the missing face references first.",gps});

   const best=ranked[0],second=ranked[1]||null;
   const minSimilarity=0.62;
   const minMargin=0.08;
   const margin=best.bestSimilarity-(second?.bestSimilarity||0);
   if(best.bestSimilarity<minSimilarity){
    return json({matched:false,reason:"No employee passed the current face-match threshold. Improve the reference photos and lighting, then scan again.",topSimilarity:best.bestSimilarity,sampleCount:best.sampleCount,gps});
   }
   if(second&&margin<minMargin){
    return json({matched:false,reason:"The two closest employee matches are too similar to identify safely. Do not record attendance; move other people out of the camera view and retry.",topSimilarity:best.bestSimilarity,secondSimilarity:second.bestSimilarity,matchMargin:margin,gps});
   }

   // Determine the next legal event from the cycle ledger and branch-specific limits.
   const workDate=todayInZone(loc.s.timezone||"Asia/Kolkata");
   const cycleState=await db.prepare("SELECT COUNT(*) check_in_count,SUM(CASE WHEN check_out_at IS NOT NULL THEN 1 ELSE 0 END) check_out_count,MAX(CASE WHEN check_out_at IS NULL THEN id END) open_cycle_id FROM attendance_cycles WHERE employee_id=? AND branch_id=? AND work_date=?").bind(best.employee.id,branchId,workDate).first();
   const checkInCount=Number(cycleState?.check_in_count||0),checkOutCount=Number(cycleState?.check_out_count||0);
   const maxCheckIns=Number(loc.s.max_check_ins_per_day||3),maxCheckOuts=Number(loc.s.max_check_outs_per_day||3);
   const kind=nextAttendanceAction(checkInCount,checkOutCount,Boolean(cycleState?.open_cycle_id),maxCheckIns,maxCheckOuts);
   if(!kind)return json({matched:false,reasonCode:"daily_limit_reached",reason:`The configured daily punch limit has been reached (check-ins ${checkInCount}/${maxCheckIns}, check-outs ${checkOutCount}/${maxCheckOuts}). No new attendance was recorded.`,employee:{id:best.employee.id,employeeCode:best.employee.employeeCode,fullName:best.employee.fullName},attendanceProgress:{checkInCount,checkOutCount,maxCheckIns,maxCheckOuts},gps});

   const now=new Date(),expiresAt=new Date(now.getTime()+60000).toISOString(),ticket=randomId()+randomId(),ticketHash=await sha256Hex(ticket),challengeId=randomId();
   await db.prepare("DELETE FROM face_scan_challenges WHERE expires_at<? OR used_at IS NOT NULL").bind(now.toISOString()).run();
   await db.prepare("INSERT INTO face_scan_challenges(id,token_hash,employee_id,branch_id,actor_user_id,event_type,similarity,expires_at,used_at,created_at) VALUES(?,?,?,?,?,?,?,?,NULL,?)").bind(challengeId,ticketHash,best.employee.id,branchId,user.id,kind,best.bestSimilarity,expiresAt,now.toISOString()).run();
   return json({matched:true,employee:best.employee,eventType:kind,similarity:best.bestSimilarity,secondSimilarity:second?.bestSimilarity??null,matchMargin:margin,sampleCount:best.sampleCount,confirmationToken:ticket,expiresAt,requiresOperatorConfirmation:true,gps});
  }
  if(method==="POST"&&path==="operator/face-confirm"){
   await requireAttendanceOperator(db,user,branchId);
   const body=await readJson<any>(req),ticket=text(body.confirmationToken,100);
   if(ticket.length<32||ticket.length>100)throw new ApiError(400,"Face confirmation token is invalid. Scan the employee again.");
   const tokenHash=await sha256Hex(ticket),now=new Date(),timestamp=now.toISOString();
   const challenge=await db.prepare("SELECT id,employee_id,branch_id,actor_user_id,event_type,similarity,expires_at,used_at FROM face_scan_challenges WHERE token_hash=? AND branch_id=? AND actor_user_id=? LIMIT 1").bind(tokenHash,branchId,user.id).first();
   if(!challenge)throw new ApiError(409,"This face match expired or does not belong to this operator and branch.");
   if(challenge.used_at){
    // A confirmation response can be lost after D1 has committed the event.
    // Replay the exact event for this one-use challenge rather than creating a
    // second punch or forcing the operator to guess whether it was saved.
    const prior=await db.prepare("SELECT ae.id event_id,ae.employee_id,ae.work_date,ae.event_type,ae.occurred_at,ae.latitude,ae.longitude,ae.accuracy_meters,ae.distance_meters,ac.id attendance_id,ac.state,ac.cycle_number,e.employee_code,e.full_name,e.designation FROM attendance_events ae JOIN attendance_cycles ac ON ac.id=json_extract(ae.metadata_json,'$.cycleId') JOIN employees e ON e.id=ae.employee_id AND e.branch_id=ae.branch_id WHERE ae.branch_id=? AND ae.actor_user_id=? AND json_extract(ae.metadata_json,'$.challengeId')=? LIMIT 1").bind(branchId,user.id,challenge.id).first();
    if(!prior)throw new ApiError(409,"This face match was already used, but its attendance event could not be verified. Check the register before retrying.");
    const branchSettings=await db.prepare("SELECT radius_meters,max_accuracy_meters FROM branch_settings WHERE branch_id=?").bind(branchId).first();
    return json({ok:true,event:prior.event_type,attendanceId:prior.attendance_id,eventId:prior.event_id,date:prior.work_date,timestamp:prior.occurred_at,state:prior.state,distanceMeters:Math.round(Number(prior.distance_meters||0)),accuracyMeters:Number(prior.accuracy_meters||0),gps:{latitude:Number(prior.latitude),longitude:Number(prior.longitude),accuracyMeters:Number(prior.accuracy_meters||0),distanceMeters:Math.round(Number(prior.distance_meters||0)),radiusMeters:Number(branchSettings?.radius_meters||100),maxAccuracyMeters:Number(branchSettings?.max_accuracy_meters||35),withinGeofence:true},faceMatchScore:Number(challenge.similarity),employee:{id:prior.employee_id,employeeCode:prior.employee_code,fullName:prior.full_name,designation:prior.designation}});
   }
   if(Date.parse(String(challenge.expires_at))<=now.getTime())throw new ApiError(409,"This face match expired. Scan the employee again.");
   const employee=await db.prepare("SELECT id,employee_code,full_name,designation,status,joined_on,branch_id,employment_type,shift_start_override,shift_end_override,late_deduction_override_paise,staff_category,staff_subcategory FROM employees WHERE id=? AND branch_id=?").bind(challenge.employee_id,branchId).first();
   if(!employee||employee.status!=="active"||String(challenge.branch_id)!==branchId)throw new ApiError(404,"The matched employee is no longer active in this branch.");
   const loc=await location(db,body,branchId),day=todayInZone(loc.s.timezone||"Asia/Kolkata",now),eventId=randomId(),recordId=randomId();
   if(day<employee.joined_on)throw new ApiError(409,"Attendance cannot be recorded before the employee's joining date.");
   const cycleState=await db.prepare("SELECT COUNT(*) check_in_count,SUM(CASE WHEN check_out_at IS NOT NULL THEN 1 ELSE 0 END) check_out_count,MAX(CASE WHEN check_out_at IS NULL THEN id END) open_cycle_id FROM attendance_cycles WHERE employee_id=? AND branch_id=? AND work_date=?").bind(employee.id,branchId,day).first();
   const checkInCount=Number(cycleState?.check_in_count||0),checkOutCount=Number(cycleState?.check_out_count||0);
   const maxCheckIns=Number(loc.s.max_check_ins_per_day||3),maxCheckOuts=Number(loc.s.max_check_outs_per_day||3);
   const nextAction=nextAttendanceAction(checkInCount,checkOutCount,Boolean(cycleState?.open_cycle_id),maxCheckIns,maxCheckOuts);
   if(nextAction!==challenge.event_type)throw new ApiError(409,`Attendance state changed while the face match was awaiting confirmation. Current daily counts: ${checkInCount}/${maxCheckIns} check-ins and ${checkOutCount}/${maxCheckOuts} check-outs. Scan the employee again.`);
   if(challenge.event_type==="check_in"){
    const configuredShiftStart=employee.shift_start_override||(employee.employment_type==="part_time"?loc.s.part_time_shift_start:loc.s.full_time_shift_start)||loc.s.shift_start;
    const isFirstCheckIn=checkInCount===0;
    const state=isFirstCheckIn?statusForTime(now,configuredShiftStart,Number(loc.s.late_grace_minutes),loc.s.timezone||"Asia/Kolkata"):"present";
    const cycleId=randomId(),cycleNumber=checkInCount+1,summaryId=randomId();
    const metadata=JSON.stringify({state,method:"face-match",similarity:challenge.similarity,challengeId:challenge.id,cycleId,cycleNumber,radiusMeters:loc.s.radius_meters,employmentType:employee.employment_type||"full_time",shiftStart:configuredShiftStart,lateDeductionPaise:isFirstCheckIn?Number(employee.late_deduction_override_paise??loc.s.late_deduction_paise??0):0});
    try{
     const results=await db.batch([
      db.prepare("UPDATE face_scan_challenges SET used_at=? WHERE id=? AND branch_id=? AND actor_user_id=? AND used_at IS NULL AND expires_at>? AND event_type='check_in' AND NOT EXISTS(SELECT 1 FROM attendance_cycles WHERE employee_id=? AND branch_id=? AND work_date=? AND check_out_at IS NULL)").bind(timestamp,challenge.id,branchId,user.id,timestamp,employee.id,branchId,day),
      db.prepare("INSERT INTO attendance_cycles(id,employee_id,branch_id,work_date,cycle_number,state,check_in_at,check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,check_in_actor_user_id,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM face_scan_challenges WHERE id=? AND used_at=? AND actor_user_id=?) AND NOT EXISTS(SELECT 1 FROM attendance_cycles WHERE employee_id=? AND branch_id=? AND work_date=? AND check_out_at IS NULL)").bind(cycleId,employee.id,branchId,day,cycleNumber,state,timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,user.id,timestamp,timestamp,challenge.id,timestamp,user.id,employee.id,branchId,day),
      db.prepare("INSERT INTO attendance_events(id,employee_id,branch_id,work_date,event_type,occurred_at,latitude,longitude,accuracy_meters,distance_meters,evidence_key,actor_user_id,metadata_json) SELECT ?,?,?,?,'check_in',?,?,?,?,?,NULL,?,? WHERE EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND employee_id=? AND branch_id=? AND work_date=?)").bind(eventId,employee.id,branchId,day,timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,user.id,metadata,cycleId,employee.id,branchId,day),
      db.prepare("INSERT INTO attendance_days(id,employee_id,branch_id,work_date,state,check_in_at,check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND employee_id=? AND branch_id=? AND work_date=?) ON CONFLICT(employee_id,work_date) DO UPDATE SET branch_id=COALESCE(attendance_days.branch_id,excluded.branch_id),state=CASE WHEN attendance_days.check_in_at IS NULL THEN excluded.state ELSE attendance_days.state END,check_in_at=COALESCE(attendance_days.check_in_at,excluded.check_in_at),check_in_latitude=COALESCE(attendance_days.check_in_latitude,excluded.check_in_latitude),check_in_longitude=COALESCE(attendance_days.check_in_longitude,excluded.check_in_longitude),check_in_accuracy=COALESCE(attendance_days.check_in_accuracy,excluded.check_in_accuracy),check_in_distance_meters=COALESCE(attendance_days.check_in_distance_meters,excluded.check_in_distance_meters),check_out_at=NULL,check_out_latitude=NULL,check_out_longitude=NULL,check_out_accuracy=NULL,check_out_distance_meters=NULL,check_out_evidence_key=NULL,updated_at=excluded.updated_at").bind(summaryId,employee.id,branchId,day,state,timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,timestamp,timestamp,cycleId,employee.id,branchId,day),
      db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?,'Operator confirmed face-matched check-in','attendance',?,?,?,? WHERE EXISTS(SELECT 1 FROM attendance_cycles WHERE id=?)").bind(randomId(),user.id,user.full_name,eventId,JSON.stringify({employeeId:employee.id,employeeCode:employee.employee_code,cycleId,cycleNumber,method:"face-match",similarity:challenge.similarity}),timestamp,branchId,cycleId)
     ]);
     if(results[0]?.meta?.changes!==1||results[1]?.meta?.changes!==1)throw new ApiError(409,"This face match was already used or the employee's daily check-in limit was reached. Scan again.");
    }catch(error){
     if(error instanceof ApiError)throw error;
     const message=String(error);
     if(message.includes("attendance_cycles")||message.includes("UNIQUE constraint"))throw new ApiError(409,"The employee's attendance cycle changed or reached its daily limit. Scan again.");
     throw error;
    }
    return json({ok:true,event:"check_in",attendanceId:cycleId,cycleNumber,eventId,date:day,timestamp,state,distanceMeters:Math.round(loc.distance),accuracyMeters:loc.accuracy,gps:{latitude:loc.lat,longitude:loc.lng,accuracyMeters:loc.accuracy,distanceMeters:Math.round(loc.distance),radiusMeters:Number(loc.s.radius_meters),maxAccuracyMeters:Number(loc.s.max_accuracy_meters),withinGeofence:true},faceMatchScore:Number(challenge.similarity),attendanceProgress:{checkInCount:cycleNumber,checkOutCount,maxCheckIns,maxCheckOuts},employee:{id:employee.id,employeeCode:employee.employee_code,fullName:employee.full_name,designation:employee.designation}});
   }

   const openCycleId=String(cycleState?.open_cycle_id||"");
   if(!openCycleId)throw new ApiError(409,"No open attendance cycle exists. Scan the employee again.");
   const openCycle=await db.prepare("SELECT id,cycle_number,state FROM attendance_cycles WHERE id=? AND employee_id=? AND branch_id=? AND work_date=? AND check_out_at IS NULL").bind(openCycleId,employee.id,branchId,day).first();
   if(!openCycle)throw new ApiError(409,"The open attendance cycle changed. Scan the employee again.");
   const cycleId=String(openCycle.id),cycleNumber=Number(openCycle.cycle_number);
   const metadata=JSON.stringify({method:"face-match",similarity:challenge.similarity,challengeId:challenge.id,cycleId,cycleNumber,radiusMeters:loc.s.radius_meters});
   const results=await db.batch([
    db.prepare("UPDATE face_scan_challenges SET used_at=? WHERE id=? AND branch_id=? AND actor_user_id=? AND used_at IS NULL AND expires_at>? AND event_type='check_out' AND EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND employee_id=? AND branch_id=? AND work_date=? AND check_out_at IS NULL)").bind(timestamp,challenge.id,branchId,user.id,timestamp,cycleId,employee.id,branchId,day),
    db.prepare("UPDATE attendance_cycles SET check_out_at=?,check_out_latitude=?,check_out_longitude=?,check_out_accuracy=?,check_out_distance_meters=?,check_out_actor_user_id=?,updated_at=? WHERE id=? AND employee_id=? AND branch_id=? AND work_date=? AND check_out_at IS NULL AND EXISTS(SELECT 1 FROM face_scan_challenges WHERE id=? AND used_at=? AND actor_user_id=?)").bind(timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,user.id,timestamp,cycleId,employee.id,branchId,day,challenge.id,timestamp,user.id),
    db.prepare("INSERT INTO attendance_events(id,employee_id,branch_id,work_date,event_type,occurred_at,latitude,longitude,accuracy_meters,distance_meters,evidence_key,actor_user_id,metadata_json) SELECT ?,?,?,?,'check_out',?,?,?,?,?,NULL,?,? WHERE EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND check_out_at=? AND check_out_actor_user_id=?)").bind(eventId,employee.id,branchId,day,timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,user.id,metadata,cycleId,timestamp,user.id),
    db.prepare("UPDATE attendance_days SET check_out_at=?,check_out_latitude=?,check_out_longitude=?,check_out_accuracy=?,check_out_distance_meters=?,updated_at=? WHERE employee_id=? AND work_date=? AND branch_id=? AND EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND check_out_at=? AND check_out_actor_user_id=?)").bind(timestamp,loc.lat,loc.lng,loc.accuracy,loc.distance,timestamp,employee.id,day,branchId,cycleId,timestamp,user.id),
    db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?, 'Operator confirmed face-matched check-out','attendance',?,?,?,? WHERE EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND check_out_at=? AND check_out_actor_user_id=?)").bind(randomId(),user.id,user.full_name,eventId,JSON.stringify({employeeId:employee.id,employeeCode:employee.employee_code,cycleId,cycleNumber,method:"face-match",similarity:challenge.similarity}),timestamp,branchId,cycleId,timestamp,user.id)
   ]);
   if(results[0]?.meta?.changes!==1||results[1]?.meta?.changes!==1)throw new ApiError(409,"This face match was already used or the attendance cycle changed. Scan again.");
   return json({ok:true,event:"check_out",attendanceId:cycleId,cycleNumber,eventId,date:day,timestamp,state:openCycle.state,distanceMeters:Math.round(loc.distance),accuracyMeters:loc.accuracy,gps:{latitude:loc.lat,longitude:loc.lng,accuracyMeters:loc.accuracy,distanceMeters:Math.round(loc.distance),radiusMeters:Number(loc.s.radius_meters),maxAccuracyMeters:Number(loc.s.max_accuracy_meters),withinGeofence:true},faceMatchScore:Number(challenge.similarity),attendanceProgress:{checkInCount,checkOutCount:checkOutCount+1,maxCheckIns,maxCheckOuts},employee:{id:employee.id,employeeCode:employee.employee_code,fullName:employee.full_name,designation:employee.designation}});
  }
  if(method==="POST"&&path==="operator/scan"){
   requireAdmin(user);
   throw new ApiError(410,"QR attendance has been retired. Use face attendance from the central scanner.");
  }

  if(method==="POST"&&path==="files"){
   if(!env.MEDIA)throw new ApiError(503,"R2 image storage is not configured.");
   const form=await req.formData(),file=form.get("file") as File|null,purpose=text(form.get("purpose"),30),target=text(form.get("employeeId"),80);
   if(!file||typeof file.arrayBuffer!=="function"||file.size<1)throw new ApiError(400,"Select a valid file.");
   let employeeId=user.employee_id;
   if(purpose==="profile"||purpose==="employee-document"||purpose==="face-sample"){requireAdmin(user);employeeId=target;}
   else if(purpose!=="request-evidence"||user.role!=="employee"||!employeeId)throw new ApiError(403,"This account cannot upload this file type.");
   const targetEmployee=employeeId
    ?purpose==="face-sample"
      ?await db.prepare("SELECT id FROM employees WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL").bind(employeeId,branchId).first()
      :user.role==="admin"
        ?await db.prepare("SELECT id FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NULL").bind(employeeId,branchId).first()
        :await db.prepare("SELECT id FROM employees WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL").bind(employeeId,branchId).first()
    :null;
   if(!targetEmployee)throw new ApiError(404,"Employee was not found, is Inactive, or is in Trash.");
   const isDocument=purpose==="employee-document",isFaceSample=purpose==="face-sample",viewType=text(form.get("viewType"),12),maxBytes=isDocument||isFaceSample?5*1024*1024:purpose==="profile"?700*1024:4*1024*1024;
   if(isFaceSample&&!["left","right","other"].includes(viewType))throw new ApiError(400,"Choose a left, right or additional face view.");
   if(file.size>maxBytes)throw new ApiError(413,isDocument?"Documents must be 5 MB or smaller.":purpose==="profile"?"Profile photos must be 700 KB or smaller.":"The uploaded file is too large.");
   const bytes=new Uint8Array(await file.arrayBuffer());
   const jpeg=file.type==="image/jpeg"&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
   const png=file.type==="image/png"&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71;
   const webp=file.type==="image/webp"&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP";
   const pdf=file.type==="application/pdf"&&String.fromCharCode(...bytes.slice(0,4))==="%PDF";
   const valid=isDocument?(pdf||jpeg||png||webp):(purpose==="profile"||purpose==="request-evidence"||isFaceSample)&&(jpeg||png||webp);
   if(!valid)throw new ApiError(415,isDocument?"Use a valid PDF, JPEG, PNG or WebP document.":"Use a valid JPEG, PNG or WebP image.");
   const ext=pdf?"pdf":jpeg?"jpg":png?"png":"webp",prefix=purpose==="profile"?"profiles/":purpose==="employee-document"?"employee-documents/":isFaceSample?"face-samples/":"requests/",key=prefix+employeeId+"/"+randomId()+"."+ext,now=new Date().toISOString();
   await env.MEDIA.put(key,bytes,{httpMetadata:{contentType:file.type},customMetadata:{employeeId,branchId,purpose,...(isFaceSample?{viewType}:{}),uploadedBy:user.id,uploadedAt:now,originalName:text(file.name,180)}});
   if(purpose==="profile"){
    const previous=await db.prepare("SELECT profile_image_key FROM employees WHERE id=? AND branch_id=?").bind(employeeId,branchId).first();
    await db.prepare("UPDATE employees SET profile_image_key=?,updated_at=? WHERE id=? AND branch_id=?").bind(key,now,employeeId,branchId).run();
    if(previous?.profile_image_key&&previous.profile_image_key!==key){
     const oldSamples=await db.prepare("SELECT storage_key FROM employee_face_samples WHERE employee_id=?").bind(employeeId).all();
     await db.batch([
      db.prepare("DELETE FROM employee_face_samples WHERE employee_id=?").bind(employeeId),
      db.prepare("DELETE FROM employee_face_templates WHERE employee_id=?").bind(employeeId),
      db.prepare("DELETE FROM face_scan_challenges WHERE employee_id=?").bind(employeeId)
     ]);
     for(const sample of oldSamples.results||[])if(sample.storage_key){try{await env.MEDIA.delete(String(sample.storage_key));}catch(error){console.error("Replaced profile face sample cleanup failed",sample.storage_key,error);}}
    }
   }
   if(isDocument)await db.prepare("INSERT INTO employee_documents(id,employee_id,storage_key,original_name,mime_type,size_bytes,uploaded_by,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(randomId(),employeeId,key,text(file.name,180),file.type,file.size,user.id,now).run();
   await audit(db,user,isDocument?"Employee document uploaded":"Private image uploaded",isDocument?"employee_document":"file",key,{purpose,employeeId,bytes:file.size});
   return json({ok:true,key,purpose,sizeBytes:file.size},201);
  }
  if(method==="GET"&&path==="files"){
   if(!env.MEDIA)throw new ApiError(503,"R2 storage is not configured.");
   const key=url.searchParams.get("key")||"";
   if(!key||key.includes("..")||key.startsWith("/"))throw new ApiError(400,"Invalid image key.");
   const object=await env.MEDIA.get(key);if(!object)throw new ApiError(404,"Image was not found.");
   const metadata=object.customMetadata||{},employeeId=String(metadata.employeeId||"");
   if(!employeeId)throw new ApiError(403,"This file has no valid employee owner.");
   const mediaEmployee=await db.prepare("SELECT branch_id FROM employees WHERE id=? AND deleted_at IS NULL").bind(employeeId).first();
   if(user.role==="attendance_operator"){
    const grant=await db.prepare("SELECT 1 allowed FROM attendance_operator_accounts WHERE user_id=? AND revoked_at IS NULL AND ((?='branch-1' AND branch_1_access=1) OR (?='branch-2' AND branch_2_access=1))").bind(user.id,branchId,branchId).first();
    if(!grant||!mediaEmployee?.branch_id||mediaEmployee.branch_id!==branchId)throw new ApiError(403,"The operator can only view reference photos for employees in the selected authorized branch.");
   }else{
    if(user.role!=="admin"&&employeeId!==user.employee_id)throw new ApiError(403,"You cannot access another employee file.");
    if(!canAccessEmployeeFile(user.role,user.employee_id,employeeId,mediaEmployee?.branch_id,branchId))throw new ApiError(403,"This file belongs to a different branch, an unassigned employee, or another employee account.");
   }
   return new Response(object.body,{headers:{"Content-Type":object.httpMetadata?.contentType||"application/octet-stream","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox"}});
  }
  if(method==="POST"&&path==="workflow-requests"){
   if(user.role!=="employee"||!user.employee_id)throw new ApiError(403,"Only employees can submit workplace requests.");
   const b=await readJson<any>(req),requestType=text(b.requestType,40),reason=text(b.reason,500),evidenceKey=text(b.evidenceKey,500)||null;
   if(!["attendance_correction","profile_change","general"].includes(requestType))throw new ApiError(400,"Choose a valid request type.");
   if(reason.length<12)throw new ApiError(400,"Explain the reason in at least 12 characters so the administrator can review it.");
   if(evidenceKey){
    if(!env.MEDIA)throw new ApiError(503,"Private file storage is unavailable.");
    const object=await env.MEDIA.head(evidenceKey),meta=object?.customMetadata||{};
    if(!object||meta.employeeId!==user.employee_id||meta.branchId!==branchId||meta.purpose!=="request-evidence")throw new ApiError(403,"The attached evidence does not belong to your account and branch.");
   }
   let workDate:string|null=null,payload:any={};
   const employee=await db.prepare("SELECT id,phone,address,updated_at FROM employees WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL").bind(user.employee_id,branchId).first();
   if(!employee)throw new ApiError(404,"Your active employee profile was not found in this branch.");
   if(requestType==="attendance_correction"){
    workDate=text(b.workDate,10);
    const today=todayInZone((await settings(db,branchId)).timezone||"Asia/Kolkata");
    const age=(Date.parse(today+"T00:00:00Z")-Date.parse(workDate+"T00:00:00Z"))/86400000;
    if(!validDate(workDate)||!Number.isInteger(age)||age<1||age>31)throw new ApiError(400,"Choose a completed work date within the last 31 days.");
    const checkInTime=b.checkInTime===undefined||b.checkInTime===""?null:text(b.checkInTime,5),checkOutTime=b.checkOutTime===undefined||b.checkOutTime===""?null:text(b.checkOutTime,5);
    if(!checkInTime&&!checkOutTime)throw new ApiError(400,"Enter at least one corrected check-in or check-out time.");
    if((checkInTime&&!validClockTime(checkInTime))||(checkOutTime&&!validClockTime(checkOutTime)))throw new ApiError(400,"Enter times in 24-hour HH:MM format.");
    const existing=await db.prepare("SELECT id FROM attendance_days WHERE employee_id=? AND branch_id=? AND work_date=?").bind(user.employee_id,branchId,workDate).first();
    if(!existing)throw new ApiError(404,"No attendance record exists for that date. Submit an absence explanation request instead.");
    payload={checkInTime,checkOutTime};
   }else if(requestType==="profile_change"){
    const phone=b.phone===undefined||b.phone===""?null:text(b.phone,30),address=b.address===undefined||b.address===""?null:text(b.address,500);
    if(phone===null&&address===null)throw new ApiError(400,"Enter the phone number or address you want to update.");
    if(phone!==null&&(phone.replace(/\D/g,"").length<7||phone.replace(/\D/g,"").length>15))throw new ApiError(400,"Enter a phone number containing 7 to 15 digits.");
    if(address!==null&&address.length<3)throw new ApiError(400,"Enter a complete address or leave it unchanged.");
    payload={phone,address,expectedUpdatedAt:employee.updated_at};
   }else{
    const description=text(b.description,1500);
    if(description.length<5)throw new ApiError(400,"Add at least five characters describing your request.");
    payload={description};
   }
   const id=randomId(),now=new Date().toISOString();
   await db.prepare("INSERT INTO employee_workflow_requests(id,employee_id,branch_id,request_type,work_date,payload_json,reason,evidence_key,status,submitted_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'pending',?,?)").bind(id,user.employee_id,branchId,requestType,workDate,JSON.stringify(payload),reason,evidenceKey,now,now).run();
   await audit(db,user,"Employee workflow request submitted","employee_workflow_request",id,{requestType,workDate});
   return json({ok:true,id,status:"pending",requestType},201);
  }
  if(parts[0]==="workflow-requests"&&parts.length===3&&parts[2]==="cancel"&&method==="POST"){
   if(user.role!=="employee"||!user.employee_id)throw new ApiError(403,"Only the requesting employee can cancel a request.");
   const id=parts[1],now=new Date().toISOString();
   const result=await db.prepare("UPDATE employee_workflow_requests SET status='cancelled',updated_at=? WHERE id=? AND employee_id=? AND branch_id=? AND status='pending'").bind(now,id,user.employee_id,branchId).run();
   if(result.meta?.changes!==1)throw new ApiError(409,"This request is no longer pending or does not belong to your account.");
   await audit(db,user,"Employee cancelled workflow request","employee_workflow_request",id);
   return json({ok:true,cancelled:true});
  }
  if(parts[0]==="workflow-requests"&&parts.length===3&&parts[2]==="review"&&method==="PATCH"){
   requireAdmin(user);
   const id=parts[1],body=await readJson<any>(req),decision=body.status==="approved"?"approved":body.status==="rejected"?"rejected":"";
   if(!decision)throw new ApiError(400,"Select approved or rejected.");
   const reviewNote=text(body.reviewNote,500),now=new Date().toISOString(),nonce=randomId();
   const request=await db.prepare("SELECT r.*,e.full_name,e.phone,e.address,e.branch_id current_branch_id,e.updated_at employee_updated_at,e.employment_type,e.shift_start_override FROM employee_workflow_requests r JOIN employees e ON e.id=r.employee_id WHERE r.id=? AND r.branch_id=? AND r.status='pending' AND e.deleted_at IS NULL").bind(id,branchId).first();
   if(!request)throw new ApiError(404,"A pending request was not found in this branch.");
   const statements:any[]=[];
   let decisionStatementIndex=0;
   if(decision==="approved"&&request.request_type==="profile_change"){
    const proposed=JSON.parse(String(request.payload_json||"{}"));
    if(request.current_branch_id!==branchId)throw new ApiError(409,"This employee has moved to another branch. The new branch administrator must handle profile changes.");
    if(request.employee_updated_at!==proposed.expectedUpdatedAt)throw new ApiError(409,"The employee profile changed after this request was submitted. Ask the employee to submit a fresh request.");
    const nextPhone=proposed.phone===null?request.phone:proposed.phone,nextAddress=proposed.address===null?request.address:proposed.address;
    statements.push(db.prepare("UPDATE employees SET phone=?,address=?,updated_at=? WHERE id=? AND branch_id=? AND updated_at=? AND EXISTS(SELECT 1 FROM employee_workflow_requests WHERE id=? AND status='pending')").bind(nextPhone,nextAddress,now,request.employee_id,branchId,proposed.expectedUpdatedAt,id));
    decisionStatementIndex=statements.length;
    statements.push(db.prepare("UPDATE employee_workflow_requests SET status='approved',review_note=?,reviewed_by=?,reviewed_at=?,review_nonce=?,updated_at=? WHERE id=? AND branch_id=? AND status='pending' AND EXISTS(SELECT 1 FROM employees WHERE id=? AND branch_id=? AND phone IS ? AND address IS ? AND updated_at=?)").bind(reviewNote,user.id,now,nonce,now,id,branchId,request.employee_id,branchId,nextPhone,nextAddress,now));
   }else if(decision==="approved"&&request.request_type==="attendance_correction"){
    const proposed=JSON.parse(String(request.payload_json||"{}")),s=await settings(db,branchId);
    const existing=await db.prepare("SELECT id,check_in_at,check_out_at,state FROM attendance_days WHERE employee_id=? AND branch_id=? AND work_date=?").bind(request.employee_id,branchId,request.work_date).first();
    if(!existing)throw new ApiError(409,"The attendance record was removed or moved. The request cannot be applied.");
    const cycleResult=await db.prepare("SELECT id,cycle_number,check_in_at,check_out_at FROM attendance_cycles WHERE employee_id=? AND branch_id=? AND work_date=? ORDER BY cycle_number").bind(request.employee_id,branchId,request.work_date).all();
    const cycles=cycleResult.results||[];
    if(!cycles.length)throw new ApiError(409,"The attendance cycle ledger is missing. The request cannot be applied until it is reconciled.");
    const firstCycle=cycles[0],lastCycle=cycles[cycles.length-1];
    const timeZone=String(s.timezone||"Asia/Kolkata");
    const nextIn=proposed.checkInTime?localDateTimeToIso(String(request.work_date),String(proposed.checkInTime),timeZone):String(existing.check_in_at);
    const nextOut=proposed.checkOutTime?localDateTimeToIso(String(request.work_date),String(proposed.checkOutTime),timeZone):(existing.check_out_at?String(existing.check_out_at):null);
    if(cycles.slice(1).some((cycle:any)=>Date.parse(nextIn)>=Date.parse(String(cycle.check_in_at))))throw new ApiError(400,"The corrected first check-in must remain earlier than every later attendance cycle.");
    if(nextOut&&Date.parse(nextOut)<=Date.parse(String(lastCycle.check_in_at)))throw new ApiError(400,"The corrected check-out time must be later than the final attendance cycle check-in.");
    const shiftStart=String(request.shift_start_override||(request.employment_type==="part_time"?s.part_time_shift_start:s.full_time_shift_start)||s.shift_start||"09:00");
    const nextState=statusForTime(new Date(nextIn),shiftStart,Number(s.late_grace_minutes||0),timeZone);
    statements.push(db.prepare("UPDATE attendance_days SET check_in_at=?,check_out_at=?,state=?,updated_at=? WHERE id=? AND employee_id=? AND branch_id=? AND EXISTS(SELECT 1 FROM employee_workflow_requests WHERE id=? AND status='pending') AND EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND check_in_at=?) AND EXISTS(SELECT 1 FROM attendance_cycles WHERE id=? AND COALESCE(check_out_at,'')=COALESCE(?,'') )").bind(nextIn,nextOut,nextState,now,existing.id,request.employee_id,branchId,id,firstCycle.id,firstCycle.check_in_at,lastCycle.id,lastCycle.check_out_at));
    statements.push(db.prepare("UPDATE attendance_cycles SET check_in_at=?,state=?,updated_at=? WHERE id=? AND check_in_at=? AND EXISTS(SELECT 1 FROM attendance_days WHERE id=? AND updated_at=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'') )").bind(nextIn,nextState,now,firstCycle.id,firstCycle.check_in_at,existing.id,now,nextIn,nextOut));
    statements.push(db.prepare("UPDATE attendance_cycles SET check_out_at=?,updated_at=? WHERE id=? AND COALESCE(check_out_at,'')=COALESCE(?,'') AND EXISTS(SELECT 1 FROM attendance_days WHERE id=? AND updated_at=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'') )").bind(nextOut,now,lastCycle.id,lastCycle.check_out_at,existing.id,now,nextIn,nextOut));
    decisionStatementIndex=statements.length;
    statements.push(db.prepare("UPDATE employee_workflow_requests SET status='approved',review_note=?,reviewed_by=?,reviewed_at=?,review_nonce=?,updated_at=? WHERE id=? AND branch_id=? AND status='pending' AND EXISTS(SELECT 1 FROM attendance_days WHERE id=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'') AND updated_at=?)").bind(reviewNote,user.id,now,nonce,now,id,branchId,existing.id,nextIn,nextOut,now));
    statements.push(db.prepare("INSERT INTO attendance_events(id,employee_id,branch_id,work_date,event_type,occurred_at,actor_user_id,metadata_json,workflow_request_id) SELECT ?,?,?,?,'correction',?,?,?,? WHERE EXISTS(SELECT 1 FROM employee_workflow_requests WHERE id=? AND status='approved' AND review_nonce=?)").bind(randomId(),request.employee_id,branchId,request.work_date,now,user.id,JSON.stringify({requestId:id,reason:request.reason,before:{checkInAt:existing.check_in_at,checkOutAt:existing.check_out_at},after:{checkInAt:nextIn,checkOutAt:nextOut}}),id,id,nonce));
   }else{
    statements.push(db.prepare("UPDATE employee_workflow_requests SET status=?,review_note=?,reviewed_by=?,reviewed_at=?,review_nonce=?,updated_at=? WHERE id=? AND branch_id=? AND status='pending'").bind(decision,reviewNote,user.id,now,nonce,now,id,branchId));
   }
   const decisionIndex=decisionStatementIndex;
   statements.push(db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?,?, 'employee_workflow_request',?,?,?,? WHERE EXISTS(SELECT 1 FROM employee_workflow_requests WHERE id=? AND status=? AND review_nonce=?)").bind(randomId(),user.id,user.full_name,"Employee workflow request "+decision,id,JSON.stringify({requestType:request.request_type,workDate:request.work_date,reason:request.reason,reviewNote}),now,branchId,id,decision,nonce));
   const results=await db.batch(statements);
   if(decisionStatementIndex>0&&results[decisionIndex]?.meta?.changes!==1)throw new ApiError(409,"The related employee or attendance record changed before approval. The request remains pending.");
   if(results[decisionIndex]?.meta?.changes!==1)throw new ApiError(409,"This request was already reviewed by another administrator.");
   return json({ok:true,status:decision,requestType:request.request_type});
  }
  if(method==="GET"&&path==="requests"){
   const q=user.role==="admin"?"SELECT r.*,e.employee_code,e.full_name,e.designation FROM absence_requests r JOIN employees e ON e.id=r.employee_id WHERE r.branch_id=? ORDER BY r.submitted_at DESC LIMIT 200":"SELECT r.*,e.employee_code,e.full_name,e.designation FROM absence_requests r JOIN employees e ON e.id=r.employee_id WHERE r.employee_id=? AND r.branch_id=? ORDER BY r.submitted_at DESC LIMIT 100";
   const wq=user.role==="admin"?"SELECT r.*,e.employee_code,e.full_name,e.designation FROM employee_workflow_requests r JOIN employees e ON e.id=r.employee_id WHERE r.branch_id=? ORDER BY r.submitted_at DESC LIMIT 200":"SELECT r.*,e.employee_code,e.full_name,e.designation FROM employee_workflow_requests r JOIN employees e ON e.id=r.employee_id WHERE r.employee_id=? AND r.branch_id=? ORDER BY r.submitted_at DESC LIMIT 100";
   const aq=user.role==="admin"?"SELECT r.*,e.employee_code,e.full_name,e.designation FROM employee_advance_requests r JOIN employees e ON e.id=r.employee_id WHERE r.branch_id=? ORDER BY r.submitted_at DESC LIMIT 200":"SELECT r.*,e.employee_code,e.full_name,e.designation FROM employee_advance_requests r JOIN employees e ON e.id=r.employee_id WHERE r.employee_id=? AND r.branch_id=? ORDER BY r.submitted_at DESC LIMIT 100";
   const [r,w,a]=await Promise.all([
    user.role==="admin"?db.prepare(q).bind(branchId).all():db.prepare(q).bind(user.employee_id,branchId).all(),
    user.role==="admin"?db.prepare(wq).bind(branchId).all():db.prepare(wq).bind(user.employee_id,branchId).all(),
    user.role==="admin"?db.prepare(aq).bind(branchId).all():db.prepare(aq).bind(user.employee_id,branchId).all()
   ]);
   return json({requests:r.results||[],workflowRequests:w.results||[],advanceRequests:a.results||[]});
  }
  if(method==="POST"&&path==="requests"){
   if(user.role!=="employee"||!user.employee_id)throw new ApiError(403,"Only employees can submit requests.");const b=await readJson<any>(req),type=b.requestType==="absence"?"absence":"leave",start=text(b.startDate,10),end=text(b.endDate,10),reason=text(b.reason,100),description=text(b.description,1000);
   if(!validDateRange(start,end)||reason.length<3)throw new ApiError(400,"Enter a valid date range of up to 31 days and a reason.");const key=text(b.evidenceKey,500)||null;
   if(key){if(!env.MEDIA)throw new ApiError(503,"Image storage is not configured.");const obj=await env.MEDIA.head(key);if(!obj||obj.customMetadata?.employeeId!==user.employee_id||obj.customMetadata?.branchId!==branchId||obj.customMetadata?.purpose!=="request-evidence")throw new ApiError(403,"Request evidence is invalid.");}
   const id=randomId(),now=new Date().toISOString();await db.prepare("INSERT INTO absence_requests(id,employee_id,branch_id,request_type,start_date,end_date,reason,description,evidence_key,status,submitted_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)").bind(id,user.employee_id,branchId,type,start,end,reason,description,key,now,now).run();
   await audit(db,user,"Absence request submitted","absence_request",id,{type,start,end});return json({ok:true,id,status:"pending"},201);
  }
  if(parts[0]==="requests"&&parts.length===3&&parts[2]==="review"&&method==="PATCH"){
   requireAdmin(user);const id=parts[1],b=await readJson<any>(req),status=b.status==="approved"?"approved":b.status==="rejected"?"rejected":"";if(!status)throw new ApiError(400,"Select approved or rejected.");
   const now=new Date().toISOString(),r=await db.prepare("UPDATE absence_requests SET status=?,review_note=?,reviewed_by=?,reviewed_at=?,updated_at=? WHERE id=? AND branch_id=? AND status='pending'").bind(status,text(b.reviewNote,500),user.id,now,now,id,branchId).run();
   if(r.meta?.changes!==1)throw new ApiError(409,"This request is no longer pending.");await audit(db,user,"Absence request "+status,"absence_request",id);return json({ok:true,status});
  }
  if(parts[0]==="employees"&&parts.length===3&&parts[2]==="documents"&&method==="GET"){
   const employeeId=parts[1];
   if(user.role!=="admin"&&user.employee_id!==employeeId)throw new ApiError(403,"You cannot view another employee's documents.");
   const rows=await db.prepare("SELECT d.id,d.original_name,d.mime_type,d.size_bytes,d.created_at,d.storage_key FROM employee_documents d JOIN employees e ON e.id=d.employee_id WHERE d.employee_id=? AND e.branch_id=? ORDER BY d.created_at DESC").bind(employeeId,branchId).all();
   return json({documents:(rows.results||[]).map((d:any)=>({...d,url:"/api/files?key="+encodeURIComponent(d.storage_key)}))});
  }
  if(method==="GET"&&path==="holidays"){requireAdmin(user);const r=await db.prepare("SELECT id,holiday_date,name,created_at FROM branch_holidays WHERE branch_id=? AND deleted_at IS NULL ORDER BY holiday_date DESC LIMIT 400").bind(branchId).all();return json({holidays:r.results||[]});}
  if(method==="POST"&&path==="holidays"){
   requireAdmin(user);const b=await readJson<any>(req),date=text(b.date,10),name=text(b.name,120);if(!validDate(date)||name.length<2)throw new ApiError(400,"Enter a valid holiday date and name.");
   const id=randomId(),now=new Date().toISOString();await db.prepare("INSERT INTO branch_holidays(id,branch_id,holiday_date,name,created_by,created_at) VALUES(?,?,?,?,?,?)").bind(id,branchId,date,name,user.id,now).run();await audit(db,user,"Holiday added","holiday",id,{date,name});return json({ok:true,id},201);
  }
  if(parts[0]==="holidays"&&parts.length===2&&method==="DELETE"){
   requireAdmin(user);const now=new Date().toISOString(),r=await db.prepare("UPDATE branch_holidays SET deleted_at=?,deleted_by=? WHERE id=? AND branch_id=? AND deleted_at IS NULL").bind(now,user.id,parts[1],branchId).run();if(r.meta?.changes!==1)throw new ApiError(404,"Active holiday was not found in this branch.");await audit(db,user,"Holiday moved to Trash","holiday",parts[1]);return json({ok:true,trashed:true});
  }
  if(method==="GET"&&path==="settings"){
   requireAdmin(user);const s=await settings(db,branchId);return json({shopName:s.shop_name,timezone:s.timezone,latitude:s.latitude,longitude:s.longitude,radiusMeters:s.radius_meters,maxAccuracyMeters:s.max_accuracy_meters,shiftStart:s.shift_start,fullTimeShiftStart:s.full_time_shift_start||s.shift_start,fullTimeShiftEnd:s.full_time_shift_end||"18:00",partTimeShiftStart:s.part_time_shift_start||s.shift_start,partTimeShiftEnd:s.part_time_shift_end||"14:00",lateGraceMinutes:s.late_grace_minutes,lateDeductionPaise:Number(s.late_deduction_paise||0),maxCheckInsPerDay:Number(s.max_check_ins_per_day||3),maxCheckOutsPerDay:Number(s.max_check_outs_per_day||3),weeklyHolidays:parseWeekly(s.weekly_holidays_json),locationConfigured:s.latitude!==null&&s.longitude!==null});
  }
  if(method==="PATCH"&&path==="settings"){
   requireAdmin(user);const b=await readJson<any>(req),s=await settings(db,branchId),name=text(b.shopName??s.shop_name,120),lat=b.latitude===null?null:b.latitude===undefined?s.latitude:Number(b.latitude),lng=b.longitude===null?null:b.longitude===undefined?s.longitude:Number(b.longitude),radius=Number(b.radiusMeters??s.radius_meters),accuracy=Number(b.maxAccuracyMeters??s.max_accuracy_meters),shift=text(b.shiftStart??s.shift_start,5),fullTimeStart=text(b.fullTimeShiftStart??s.full_time_shift_start??s.shift_start,5),fullTimeEnd=text(b.fullTimeShiftEnd??s.full_time_shift_end??"18:00",5),partTimeStart=text(b.partTimeShiftStart??s.part_time_shift_start??s.shift_start,5),partTimeEnd=text(b.partTimeShiftEnd??s.part_time_shift_end??"14:00",5),grace=Number(b.lateGraceMinutes??s.late_grace_minutes),lateDeductionPaise=Math.round(Number(b.lateDeductionPaise??s.late_deduction_paise??0)),maxCheckIns=Number(b.maxCheckInsPerDay??s.max_check_ins_per_day??3),maxCheckOuts=Number(b.maxCheckOutsPerDay??s.max_check_outs_per_day??3),weekly=b.weeklyHolidays===undefined?parseWeekly(s.weekly_holidays_json):parseWeekly(JSON.stringify(b.weeklyHolidays));
   if(name.length<2||(lat!==null&&(!Number.isFinite(lat)||lat < -90||lat>90))||(lng!==null&&(!Number.isFinite(lng)||lng < -180||lng>180))||((lat===null)!==(lng===null))||!Number.isInteger(radius)||radius<25||radius>1000||!Number.isInteger(accuracy)||accuracy<5||accuracy>200||accuracy>=radius||shift.length!==5||shift[2]!==":"||![0,1,3,4].every(index=>shift.charCodeAt(index)>=48&&shift.charCodeAt(index)<=57)||Number(shift.slice(0,2))>23||Number(shift.slice(3,5))>59||!validTimeOfDay(shift)||!validTimeOfDay(fullTimeStart)||!validTimeOfDay(fullTimeEnd)||!validTimeOfDay(partTimeStart)||!validTimeOfDay(partTimeEnd)||fullTimeEnd<=fullTimeStart||partTimeEnd<=partTimeStart||!Number.isInteger(grace)||grace<0||grace>180||!Number.isSafeInteger(lateDeductionPaise)||lateDeductionPaise<0||lateDeductionPaise>100000000||!Number.isInteger(maxCheckIns)||maxCheckIns<1||maxCheckIns>20||!Number.isInteger(maxCheckOuts)||maxCheckOuts<1||maxCheckOuts>20)throw new ApiError(400,"One or more branch settings are invalid. Check GPS limits, shift times, late deduction and attendance cycle limits (1–20).");
   await db.prepare("UPDATE branch_settings SET shop_name=?,latitude=?,longitude=?,radius_meters=?,max_accuracy_meters=?,shift_start=?,full_time_shift_start=?,full_time_shift_end=?,part_time_shift_start=?,part_time_shift_end=?,late_grace_minutes=?,late_deduction_paise=?,max_check_ins_per_day=?,max_check_outs_per_day=?,weekly_holidays_json=?,updated_at=? WHERE branch_id=?").bind(name,lat,lng,radius,accuracy,shift,fullTimeStart,fullTimeEnd,partTimeStart,partTimeEnd,grace,lateDeductionPaise,maxCheckIns,maxCheckOuts,JSON.stringify(weekly),new Date().toISOString(),branchId).run();await audit(db,user,"Branch settings updated","branch_settings",branchId,{branchId,fullTimeShiftStart:fullTimeStart,fullTimeShiftEnd:fullTimeEnd,partTimeShiftStart:partTimeStart,partTimeShiftEnd:partTimeEnd,lateDeductionPaise,maxCheckInsPerDay:maxCheckIns,maxCheckOutsPerDay:maxCheckOuts});return json({ok:true});
  }
  if(method==="GET"&&path==="reports/monthly"){
   const month=text(url.searchParams.get("month"),7);
   const startParam=text(url.searchParams.get("startDate"),10),endParam=text(url.searchParams.get("endDate"),10);
   let start="",end="",last=0;
   if(startParam||endParam){
    if(!validDate(startParam)||!validDate(endParam)||endParam<startParam||dateList(startParam,endParam).length>366)throw new ApiError(400,"Choose a valid report date range of no more than 366 days.");
    start=startParam;end=endParam;last=dateList(start,end).length;
   }else{
    if(!/^\d{4}-\d{2}$/.test(month))throw new ApiError(400,"Month must use YYYY-MM.");
    const y=Number(month.slice(0,4)),m=Number(month.slice(5,7));if(m<1||m>12)throw new ApiError(400,"Month is invalid.");
    start=month+"-01";last=new Date(Date.UTC(y,m,0)).getUTCDate();end=month+"-"+String(last).padStart(2,"0");
   }
const s=await settings(db,branchId),reportTimeZone=s?.timezone||"Asia/Kolkata",today=todayInZone(reportTimeZone),to=end>today?today:end,weekly=parseWeekly(s?.weekly_holidays_json),hol=await db.prepare("SELECT holiday_date,name FROM branch_holidays WHERE branch_id=? AND deleted_at IS NULL AND holiday_date BETWEEN ? AND ?").bind(branchId,start,end).all(),holidaySet=new Set((hol.results||[]).map((x:any)=>x.holiday_date));
   const visibleDates=to>=start?dateList(start,to):[],elapsed=visibleDates.filter(d=>d<today),working=elapsed.filter(d=>!weekly.includes(weekdayName(d))&&!holidaySet.has(d));
const es=user.role==="admin"?await db.prepare("SELECT e.id,e.branch_id,e.employee_code,e.full_name,e.email,e.phone,e.designation,e.joined_on,e.profile_image_key,e.daily_wage_paise,e.staff_category,e.staff_subcategory,e.employment_type,e.late_deduction_override_paise FROM employees e WHERE (e.branch_id=? OR EXISTS(SELECT 1 FROM employee_branch_history h WHERE h.employee_id=e.id AND (h.from_branch_id=? OR h.to_branch_id=?))) AND e.status='active' AND e.deleted_at IS NULL ORDER BY e.full_name").bind(branchId,branchId,branchId).all():await db.prepare("SELECT id,branch_id,employee_code,full_name,email,phone,designation,joined_on,profile_image_key,daily_wage_paise,staff_category,staff_subcategory,employment_type,late_deduction_override_paise FROM employees WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL").bind(user.employee_id,branchId).all();
   const reportEmployeeIds=(es.results||[]).map((e:any)=>e.id);
   const branchHistory=reportEmployeeIds.length?await db.prepare("SELECT employee_id,from_branch_id,to_branch_id,changed_at FROM employee_branch_history WHERE employee_id IN ("+reportEmployeeIds.map(()=>"?").join(",")+") ORDER BY changed_at").bind(...reportEmployeeIds).all():{results:[]};
   const [wageHistoryResult,overtimeResult,advanceResult,adjustmentResult,checkInEventsResult]=await Promise.all([
    reportEmployeeIds.length?db.prepare("SELECT employee_id,branch_id,daily_wage_paise,effective_from FROM employee_wage_history WHERE employee_id IN ("+reportEmployeeIds.map(()=>"?").join(",")+") AND effective_from<=? ORDER BY employee_id,effective_from").bind(...reportEmployeeIds,end).all():Promise.resolve({results:[]}),
    user.role==="admin"?db.prepare("SELECT employee_id,minutes,amount_paise FROM overtime_entries WHERE branch_id=? AND status='approved' AND work_date BETWEEN ? AND ?").bind(branchId,start,end).all():db.prepare("SELECT employee_id,minutes,amount_paise FROM overtime_entries WHERE branch_id=? AND employee_id=? AND status='approved' AND work_date BETWEEN ? AND ?").bind(branchId,user.employee_id,start,end).all(),
    user.role==="admin"?db.prepare("SELECT employee_id,amount_paise FROM employee_advances WHERE branch_id=? AND status='active' AND paid_on BETWEEN ? AND ?").bind(branchId,start,end).all():db.prepare("SELECT employee_id,amount_paise FROM employee_advances WHERE branch_id=? AND employee_id=? AND status='active' AND paid_on BETWEEN ? AND ?").bind(branchId,user.employee_id,start,end).all(),
    user.role==="admin"?db.prepare("SELECT employee_id,direction,amount_paise FROM payroll_adjustments WHERE branch_id=? AND adjustment_date BETWEEN ? AND ?").bind(branchId,start,end).all():db.prepare("SELECT employee_id,direction,amount_paise FROM payroll_adjustments WHERE branch_id=? AND employee_id=? AND adjustment_date BETWEEN ? AND ?").bind(branchId,user.employee_id,start,end).all(),
    reportEmployeeIds.length?db.prepare("SELECT employee_id,branch_id,work_date,metadata_json FROM attendance_events WHERE employee_id IN ("+reportEmployeeIds.map(()=>"?").join(",")+") AND event_type='check_in' AND work_date BETWEEN ? AND ? ORDER BY employee_id,work_date,occurred_at ASC").bind(...reportEmployeeIds,start,end).all():Promise.resolve({results:[]})
   ]);
   const branchHistoryByEmployee=new Map<string,any[]>();
   for(const entry of branchHistory.results||[]){const key=String(entry.employee_id);branchHistoryByEmployee.set(key,[...(branchHistoryByEmployee.get(key)||[]),entry]);}
   const wageHistoryByEmployee=new Map<string,any[]>();for(const entry of wageHistoryResult.results||[]){const key=String(entry.employee_id);wageHistoryByEmployee.set(key,[...(wageHistoryByEmployee.get(key)||[]),entry]);}
   const overtimeByEmployee=new Map<string,any[]>();for(const entry of overtimeResult.results||[]){const key=String(entry.employee_id);overtimeByEmployee.set(key,[...(overtimeByEmployee.get(key)||[]),entry]);}
   const advancesByEmployee=new Map<string,any[]>();for(const entry of advanceResult.results||[]){const key=String(entry.employee_id);advancesByEmployee.set(key,[...(advancesByEmployee.get(key)||[]),entry]);}
   const adjustmentsByEmployee=new Map<string,any[]>();for(const entry of adjustmentResult.results||[]){const key=String(entry.employee_id);adjustmentsByEmployee.set(key,[...(adjustmentsByEmployee.get(key)||[]),entry]);}
   const checkInEventsByEmployee=new Map<string,any[]>();for(const entry of checkInEventsResult.results||[]){const key=String(entry.employee_id);checkInEventsByEmployee.set(key,[...(checkInEventsByEmployee.get(key)||[]),entry]);}
const ar=user.role==="admin"?await db.prepare("SELECT employee_id,work_date,state,check_in_at,check_out_at FROM attendance_days WHERE branch_id=? AND work_date BETWEEN ? AND ?").bind(branchId,start,end).all():await db.prepare("SELECT employee_id,work_date,state,check_in_at,check_out_at FROM attendance_days WHERE employee_id=? AND branch_id=? AND work_date BETWEEN ? AND ?").bind(user.employee_id,branchId,start,end).all();
const lr=user.role==="admin"?await db.prepare("SELECT employee_id,request_type,start_date,end_date FROM absence_requests WHERE branch_id=? AND status='approved' AND end_date>=? AND start_date<=?").bind(branchId,start,end).all():await db.prepare("SELECT employee_id,request_type,start_date,end_date FROM absence_requests WHERE employee_id=? AND branch_id=? AND status='approved' AND end_date>=? AND start_date<=?").bind(user.employee_id,branchId,start,end).all();
const cycleReportResult=user.role==="admin"
 ?await db.prepare("SELECT id,employee_id,work_date,cycle_number,state,check_in_at,check_out_at FROM attendance_cycles WHERE branch_id=? AND work_date BETWEEN ? AND ? ORDER BY employee_id,work_date,cycle_number").bind(branchId,start,end).all()
 :await db.prepare("SELECT id,employee_id,work_date,cycle_number,state,check_in_at,check_out_at FROM attendance_cycles WHERE employee_id=? AND branch_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date,cycle_number").bind(user.employee_id,branchId,start,end).all();
const cycleReportByEmployeeDate=new Map<string,any[]>();
for(const cycle of cycleReportResult.results||[]){const key=String(cycle.employee_id)+"|"+String(cycle.work_date);cycleReportByEmployeeDate.set(key,[...(cycleReportByEmployeeDate.get(key)||[]),cycle]);}
   const rows=(es.results||[]).map((e:any)=>{
    const er=(ar.results||[]).filter((r:any)=>r.employee_id===e.id),employeeRequests=(lr.results||[]).filter((r:any)=>r.employee_id===e.id),employeeLeaves=employeeRequests.filter((r:any)=>r.request_type==="leave"),employeeAbsenceExplanations=employeeRequests.filter((r:any)=>r.request_type==="absence"),employeeHistory=branchHistoryByEmployee.get(String(e.id))||[],branchAttendanceDates=new Set(er.map((r:any)=>r.work_date)),attendanceByDate=new Map(er.map((r:any)=>[r.work_date,r])),employeeBranchDates=elapsed.filter(d=>d>=e.joined_on&&(branchForWorkDate(e,employeeHistory,d,reportTimeZone)===branchId||branchAttendanceDates.has(d))),pastEmployeeWorking=employeeBranchDates.filter(d=>working.includes(d)),todayAssigned=visibleDates.includes(today)&&today>=e.joined_on&&branchForWorkDate(e,employeeHistory,today,reportTimeZone)===branchId,todayScheduled=todayAssigned&&!weekly.includes(weekdayName(today))&&!holidaySet.has(today),todayRecord:any=attendanceByDate.get(today),employeeWorking=[...pastEmployeeWorking,...(todayScheduled&&todayRecord?.check_in_at?[today]:[])],present=new Set(er.filter((r:any)=>r.check_in_at&&employeeWorking.includes(r.work_date)).map((r:any)=>r.work_date)),late=new Set(er.filter((r:any)=>r.state==="late"&&present.has(r.work_date)).map((r:any)=>r.work_date)),leaves=new Set<string>(),excusedAbsences=new Set<string>();
    employeeLeaves.forEach((r:any)=>dateList(r.start_date>start?r.start_date:start,r.end_date<end?r.end_date:end).forEach(d=>{if(employeeWorking.includes(d)&&!present.has(d))leaves.add(d);}));
     employeeAbsenceExplanations.forEach((r:any)=>dateList(r.start_date>start?r.start_date:start,r.end_date<end?r.end_date:end).forEach(d=>{if(employeeWorking.includes(d)&&!present.has(d)&&!leaves.has(d))excusedAbsences.add(d);}));
    const p=present.size,l=leaves.size,excused=excusedAbsences.size,w=employeeWorking.length,dailyWagePaise=Number(e.daily_wage_paise||0);
    const employeeWageHistory=wageHistoryByEmployee.get(String(e.id))||[];
    const earnedWagesPaise=Array.from(present).reduce((total,date)=>{const workBranch=branchForWorkDate(e,employeeHistory,date,reportTimeZone),applicableRates=employeeWageHistory.filter((item:any)=>item.branch_id===workBranch&&item.effective_from<=date),applicable=applicableRates[applicableRates.length-1];return total+Number(applicable?.daily_wage_paise??dailyWagePaise);},0);
    const employeeOvertime=overtimeByEmployee.get(String(e.id))||[],overtimeMinutes=employeeOvertime.reduce((sum:number,item:any)=>sum+Number(item.minutes||0),0),overtimePaise=employeeOvertime.reduce((sum:number,item:any)=>sum+Number(item.amount_paise||0),0);
    const employeeAdvances=advancesByEmployee.get(String(e.id))||[],advancePaise=employeeAdvances.reduce((sum:number,item:any)=>sum+Number(item.amount_paise||0),0);
    const employeeAdjustments=adjustmentsByEmployee.get(String(e.id))||[],adjustmentAdditionsPaise=employeeAdjustments.filter((item:any)=>item.direction==="addition").reduce((sum:number,item:any)=>sum+Number(item.amount_paise||0),0),adjustmentDeductionsPaise=employeeAdjustments.filter((item:any)=>item.direction==="deduction").reduce((sum:number,item:any)=>sum+Number(item.amount_paise||0),0);
    const lateDeductionRatePaise=Number(e.late_deduction_override_paise??s?.late_deduction_paise??0),employeeCheckInEvents=checkInEventsByEmployee.get(String(e.id))||[],lateDeductionPaise=Array.from(late).reduce((total,date)=>{
      const event=employeeCheckInEvents.find((item:any)=>item.work_date===date&&item.branch_id===branchForWorkDate(e,employeeHistory,date,reportTimeZone));
      let capturedRate:number|null=null;
      try{const metadata=event?.metadata_json?JSON.parse(String(event.metadata_json)):null;const value=Number(metadata?.lateDeductionPaise);if(Number.isFinite(value)&&value>=0)capturedRate=Math.round(value);}catch{/* Older/invalid event metadata falls back to the current Admin setting. */}
      return total+(capturedRate??lateDeductionRatePaise);
     },0);
    const netPayPaise=earnedWagesPaise+overtimePaise+adjustmentAdditionsPaise-adjustmentDeductionsPaise-lateDeductionPaise-advancePaise;
    const days=visibleDates.map(d=>{const record:any=attendanceByDate.get(d),isWeekly=weekly.includes(weekdayName(d)),isSpecial=holidaySet.has(d),onLeave=employeeLeaves.some((r:any)=>r.start_date<=d&&r.end_date>=d),assignedToBranch=branchForWorkDate(e,employeeHistory,d,reportTimeZone)===branchId||branchAttendanceDates.has(d);let status="Absent";
     if(d<e.joined_on)status="Not employed";else if(record?.check_in_at)status=record.state==="late"?"Late":"Present";else if(!assignedToBranch)status="Not assigned to this branch";else if(isWeekly||isSpecial)status="Holiday";else if(onLeave)status="On leave";else if(employeeAbsenceExplanations.some((r:any)=>r.start_date<=d&&r.end_date>=d))status="Excused absence";else if(d===today)status="In progress";
     const dayCycles=cycleReportByEmployeeDate.get(String(e.id)+"|"+d)||[];
     const workedMinutes=dayCycles.reduce((total:number,cycle:any)=>{if(!cycle.check_out_at)return total;const minutes=(Date.parse(String(cycle.check_out_at))-Date.parse(String(cycle.check_in_at)))/60000;return Number.isFinite(minutes)&&minutes>0?total+Math.floor(minutes):total;},0);
     return {date:d,status,checkInAt:record?.check_in_at||null,checkOutAt:record?.check_out_at||null,cycles:dayCycles,cycleCount:dayCycles.length,totalWorkedMinutes:workedMinutes};
    });
    const eligibleDays=Math.max(0,w-l-excused),attendancePercentage=eligibleDays===0?null:Math.round(p/eligibleDays*100);
    const employeeCycles=cycleReportResult.results?.filter((cycle:any)=>cycle.employee_id===e.id)||[];
    const totalWorkedMinutes=days.reduce((total:number,day:any)=>total+Number(day.totalWorkedMinutes||0),0);
    return {employeeId:e.id,employeeCode:e.employee_code,employeeName:e.full_name,employeeEmail:e.email,employeePhone:e.phone,profileImageUrl:e.profile_image_key?"/api/files?key="+encodeURIComponent(e.profile_image_key):null,designation:e.designation,staffCategory:e.staff_category||"service",staffSubcategory:e.staff_subcategory||"",employmentType:e.employment_type||"full_time",joinedOn:e.joined_on,presentDays:p,lateDays:late.size,leaveDays:l,excusedAbsenceDays:excused,absentDays:Math.max(0,w-p-l-excused),holidayDays:Math.max(0,employeeBranchDates.length-w),workingDays:w,eligibleWorkingDays:eligibleDays,attendancePercentage,dailyWagePaise,earnedWagesPaise,overtimeMinutes,overtimePaise,lateDeductionRatePaise,lateDeductionPaise,advancePaise,adjustmentAdditionsPaise,adjustmentDeductionsPaise,netPayPaise,totalCycles:employeeCycles.length,totalWorkedMinutes,days};
   });
    return json({month,startDate:start,endDate:end,branchId,elapsedThrough:elapsed.length?elapsed[elapsed.length-1]:null,totalCalendarDays:last,workingDays:working.length,holidayDays:elapsed.length-working.length,totals:{earnedWagesPaise:rows.reduce((n:any,r:any)=>n+r.earnedWagesPaise,0),overtimePaise:rows.reduce((n:any,r:any)=>n+r.overtimePaise,0),lateDeductionPaise:rows.reduce((n:any,r:any)=>n+r.lateDeductionPaise,0),advancePaise:rows.reduce((n:any,r:any)=>n+r.advancePaise,0),netPayPaise:rows.reduce((n:any,r:any)=>n+r.netPayPaise,0)},reports:rows});
  }

    if(method==="POST"&&path==="payroll/advance-requests"){
   if(user.role!=="employee"||!user.employee_id)throw new ApiError(403,"Only employees can request a salary advance.");
   const b=await readJson<any>(req),amountPaise=amountToPaise(b.amount),neededBy=text(b.neededBy,10),reason=text(b.reason,500);
   if(reason.trim().length<12)throw new ApiError(400,"Explain why the advance is needed in at least 12 characters.");
   if(!validDate(neededBy))throw new ApiError(400,"Choose a valid date when the advance is needed.");
   const today=todayInZone((await settings(db,branchId)).timezone||"Asia/Kolkata");
   const days=(Date.parse(neededBy+"T00:00:00Z")-Date.parse(today+"T00:00:00Z"))/86400000;
   if(!Number.isInteger(days)||days<0||days>30)throw new ApiError(400,"Choose today or a date within the next 30 days.");
   const employee=await db.prepare("SELECT id FROM employees WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL").bind(user.employee_id,branchId).first();
   if(!employee)throw new ApiError(404,"Your active employee profile was not found in this branch.");
   const id=randomId(),now=new Date().toISOString();
   await db.prepare("INSERT INTO employee_advance_requests(id,employee_id,branch_id,amount_paise,needed_by,reason,status,submitted_at,updated_at) VALUES(?,?,?,?,?,?,'pending',?,?)").bind(id,user.employee_id,branchId,amountPaise,neededBy,reason,now,now).run();
   await audit(db,user,"Employee salary advance requested","employee_advance_request",id,{amountPaise,neededBy});
   return json({ok:true,id,status:"pending",amountPaise,neededBy},201);
  }
  if(parts[0]==="payroll"&&parts[1]==="advance-requests"&&parts.length===4&&parts[3]==="cancel"&&method==="POST"){
   if(user.role!=="employee"||!user.employee_id)throw new ApiError(403,"Only the requesting employee can cancel an advance request.");
   const id=parts[2],now=new Date().toISOString();
   const result=await db.prepare("UPDATE employee_advance_requests SET status='cancelled',updated_at=? WHERE id=? AND employee_id=? AND branch_id=? AND status='pending'").bind(now,id,user.employee_id,branchId).run();
   if(result.meta?.changes!==1)throw new ApiError(409,"This advance request is no longer pending or does not belong to your account.");
   await audit(db,user,"Employee cancelled salary advance request","employee_advance_request",id);
   return json({ok:true,cancelled:true});
  }
  if(parts[0]==="payroll"&&parts[1]==="advance-requests"&&parts.length===4&&parts[3]==="review"&&method==="PATCH"){
   requireAdmin(user);
   const id=parts[2],body=await readJson<any>(req),decision=body.status==="approved"?"approved":body.status==="rejected"?"rejected":"";
   if(!decision)throw new ApiError(400,"Select approved or rejected.");
   const reviewNote=text(body.reviewNote,500),now=new Date().toISOString(),nonce=randomId();
   const request=await db.prepare("SELECT r.*,e.full_name FROM employee_advance_requests r JOIN employees e ON e.id=r.employee_id WHERE r.id=? AND r.branch_id=? AND r.status='pending' AND e.deleted_at IS NULL").bind(id,branchId).first();
   if(!request)throw new ApiError(404,"A pending salary advance request was not found in this branch.");
   if(decision==="approved"){
    const paidOn=text(body.paidOn,10);
    if(!validDate(paidOn)||paidOn>todayInZone((await settings(db,branchId)).timezone||"Asia/Kolkata"))throw new ApiError(400,"Enter the actual payment date, which cannot be in the future.");
    const advanceId=randomId(),note=("Approved request: "+String(request.reason||"")).slice(0,240);
    const results=await db.batch([
     db.prepare("INSERT INTO employee_advances(id,branch_id,employee_id,paid_on,amount_paise,note,status,created_by,created_at) SELECT ?,r.branch_id,r.employee_id,?,?,?,'active',?,? FROM employee_advance_requests r WHERE r.id=? AND r.branch_id=? AND r.status='pending' AND r.employee_id=?").bind(advanceId,paidOn,request.amount_paise,note,user.id,now,id,branchId,request.employee_id),
     db.prepare("UPDATE employee_advance_requests SET status='approved',review_note=?,reviewed_by=?,reviewed_at=?,review_nonce=?,created_advance_id=?,updated_at=? WHERE id=? AND branch_id=? AND status='pending' AND EXISTS(SELECT 1 FROM employee_advances WHERE id=? AND employee_id=? AND branch_id=?)").bind(reviewNote,user.id,now,nonce,advanceId,now,id,branchId,advanceId,request.employee_id,branchId),
     db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?, 'Employee salary advance request approved','employee_advance_request',?,?,?,? WHERE EXISTS(SELECT 1 FROM employee_advance_requests WHERE id=? AND status='approved' AND review_nonce=?)").bind(randomId(),user.id,user.full_name,id,JSON.stringify({employeeId:request.employee_id,amountPaise:Number(request.amount_paise),paidOn,advanceId,reviewNote}),now,branchId,id,nonce)
    ]);
    if(results[1]?.meta?.changes!==1)throw new ApiError(409,"This request was already reviewed or the advance could not be recorded.");
    return json({ok:true,status:decision,advanceId,amountPaise:Number(request.amount_paise),paidOn});
   }
   const results=await db.batch([
    db.prepare("UPDATE employee_advance_requests SET status='rejected',review_note=?,reviewed_by=?,reviewed_at=?,review_nonce=?,updated_at=? WHERE id=? AND branch_id=? AND status='pending'").bind(reviewNote,user.id,now,nonce,now,id,branchId),
    db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?, 'Employee salary advance request rejected','employee_advance_request',?,?,?,? WHERE EXISTS(SELECT 1 FROM employee_advance_requests WHERE id=? AND status='rejected' AND review_nonce=?)").bind(randomId(),user.id,user.full_name,id,JSON.stringify({employeeId:request.employee_id,amountPaise:Number(request.amount_paise),reviewNote}),now,branchId,id,nonce)
   ]);
   if(results[0]?.meta?.changes!==1)throw new ApiError(409,"This request was already reviewed by another administrator.");
   return json({ok:true,status:decision});
  }
  if(method==="POST"&&path==="payroll/overtime"){
   requireAdmin(user);
   const b=await readJson<any>(req),employeeId=text(b.employeeId,80),workDate=text(b.workDate,10),minutes=Number(b.minutes),hourlyRate=Number(b.hourlyRate),note=text(b.note??"",240);
   if(!validDate(workDate)||!Number.isInteger(minutes)||minutes<1||minutes>720||!Number.isFinite(hourlyRate)||hourlyRate<0||hourlyRate>10000000)throw new ApiError(400,"Enter a valid overtime date, 1–720 minutes and an hourly rate.");
   const employee=await db.prepare("SELECT id,full_name FROM employees WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL").bind(employeeId,branchId).first();
   if(!employee)throw new ApiError(404,"Active employee was not found in this branch.");
   const ratePaise=Math.round(hourlyRate*100),amountPaise=Math.round(ratePaise*minutes/60),id=randomId(),now=new Date().toISOString();
   await db.prepare("INSERT INTO overtime_entries(id,branch_id,employee_id,work_date,minutes,hourly_rate_paise,amount_paise,status,note,created_by,reviewed_by,reviewed_at,created_at) VALUES(?,?,?,?,?,?,?,'approved',?,?,?,?,?)").bind(id,branchId,employeeId,workDate,minutes,ratePaise,amountPaise,note,user.id,user.id,now,now).run();
   await audit(db,user,"Overtime recorded","overtime",id,{employeeId,workDate,minutes,amountPaise});
   return json({ok:true,id,employeeId,workDate,minutes,hourlyRatePaise:ratePaise,amountPaise},201);
  }
  if(method==="POST"&&path==="payroll/advance"){
   requireAdmin(user);
   const b=await readJson<any>(req),employeeId=text(b.employeeId,80),paidOn=text(b.paidOn,10),amount=Number(b.amount),note=text(b.note??"",240);
   if(!validDate(paidOn)||!Number.isFinite(amount)||amount<=0||amount>10000000)throw new ApiError(400,"Enter a valid advance date and an amount greater than zero.");
   const employee=await db.prepare("SELECT id,full_name FROM employees WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL").bind(employeeId,branchId).first();
   if(!employee)throw new ApiError(404,"Active employee was not found in this branch.");
   const amountPaise=Math.round(amount*100),id=randomId(),now=new Date().toISOString();
   await db.prepare("INSERT INTO employee_advances(id,branch_id,employee_id,paid_on,amount_paise,note,status,created_by,created_at) VALUES(?,?,?,?,?,?,'active',?,?)").bind(id,branchId,employeeId,paidOn,amountPaise,note,user.id,now).run();
   await audit(db,user,"Employee advance recorded","employee_advance",id,{employeeId,paidOn,amountPaise});
   return json({ok:true,id,employeeId,paidOn,amountPaise},201);
  }
  if(method==="POST"&&path==="payroll/adjustment"){
   requireAdmin(user);
   const b=await readJson<any>(req),employeeId=text(b.employeeId,80),adjustmentDate=text(b.adjustmentDate,10),direction=text(b.direction,12),amount=Number(b.amount),reason=text(b.reason,240);
   if(!validDate(adjustmentDate)||!["addition","deduction"].includes(direction)||!Number.isFinite(amount)||amount<=0||amount>10000000||reason.trim().length<3)throw new ApiError(400,"Enter a valid adjustment date, direction, amount and reason.");
   const employee=await db.prepare("SELECT id FROM employees WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL").bind(employeeId,branchId).first();
   if(!employee)throw new ApiError(404,"Active employee was not found in this branch.");
   const amountPaise=Math.round(amount*100),id=randomId(),now=new Date().toISOString();
   await db.prepare("INSERT INTO payroll_adjustments(id,branch_id,employee_id,adjustment_date,direction,amount_paise,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(id,branchId,employeeId,adjustmentDate,direction,amountPaise,reason,user.id,now).run();
   await audit(db,user,"Payroll adjustment recorded","payroll_adjustment",id,{employeeId,adjustmentDate,direction,amountPaise,reason});
   return json({ok:true,id,employeeId,adjustmentDate,direction,amountPaise},201);
  }

  if(method==="GET"&&path==="admin/attendance-data/preview"){
   requireAdmin(user);
    const start=text(url.searchParams.get("startDate"),10),end=text(url.searchParams.get("endDate"),10),s=await settings(db,branchId);
   const dayCount=validateAdminAttendanceRange(start,end,s?.timezone||"Asia/Kolkata");
   const [days,events,people]=await Promise.all([
    db.prepare("SELECT COUNT(*) count FROM attendance_days WHERE branch_id=? AND work_date BETWEEN ? AND ?").bind(branchId,start,end).first(),
    db.prepare("SELECT COUNT(*) count FROM attendance_events WHERE branch_id=? AND work_date BETWEEN ? AND ?").bind(branchId,start,end).first(),
    db.prepare("SELECT COUNT(DISTINCT employee_id) count FROM attendance_days WHERE branch_id=? AND work_date BETWEEN ? AND ?").bind(branchId,start,end).first()
   ]);
   return json({startDate:start,endDate:end,calendarDays:dayCount,attendanceDays:Number(days?.count||0),attendanceEvents:Number(events?.count||0),employeesAffected:Number(people?.count||0),currentDate:todayInZone(s?.timezone||"Asia/Kolkata")});
  }
  if(method==="GET"&&path==="admin/attendance-data/history"){
   requireAdmin(user);
    const r=await db.prepare("SELECT id,actor_name,start_date,end_date,attendance_days_deleted,attendance_events_deleted,reason,deleted_at FROM attendance_data_deletion_logs WHERE branch_id=? ORDER BY deleted_at DESC LIMIT 50").bind(branchId).all();
   return json({deletions:r.results||[]});
  }
  if(method==="DELETE"&&path==="admin/attendance-data"){
   requireAdmin(user);
    const b=await readJson<any>(req),start=text(b.startDate,10),end=text(b.endDate,10),reason=text(b.reason,500),confirmation=text(b.confirmation,40),s=await settings(db,branchId);
   validateAdminAttendanceRange(start,end,s?.timezone||"Asia/Kolkata");
   if(reason.length<12)throw new ApiError(400,"Enter a reason of at least 12 characters for the audit record.");
   if(confirmation!=="DELETE ATTENDANCE")throw new ApiError(400,"Type DELETE ATTENDANCE exactly to confirm.");
   const id=randomId(),now=new Date().toISOString();
   await db.batch([
     db.prepare("INSERT INTO attendance_data_deletion_logs(id,actor_user_id,actor_name,start_date,end_date,attendance_days_deleted,attendance_events_deleted,attendance_cycles_deleted,reason,deleted_at,branch_id) VALUES(?,?,?,?,?,(SELECT COUNT(*) FROM attendance_days WHERE branch_id=? AND work_date BETWEEN ? AND ?),(SELECT COUNT(*) FROM attendance_events WHERE branch_id=? AND work_date BETWEEN ? AND ?),(SELECT COUNT(*) FROM attendance_cycles WHERE branch_id=? AND work_date BETWEEN ? AND ?),?,?,?)").bind(id,user.id,user.full_name,start,end,branchId,start,end,branchId,start,end,branchId,start,end,reason,now,branchId),
     db.prepare("DELETE FROM attendance_cycles WHERE branch_id=? AND work_date BETWEEN ? AND ?").bind(branchId,start,end),
     db.prepare("DELETE FROM attendance_events WHERE branch_id=? AND work_date BETWEEN ? AND ?").bind(branchId,start,end),
     db.prepare("DELETE FROM attendance_days WHERE branch_id=? AND work_date BETWEEN ? AND ?").bind(branchId,start,end),
    db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) VALUES(?,?,?,'Attendance data permanently deleted','attendance_data_deletion',?,?,?,?)").bind(randomId(),user.id,user.full_name,id,JSON.stringify({startDate:start,endDate:end,reason}),now,branchId)
   ]);
    const result=await db.prepare("SELECT attendance_days_deleted,attendance_events_deleted,attendance_cycles_deleted FROM attendance_data_deletion_logs WHERE id=? AND branch_id=?").bind(id,branchId).first();
   return json({ok:true,deletionId:id,startDate:start,endDate:end,attendanceDaysDeleted:Number(result?.attendance_days_deleted||0),attendanceEventsDeleted:Number(result?.attendance_events_deleted||0),attendanceCyclesDeleted:Number(result?.attendance_cycles_deleted||0),message:"Attendance records and cycle ledger were deleted. The deletion audit record was retained."});
  }

   if(parts[0]==="employees"&&parts.length===3&&parts[2]==="permanent"&&method==="DELETE"){
    requireAdmin(user);
    const id=parts[1],body=await readJson<any>(req),confirmation=text(body.confirmation,24),reason=text(body.reason,500),now=new Date().toISOString();
     const employee=await db.prepare("SELECT id,employee_code,profile_image_key FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL").bind(id,branchId).first();
    if(!employee)throw new ApiError(404,"Only employees already in Trash can be permanently deleted.");
    if(confirmation!==employee.employee_code)throw new ApiError(400,"Type the exact employee ID to confirm permanent deletion.");
    if(reason.length<12)throw new ApiError(400,"Enter a reason of at least 12 characters for the deletion audit.");

    const [account,documents,requests,days,events,cycles,templates,faceSamples,challenges,qrCredentials,operatorGrants]=await Promise.all([
     db.prepare("SELECT id FROM users WHERE employee_id=? LIMIT 1").bind(id).first(),
     db.prepare("SELECT storage_key FROM employee_documents WHERE employee_id=?").bind(id).all(),
     db.prepare("SELECT evidence_key FROM absence_requests WHERE employee_id=? AND evidence_key IS NOT NULL").bind(id).all(),
     db.prepare("SELECT check_in_evidence_key,check_out_evidence_key FROM attendance_days WHERE employee_id=?").bind(id).all(),
     db.prepare("SELECT evidence_key FROM attendance_events WHERE employee_id=? AND evidence_key IS NOT NULL").bind(id).all(),
     db.prepare("SELECT COUNT(*) count FROM attendance_cycles WHERE employee_id=?").bind(id).first(),
     db.prepare("SELECT COUNT(*) count FROM employee_face_templates WHERE employee_id=?").bind(id).first(),
     db.prepare("SELECT COUNT(*) count FROM employee_face_samples WHERE employee_id=?").bind(id).first(),
     db.prepare("SELECT COUNT(*) count FROM face_scan_challenges WHERE employee_id=?").bind(id).first(),
     db.prepare("SELECT COUNT(*) count FROM employee_qr_credentials WHERE employee_id=?").bind(id).first(),
     db.prepare("SELECT COUNT(*) count FROM attendance_operator_access WHERE user_id=(SELECT id FROM users WHERE employee_id=? LIMIT 1)").bind(id).first()
    ]);

    const mediaKeys=new Set<string>();
    if(employee.profile_image_key)mediaKeys.add(String(employee.profile_image_key));
    for(const row of documents.results||[])if(row.storage_key)mediaKeys.add(String(row.storage_key));
    for(const row of requests.results||[])if(row.evidence_key)mediaKeys.add(String(row.evidence_key));
    for(const row of days.results||[]){if(row.check_in_evidence_key)mediaKeys.add(String(row.check_in_evidence_key));if(row.check_out_evidence_key)mediaKeys.add(String(row.check_out_evidence_key));}
    for(const row of events.results||[])if(row.evidence_key)mediaKeys.add(String(row.evidence_key));
    if(!env.MEDIA)throw new ApiError(503,"Private file storage is unavailable. No database records were permanently deleted; retry after R2 storage is restored.");
    try{
     // Enumerate employee-scoped prefixes as well as D1 references so older
     // profile photos replaced during editing cannot remain orphaned in R2.
     for(const key of await listEmployeeMediaKeys(env.MEDIA,id))mediaKeys.add(key);
     for(const key of mediaKeys)await env.MEDIA.delete(key);
    }catch{
     throw new ApiError(503,"Private file cleanup could not be completed. The employee remains in Trash; retry permanent deletion to finish cleanup.");
    }

    const accountId=account?.id||null;
    const relatedRecordsDeleted=1+(documents.results||[]).length+(requests.results||[]).length+(days.results||[]).length+(events.results||[]).length+Number(cycles?.count||0)+Number(templates?.count||0)+Number(faceSamples?.count||0)+Number(challenges?.count||0)+Number(qrCredentials?.count||0)+Number(operatorGrants?.count||0);
    const statements=[
     db.prepare("DELETE FROM face_scan_challenges WHERE employee_id=?").bind(id),
     db.prepare("DELETE FROM employee_face_samples WHERE employee_id=?").bind(id),
     db.prepare("DELETE FROM employee_face_templates WHERE employee_id=?").bind(id),
     db.prepare("DELETE FROM employee_qr_credentials WHERE employee_id=?").bind(id),
     db.prepare("DELETE FROM employee_documents WHERE employee_id=?").bind(id),
     db.prepare("DELETE FROM absence_requests WHERE employee_id=?").bind(id),
     db.prepare("DELETE FROM attendance_cycles WHERE employee_id=?").bind(id),
     db.prepare("DELETE FROM attendance_days WHERE employee_id=?").bind(id),
     db.prepare("DELETE FROM attendance_events WHERE employee_id=?").bind(id)
    ];
    if(accountId){
     const deadEmail="removed-"+randomId()+"@invalid.local";
     const deadPassword=await hashPassword(randomId()+randomId()+randomId());
     statements.push(
      db.prepare("DELETE FROM face_scan_challenges WHERE actor_user_id=?").bind(accountId),
      db.prepare("DELETE FROM attendance_operator_access WHERE user_id=?").bind(accountId),
      db.prepare("DELETE FROM sessions WHERE user_id=?").bind(accountId),
      db.prepare("UPDATE audit_events SET actor_name='Removed account',details_json='{}' WHERE actor_user_id=?").bind(accountId),
      db.prepare("UPDATE attendance_data_deletion_logs SET actor_name='Removed account' WHERE actor_user_id=?").bind(accountId),
      db.prepare("UPDATE absence_requests SET reviewed_by=NULL,review_note=NULL WHERE reviewed_by=?").bind(accountId),
      db.prepare("UPDATE users SET employee_id=NULL,email=?,full_name='Removed employee account',password_hash=?,is_active=0,must_change_password=1,updated_at=? WHERE id=?").bind(deadEmail,deadPassword,now,accountId)
     );
    }
    statements.push(
     db.prepare("UPDATE audit_events SET entity_id=NULL,details_json='{}' WHERE (entity_type='employee' OR entity_type='employee_face_template' OR entity_type='file' OR entity_type='employee_document') AND (entity_id=? OR details_json LIKE '%' || ? || '%')").bind(id,id),
     db.prepare("DELETE FROM employees WHERE id=? AND deleted_at IS NOT NULL").bind(id),
     db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?,'Employee permanently deleted','employee_permanent_deletion',?,?,?,? WHERE changes()=1").bind(randomId(),user.id,user.full_name,id,JSON.stringify({reason,relatedRecordsDeleted,mediaObjectsDeleted:mediaKeys.size,employeeAccountAnonymised:Boolean(accountId)}),now,branchId)
    );
    const results=await db.batch(statements);
    const employeeDelete=results[results.length-2];
    if(employeeDelete?.meta?.changes!==1)throw new ApiError(409,"The employee record changed during deletion. Refresh Trash and retry.");
    return json({ok:true,permanentlyDeleted:true,relatedRecordsDeleted,mediaObjectsDeleted:mediaKeys.size,accountAnonymised:Boolean(accountId),message:"Employee and linked operational data were permanently removed. A minimal deletion audit was retained."});
   }

   if(parts[0]==="holidays"&&parts.length===3&&parts[2]==="permanent"&&method==="DELETE"){
    requireAdmin(user);
     const id=parts[1],body=await readJson<any>(req),confirmation=text(body.confirmation,40),reason=text(body.reason,500),holiday=await db.prepare("SELECT id,holiday_date FROM branch_holidays WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL").bind(id,branchId).first();
    if(!holiday)throw new ApiError(404,"Only holidays already in Trash can be permanently deleted.");
    if(confirmation!=="DELETE HOLIDAY")throw new ApiError(400,"Type DELETE HOLIDAY exactly to confirm.");
    if(reason.length<12)throw new ApiError(400,"Enter a reason of at least 12 characters for the deletion audit.");
    const now=new Date().toISOString();
    const results=await db.batch([
     db.prepare("DELETE FROM branch_holidays WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL").bind(id,branchId),
     db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?,'Holiday permanently deleted','holiday_permanent_deletion',?,?,?,? WHERE changes()=1").bind(randomId(),user.id,user.full_name,id,JSON.stringify({holidayDate:holiday.holiday_date,reason}),now,branchId)
    ]);
    if(results[0]?.meta?.changes!==1)throw new ApiError(409,"Holiday changed while being deleted. Refresh Trash and try again.");
    return json({ok:true,permanentlyDeleted:true,message:"Holiday was permanently deleted. The deletion audit was retained."});
   }

   if(method==="GET"&&path==="trash"){
    requireAdmin(user);
    const [employees,holidays]=await Promise.all([
      db.prepare("SELECT e.id,e.employee_code,e.full_name,e.email,e.designation,e.status,e.deleted_at,(SELECT COUNT(*) FROM attendance_days a WHERE a.employee_id=e.id) attendance_days_count,(SELECT COUNT(*) FROM attendance_events v WHERE v.employee_id=e.id) attendance_events_count,(SELECT COUNT(*) FROM employee_documents d WHERE d.employee_id=e.id) document_count,(SELECT COUNT(*) FROM absence_requests r WHERE r.employee_id=e.id) request_count FROM employees e WHERE e.branch_id=? AND e.deleted_at IS NOT NULL ORDER BY e.deleted_at DESC").bind(branchId).all(),
      db.prepare("SELECT id,holiday_date,name,deleted_at FROM branch_holidays WHERE branch_id=? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC").bind(branchId).all()
    ]);
    return json({employees:employees.results||[],holidays:holidays.results||[]});
   }
   if(parts[0]==="employees"&&parts.length===3&&parts[2]==="restore"&&method==="POST"){
    requireAdmin(user);
     const id=parts[1],now=new Date().toISOString(),employee=await db.prepare("SELECT status FROM employees WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL").bind(id,branchId).first();
    if(!employee)throw new ApiError(404,"Employee was not found in Trash.");
    const active=employee.status==="active"?1:0;
    const results=await db.batch([
     db.prepare("UPDATE employees SET deleted_at=NULL,deleted_by=NULL,updated_at=? WHERE id=? AND deleted_at IS NOT NULL").bind(now,id),
     db.prepare("UPDATE users SET is_active=?,updated_at=? WHERE employee_id=? AND EXISTS(SELECT 1 FROM employees WHERE id=? AND deleted_at IS NULL)").bind(active,now,id,id)
    ]);
    if(results[0]?.meta?.changes!==1)throw new ApiError(409,"Employee changed while being restored. Refresh and try again.");
    await audit(db,user,"Employee restored from Trash","employee",id,{restoredStatus:employee.status,faceEnrollmentRequired:true});
    return json({ok:true,restored:true,status:employee.status,accountActive:Boolean(active),faceEnrollmentRequired:true});
   }
   if(parts[0]==="holidays"&&parts.length===3&&parts[2]==="restore"&&method==="POST"){
     requireAdmin(user);const id=parts[1],r=await db.prepare("UPDATE branch_holidays SET deleted_at=NULL,deleted_by=NULL WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL").bind(id,branchId).run();if(r.meta?.changes!==1)throw new ApiError(404,"Holiday was not found in Trash.");await audit(db,user,"Holiday restored from Trash","holiday",id);return json({ok:true,restored:true});
   }
  if(method==="GET"&&path==="activity/trash"){
    requireAdmin(user);const r=await db.prepare("SELECT id,actor_name,action,entity_type,entity_id,details_json,created_at,deleted_at FROM audit_events WHERE branch_id=? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 250").bind(branchId).all();return json({activity:r.results||[]});
  }
  if(parts[0]==="activity"&&parts.length===2&&method==="DELETE"){
   requireAdmin(user);const id=parts[1],now=new Date().toISOString();
    const r=await db.prepare("UPDATE audit_events SET deleted_at=?,deleted_by=? WHERE id=? AND branch_id=? AND deleted_at IS NULL").bind(now,user.id,id,branchId).run();
   if(r.meta?.changes!==1)throw new ApiError(404,"Active activity record was not found.");
   await audit(db,user,"Activity log moved to Trash","activity_log",id);
   return json({ok:true,trashed:true});
  }
  if(parts[0]==="activity"&&parts.length===3&&parts[2]==="restore"&&method==="POST"){
    requireAdmin(user);const id=parts[1],r=await db.prepare("UPDATE audit_events SET deleted_at=NULL,deleted_by=NULL WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL").bind(id,branchId).run();
   if(r.meta?.changes!==1)throw new ApiError(404,"Activity record was not found in Trash.");
   await audit(db,user,"Activity log restored from Trash","activity_log",id);
   return json({ok:true,restored:true});
  }
  if(parts[0]==="activity"&&parts.length===3&&parts[2]==="permanent"&&method==="DELETE"){
   requireAdmin(user);const id=parts[1],body=await readJson<any>(req),confirmation=text(body.confirmation,40),reason=text(body.reason,500).trim();
   if(confirmation!=="DELETE ACTIVITY")throw new ApiError(400,"Type DELETE ACTIVITY to confirm permanent removal.");
   if(reason.length<12)throw new ApiError(400,"Enter a permanent-deletion reason of at least 12 characters.");
   const now=new Date().toISOString(),deletionAuditId=randomId();
   const r=await db.batch([
     db.prepare("DELETE FROM audit_events WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL").bind(id,branchId),
     db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) SELECT ?,?,?,'Activity log permanently deleted','activity_permanent_deletion',?,?,?,? WHERE changes()=1").bind(deletionAuditId,user.id,user.full_name,id,JSON.stringify({reason}),now,branchId)
   ]);
   if(r[0]?.meta?.changes!==1)throw new ApiError(404,"Activity record was not found in Trash.");
   return json({ok:true,permanentlyDeleted:true,auditId:deletionAuditId});
  }
  if(method==="GET"&&path==="activity"){requireAdmin(user);const r=await db.prepare("SELECT id,actor_name,action,entity_type,entity_id,details_json,created_at FROM audit_events WHERE branch_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 250").bind(branchId).all();return json({activity:r.results||[]});}
  return json({error:"API route was not found."},404);
 }catch(error){return errorResponse(error);}
});
