import { useState, useEffect, useRef } from "react";
import { useListNotifications, useMarkAllNotificationsRead, useMarkNotificationRead, useGetNotificationUnreadCounts, getGetNotificationUnreadCountsQueryKey, useGetQuietHoursQueueCount, getGetQuietHoursQueueCountQueryKey, useGetMe, getGetMeQueryKey, useUpdateMyPreferences, useSetGithubSyncCleanupAlertSnooze, getGetGithubSyncCleanupAlertSnoozeQueryKey } from "@workspace/api-client-react";
import { Bell, BellOff, Check, CheckCheck, CreditCard, Zap, AlertCircle, Megaphone, BarChart3, ShieldAlert, Mail, ShieldCheck, Settings2, ChevronDown, ChevronUp, VolumeX, CheckCircle2, WifiOff, Clock } from "lucide-react";
import { IN_APP_NOTIF_FIELDS, IN_APP_NOTIF_LABELS, typeToField } from "@/lib/notification-categories";
import type { InAppNotifField } from "@/lib/notification-categories";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Link, useLocation } from "wouter";

function notifIcon(type: string) {
  if (type.startsWith("settlement")) return <CreditCard className="w-3.5 h-3.5" />;
  if (type.startsWith("plan")) return <Zap className="w-3.5 h-3.5" />;
  if (type === "limit_exceeded") return <AlertCircle className="w-3.5 h-3.5" />;
  if (type === "report_schedule_auto_paused_admin" || type === "report_schedule_reenabled_by_merchant" || type === "scheduled_report_auto_paused" || type === "scheduled_report_failure" || type === "report_schedule_failures_reset") return <BarChart3 className="w-3.5 h-3.5" />;
  if (type === "preference_change_unknown_device") return <ShieldAlert className="w-3.5 h-3.5" />;
  if (type === "gateway_recovered") return <CheckCircle2 className="w-3.5 h-3.5" />;
  if (type === "gateway_failover_exhausted" || type === "gateway_chain_exhausted") return <WifiOff className="w-3.5 h-3.5" />;
  return <Megaphone className="w-3.5 h-3.5" />;
}

function notifColor(type: string): string {
  if (type === "settlement_approved" || type === "settlement_paid") return "text-emerald-400";
  if (type === "settlement_rejected") return "text-red-400";
  if (type === "plan_expiring" || type === "limit_exceeded") return "text-amber-400";
  if (type === "plan_expired") return "text-red-400";
  if (type === "report_schedule_auto_paused_admin" || type === "scheduled_report_auto_paused") return "text-amber-400";
  if (type === "report_schedule_reenabled_by_merchant" || type === "report_schedule_failures_reset") return "text-emerald-400";
  if (type === "scheduled_report_failure") return "text-orange-400";
  if (type === "preference_change_unknown_device") return "text-red-400";
  if (type === "gateway_recovered") return "text-emerald-400";
  if (type === "gateway_chain_exhausted") return "text-rose-400";
  if (type === "gateway_failover_exhausted") return "text-amber-400";
  return "text-blue-400";
}

