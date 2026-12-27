export type AuthUser = { id:string; employee_id:string|null; email:string; full_name:string; role:"admin"|"employee"; must_change_password:number; branch_id?:string|null };
export type AppEnv = { DB?:any; MEDIA?:any; BOOTSTRAP_SECRET?:string; FACE_TEMPLATE_ENCRYPTION_KEY?:string };
export class ApiError extends Error { status:number; constructor(status:number,message:string){super(message);this.status=status;} }

/** Parameterized insert used when an Admin permanently removes a trashed activity event. */
export const ACTIVITY_DELETION_LEDGER_INSERT_SQL = `INSERT INTO activity_deletion_ledger(
 id,branch_id,target_event_id,target_action,target_entity_type,target_created_at,
 deleted_by,deleted_by_name,reason,deleted_at
)
SELECT ?,branch_id,id,action,entity_type,created_at,?,?,?,?
FROM audit_events
WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL`;
export const ACTIVE_FACE_CONFIRM_EMPLOYEE_QUERY = `SELECT id,employee_code,full_name,designation,status,joined_on,branch_id,employment_type,shift_start_override,shift_end_override,late_deduction_override_paise,staff_category,staff_subcategory
FROM employees
WHERE id=? AND branch_id=? AND status='active' AND deleted_at IS NULL`;

/** Atomically consume a one-use face challenge only while its employee and attendance state are eligible. */
export const CONSUME_FACE_ATTENDANCE_CHALLENGE_SQL = `UPDATE face_scan_challenges
SET used_at=?
WHERE id=? AND branch_id=? AND actor_user_id=? AND used_at IS NULL AND expires_at>? AND event_type=?
  AND EXISTS (
    SELECT 1 FROM employees e
    WHERE e.id=face_scan_challenges.employee_id
      AND e.branch_id=face_scan_challenges.branch_id
      AND e.status='active' AND e.deleted_at IS NULL
  )
  AND (
    (event_type='check_in' AND NOT EXISTS (
      SELECT 1 FROM attendance_days d
      WHERE d.employee_id=face_scan_challenges.employee_id
        AND d.branch_id=face_scan_challenges.branch_id AND d.work_date=?
    ))
    OR
    (event_type='check_out' AND EXISTS (
      SELECT 1 FROM attendance_days d
      WHERE d.employee_id=face_scan_challenges.employee_id
        AND d.branch_id=face_scan_challenges.branch_id AND d.work_date=?
        AND d.check_in_at IS NOT NULL AND d.check_out_at IS NULL
    ))
  )`;

