export type AuthUser = { id:string; employee_id:string|null; email:string; full_name:string; role:"admin"|"employee"|"attendance_operator"; must_change_password:number; branch_id?:string|null; login_id?:string|null; totp_enabled?:number };
export type AppEnv = { DB?:any; MEDIA?:any; BOOTSTRAP_SECRET?:string; FACE_TEMPLATE_ENCRYPTION_KEY?:string; AUTH_TOTP_ENCRYPTION_KEY?:string };
export class ApiError extends Error { status:number; constructor(status:number,message:string){super(message);this.status=status;} }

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
export function errorResponse(error:unknown){if(error instanceof ApiError)return json({error:error.message},error.status);console.error("Kids World API error",error);return json({error:"An unexpected server error occurred."},500);}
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

const TOTP_BASE32="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function generateTotpSecret():string {
 const bytes=crypto.getRandomValues(new Uint8Array(20));
 let output="",buffer=0,bits=0;
 for(const byte of bytes){buffer=(buffer<<8)|byte;bits+=8;while(bits>=5){output+=TOTP_BASE32[(buffer>>(bits-5))&31];bits-=5;}}
 if(bits>0)output+=TOTP_BASE32[(buffer<<(5-bits))&31];
 return output;
}
function decodeBase32(value:string):Uint8Array {
 const clean=value.toUpperCase().replace(/=+$/,"").replace(/\s/g,"");
 let buffer=0,bits=0;const out:number[]=[];
 for(const char of clean){const index=TOTP_BASE32.indexOf(char);if(index<0)throw new ApiError(400,"Stored authenticator secret is invalid.");buffer=(buffer<<5)|index;bits+=5;if(bits>=8){out.push((buffer>>(bits-8))&255);bits-=8;}}
 return new Uint8Array(out);
}
function encryptionKeyBytes(value:string):Uint8Array {
 try{const bytes=unb64(value.replace(/-/g,"+").replace(/_/g,"/"));if(bytes.length!==32)throw new Error("invalid key size");return bytes;}
 catch{throw new ApiError(503,"AUTH_TOTP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");}
}
export async function encryptTotpSecret(secret:string,encryptionKey:string,userId:string):Promise<{ciphertext:string;iv:string}> {
 const key=await crypto.subtle.importKey("raw",encryptionKeyBytes(encryptionKey),"AES-GCM",false,["encrypt"]);
 const iv=crypto.getRandomValues(new Uint8Array(12)),additionalData=new TextEncoder().encode("kids-world:totp:v1:"+userId);
 const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData},key,new TextEncoder().encode(secret));
 return {ciphertext:b64(new Uint8Array(ciphertext)),iv:b64(iv)};
}
export async function decryptTotpSecret(ciphertext:string,ivValue:string,encryptionKey:string,userId:string):Promise<string> {
 const key=await crypto.subtle.importKey("raw",encryptionKeyBytes(encryptionKey),"AES-GCM",false,["decrypt"]);
 const additionalData=new TextEncoder().encode("kids-world:totp:v1:"+userId);
 try{const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(ivValue),additionalData},key,unb64(ciphertext));return new TextDecoder().decode(clear);}
 catch{throw new ApiError(503,"The authenticator secret could not be decrypted. Check AUTH_TOTP_ENCRYPTION_KEY.");}
}
async function totpAt(secret:string,epochMs:number):Promise<string>{
 const key=await crypto.subtle.importKey("raw",decodeBase32(secret),{name:"HMAC",hash:"SHA-1"},false,["sign"]);
 let counter=BigInt(Math.floor(epochMs/30000));const message=new Uint8Array(8);
 for(let i=7;i>=0;i--){message[i]=Number(counter&255n);counter>>=8n;}
 const digest=new Uint8Array(await crypto.subtle.sign("HMAC",key,message)),offset=digest[digest.length-1]&15;
 const binary=((digest[offset]&127)<<24)|(digest[offset+1]<<16)|(digest[offset+2]<<8)|digest[offset+3];
 return String(binary%1000000).padStart(6,"0");
}
export async function verifyTotpCode(secret:string,code:string,epochMs=Date.now()):Promise<boolean>{
 if(!/^\d{6}$/.test(code))return false;
 for(const drift of [-1,0,1])if(await totpAt(secret,epochMs+drift*30000)===code)return true;
 return false;
}
function b64(bytes:Uint8Array){let s="";bytes.forEach(x=>s+=String.fromCharCode(x));return btoa(s);}
function unb64(s:string){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
export async function insertInitialAdmin(db:any,id:string,email:string,name:string,passwordHash:string,now:string):Promise<boolean>{
 // SQLite evaluates NOT EXISTS and performs this INSERT as one write statement.
 // This is safe against concurrent first-owner bootstrap requests.
 const result=await db.prepare("INSERT INTO users(id,employee_id,email,full_name,role,login_id,password_hash,is_active,must_change_password,created_at,updated_at) SELECT ?,NULL,?,?,'admin','KW-ADMIN-001',?,1,0,?,? WHERE NOT EXISTS(SELECT 1 FROM users WHERE role='admin')").bind(id,email,name,passwordHash,now,now).run();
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
 const row=await db.prepare("SELECT u.id,u.employee_id,u.email,u.full_name,CASE WHEN oa.user_id IS NOT NULL THEN 'attendance_operator' ELSE u.role END role,u.must_change_password,u.login_id,u.totp_enabled FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN attendance_operator_accounts oa ON oa.user_id=u.id AND oa.revoked_at IS NULL WHERE s.token_hash=? AND s.expires_at>? AND u.is_active=1 LIMIT 1").bind(h,new Date().toISOString()).first();return row||null;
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
export function canAccessEmployeeFile(role:"admin"|"employee"|"attendance_operator",requestingEmployeeId:string|null|undefined,targetEmployeeId:string|null|undefined,targetBranchId:string|null|undefined,activeBranchId:string):boolean{
 if(!targetEmployeeId||!targetBranchId||!activeBranchId||targetBranchId!==activeBranchId)return false;
 return role==="admin"||Boolean(requestingEmployeeId&&requestingEmployeeId===targetEmployeeId);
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

export type AttendanceAction = "check_in" | "check_out" | null;

/**
 * Determine the only legal next event for an employee's business day.
 * Check-in and check-out caps are independent, but a new cycle cannot be
 * opened once the checkout cap is exhausted because it could never be closed.
 */
export function nextAttendanceAction(
  checkInCount:number,
  checkOutCount:number,
  hasOpenCycle:boolean,
  maxCheckIns:number,
  maxCheckOuts:number,
):AttendanceAction {
  const values=[checkInCount,checkOutCount,maxCheckIns,maxCheckOuts];
  if(!values.every(Number.isInteger)||checkInCount<0||checkOutCount<0||maxCheckIns<1||maxCheckOuts<1||maxCheckIns>20||maxCheckOuts>20)return null;
  if(hasOpenCycle){
    if(checkInCount!==checkOutCount+1)return null;
    return checkOutCount<maxCheckOuts?"check_out":null;
  }
  if(checkInCount!==checkOutCount)return null;
  return checkInCount<maxCheckIns&&checkOutCount<maxCheckOuts?"check_in":null;
}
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

