"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api, type OutgoingMessage } from "@/lib/api";
import { deliveryCc, hasPrimaryRecipient } from "@/lib/compose-recipients";
import { useBus, useLocalStorage, useNow, type RefreshOptions } from "@/hooks/use-bus";
import { pushBack, useBackLayer, useHistoryRoot } from "@/hooks/use-back-layer";
import {
  buildThreads,
  clickResolutions,
  eventTaskId,
  mailState,
  openHumanRequests,
  openHumanThreads,
  snippet,
  type FolderId,
  type MailState,
  type Thread,
} from "@/lib/threads";
import { executeClickResolution, selectResolvableTargets } from "@/lib/resolve-human";
import { shouldPauseBackgroundWork } from "@/lib/pdf-mode";
import type { Agent, BusEvent, ClickResolution, MailTaskIndex, Snapshot } from "@/lib/types";
import { buildLastActivityMap, displayName, resolveActivityNow } from "@/lib/format";

export type View = "goals" | "mail" | "team" | "machine" | "files";
export type ComposeMode = "new" | "reply" | "replyAll" | "forward";

export interface ComposeDraft {
  mode: ComposeMode;
  to: string;
  additionalTo?: string[];
  cc: string[];
  subject: string;
  taskId: string;
  inReplyTo: string | null;
  body: string;
  threadKey: string | null;
  refs: { kind: string; value: string }[];
}

interface Ctx {
  snap: Snapshot | null;
  events: BusEvent[];
  connected: boolean;
  error: string | null;
  refresh: (opts?: RefreshOptions) => Promise<void>;
  refreshActiveView: () => Promise<void>;
  registerViewRefresh: (view: View, handler: () => Promise<void>) => () => void;
  agents: Map<string, Agent>;
  lastActivity: Map<string, string>;
  activityNow: number;
  avatarColors: Record<string, string>;
  setAvatarColor: (agentId: string, colorId: string | null) => void;
  ms: MailState;
  threads: Thread[];
  threadByEvent: Map<string, Thread>;
  openHuman: BusEvent[];
  openHumanIds: Set<string>;
  clickResolutions: ReadonlyMap<string, ClickResolution>;
  needsThreadCount: number;
  resolveTarget: BusEvent[] | null;
  promptResolve: (targets: BusEvent[]) => void;
  cancelResolve: () => void;
  confirmResolve: () => Promise<boolean>;
  resolving: boolean;
  view: View;
  setView: (v: View) => void;
  folder: FolderId;
  setFolder: (f: FolderId) => void;
  selected: string | null;
  select: (key: string | null, opts?: { markRead?: boolean; focus?: string | null }) => void;
  focusEvent: string | null;
  openEvent: (id: string) => void;
  goalTaskId: string;
  setGoalTaskId: (id: string) => void;
  openGoalTask: (id: string) => void;
  search: string;
  setSearch: (s: string) => void;
  taskFilter: string;
  taskTags?: MailTaskIndex["tags"];
  setTaskFilter: (s: string) => void;
  compose: ComposeDraft | null;
  savedDraft: ComposeDraft | null;
  saveDraft: () => void;
  startCompose: (mode: ComposeMode, source?: BusEvent | null, preset?: Partial<ComposeDraft>) => void;
  updateCompose: (patch: Partial<ComposeDraft>) => void;
  discardCompose: () => void;
  send: () => Promise<boolean>;
  sending: boolean;
  mark: (action: Parameters<typeof api.userState>[0], ids: string[]) => Promise<void>;
  summonOpen: boolean;
  setSummonOpen: (v: boolean) => void;
  navOpen: boolean;
  setNavOpen: (v: boolean) => void;
  viewing: ViewedFile | null;
  openFile: (f: ViewedFile | null) => void;
}

/** A file shown in the in-app viewer: `href` is an /attach/ or /repo/ URL, `path` the ref as written. */
export interface ViewedFile {
  href: string;
  path: string;
  modified?: string;
}

