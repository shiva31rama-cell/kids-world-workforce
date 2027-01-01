import { useState } from "react";
import { AlertTriangle, CheckCircle2, LocateFixed, MapPin, ShieldCheck, X } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { captureBestLocation, type LocationFix } from "@/lib/location";
import { button, outline } from "@/components/workforce/primitives";

type Props = {
  branchName: string;
  onSaved: () => void;
  onOpenSettings: () => void;
  onDismiss: () => void;
};

export function WorkplaceLocationSetup({ branchName, onSaved, onOpenSettings, onDismiss }: Props) {
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [fix, setFix] = useState<LocationFix | null>(null);
  const secureContext = typeof window !== "undefined" && window.isSecureContext;
  const supported = typeof navigator !== "undefined" && "geolocation" in navigator;

  const capture = async () => {
    setError("");
    setFix(null);
    if (!secureContext) {
      setError("GPS permission is blocked because this page is not using a secure connection. Open the app over HTTPS. An HTTP address such as http://10.0.1.2:8080 cannot access browser GPS from another device.");
      return;
    }
    if (!supported) {
      setError("This browser does not expose location services. Try a current version of Chrome or another supported browser.");
      return;
    }

    setCapturing(true);
    setProgress("Checking the branch GPS accuracy requirement…");
    try {
      const settings = await api<any>("settings");
      const requiredAccuracy = Math.max(1, Number(settings.maxAccuracyMeters) || 35);
      const location = await captureBestLocation(
        45000,
        requiredAccuracy,
        (accuracy) => setProgress("Getting a precise GPS fix… current best estimate ±" + accuracy + " m; required ±" + requiredAccuracy + " m or better."),
      );
      if (location.accuracy > requiredAccuracy) {
        throw new Error("The best GPS fix was ±" + Math.round(location.accuracy) + " m, but this branch requires ±" + requiredAccuracy + " m or better. Move outdoors and retry. The workplace pin was not changed.");
      }
      setFix(location);
      setProgress("Location captured. Review the coordinates before saving this branch's workplace pin.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The device location could not be captured.");
      setProgress("");
    } finally {
      setCapturing(false);
    }
  };

  const save = async () => {
    if (!fix) return;
    setSaving(true);
    setError("");
    try {
      // The active branch is supplied by api() through X-Branch-Id.
      // Only update the workplace coordinates; preserve all other settings.
      await api("settings", {
        method: "PATCH",
        body: jsonBody({ latitude: fix.latitude, longitude: fix.longitude }),
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The workplace pin could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-slate-950/60 p-3 sm:p-5" role="presentation">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="workplace-location-title"
        className="my-auto w-full max-w-xl rounded-3xl bg-white p-5 shadow-2xl sm:p-7"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-blue-50 text-blue-700">
              <MapPin size={21} />
            </span>
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-blue-700">First-time setup · {branchName}</p>
              <h2 id="workplace-location-title" className="mt-1 text-xl font-extrabold text-slate-900">Set up workplace GPS</h2>
              <p className="mt-1 text-sm leading-6 text-slate-500">This branch does not have a saved workplace latitude and longitude. Attendance geofencing cannot work until its pin is configured.</p>
            </div>
          </div>
          <button type="button" onClick={onDismiss} aria-label="Dismiss location setup" className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X size={19} />
          </button>
        </div>

        <div className="mt-5 rounded-2xl border border-blue-100 bg-blue-50/70 p-4">
          <div className="flex items-start gap-2">
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-blue-700" />
            <div>
              <p className="text-sm font-bold text-blue-950">Browser permission and workplace setup are different</p>
              <p className="mt-1 text-xs leading-5 text-blue-900">Allowing location access lets this device read its GPS position. Saving the captured coordinates separately sets the selected branch's geofence centre.</p>
            </div>
          </div>
        </div>

        {!secureContext && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex items-start gap-2">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-700" />
              <div>
                <p className="text-sm font-bold text-amber-950">HTTPS is required on your network address</p>
                <p className="mt-1 text-xs leading-5 text-amber-900">You are opening this app from {typeof window !== "undefined" ? window.location.origin : "an insecure address"}. Browsers block GPS on ordinary HTTP LAN IP addresses. Changing the browser permission to Allow will not fix this. Serve the app over HTTPS, then reopen it.</p>
                <p className="mt-2 text-xs leading-5 text-amber-900">HTTP localhost is treated as secure only on the same device running the server; it does not make a phone's connection to the computer secure.</p>
              </div>
            </div>
          </div>
        )}

        {secureContext && !supported && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-900">
            This browser does not provide the Geolocation API. Use a current browser with device location services enabled.
          </div>
        )}

        {progress && (
          <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-slate-600">
            <LocateFixed size={15} className="mt-0.5 shrink-0 text-blue-700" />{progress}
          </p>
        )}

        {fix && (
          <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
            <p className="flex items-center gap-2 text-sm font-bold text-emerald-900"><CheckCircle2 size={17} /> GPS location captured</p>
            <div className="mt-2 grid grid-cols-2 gap-3 text-xs">
              <div><p className="text-emerald-700">Latitude</p><p className="mt-1 font-mono font-bold text-emerald-950">{fix.latitude.toFixed(6)}</p></div>
              <div><p className="text-emerald-700">Longitude</p><p className="mt-1 font-mono font-bold text-emerald-950">{fix.longitude.toFixed(6)}</p></div>
            </div>
            <p className="mt-2 text-xs font-semibold text-emerald-800">Estimated accuracy: ±{Math.round(fix.accuracy)} m</p>
          </div>
        )}

        {error && <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-800">{error}</p>}

        <p className="mt-4 text-xs leading-5 text-slate-500">Only capture this pin while the device is physically at the selected branch. The current GPS position becomes the centre of the allowed attendance radius; it does not change the configured radius or accuracy limit.</p>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-between">
          <button type="button" className={outline} onClick={onOpenSettings}>Open settings manually</button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <button type="button" className={outline} onClick={onDismiss}>Not now</button>
            {fix
              ? <button type="button" className={button} disabled={saving} onClick={save}>{saving ? "Saving workplace pin…" : "Save this as workplace pin"}</button>
              : <button type="button" className={button} disabled={capturing || !secureContext || !supported} onClick={capture}><LocateFixed size={16} />{capturing ? "Capturing location…" : "Allow location & capture"}</button>}
          </div>
        </div>
      </section>
    </div>
  );
}
