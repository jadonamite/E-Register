"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { Check, PencilSimple, ArrowCircleUp, Plus } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { resolveMemberWindow } from "@/lib/service-schedule";

// Only the rows near the screen are drawn; the rest are spacer height. Rows
// are measured as they appear, so names that wrap still get their full height.
const ROW_GAP = 12; // the old space-y-3
const ESTIMATED_ROW_HEIGHT = 96;
const OVERSCAN = 6;
// Rows that newly join the list fade in during this window. Rows that only
// scroll into view later are drawn without the fade.
const ENTRANCE_WINDOW_MS = 800;

const ENTER_FROM = { opacity: 0, y: 20 };
const SHOWN = { opacity: 1, y: 0 };
// A row that left the list (removed, or filtered out by a search) fades out as
// before. A row that only scrolled off screen goes at once.
const EXIT_REMOVED = { opacity: 0, scale: 0.9 };
const EXIT_SCROLLED = { opacity: 0, transition: { duration: 0 } };

const NO_IDS: Set<string> = new Set();

const getRoleStyle = (role: string) => {
  switch (role) {
    case "Pastor": return "bg-amber-100 text-amber-700 border-amber-200";
    case "Team Lead": return "bg-indigo-100 text-indigo-700 border-indigo-200";
    case "Cell Leader": return "bg-emerald-100 text-emerald-700 border-emerald-200";
    case "BST": return "bg-rose-100 text-rose-700 border-rose-200";
    default: return "bg-zinc-100 text-zinc-500 border-zinc-200";
  }
};

const rowId = (member: any): string => String(member._id || member.id);

type RowProps = {
  member: any;
  present: boolean;
  canMark: boolean;
  sundaySession: any;
  onToggle: (id: string, present: boolean) => void;
  onEdit: (member: any) => void;
  onPromote: (member: any) => void;
};

