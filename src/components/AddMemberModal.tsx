"use client";

import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { X, Trash, ArrowLeft } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "framer-motion";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import * as VisuallyHidden from "@radix-ui/react-visually-hidden";
import { useConfirm } from "@/components/ui/confirm";
import { cn } from "@/lib/utils";
import { revealField, useCompactScreen, useVisibleViewport } from "@/hooks/use-viewport";
import { ExistingForm, FirstTimerForm } from "./MemberForms";
import { SuccessCheck } from "./SuccessCheck";

interface AddMemberModalProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- member records are untyped across the app
  onAdd: (data: any) => Promise<void> | void;
  onDelete?: (id: string) => Promise<void> | void;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- member records are untyped across the app
  initialData?: any;
  // Seeds a fresh entry's name (opened from a search that found nobody).
  prefillName?: string;
}

const STEP_NAMES = ["The basics", "More details"];

export const AddMemberModal = ({
  onAdd,
  onDelete,
  isOpen,
  onOpenChange,
  initialData,
  prefillName
}: AddMemberModalProps) => {
  const confirm = useConfirm();
  const [mode, setMode] = useState("existing");
  const [step, setStep] = useState(0);
  const [showSuccess, setShowSuccess] = useState(false);
  const [saving, setSaving] = useState(false);
  // Reported by the active form: true when it holds unsaved input.
  const [isDirty, setIsDirty] = useState(false);

  // Phones and tablets get a full-screen form in two steps (like Rexion's setup
  // screens); computers keep the floating card with every field at once.
  const stepped = useCompactScreen();
  const view = useVisibleViewport(isOpen && stepped);
  // Landscape tablet with the keyboard up leaves only ~200px: the header folds
  // into the button bar and step 1 lines up on one row.
  const squeeze = stepped && view.height !== null && view.height < 440;

  // Always land on the "existing" tab, first step, when (re)opening.
  useEffect(() => {
    setMode("existing");
    setStep(0);
  }, [initialData, isOpen]);

  // Once the keyboard has finished opening (the visible area changed), bring
  // the field being typed in back into view above it.
  useEffect(() => {
    if (isOpen && typeof document !== "undefined") revealField(document.activeElement, 30);
  }, [view.height, isOpen]);

  const changeMode = (next: string) => {
    setMode(next);
    setStep(0);
  };

  // Explicit close (X). A half-filled form is only discarded on confirmation,
  // so a mis-tap can never wipe data. Outside-click / Esc are blocked below.
  const requestClose = async () => {
    if (saving) return;
    if (isDirty) {
      const ok = await confirm({
        title: "Discard changes?",
        message: "Your unsaved input will be lost.",
        tone: "danger",
        confirmText: "Discard",
        cancelText: "Keep editing",
      });
      if (!ok) return;
    }
    onOpenChange(false);
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- member records are untyped across the app
  const handleSuccess = async (formData: any) => {
    if (saving) return;
    setSaving(true);
    try {
      // Await the real save. The hook rejects on failure (and toasts the
      // reason), so the success animation only runs when the record persisted.
      await onAdd(formData);
      setShowSuccess(true);
      setTimeout(() => {
        setShowSuccess(false);
        onOpenChange(false);
      }, 1500);
    } catch {
      // Save failed — keep the modal open with the user's input intact.
    } finally {
      setSaving(false);
    }
  };

  // A first-timer just promoted arrives with status "Member" but no cell yet.
  const isConverting = !!initialData && initialData.status === "Member" && !initialData.cell;

  // Permanent removal — double-guarded: typed confirmation of the member's name.
  const requestDelete = async () => {
    if (saving || !onDelete || !initialData?._id) return;
    const typed = await confirm({
      title: "Delete member?",
      message: `${initialData.name} and their entire attendance history will be permanently removed. Type the name to confirm.`,
      tone: "danger",
      confirmText: "Delete forever",
      cancelText: "Keep member",
      input: {
        placeholder: initialData.name,
        validate: (v) =>
          v.trim().toLowerCase() === String(initialData.name).trim().toLowerCase()
            ? null
            : "Name doesn't match",
      },
    });
    if (typed === null || typed === false) return;
    setSaving(true);
    try {
      await onDelete(initialData._id);
      onOpenChange(false);
    } catch {
      // Hook already toasted the failure; keep the modal open.
    } finally {
      setSaving(false);
    }
  };

  const title = isConverting ? "Convert to member" : initialData ? "Update info" : mode === "existing" ? "New member" : "New first timer";
  const subtitle = isConverting ? `Assign ${initialData.name} a cell` : initialData ? `Editing: ${initialData.name}` : "Central Registry";

  const tabs = !initialData && (
    <TabsList className="bg-white/10 p-1 h-auto rounded-full border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]">
      <TabsTrigger value="existing" className="rounded-full px-4 sm:px-6 py-2 text-[10px] font-black text-white/75 data-[state=active]:bg-white data-[state=active]:text-black">MEMBER</TabsTrigger>
      <TabsTrigger value="new" className="rounded-full px-4 sm:px-6 py-2 text-[10px] font-black text-white/75 data-[state=active]:bg-white data-[state=active]:text-black">FIRST-TIMER</TabsTrigger>
    </TabsList>
  );

  const deleteButton = onDelete && initialData?._id && (
    <div className="mt-8 pt-6 border-t border-white/15 flex justify-center">
      <button
        onClick={requestDelete}
        disabled={saving}
        className="flex items-center gap-2 px-5 py-2.5 rounded-full text-[10px] font-black uppercase tracking-widest text-rose-200 bg-rose-500/10 hover:text-white hover:bg-red-500 border border-rose-300/50 hover:border-red-500 transition-all disabled:opacity-40"
      >
        <Trash size={14} weight="bold" /> Delete from database
      </button>
    </div>
  );

  const closeOrBack = (
    <button
      onClick={step === 1 ? () => setStep(0) : requestClose}
      aria-label={step === 1 ? "Back" : "Close"}
      className="w-10 h-10 shrink-0 rounded-full bg-white/[0.14] border border-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-white/25 flex items-center justify-center transition-all"
    >
      {step === 1
        ? <ArrowLeft size={20} weight="bold" className="text-white" />
        : <X size={20} weight="bold" className="text-white" />}
    </button>
  );

  const stepDots = (
    <div className="flex gap-1.5 shrink-0" aria-label={`Step ${step + 1} of 2`}>
      {STEP_NAMES.map((s, n) => (
        <span key={s} className={cn("h-1.5 w-6 rounded-full transition-colors", n <= step ? "bg-white" : "bg-white/25")} />
      ))}
    </div>
  );

  const formProps = {
    onSubmit: handleSuccess,
    saving,
    onDirtyChange: setIsDirty,
    prefillName,
    stepped,
    step,
    onStepChange: setStep,
    top: tabs ? <div className="mb-5 flex justify-center">{tabs}</div> : undefined,
    bottom: deleteButton || undefined,
    tight: view.keyboardOpen || squeeze,
    squeeze,
    barLead: (
      <div className="flex items-center gap-3 shrink-0">
        {closeOrBack}
        {stepDots}
        <span className="hidden lg:inline text-[10px] font-black text-white/70 uppercase tracking-[0.25em]">
          Step {step + 1} of 2
        </span>
      </div>
    ),
  };

  const form = (
    <AnimatePresence mode="wait">
      <motion.div
        key={mode}
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.2 }}
        className={stepped ? "flex-1 min-h-0 flex flex-col" : undefined}
      >
        {mode === "existing" ? (
          <ExistingForm {...formProps} initialData={initialData} />
        ) : (
          <FirstTimerForm {...formProps} />
        )}
      </motion.div>
    </AnimatePresence>
  );

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(open) => { if (!open) requestClose(); }}>
        <DialogContent
          showCloseButton={false}
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => { e.preventDefault(); requestClose(); }}
          // Keep whatever field the user taps visible above the keyboard.
          onFocus={(e) => revealField(e.target)}
          style={stepped && view.height ? { height: view.height, top: view.offsetTop } : undefined}
          // The church photo sits behind the form; the form itself is liquid glass.
          overlayClassName="form-photo"
          className={cn(
            "p-0 gap-0 bg-transparent border-0 shadow-none outline-none flex flex-col text-white",
            stepped
              ? "top-0 left-0 translate-x-0 translate-y-0 w-full max-w-none sm:max-w-none h-[100dvh] rounded-none"
              : "w-[calc(100%-1.5rem)] sm:max-w-[850px] max-h-[92dvh]"
          )}
        >
          <VisuallyHidden.Root>
            <DialogTitle>
              {initialData ? "Edit member" : mode === "existing" ? "New member" : "New first timer"}
            </DialogTitle>
          </VisuallyHidden.Root>

          {stepped ? (
            <div className={cn(
              "liquid-glass flex-1 min-h-0 flex flex-col overflow-hidden",
              view.keyboardOpen || squeeze
                ? "rounded-none border-x-0 border-t-0"
                : "m-3 sm:m-5 mt-[max(0.75rem,env(safe-area-inset-top))] rounded-[2rem] sm:rounded-[2.5rem]"
            )}>
              {/* Close (or back on step 2), where you are, and a big heading.
                  With very little height this all folds into the button bar. */}
              {!squeeze && (
                <div className={cn("shrink-0 px-4 sm:px-6", view.keyboardOpen ? "py-2" : "pt-4 pb-3")}>
                  <div className="flex items-center gap-3">
                    {closeOrBack}
                    <p className="flex-1 min-w-0 text-[10px] font-black text-white/75 uppercase tracking-[0.3em] truncate">
                      Step {step + 1} of 2 · {STEP_NAMES[step]}
                      {view.keyboardOpen ? ` · ${title}` : ""}
                    </p>
                    {stepDots}
                  </div>
                  {!view.keyboardOpen && (
                    <header className="text-center pt-3 pb-2">
                      <h2 className="text-4xl sm:text-5xl font-black tracking-tighter text-white [text-shadow:0_2px_12px_rgba(0,0,0,0.35)] truncate">{title}</h2>
                      <p className="text-[10px] font-black text-white/70 uppercase tracking-[0.4em] mt-2 truncate">{subtitle}</p>
                    </header>
                  )}
                </div>
              )}

              <Tabs value={mode} onValueChange={changeMode} className="flex-1 min-h-0 gap-0">
                {form}
              </Tabs>
            </div>
          ) : (
            <div className="liquid-glass relative min-h-0 max-h-[92dvh] flex flex-col overflow-hidden rounded-[2rem] sm:rounded-[3rem]">
              <button
                onClick={requestClose}
                aria-label="Close"
                className="absolute top-5 right-5 sm:top-8 sm:right-8 w-10 h-10 rounded-full bg-white/[0.14] border border-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-white/25 flex items-center justify-center transition-all z-[60]"
              >
                <X size={20} weight="bold" className="text-white" />
              </button>

              {/* Scrollable body so the submit button is always reachable on short viewports */}
              <div data-scroll-body className="overflow-y-auto overscroll-contain p-6 sm:p-10 md:p-12">
                <Tabs value={mode} onValueChange={changeMode} className="w-full">
                  <div className="flex flex-col items-center gap-5 mb-8 sm:mb-10 px-12">
                    <header className="text-center">
                      <h2 className="text-4xl sm:text-6xl font-black tracking-tighter text-white [text-shadow:0_2px_12px_rgba(0,0,0,0.35)]">{title}</h2>
                      <p className="text-[10px] font-black text-white/70 uppercase tracking-[0.4em] mt-2">{subtitle}</p>
                    </header>
                    {tabs}
                  </div>
                  {form}
                </Tabs>
                {deleteButton}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AnimatePresence>
        {showSuccess && <SuccessCheck />}
      </AnimatePresence>
    </>
  );
};