function notifNavTarget(
  type: string,
  metadata: unknown,
  isAdmin: boolean,
  title = "",
  body = "",
): string {
  const meta = (metadata && typeof metadata === "object" ? metadata : null) as Record<string, unknown> | null;
  const t = (type || "").toLowerCase();
  const text = `${title} ${body}`.toLowerCase();

  // Explicit target URL in metadata (must be internal path)
  if (typeof meta?.target === "string" && meta.target.startsWith("/")) {
    return meta.target;
  }

  // Reconciliation reports & alerts
  if (t.includes("recon") || text.includes("reconciliation")) {
    const runId = meta?.runId ?? meta?.reconciliationRunId;
    if (isAdmin) return runId != null ? `/admin/reconciliation?run=${runId}` : "/admin/reconciliation";
    return "/merchant/reports";
  }

  // Scheduled report alerts
  if (t === "report_schedule_auto_paused_admin" || t === "report_schedule_reenabled_by_merchant") {
    const merchantId = meta?.merchantId;
    if (merchantId != null) return `/admin/reports?merchantId=${merchantId}`;
    return "/admin/reports";
  }
  if (t === "scheduled_report_auto_paused" || t === "scheduled_report_failure" || t === "report_schedule_failures_reset") {
    return isAdmin ? "/admin/reports" : "/merchant/reports";
  }

  // Security / device / cleanup alerts
  if (t === "preference_change_unknown_device") {
    return isAdmin ? "/admin/audit-logs" : "/merchant/security";
  }
  if (t.includes("cleanup")) {
    return isAdmin ? "/admin/data-hygiene" : "/merchant/notifications";
  }
  if (t === "gateway_recovered" || t === "gateway_failover_exhausted" || t === "gateway_chain_exhausted") {
    return "/admin/smart-routing?tab=failover";
  }

  // KYC / Merchant onboarding / Verification
  if (t.includes("kyc") || text.includes("kyc")) {
    return isAdmin ? "/admin/kyc-review" : "/merchant/verification";
  }
  if (t.includes("verif") || text.includes("verification")) {
    return isAdmin ? "/admin/verifications" : "/merchant/verification";
  }
  if (t.includes("merchant") || text.includes("merchant awaiting")) {
    return isAdmin ? "/admin/merchants?status=pending" : "/merchant/dashboard";
  }

  // Financial rails (settlements, payouts, deposits, webhooks, plans, banking)
  if (t.startsWith("settlement") || text.includes("settlement")) {
    return isAdmin ? "/admin/settlements" : "/merchant/settlements";
  }
  if (t.includes("payout") || t.includes("withdraw") || text.includes("payout")) {
    return isAdmin ? "/admin/payouts" : "/merchant/payouts";
  }
  if (t.includes("deposit") || t.includes("upi") || t.includes("payin") || t.includes("ekqr")) {
    return isAdmin ? "/admin/deposits" : "/merchant/transactions";
  }
  if (t.includes("webhook") || t.includes("callback")) {
    return isAdmin ? "/admin/webhook-logs" : "/merchant/webhooks";
  }
  if (t.startsWith("plan") || t === "limit_exceeded") {
    return isAdmin ? "/admin/plans" : "/merchant/plan";
  }
  if (t.includes("banking") || t.includes("aeps") || t.includes("dmt") || t.includes("bbps")) {
    return isAdmin ? "/admin/banking" : "/merchant/banking";
  }

  return isAdmin ? "/admin/dashboard" : "/merchant/notifications";
}


function countMutedInAppTypes(me: Record<string, unknown> | null | undefined): number {
  if (!me) return 0;
  return IN_APP_NOTIF_FIELDS.filter(field => me[field] === false).length;
}

interface NotificationBellProps {
  isAdmin?: boolean;
}

const SOUND_KEY = "rk_sound_enabled";
const VIBRATE_KEY = "rk_vibrate_enabled";

function playWebAudioChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const tones: [number, number][] = [[880, 0], [660, 0.35], [523, 0.7]];
    tones.forEach(([freq, delay]) => {
      const osc = ctx.createOscillator();
      const tGain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      tGain.gain.setValueAtTime(0, ctx.currentTime + delay);
      tGain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + delay + 0.02);
      tGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 0.5);
      osc.connect(tGain);
      tGain.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + 0.5);
    });
    setTimeout(() => { try { ctx.close(); } catch { /* ignore */ } }, 2000);
  } catch { /* AudioContext blocked or not supported */ }
}

function playNotificationSound() {
  try {
    const audio = new Audio("/notification.ogg");
    audio.volume = 0.75;
    const promise = audio.play();
    if (promise !== undefined) {
      promise.catch(() => { playWebAudioChime(); });
    }
  } catch {
    playWebAudioChime();
  }
}

