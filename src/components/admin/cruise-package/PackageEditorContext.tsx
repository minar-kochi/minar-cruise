"use client";

// The package editor is one page of sections (details, amenities, images,
// booking rules) with ONE save. Each section still owns its form, its
// validation and its own tRPC mutation, exactly as before; this module only
// lets the page ask "what is unsaved?" and "save everything that is".
//
// Two contexts on purpose: sections only need the stable actions, so a dirty
// flag flipping somewhere does not re-render every other section's form.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import toast from "react-hot-toast";

export type EditorSectionKey = "details" | "amenities" | "settings";

/** Save order: content first, so "publish" never goes live ahead of its text. */
const SAVE_ORDER: EditorSectionKey[] = ["details", "amenities", "settings"];

export const SECTION_LABELS: Record<EditorSectionKey, string> = {
  details: "Details",
  amenities: "Amenities",
  settings: "Booking rules",
};

/** The DOM id of each section's anchor, for the section nav and error scrolls. */
export const SECTION_ANCHORS = {
  details: "package-details",
  amenities: "package-amenities",
  images: "package-images",
  settings: "package-settings",
} as const;

export type SaveOptions = {
  /** Also switch the package on for the public site (Settings' isVisible). */
  publish?: boolean;
};

/**
 * A section's save. Resolves to null when saved (or nothing to save), or the
 * message to show when it could not be saved; the section has already shown
 * that message inline next to the fields concerned.
 */
export type SectionSave = (options: SaveOptions) => Promise<string | null>;

type SectionState = { dirty: boolean; pending: boolean };

/** What the preview card shows while the details form is being edited. */
export type PreviewValues = {
  title: string;
  adultPrice: number;
  startMinutesIst: number | null;
  duration: number | null;
};

type Actions = {
  report: (key: EditorSectionKey, state: SectionState) => void;
  setHandle: (key: EditorSectionKey, save: SectionSave | null) => void;
  setPreview: (values: PreviewValues) => void;
  saveAll: (options?: SaveOptions) => Promise<boolean>;
};

type EditorState = {
  sections: Record<EditorSectionKey, SectionState>;
  /** Unsaved sections, in page order. */
  unsaved: EditorSectionKey[];
  saving: boolean;
  publishing: boolean;
};

const ActionsContext = createContext<Actions | null>(null);
const StateContext = createContext<EditorState | null>(null);
type PreviewStore = {
  get: () => PreviewValues | null;
  set: (v: PreviewValues) => void;
  subscribe: (fn: () => void) => () => void;
};
const PreviewContext = createContext<PreviewStore | null>(null);

const IDLE: SectionState = { dirty: false, pending: false };

