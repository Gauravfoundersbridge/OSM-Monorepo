import { useEffect, useRef, useState } from 'react';
import { BARCODE_FORMATS, detectorCtor } from '../lib/camera';

/**
 * Camera fallback for scanning (task.md §11 Input). Uses the native BarcodeDetector; devices
 * without one keep the hardware scanner and "Type code" (ZXing needs D-07 approval).
 */
export function CameraScanner({
  onDetected,
  onClose,
}: {
  onDetected(code: string): void;
  onClose(): void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  // The latest callback, without restarting the camera when the parent re-renders.
  const detected = useRef(onDetected);
  detected.current = onDetected;

  useEffect(() => {
    const Ctor = detectorCtor();
    if (!Ctor) {
      setError('This device has no camera barcode reader. Use the scanner or type the code.');
      return;
    }
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const detector = new Ctor({ formats: BARCODE_FORMATS });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const loop = async () => {
          if (stopped || !video.current) return;
          try {
            const [hit] = await detector.detect(video.current);
            if (hit?.rawValue) {
              stopped = true;
              detected.current(hit.rawValue);
              return;
            }
          } catch {
            /* frame not ready */
          }
          timer = setTimeout(() => void loop(), 150);
        };
        void loop();
      } catch {
        setError('Camera not available. Allow camera access, or use the scanner.');
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="fl-camera" role="dialog" aria-label="Camera scanner">
      {error ? <p className="fl-error-text">{error}</p> : <video ref={video} muted playsInline />}
      <button className="fl-btn" type="button" onClick={onClose}>
        Close camera
      </button>
    </div>
  );
}
