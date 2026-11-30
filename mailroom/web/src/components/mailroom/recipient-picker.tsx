"use client";

import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { effectiveState } from "@/lib/format";
import { AgentAvatar, CliIcon, Tip } from "./bits";
import { useMailroom } from "./context";

const ENDED = ["expired", "stopped", "finished", "failed"];

export function useAddressable() {
  const { snap } = useMailroom();
  return (snap?.agents ?? []).filter(
    (a) => !a.id.includes(".") && !a.retired && !(a.kind === "temporary" && ENDED.includes(a.state ?? "")),
  );
}

export function RecipientPicker({ label, value, onChange, exclude = [], invalid = false }: {
  label: string; value: string[]; onChange: (v: string[]) => void; exclude?: string[]; multiple?: boolean; invalid?: boolean;
}) {
  const { agents, lastActivity, activityNow } = useMailroom();
  const all = useAddressable();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const listId = useId();
  useEffect(() => {
    const close = () => setOpen(false);
    const hide = () => { if (document.hidden) close(); };
    window.addEventListener("blur", close); document.addEventListener("visibilitychange", hide);
    return () => { window.removeEventListener("blur", close); document.removeEventListener("visibilitychange", hide); };
  }, []);
  const [index, setIndex] = useState(0);
  const options = all.filter((a) => !exclude.includes(a.id) && !value.includes(a.id) &&
    `${a.id} ${a.name} ${a.role ?? ""}`.toLowerCase().includes(query.replace(/^@/, "").toLowerCase()));
  const choose = (id: string) => { onChange([...value, id]); setQuery(""); setIndex(0); setOpen(false); };
  return (
    <div className={cn("relative flex h-10 shrink-0 items-center gap-2 border-b px-1", invalid && "border-destructive bg-destructive/10 ring-1 ring-inset ring-destructive")}>
      <span className="w-8 shrink-0 text-sm text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {value.map((id) => {
          const a = agents.get(id);
          const gone = !all.some((o) => o.id === id);
          return <Tip key={id} className="shrink-0" label={gone ? "Retired or ended — the bus will refuse this message" : id} side="bottom">
            <span className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border bg-accent/60 pr-1 pl-0.5 text-xs", gone && "border-destructive/50 bg-destructive/10 text-destructive")}>
              <AgentAvatar id={id} size="sm" agent={a} showState /><span className="font-medium">{id}</span>
              {a?.name && a.name !== id && <span className="hidden max-w-20 truncate text-muted-foreground sm:inline">{a.name}</span>}
              <button type="button" aria-label={`Remove ${id}`} onClick={() => onChange(value.filter((v) => v !== id))} className="rounded-full p-0.5 hover:bg-muted"><X className="size-3" /></button>
            </span>
          </Tip>;
        })}
        <input aria-label={`${label} recipients`} aria-invalid={invalid || undefined} role="combobox" aria-controls={listId} aria-expanded={open} aria-autocomplete="list" value={query}
          placeholder={value.length ? "Add agent" : "Type an agent ID or name"}
          onClick={() => setOpen(true)} onBlur={() => setOpen(false)}
          onChange={(e) => { setQuery(e.target.value); setIndex(0); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setIndex((i) => open ? Math.min(i + 1, options.length - 1) : 0); }
            if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(0, i - 1)); }
            if (e.key === "Enter" && open && options[index]) { e.preventDefault(); choose(options[index].id); }
            if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
            if (e.key === "Backspace" && !query && value.length) onChange(value.slice(0, -1));
          }} className="min-w-32 flex-1 bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground" />
      </div>
      {open && <div id={listId} role="listbox" className="absolute top-full left-9 z-50 max-h-80 w-[min(16rem,calc(100dvw-2rem))] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {options.length === 0 && <div className="px-3 py-2 text-sm text-muted-foreground">No agent found.</div>}
        {options.map((a, i) => <button type="button" role="option" aria-selected={i === index} key={a.id}
          onPointerDown={(e) => e.preventDefault()} onMouseEnter={() => setIndex(i)} onClick={() => choose(a.id)}
          className={cn("flex w-full items-center gap-2 rounded-md px-2 py-2 text-left", i === index && "bg-accent")}>
          <AgentAvatar id={a.id} agent={a} size="sm" showState />
          <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 text-sm"><span className="font-medium">{a.id}</span><span className="truncate text-muted-foreground">{a.name}</span><CliIcon cli={a.cli} className="text-muted-foreground" /></span>
            <span className="block truncate text-xs text-muted-foreground">{a.kind === "temporary" ? "temporary · " : ""}{a.role} · {effectiveState(a, lastActivity.get(a.id), activityNow)}</span></span>
        </button>)}
      </div>}
    </div>
  );
}
