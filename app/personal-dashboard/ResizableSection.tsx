"use client";

import { useId, useRef, useState, type ReactNode } from "react";

const minimumHeight = 92;

export function ResizableSection({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const content = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const [height, setHeight] = useState<number>();

  function resize(next: number) {
    const maximumHeight = Math.max(minimumHeight, Math.min(760, window.innerHeight - 112));
    setHeight(Math.max(minimumHeight, Math.min(next, maximumHeight)));
  }

  return (
    <div className="resizable-section">
      <div
        ref={content}
        id={id}
        className="resizable-section-content"
        style={height === undefined ? undefined : { height, maxHeight: "max(92px, calc(100dvh - 112px))" }}
      >
        {children}
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-controls={id}
        aria-label={`Resize ${label}`}
        className="resizable-section-grip"
        tabIndex={0}
        title={`Drag to resize ${label}. Use the up and down arrows to adjust.`}
        onPointerDown={(event) => {
          if (event.button !== 0 || !content.current || drag.current) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          drag.current = { y: event.clientY, height: content.current.offsetHeight };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId) && drag.current) {
            resize(drag.current.height + event.clientY - drag.current.y);
          }
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={(event) => {
          if (!content.current) return;
          if (event.key === "Home") {
            event.preventDefault();
            setHeight(undefined);
          } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            resize(content.current.offsetHeight + (event.key === "ArrowDown" ? 32 : -32));
          }
        }}
      />
    </div>
  );
}
