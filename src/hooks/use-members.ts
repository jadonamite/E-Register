import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { toast } from "sonner";
import { loadRoster, saveRoster } from "@/lib/offline/db";
import {
  queueToggle,
  drainOutbox,
  pendingCount,
  pendingForDate,
  type DrainedItem,
} from "@/lib/offline/queue";
import {
  queueCreate,
  queueUpdate,
  queueDelete,
  memberPendingCount,
  drainMemberOutbox,
} from "@/lib/offline/member-queue";
import { useOnline } from "@/hooks/use-online";
import { serviceMatchesDate, serviceDayName } from "@/lib/service-schedule";

// How often the register quietly picks up marks made on other phones while
// this page is open and visible. It also refreshes on focus and on reconnect.
const BACKGROUND_REFRESH_MS = 30_000;
// Focus, visibility and reconnect can all fire together; one refresh covers them.
const MIN_REFRESH_GAP_MS = 5_000;
// The phone copy of the register is written once the taps settle, not per tap.
const ROSTER_SAVE_DELAY_MS = 2_000;

/** Local-time [start, end) of a calendar day, in ms. Same day as toDateString(). */
function localDayBounds(date: Date): [number, number] {
  const y = date.getFullYear();
  const m = date.getMonth();
  const d = date.getDate();
  return [new Date(y, m, d).getTime(), new Date(y, m, d + 1).getTime()];
}

function recordOnDay(r: any, service: string, start: number, end: number): boolean {
  if (r?.serviceType !== service) return false;
  const t = new Date(r.date).getTime();
  return t >= start && t < end;
}

// Reconcile the "already present" set: server-persisted attendance for the
// selected day, plus optimistic queued marks, minus queued unmarks. This keeps
// a queued-but-unsynced mark visible as present across reloads.
function computeSignedIn(
  memberList: any[],
  service: string,
  date: Date,
  pending: { mark: Set<string>; unmark: Set<string> }
): string[] {
  const [start, end] = localDayBounds(date);
  const ids = new Set<string>();
  for (const m of memberList) {
    if (m.attendance?.some((r: any) => recordOnDay(r, service, start, end))) ids.add(m._id);
  }
  for (const id of pending.mark) ids.add(id);
  for (const id of pending.unmark) ids.delete(id);
  return Array.from(ids);
}

/** A member with one synced mark/unmark applied to their attendance, so the
 *  local copy matches the server without reloading everyone. */
function applyDrainedToMember(member: any, item: DrainedItem["item"]): any {
  const [start, end] = localDayBounds(new Date(item.dateISO));
  const records: any[] = member.attendance ?? [];
  const onDay = records.some((r) => recordOnDay(r, item.serviceType, start, end));
  if (item.op === "mark") {
    if (onDay) return member; // already there (e.g. another marker got there first)
    return {
      ...member,
      attendance: [
        ...records,
        { date: item.dateISO, serviceType: item.serviceType, markedAt: new Date().toISOString() },
      ],
    };
  }
  if (!onDay) return member;
  return {
    ...member,
    attendance: records.filter((r) => !recordOnDay(r, item.serviceType, start, end)),
  };
}

