import { useCallback, useEffect, useRef, useState } from "react";
import { useClient } from "@/app/AuthContext";
import { Banner, Button, Modal } from "./ui";
import { errorMessage } from "@/app/useAsync";
import { newIdempotencyKey } from "@/lib/trustedOps";
import type { PunchDirection, PunchPosition, PunchReceipt } from "@/lib/data/dto";

type Phase = "explain" | "camera" | "captured" | "submitting" | "error";

interface Props {
  shiftId: string;
  direction: PunchDirection;
  requireSelfie: boolean;
  recordLocation: boolean;
  onDone: (receipt: PunchReceipt) => void;
  onCancel: () => void;
}

/** Get a fresh position, resolving to null on denial/timeout/staleness (R7). */
function getPosition(): Promise<PunchPosition | null> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    const timer = setTimeout(() => resolve(null), 5000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer);
        const ageMs = Date.now() - pos.timestamp;
        if (ageMs > 60_000) return resolve(null); // older than 60s
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          captureTime: new Date(pos.timestamp).toISOString(),
        });
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
    );
  });
}

export function PunchFlow({ shiftId, direction, requireSelfie, recordLocation, onDone, onCancel }: Props) {
  const { client, ctx } = useClient();
  const [phase, setPhase] = useState<Phase>(requireSelfie ? "explain" : "explain");
  const [error, setError] = useState<string | null>(null);
  const [permissionHelp, setPermissionHelp] = useState(false);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  // True once the <video> is producing real frames (videoWidth > 0).
  const [videoReady, setVideoReady] = useState(false);
  // Some WebKit views (e.g. Chrome on iOS) refuse play() outside a direct user
  // gesture; in that case we ask the user to tap the preview to start it.
  const [needsTap, setNeedsTap] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const idempotencyKey = useRef<string>(newIdempotencyKey());

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const playVideo = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video
      .play()
      .then(() => setNeedsTap(false))
      .catch(() => setNeedsTap(true));
  }, []);

  // Attach the stream once the <video> element is actually mounted.
  useEffect(() => {
    if (phase !== "camera") return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    // React sets `muted` only as a property, never as an attribute; WebKit's
    // autoplay policy checks the attribute, so set both explicitly.
    video.muted = true;
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.srcObject = stream;
    playVideo();
    // If frames still haven't arrived, fall back to tap-to-start.
    const timer = setTimeout(() => {
      if (video.paused || video.videoWidth === 0) setNeedsTap(true);
    }, 1500);
    return () => clearTimeout(timer);
  }, [phase, playVideo]);

  function markReadyIfFrames() {
    const video = videoRef.current;
    if (video && video.videoWidth > 0 && !video.paused) {
      setVideoReady(true);
      setNeedsTap(false);
    }
  }

  async function startCamera() {
    setError(null);
    setPermissionHelp(false);
    setVideoReady(false);
    setNeedsTap(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      }).catch(() => navigator.mediaDevices.getUserMedia({ video: true, audio: false }));
      streamRef.current = stream;
      setPhase("camera");
    } catch {
      setPermissionHelp(true);
      setError("Camera access is blocked. Enable it in your browser settings, then retry.");
      setPhase("error");
    }
  }

  function capture() {
    const video = videoRef.current;
    if (!video) return;
    // Without frames the canvas is 0x0 and toDataURL() yields an empty
    // "data:," URL (a broken image). Ask the user to start the preview instead.
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      setVideoReady(false);
      setNeedsTap(true);
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    ctx2d.drawImage(video, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.9);
    if (!url.startsWith("data:image/")) {
      setNeedsTap(true);
      return;
    }
    setCapturedUrl(url);
    stopCamera();
    setPhase("captured");
  }

  function retake() {
    setCapturedUrl(null);
    void startCamera();
  }

  async function begin() {
    if (requireSelfie) {
      await startCamera();
    } else {
      await submit(null);
    }
  }

  async function submit(evidenceDataUrl: string | null) {
    if (!navigator.onLine) {
      setError("Couldn't save attendance. Reconnect and try again.");
      setPhase("error");
      return;
    }
    setPhase("submitting");
    setError(null);
    try {
      // Location is mandatory when recording is enabled. Obtain it before
      // capturing evidence so a denied/stale fix stops the punch early.
      let position: PunchPosition | null = null;
      let locationUnavailable = false;
      if (recordLocation) {
        position = await getPosition();
        locationUnavailable = position === null;
        if (locationUnavailable) {
          setPermissionHelp(true);
          setError("Location is required to punch. Allow location access and retry.");
          setPhase("error");
          return;
        }
      }

      let evidenceToken: string | null = null;
      if (requireSelfie && evidenceDataUrl) {
        const cap = await client.captureEvidence(ctx, {
          shiftId,
          dataUrl: evidenceDataUrl,
          mimeType: "image/jpeg",
          byteSize: Math.floor((evidenceDataUrl.length * 3) / 4),
        });
        evidenceToken = cap.evidenceToken;
      }

      const receipt = await client.createPunch(ctx, {
        shiftId,
        direction,
        evidenceToken,
        position,
        locationUnavailable,
        idempotencyKey: idempotencyKey.current,
      });
      onDone(receipt);
    } catch (err) {
      setError(errorMessage(err));
      setPhase("error");
    }
  }

  return (
    <Modal label={`Punch ${direction}`}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-bold tracking-tight text-stone-900">Punch {direction === "in" ? "in" : "out"}</h2>
        <button className="rounded-xl px-3 text-sm font-semibold text-stone-500 transition hover:bg-stone-100 hover:text-stone-800" onClick={() => { stopCamera(); onCancel(); }}>Cancel</button>
      </div>

      {phase === "explain" && (
        <div className="space-y-4">
          <p className="text-sm text-stone-600">
            We’ll record a server timestamp
            {requireSelfie ? ", a selfie" : ""}
            {recordLocation ? ", and your current location" : ""}
            {" "}to verify this punch. Only your café admin can view the photo
            {recordLocation ? " and location" : ""}, via an expiring link.
          </p>
          {recordLocation ? (
            <Banner tone="info">Location access is required to punch.</Banner>
          ) : (
            <Banner tone="info">Location off. No coordinates will be stored.</Banner>
          )}
          <Button variant="brand" className="w-full" onClick={begin}>
            {requireSelfie ? "Allow camera & continue" : "Confirm punch"}
          </Button>
        </div>
      )}

      {phase === "camera" && (
        <div className="space-y-4">
          <div className="relative">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedData={markReadyIfFrames}
              onPlaying={markReadyIfFrames}
              onTimeUpdate={markReadyIfFrames}
              onClick={playVideo}
              className="max-h-[55dvh] min-h-[200px] w-full rounded-2xl bg-stone-950 object-cover shadow-inner ring-1 ring-stone-900/10"
            />
            {needsTap && !videoReady && (
              <button
                type="button"
                onClick={playVideo}
                className="absolute inset-0 flex items-center justify-center rounded-2xl bg-stone-950/60 text-sm font-semibold text-white backdrop-blur-sm"
              >
                Tap to start camera
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => { stopCamera(); setPhase("explain"); }}>Back</Button>
            <Button variant="brand" className="flex-1" onClick={capture} disabled={!videoReady}>Capture</Button>
          </div>
        </div>
      )}

      {phase === "captured" && capturedUrl && (
        <div className="space-y-4">
          <img src={capturedUrl} alt="Selfie preview" className="max-h-[55dvh] w-full rounded-2xl object-cover shadow-card ring-1 ring-stone-900/10" />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={retake}>Retake</Button>
            <Button variant="brand" className="flex-1" onClick={() => submit(capturedUrl)}>Confirm & submit</Button>
          </div>
        </div>
      )}

      {phase === "submitting" && (
        <div className="flex items-center justify-center gap-2.5 p-6 text-sm font-medium text-stone-500">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600" />
          Saving...
        </div>
      )}

      {phase === "error" && (
        <div className="space-y-4">
          <Banner tone="error">{error}</Banner>
          {permissionHelp && (
            <p className="text-xs text-stone-500">
              If you cannot use the camera on this device, contact your admin to record this punch.
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => { stopCamera(); onCancel(); }}>Close</Button>
            <Button
              className="flex-1"
              onClick={() => (capturedUrl ? submit(capturedUrl) : requireSelfie ? startCamera() : submit(null))}
            >
              Retry
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