const MailroomContext = createContext<Ctx | null>(null);

export function useMailroom(): Ctx {
  const c = useContext(MailroomContext);
  if (!c) throw new Error("useMailroom outside provider");
  return c;
}

const EMPTY_DRAFT: ComposeDraft = {
  mode: "new",
  to: "",
  additionalTo: [],
  cc: [],
  subject: "",
  taskId: "",
  inReplyTo: null,
  body: "",
  threadKey: null,
  refs: [],
};

const MAILBOX_FEEDBACK = {
  delete: "Moved to Deleted items",
  restore: "Restored to mail",
  archive: "Moved to Archive",
  unarchive: "Moved back to conversations",
  flag: "Flag added",
  unflag: "Flag removed",
  pin: "Conversation pinned",
  unpin: "Conversation unpinned",
  read_all: "Marked all as read",
} as const;

export function MailroomProvider({ children }: { children: ReactNode }) {
  const [viewing, setViewing] = useState<ViewedFile | null>(null);
  const modalPaused = shouldPauseBackgroundWork(viewing);
  const { snap, events, snapshotReceivedAt, connected, error, refresh, setUserState, appendEvents } = useBus({ paused: modalPaused });
  const tickNow = useNow(30000, modalPaused);
  const activityNow = resolveActivityNow(tickNow, snapshotReceivedAt);
  useEffect(() => {
    if (snap?.capabilities?.admin !== undefined) {
      try { localStorage.setItem("mr-skeleton-admin", String(snap.capabilities.admin)); } catch { /* storage unavailable */ }
    }
  }, [snap?.capabilities?.admin]);
  const [view, setViewRaw] = useLocalStorage<View>("mr-view", "mail");
  const [mailTasks, setMailTasks] = useState<MailTaskIndex>();
  const refreshMailTasks = useCallback(async () => {
    try {
      const index = await api.mailTasks();
      if (Array.isArray(index.tasks) && index.tags) {
        setMailTasks((current) => !current || index.revision > current.revision ? index : current);
      }
    } catch {
      // The mailbox remains usable while the tracker is unavailable.
    }
  }, []);
  useEffect(() => {
    if (view !== "mail" || modalPaused) return;
    queueMicrotask(() => { void refreshMailTasks(); });
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshMailTasks();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [view, modalPaused, refreshMailTasks]);
  const [avatarColors, setAvatarColors] = useLocalStorage<Record<string, string>>("mr-avatar-colors", {});
  const setAvatarColor = (agentId: string, colorId: string | null) => {
    setAvatarColors((current) => {
      const next = { ...current };
      if (colorId === null) delete next[agentId];
      else next[agentId] = colorId;
      return next;
    });
  };
  const viewRefresh = useRef<Partial<Record<View, () => Promise<void>>>>({});
  const registerViewRefresh = useCallback((target: View, handler: () => Promise<void>) => {
    viewRefresh.current[target] = handler;
    return () => {
      if (viewRefresh.current[target] === handler) delete viewRefresh.current[target];
    };
  }, []);
  const refreshActiveView = useCallback(async () => {
    await Promise.all([refresh({ full: true }), viewRefresh.current[view]?.(), view === "mail" && refreshMailTasks()]);
  }, [refresh, refreshMailTasks, view]);
  const [folder, setFolderRaw] = useLocalStorage<FolderId>("mr-folder", "all");
  const [selected, setSelected] = useState<string | null>(null);
  const [focusEvent, setFocusEvent] = useState<string | null>(null);
  const [search, setSearch] = useLocalStorage("mr-search", "");
  const [taskFilter, setTaskFilter] = useLocalStorage("mr-tracker-task-filter", "all");
  const [goalTaskId, setGoalTaskId] = useState("");
  const [draft, setCompose] = useLocalStorage<ComposeDraft | null>("mr-draft", null);
  const [draftClosed, setDraftClosed] = useLocalStorage("mr-draft-closed", false);
  const compose = draftClosed ? null : draft;
  const savedDraft = draftClosed ? draft : null;
  const [sending, setSending] = useState(false);
  const [resolveTarget, setResolveTarget] = useState<BusEvent[] | null>(null);
  const [resolving, setResolving] = useState(false);
  const [summonOpen, setSummonOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

  /** Mail / Team / Machines / Files — Back returns to the previous page. */
  const setView = useCallback(
    (v: View) => {
      if (v === view) return;
      const prev = view;
      setViewRaw(v);
      pushBack(() => setViewRaw(prev));
    },
    [view, setViewRaw],
  );

  /** Open a file, or pass null to close the viewer (Phone Back also closes it). */
  const openFile = useCallback((f: ViewedFile | null) => setViewing(f), []);
  const openGoalTask = useCallback((id: string) => {
    setGoalTaskId(id);
    setView("goals");
  }, [setView]);

  const agents = useMemo(() => new Map((snap?.agents ?? []).map((a) => [a.id, a])), [snap?.agents]);
  const lastActivity = useMemo(() => buildLastActivityMap(events, activityNow), [events, activityNow]);
  const ms = useMemo(() => mailState(snap?.user_state), [snap?.user_state]);
  const threads = useMemo(() => buildThreads(events, snap?.tasks ?? [], mailTasks), [events, snap?.tasks, mailTasks]);
  const threadByEvent = useMemo(() => {
    const m = new Map<string, Thread>();
    for (const t of threads) for (const e of t.events) m.set(e.id, t);
    return m;
  }, [threads]);
  const openHuman = useMemo(() => openHumanRequests(events), [events]);
  const openHumanIds = useMemo(() => new Set(openHuman.map((e) => e.id)), [openHuman]);
  const resolutions = useMemo(() => clickResolutions(events), [events]);
  const needsThreadCount = useMemo(
    () => openHumanThreads(threads, { ms, openHuman: openHumanIds, agents }).length,
    [threads, ms, openHumanIds, agents],
  );

  const promptResolve = useCallback(
    (candidates: BusEvent[]) => {
      const valid = selectResolvableTargets(candidates, openHumanIds);
      if (valid.length) setResolveTarget(valid);
    },
    [openHumanIds],
  );

  const cancelResolve = useCallback(() => {
    if (!resolving) setResolveTarget(null);
  }, [resolving]);

  const confirmResolve = useCallback(
    async () => {
      if (!resolveTarget?.length || resolving) return false;
      setResolving(true);
      try {
        const created = await executeClickResolution(resolveTarget, api.resolveHuman);
        appendEvents(created);
        const unreadIds = resolveTarget.filter(ms.isUnread).map((e) => e.id);
        if (unreadIds.length) {
          void api.userState("read", unreadIds).then(setUserState).catch(() => {});
        }
        const firstId = resolveTarget[0].id;
        const count = created.length;
        setResolveTarget(null);
        toast.success(count === 1 ? `Marked ${firstId} resolved` : `Marked ${count} items resolved`);
        void refresh();
        return true;
      } catch (err) {
        toast.error(`Could not mark resolved: ${err instanceof Error ? err.message : err}`);
        return false;
      } finally {
        setResolving(false);
      }
    },
    [resolveTarget, resolving, appendEvents, ms, setUserState, refresh],
  );

  const mark = useCallback(
    async (action: Parameters<Ctx["mark"]>[0], ids: string[]) => {
      if (!ids.length && action !== "read_all") return;
      try {
        setUserState(await api.userState(action, ids));
        if (action in MAILBOX_FEEDBACK) {
          toast.success(MAILBOX_FEEDBACK[action as keyof typeof MAILBOX_FEEDBACK]);
        }
      } catch (err) {
        toast.error(`Could not update mailbox: ${err instanceof Error ? err.message : err}`);
      }
    },
    [setUserState],
  );

  const select = useCallback(
    (key: string | null, opts?: { markRead?: boolean; focus?: string | null }) => {
      setSelected(key);
      if (key) setDraftClosed(true);
      setFocusEvent(opts?.focus ?? null);
      if (key && opts?.markRead !== false) {
        const t = threads.find((x) => x.key === key);
        const ids = t?.events.filter(ms.isUnread).map((e) => e.id) ?? [];
        if (ids.length) void mark("read", ids);
      }
    },
    [threads, ms, mark, setDraftClosed],
  );

  const setFolder = useCallback(
    (f: FolderId) => {
      const prev = { folder, selected, view, focusEvent };
      if (f === folder && view === "mail" && !selected) {
        setNavOpen(false);
        return;
      }
      setFolderRaw(f);
      setSelected(null);
      setFocusEvent(null);
      setViewRaw("mail");
      setNavOpen(false);
      pushBack(() => {
        setFolderRaw(prev.folder);
        setSelected(prev.selected);
        setFocusEvent(prev.focusEvent);
        setViewRaw(prev.view);
      });
    },
    [folder, selected, view, focusEvent, setFolderRaw, setViewRaw],
  );

  const openEvent = useCallback(
    (id: string) => {
      const t = threadByEvent.get(id);
      if (!t) {
        toast.message(`${id} is not a conversation message (status line or unknown id)`);
        return;
      }
      setView("mail");
      if (ms.isDeleted(t.events.find((e) => e.id === id)!)) setFolderRaw("deleted");
      else if (t.events.filter((e) => !ms.isDeleted(e)).every(ms.isArchived)) setFolderRaw("archive");
      else setFolderRaw("all");
      setSelected(t.key);
      setFocusEvent(id);
    },
    [threadByEvent, ms, setFolderRaw, setView],
  );

  const resumeDraft = useCallback(() => setDraftClosed(false), [setDraftClosed]);
  const saveDraft = useCallback(() => {
    setDraftClosed(true);
    toast.success("Draft saved");
  }, [setDraftClosed]);

  const startCompose = useCallback(
    (mode: ComposeMode, source?: BusEvent | null, preset?: Partial<ComposeDraft>) => {
      setView("mail");
      if (draft) {
        resumeDraft();
        if (mode !== "new" || preset) toast("Existing draft opened. Send or discard it before starting another message.");
        return;
      }
      resumeDraft();
      if (!source || mode === "new") {
        setCompose({ ...EMPTY_DRAFT, ...preset, mode: "new" });
        return;
      }
      const t = threadByEvent.get(source.id);
      const subject = source.subject || t?.subject || source.task_id || "";
      const sourceTaskId = eventTaskId(source, mailTasks?.tags) ?? "";
      if (snap?.capabilities?.admin && preset?.taskId === undefined) {
        void api.goalTag(source.id).then((tag) => {
          if (!tag.override) return;
          setCompose((current) => current?.inReplyTo === source.id && current.taskId === sourceTaskId
            ? { ...current, taskId: tag.task_id ?? "" } : current);
        }).catch(() => {});
      }
      if (mode === "forward") {
        const header = `---------- Forwarded ${source.id} ----------\nFrom: ${displayName(source.from, agents)}\nTo: ${displayName(source.to, agents)}${source.cc?.length ? `\nCc: ${source.cc.join(", ")}` : ""}\nDate: ${source.ts}\n\n${source.body}`;
        setCompose({
          ...EMPTY_DRAFT,
          mode,
          to: "",
          subject: subject ? `Fwd: ${subject.replace(/^Fwd:\s*/i, "")}` : "",
          taskId: sourceTaskId,
          inReplyTo: source.id,
          body: `\n\n${header}`,
          threadKey: t?.key ?? null,
          refs: [{ kind: "event", value: source.id }],
          ...preset,
        });
        return;
      }
      const other = source.from === "user" ? source.to : source.from;
      const cc =
        mode === "replyAll"
          ? [source.to, ...(source.cc ?? [])].filter((x) => x && x !== "user" && x !== other && x !== "*")
          : [];
      setCompose({
        ...EMPTY_DRAFT,
        mode,
        to: other,
        cc: [...new Set(cc)],
        subject,
        taskId: sourceTaskId,
        inReplyTo: source.id,
        body: "",
        threadKey: t?.key ?? null,
        refs: [],
        ...preset,
      });
    },
    [threadByEvent, agents, draft, mailTasks, resumeDraft, setCompose, setView, snap?.capabilities?.admin],
  );

  const updateCompose = useCallback(
    (patch: Partial<ComposeDraft>) => setCompose((c) => (c ? { ...c, ...patch } : c)),
    [setCompose],
  );
  const discardCompose = useCallback(() => {
    setCompose(null);
    toast("Draft discarded");
  }, [setCompose]);

  // Root history entry + Phone Back stack (file → composer → thread → folder → page).
  useHistoryRoot();
  useBackLayer(!!selected, () => {
    setSelected(null);
    setFocusEvent(null);
  });
  useBackLayer(!!compose, saveDraft);
  useBackLayer(!!viewing, () => setViewing(null));
  useBackLayer(summonOpen, () => setSummonOpen(false));

  const send = useCallback(async () => {
    if (!compose) return false;
    const body = compose.body.trim();
    if (!hasPrimaryRecipient(compose.to)) {
      toast.error("Choose a recipient in To");
      return false;
    }
    if (!body) {
      toast.error("The message is empty");
      return false;
    }
    setSending(true);
    try {
      const msg: OutgoingMessage = {
        to: compose.to,
        cc: deliveryCc(compose.to, compose.additionalTo ?? [], compose.cc),
        subject: compose.subject.trim() || null,
        task_id: compose.taskId.trim() || null,
        in_reply_to: compose.inReplyTo,
        body,
        refs: compose.refs,
      };
      const ev = await api.send(msg);
      toast.success(`Sent ${ev.id} to ${[ev.to, ...(ev.cc ?? [])].join(", ")}`, { description: snippet(ev.body, 90) });
      setCompose(null);
      await refresh();
      const t = buildThreads([...events, ev], snap?.tasks ?? [], mailTasks).find((x) => x.events.some((e) => e.id === ev.id));
      if (t) {
        setSelected(t.key);
        setFocusEvent(ev.id);
      }
      return true;
    } catch (err) {
      toast.error(`Not sent: ${err instanceof Error ? err.message : err}`);
      return false;
    } finally {
      setSending(false);
    }
  }, [compose, refresh, setCompose, events, snap, mailTasks]);

  const value: Ctx = {
    snap,
    events,
    connected,
    error,
    refresh,
    refreshActiveView,
    registerViewRefresh,
    agents,
    lastActivity,
    activityNow,
    avatarColors,
    setAvatarColor,
    ms,
    threads,
    threadByEvent,
    openHuman,
    openHumanIds,
    clickResolutions: resolutions,
    needsThreadCount,
    resolveTarget,
    promptResolve,
    cancelResolve,
    confirmResolve,
    resolving,
    view,
    setView,
    folder,
    setFolder,
    selected,
    select,
    focusEvent,
    openEvent,
    goalTaskId,
    setGoalTaskId,
    openGoalTask,
    search,
    setSearch,
    taskFilter,
    taskTags: mailTasks?.tags,
    setTaskFilter,
    compose,
    savedDraft,
    saveDraft,
    startCompose,
    updateCompose,
    discardCompose,
    send,
    sending,
    mark,
    summonOpen,
    setSummonOpen,
    navOpen,
    setNavOpen,
    viewing,
    openFile,
  };
  return <MailroomContext.Provider value={value}>{children}</MailroomContext.Provider>;
}
