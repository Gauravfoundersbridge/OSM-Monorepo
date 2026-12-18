import { useRef, type RefObject } from 'react';

/**
 * Courier signature on a canvas (pointer events: finger, stylus or mouse). The parent keeps
 * the canvas ref to export it as PNG (`lib/media.ts canvasToPng`).
 */
export function SignaturePad({
  canvasRef,
  onInk,
  onClear,
}: {
  canvasRef: RefObject<HTMLCanvasElement>;
  onInk(): void;
  onClear(): void;
}) {
  const drawing = useRef(false);

  const ctx = () => {
    try {
      return canvasRef.current?.getContext('2d') ?? null;
    } catch {
      return null;
    }
  };
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const sx = rect.width ? canvas.width / rect.width : 1;
    const sy = rect.height ? canvas.height / rect.height : 1;
    return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
  };

  return (
    <div className="fl-sign">
      <canvas
        ref={canvasRef}
        className="fl-sign-pad"
        width={600}
        height={220}
        aria-label="Courier signature"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const c = ctx();
          const p = point(e);
          if (c) {
            c.lineWidth = 3;
            c.lineCap = 'round';
            c.strokeStyle = '#0f172a';
            c.beginPath();
            c.moveTo(p.x, p.y);
          }
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const c = ctx();
          const p = point(e);
          if (c) {
            c.lineTo(p.x, p.y);
            c.stroke();
          }
          onInk();
        }}
        onPointerUp={() => {
          drawing.current = false;
        }}
        onPointerLeave={() => {
          drawing.current = false;
        }}
      />
      <button
        className="fl-btn small ghost"
        type="button"
        onClick={() => {
          const canvas = canvasRef.current;
          if (canvas) ctx()?.clearRect(0, 0, canvas.width, canvas.height);
          onClear();
        }}
      >
        Clear signature
      </button>
    </div>
  );
}
