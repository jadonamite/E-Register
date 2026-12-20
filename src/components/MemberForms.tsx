import { useState, useEffect, useRef, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CaretDown, CaretRight, Check } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { revealField } from "@/hooks/use-viewport";

// One flattened cell row resolved from the Group tree (Team ⊃ Senior Cell ⊃ Cell).
type CellRow = { cell: string; seniorCell: string; team: string };
type Group = { _id: string; name: string; level: string; parentId?: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- member records carry extra fields (attendance, ids)
type FormValues = Record<string, any>;
type InputChange = React.ChangeEvent<HTMLInputElement>;

// The Full Hierarchy of Roles
const ROLES = ["Member", "BST", "Cell Leader", "Senior Cell Leader", "Team Lead", "Pastor"];

type Req = { key: string; label: string };

// What the server needs before it will keep a record: a name, M or F, a phone
// number, and (for members) a cell. Anything else can be filled in later.
const phoneDigits = (v: unknown) => String(v || "").replace(/\D/g, "").length;
function missingRequired(form: FormValues, needCell: boolean): Req[] {
  const out: Req[] = [];
  if (!String(form.name || "").trim()) out.push({ key: "name", label: "Full names" });
  if (form.sex !== "Male" && form.sex !== "Female") out.push({ key: "sex", label: "Sex" });
  if (phoneDigits(form.phone) < 7) out.push({ key: "phone", label: "Phone" });
  if (needCell && !String(form.cell || "").trim()) out.push({ key: "cell", label: "Cell" });
  return out;
}

const Label = ({ children, required, invalid, tight }: { children: React.ReactNode; required?: boolean; invalid?: boolean; tight?: boolean }) => (
  <label className={cn(
    "flex items-baseline gap-2 font-black uppercase ml-2 tracking-widest [text-shadow:0_1px_2px_rgba(0,0,0,0.45)]",
    tight ? "text-[10px]" : "text-[11px]",
    invalid ? "text-rose-200" : "text-white/90"
  )}>
    <span>{children}{required && <span aria-hidden className="text-white/60"> *</span>}</span>
    {invalid && <span className="text-[9px] tracking-wider normal-case font-bold text-rose-200">Required</span>}
  </label>
);

// Literal class names so Tailwind keeps them. Below `sm` every field takes the full row.
const SPAN: Record<number, string> = {
  2: "sm:col-span-2", 3: "sm:col-span-3", 4: "sm:col-span-4", 5: "sm:col-span-5", 6: "sm:col-span-6",
  8: "sm:col-span-8", 9: "sm:col-span-9", 12: "sm:col-span-12",
};

// A labelled field. `data-field` lets the scroll-into-view logic show the label with its input;
// `data-field-key` lets the form jump to a required field that is still empty.
const Field = ({ span, label, children, className, fieldKey, required, invalid, tight }: {
  span: number; label: string; children: ReactNode; className?: string;
  fieldKey?: string; required?: boolean; invalid?: boolean; tight?: boolean;
}) => (
  <div data-field data-field-key={fieldKey} className={cn("col-span-full", tight ? "space-y-1" : "space-y-1.5", SPAN[span], className)}>
    <Label required={required} invalid={invalid} tight={tight}>{label}</Label>
    {children}
  </div>
);

const GlassInput = ({ tight, invalid, className, ...props }: React.ComponentProps<"input"> & { tight?: boolean; invalid?: boolean }) => (
  <Input
    {...props}
    aria-invalid={invalid || undefined}
    className={cn(
      "px-5 rounded-2xl border border-white/20 bg-white/[0.12] focus:bg-white/[0.22] text-white placeholder:text-white/45 caret-white transition-all ring-0 focus-visible:border-white/40 focus-visible:ring-2 focus-visible:ring-white/30 text-sm font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]",
      "aria-invalid:border-rose-300/80 aria-invalid:ring-2 aria-invalid:ring-rose-300/40",
      tight ? "h-11" : "h-12",
      className
    )}
  />
);

// M / F. Starts empty on a new entry so nobody is saved as Male by default.
// Tapping keeps the keyboard open (no focus change), so typing carries on.
const PillToggle = ({ value, onChange, tight, invalid }: { value: string, onChange: (val: string) => void; tight?: boolean; invalid?: boolean }) => {
  const isMale = value === "Male";
  const isFemale = value === "Female";
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div
      role="radiogroup"
      aria-label="Sex"
      className={cn(
        "relative w-full bg-white/[0.08] rounded-full p-1 flex items-center border shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]",
        tight ? "h-11" : "h-12",
        invalid ? "border-rose-300/80 ring-2 ring-rose-300/40" : "border-white/20"
      )}
    >
      {(isMale || isFemale) && (
        <motion.div
          className="absolute top-1 bottom-1 left-1 w-[calc(50%-0.25rem)] bg-white rounded-full shadow-md z-0"
          initial={false}
          animate={{ x: isMale ? 0 : "100%" }}
          transition={{ type: "spring", stiffness: 400, damping: 30 }}
        />
      )}
      {(["Male", "Female"] as const).map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={value === s}
          onMouseDown={keepFocus}
          onClick={() => onChange(s)}
          className={cn(
            "relative z-10 flex-1 h-full rounded-full text-[11px] font-black transition-colors",
            value === s ? "text-zinc-950" : "text-white/75"
          )}
        >
          {s === "Male" ? "M" : "F"}
        </button>
      ))}
    </div>
  );
};

