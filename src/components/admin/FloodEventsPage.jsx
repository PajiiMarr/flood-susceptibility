import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Map,
  LayoutDashboard,
  LogOut,
  ArrowRight,
  CalendarDays,
  CloudRain,
  Wind,
  AlertTriangle,
  ChevronRight,
  UploadCloud,
  CheckCircle2,
  FileWarning,
  Loader2,
  Users,
  Home,
  Coins,
  Zap,
  Beef,
  Wheat,
  HeartPulse,
  Building2,
  MapPin,
} from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import * as geotiff from "geotiff";
import { useTrainingLog } from "@/contexts/TrainingLogContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardFooter,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
import { toast } from "sonner";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

const EXPECTED_METADATA = {
  width: 5923,
  height: 7300,
  originX: 121.8974428826064,
  originY: 7.5137934345726016,
  pixelSizeX: 8.983152841195215e-5,
  pixelSizeY: 8.983152841195215e-5,
};

const EMPTY_METADATA = {
  eventName: "",
  eventDate: undefined,
  rainfallDetails: "",
  affectedBarangays: "",
  affectedFamilies: "",
  affectedIndividuals: "",
  casualties: "",
  infrastructureDamages: "",
  totalCostDamaged: "",
  houseDamagesDetails: "",
  livestockDamages: "",
  agriculturalDamages: "",
  powerSupplyDamages: "",
};

async function validateTiffMetadata(file) {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const tiff = await geotiff.fromArrayBuffer(arrayBuffer);
    const image = await tiff.getImage();
    const width = image.getWidth();
    const height = image.getHeight();
    const origin = image.getOrigin();
    const resolution = image.getResolution();

    if (width !== EXPECTED_METADATA.width) throw new Error(`Width mismatch.`);
    if (height !== EXPECTED_METADATA.height)
      throw new Error(`Height mismatch.`);
    if (Math.abs(origin[0] - EXPECTED_METADATA.originX) > 1e-6)
      throw new Error(`Origin X mismatch.`);
    if (Math.abs(origin[1] - EXPECTED_METADATA.originY) > 1e-6)
      throw new Error(`Origin Y mismatch.`);
    if (Math.abs(Math.abs(resolution[0]) - EXPECTED_METADATA.pixelSizeX) > 1e-8)
      throw new Error(`Pixel Size X mismatch.`);
    if (Math.abs(Math.abs(resolution[1]) - EXPECTED_METADATA.pixelSizeY) > 1e-8)
      throw new Error(`Pixel Size Y mismatch.`);

    return { valid: true, message: "Metadata verified successfully." };
  } catch (err) {
    return { valid: false, message: err.message || "Invalid TIFF format." };
  }
}