export function getEnv(event:any):AppEnv {
 const env=event?.req?.runtime?.cloudflare?.env ?? event?.context?.cloudflare?.env;
 if(!env) throw new ApiError(503,"Cloudflare runtime bindings are unavailable. Check the Nitro Cloudflare configuration.");
 return env as AppEnv;
}
export function getDb(env:AppEnv){if(!env.DB) throw new ApiError(503,"D1 is not configured. Create the database, set its binding and apply migrations."); return env.DB;}
export function json(data:unknown,status=200,extra:Record<string,string>={}) {
 const headers=new Headers({"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"same-origin"});
 Object.entries(extra).forEach(([k,v])=>headers.set(k,v));
 return new Response(JSON.stringify(data),{status,headers});
}
export function errorResponse(error:unknown){
 if(error instanceof ApiError)return json({error:error.message},error.status);
 console.error("Kids World API error",error);
 const detail=error instanceof Error?error.message:String(error||"");
 if(/CPU time limit|too many subrequests|resource limit|database or disk is full|SQLITE_FULL|D1.*query limit|query limit exceeded/i.test(detail)){
  return json({
   error:"The service temporarily reached a processing or storage limit. Refresh the register before retrying, and use the manual attendance register for an urgent attendance event."
  },503,{"Retry-After":"30"});
 }
 return json({
  error:"An unexpected service error occurred. Check whether the record was saved before repeating the action; contact the administrator if the issue continues."
 },500);
}
export function assertSameOrigin(req:Request){const origin=req.headers.get("Origin");if(!origin||origin!==new URL(req.url).origin)throw new ApiError(403,"Request origin could not be verified.");}
export async function readJson<T=any>(req:Request):Promise<T>{
 const maxBytes=100000;
 const declaredLength=Number(req.headers.get("Content-Length")||0);
 if(Number.isFinite(declaredLength)&&declaredLength>maxBytes)throw new ApiError(413,"Request body is too large.");
 if(!(req.headers.get("Content-Type")||"").toLowerCase().includes("application/json"))throw new ApiError(415,"Send JSON request data.");
 if(!req.body)throw new ApiError(400,"Request body contains invalid JSON.");
 const reader=req.body.getReader(),chunks:Uint8Array[]=[];let total=0;
 try{
  while(true){
   const part=await reader.read();if(part.done)break;
   total+=part.value.byteLength;
   if(total>maxBytes){
    try{await reader.cancel();}catch{/* The size limit already decides the response. */}
    throw new ApiError(413,"Request body is too large.");
   }
   chunks.push(part.value);
  }
 }catch(error){if(error instanceof ApiError)throw error;throw new ApiError(400,"Request body could not be read.");}
 finally{try{reader.releaseLock();}catch{/* The stream may already be closed. */}}
 const bytes=new Uint8Array(total);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)) as T;}
 catch{throw new ApiError(400,"Request body contains invalid JSON.");}
}
export function text(v:unknown,max=200){return typeof v==="string"?v.trim().slice(0,max):"";}
export function validEmail(v:string){return v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);}
export function validDate(v:unknown):v is string {if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+"T00:00:00Z");return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v;}
export function todayInZone(zone="Asia/Kolkata",date=new Date()){
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);const values:Record<string,string>={};parts.forEach(p=>values[p.type]=p.value);return values.year+"-"+values.month+"-"+values.day;
}
export function dateList(start:string,end:string){const a:string[]=[];const d=new Date(start+"T12:00:00Z");const last=new Date(end+"T12:00:00Z");while(d<=last){a.push(d.toISOString().slice(0,10));d.setUTCDate(d.getUTCDate()+1);}return a;}
export function weekdayName(day:string){return new Intl.DateTimeFormat("en-US",{weekday:"long",timeZone:"UTC"}).format(new Date(day+"T12:00:00Z"));}
export function randomId(){return crypto.randomUUID();}
export async function sha256Hex(v:string){const h=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return Array.from(new Uint8Array(h)).map(x=>x.toString(16).padStart(2,"0")).join("");}
function b64(bytes:Uint8Array){let s="";bytes.forEach(x=>s+=String.fromCharCode(x));return btoa(s);}
function unb64(s:string){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
export async function insertInitialAdmin(db:any,id:string,email:string,name:string,passwordHash:string,now:string):Promise<boolean>{
 // SQLite evaluates NOT EXISTS and performs this INSERT as one write statement.
 // This is safe against concurrent first-owner bootstrap requests.
 const result=await db.prepare("INSERT INTO users(id,employee_id,email,full_name,role,password_hash,is_active,must_change_password,created_at,updated_at) SELECT ?,NULL,?,?,'admin',?,1,0,?,? WHERE NOT EXISTS(SELECT 1 FROM users WHERE role='admin')").bind(id,email,name,passwordHash,now,now).run();
 return result?.meta?.changes===1;
}
export async function hashPassword(password:string){
 if(password.length<12||password.length>128)throw new ApiError(400,"Password must contain between 12 and 128 characters.");
 const salt=crypto.getRandomValues(new Uint8Array(16));const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);const iterations=100000;
 const hash=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations},key,256);
 return "pbkdf2-sha256$"+iterations+"$"+b64(salt)+"$"+b64(new Uint8Array(hash));
}
export async function verifyPassword(password:string,encoded:string){
 const p=encoded.split("$");if(p.length!==4||p[0]!=="pbkdf2-sha256")return false;const iterations=Number(p[1]);if(!Number.isInteger(iterations)||iterations!==100000)return false;
 try{const salt=unb64(p[2]);const expected=unb64(p[3]);const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);const actual=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations},key,expected.length*8));if(actual.length!==expected.length)return false;let diff=0;for(let i=0;i<actual.length;i++)diff|=actual[i]^expected[i];return diff===0;}catch{return false;}
}
export function cookie(req:Request,name:string){const part=(req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));return part?decodeURIComponent(part.slice(name.length+1)):null;}
export async function createSession(db:any,userId:string,req:Request){
 const token=b64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");const tokenHash=await sha256Hex(token);const exp=new Date(Date.now()+7*86400000).toISOString();
 await db.prepare("INSERT INTO sessions(id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?)").bind(randomId(),userId,tokenHash,exp,new Date().toISOString()).run();
 const secure=new URL(req.url).protocol==="https:"?"; Secure":"";return "KW_SESSION="+encodeURIComponent(token)+"; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800"+secure;
}
export async function getSessionUser(db:any,req:Request):Promise<AuthUser|null>{
 const token=cookie(req,"KW_SESSION");if(!token)return null;const h=await sha256Hex(token);
 const row=await db.prepare("SELECT u.id,u.employee_id,u.email,u.full_name,u.role,u.must_change_password FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.is_active=1 LIMIT 1").bind(h,new Date().toISOString()).first();return row||null;
}
export async function requireUser(db:any,req:Request):Promise<AuthUser>{const user=await getSessionUser(db,req);if(!user)throw new ApiError(401,"Please sign in to continue.");return user;}
export function requireAdmin(user:AuthUser){if(user.role!=="admin")throw new ApiError(403,"Administrator permission is required.");}
export async function audit(db:any,user:AuthUser|null,action:string,type:string,id:string|null,details:unknown={}){await db.prepare("INSERT INTO audit_events(id,actor_user_id,actor_name,action,entity_type,entity_id,details_json,created_at,branch_id) VALUES(?,?,?,?,?,?,?,?,?)").bind(randomId(),user?.id||null,user?.full_name||"System",action,type,id,JSON.stringify(details),new Date().toISOString(),user?.branch_id||null).run();}
function dateInZone(timestamp:string,timeZone:string):string|null{
 const instant=new Date(timestamp);
 if(!Number.isFinite(instant.getTime()))return null;
 const format=(zone:string)=>{
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(instant);
  const values:Record<string,string>={};for(const part of parts)values[part.type]=part.value;
  return values.year&&values.month&&values.day?`${values.year}-${values.month}-${values.day}`:null;
 };
 try{return format(timeZone||"Asia/Kolkata");}catch{return format("Asia/Kolkata");}
}
export function branchForWorkDate(employee:{branch_id?:string|null},history:Array<{from_branch_id?:string|null;to_branch_id:string;changed_at:string}>,date:string,timeZone="Asia/Kolkata"):string|null{
 if(!history.length)return employee.branch_id?String(employee.branch_id):null;
 const initial=history.find(entry=>!entry.from_branch_id);
 let current=String(initial?.to_branch_id||history[0]?.from_branch_id||history[0]?.to_branch_id||employee.branch_id||"");
 for(const entry of history){const changedDate=dateInZone(String(entry.changed_at||""),timeZone);if(entry.from_branch_id&&changedDate&&date>=changedDate)current=String(entry.to_branch_id);}
 return current||null;
}
export function hasConfiguredWorkplaceLocation(settings:{latitude?:unknown;longitude?:unknown}|null|undefined):boolean{
 return typeof settings?.latitude==="number"&&Number.isFinite(settings.latitude)&&typeof settings?.longitude==="number"&&Number.isFinite(settings.longitude);
}
export function canViewBranchAttendanceRoster(
 role:"admin"|"employee",
 explicitlyRequested:boolean,
 hasActiveBranchOperatorGrant:boolean,
):boolean{
 return role==="admin"||(role==="employee"&&explicitlyRequested&&hasActiveBranchOperatorGrant);
}