// A suggestion list under a typeable field. Scrolls itself into view when it opens,
// so it isn't hidden behind the keyboard or the bottom of the form.
const Suggestions = ({ open, children, tight }: { open: boolean; children: ReactNode; tight?: boolean }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) revealField(ref.current, 80);
  }, [open]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div ref={ref} data-reveal initial={{ opacity: 0, y: -5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }}
          className={cn(
            "absolute top-[calc(100%+8px)] left-0 w-full bg-white rounded-2xl shadow-2xl z-[100] border border-zinc-100 py-2 overflow-y-auto overscroll-contain",
            tight ? "max-h-[132px]" : "max-h-[200px]"
          )}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
};

const SuggestionRow = ({ label, selected, onPick }: { label: string; selected: boolean; onPick: () => void }) => (
  <button type="button" onClick={onPick}
    className="w-full px-5 py-3 text-left text-sm font-bold text-zinc-700 hover:bg-zinc-50 flex items-center justify-between"
  >
    {label} {selected && <Check weight="bold" className="text-emerald-500" />}
  </button>
);

type FormProps = {
  onSubmit: (data: FormValues) => void;
  saving?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  // Name carried over from a fruitless search, so the entry isn't retyped.
  prefillName?: string;
  // Phones and tablets: the form is a full-screen panel in two steps.
  stepped?: boolean;
  step?: number;
  onStepChange?: (step: number) => void;
  // Shown above the fields of step 1 (the Existing / First-timer switch).
  top?: ReactNode;
  // Shown under the fields of the last step (the delete button when editing).
  bottom?: ReactNode;
  // The visible area is small because the keyboard is open.
  tight?: boolean;
  // Very little height (landscape with the keyboard up): the header folds into
  // the button bar and, on wide screens, step 1 sits on a single row.
  squeeze?: boolean;
  // Close/back and the step dots, shown at the start of the bar when squeezed.
  barLead?: ReactNode;
};

type ShellProps = Pick<FormProps, "stepped" | "step" | "onStepChange" | "top" | "bottom" | "tight" | "squeeze" | "barLead" | "saving"> & {
  basics: ReactNode;
  details: ReactNode;
  gapY: string;
  submitLabel: string;
  missing: Req[];
  // Marks the empty required fields in red.
  onShowMissing: () => void;
  onSave: () => void;
};

const SaveButton = ({ onClick, saving, label, className, blocked }: { onClick: () => void; saving?: boolean; label: string; className?: string; blocked?: boolean }) => (
  <Button onClick={onClick} disabled={saving} aria-disabled={blocked || undefined}
    className={cn(
      "w-full h-16 rounded-full bg-white text-zinc-950 hover:bg-white/90 text-lg font-black shadow-[0_10px_30px_-10px_rgba(0,0,0,0.5),inset_0_-2px_0_rgba(0,0,0,0.08)] transition-all active:scale-[0.98] disabled:opacity-60",
      blocked && "opacity-45 hover:bg-white active:scale-100",
      className
    )}
  >
    {saving ? "Saving..." : label}
  </Button>
);

