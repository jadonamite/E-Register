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

const Label = ({ children }: { children: React.ReactNode }) => (
  <label className="text-[11px] font-black text-zinc-950 uppercase ml-2 tracking-widest drop-shadow-[0_1px_1px_rgba(255,255,255,0.5)]">
    {children}
  </label>
);

// Literal class names so Tailwind keeps them. Below `sm` every field takes the full row.
const SPAN: Record<number, string> = {
  3: "sm:col-span-3", 4: "sm:col-span-4", 5: "sm:col-span-5", 6: "sm:col-span-6",
  8: "sm:col-span-8", 9: "sm:col-span-9", 12: "sm:col-span-12",
};

// A labelled field. `data-field` lets the scroll-into-view logic show the label with its input.
const Field = ({ span, label, children, className }: { span: number; label: string; children: ReactNode; className?: string }) => (
  <div data-field className={cn("col-span-full space-y-1.5", SPAN[span], className)}>
    <Label>{label}</Label>
    {children}
  </div>
);

const GlassInput = (props: React.ComponentProps<"input">) => (
  <Input
    {...props}
    className="h-12 px-5 rounded-2xl border-none bg-white/40 focus:bg-white/80 text-zinc-950 placeholder:text-zinc-500 transition-all ring-0 focus-visible:ring-2 focus-visible:ring-black/10 text-sm font-bold shadow-inner"
  />
);

const PillToggle = ({ value, onChange }: { value: string, onChange: (val: string) => void }) => {
  const isMale = value === "Male";
  return (
    <div
      onClick={() => onChange(isMale ? "Female" : "Male")}
      className="relative w-full h-12 bg-black/10 rounded-full p-1.5 flex items-center cursor-pointer border border-white/20 shadow-inner"
    >
      <motion.div
        className="absolute h-9 w-[45%] bg-white rounded-full shadow-md z-0"
        animate={{ x: isMale ? 0 : "110%" }}
        transition={{ type: "spring", stiffness: 400, damping: 30 }}
      />
      <span className={cn("relative z-10 flex-1 text-center text-[10px] font-black transition-colors", isMale ? "text-black" : "text-zinc-400")}>M</span>
      <span className={cn("relative z-10 flex-1 text-center text-[10px] font-black transition-colors", !isMale ? "text-black" : "text-zinc-400")}>F</span>
    </div>
  );
};

// A suggestion list under a typeable field. Scrolls itself into view when it opens,
// so it isn't hidden behind the keyboard or the bottom of the form.
const Suggestions = ({ open, children }: { open: boolean; children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) revealField(ref.current, 80);
  }, [open]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div ref={ref} data-reveal initial={{ opacity: 0, y: -5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }}
          className="absolute top-[calc(100%+8px)] left-0 w-full bg-white rounded-2xl shadow-2xl z-[100] border border-zinc-100 py-2 max-h-[200px] overflow-y-auto overscroll-contain"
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
};

type ShellProps = Pick<FormProps, "stepped" | "step" | "onStepChange" | "top" | "bottom" | "tight" | "saving"> & {
  basics: ReactNode;
  details: ReactNode;
  gapY: string;
  submitLabel: string;
  skipLabel: string;
  onSave: () => void;
};

const SaveButton = ({ onClick, saving, label, className }: { onClick: () => void; saving?: boolean; label: string; className?: string }) => (
  <Button onClick={onClick} disabled={saving}
    className={cn("w-full h-16 rounded-full bg-zinc-950 text-white hover:bg-black text-lg font-black shadow-2xl transition-all active:scale-[0.98] disabled:opacity-60", className)}
  >
    {saving ? "Saving..." : label}
  </Button>
);

/**
 * Lays a form out either as one card (computers) or, on phones and tablets, as
 * two steps: the basics, then the details. The step's button bar sits at the
 * bottom of the panel, which ends at the top of the keyboard.
 */
