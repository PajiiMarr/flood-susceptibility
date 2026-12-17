import React, { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Map,
  LayoutDashboard,
  Database,
  Cpu,
  LogOut,
  Activity,
  Users,
  ArrowRight,
  TrendingUp,
  CalendarDays,
  Layers,
  Trophy,
  ChevronDown,
  Loader2,
  FileSpreadsheet,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import {
  newWorkbook,
  createSheet,
  addTitle,
  addHeaderRow,
  styleRow,
  downloadWorkbook,
  COUNT_FORMAT,
  DECIMAL_FORMAT,
} from "@/lib/excelReport";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  SidebarProvider,
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarTrigger,
} from "@/components/ui/sidebar";

const API_URL =
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://localhost:8000";
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const isHoldout = (key) => key.startsWith("holdout_");

// "jul_2024" -> "Jul 2024"; "holdout_jan_2023" -> "Holdout Jan 2023"; "overall" -> "Overall"
const eventLabel = (key) => {
  if (key === "overall") return "Overall";
  if (isHoldout(key)) return `Holdout ${eventLabel(key.slice(8))}`;
  const [m, y] = key.split("_");
  const i = MONTHS.findIndex((x) => x.toLowerCase() === m?.toLowerCase());
  return i >= 0 && y ? `${MONTHS[i]} ${y}` : key;
};

// Locate the AUC and model columns in a metrics row, whatever their exact names
const findKey = (row, test) => Object.keys(row).find((k) => test.test(k));
const aucOf = (row) => {
  const k = findKey(row, /spatial.*auc/i) || findKey(row, /auc/i);
  const v = k ? Number(row[k]) : NaN;
  return Number.isFinite(v) ? v : null;
};
const modelOf = (row) => {
  const k = findKey(row, /^model/i);
  return k ? row[k] : null;
};

// Loose matching: "m1_gwpca_svm", "GWPCA + SVM" and "m1" all resolve to the same model
const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const rowMatches = (row, id, label) => {
  const v = norm(modelOf(row));
  if (!v) return false;
  return v === norm(id) || v === norm(label) || v === norm(id.split("_")[0]);
};

const prettyKey = (k) =>
  k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const prettyVal = (v) => {
  const n = Number(v);
  if (typeof v === "number" || (v !== "" && Number.isFinite(n))) {
    return Number.isInteger(n) ? n.toLocaleString() : n.toFixed(4);
  }
  return String(v);
};

// Metric columns worth displaying for a model row
const metricEntries = (row) =>
  row
    ? Object.entries(row).filter(
        ([k, v]) =>
          !/^(category|model|event)/i.test(k) && v !== null && v !== "",
      )
    : [];

// ---------------------------------------------------------------------------
// Excel report: Summary (one row per category) + All Models (every metric)
// ---------------------------------------------------------------------------
async function exportModelReport(categories) {
  const workbook = await newWorkbook();
  const generated = new Date().toLocaleString();

  // Sheet 1: one row per category
  const summary = createSheet(
    workbook,
    "Summary",
    [30, 10, 40, 12],
    "portrait",
  );
  addTitle(
    summary,
    "Model Performance Summary",
    `Zamboanga City · Generated ${generated}`,
  );
  addHeaderRow(summary, ["Category", "Models", "Best Algorithm", "Best AUC"]);
  categories.forEach((c) => {
    const row = summary.addRow([c.name, c.models, c.best, c.aucValue ?? "N/A"]);
    styleRow(row);
    row.getCell(2).numFmt = COUNT_FORMAT;
    if (c.aucValue !== null) row.getCell(4).numFmt = DECIMAL_FORMAT;
  });

  // Sheet 2: every model in every category, with all metric columns
  const rows = categories.flatMap((c) =>
    c.ranked.map((m, i) => ({ c, m, rank: m.auc !== null ? i + 1 : "" })),
  );
  const metricKeys = [
    ...new Set(rows.flatMap((r) => metricEntries(r.m.row).map(([k]) => k))),
  ];
  const widths = [26, 30, 28, 8, ...metricKeys.map(() => 14)];
  const detail = createSheet(workbook, "All Models", widths, "landscape");
  addTitle(
    detail,
    "All Models by Category",
    `Ranked by AUC · Generated ${generated}`,
  );
  addHeaderRow(detail, [
    "Category",
    "Model",
    "Model ID",
    "Rank",
    ...metricKeys.map(prettyKey),
  ]);
  rows.forEach(({ c, m, rank }) => {
    const row = detail.addRow([
      c.name,
      m.label,
      m.id,
      rank,
      ...metricKeys.map((k) => {
        const v = m.row?.[k];
        if (v === undefined || v === null || v === "") return "";
        const n = Number(v);
        return Number.isFinite(n) ? n : String(v);
      }),
    ]);
    styleRow(row);
    metricKeys.forEach((k, i) => {
      const cell = row.getCell(i + 5);
      if (typeof cell.value === "number")
        cell.numFmt = Number.isInteger(cell.value)
          ? COUNT_FORMAT
          : DECIMAL_FORMAT;
    });
  });

  await downloadWorkbook(workbook, "model_performance_report.xlsx");
}