const listMissing = (missing: Req[]) => {
  const names = missing.map((m) => m.label);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
};

/**
 * Lays a form out either as one card (computers) or, on phones and tablets, as
 * two steps: the basics, then the details. The step's button bar sits at the
 * bottom of the panel, which ends at the top of the keyboard.
 *
 * Save and Next stay greyed until the required fields are filled in; tapping
 * one anyway marks what is missing and jumps to it.
 */
const FormShell = ({ stepped, step = 0, onStepChange, top, bottom, tight, squeeze, barLead, saving, basics, details, gapY, submitLabel, missing, onShowMissing, onSave }: ShellProps) => {
  const fieldsRef = useRef<HTMLDivElement>(null);
  const blocked = missing.length > 0;

  // The keyboard's Enter key says "next" and moves to the next box; on the last
  // box it says "done" and closes the keyboard.
  useEffect(() => {
    const inputs = fieldsRef.current?.querySelectorAll<HTMLInputElement>("input:not([disabled])");
    inputs?.forEach((el, i) => el.setAttribute("enterkeyhint", i === inputs.length - 1 ? "done" : "next"));
  });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || !fieldsRef.current) return;
    e.preventDefault();
    const inputs = Array.from(fieldsRef.current.querySelectorAll<HTMLInputElement>("input:not([disabled])"));
    const next = inputs[inputs.indexOf(el) + 1];
    if (next) next.focus();
    else el.blur();
  };

  // Jump to the first empty required field (back to step 1 if needed).
  const showMissing = () => {
    onShowMissing();
    const first = missing[0];
    if (!first) return;
    const go = () => {
      const wrap = fieldsRef.current?.querySelector<HTMLElement>(`[data-field-key="${first.key}"]`);
      const input = wrap?.querySelector<HTMLInputElement>("input");
      if (input) input.focus();
      else wrap?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    if (stepped && step !== 0) {
      onStepChange?.(0);
      window.setTimeout(go, 80);
    } else go();
  };

  const save = () => (blocked ? showMissing() : onSave());
  const next = () => (blocked ? showMissing() : onStepChange?.(1));
  const hint = blocked ? `Still needed: ${listMissing(missing)}` : "";

  if (!stepped) {
    return (
      <div ref={fieldsRef} onKeyDown={onKeyDown} className={cn("grid grid-cols-1 sm:grid-cols-12 gap-x-4", gapY)}>
        {basics}
        {details}
        <div className="col-span-full mt-4 space-y-2">
          <SaveButton onClick={save} saving={saving} label={submitLabel} blocked={blocked} />
          {hint && <p className="text-center text-[11px] font-bold text-white/75">{hint}</p>}
        </div>
      </div>
    );
  }

  const btnH = squeeze ? "h-10" : tight ? "h-11" : "h-14";

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div key={step} ref={fieldsRef} onKeyDown={onKeyDown} data-scroll-body
        className={cn("flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-8", squeeze ? "pt-2 pb-3" : "pt-1 pb-6")}
      >
        {step === 0 && top && (squeeze ? <div className="sm:hidden">{top}</div> : top)}
        <div className={cn("grid grid-cols-1 sm:grid-cols-12 gap-x-4", squeeze ? "gap-y-3" : gapY)}>
          {step === 0 ? basics : details}
        </div>
        {step === 1 && bottom}
      </div>

      <div className={cn(
        "shrink-0 px-4 sm:px-8 border-t border-white/15 bg-white/[0.06]",
        squeeze ? "py-1.5" : tight ? "py-2" : "pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      )}>
        {hint && !squeeze && <p className="text-center text-[11px] font-bold text-white/75 mb-2 truncate">{hint}</p>}
        <div className="flex items-center gap-2 sm:gap-3">
          {squeeze && barLead}
          {squeeze && step === 0 && top && <div className="hidden sm:block shrink-0 [&>div]:mb-0">{top}</div>}
          {squeeze && <p className="hidden md:block flex-1 min-w-0 truncate text-[11px] font-bold text-white/75 text-right">{hint}</p>}
          {step === 0 ? (
            <>
              <button type="button" onClick={save} disabled={saving} aria-disabled={blocked || undefined}
                className={cn(
                  "shrink-0 px-6 rounded-full text-[11px] font-black uppercase tracking-widest text-white bg-white/[0.14] border border-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-white/[0.22] transition-all disabled:opacity-40",
                  blocked && "opacity-45 hover:bg-white/[0.14]",
                  squeeze && "ml-auto md:ml-0",
                  btnH
                )}
              >
                {saving ? "Saving..." : "Save"}
              </button>
              <Button onClick={next} disabled={saving} aria-disabled={blocked || undefined}
                className={cn(
                  "rounded-full bg-white text-zinc-950 hover:bg-white/90 text-base font-black shadow-[0_10px_30px_-10px_rgba(0,0,0,0.5)] transition-all active:scale-[0.98] disabled:opacity-60",
                  squeeze ? "w-40 sm:w-48" : "flex-1",
                  blocked && "opacity-45 hover:bg-white active:scale-100",
                  btnH
                )}
              >
                Next <CaretRight weight="bold" />
              </Button>
            </>
          ) : (
            <SaveButton onClick={save} saving={saving} label={submitLabel} blocked={blocked}
              className={cn("text-base", btnH, squeeze && "w-auto flex-1 md:flex-none md:w-64 ml-auto")}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export const ExistingForm = ({ onSubmit, initialData, saving, onDirtyChange, prefillName, ...layout }: FormProps & { initialData?: FormValues }) => {
  const [form, setForm] = useState<FormValues>(initialData || {
    name: prefillName || "", phone: "", sex: "", cell: "", seniorCell: "", team: "", schoolDept: "", churchDept: "", level: "", role: "Member", status: "Member"
  });
  const [dropdowns, setDropdowns] = useState({ cell: false, role: false });
  const [hierarchy, setHierarchy] = useState<CellRow[]>([]);
  // Set once someone taps Save or Next with a required field still empty.
  const [showErrors, setShowErrors] = useState(false);

  // Baseline captured on mount; the modal uses this to guard accidental discard.
  const baseline = useRef(JSON.stringify(form));
  useEffect(() => {
    onDirtyChange?.(JSON.stringify(form) !== baseline.current);
  }, [form, onDirtyChange]);

  // Load the registered structure and flatten it to cell → seniorCell → team.
  useEffect(() => {
    fetch("/api/hierarchy")
      .then(r => r.json())
      .then((groups: Group[]) => {
        const byId: Record<string, Group> = Object.fromEntries(groups.map(g => [g._id, g]));
        const rows = groups
          .filter(g => g.level === "CELL")
          .map((cell) => {
            const seniorCell = cell.parentId ? byId[cell.parentId] : null;
            const team = seniorCell?.parentId ? byId[seniorCell.parentId] : null;
            return { cell: cell.name, seniorCell: seniorCell?.name || "", team: team?.name || "" };
          })
          .sort((a, b) => a.cell.localeCompare(b.cell));
        setHierarchy(rows);
      })
      .catch(() => {});
  }, []);

  // Auto-fill Logic for Hierarchy
  useEffect(() => {
    const match = hierarchy.find(h => h.cell.toLowerCase() === (form.cell || "").toLowerCase());
    if (match) {
      setForm((prev) => ({ ...prev, seniorCell: match.seniorCell, team: match.team }));
    }
  }, [form.cell, hierarchy]);

  // Combobox Filtering Logic: Show all if input is focused but empty/default, otherwise filter.
  // form.cell can be undefined here (e.g. a first-timer just promoted arrives with no cell yet).
  const filteredCells = !form.cell
    ? hierarchy
    : hierarchy.filter(h => h.cell.toLowerCase().includes(form.cell.toLowerCase()));

  const filteredRoles = (form.role === "" || form.role === "Member")
    ? ROLES
    : ROLES.filter(r => r.toLowerCase().includes(form.role.toLowerCase()));

  const set = (key: string) => (e: InputChange) => setForm({ ...form, [key]: e.target.value });
  const editing = !!initialData;

  // The server refuses a member without a cell; a first-timer being edited needs none.
  const missing = missingRequired(form, form.status !== "FirstTimer");
  const bad = (key: string) => showErrors && missing.some((m) => m.key === key);
  const { tight, squeeze } = layout;
  // Landscape with the keyboard up: name, sex, phone and cell on one row.
  const row = !!(layout.stepped && squeeze);

  // Step 1 holds everything needed to save a member.
  const basics = (
    <>
      <Field span={row ? 4 : 9} label="Full Names" fieldKey="name" required invalid={bad("name")} tight={tight}>
        <GlassInput value={form.name} onChange={set("name")} placeholder="David Olatunji..." autoCapitalize="words" autoComplete="off" tight={tight} invalid={bad("name")} />
      </Field>
      <Field span={row ? 2 : 3} label="Sex" fieldKey="sex" required invalid={bad("sex")} tight={tight}>
        <PillToggle value={form.sex} onChange={(val) => setForm({...form, sex: val})} tight={tight} invalid={bad("sex")} />
      </Field>
      <Field span={row ? 3 : 6} label="Phone Number" fieldKey="phone" required invalid={bad("phone")} tight={tight}>
        <GlassInput value={form.phone} onChange={set("phone")} type="tel" inputMode="tel" autoComplete="off" tight={tight} invalid={bad("phone")} />
      </Field>
      <Field span={row ? 3 : 6} label="Cell Name" className="relative" fieldKey="cell" required={form.status !== "FirstTimer"} invalid={bad("cell")} tight={tight}>
        <div className="relative">
          <GlassInput
            value={form.cell}
            onChange={(e: InputChange) => { setForm({...form, cell: e.target.value}); setDropdowns({...dropdowns, cell: true}); }}
            onFocus={() => setDropdowns({...dropdowns, cell: true})}
            onBlur={() => setTimeout(() => setDropdowns({...dropdowns, cell: false}), 200)}
            // Enter with a single match left picks it.
            onKeyDown={(e) => {
              if (e.key === "Enter" && filteredCells.length === 1 && form.cell !== filteredCells[0].cell) {
                setForm({ ...form, cell: filteredCells[0].cell });
              }
            }}
            autoComplete="off"
            tight={tight}
            invalid={bad("cell")}
          />
          <CaretDown size={16} className="absolute right-5 top-1/2 -translate-y-1/2 text-white/60 pointer-events-none" />
          <Suggestions open={dropdowns.cell && filteredCells.length > 0} tight={squeeze}>
            {filteredCells.map(h => (
              <SuggestionRow key={h.cell} label={h.cell} selected={form.cell === h.cell} onPick={() => setForm({...form, cell: h.cell})} />
            ))}
          </Suggestions>
        </div>
      </Field>
    </>
  );

  const details = (
    <>
      {/* Manual Hierarchy Overrides & Academic Level */}
      <Field span={4} label="Senior Cell" tight={tight}>
        <GlassInput value={form.seniorCell} onChange={set("seniorCell")} tight={tight} />
      </Field>
      <Field span={4} label="Team" tight={tight}>
        <GlassInput value={form.team} onChange={set("team")} tight={tight} />
      </Field>
      <Field span={4} label="Level" tight={tight}>
        <GlassInput value={form.level} onChange={set("level")} tight={tight} />
      </Field>

      {/* Typeable Role Combobox & Departments */}
      <Field span={6} label="Role" className="relative" tight={tight}>
        <div className="relative">
          <GlassInput
            value={form.role}
            onChange={(e: InputChange) => { setForm({...form, role: e.target.value}); setDropdowns({...dropdowns, role: true}); }}
            onFocus={() => setDropdowns({...dropdowns, role: true})}
            onBlur={() => setTimeout(() => setDropdowns({...dropdowns, role: false}), 200)}
            autoComplete="off"
            tight={tight}
          />
          <CaretDown size={16} className="absolute right-5 top-1/2 -translate-y-1/2 text-white/60 pointer-events-none" />
          <Suggestions open={dropdowns.role && filteredRoles.length > 0} tight={squeeze}>
            {filteredRoles.map(r => (
              <SuggestionRow key={r} label={r} selected={form.role === r} onPick={() => setForm({...form, role: r})} />
            ))}
          </Suggestions>
        </div>
      </Field>
      <Field span={3} label="Church Dept" tight={tight}>
        <GlassInput value={form.churchDept} onChange={set("churchDept")} tight={tight} />
      </Field>
      <Field span={3} label="School Dept" tight={tight}>
        <GlassInput value={form.schoolDept} onChange={set("schoolDept")} tight={tight} />
      </Field>
    </>
  );

  return (
    <FormShell
      {...layout}
      saving={saving}
      basics={basics}
      details={details}
      gapY="gap-y-5"
      submitLabel={editing ? "Update Member" : "Confirm Entry"}
      missing={missing}
      onShowMissing={() => setShowErrors(true)}
      onSave={() => onSubmit(form)}
    />
  );
};

export const FirstTimerForm = ({ onSubmit, saving, onDirtyChange, prefillName, ...layout }: FormProps) => {
  const [form, setForm] = useState<FormValues>({
    name: prefillName || "", sex: "", birthday: "", schoolDept: "", level: "", address: "",
    phone: "", email: "", invitedBy: "", isMember: "No", visitDate: "", status: "FirstTimer"
  });
  const [showErrors, setShowErrors] = useState(false);

  const baseline = useRef(JSON.stringify(form));
  useEffect(() => {
    onDirtyChange?.(JSON.stringify(form) !== baseline.current);
  }, [form, onDirtyChange]);

  const set = (key: string) => (e: InputChange) => setForm({ ...form, [key]: e.target.value });

  const missing = missingRequired(form, false);
  const bad = (key: string) => showErrors && missing.some((m) => m.key === key);
  const { tight, squeeze, stepped } = layout;
  const row = !!(stepped && squeeze);

  // Step 1 is what's needed to welcome someone at the door; the rest can wait.
  const basics = (
    <>
      <Field span={row ? 6 : 9} label="Full Names" fieldKey="name" required invalid={bad("name")} tight={tight}>
        <GlassInput value={form.name} onChange={set("name")} autoCapitalize="words" autoComplete="off" tight={tight} invalid={bad("name")} />
      </Field>
      <Field span={row ? 2 : 3} label="Sex" fieldKey="sex" required invalid={bad("sex")} tight={tight}>
        <PillToggle value={form.sex} onChange={(val) => setForm({...form, sex: val})} tight={tight} invalid={bad("sex")} />
      </Field>
      <Field span={row ? 4 : stepped ? 12 : 4} label="Phone" fieldKey="phone" required invalid={bad("phone")} tight={tight}>
        <GlassInput value={form.phone} onChange={set("phone")} type="tel" inputMode="tel" autoComplete="off" tight={tight} invalid={bad("phone")} />
      </Field>
    </>
  );

  const details = (
    <>
      <Field span={stepped ? 8 : 5} label="Email" tight={tight}>
        <GlassInput value={form.email} onChange={set("email")} type="email" inputMode="email" autoCapitalize="none" tight={tight} />
      </Field>
      <Field span={stepped ? 4 : 3} label="Birthday" tight={tight}>
        <GlassInput value={form.birthday} onChange={set("birthday")} placeholder="DD/MM" tight={tight} />
      </Field>
      <Field span={12} label="Address in School" tight={tight}>
        <GlassInput value={form.address} onChange={set("address")} tight={tight} />
      </Field>
      <Field span={6} label="Invited By" tight={tight}>
        <GlassInput value={form.invitedBy} onChange={set("invitedBy")} tight={tight} />
      </Field>
      <Field span={3} label="Level" tight={tight}>
        <GlassInput value={form.level} onChange={set("level")} tight={tight} />
      </Field>
      <Field span={3} label="Member?" tight={tight}>
        <GlassInput value={form.isMember} onChange={set("isMember")} tight={tight} />
      </Field>
      <Field span={12} label="Visit Preference" tight={tight}>
        <GlassInput value={form.visitDate} onChange={set("visitDate")} tight={tight} />
      </Field>
    </>
  );

  return (
    <FormShell
      {...layout}
      saving={saving}
      basics={basics}
      details={details}
      gapY="gap-y-4"
      submitLabel="Welcome First-Timer"
      missing={missing}
      onShowMissing={() => setShowErrors(true)}
      onSave={() => onSubmit(form)}
    />
  );
};