const FormShell = ({ stepped, step = 0, onStepChange, top, bottom, tight, saving, basics, details, gapY, submitLabel, skipLabel, onSave }: ShellProps) => {
  if (!stepped) {
    return (
      <div className={cn("grid grid-cols-1 sm:grid-cols-12 gap-x-4", gapY)}>
        {basics}
        {details}
        <div className="col-span-full mt-4">
          <SaveButton onClick={onSave} saving={saving} label={submitLabel} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div key={step} data-scroll-body className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-8 pt-1 pb-6">
        {step === 0 && top}
        <div className={cn("grid grid-cols-1 sm:grid-cols-12 gap-x-4", gapY)}>
          {step === 0 ? basics : details}
        </div>
        {step === 1 && bottom}
      </div>

      <div className={cn(
        "shrink-0 flex items-center gap-3 px-5 sm:px-8 border-t border-white/30 bg-white/30 backdrop-blur-xl",
        tight ? "py-2" : "pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      )}>
        {step === 0 ? (
          <>
            <button type="button" onClick={onSave} disabled={saving}
              className={cn("shrink-0 px-5 rounded-full text-[11px] font-black uppercase tracking-widest text-zinc-900 bg-white/40 hover:bg-white/70 transition-all disabled:opacity-40", tight ? "h-11" : "h-14")}
            >
              {saving ? "Saving..." : skipLabel}
            </button>
            <Button onClick={() => onStepChange?.(1)} disabled={saving}
              className={cn("flex-1 rounded-full bg-zinc-950 text-white hover:bg-black text-base font-black shadow-2xl transition-all active:scale-[0.98] disabled:opacity-60", tight ? "h-11" : "h-14")}
            >
              Next <CaretRight weight="bold" />
            </Button>
          </>
        ) : (
          <SaveButton onClick={onSave} saving={saving} label={submitLabel} className={cn("text-base", tight ? "h-11" : "h-14")} />
        )}
      </div>
    </div>
  );
};

export const ExistingForm = ({ onSubmit, initialData, saving, onDirtyChange, prefillName, ...layout }: FormProps & { initialData?: FormValues }) => {
  const [form, setForm] = useState<FormValues>(initialData || {
    name: prefillName || "", phone: "", sex: "Male", cell: "", seniorCell: "", team: "", schoolDept: "", churchDept: "", level: "", role: "Member", status: "Member"
  });
  const [dropdowns, setDropdowns] = useState({ cell: false, role: false });
  const [hierarchy, setHierarchy] = useState<CellRow[]>([]);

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

  // Step 1 holds everything needed to save a member: the server refuses a member without a cell.
  const basics = (
    <>
      <Field span={9} label="Full Names">
        <GlassInput value={form.name} onChange={set("name")} placeholder="David Olatunji..." autoCapitalize="words" enterKeyHint="next" />
      </Field>
      <Field span={3} label="Sex">
        <PillToggle value={form.sex} onChange={(val) => setForm({...form, sex: val})} />
      </Field>
      <Field span={6} label="Phone Number">
        <GlassInput value={form.phone} onChange={set("phone")} type="tel" inputMode="tel" enterKeyHint="next" />
      </Field>
      <Field span={6} label="Cell Name" className="relative">
        <div className="relative">
          <GlassInput
            value={form.cell}
            onChange={(e: InputChange) => { setForm({...form, cell: e.target.value}); setDropdowns({...dropdowns, cell: true}); }}
            onFocus={() => setDropdowns({...dropdowns, cell: true})}
            onBlur={() => setTimeout(() => setDropdowns({...dropdowns, cell: false}), 200)}
            autoComplete="off"
          />
          <CaretDown size={16} className="absolute right-5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
          <Suggestions open={dropdowns.cell && filteredCells.length > 0}>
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
      <Field span={4} label="Senior Cell">
        <GlassInput value={form.seniorCell} onChange={set("seniorCell")} />
      </Field>
      <Field span={4} label="Team">
        <GlassInput value={form.team} onChange={set("team")} />
      </Field>
      <Field span={4} label="Level">
        <GlassInput value={form.level} onChange={set("level")} />
      </Field>

      {/* Typeable Role Combobox & Departments */}
      <Field span={6} label="Role" className="relative">
        <div className="relative">
          <GlassInput
            value={form.role}
            onChange={(e: InputChange) => { setForm({...form, role: e.target.value}); setDropdowns({...dropdowns, role: true}); }}
            onFocus={() => setDropdowns({...dropdowns, role: true})}
            onBlur={() => setTimeout(() => setDropdowns({...dropdowns, role: false}), 200)}
            autoComplete="off"
          />
          <CaretDown size={16} className="absolute right-5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
          <Suggestions open={dropdowns.role && filteredRoles.length > 0}>
            {filteredRoles.map(r => (
              <SuggestionRow key={r} label={r} selected={form.role === r} onPick={() => setForm({...form, role: r})} />
            ))}
          </Suggestions>
        </div>
      </Field>
      <Field span={3} label="Church Dept">
        <GlassInput value={form.churchDept} onChange={set("churchDept")} />
      </Field>
      <Field span={3} label="School Dept">
        <GlassInput value={form.schoolDept} onChange={set("schoolDept")} />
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
      skipLabel={editing ? "Save now" : "Skip for now"}
      onSave={() => onSubmit(form)}
    />
  );
};

export const FirstTimerForm = ({ onSubmit, saving, onDirtyChange, prefillName, ...layout }: FormProps) => {
  const [form, setForm] = useState<FormValues>({
    name: prefillName || "", sex: "Male", birthday: "", schoolDept: "", level: "", address: "",
    phone: "", email: "", invitedBy: "", isMember: "No", visitDate: "", status: "FirstTimer"
  });

  const baseline = useRef(JSON.stringify(form));
  useEffect(() => {
    onDirtyChange?.(JSON.stringify(form) !== baseline.current);
  }, [form, onDirtyChange]);

  const set = (key: string) => (e: InputChange) => setForm({ ...form, [key]: e.target.value });

  // Step 1 is what's needed to welcome someone at the door; the rest can wait.
  const basics = (
    <>
      <Field span={9} label="Full Names">
        <GlassInput value={form.name} onChange={set("name")} autoCapitalize="words" enterKeyHint="next" />
      </Field>
      <Field span={3} label="Sex">
        <PillToggle value={form.sex} onChange={(val) => setForm({...form, sex: val})} />
      </Field>
      <Field span={layout.stepped ? 12 : 4} label="Phone">
        <GlassInput value={form.phone} onChange={set("phone")} type="tel" inputMode="tel" enterKeyHint={layout.stepped ? "done" : "next"} />
      </Field>
    </>
  );

  const details = (
    <>
      <Field span={layout.stepped ? 8 : 5} label="Email">
        <GlassInput value={form.email} onChange={set("email")} type="email" inputMode="email" autoCapitalize="none" />
      </Field>
      <Field span={layout.stepped ? 4 : 3} label="Birthday">
        <GlassInput value={form.birthday} onChange={set("birthday")} placeholder="DD/MM" />
      </Field>
      <Field span={12} label="Address in School">
        <GlassInput value={form.address} onChange={set("address")} />
      </Field>
      <Field span={6} label="Invited By">
        <GlassInput value={form.invitedBy} onChange={set("invitedBy")} />
      </Field>
      <Field span={3} label="Level">
        <GlassInput value={form.level} onChange={set("level")} />
      </Field>
      <Field span={3} label="Member?">
        <GlassInput value={form.isMember} onChange={set("isMember")} />
      </Field>
      <Field span={12} label="Visit Preference">
        <GlassInput value={form.visitDate} onChange={set("visitDate")} />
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
      skipLabel="Skip for now"
      onSave={() => onSubmit(form)}
    />
  );
};
