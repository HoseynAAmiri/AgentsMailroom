"use client";

import { useEffect, useRef, useState } from "react";
import { Forward, Loader2, Paperclip, Reply, ReplyAll, Send, Tag, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { RecipientPicker, useAddressable } from "./recipient-picker";
import { AgentAvatar, CliIcon, RefChip } from "./bits";
import { effectiveState } from "@/lib/format";
import { hasPrimaryRecipient, mentionAt } from "@/lib/compose-recipients";
import { useMailroom } from "./context";

const MODE_LABEL = { new: "New message", reply: "Reply", replyAll: "Reply all", forward: "Forward" } as const;
const MODE_ICON = { new: Send, reply: Reply, replyAll: ReplyAll, forward: Forward } as const;

function uploadFileName(f: File): string {
  if (f.name && f.name.trim()) return f.name;
  const fallbackByMime: Record<string, string> = {
    "image/png": "image.png",
    "image/jpeg": "image.jpg",
    "image/webp": "image.webp",
    "image/gif": "image.gif",
    "text/plain": "pasted.txt",
    "application/pdf": "document.pdf",
  };
  return fallbackByMime[f.type] || "attachment.bin";
}

export function Composer({ inline }: { inline?: boolean }) {
  const { compose, updateCompose, discardCompose, saveDraft, send, sending, lastActivity, activityNow } = useMailroom();
  const mentionAgents = useAddressable();
  const [mention, setMention] = useState<{start: number; end: number; query: string} | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionPosition, setMentionPosition] = useState({ left: 0, top: 0, maxHeight: 200 });
  const [confirmClose, setConfirmClose] = useState(false);
  const [attemptedSend, setAttemptedSend] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [taskChoices, setTaskChoices] = useState<{ id: string; title: string }[]>();
  const [taskPickerOpen, setTaskPickerOpen] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const mode = compose?.mode;

  useEffect(() => {
    const close = () => setMention(null);
    const hide = () => { if (document.hidden) close(); };
    window.addEventListener("blur", close); document.addEventListener("visibilitychange", hide);
    return () => { window.removeEventListener("blur", close); document.removeEventListener("visibilitychange", hide); };
  }, []);

  useEffect(() => {
    if (!mode) return;
    rootRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const ta = bodyRef.current;
    if (ta) {
      ta.focus({ preventScroll: true });
      if (mode === "forward") ta.setSelectionRange(0, 0);
    }
  }, [mode, compose?.inReplyTo]);

  if (!compose) return null;

  const attach = async (files: Iterable<File>) => {
    const list = [...files];
    if (!list.length) return;
    setUploading(true);
    let nextRefs = [...compose.refs];
    let attached = 0;
    try {
      for (const f of list) {
        const out = await api.uploadAttachment(f, uploadFileName(f), compose.taskId || undefined);
        const ref = { kind: "file", value: `coordination/attachments/${out.name}` };
        if (!nextRefs.some((r) => r.kind === ref.kind && r.value === ref.value)) {
          nextRefs = [...nextRefs, ref];
        }
        attached += 1;
        updateCompose({ refs: nextRefs });
      }
      if (attached > 0) {
        toast.success(`${attached} file${attached === 1 ? "" : "s"} attached`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const mentionOptions = mention ? mentionAgents.filter((a) =>
    `${a.id} ${a.name} ${a.role ?? ""}`.toLowerCase().includes(mention.query.toLowerCase())) : [];
  const chooseMention = (id: string) => {
    if (!mention) return;
    const before = compose.body.slice(0, mention.start);
    const after = compose.body.slice(mention.end);
    const insertion = `@${id} `;
    const alreadyAddressed = [compose.to, ...(compose.additionalTo ?? []), ...compose.cc].includes(id);
    updateCompose({ body: before + insertion + after, cc: alreadyAddressed ? compose.cc : [...compose.cc, id] });
    setMention(null);
    requestAnimationFrame(() => { bodyRef.current?.focus(); bodyRef.current?.setSelectionRange(before.length + insertion.length, before.length + insertion.length); });
  };
  const trackMention = (value: string, cursor: number) => {
    const current = mentionAt(value, cursor);
    setMention(current);
    if (current && bodyRef.current) {
      const textarea = bodyRef.current;
      const computed = getComputedStyle(textarea);
      const mirror = document.createElement("div");
      const properties = ["boxSizing", "width", "fontFamily", "fontSize", "fontWeight", "fontStyle", "fontVariant", "letterSpacing", "lineHeight", "textTransform", "textIndent", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "wordSpacing", "overflowWrap", "wordBreak"] as const;
      for (const property of properties) mirror.style[property] = computed[property];
      Object.assign(mirror.style, { position: "fixed", visibility: "hidden", whiteSpace: "pre-wrap", overflow: "hidden", top: "0", left: "0" });
      mirror.textContent = value.slice(0, cursor);
      const marker = document.createElement("span"); marker.textContent = "\u200b"; mirror.appendChild(marker); document.body.appendChild(mirror);
      const x = marker.offsetLeft - textarea.scrollLeft;
      const y = marker.offsetTop - textarea.scrollTop;
      const line = parseFloat(computed.lineHeight) || parseFloat(computed.fontSize) * 1.2;
      const host = textarea.parentElement!;
      const availableBelow = host.clientHeight - (textarea.offsetTop + y + line);
      const maxHeight = Math.max(60, Math.min(288, Math.max(availableBelow, textarea.offsetTop + y)));
      const top = availableBelow >= Math.min(180, maxHeight) ? textarea.offsetTop + y + line : Math.max(0, textarea.offsetTop + y - maxHeight);
      setMentionPosition({ left: Math.max(0, Math.min(textarea.offsetLeft + x, host.clientWidth - Math.min(16 * parseFloat(getComputedStyle(document.documentElement).fontSize), host.clientWidth))), top, maxHeight });
      mirror.remove();
    }
    setMentionIndex(0);
  };

  const Icon = MODE_ICON[compose.mode];

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex flex-col rounded-lg border bg-card shadow-sm",
        inline ? "mt-4" : "h-full rounded-none border-0 shadow-none",
        dragging && "ring-2 ring-primary/60",
      )}
      onDragOver={(e) => {
        if (uploading || sending) return;
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          if (!dragging) setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (uploading || sending) return;
        if (e.dataTransfer?.files?.length) {
          e.preventDefault();
          void attach(e.dataTransfer.files);
        }
      }}
      onKeyDown={(e) => {
        if (sending || confirmClose) return;
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          if (!hasPrimaryRecipient(compose.to)) setAttemptedSend(true); else void send();
        }
        if (e.key === "Escape" && !e.defaultPrevented) setConfirmClose(true);
      }}
    >
      <div className="flex items-center gap-2 border-b px-3 py-1.5 sm:py-2">
        <Icon className="size-4 text-sky-500" />
        <span className="text-sm font-semibold">{MODE_LABEL[compose.mode]}</span>
        {compose.inReplyTo && <span className="text-xs text-muted-foreground">to {compose.inReplyTo}</span>}
        <Button variant="ghost" size="icon-sm" aria-label="Close composer" className="ml-auto touch:size-9" disabled={sending} onClick={() => setConfirmClose(true)}>
          <X />
        </Button>
      </div>
      <div className="px-3">
        <RecipientPicker label="To" invalid={attemptedSend && !hasPrimaryRecipient(compose.to)} value={[...(compose.to ? [compose.to] : []), ...(compose.additionalTo ?? [])]} onChange={(v) => updateCompose({ to: v[0] ?? "", additionalTo: v.slice(1), cc: compose.cc.filter((id) => !v.includes(id)) })} exclude={compose.cc} />
        <RecipientPicker label="Cc" value={compose.cc} onChange={(v) => updateCompose({ cc: v })} exclude={[...(compose.to ? [compose.to] : []), ...(compose.additionalTo ?? [])]} />
        <div className="flex h-10 shrink-0 items-center gap-1.5 border-b sm:gap-2">
          <Input
            value={compose.subject}
            onChange={(e) => updateCompose({ subject: e.target.value })}
            placeholder="Subject"
            className="h-full flex-1 border-0 px-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <Input
            value={compose.taskId}
            onChange={(e) => updateCompose({ taskId: e.target.value })}
            aria-label="Task ID"
            placeholder="Task ID"
            className="h-7 w-24 font-mono text-xs sm:w-32 lg:w-44"
            title="Choose a project task or enter an existing conversation ID"
          />
          <Popover open={taskPickerOpen} onOpenChange={(open) => {
            setTaskPickerOpen(open);
            if (open && !taskChoices) void api.goalChoices().then((data) => setTaskChoices(data.tasks)).catch(() => setTaskChoices([]));
          }}>
            <PopoverTrigger render={<Button size="icon-sm" variant="ghost" className="shrink-0 touch:size-9" aria-label="Choose a task"><Tag /></Button>} />
            <PopoverContent align="end" className="w-[min(23rem,calc(100dvw-1.5rem))] max-h-(--available-height) overflow-hidden p-0">
              <Command>
                <CommandInput placeholder="Find a task…" />
                <CommandList>
                  <CommandEmpty>{taskChoices ? "No tasks match." : "Loading tasks…"}</CommandEmpty>
                  {taskChoices?.map((task) => (
                    <CommandItem key={task.id} value={`${task.id} ${task.title}`} className="min-h-11"
                      onSelect={() => { updateCompose({ taskId: task.id }); setTaskPickerOpen(false); }}>
                      <Badge variant="outline" className="font-mono">{task.id}</Badge>
                      <span className="min-w-0 truncate">{task.title}</span>
                    </CommandItem>
                  ))}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
        <p className="h-5 truncate text-xs text-muted-foreground" title={(compose.additionalTo ?? []).length > 0 ? "Additional To recipients are delivered as Cc by the message bus." : undefined}>{(compose.additionalTo ?? []).length > 0 ? "Additional To recipients are delivered as Cc by the message bus." : null}</p>
      </div>
      <div className={cn("relative flex flex-col", !inline && "min-h-0 flex-1")}>
      <Textarea
        ref={bodyRef}
        value={compose.body}
        onChange={(e) => { updateCompose({ body: e.target.value }); trackMention(e.target.value, e.target.selectionStart); }}
        onClick={(e) => trackMention(e.currentTarget.value, e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (!mention) return;
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setMention(null); return; }
          if (!mentionOptions.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setMentionIndex((i) => Math.min(i + 1, mentionOptions.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setMentionIndex((i) => Math.max(0, i - 1)); }
          if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); chooseMention(mentionOptions[mentionIndex]?.id ?? mentionOptions[0].id); }
        }}
        onBlur={() => setMention(null)}
        onScroll={(e) => { if (mention) trackMention(e.currentTarget.value, e.currentTarget.selectionStart); }}
        onKeyUp={(e) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) trackMention(e.currentTarget.value, e.currentTarget.selectionStart); }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault();
            void attach(e.clipboardData.files);
          }
        }}
        placeholder="Write your message…  (paste, drop, or attach any file)"
        className={cn(
          "resize-none rounded-none border-0 px-4 py-3 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent",
          inline ? "min-h-40" : "min-h-0 flex-1",
        )}
      />
      {mention && mentionOptions.length > 0 && <div role="listbox" aria-label="Mention an agent" style={{ left: mentionPosition.left, top: mentionPosition.top, maxHeight: mentionPosition.maxHeight }} className="absolute z-50 w-[min(16rem,calc(100dvw-2rem))] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {mentionOptions.map((a, i) => <button type="button" role="option" aria-selected={i === mentionIndex} key={a.id}
          onPointerDown={(e) => e.preventDefault()} onMouseEnter={() => setMentionIndex(i)} onClick={() => chooseMention(a.id)}
          className={cn("flex w-full items-center gap-2 rounded-md px-2 py-2 text-left", i === mentionIndex && "bg-accent")}>
          <AgentAvatar id={a.id} agent={a} size="sm" showState /><span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 text-sm"><span className="font-medium">{a.id}</span><span className="truncate text-muted-foreground">{a.name}</span><CliIcon cli={a.cli} className="text-muted-foreground" /></span><span className="block truncate text-xs text-muted-foreground">{a.role} · {effectiveState(a, lastActivity.get(a.id), activityNow)}</span></span>
        </button>)}
      </div>}
      </div>
      {compose.refs.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-4 pb-2">
          {compose.refs.map((r, idx) => {
            const label = r.value.split("/").filter(Boolean).pop() || r.value;
            return (
              <span key={`${r.kind}:${r.value}`} className="inline-flex items-center gap-0.5">
                <RefChip r={r} />
                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  title={`Remove ${label}`}
                  disabled={uploading || sending}
                  onClick={() => updateCompose({ refs: compose.refs.filter((_, j) => j !== idx) })}
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  <X className="size-3" />
                </button>
              </span>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-2 border-t px-3 py-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:py-2">
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => void attach(e.target.files ?? [])}
        />
        <Tooltip>
          <TooltipTrigger
            render={<Button type="button" variant="ghost" size="icon-sm" className="touch:size-9" aria-label="Attach files" disabled={uploading || sending} onClick={() => fileRef.current?.click()} />}
          >
            {uploading ? <Loader2 className="animate-spin" /> : <Paperclip />}
          </TooltipTrigger>
          <TooltipContent>Attach files (or paste or drop here)</TooltipContent>
        </Tooltip>
        <span className="hidden text-xs text-muted-foreground sm:inline">{compose.body.length} chars · draft saved</span>
        <Tooltip>
          <TooltipTrigger
            render={<Button className="ml-auto" aria-label="Send" disabled={sending} onClick={() => { if (!hasPrimaryRecipient(compose.to)) setAttemptedSend(true); else void send(); }} />}
          >
            {sending ? <Loader2 className="animate-spin" /> : <Send />} Send
          </TooltipTrigger>
          <TooltipContent>Ctrl+Enter to send · sent as USER</TooltipContent>
        </Tooltip>
      </div>
      <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Close this message?</AlertDialogTitle>
            <AlertDialogDescription>Save the draft to finish it later, or discard it.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:flex-wrap">
            <AlertDialogCancel size="sm">Keep writing</AlertDialogCancel>
            <Button size="sm" variant="destructive" onClick={() => {
              setConfirmClose(false);
              discardCompose();
            }}>Discard</Button>
            <Button size="sm" onClick={() => {
              setConfirmClose(false);
              saveDraft();
            }}>Save draft</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