export function canAccessEmployeeFile(
 role:"admin"|"employee",
 requestingEmployeeId:string|null|undefined,
 targetEmployeeId:string|null|undefined,
 targetBranchId:string|null|undefined,
 activeBranchId:string,
 branchOperatorProfileAccess=false,
 purpose="",
):boolean{
 if(!targetEmployeeId||!targetBranchId||!activeBranchId||targetBranchId!==activeBranchId)return false;
 return role==="admin"||Boolean(requestingEmployeeId&&requestingEmployeeId===targetEmployeeId)
  ||(role==="employee"&&branchOperatorProfileAccess&&purpose==="profile");
}
export function haversineMeters(a:number,b:number,c:number,d:number){const r=(x:number)=>x*Math.PI/180;const dl=r(c-a),dn=r(d-b);const z=Math.sin(dl/2)**2+Math.cos(r(a))*Math.cos(r(c))*Math.sin(dn/2)**2;return 6371000*2*Math.atan2(Math.sqrt(z),Math.sqrt(1-z));}
export type GeofenceDecision={allowed:true}|{allowed:false;reason:"poor_accuracy"|"outside"|"uncertain"|"invalid"};
export function evaluateGeofence(distance:number,accuracy:number,radius:number,maxAccuracy:number):GeofenceDecision {
 if(![distance,accuracy,radius,maxAccuracy].every(Number.isFinite)||distance<0||accuracy<1||radius<=0||maxAccuracy<1||maxAccuracy>=radius)return {allowed:false,reason:"invalid"};
 if(accuracy>maxAccuracy)return {allowed:false,reason:"poor_accuracy"};
 if(distance-accuracy>radius)return {allowed:false,reason:"outside"};
 if(distance+accuracy>radius)return {allowed:false,reason:"uncertain"};
 return {allowed:true};
}
export function localMinutes(date:Date,zone="Asia/Kolkata"){const p=new Intl.DateTimeFormat("en-GB",{timeZone:zone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date);const v:Record<string,string>={};p.forEach(x=>v[x.type]=x.value);return Number(v.hour)*60+Number(v.minute);}
export function statusForTime(date:Date,start:string,grace:number,zone:string){const parts=start.split(":").map(Number);if(parts.length!==2||!Number.isInteger(parts[0])||!Number.isInteger(parts[1])||parts[0]<0||parts[0]>23||parts[1]<0||parts[1]>59)return "present";const startMinutes=parts[0]*60+parts[1];return localMinutes(date,zone)>startMinutes+Math.max(0,Number(grace)||0)?"late":"present";}
export function parseWeekly(v:string|null|undefined){try{const p=JSON.parse(v||'["Sunday"]');const allowed=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];return Array.isArray(p)?p.filter(x=>allowed.includes(x)):["Sunday"];}catch{return ["Sunday"];}}
export function validDateRange(a:string,b:string){if(!validDate(a)||!validDate(b)||b<a)return false;const days=(Date.parse(b+"T00:00:00Z")-Date.parse(a+"T00:00:00Z"))/86400000;return Number.isInteger(days)&&days<31;}