function formatEventDate(event) {
  if (event.month && event.year) {
    const opts = event.day
      ? { month: "long", day: "numeric", year: "numeric" }
      : { month: "long", year: "numeric" };
    return new Date(
      event.year,
      event.month - 1,
      event.day || 1,
    ).toLocaleDateString("en-US", opts);
  }
  return new Date(event.created_at).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

function formatNumber(val) {
  if (val === null || val === undefined || val === "") return "N/A";
  const num = Number(val);
  if (Number.isNaN(num)) return String(val);
  return num.toLocaleString();
}

function formatCurrency(val) {
  if (val === null || val === undefined || val === "") return "N/A";
  const num = Number(val);
  if (Number.isNaN(num)) return String(val);
  return `₱ ${num.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function FloodEventsPage() {
  const navigate = useNavigate();
  const { startTraining } = useTrainingLog();

  const [dbEvents, setDbEvents] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [currentUser, setCurrentUser] = useState(null);
  const [isUserLoading, setIsUserLoading] = useState(true);

  const [selectedEvent, setSelectedEvent] = useState(null);

  const [files, setFiles] = useState({
    floodMap: { file: null, status: "idle", message: "" },
    diffDb: { file: null, status: "idle", message: "" },
    ndfi: { file: null, status: "idle", message: "" },
  });

  const [metadata, setMetadata] = useState(EMPTY_METADATA);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        setCurrentUser(user);
      } catch (error) {
        console.error("Error fetching user:", error);
      } finally {
        setIsUserLoading(false);
      }
    };
    fetchUser();
  }, []);

  const fetchEvents = async () => {
    setIsLoading(true);
    const { data, error } = await supabase
      .from("flood_events")
      .select("*")
      .order("created_at", { ascending: false });
    if (!error && data) setDbEvents(data);
    setIsLoading(false);
  };

  useEffect(() => {
    fetchEvents();
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    navigate("/login");
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setMetadata((prev) => ({ ...prev, [name]: value }));
    if (successMsg) setSuccessMsg("");
  };

  const handleDateSelect = (date) => {
    setMetadata((prev) => ({ ...prev, eventDate: date }));
    if (date) setIsCalendarOpen(false);
    if (successMsg) setSuccessMsg("");
  };

  const handleFileChange = async (e, type) => {
    const file = e.target.files[0];
    if (!file) return;
    setFiles((prev) => ({
      ...prev,
      [type]: { file, status: "validating", message: "Checking metadata..." },
    }));
    const result = await validateTiffMetadata(file);
    setFiles((prev) => ({
      ...prev,
      [type]: {
        file,
        status: result.valid ? "success" : "error",
        message: result.message,
      },
    }));
    if (successMsg) setSuccessMsg("");
  };

  const isFormValid =
    metadata.eventName.trim() !== "" &&
    !!metadata.eventDate &&
    files.floodMap.status === "success" &&
    files.diffDb.status === "success" &&
    files.ndfi.status === "success";

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;

    setIsSubmitting(true);
    setSubmitError("");
    setSuccessMsg("");
    const d = metadata.eventDate;

    const formData = new FormData();
    formData.append("eventName", metadata.eventName);
    formData.append("month", String(d.getMonth() + 1));
    formData.append("day", String(d.getDate()));
    formData.append("year", String(d.getFullYear()));
    formData.append("rainfallDetails", metadata.rainfallDetails);
    formData.append("affectedBarangays", metadata.affectedBarangays);
    formData.append("affectedFamilies", metadata.affectedFamilies);
    formData.append("affectedIndividuals", metadata.affectedIndividuals);
    formData.append("casualties", metadata.casualties);
    formData.append("infrastructureDamages", metadata.infrastructureDamages);
    formData.append("totalCostDamaged", metadata.totalCostDamaged);
    formData.append("houseDamagesDetails", metadata.houseDamagesDetails);
    formData.append("livestockDamages", metadata.livestockDamages);
    formData.append("agriculturalDamages", metadata.agriculturalDamages);
    formData.append("powerSupplyDamages", metadata.powerSupplyDamages);
    formData.append("floodMap", files.floodMap.file);
    formData.append("diffDb", files.diffDb.file);
    formData.append("ndfi", files.ndfi.file);

    try {
      const response = await fetch(`${API_BASE_URL}/api/events/upload`, {
        method: "POST",
        body: formData,
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.detail || "Failed to upload event data.");

      setMetadata(EMPTY_METADATA);
      setFiles({
        floodMap: { file: null, status: "idle", message: "" },
        diffDb: { file: null, status: "idle", message: "" },
        ndfi: { file: null, status: "idle", message: "" },
      });
      setIsUploadOpen(false);
      fetchEvents();

      startTraining(data.event_key);

      toast.success("Event data uploaded successfully!", {
        description: "Model retraining has started.",
      });
    } catch (error) {
      console.error(error);
      setSubmitError(error.message);
      toast.error("Upload Failed", { description: error.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  const formContent = (
    <form onSubmit={handleSubmit} className="space-y-6 pb-8">
      <div className="space-y-4">
        <h4 className="text-sm font-semibold text-slate-900 border-b pb-2">
          General Information
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="eventName">Flood Event Name</Label>
            <Input
              id="eventName"
              name="eventName"
              placeholder="e.g., Severe Tropical Storm Paeng"
              value={metadata.eventName}
              onChange={handleInputChange}
              required
            />
          </div>
          <div className="space-y-2">
            <Label>Event Date</Label>
            <Popover open={isCalendarOpen} onOpenChange={setIsCalendarOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  className={`w-full justify-start gap-2 font-normal ${metadata.eventDate ? "" : "text-muted-foreground"}`}
                >
                  <CalendarDays className="h-4 w-4" />
                  {metadata.eventDate
                    ? metadata.eventDate.toLocaleDateString("en-US", {
                        month: "long",
                        day: "numeric",
                        year: "numeric",
                      })
                    : "Pick a date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={metadata.eventDate}
                  onSelect={handleDateSelect}
                  defaultMonth={metadata.eventDate}
                  captionLayout="dropdown"
                  startMonth={new Date(2000, 0)}
                  endMonth={new Date()}
                  disabled={(date) => date > new Date()}
                  autoFocus
                />
              </PopoverContent>
            </Popover>
          </div>
          <div className="space-y-2 md:col-span-3">
            <Label htmlFor="rainfallDetails">
              Amount of Rainfall / Details
            </Label>
            <Textarea
              id="rainfallDetails"
              name="rainfallDetails"
              placeholder="e.g., Actual amount of rainfall..."
              value={metadata.rainfallDetails}
              onChange={handleInputChange}
              rows={2}
            />
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h4 className="text-sm font-semibold text-slate-900 border-b pb-2">
          Impact Data
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-2">
            <Label htmlFor="affectedBarangays">Affected Barangays</Label>
            <Input
              id="affectedBarangays"
              name="affectedBarangays"
              type="number"
              value={metadata.affectedBarangays}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="affectedFamilies">Affected Families</Label>
            <Input
              id="affectedFamilies"
              name="affectedFamilies"
              type="number"
              value={metadata.affectedFamilies}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="affectedIndividuals">Affected Individuals</Label>
            <Input
              id="affectedIndividuals"
              name="affectedIndividuals"
              type="number"
              value={metadata.affectedIndividuals}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="casualties">Casualties</Label>
            <Input
              id="casualties"
              name="casualties"
              type="number"
              value={metadata.casualties}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="infrastructureDamages">
              Infrastructure Damages
            </Label>
            <Input
              id="infrastructureDamages"
              name="infrastructureDamages"
              type="number"
              value={metadata.infrastructureDamages}
              onChange={handleInputChange}
            />
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h4 className="text-sm font-semibold text-slate-900 border-b pb-2">
          Financial Damages (PHP)
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-2">
            <Label htmlFor="totalCostDamaged">Total Cost of Damaged</Label>
            <Input
              id="totalCostDamaged"
              name="totalCostDamaged"
              type="number"
              step="0.01"
              value={metadata.totalCostDamaged}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="livestockDamages">Livestock and Poultry</Label>
            <Input
              id="livestockDamages"
              name="livestockDamages"
              type="number"
              step="0.01"
              value={metadata.livestockDamages}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="agriculturalDamages">Agricultural Damages</Label>
            <Input
              id="agriculturalDamages"
              name="agriculturalDamages"
              type="number"
              step="0.01"
              value={metadata.agriculturalDamages}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="powerSupplyDamages">
              Power Supply Cost Damages
            </Label>
            <Input
              id="powerSupplyDamages"
              name="powerSupplyDamages"
              type="number"
              step="0.01"
              value={metadata.powerSupplyDamages}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="houseDamagesDetails">House Damages Details</Label>
            <Input
              id="houseDamagesDetails"
              name="houseDamagesDetails"
              value={metadata.houseDamagesDetails}
              onChange={handleInputChange}
            />
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h4 className="text-sm font-semibold text-slate-900 border-b pb-2">
          Spatial Data (GeoTIFF)
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {["floodMap", "diffDb", "ndfi"].map((type, idx) => (
            <div key={type} className="space-y-2">
              <Label className="text-sm font-medium">
                {idx + 1}.{" "}
                {type === "floodMap"
                  ? "Flood Map"
                  : type === "diffDb"
                    ? "Difference DB"
                    : "NDFI"}{" "}
                (.tif)
              </Label>
              <Input
                type="file"
                accept=".tif,.tiff"
                onChange={(e) => handleFileChange(e, type)}
                className="cursor-pointer file:text-blue-600 file:bg-blue-50 hover:file:bg-blue-100 transition-colors"
              />
              {files[type].status !== "idle" && (
                <p
                  className={`text-xs flex items-center gap-1 mt-1 ${files[type].status === "error" ? "text-red-500" : files[type].status === "success" ? "text-green-600" : "text-slate-500"}`}
                >
                  {files[type].status === "validating" && (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  )}
                  {files[type].status === "success" && (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  {files[type].status === "error" && (
                    <FileWarning className="h-3 w-3" />
                  )}
                  {files[type].message}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      {submitError && (
        <div className="p-4 text-sm text-red-500 bg-red-50 border border-red-200 rounded-md flex items-center gap-2">
          <FileWarning className="h-5 w-5 text-red-500" />
          <strong>Upload Failed:</strong> {submitError}
        </div>
      )}

      <div className="flex justify-end pt-4 border-t border-slate-100">
        <Button
          type="submit"
          disabled={!isFormValid || isSubmitting}
          className="bg-blue-600 hover:bg-blue-700 text-white px-8 w-full sm:w-auto"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Uploading...
            </>
          ) : (
            "Validate & Save Event"
          )}
        </Button>
      </div>
    </form>
  );

  const eventDetailsContent = selectedEvent ? (
    <div className="space-y-6">
      <div className="rounded-xl bg-slate-900 text-white p-5">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <Badge className="bg-blue-500/20 text-blue-300 hover:bg-blue-500/30 border-0">
            Flood Event
          </Badge>
          <Badge
            variant="outline"
            className="text-green-300 border-green-500/40 bg-green-500/10"
          >
            Archived
          </Badge>
        </div>
        <h3 className="text-xl font-bold leading-tight">
          {selectedEvent.event_name}
        </h3>
        <p className="text-slate-300 text-sm flex items-center gap-1.5 mt-1">
          <CalendarDays className="h-4 w-4" />
          {formatEventDate(selectedEvent)}
        </p>
        {selectedEvent.rainfall_details && (
          <p className="text-slate-200 text-sm mt-3 border-t border-slate-700 pt-3">
            {selectedEvent.rainfall_details}
          </p>
        )}
      </div>

      <div>
        <h4 className="text-sm font-semibold text-slate-900 mb-3">
          Impact Summary
        </h4>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <MapPin className="h-3.5 w-3.5" /> Affected Barangays
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatNumber(selectedEvent.affected_barangays)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <Users className="h-3.5 w-3.5" /> Affected Families
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatNumber(selectedEvent.affected_families)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <Users className="h-3.5 w-3.5" /> Affected Individuals
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatNumber(selectedEvent.affected_individuals)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <HeartPulse className="h-3.5 w-3.5" /> Casualties
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatNumber(selectedEvent.casualties)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 col-span-2 sm:col-span-1">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <Building2 className="h-3.5 w-3.5" /> Infrastructure Damages
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatNumber(selectedEvent.infrastructure_damages)}
            </p>
          </div>
        </div>
      </div>

      <div>
        <h4 className="text-sm font-semibold text-slate-900 mb-3">
          Financial Damages
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <Coins className="h-3.5 w-3.5" /> Total Cost Damaged
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatCurrency(selectedEvent.total_cost_damaged)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <Home className="h-3.5 w-3.5" /> House Damages
            </div>
            <p className="text-sm font-medium text-slate-800 break-words">
              {selectedEvent.house_damages_details || "N/A"}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <Beef className="h-3.5 w-3.5" /> Livestock & Poultry
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatCurrency(selectedEvent.livestock_damages)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <Wheat className="h-3.5 w-3.5" /> Agricultural Damages
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatCurrency(selectedEvent.agricultural_damages)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 sm:col-span-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
              <Zap className="h-3.5 w-3.5" /> Power Supply Damages
            </div>
            <p className="text-lg font-bold text-slate-900">
              {formatCurrency(selectedEvent.power_supply_damages)}
            </p>
          </div>
        </div>
      </div>

      <div className="text-xs text-slate-400 border-t pt-3 flex flex-wrap gap-x-4 gap-y-1">
        <span>Event ID: {selectedEvent.id}</span>
        <span>
          Recorded:{" "}
          {selectedEvent.created_at
            ? new Date(selectedEvent.created_at).toLocaleString()
            : "N/A"}
        </span>
      </div>
    </div>
  ) : null;

  return (
    <SidebarProvider>
      <div className="flex h-screen w-full bg-slate-50 font-sans overflow-hidden">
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
                      onClick={() => navigate("/dashboard")}
                      className="h-11 px-4 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      <LayoutDashboard size={18} />
                      <span>Dashboard Overview</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      isActive={true}
                      onClick={() => navigate("/events")}
                      className="h-11 px-4 text-sm font-medium bg-white text-slate-900 shadow-sm hover:bg-slate-100 hover:text-slate-900"
                    >
                      <CalendarDays size={18} />
                      <span>Flood Events</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      onClick={() => navigate("/users")}
                      className="h-11 px-4 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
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

        <main className="flex-1 overflow-y-auto relative">
          <header className="h-20 bg-white/80 backdrop-blur-md border-b border-slate-200 flex items-center justify-between px-6 sticky top-0 z-10">
            <div className="flex items-center gap-4">
              <SidebarTrigger className="text-slate-500 hover:text-slate-900" />
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  Flood Events
                </h2>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Button
                onClick={() => setIsUploadOpen(true)}
                variant="outline"
                className="gap-2"
              >
                <UploadCloud size={16} />
                <span className="hidden sm:inline">Upload Event</span>
                <span className="sm:hidden">Upload</span>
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

          <div className="p-4 sm:p-8 space-y-8 max-w-7xl mx-auto pb-40">
            <div>
              <h3 className="text-lg font-semibold text-slate-900 mb-4">
                Archived Events
              </h3>
              <div className="grid gap-4 sm:gap-6 grid-cols-1 md:grid-cols-2 lg:grid-cols-3 animate-fade-in-up items-stretch">
                {isLoading ? (
                  [1, 2, 3].map((i) => (
                    <Card key={i} className="h-[340px]">
                      <CardHeader>
                        <Skeleton className="h-6 w-3/4 mb-2" />
                        <Skeleton className="h-4 w-1/2" />
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <Skeleton className="h-16 w-full" />
                        <div className="space-y-2">
                          <Skeleton className="h-4 w-full" />
                          <Skeleton className="h-4 w-full" />
                          <Skeleton className="h-4 w-2/3" />
                        </div>
                      </CardContent>
                    </Card>
                  ))
                ) : dbEvents.length === 0 ? (
                  <div className="col-span-full text-center py-16 text-slate-500 bg-white rounded-lg border border-dashed border-slate-300">
                    No flood events have been uploaded yet.
                  </div>
                ) : (
                  dbEvents.map((event) => (
                    <Card
                      key={event.id}
                      className="flex flex-col h-full hover:shadow-lg transition-shadow duration-300 group border-slate-200"
                    >
                      <CardHeader className="pb-3">
                        <div className="flex justify-between items-start">
                          <Badge
                            variant="secondary"
                            className="bg-slate-100 text-slate-700 hover:bg-slate-200"
                          >
                            Event
                          </Badge>
                          <Badge
                            variant="outline"
                            className="text-green-700 border-green-200 bg-green-50"
                          >
                            Archived
                          </Badge>
                        </div>
                        <CardTitle className="text-xl mt-2 group-hover:text-blue-600 transition-colors line-clamp-2 min-h-[3.5rem]">
                          {event.event_name}
                        </CardTitle>
                        <CardDescription className="flex items-center gap-1.5 mt-1">
                          <CalendarDays className="h-4 w-4 shrink-0" />
                          {formatEventDate(event)}
                        </CardDescription>
                      </CardHeader>

                      <CardContent className="flex-1 flex flex-col">
                        {/* Fixed-height description so the metrics grid aligns across all cards */}
                        <p
                          className="text-sm text-slate-600 mb-4 line-clamp-3 min-h-[60px]"
                          title={event.rainfall_details || ""}
                        >
                          {event.rainfall_details ||
                            "No rainfall details provided."}
                        </p>

                        <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-lg border border-slate-100 mt-auto">
                          <div className="flex flex-col items-center justify-between text-center min-w-0">
                            <CloudRain className="h-5 w-5 text-blue-500 mb-1 shrink-0" />
                            <span className="text-xs text-slate-500 leading-tight">
                              Rainfall
                            </span>
                            <span
                              className="text-sm font-semibold truncate max-w-full px-1"
                              title={event.rainfall_details}
                            >
                              Details
                            </span>
                          </div>
                          <div className="flex flex-col items-center justify-between text-center border-x border-slate-200 min-w-0">
                            <Wind className="h-5 w-5 text-teal-500 mb-1 shrink-0" />
                            <span className="text-xs text-slate-500 leading-tight">
                              Families
                            </span>
                            <span className="text-sm font-semibold truncate max-w-full">
                              {event.affected_families?.toLocaleString() ||
                                "N/A"}
                            </span>
                          </div>
                          <div className="flex flex-col items-center justify-between text-center min-w-0">
                            <AlertTriangle className="h-5 w-5 text-amber-500 mb-1 shrink-0" />
                            <span className="text-xs text-slate-500 leading-tight">
                              Affected
                            </span>
                            <span className="text-sm font-semibold truncate max-w-full">
                              {event.affected_barangays || "N/A"} Brgys
                            </span>
                          </div>
                        </div>
                      </CardContent>

                      <CardFooter className="pt-4 pb-4 border-t border-slate-100 mt-auto">
                        <Button
                          variant="outline"
                          className="w-full text-slate-600 hover:text-slate-900 group-hover:border-blue-300"
                          onClick={() => setSelectedEvent(event)}
                        >
                          View Details <ChevronRight className="ml-2 h-4 w-4" />
                        </Button>
                      </CardFooter>
                    </Card>
                  ))
                )}
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* Upload Event: Sheet (mobile) / Dialog (desktop) */}
      {isMobile ? (
        <Sheet open={isUploadOpen} onOpenChange={setIsUploadOpen}>
          <SheetContent
            side="bottom"
            className="flex flex-col gap-0 p-0 max-h-[85dvh] sm:max-h-[80dvh] rounded-t-2xl"
          >
            <div className="pt-2 pb-1 flex justify-center">
              <div className="h-1.5 w-12 rounded-full bg-muted-foreground/30" />
            </div>
            <SheetHeader className="border-b px-4 pb-3 pt-1 text-left">
              <SheetTitle className="flex items-center gap-2">
                <UploadCloud className="h-5 w-5 text-blue-600" />
                Upload New Event Data
              </SheetTitle>
              <SheetDescription>
                Add a new historical flood event by providing the impact data
                and uploading the validated GeoTIFF outputs.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto p-4">{formContent}</div>
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={isUploadOpen} onOpenChange={setIsUploadOpen}>
          <DialogContent className="w-[95vw] !max-w-6xl sm:!max-w-6xl max-h-[90vh] p-6 overflow-y-auto">
            <DialogHeader className="mb-6">
              <DialogTitle className="flex items-center gap-2">
                <UploadCloud className="h-5 w-5 text-blue-600" />
                Upload New Event Data
              </DialogTitle>
              <DialogDescription>
                Add a new historical flood event by providing the impact data
                and uploading the validated GeoTIFF outputs.
              </DialogDescription>
            </DialogHeader>
            {formContent}
          </DialogContent>
        </Dialog>
      )}

      {/* Event Details: Sheet (mobile) / Dialog (desktop) */}
      {isMobile ? (
        <Sheet
          open={!!selectedEvent}
          onOpenChange={(open) => !open && setSelectedEvent(null)}
        >
          <SheetContent
            side="bottom"
            className="flex flex-col gap-0 p-0 max-h-[90dvh] rounded-t-2xl"
          >
            <div className="pt-2 pb-1 flex justify-center">
              <div className="h-1.5 w-12 rounded-full bg-muted-foreground/30" />
            </div>
            <SheetHeader className="border-b px-4 pb-3 pt-1 text-left">
              <SheetTitle>Event Details</SheetTitle>
              <SheetDescription>
                Full impact and damage report for this flood event.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto p-4">
              {eventDetailsContent}
            </div>
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog
          open={!!selectedEvent}
          onOpenChange={(open) => !open && setSelectedEvent(null)}
        >
          <DialogContent className="w-[95vw] !max-w-3xl max-h-[90vh] p-6 overflow-y-auto">
            <DialogHeader className="mb-4">
              <DialogTitle>Event Details</DialogTitle>
              <DialogDescription>
                Full impact and damage report for this flood event.
              </DialogDescription>
            </DialogHeader>
            {eventDetailsContent}
          </DialogContent>
        </Dialog>
      )}

      <style>{`@keyframes fadeInUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } } .animate-fade-in-up { animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }`}</style>
    </SidebarProvider>
  );
}
