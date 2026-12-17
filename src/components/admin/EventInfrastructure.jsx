import React, { useEffect, useState } from "react";
import { Building2 } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { Skeleton } from "@/components/ui/skeleton";

const PAGE_SIZE = 1000;
const INFRA_TYPE = "flood_drainage";

// Event date as YYYY-MM-DD; without a day, use the last day of the month
function getCutoffDate({ year, month, day }) {
  if (!year || !month) return null;
  const d = day || new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// Supabase returns limited rows per request, so read in pages
async function fetchCompletedProjects(cutoff) {
  const rows = [];
  for (let from = 0; ; ) {
    const { data, error } = await supabase
      .from("infrastructure_projects")
      .select("id, project_name, category, completion_date")
      .eq("infra_type", INFRA_TYPE)
      .lte("completion_date", cutoff)
      .order("completion_date", { ascending: false })
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    if (data.length === 0) return rows;
    rows.push(...data);
    from += data.length;
  }
}

export default function EventInfrastructure({ event }) {
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState("");
  const cutoff = getCutoffDate(event);

  useEffect(() => {
    if (!cutoff) return;
    let cancelled = false;
    setProjects(null);
    setError("");
    fetchCompletedProjects(cutoff)
      .then((rows) => !cancelled && setProjects(rows))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [cutoff]);

  let body;
  if (!cutoff) {
    body = <p className="text-xs text-slate-500">Event has no month/year.</p>;
  } else if (error) {
    body = <p className="text-xs text-red-500">{error}</p>;
  } else if (!projects) {
    body = <Skeleton className="h-24 w-full" />;
  } else if (projects.length === 0) {
    body = (
      <p className="text-xs text-slate-500">
        No flood drainage projects completed by this date.
      </p>
    );
  } else {
    body = (
      <ul className="max-h-64 overflow-y-auto divide-y rounded-lg border border-slate-200">
        {projects.map((p) => (
          <li key={p.id} className="p-3">
            <p className="text-sm font-medium text-slate-900">
              {p.project_name}
            </p>
            <p className="text-xs text-slate-500">
              {[p.category, p.completion_date].filter(Boolean).join(" · ")}
            </p>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div>
      <h4 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
        <Building2 className="h-4 w-4" /> Completed Flood Drainage Projects
        {projects && ` (${projects.length})`}
      </h4>
      {body}
    </div>
  );
}
