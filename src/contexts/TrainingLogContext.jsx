// src/contexts/TrainingLogContext.jsx
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import { useLocation } from "react-router-dom";
import { Terminal, X, GripHorizontal, Loader2 } from "lucide-react";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

const STORAGE_KEY = "abenida_training_session_v1";

const TrainingLogContext = createContext(null);

export function useTrainingLog() {
  const ctx = useContext(TrainingLogContext);
  if (!ctx)
    throw new Error("useTrainingLog must be used within TrainingLogProvider");
  return ctx;
}

const isFailed = (s) => typeof s === "string" && s.startsWith("Failed");
const isFinished = (s) => s === "done" || isFailed(s);

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveSession(session) {
  try {
    if (!session) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    /* ignore quota errors */
  }
}

export function TrainingLogProvider({ children }) {
  const persisted = loadSession();

  const [retrainEventKey, setRetrainEventKey] = useState(
    persisted?.eventKey || "",
  );
  const [retrainStatus, setRetrainStatus] = useState(persisted?.status || null);
  const [retrainLogs, setRetrainLogs] = useState(persisted?.logs || []);
  const [isLogPanelOpen, setIsLogPanelOpen] = useState(
    persisted?.panelOpen ?? false,
  );
  const [logPanelHeight, setLogPanelHeight] = useState(
    persisted?.panelHeight ?? 280,
  );

  const [isDragging, setIsDragging] = useState(false);
  const dragStartYRef = useRef(0);
  const dragStartHeightRef = useRef(0);
  const logContainerRef = useRef(null);
  // Server log lines already held; the server replays from line 0 on connect
  const serverLinesRef = useRef(persisted?.serverLines ?? 0);

  const MIN_LOG_HEIGHT = 120;
  const MAX_LOG_HEIGHT = 720;

  // Persist to localStorage whenever state changes
  useEffect(() => {
    saveSession({
      eventKey: retrainEventKey,
      status: retrainStatus,
      logs: retrainLogs,
      serverLines: serverLinesRef.current,
      panelOpen: isLogPanelOpen,
      panelHeight: logPanelHeight,
    });
  }, [
    retrainEventKey,
    retrainStatus,
    retrainLogs,
    isLogPanelOpen,
    logPanelHeight,
  ]);

  // Cross-tab sync
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== STORAGE_KEY) return;
      const next = loadSession();
      if (!next) {
        serverLinesRef.current = 0;
        setRetrainEventKey("");
        setRetrainStatus(null);
        setRetrainLogs([]);
        return;
      }
      serverLinesRef.current = next.serverLines ?? 0;
      setRetrainEventKey(next.eventKey || "");
      setRetrainStatus(next.status || null);
      setRetrainLogs(next.logs || []);
      setIsLogPanelOpen(next.panelOpen ?? false);
      setLogPanelHeight(next.panelHeight ?? 280);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Start a new training session (call after successful upload)
  const startTraining = useCallback((eventKey) => {
    serverLinesRef.current = 0;
    setRetrainEventKey(eventKey);
    setRetrainStatus("queued");
    setRetrainLogs(["[System] Connecting to server for training logs..."]);
    setIsLogPanelOpen(true);
  }, []);

  // Clear the terminal (manual only; logs are kept when a run finishes)
  const clearTraining = useCallback(() => {
    serverLinesRef.current = 0;
    setRetrainEventKey("");
    setRetrainStatus(null);
    setRetrainLogs([]);
  }, []);

  // SSE listener (skipped for finished sessions restored from storage)
  useEffect(() => {
    if (!retrainEventKey || isFinished(retrainStatus)) return;

    // The server replays the full log on connect: skip lines we already hold
    const already = serverLinesRef.current;
    let received = 0;

    const eventSource = new EventSource(
      `${API_BASE_URL}/api/events/logs/${retrainEventKey}`,
    );

    eventSource.onmessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }

      if (data.log) {
        if (received++ >= already) {
          serverLinesRef.current = received;
          setRetrainLogs((prev) => [...prev, data.log]);
        }
      }
      if (data.status) {
        setRetrainStatus(data.status);
        // Terminal status: close so EventSource doesn't reconnect
        if (isFinished(data.status)) eventSource.close();
      }
    };

    // Auto-reconnects replay from line 0, so restart the skip counter
    eventSource.onopen = () => {
      received = 0;
    };

    eventSource.onerror = () => {
      // EventSource retries by itself unless it's CLOSED
      if (eventSource.readyState === EventSource.CLOSED) {
        setRetrainStatus((s) =>
          isFinished(s) ? s : "Failed: lost connection to server",
        );
      }
    };

    return () => eventSource.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retrainEventKey]);

  // Auto-scroll terminal
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [retrainLogs, logPanelHeight]);

  // Drag resize
  const handleDragStart = useCallback(
    (e) => {
      e.preventDefault();
      setIsDragging(true);
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      dragStartYRef.current = clientY;
      dragStartHeightRef.current = logPanelHeight;
    },
    [logPanelHeight],
  );

  useEffect(() => {
    if (!isDragging) return;
    const handleMove = (e) => {
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      const delta = dragStartYRef.current - clientY;
      setLogPanelHeight(
        Math.min(
          MAX_LOG_HEIGHT,
          Math.max(MIN_LOG_HEIGHT, dragStartHeightRef.current + delta),
        ),
      );
    };
    const handleEnd = () => setIsDragging(false);
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleEnd);
    window.addEventListener("touchmove", handleMove, { passive: false });
    window.addEventListener("touchend", handleEnd);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleEnd);
      window.removeEventListener("touchmove", handleMove);
      window.removeEventListener("touchend", handleEnd);
    };
  }, [isDragging]);

  useEffect(() => {
    if (isDragging) {
      document.body.style.userSelect = "none";
      document.body.style.cursor = "row-resize";
    } else {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    }
    return () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, [isDragging]);

  return (
    <TrainingLogContext.Provider
      value={{
        retrainEventKey,
        retrainStatus,
        retrainLogs,
        isLogPanelOpen,
        setIsLogPanelOpen,
        logPanelHeight,
        isDragging,
        startTraining,
        clearTraining,
        logContainerRef,
        handleDragStart,
      }}
    >
      {children}
      <TrainingLogPanel />
    </TrainingLogContext.Provider>
  );
}