function joinLabels(keys: EditorSectionKey[]) {
  const labels = keys.map((k) => SECTION_LABELS[k].toLowerCase());
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

function createPreviewStore(): PreviewStore {
  let value: PreviewValues | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = next;
      listeners.forEach((fn) => fn());
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export function PackageEditorProvider({ children }: { children: ReactNode }) {
  const [sections, setSections] = useState<
    Record<EditorSectionKey, SectionState>
  >({ details: IDLE, amenities: IDLE, settings: IDLE });
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const handles = useRef<Partial<Record<EditorSectionKey, SectionSave>>>({});
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const savingRef = useRef(false);
  const [previewStore] = useState(createPreviewStore);

  const report = useCallback((key: EditorSectionKey, next: SectionState) => {
    setSections((current) =>
      current[key].dirty === next.dirty &&
      current[key].pending === next.pending
        ? current
        : { ...current, [key]: next },
    );
  }, []);

  const setHandle = useCallback(
    (key: EditorSectionKey, save: SectionSave | null) => {
      if (save) handles.current[key] = save;
      else delete handles.current[key];
    },
    [],
  );

  const saveAll = useCallback(async (options: SaveOptions = {}) => {
    if (savingRef.current) return false;
    const publish = options.publish === true;
    const targets = SAVE_ORDER.filter(
      (key) =>
        sectionsRef.current[key].dirty || (publish && key === "settings"),
    );
    if (targets.length === 0) return true;

    savingRef.current = true;
    setSaving(true);
    setPublishing(publish);
    const saved: EditorSectionKey[] = [];
    const failed: { key: EditorSectionKey; message: string }[] = [];
    try {
      for (const key of targets) {
        // Never publish over content that just failed to save.
        if (publish && key === "settings" && failed.length > 0) break;
        const save = handles.current[key];
        if (!save) continue;
        const message = await save({ publish: publish && key === "settings" });
        if (message) failed.push({ key, message });
        else saved.push(key);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
      setPublishing(false);
    }

    if (failed.length > 0) {
      const first = failed[0];
      toast.error(
        publish
          ? `Not published. ${SECTION_LABELS[first.key]}: ${first.message}`
          : `Couldn't save ${joinLabels(failed.map((f) => f.key))}. ${first.message}`,
        { duration: 7000 },
      );
      document
        .getElementById(SECTION_ANCHORS[first.key])
        ?.scrollIntoView({ block: "start", behavior: "smooth" });
      return false;
    }
    toast.success(
      publish
        ? "Published. The package is live on the site."
        : `Saved ${joinLabels(saved)}. Public pages refreshed.`,
    );
    return true;
  }, []);

  const actions = useMemo<Actions>(
    () => ({ report, setHandle, setPreview: previewStore.set, saveAll }),
    [report, setHandle, previewStore, saveAll],
  );

  const unsaved = useMemo(
    () => SAVE_ORDER.filter((key) => sections[key].dirty),
    [sections],
  );
  const state = useMemo<EditorState>(
    () => ({ sections, unsaved, saving, publishing }),
    [sections, unsaved, saving, publishing],
  );

  useUnsavedChangesGuard(unsaved.length > 0, unsaved);

  // Cmd/Ctrl+S saves everything unsaved instead of saving the web page.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault();
        if (!savingRef.current) void saveAll();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveAll]);

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>
        <PreviewContext.Provider value={previewStore}>
          {children}
        </PreviewContext.Provider>
      </StateContext.Provider>
    </ActionsContext.Provider>
  );
}

/** Stable actions. Null outside the editor (the create page reuses sections' parts). */
export function usePackageEditorActions() {
  return useContext(ActionsContext);
}

export function usePackageEditorState() {
  const state = useContext(StateContext);
  if (!state) {
    throw new Error("usePackageEditorState needs a PackageEditorProvider");
  }
  return state;
}

/** The details form's live values, or null before it has loaded. */
export function useLivePreview() {
  const store = useContext(PreviewContext);
  return useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.get ?? nullValue,
    nullValue,
  );
}
const noopSubscribe = () => () => {};
const nullValue = () => null;

/**
 * Wires one section into the editor: reports its dirty/pending state and
 * registers its save. `save` may change identity every render; the latest one
 * is always the one called.
 */
export function useEditorSection(
  key: EditorSectionKey,
  state: SectionState,
  save: SectionSave,
) {
  const actions = usePackageEditorActions();
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    actions?.report(key, state);
  }, [actions, key, state.dirty, state.pending]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!actions) return;
    actions.setHandle(key, (options) => saveRef.current(options));
    return () => {
      actions.setHandle(key, null);
      actions.report(key, IDLE);
    };
  }, [actions, key]);
}

/**
 * Asks before throwing away unsaved edits: closing or reloading the tab (the
 * browser's own prompt) and following any in-app link (sidebar, breadcrumbs,
 * "All packages"). In-page anchors and new-tab links are left alone.
 *
 * Next's App Router has no route-change event to veto, so links are caught in
 * the capture phase on `document`, which runs before React's root listener and
 * therefore before <Link> starts the navigation. The browser Back button is
 * not covered.
 */
function useUnsavedChangesGuard(active: boolean, unsaved: EditorSectionKey[]) {
  const message = `You have unsaved changes in ${joinLabels(unsaved)}. Leave this page and lose them?`;
  useEffect(() => {
    if (!active) return;

    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      // Chrome still needs returnValue set to show the prompt.
      event.returnValue = "";
    }

    function onClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) {
        return;
      }
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return; // beforeunload asks
      if (url.pathname === window.location.pathname && url.hash) return;
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [active, message]);
}