function triggerVibration() {
  try {
    if ("vibrate" in navigator) {
      navigator.vibrate([120, 60, 80]);
    }
  } catch {
    /* vibration not supported */
  }
}

export function NotificationBell({ isAdmin = false }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [hideMuted, setHideMuted] = useState(false);
  const qc = useQueryClient();
  const [, navigate] = useLocation();

  // localStorage provides immediate cache; server is authoritative source of truth
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try { return localStorage.getItem(SOUND_KEY) !== "false"; } catch { return true; }
  });
  const [vibrateEnabled, setVibrateEnabled] = useState(() => {
    try { return localStorage.getItem(VIBRATE_KEY) !== "false"; } catch { return true; }
  });
  const [savingSound, setSavingSound] = useState(false);
  const [savingVibrate, setSavingVibrate] = useState(false);
  const soundEnabledRef = useRef(soundEnabled);
  const vibrateEnabledRef = useRef(vibrateEnabled);
  const lastUnreadRef = useRef<number | null>(null);
  const soundSyncedRef = useRef(false);
  const vibrateSyncedRef = useRef(false);
  const vibrateSupported = typeof navigator !== "undefined" && "vibrate" in navigator;

  useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);
  useEffect(() => { vibrateEnabledRef.current = vibrateEnabled; }, [vibrateEnabled]);

  function handleSoundToggle(val: boolean) {
    const prev = soundEnabled;
    setSoundEnabled(val);
    soundEnabledRef.current = val;
    try { localStorage.setItem(SOUND_KEY, val ? "true" : "false"); } catch { /* ignore */ }
    setSavingSound(true);
    updatePrefs({ notificationSoundEnabled: val } as any, {
      onSuccess: () => { setSavingSound(false); },
      onError: () => {
        setSoundEnabled(prev);
        soundEnabledRef.current = prev;
        try { localStorage.setItem(SOUND_KEY, prev ? "true" : "false"); } catch { /* ignore */ }
        setSavingSound(false);
      },
    });
    if (val) playNotificationSound();
  }

  function handleVibrateToggle(val: boolean) {
    const prev = vibrateEnabled;
    setVibrateEnabled(val);
    vibrateEnabledRef.current = val;
    try { localStorage.setItem(VIBRATE_KEY, val ? "true" : "false"); } catch { /* ignore */ }
    setSavingVibrate(true);
    updatePrefs({ notificationVibrationEnabled: val } as any, {
      onSuccess: () => { setSavingVibrate(false); },
      onError: () => {
        setVibrateEnabled(prev);
        vibrateEnabledRef.current = prev;
        try { localStorage.setItem(VIBRATE_KEY, prev ? "true" : "false"); } catch { /* ignore */ }
        setSavingVibrate(false);
      },
    });
    if (val) triggerVibration();
  }

  const { data, refetch } = useListNotifications({ limit: 10, page: 1 });
  const { data: unreadCountsData } = useGetNotificationUnreadCounts({
    query: {
      queryKey: getGetNotificationUnreadCountsQueryKey(),
      refetchInterval: 30_000,
      refetchIntervalInBackground: false,
    },
  });
  const { data: queueCountData } = useGetQuietHoursQueueCount({
    query: {
      queryKey: getGetQuietHoursQueueCountQueryKey(),
      refetchInterval: 60_000,
      refetchIntervalInBackground: false,
      enabled: !isAdmin,
    },
  });
  const { data: meData } = useGetMe({ query: { queryKey: getGetMeQueryKey(), enabled: true } });
  const markAll = useMarkAllNotificationsRead();
  const markOne = useMarkNotificationRead();

  const { mutate: updatePrefs, isPending: savingPrefs } = useUpdateMyPreferences({
    mutation: {
      onSuccess: (updated) => {
        qc.setQueryData(getGetMeQueryKey(), (old: any) => ({ ...old, ...updated }));
      },
    },
  });

  const { mutate: snoozeCleanupAlert, isPending: snoozingCleanupAlert } = useSetGithubSyncCleanupAlertSnooze({
    mutation: {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getGetGithubSyncCleanupAlertSnoozeQueryKey() });
      },
    },
  });

  // Sync from server once meData loads (server is authoritative; localStorage is a temp cache)
  useEffect(() => {
    if (meData != null && !soundSyncedRef.current) {
      soundSyncedRef.current = true;
      const serverVal = (meData as any).notificationSoundEnabled ?? true;
      setSoundEnabled(serverVal);
      soundEnabledRef.current = serverVal;
      try { localStorage.setItem(SOUND_KEY, serverVal ? "true" : "false"); } catch { /* ignore */ }
    }
  }, [meData]);

  useEffect(() => {
    if (meData != null && !vibrateSyncedRef.current) {
      vibrateSyncedRef.current = true;
      const serverVal = (meData as any).notificationVibrationEnabled ?? true;
      setVibrateEnabled(serverVal);
      vibrateEnabledRef.current = serverVal;
      try { localStorage.setItem(VIBRATE_KEY, serverVal ? "true" : "false"); } catch { /* ignore */ }
    }
  }, [meData]);

  useEffect(() => {
    const id = setInterval(() => {
      qc.invalidateQueries({ queryKey: ["/api/notifications"] });
      qc.invalidateQueries({ queryKey: getGetNotificationUnreadCountsQueryKey() });
      if (!isAdmin) {
        qc.invalidateQueries({ queryKey: getGetQuietHoursQueueCountQueryKey() });
      }
    }, 60_000);
    return () => clearInterval(id);
  }, [qc, isAdmin]);

  useEffect(() => {
    const current = unreadCountsData?.total ?? 0;
    if (lastUnreadRef.current !== null && current > lastUnreadRef.current) {
      if (soundEnabledRef.current) playNotificationSound();
      if (vibrateEnabledRef.current) triggerVibration();
    }
    lastUnreadRef.current = current;
  }, [unreadCountsData?.total]);

  const unread = unreadCountsData?.total ?? 0;
  const queueCount = (!isAdmin ? (queueCountData?.count ?? 0) : 0);
  const allItems = data?.data ?? [];
  const meRecord = meData as Record<string, unknown> | null | undefined;
  const mutedCount = !isAdmin ? countMutedInAppTypes(meRecord) : 0;

  const items = hideMuted && !isAdmin
    ? allItems.filter((n) => {
        const field = typeToField(n.type);
        if (field == null) return true;
        return meRecord ? meRecord[field] !== false : true;
      })
    : allItems;

  function handleMarkAll() {
    markAll.mutate(undefined, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: ["/api/notifications"] });
        qc.invalidateQueries({ queryKey: getGetNotificationUnreadCountsQueryKey() });
        refetch();
      },
    });
  }

  function handleMarkOne(
    id: number,
    type: string,
    metadata: unknown,
    title = "",
    body = "",
    shouldNavigate = true,
  ) {
    const target = shouldNavigate ? notifNavTarget(type, metadata, isAdmin, title, body) : null;
    markOne.mutate({ id }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: ["/api/notifications"] });
        qc.invalidateQueries({ queryKey: getGetNotificationUnreadCountsQueryKey() });
        refetch();
      },
    });
    if (target) {
      setOpen(false);
      navigate(target);
    }
  }

  function handleToggleField(field: InAppNotifField, value: boolean) {
    updatePrefs({ data: { [field]: value } as any });
  }

  function handleMuteAll() {
    const payload = Object.fromEntries(IN_APP_NOTIF_FIELDS.map((f) => [f, false]));
    updatePrefs({ data: payload as any });
  }

  function handleRestoreAll() {
    const payload = Object.fromEntries(IN_APP_NOTIF_FIELDS.map((f) => [f, true]));
    updatePrefs({ data: payload as any });
  }

  return (
    <TooltipProvider>
      <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setShowPrefs(false); }}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="relative h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground">
            <Bell className="w-4 h-4" />
            {unread > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
            {queueCount > 0 && (
              <span
                className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-500 text-[8px] font-bold text-black cursor-pointer"
                title={`${queueCount} email${queueCount === 1 ? "" : "s"} queued during quiet hours — click to view`}
                onClick={(e) => {
                  e.stopPropagation();
                  navigate("/merchant/security#quiet-hours");
                }}
              >
                {queueCount > 9 ? "9+" : queueCount}
              </span>
            )}
            {mutedCount > 0 && unread === 0 && queueCount === 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="absolute -top-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-muted-foreground/40 text-background">
                    <BellOff className="w-2.5 h-2.5" />
                  </span>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {mutedCount} in-app notification type{mutedCount === 1 ? "" : "s"} muted
                </TooltipContent>
              </Tooltip>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent side="right" align="start" className="w-80 p-0" sideOffset={8}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border/50">
            <span className="text-sm font-semibold">Notifications</span>
            <div className="flex items-center gap-1.5">
              {!isAdmin && mutedCount > 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => setHideMuted((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                        hideMuted
                          ? "bg-amber-500/20 text-amber-400 hover:bg-amber-500/30"
                          : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                    >
                      <BellOff className="w-2.5 h-2.5" />
                      {hideMuted ? "Showing active" : "Hide muted"}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-xs">
                    {hideMuted ? "Click to show muted notifications" : `Hide ${mutedCount} muted type${mutedCount === 1 ? "" : "s"}`}
                  </TooltipContent>
                </Tooltip>
              )}
              {unread > 0 && (
                <Button variant="ghost" size="sm" className="h-6 text-xs px-2" onClick={handleMarkAll} disabled={markAll.isPending}>
                  <CheckCheck className="w-3 h-3 mr-1" />
                  Mark all read
                </Button>
              )}
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto">
            {items.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted-foreground">No notifications yet</div>
            ) : (
              <ul className="divide-y divide-border/40">
                {items.map((n) => {
                  const target = notifNavTarget(n.type, n.metadata, isAdmin, n.title, n.body);
                  const prefField = !isAdmin ? typeToField(n.type) : null;
                  const isTypeMuted = prefField != null && meRecord ? (meRecord[prefField] === false) : false;
                  return (
                    <li
                      key={n.id}
                      role="button"
                      tabIndex={0}
                      title={`Open ${target}`}
                      className={`group flex items-start gap-3 px-4 py-3 transition-colors cursor-pointer hover:bg-muted/40 ${isTypeMuted ? "opacity-50" : ""} ${!n.isRead && !isTypeMuted ? "bg-primary/5" : ""}`}
                      onClick={() => handleMarkOne(n.id, n.type, n.metadata, n.title, n.body, true)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleMarkOne(n.id, n.type, n.metadata, n.title, n.body, true);
                        }
                      }}
                    >
                      <div className={`mt-0.5 shrink-0 ${notifColor(n.type)}`}>{notifIcon(n.type)}</div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-xs font-medium leading-tight truncate">{n.title}</p>
                          {n.type === "gateway_recovered" && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-px text-[9px] font-semibold text-emerald-400 leading-tight shrink-0">
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              Recovered
                            </span>
                          )}
                          {!n.isRead && !isTypeMuted && <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />}
                          {isTypeMuted && (
                            <span className="inline-flex items-center gap-0.5 text-[9px] text-muted-foreground/50">
                              <BellOff className="w-2.5 h-2.5" />
                              muted
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground leading-snug mt-0.5 line-clamp-2">{n.body}</p>
                        {prefField != null && (
                          <span className="inline-flex items-center mt-1 rounded-full border border-border/50 bg-muted/60 px-1.5 py-px text-[9px] font-medium text-muted-foreground/70 leading-tight">
                            {IN_APP_NOTIF_LABELS[prefField]}
                          </span>
                        )}
                        {n.type === "preference_change_unknown_device" && (() => {
                          const meta = n.metadata as Record<string, unknown> | null;
                          const trustToken = typeof meta?.["trustToken"] === "string" ? meta["trustToken"] : null;
                          return trustToken ? (
                            <a
                              href={`/api/auth/trust-ip?token=${encodeURIComponent(trustToken)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300 mt-1"
                            >
                              <ShieldCheck className="w-3 h-3" />
                              Trust this device
                            </a>
                          ) : null;
                        })()}
                        {n.type === "cleanup_failure_repeated" && isAdmin && (
                          <div className="flex items-center gap-1 mt-1" onClick={(e) => e.stopPropagation()}>
                            <Clock className="w-3 h-3 text-amber-400 shrink-0" />
                            <span className="text-[10px] text-amber-400 mr-0.5">Snooze:</span>
                            {([1, 7, 30] as const).map((days) => (
                              <button
                                key={days}
                                type="button"
                                disabled={snoozingCleanupAlert}
                                onClick={() => snoozeCleanupAlert({ data: { days } })}
                                className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
                              >
                                {days}d
                              </button>
                            ))}
                          </div>
                        )}
                        <p className="text-[10px] text-muted-foreground/50 mt-0.5">
                          {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {!n.isRead && (
                          <Button
                            variant="ghost"
                            size="icon"
                            data-no-touch-expand
                            title="Mark as read"
                            className="h-6 w-6 text-muted-foreground hover:text-foreground"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMarkOne(n.id, n.type, n.metadata, n.title, n.body, false);
                            }}
                          >
                            <Check className="w-3 h-3" />
                          </Button>
                        )}
                        {prefField != null && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className={`h-6 w-6 transition-opacity ${isTypeMuted ? "opacity-100 text-amber-400 hover:text-amber-300" : "opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground"}`}
                                disabled={savingPrefs}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleField(prefField, isTypeMuted);
                                }}
                              >
                                {isTypeMuted ? <Bell className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="left" className="text-xs max-w-[160px]">
                              {isTypeMuted
                                ? `Unmute "${IN_APP_NOTIF_LABELS[prefField]}"`
                                : `Mute "${IN_APP_NOTIF_LABELS[prefField]}"`}
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {isAdmin && (
            <div className="border-t border-border/50 px-4 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-muted-foreground/60 flex items-center gap-1">
                  <VolumeX className="w-3 h-3" />
                  Sound alerts
                </span>
                <Switch checked={soundEnabled} onCheckedChange={handleSoundToggle} className="scale-75 origin-right" />
              </div>
              {vibrateSupported && (
                <div className="flex items-center justify-between gap-2 mt-1.5">
                  <span className="text-[10px] text-muted-foreground/60">Vibration</span>
                  <Switch checked={vibrateEnabled} onCheckedChange={handleVibrateToggle} className="scale-75 origin-right" />
                </div>
              )}
            </div>
          )}
          {!isAdmin && queueCount > 0 && (
            <div className="border-t border-border/50 px-4 py-2.5">
              <Link
                href="/merchant/security#quiet-hours"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 w-full rounded-md px-2 py-1.5 text-xs text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 transition-colors"
              >
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span className="flex-1 font-medium">
                  {queueCount} email{queueCount === 1 ? "" : "s"} queued (quiet hours)
                </span>
                <span className="text-amber-400/70 text-[10px]">View →</span>
              </Link>
            </div>
          )}
          {!isAdmin && (
            <div className={`${queueCount > 0 ? "" : "border-t border-border/50 "}px-4 py-2`}>
              <Link href="/merchant/notifications" onClick={() => setOpen(false)}>
                <Button variant="ghost" size="sm" className="w-full text-xs text-muted-foreground">
                  View all notifications
                </Button>
              </Link>
            </div>
          )}
          {!isAdmin && (
            <div className="border-t border-border/50">
              <button
                type="button"
                onClick={() => setShowPrefs((v) => !v)}
                className="flex items-center gap-2 w-full px-6 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
              >
                <Settings2 className="w-3.5 h-3.5 shrink-0" />
                <span className="flex-1 text-left">Manage notification preferences</span>
                {mutedCount > 0 && !showPrefs && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
                    <BellOff className="w-2.5 h-2.5" />
                    {mutedCount} muted
                  </span>
                )}
                {showPrefs ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0 text-muted-foreground/60" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-muted-foreground/60" />
                )}
              </button>

              {showPrefs && (
                <div className="border-t border-border/40 bg-muted/10">
                  <div className="px-4 pt-2.5 pb-2 border-b border-border/30">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60 flex items-center gap-1 mb-2">
                      <VolumeX className="w-3 h-3" />
                      Sound &amp; Vibration
                    </span>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 min-h-[40px]">
                        <span className="text-xs text-foreground">Notification sound</span>
                        <Switch
                          checked={soundEnabled}
                          onCheckedChange={handleSoundToggle}
                          className="scale-75 origin-right"
                        />
                      </div>
                      {vibrateSupported ? (
                        <div className="flex items-center justify-between gap-2 min-h-[40px]">
                          <span className="text-xs text-foreground">Vibration</span>
                          <Switch
                            checked={vibrateEnabled}
                            onCheckedChange={handleVibrateToggle}
                            className="scale-75 origin-right"
                          />
                        </div>
                      ) : (
                        <p className="text-[10px] text-muted-foreground/50 italic">Vibration not supported on this device</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between px-4 pt-2.5 pb-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60 flex items-center gap-1">
                      <Bell className="w-3 h-3" />
                      In-app alerts
                    </span>
                    <div className="flex items-center gap-1.5">
                      {mutedCount > 0 && (
                        <button
                          type="button"
                          onClick={handleRestoreAll}
                          disabled={savingPrefs}
                          className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400 hover:bg-emerald-500/25 transition-colors disabled:opacity-50"
                        >
                          <Bell className="w-2.5 h-2.5" />
                          Restore all
                        </button>
                      )}
                      {mutedCount < IN_APP_NOTIF_FIELDS.length && (
                        <button
                          type="button"
                          onClick={handleMuteAll}
                          disabled={savingPrefs}
                          className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400 hover:bg-amber-500/25 transition-colors disabled:opacity-50"
                        >
                          <BellOff className="w-2.5 h-2.5" />
                          Mute all
                        </button>
                      )}
                    </div>
                  </div>
                  <ul className="divide-y divide-border/30 max-h-56 overflow-y-auto">
                    {IN_APP_NOTIF_FIELDS.map((field) => {
                      const isEnabled = meRecord ? (meRecord[field] !== false) : true;
                      return (
                        <li key={field} className="flex items-center gap-3 px-4 py-2">
                          <span className={`flex-1 text-xs ${isEnabled ? "text-foreground" : "text-muted-foreground/60"}`}>
                            {IN_APP_NOTIF_LABELS[field]}
                          </span>
                          <Switch
                            checked={isEnabled}
                            onCheckedChange={(val) => handleToggleField(field, val)}
                            disabled={savingPrefs || meData === undefined}
                            className="scale-75 origin-right"
                          />
                        </li>
                      );
                    })}
                  </ul>
                  <div className="px-4 py-2 border-t border-border/40">
                    <Link
                      href="/merchant/security#notification-settings"
                      onClick={() => { setShowPrefs(false); setOpen(false); }}
                      className="text-[11px] text-muted-foreground/60 hover:text-muted-foreground transition-colors"
                    >
                      Full settings →
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}