/* ---------- The persistent, resizable log panel (only on /events, inside main area) ---------- */

function TrainingLogPanel() {
  const location = useLocation();
  const {
    retrainEventKey,
    retrainStatus,
    retrainLogs,
    isLogPanelOpen,
    setIsLogPanelOpen,
    logPanelHeight,
    isDragging,
    logContainerRef,
    handleDragStart,
    clearTraining,
  } = useTrainingLog();

  const [sidebarWidth, setSidebarWidth] = useState(0);

  // Measure sidebar width dynamically so the terminal only covers the main container
  useEffect(() => {
    const measure = () => {
      const sidebar = document.querySelector('[data-sidebar="sidebar"]');
      setSidebarWidth(sidebar ? sidebar.getBoundingClientRect().width : 0);
    };

    measure();

    const sidebarEl = document.querySelector('[data-sidebar="sidebar"]');
    const ro = new ResizeObserver(measure);
    if (sidebarEl) ro.observe(sidebarEl);
    window.addEventListener("resize", measure);

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Only render the terminal on the /events page
  if (location.pathname !== "/events") return null;

  const hasActiveTraining = !!retrainEventKey;
  const running = hasActiveTraining && !isFinished(retrainStatus);

  return (
    <div
      className="fixed bottom-0 right-0 z-50 flex flex-col bg-slate-900 border-t border-l border-slate-700 shadow-2xl rounded-tl-lg overflow-hidden"
      style={{
        height: isLogPanelOpen ? `${logPanelHeight}px` : "auto",
        left: `${sidebarWidth}px`,
        width: `calc(100% - ${sidebarWidth}px)`,
      }}
    >
      {isLogPanelOpen && (
        <div
          onMouseDown={handleDragStart}
          onTouchStart={handleDragStart}
          className={`h-2 w-full cursor-row-resize flex items-center justify-center shrink-0 transition-colors ${
            isDragging ? "bg-blue-500" : "bg-slate-800 hover:bg-slate-700"
          }`}
          title="Drag to resize"
        >
          <GripHorizontal className="h-3 w-3 text-slate-500" />
        </div>
      )}

      <div className="flex items-center justify-between px-4 py-2 border-b border-slate-700 shrink-0 bg-slate-900">
        <div className="flex items-center gap-2 min-w-0">
          {running ? (
            <Loader2 className="h-4 w-4 text-blue-400 shrink-0 animate-spin" />
          ) : (
            <Terminal className="h-4 w-4 text-blue-400 shrink-0" />
          )}
          <h3 className="text-xs font-semibold text-white truncate">
            {hasActiveTraining ? (
              <>
                Training Pipeline —{" "}
                <span className="text-blue-400">{retrainEventKey}</span>
              </>
            ) : (
              "Training Log"
            )}
          </h3>
          <span
            className={`ml-1 text-[10px] font-medium px-2 py-0.5 rounded-full shrink-0 max-w-[40vw] truncate ${
              retrainStatus === "done"
                ? "bg-green-500/20 text-green-400"
                : isFailed(retrainStatus)
                  ? "bg-red-500/20 text-red-400"
                  : hasActiveTraining
                    ? "bg-blue-500/20 text-blue-400"
                    : "bg-slate-500/20 text-slate-400"
            }`}
            title={retrainStatus || ""}
          >
            {hasActiveTraining ? retrainStatus || "connecting" : "idle"}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Close: clears the session (stays open after a run until clicked) */}
          {hasActiveTraining && (
            <button
              onClick={clearTraining}
              className="text-slate-400 hover:text-white transition-colors p-1 rounded hover:bg-slate-800"
              title="Close and clear"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            onClick={() => setIsLogPanelOpen((v) => !v)}
            className="text-slate-400 hover:text-white transition-colors p-1 rounded hover:bg-slate-800"
            title={isLogPanelOpen ? "Minimize log panel" : "Expand log panel"}
          >
            <Terminal className="h-4 w-4" />
          </button>
        </div>
      </div>

      {isLogPanelOpen && (
        <div
          ref={logContainerRef}
          className="flex-1 overflow-y-auto bg-black/60 p-3 font-mono text-xs text-green-400 leading-relaxed"
        >
          {!hasActiveTraining ? (
            <span className="text-slate-500 italic">
              No active training session. Upload a new event to start the
              retraining pipeline — logs will stream here.
            </span>
          ) : retrainLogs.length === 0 ? (
            <span className="text-slate-500 italic">Waiting for logs...</span>
          ) : (
            retrainLogs.map((log, i) => (
              <div key={i} className="whitespace-pre-wrap mb-0.5 break-words">
                {log}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