export function useMembers(currentService: string = "Sunday", selectedDate: Date = new Date()) {
  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [signedInIds, setSignedInIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [pending, setPending] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [authExpired, setAuthExpired] = useState(false);

  const online = useOnline();

  // Sync bookkeeping (none of it is rendered).
  const draining = useRef(false); // a drain is running
  const syncAgain = useRef(false); // a tap landed mid-drain; run once more
  const drainPromise = useRef<Promise<void> | null>(null);
  const drainGen = useRef(0); // bumps whenever a drain sends something
  const lastServerText = useRef<string | null>(null); // last /api/members body
  const localDirty = useRef(false); // members changed locally since that body
  const lastRefreshAt = useRef(0);
  const refreshing = useRef(false);
  const wasOnline = useRef(true);
  // The latest members list, for async work that runs outside a render.
  const membersRef = useRef<any[]>([]);
  useEffect(() => {
    membersRef.current = members;
  }, [members]);

  // ---- Phone copy of the register (IndexedDB), written after things settle.
  // Taps are already stored in the outbox before anything else happens, so a
  // roster copy a few seconds behind never loses a mark; it only spares the
  // phone a full-list write on every tap.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rosterToSave = useRef<any[] | null>(null);

  const flushRoster = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const list = rosterToSave.current;
    rosterToSave.current = null;
    if (list) saveRoster(list);
  }, []);

  const scheduleRosterSave = useCallback(
    (list: any[]) => {
      rosterToSave.current = list;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        // Write when the phone is idle, so the copy never lands mid-tap.
        const ric = (globalThis as any).requestIdleCallback as
          | ((cb: () => void, opts?: { timeout: number }) => number)
          | undefined;
        if (ric) ric(flushRoster, { timeout: 3000 });
        else flushRoster();
      }, ROSTER_SAVE_DELAY_MS);
    },
    [flushRoster]
  );

  // Add / edit / delete write the phone copy straight away (rare, and an
  // offline-added person must survive a reload). Going through the same
  // pending slot keeps an older scheduled write from landing after this one.
  const saveRosterNow = useCallback(
    (list: any[]) => {
      rosterToSave.current = list;
      flushRoster();
    },
    [flushRoster]
  );

  // Never drop a scheduled write when the page is hidden, closed or left.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushRoster();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushRoster);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushRoster);
      flushRoster();
    };
  }, [flushRoster]);

  const refreshPending = useCallback(async () => {
    const [att, mem] = await Promise.all([pendingCount(), memberPendingCount()]);
    setPending(att + mem);
  }, []);

  // Fetch every member and reconcile the present-set with any still-pending
  // offline marks. Returns false (and keeps the cache) when offline. When the
  // register is unchanged since the last fetch, the list is left as it is so
  // nothing on screen redraws.
  const fetchAndApply = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch("/api/members");
      if (!res.ok) return false;
      const text = await res.text();
      const pend = await pendingForDate(currentService, selectedDate.toDateString());
      if (text === lastServerText.current && !localDirty.current) {
        // Same register as before: only the present-set may need a recompute
        // (service or date switched). Keep the same members array.
        setSignedInIds(computeSignedIn(membersRef.current, currentService, selectedDate, pend));
        return true;
      }
      const data = JSON.parse(text);
      lastServerText.current = text;
      localDirty.current = false;
      setMembers(data);
      setSignedInIds(computeSignedIn(data, currentService, selectedDate, pend));
      scheduleRosterSave(data);
      return true;
    } catch {
      return false;
    }
  }, [currentService, selectedDate, scheduleRosterSave]);

  // Public refresh: waits for a running sync, and fetches again if a sync
  // sent something while the request was out, so a stale answer can't hide a
  // mark that just landed.
  const refreshFromServer = useCallback(async (): Promise<boolean> => {
    lastRefreshAt.current = Date.now();
    let ok = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (drainPromise.current) await drainPromise.current;
      const gen = drainGen.current;
      ok = await fetchAndApply();
      if (!ok) return false;
      if (gen === drainGen.current && !draining.current) return true;
    }
    return ok;
  }, [fetchAndApply]);

  // A synced mark/unmark is already on screen (the tap showed it at once), so
  // after a sync only the members involved are patched locally. Everyone else
  // keeps the same object, and their rows don't redraw.
  const applyDrained = useCallback(
    async (drained: DrainedItem[]) => {
      if (drained.length === 0) return;
      const byMember = new Map<string, DrainedItem["item"][]>();
      for (const d of drained) {
        const list = byMember.get(d.item.memberId) ?? [];
        list.push(d.item);
        byMember.set(d.item.memberId, list);
      }
      localDirty.current = true;
      setMembers((prev) => {
        let changed = false;
        const next = prev.map((m) => {
          const items = byMember.get(m._id);
          if (!items) return m;
          const patched = items.reduce(applyDrainedToMember, m);
          if (patched !== m) changed = true;
          return patched;
        });
        if (!changed) return prev;
        scheduleRosterSave(next);
        return next;
      });

      // Make the present-set agree with what the server now holds for this
      // view, unless the person has tapped that name again since (that newer
      // tap is still queued and already on screen).
      const dateStr = selectedDate.toDateString();
      const pend = await pendingForDate(currentService, dateStr);
      setSignedInIds((prev) => {
        const set = new Set(prev);
        let changed = false;
        for (const { item } of drained) {
          if (item.serviceType !== currentService || item.dateStr !== dateStr) continue;
          if (pend.mark.has(item.memberId) || pend.unmark.has(item.memberId)) continue;
          if (item.op === "mark" && !set.has(item.memberId)) {
            set.add(item.memberId);
            changed = true;
          } else if (item.op === "unmark" && set.has(item.memberId)) {
            set.delete(item.memberId);
            changed = true;
          }
        }
        return changed ? Array.from(set) : prev;
      });
    },
    [currentService, selectedDate, scheduleRosterSave]
  );

  // Drain both queues — members first (so attendance for offline-created people
  // can be rewired to their real ids), then attendance. One drain at a time; a
  // tap that lands mid-drain is picked up by another pass straight after.
  const syncNow = useCallback(async () => {
    if (draining.current) {
      syncAgain.current = true;
      return drainPromise.current ?? undefined;
    }
    draining.current = true;

    const run = async () => {
      let showedSyncing = false;
      try {
        do {
          syncAgain.current = false;
          if ((await pendingCount()) + (await memberPendingCount()) === 0) break;
          if (!showedSyncing) {
            setSyncing(true);
            showedSyncing = true;
          }

          const mem = await drainMemberOutbox();
          if (mem.synced > 0) drainGen.current++;
          if (mem.authExpired) {
            setAuthExpired(true);
            toast.error("Session expired — sign in again to sync your changes");
            return;
          }
          const att = await drainOutbox();
          if (att.drained.length > 0) drainGen.current++;
          if (att.authExpired) {
            setAuthExpired(true);
            toast.error("Session expired — sign in again to sync your changes");
          } else {
            setAuthExpired(false);
          }

          const done = mem.synced + att.synced;
          if (done > 0) {
            toast.success(`Synced ${done} ${done === 1 ? "change" : "changes"}`);
          }

          // Reload everyone only when a patch can't be worked out locally:
          // new or edited people, a mark the server turned down, or a
          // first-timer who has just been promoted to member.
          const needsFullReload =
            mem.synced > 0 || att.drained.some((d) => !d.ok || d.promoted);
          if (needsFullReload) await fetchAndApply();
          else await applyDrained(att.drained);

          if (att.authExpired) return;
        } while (syncAgain.current);
      } finally {
        draining.current = false;
        drainPromise.current = null;
        if (showedSyncing) setSyncing(false);
        await refreshPending();
      }
    };

    const p = run();
    drainPromise.current = p;
    return p;
  }, [refreshPending, fetchAndApply, applyDrained]);

  // Sync anything queued, then quietly pick up marks made on other phones.
  // The sync always runs; only the full fetch is spaced out.
  const quietRefresh = useCallback(async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    await syncNow();
    if (refreshing.current) return;
    if (Date.now() - lastRefreshAt.current < MIN_REFRESH_GAP_MS) return;
    refreshing.current = true;
    try {
      await refreshFromServer();
    } finally {
      refreshing.current = false;
    }
  }, [syncNow, refreshFromServer]);

  // 1. Load members: cached snapshot first (instant, works offline), then a
  // network refresh that updates the cache when it succeeds.
  useEffect(() => {
    let cancelled = false;
    const dateStr = selectedDate.toDateString();

    async function load() {
      const snap = await loadRoster();
      if (cancelled) return;
      const pend = await pendingForDate(currentService, dateStr);
      if (cancelled) return;
      if (lastServerText.current === null) {
        // Before the first server answer, the phone copy is the best we have.
        if (snap) {
          setMembers(snap.members);
          setSignedInIds(computeSignedIn(snap.members, currentService, selectedDate, pend));
          setLoading(false);
        }
      } else {
        // The list is already in memory and newer than the phone copy: just
        // show the present set for the newly picked service or day at once.
        setSignedInIds(computeSignedIn(membersRef.current, currentService, selectedDate, pend));
      }
      const ok = await refreshFromServer();
      if (!ok && !snap && lastServerText.current === null && !cancelled) {
        toast.error("Offline and no cached list yet");
      }
      if (!cancelled) setLoading(false);
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [currentService, selectedDate, refreshFromServer]);

  // 2. Keep pending count fresh, and sync + refresh whenever we (re)gain
  // connectivity.
  useEffect(() => {
    refreshPending();
  }, [refreshPending]);

  useEffect(() => {
    const reconnected = online && !wasOnline.current;
    wasOnline.current = online;
    if (!online) return;
    // On reconnect, also pick up what other markers did while we were away.
    if (reconnected) quietRefresh();
    else syncNow();
  }, [online, syncNow, quietRefresh]);

  // Quiet background refresh so marks from other markers still show up:
  // every 30 seconds while the page is visible, and when it comes back into view.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") quietRefresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") quietRefresh();
    };
    const timer = setInterval(tick, BACKGROUND_REFRESH_MS);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [quietRefresh]);

  // 3. Search filter — name, cell, or phone (digits compared without spacing).
  const filteredMembers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const qDigits = q.replace(/\D/g, "");
    return members.filter(m =>
      (m.name || "").toLowerCase().includes(q) ||
      (m.cell || "").toLowerCase().includes(q) ||
      (qDigits.length >= 3 && (m.phone || "").replace(/\D/g, "").includes(qDigits))
    );
  }, [searchQuery, members]);

  // Worked out once per member-list change, not on every tap.
  const uniqueLevels = useMemo(() => {
    const team = new Set<string>();
    const seniorCell = new Set<string>();
    const cell = new Set<string>();
    for (const m of members) {
      team.add(m.team || "No Team");
      seniorCell.add(m.seniorCell || "Unassigned");
      cell.add(m.cell || "Unassigned");
    }
    return {
      team: Array.from(team).sort(),
      seniorCell: Array.from(seniorCell).sort(),
      cell: Array.from(cell).sort(),
    };
  }, [members]);

  const getUniqueLevels = useCallback(
    (level: "team" | "seniorCell" | "cell") => uniqueLevels[level],
    [uniqueLevels]
  );

  const filterByHierarchy = useCallback(
    (filterType: "all" | "team" | "seniorCell" | "cell", filterValue: string) => {
      if (filterType === "all" || !filterValue) return filteredMembers;

      return filteredMembers.filter(m => {
        if (filterType === "team") return (m.team || "No Team") === filterValue;
        if (filterType === "seniorCell") return (m.seniorCell || "Unassigned") === filterValue;
        if (filterType === "cell") return (m.cell || "Unassigned") === filterValue;
        return true;
      });
    },
    [filteredMembers]
  );

  const memberNames = useMemo(() => members.map((m) => m.name).filter(Boolean), [members]);

  // 4. Add Member
  const addMember = async (data: any) => {
    const tempId = Date.now().toString();
    const optimisticMember = { ...data, _id: tempId, attendance: [], _pending: true };

    // Offline: keep locally + queue the create; sync (with validation) later.
    if (!online) {
      localDirty.current = true;
      setMembers(prev => {
        const next = [optimisticMember, ...prev];
        saveRosterNow(next);
        return next;
      });
      await queueCreate(tempId, data);
      await refreshPending();
      toast.success("Saved offline — will sync when online");
      return;
    }

    setMembers(prev => [optimisticMember, ...prev]);

    try {
      const res = await fetch("/api/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });

      if (res.status === 409) throw new Error("Member already exists!");
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: "" }));
        throw new Error(error || "Failed to add");
      }

      const savedMember = await res.json();
      localDirty.current = true;
      setMembers(prev => {
        const next = prev.map(m => m._id === tempId ? savedMember : m);
        saveRosterNow(next);
        return next;
      });
      toast.success("Member added successfully");

    } catch (error: any) {
      setMembers(prev => prev.filter(m => m._id !== tempId));
      toast.error(error.message || "Failed to save member");
      throw error; // let the modal keep itself open with the user's input intact
    }
  };

  // 5. Update Member
  const updateMember = async (data: any) => {
    const originalMember = members.find(m => m._id === data._id);

    // Offline: apply locally + queue the edit (folds into a pending create).
    if (!online) {
      localDirty.current = true;
      setMembers(prev => {
        const next = prev.map(m => m._id === data._id ? { ...m, ...data } : m);
        saveRosterNow(next);
        return next;
      });
      await queueUpdate(data._id, data);
      await refreshPending();
      toast.success("Saved offline — will sync when online");
      return;
    }

    setMembers(prev => prev.map(m => m._id === data._id ? { ...m, ...data } : m));

    try {
      const res = await fetch("/api/members", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: "" }));
        throw new Error(error || "Failed to update");
      }

      const updated = await res.json();
      localDirty.current = true;
      setMembers(prev => {
        const next = prev.map(m => m._id === data._id ? updated : m);
        saveRosterNow(next);
        return next;
      });
      toast.success(data.status === "Member" && !originalMember?.cell ? "Converted to member" : "Member details updated");

    } catch (error: any) {
      if (originalMember) {
        setMembers(prev => prev.map(m => m._id === data._id ? originalMember : m));
      }
      toast.error(error.message || "Update failed");
      throw error; // surface to the modal so it stays open with the edits intact
    }
  };

  // 6. Delete Member
  const deleteMember = async (id: string) => {
    const original = members;

    // Offline: remove locally + queue the delete (or cancel a pending create).
    if (!online) {
      localDirty.current = true;
      setMembers(prev => {
        const next = prev.filter(m => m._id !== id);
        saveRosterNow(next);
        return next;
      });
      const outcome = await queueDelete(id);
      await refreshPending();
      toast.success(outcome === "cancelled" ? "Removed" : "Removed offline — will sync when online");
      return;
    }

    setMembers(prev => prev.filter(m => m._id !== id));

    try {
      const res = await fetch("/api/members", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ _id: id }),
      });

      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: "" }));
        throw new Error(error || "Failed to delete");
      }
      localDirty.current = true;
      setMembers(prev => {
        saveRosterNow(prev);
        return prev;
      });
      toast.success("Member removed from the database");
    } catch (error: any) {
      setMembers(original);
      toast.error(error.message || "Delete failed");
      throw error;
    }
  };

  // 7. Toggle Attendance — durable: recorded in the outbox first, then synced.
  // A dropped signal or reload never loses the mark; it drains on reconnect.
  // The tick shows at once; the save happens behind it.
  const signedInSet = useMemo(() => new Set(signedInIds), [signedInIds]);

  const toggleAttendance = useCallback(
    async (id: string, presentNow?: boolean) => {
      const dateStr = selectedDate.toDateString();
      const isPresent = presentNow ?? signedInSet.has(id);
      const desiredOp = isPresent ? "unmark" : "mark";

      // Only mark on the service's own weekday (unmarking a mistake is allowed).
      if (!isPresent && !serviceMatchesDate(currentService, selectedDate)) {
        toast.error(`${currentService} attendance can only be marked on a ${serviceDayName(currentService)}`);
        return;
      }

      // Optimistic UI
      setSignedInIds(prev =>
        isPresent ? prev.filter(sid => sid !== id) : prev.includes(id) ? prev : [...prev, id]
      );

      // Stored on the phone before any network call, so the mark is never lost.
      await queueToggle({
        memberId: id,
        serviceType: currentService,
        dateStr,
        dateISO: selectedDate.toISOString(),
        desiredOp,
      });
      await refreshPending();

      if (online) {
        await syncNow();
      } else {
        toast.info(isPresent ? "Unmarked — will sync" : "Marked — will sync when online");
      }
    },
    [selectedDate, currentService, signedInSet, refreshPending, online, syncNow]
  );

  return {
    filteredMembers,
    signedInIds,
    signedInSet,
    searchQuery,
    setSearchQuery,
    addMember,
    updateMember,
    deleteMember,
    markPresent: toggleAttendance,
    loading,
    totalCount: members.length,
    memberNames,
    getUniqueLevels,
    filterByHierarchy,
    // offline status
    online,
    pending,
    syncing,
    authExpired,
    syncNow,
  };
}
