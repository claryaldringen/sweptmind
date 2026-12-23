"use client";

import { useState, useCallback, useEffect } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useMediaQuery } from "@/hooks/use-media-query";
import { ResizeHandle } from "@/components/layout/resize-handle";
import type { ReactNode } from "react";

// The detail panel (with its date picker and command palette) is the heaviest part of a
// task page and is not needed until a task is opened — keep it out of the page's own
// bundle. It renders nothing without `?task=`, so there is nothing to server-render.
const loadTaskDetailPanel = () =>
  import("@/components/tasks/task-detail-panel").then((m) => m.TaskDetailPanel);
const TaskDetailPanel = dynamic(loadTaskDetailPanel, { ssr: false });

/** Fetch the panel's chunk once the page is idle, so the first click does not wait for it. */
function usePreloadTaskDetailPanel() {
  useEffect(() => {
    const preload = () => void loadTaskDetailPanel().catch(() => {});
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preload, { timeout: 5000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(preload, 2000);
    return () => clearTimeout(timer);
  }, []);
}

interface ResizableTaskLayoutProps {
  children: ReactNode;
}

export function ResizableTaskLayout({ children }: ResizableTaskLayoutProps) {
  const searchParams = useSearchParams();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const taskId = searchParams.get("task");
  usePreloadTaskDetailPanel();
  const [detailWidth, setDetailWidth] = useState(() => {
    if (typeof window === "undefined") return 400;
    const saved = localStorage.getItem("sweptmind-detail-width");
    return saved ? Number(saved) : 400;
  });

  // Keep panel mounted during close animation
  const [showPanel, setShowPanel] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);

  // Mount/unmount the panel DOM — setState is intentional here to
  // keep the DOM mounted during the 300ms close animation.
  useEffect(() => {
    if (taskId) {
      setShowPanel(true); // eslint-disable-line react-hooks/set-state-in-effect
    } else {
      setPanelOpen(false);
      const timer = setTimeout(() => setShowPanel(false), 300);
      return () => clearTimeout(timer);
    }
  }, [taskId]);

  // After panel is mounted in DOM, trigger the open transition
  useEffect(() => {
    if (showPanel && taskId) {
      const raf = requestAnimationFrame(() => setPanelOpen(true));
      return () => cancelAnimationFrame(raf);
    }
  }, [showPanel, taskId]);

  const handleDetailResize = useCallback((w: number) => {
    setDetailWidth(w);
    localStorage.setItem("sweptmind-detail-width", String(w));
  }, []);

  if (!isDesktop) {
    return (
      <div className="relative flex flex-1">
        {children}
        {taskId && <TaskDetailPanel />}
      </div>
    );
  }

  return (
    <div className="flex flex-1 overflow-hidden">
      <div className="min-w-0 flex-1 overflow-hidden">{children}</div>
      {showPanel && (
        <>
          <ResizeHandle
            side="right"
            width={detailWidth}
            onWidthChange={handleDetailResize}
            minWidth={280}
            maxWidth={600}
          />
          <div
            className="h-full shrink-0 overflow-hidden transition-[width] duration-300 ease-in-out"
            style={{ width: panelOpen ? detailWidth : 0 }}
          >
            <div className="h-full" style={{ width: detailWidth }}>
              <TaskDetailPanel />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