// One name. Memoised: a tap only redraws the row whose tick changed.
const MemberRow = memo(function MemberRow({
  member,
  present,
  canMark,
  sundaySession,
  onToggle,
  onEdit,
  onPromote,
}: RowProps) {
  const badge = member.status === "FirstTimer" ? null : resolveMemberWindow(member, sundaySession);

  return (
    <div className="flex items-center justify-between gap-3 p-4 sm:p-5 bg-white/60 border border-zinc-100 rounded-[1.75rem] sm:rounded-[2rem] hover:border-zinc-300 hover:bg-white transition-colors group shadow-sm">
      <div className="flex flex-col gap-1.5 min-w-0 flex-1">
        <h3 className="font-bold text-stone-900 tracking-tight break-words">{member.name}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {member.status === "FirstTimer" ? (
            <span className="px-2 py-0.5 bg-amber-100 rounded-md text-[9px] font-black uppercase tracking-widest text-amber-700 border border-amber-200">
              First Timer
            </span>
          ) : (
            <>
              <span className="px-2 py-0.5 bg-pink-100/50 rounded-md text-[9px] font-black uppercase tracking-widest text-pink-600 border border-pink-200/50">
                {member.cell}
              </span>
              <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-tighter">
                {member.level}
              </span>
              <span className={cn(
                "px-2 py-0.5 rounded-md text-[8px] font-black uppercase tracking-widest border transition-all shadow-sm",
                getRoleStyle(member.role)
              )}>
                {member.role}
              </span>
              {badge && (badge.kind === "home" ? (
                <span className="px-2 py-0.5 bg-sky-100/50 rounded-md text-[8px] font-black uppercase tracking-widest text-sky-700 border border-sky-200/50">
                  {badge.window.team} · {badge.window.start}–{badge.window.end ?? "end"}
                </span>
              ) : (
                <span className="px-2 py-0.5 bg-amber-100/50 rounded-md text-[8px] font-black uppercase tracking-widest text-amber-700 border border-amber-200/50">
                  Crossing over from {badge.memberTeam}
                </span>
              ))}
            </>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {canMark && member.status === "FirstTimer" && (
          <button
            onClick={() => onPromote(member)}
            title="Promote to member"
            className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 hover:bg-amber-100 hover:border-amber-300 transition-all"
          >
            <ArrowCircleUp weight="bold" size={18} />
          </button>
        )}

        {canMark && (
          <button
            onClick={() => onEdit(member)}
            className="w-10 h-10 rounded-full bg-white border border-zinc-200 flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:border-zinc-900 transition-all"
          >
            <PencilSimple weight="bold" size={18} />
          </button>
        )}

        <button
          onClick={() => canMark && onToggle(member._id, present)}
          disabled={!canMark}
          className={`w-12 h-12 rounded-full flex items-center justify-center transition-all duration-300 shadow-sm ${
            !canMark
            ? "bg-zinc-100 text-zinc-300 cursor-not-allowed"
            : present
            ? "bg-emerald-500 text-white shadow-emerald-100 hover:bg-red-500"
            : "bg-zinc-100 text-zinc-400 hover:bg-zinc-900 hover:text-white"
          }`}
        >
          {present ? (
            <Check weight="bold" size={20} />
          ) : (
            <span className="text-[9px] font-black uppercase">Add</span>
          )}
        </button>
      </div>
    </div>
  );
});

export const MemberList = ({ members = [], signedInIds = [], onMarkPresent, onEdit, onPromote, canMark = true, searchQuery = "", onAddNew, sundaySession = null }: any) => {
  const query = searchQuery.trim();

  // Present check is a Set lookup per row, not a scan of the whole list.
  const presentSet = useMemo<Set<string>>(
    () => (signedInIds instanceof Set ? signedInIds : new Set(signedInIds)),
    [signedInIds]
  );

  // Stable handlers for the rows, so a new callback from the page (it changes
  // after every tap) doesn't redraw every row. They always call the latest one.
  const handlers = useRef({ onMarkPresent, onEdit, onPromote });
  useLayoutEffect(() => {
    handlers.current = { onMarkPresent, onEdit, onPromote };
  });
  const handleToggle = useCallback((id: string, present: boolean) => {
    handlers.current.onMarkPresent?.(id, present);
  }, []);
  const handleEdit = useCallback((member: any) => {
    handlers.current.onEdit?.(member);
  }, []);
  const handlePromote = useCallback((member: any) => {
    handlers.current.onPromote?.(member);
  }, []);

  // Which rows just joined the list (first load, someone added, a search or
  // filter brought them in). Only those fade in, like before.
  const ids = useMemo<string[]>(() => members.map(rowId), [members]);
  const idsKey = useMemo(() => ids.join("\n"), [ids]);
  const listIds = useMemo(() => new Set(ids), [ids]);
  const [seen, setSeen] = useState<{ key: string | null; entering: Set<string> }>({
    key: null,
    entering: NO_IDS,
  });
  if (seen.key !== idsKey) {
    const before = new Set(seen.key ? seen.key.split("\n") : []);
    const entering = new Set(ids.filter((id) => !before.has(id)));
    setSeen({ key: idsKey, entering: entering.size ? entering : NO_IDS });
  }
  useEffect(() => {
    if (seen.entering.size === 0) return;
    const t = setTimeout(() => {
      setSeen((s) => (s.entering.size ? { ...s, entering: NO_IDS } : s));
    }, ENTRANCE_WINDOW_MS);
    return () => clearTimeout(t);
  }, [seen.entering]);

  // The list scrolls with the page, so the virtualiser needs to know where it
  // starts. That moves when anything above it changes height (banners, the
  // filter row), so it is re-read whenever the page resizes.
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const update = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      setScrollMargin((prev) => (Math.abs(prev - top) < 1 ? prev : top));
    };
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const virtualizer = useWindowVirtualizer({
    count: members.length,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: OVERSCAN,
    gap: ROW_GAP,
    scrollMargin,
    getItemKey: (index) => rowId(members[index]),
  });
  const virtualRows = virtualizer.getVirtualItems();

  return (
    <div>
      <div ref={listRef} style={{ position: "relative", height: virtualizer.getTotalSize() }}>
        <AnimatePresence custom={listIds}>
          {virtualRows.map((row) => {
            const member = members[row.index];
            if (!member) return null;
            const id = rowId(member);
            return (
              <motion.div
                key={id}
                data-index={row.index}
                ref={virtualizer.measureElement}
                style={{ position: "absolute", top: row.start - scrollMargin, left: 0, width: "100%" }}
                initial={seen.entering.has(id) ? ENTER_FROM : false}
                animate={SHOWN}
                variants={{
                  exit: (stillListed?: Set<string>) =>
                    stillListed?.has(id) ? EXIT_SCROLLED : EXIT_REMOVED,
                }}
                exit="exit"
              >
                <MemberRow
                  member={member}
                  present={presentSet.has(member._id)}
                  canMark={canMark}
                  sundaySession={sundaySession}
                  onToggle={handleToggle}
                  onEdit={handleEdit}
                  onPromote={handlePromote}
                />
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {members.length === 0 && (
        <div className="text-center py-20 flex flex-col items-center gap-6">
          <p className="text-sm font-black uppercase tracking-[0.3em] opacity-20">
            {query ? "No Match" : "Registry Empty"}
          </p>

          {/* The floating add button is hidden during a search (it sits on top of
              the rows' mark buttons), so the add path lives here instead — and
              it can carry the typed name straight into the form. */}
          {query && canMark && onAddNew && (
            <button
              onClick={() => onAddNew(query)}
              className="flex items-center gap-2 px-6 py-3.5 rounded-full bg-black text-white text-[10px] font-black uppercase tracking-widest shadow-lg hover:scale-105 active:scale-95 transition-all max-w-full"
            >
              <Plus size={16} weight="bold" className="shrink-0" />
              <span className="truncate">Add “{query}” as new</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