export default function Dashboard() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("overview");
  const [isLoading, setIsLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState(null);
  const [isUserLoading, setIsUserLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [events, setEvents] = useState([]);
  const [modelInfo, setModelInfo] = useState(null);
  const [apiOnline, setApiOnline] = useState(false);
  const [dbOnline, setDbOnline] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [selectedCat, setSelectedCat] = useState(null);
  const [expanded, setExpanded] = useState(new Set());
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Reset accordion state whenever a category opens: best model expanded, rest collapsed
  useEffect(() => {
    if (!selectedCat) return;
    const best = selectedCat.ranked.find((m) => m.auc !== null);
    setExpanded(new Set(best ? [best.id] : []));
  }, [selectedCat]);

  const toggleModel = (id) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  // Load live numbers from the FastAPI backend
  useEffect(() => {
    const load = async () => {
      try {
        const [s, e, m] = await Promise.all([
          fetch(`${API_URL}/api/status`).then((r) => r.json()),
          fetch(`${API_URL}/api/events/models`).then((r) => r.json()),
          fetch(`${API_URL}/api/models`).then((r) => r.json()),
        ]);
        setStatus(s);
        setEvents(e.events || []);
        setModelInfo(m);
        setApiOnline(s.status === "online");
      } catch {
        setApiOnline(false);
      } finally {
        setIsLoading(false);
      }
    };
    load();
  }, []);

  // Supabase connectivity check
  useEffect(() => {
    supabase
      .from("flood_events")
      .select("id", { count: "exact", head: true })
      .then(({ error }) => setDbOnline(!error));
  }, []);

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        setCurrentUser(user);
      } finally {
        setIsUserLoading(false);
      }
    };
    fetchUser();
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    navigate("/login");
  };

  const categories = useMemo(
    () =>
      events.map((ev) => {
        const metrics = ev.metrics || [];
        const labelOf = (id) => ev.model_labels?.[id] || id;

        // Every available model with its metrics row, best AUC first
        const ranked = (ev.available_models || [])
          .map((id) => {
            const label = labelOf(id);
            const row = metrics.find((r) => rowMatches(r, id, label));
            return {
              id,
              label,
              row,
              auc: row ? aucOf(row) : null,
            };
          })
          .sort((a, b) => (b.auc ?? -1) - (a.auc ?? -1));

        const top = ranked.find((r) => r.auc !== null);
        return {
          key: ev.event,
          name: eventLabel(ev.event),
          models: ev.available_models.length,
          best: top ? top.label : "—",
          auc: top ? top.auc.toFixed(4) : "—",
          aucValue: top ? top.auc : null,
          ranked,
        };
      }),
    [events],
  );

  const handleExport = async () => {
    setIsExporting(true);
    try {
      await exportModelReport(categories);
    } catch (error) {
      console.error(error);
      toast.error("Report Failed", { description: error.message });
    } finally {
      setIsExporting(false);
    }
  };

  const stats = useMemo(() => {
    const totalModels = categories.reduce((n, c) => n + c.models, 0);
    const best = categories
      .filter((c) => c.aucValue !== null)
      .sort((a, b) => b.aucValue - a.aucValue)[0];
    // Actual events only: no "overall", no holdout suites
    const actualEvents = categories.filter(
      (c) => c.key !== "overall" && !isHoldout(c.key),
    );
    const terrain = modelInfo?.flood_able_terrain;

    return [
      {
        title: "Total Models",
        value: String(totalModels),
        subtext: `${categories.length} categories`,
        icon: Cpu,
        color: "text-blue-600",
        bg: "bg-blue-100",
      },
      {
        title: "Dataset Size",
        value: (status?.dataset_rows ?? 0).toLocaleString(),
        subtext: "Rows in engineered dataset",
        icon: Database,
        color: "text-green-600",
        bg: "bg-green-100",
      },
      {
        title: "Best AUC",
        value: best ? best.auc : "—",
        subtext: best ? `${best.best} (${best.name})` : "No metrics yet",
        icon: TrendingUp,
        color: "text-amber-600",
        bg: "bg-amber-100",
      },
      {
        title: "Active Events",
        value: String(actualEvents.length),
        subtext: actualEvents.map((c) => c.name).join(", ") || "None",
        icon: Activity,
        color: "text-purple-600",
        bg: "bg-purple-100",
      },
      {
        title: "Flood-able Terrain",
        value: terrain ? `${terrain.hand_min_m}–${terrain.hand_max_m} m` : "—",
        subtext: terrain
          ? `HAND range, slope ≤ ${terrain.slope_max_deg}°`
          : "Unavailable",
        icon: Layers,
        color: "text-cyan-600",
        bg: "bg-cyan-100",
      },
    ];
  }, [categories, status, modelInfo]);

  const StatusPill = ({ ok, on, off }) => (
    <span
      className={`flex items-center gap-2 ${ok ? "text-green-400" : "text-red-400"}`}
    >
      <span className="relative flex h-2 w-2">
        {ok && (
          <span className="animate-ping absolute h-2 w-2 rounded-full bg-green-400 opacity-75"></span>
        )}
        <span
          className={`relative h-2 w-2 rounded-full ${ok ? "bg-green-500" : "bg-red-500"}`}
        ></span>
      </span>
      {ok ? on : off}
    </span>
  );

  // Modal / drawer body: every model in the selected category (collapsible)
  const categoryDetails = selectedCat ? (
    <div className="space-y-6">
      <div className="rounded-xl bg-slate-900 text-white p-5">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <Badge className="bg-blue-500/20 text-blue-300 hover:bg-blue-500/30 border-0">
            {selectedCat.key === "overall"
              ? "Overall"
              : isHoldout(selectedCat.key)
                ? "Holdout"
                : "Flood Event"}
          </Badge>
          <Badge
            variant="outline"
            className="text-green-300 border-green-500/40 bg-green-500/10"
          >
            {selectedCat.models} models
          </Badge>
        </div>
        <h3 className="text-xl font-bold leading-tight">{selectedCat.name}</h3>
        <p className="text-slate-300 text-sm mt-1">
          Best: {selectedCat.best}
          {selectedCat.aucValue !== null && ` · AUC ${selectedCat.auc}`}
        </p>
      </div>

      <div>
        <h4 className="text-sm font-semibold text-slate-900 mb-3">
          All Models
        </h4>
        <div className="flex flex-col gap-3">
          {selectedCat.ranked.map((m, i) => {
            const entries = metricEntries(m.row);
            const isBest = i === 0 && m.auc !== null;
            const isOpen = expanded.has(m.id);
            return (
              <div
                key={m.id}
                className={`rounded-lg border ${
                  isBest
                    ? "border-green-200 bg-green-50/50"
                    : "border-slate-200"
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleModel(m.id)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center justify-between gap-3 p-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isBest && (
                      <Trophy className="h-4 w-4 text-amber-500 shrink-0" />
                    )}
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {m.label}
                    </p>
                    <span className="text-[11px] font-mono text-slate-400 truncate">
                      {m.id}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-sm font-bold ${
                        m.auc !== null ? "text-green-600" : "text-slate-400"
                      }`}
                    >
                      {m.auc !== null ? m.auc.toFixed(4) : "—"}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </div>
                </button>

                {isOpen && (
                  <div className="px-3 pb-3">
                    {m.auc !== null && (
                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-green-500"
                          style={{ width: `${Math.min(100, m.auc * 100)}%` }}
                        />
                      </div>
                    )}
                    {entries.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-3">
                        {entries.map(([k, v]) => (
                          <div
                            key={k}
                            className="rounded border border-slate-100 bg-slate-50 px-2 py-1.5"
                          >
                            <p className="text-[10px] text-slate-500 truncate">
                              {prettyKey(k)}
                            </p>
                            <p className="text-xs font-semibold text-slate-800 truncate">
                              {prettyVal(v)}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        No validation metrics recorded for this model.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <SidebarProvider>
      <div className="flex h-screen w-full bg-slate-50 font-sans overflow-hidden">
        {/* SIDEBAR */}
        <Sidebar className="bg-slate-900 border-r border-slate-800 [&_[data-sidebar=sidebar]]:bg-slate-900 [&_[data-sidebar=sidebar]]:border-slate-800">
          <SidebarHeader className="h-20 border-b border-slate-800 p-0 bg-slate-900">
            <div className="flex h-full w-full items-center px-4">
              <Map className="h-8 w-8 text-blue-500 mr-3 shrink-0" />
              <span className="text-xl font-extrabold tracking-tight uppercase text-white">
                ABENIDA
              </span>
            </div>
          </SidebarHeader>

          <SidebarContent className="pt-4 bg-slate-900">
            <SidebarGroup className="bg-slate-900">
              <SidebarGroupContent className="bg-slate-900">
                <SidebarMenu className="gap-2 px-2 bg-slate-900">
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      isActive={activeTab === "overview"}
                      onClick={() => setActiveTab("overview")}
                      className={`h-11 px-4 text-sm font-medium transition-all duration-200 ${
                        activeTab === "overview"
                          ? "bg-white text-slate-900 shadow-sm hover:bg-slate-100 hover:text-slate-900"
                          : "text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      <LayoutDashboard size={18} />
                      <span>Dashboard Overview</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>

                  <SidebarMenuItem>
                    <SidebarMenuButton
                      onClick={() => navigate("/events")}
                      className="h-11 px-4 text-sm font-medium text-slate-300 transition-all duration-200 hover:bg-slate-800 hover:text-white"
                    >
                      <CalendarDays size={18} />
                      <span>Flood Events</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>

                  <SidebarMenuItem>
                    <SidebarMenuButton
                      onClick={() => navigate("/users")}
                      className="h-11 px-4 text-sm font-medium text-slate-300 transition-all duration-200 hover:bg-slate-800 hover:text-white"
                    >
                      <Users size={18} />
                      <span>Users</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>

          <SidebarFooter className="p-4 border-t border-slate-800 bg-slate-900">
            <div className="flex items-center gap-3 px-2 py-3 mb-2 rounded-lg bg-slate-800/50">
              {isUserLoading ? (
                <>
                  <Skeleton className="h-8 w-8 rounded-full bg-slate-700" />
                  <div className="flex-1 space-y-1">
                    <Skeleton className="h-4 w-24 bg-slate-700" />
                    <Skeleton className="h-3 w-32 bg-slate-700" />
                  </div>
                </>
              ) : (
                <>
                  <div className="h-8 w-8 rounded-full bg-blue-500 flex items-center justify-center text-white font-bold uppercase">
                    {currentUser?.email?.charAt(0).toUpperCase() || "A"}
                  </div>
                  <div className="flex-1 overflow-hidden">
                    <p className="text-sm font-medium text-white truncate capitalize">
                      {currentUser?.email?.split("@")[0] || "Admin User"}
                    </p>
                    <p className="text-xs text-slate-400 truncate">
                      {currentUser?.email || "admin@abenida.ph"}
                    </p>
                  </div>
                </>
              )}
            </div>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  onClick={handleLogout}
                  className="text-red-400 hover:bg-red-500/10 hover:text-red-400 h-10 px-2"
                >
                  <LogOut size={18} />
                  <span>Sign out</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>

        {/* MAIN CONTENT */}
        <main className="flex-1 overflow-y-auto relative">
          <header className="h-20 bg-white/80 backdrop-blur-md border-b border-slate-200 flex items-center justify-between px-6 sticky top-0 z-10">
            <div className="flex items-center gap-4">
              <SidebarTrigger className="text-slate-500 hover:text-slate-900" />
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  Dashboard Overview
                </h2>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Button
                onClick={handleExport}
                disabled={isExporting || isLoading || categories.length === 0}
                variant="outline"
                className="gap-2"
              >
                {isExporting ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <FileSpreadsheet size={16} />
                )}
                <span className="hidden sm:inline">Excel Report</span>
              </Button>
              <Button
                onClick={() => navigate("/")}
                className="bg-blue-600 hover:bg-blue-700 text-white gap-2 group"
              >
                Open Map{" "}
                <ArrowRight
                  size={16}
                  className="group-hover:translate-x-1 transition-transform"
                />
              </Button>
            </div>
          </header>

          <div className="p-8 space-y-8 max-w-7xl mx-auto">
            {/* Stats Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-6">
              {isLoading
                ? [1, 2, 3, 4, 5].map((i) => (
                    <Card key={i} className="border-slate-200 shadow-sm">
                      <CardContent className="p-6 flex items-center justify-between">
                        <div className="space-y-2">
                          <Skeleton className="h-4 w-24" />
                          <Skeleton className="h-8 w-16" />
                          <Skeleton className="h-3 w-32" />
                        </div>
                        <Skeleton className="h-14 w-14 rounded-full" />
                      </CardContent>
                    </Card>
                  ))
                : stats.map((stat, idx) => (
                    <Card
                      key={idx}
                      className="group border-slate-200 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 animate-fade-in-up"
                      style={{ animationDelay: `${idx * 100}ms`, opacity: 0 }}
                    >
                      <CardContent className="p-6 flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium text-slate-500 mb-1">
                            {stat.title}
                          </p>
                          <h3 className="text-3xl font-bold text-slate-900">
                            {stat.value}
                          </h3>
                          <p className="text-xs text-slate-400 mt-1">
                            {stat.subtext}
                          </p>
                        </div>
                        <div
                          className={`p-4 rounded-full ${stat.bg} transition-transform duration-300 group-hover:scale-110 group-hover:rotate-3`}
                        >
                          <stat.icon size={24} className={stat.color} />
                        </div>
                      </CardContent>
                    </Card>
                  ))}
            </div>

            {/* Table & Side Panel */}
            <div
              className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-stretch animate-fade-in-up delay-200"
              style={{ opacity: 0 }}
            >
              <Card className="lg:col-span-2 border-slate-200 shadow-sm hover:shadow-md transition-shadow">
                <CardHeader className="border-b border-slate-100 pb-4">
                  <CardTitle className="text-lg">Model Categories</CardTitle>
                  <CardDescription>
                    Spatial-block validation AUC of the{" "}
                    {categories.reduce((n, c) => n + c.models, 0) || ""}-model
                    suite per flood event. Click a row to view all models.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs text-slate-500 bg-slate-50 uppercase">
                      <tr>
                        <th className="px-6 py-4 font-medium">Category</th>
                        <th className="px-6 py-4 font-medium">Models</th>
                        <th className="px-6 py-4 font-medium">
                          Best Algorithm
                        </th>
                        <th className="px-6 py-4 font-medium">AUC</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {isLoading
                        ? [1, 2, 3, 4].map((row) => (
                            <tr key={row}>
                              <td className="px-6 py-4">
                                <Skeleton className="h-4 w-32" />
                              </td>
                              <td className="px-6 py-4">
                                <Skeleton className="h-4 w-8" />
                              </td>
                              <td className="px-6 py-4">
                                <Skeleton className="h-6 w-28 rounded-full" />
                              </td>
                              <td className="px-6 py-4">
                                <Skeleton className="h-4 w-16" />
                              </td>
                            </tr>
                          ))
                        : categories.map((cat) => (
                            <tr
                              key={cat.key}
                              onClick={() => setSelectedCat(cat)}
                              className="hover:bg-slate-50/80 transition-colors group cursor-pointer"
                            >
                              <td className="px-6 py-4 font-medium text-slate-900 group-hover:text-blue-600 transition-colors">
                                {cat.name}
                              </td>
                              <td className="px-6 py-4 text-slate-500">
                                {cat.models}
                              </td>
                              <td className="px-6 py-4">
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 transition-transform group-hover:scale-105">
                                  {cat.best}
                                </span>
                              </td>
                              <td className="px-6 py-4 font-bold text-green-600">
                                {cat.auc}
                              </td>
                            </tr>
                          ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>

              {/* System Status now fills the full column height */}
              <Card className="border-slate-200 shadow-sm bg-slate-900 text-white flex flex-col">
                <CardHeader>
                  <CardTitle className="text-lg text-white">
                    System Status
                  </CardTitle>
                  <CardDescription className="text-slate-400">
                    API and model server status
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 flex-1">
                  {isLoading ? (
                    [1, 2, 3].map((row) => (
                      <div key={row} className="flex justify-between">
                        <Skeleton className="h-4 w-24 bg-slate-700" />
                        <Skeleton className="h-4 w-16 bg-slate-700" />
                      </div>
                    ))
                  ) : (
                    <>
                      <div className="flex justify-between text-sm">
                        <span className="text-slate-300">FastAPI Backend</span>
                        <StatusPill ok={apiOnline} on="Online" off="Offline" />
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-slate-300">Supabase DB</span>
                        <StatusPill
                          ok={dbOnline}
                          on="Connected"
                          off="Unreachable"
                        />
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </main>
      </div>

      {/* Category details: drawer on mobile, modal on desktop */}
      {isMobile ? (
        <Sheet
          open={!!selectedCat}
          onOpenChange={(open) => !open && setSelectedCat(null)}
        >
          <SheetContent
            side="bottom"
            className="flex flex-col gap-0 p-0 max-h-[90dvh] rounded-t-2xl"
          >
            <div className="pt-2 pb-1 flex justify-center">
              <div className="h-1.5 w-12 rounded-full bg-muted-foreground/30" />
            </div>
            <SheetHeader className="border-b px-4 pb-3 pt-1 text-left">
              <SheetTitle>Category Models</SheetTitle>
              <SheetDescription>
                All models and validation metrics for this category.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto p-4">{categoryDetails}</div>
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog
          open={!!selectedCat}
          onOpenChange={(open) => !open && setSelectedCat(null)}
        >
          <DialogContent className="w-[95vw] !max-w-3xl max-h-[90vh] p-6 overflow-y-auto">
            <DialogHeader className="mb-4">
              <DialogTitle>Category Models</DialogTitle>
              <DialogDescription>
                All models and validation metrics for this category.
              </DialogDescription>
            </DialogHeader>
            {categoryDetails}
          </DialogContent>
        </Dialog>
      )}

      <style>{`
        @keyframes fadeInUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .animate-fade-in-up { animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        .delay-200 { animation-delay: 200ms; }
      `}</style>
    </SidebarProvider>
  );
}