export function validClockTime(value:unknown):value is string {
 return typeof value==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
export function amountToPaise(value: unknown, maxPaise = 1_000_000_000): number {
 if(typeof value!=="string"&&typeof value!=="number")throw new ApiError(400,"Enter an amount with at most two decimal places.");
 const raw=String(value).trim();
 if(!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(raw))throw new ApiError(400,"Enter a valid positive rupee amount with at most two decimal places.");
 const [rupees,fraction=""]=raw.split(".");
 const paise=Number(rupees)*100+Number((fraction+"00").slice(0,2));
 if(!Number.isSafeInteger(paise)||paise<1||paise>maxPaise)throw new ApiError(400,"Amount must be greater than zero and within the allowed limit.");
 return paise;
}

export function localDateTimeToIso(date:string,time:string,timeZone="Asia/Kolkata"):string {
 if(!validDate(date)||!validClockTime(time))throw new ApiError(400,"Enter a valid work date and 24-hour time.");
 const [year,month,day]=date.split("-").map(Number),[hour,minute]=time.split(":").map(Number);
 const target=Date.UTC(year,month-1,day,hour,minute);
 const formatter=new Intl.DateTimeFormat("en-GB",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
 let candidate=target;
 for(let attempt=0;attempt<4;attempt++){
  const values:Record<string,string>={};
  for(const part of formatter.formatToParts(new Date(candidate)))values[part.type]=part.value;
  const represented=Date.UTC(Number(values.year),Number(values.month)-1,Number(values.day),Number(values.hour),Number(values.minute),Number(values.second));
  const delta=target-represented;
  candidate+=delta;
  if(delta===0){
   const check:Record<string,string>={};
   for(const part of formatter.formatToParts(new Date(candidate)))check[part.type]=part.value;
   if(Number(check.year)===year&&Number(check.month)===month&&Number(check.day)===day&&Number(check.hour)===hour&&Number(check.minute)===minute)return new Date(candidate).toISOString();
  }
 }
 throw new ApiError(400,"That local time does not exist in the selected business timezone.");
}


/** Count non-working days only across the dates this employee belonged to the selected branch. */
export function countBranchHolidaysForEmployee(assignedDates: readonly string[], branchWorkingDates: readonly string[]): number {
 const working = new Set(branchWorkingDates);
 return assignedDates.filter((date) => !working.has(date)).length;
}

/** Add/clear corrected checkout without inventing GPS evidence. A newly added checkout is marked manual. */
export const ADMIN_ATTENDANCE_CORRECTION_UPDATE_SQL = `UPDATE attendance_days
SET check_in_at=?,state=?,check_out_at=?,
 check_out_latitude=CASE WHEN ? IS NULL THEN NULL ELSE check_out_latitude END,
 check_out_longitude=CASE WHEN ? IS NULL THEN NULL ELSE check_out_longitude END,
 check_out_accuracy=CASE WHEN ? IS NULL THEN NULL ELSE check_out_accuracy END,
 check_out_distance_meters=CASE WHEN ? IS NULL THEN NULL ELSE check_out_distance_meters END,
 check_out_evidence_key=CASE WHEN ? IS NULL THEN NULL ELSE check_out_evidence_key END,
 check_out_method=CASE WHEN ? IS NULL THEN NULL WHEN check_out_at IS NULL THEN 'manual' ELSE check_out_method END,
 check_out_manual_reason=CASE WHEN ? IS NULL THEN NULL WHEN check_out_at IS NULL THEN ? ELSE check_out_manual_reason END,
 updated_at=?
WHERE id=? AND branch_id=? AND check_in_at=? AND COALESCE(check_out_at,'')=COALESCE(?,'')`;

export const APPROVED_REQUEST_ATTENDANCE_CORRECTION_UPDATE_SQL = `UPDATE attendance_days
SET check_in_at=?,check_out_at=?,state=?,
 check_out_latitude=CASE WHEN ? IS NULL THEN NULL ELSE check_out_latitude END,
 check_out_longitude=CASE WHEN ? IS NULL THEN NULL ELSE check_out_longitude END,
 check_out_accuracy=CASE WHEN ? IS NULL THEN NULL ELSE check_out_accuracy END,
 check_out_distance_meters=CASE WHEN ? IS NULL THEN NULL ELSE check_out_distance_meters END,
 check_out_evidence_key=CASE WHEN ? IS NULL THEN NULL ELSE check_out_evidence_key END,
 check_out_method=CASE WHEN ? IS NULL THEN NULL WHEN check_out_at IS NULL THEN 'manual' ELSE check_out_method END,
 check_out_manual_reason=CASE WHEN ? IS NULL THEN NULL WHEN check_out_at IS NULL THEN ? ELSE check_out_manual_reason END,
 updated_at=?
WHERE id=? AND employee_id=? AND branch_id=?
 AND EXISTS(SELECT 1 FROM employee_workflow_requests WHERE id=? AND status='pending')`;
