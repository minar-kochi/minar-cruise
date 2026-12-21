"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminSection,
  EmptyState,
  FormError,
  SectionSkeleton,
} from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, ListChecks, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { PackageTabError } from "./PackageFormParts";
import { useEditorSection, type SectionSave } from "./PackageEditorContext";

/**
 * A row in the editor. `rowId` is a stable client-side key: a brand-new item
 * has no database id yet, and using the array index as the key would make
 * dnd-kit reorder the wrong row.
 */
type EditorItem = {
  rowId: string;
  id?: string;
  label: string;
  isVisible: boolean;
};

type SavedItem = { id: string; label: string; isVisible: boolean };

function toEditorItems(saved: SavedItem[]): EditorItem[] {
  return saved.map((item) => ({
    rowId: item.id,
    id: item.id,
    label: item.label,
    isVisible: item.isVisible,
  }));
}

let rowCounter = 0;
const nextRowId = () => `new-${rowCounter++}`;

function SortableRow({
  item,
  position,
  invalid,
  focusOnMount,
  isLast,
  onChange,
  onRemove,
  onEnter,
}: {
  item: EditorItem;
  position: number;
  invalid: boolean;
  focusOnMount: boolean;
  /** Enter here starts a new row; the phone keyboard's key says "next". */
  isLast: boolean;
  onChange: (patch: Partial<EditorItem>) => void;
  onRemove: () => void;
  onEnter: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.rowId });
  const inputRef = useRef<HTMLInputElement>(null);
  const name = item.label.trim() || `amenity ${position}`;

  useEffect(() => {
    if (!focusOnMount) return;
    const input = inputRef.current;
    // preventScroll + scrollIntoView: the browser's own focus scroll can park
    // the new row under the sticky SaveBar; the row's scroll margin keeps it
    // clear of the bar (and the phone keyboard) instead.
    input?.focus({ preventScroll: true });
    input?.closest("li")?.scrollIntoView({ block: "nearest" });
    // Only on mount: a row added by "Add amenity" takes the cursor once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Phones: two lines per amenity. The handle and the text share the first,
  // Show and Remove get the second, so every control is a 44px target and the
  // input keeps the full width for typing. From sm: one line, 36px controls.
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "grid scroll-mb-28 scroll-mt-16 grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-x-1.5 gap-y-1 bg-card px-1.5 py-1.5",
        "sm:flex sm:gap-3 sm:px-2",
        isDragging && "relative z-10 shadow-lg ring-1 ring-border",
      )}
    >
      <button
        type="button"
        // touch-none: the handle owns the gesture, so a finger drags the row
        // instead of scrolling the page. The rest of the row still scrolls.
        className="grid size-11 shrink-0 cursor-grab touch-none select-none place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing active:bg-accent sm:size-9"
        aria-label={`Move ${name}. Press space, then the arrow keys.`}
        title="Drag to reorder"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-5 sm:size-4" aria-hidden />
      </button>

      <Input
        ref={inputRef}
        value={item.label}
        aria-label={`Amenity ${position}`}
        aria-invalid={invalid || undefined}
        placeholder="Amenity, e.g. Live music"
        enterKeyHint={isLast ? "next" : undefined}
        autoCapitalize="sentences"
        onChange={(e) => onChange({ label: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter();
          }
        }}
        className={cn(
          // 16px below sm: iOS zooms into any smaller focused input.
          "h-11 min-w-0 flex-1 text-base sm:h-9 sm:text-sm",
          !item.isVisible &&
            "text-muted-foreground line-through decoration-muted-foreground/60",
          invalid && "border-destructive focus-visible:ring-destructive",
        )}
      />

      <div className="col-start-2 flex items-center justify-between gap-2 sm:contents">
        <label
          htmlFor={`vis-${item.rowId}`}
          className="flex h-11 shrink-0 cursor-pointer select-none items-center gap-2.5 rounded-md px-2 text-sm transition-colors duration-150 hover:bg-accent sm:h-9 sm:px-1.5"
        >
          <Checkbox
            id={`vis-${item.rowId}`}
            checked={item.isVisible}
            onCheckedChange={(checked) =>
              onChange({ isVisible: checked === true })
            }
          />
          <span>
            Show
            {/* Spelled out on phones, where the second line has room. */}
            <span className="sm:hidden"> on page</span>
          </span>
        </label>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onRemove}
          title="Remove"
          aria-label={`Remove ${name}`}
          className="size-11 shrink-0 text-muted-foreground hover:bg-danger-subtle hover:text-danger sm:size-9"
        >
          <Trash2 className="size-4" aria-hidden />
        </Button>
      </div>
    </li>
  );
}

function isDifferent(items: EditorItem[], saved: SavedItem[]) {
  if (items.length !== saved.length) return true;
  return items.some(
    (item, i) =>
      item.id !== saved[i].id ||
      item.label !== saved[i].label ||
      item.isVisible !== saved[i].isVisible,
  );
}

export default function PackageAmenitiesEditor({
  packageId,
}: {
  packageId: string;
}) {
  const utils = trpc.useUtils();
  const {
    data,
    isLoading,
    error: loadError,
    refetch,
    isRefetching,
  } = trpc.admin.packages.getPackageContent.useQuery({
    id: packageId,
  });

  const [items, setItems] = useState<EditorItem[]>([]);
  // What `items` was seeded from: the last saved list this editor accepted.
  // Dirty is measured against it, not against `data`, so a refetch that the
  // admin's edits are kept over does not make those edits look saved.
  const [baseline, setBaseline] = useState<SavedItem[] | null>(null);
  // Set by our own successful save: the next server list replaces the rows
  // (new amenities only get their database ids from that refetch).
  const acceptNextSeed = useRef(false);
  // Bumped after our own save, so the rows are re-seeded even when the saved
  // list came back identical (e.g. only trailing spaces were trimmed).
  const [seedGeneration, setSeedGeneration] = useState(0);
  // Set by a failed save; blank rows are then outlined until filled or removed.
  const [showBlanks, setShowBlanks] = useState(false);
  // The row "Add amenity" just created, so it (and only it) takes focus.
  const [focusRowId, setFocusRowId] = useState<string | null>(null);

  // Only the amenities slice of the shared query. Seeding from `data` itself
  // meant saving Details or Settings (which refetch the same query) wiped any
  // amenity edits that were not saved yet.
  const savedJson = data
    ? JSON.stringify(
        data.amenities.items.map(({ id, label, isVisible }) => ({
          id,
          label,
          isVisible,
        })),
      )
    : null;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const baselineRef = useRef(baseline);
  baselineRef.current = baseline;

  useEffect(() => {
    if (savedJson === null) return;
    const saved = JSON.parse(savedJson) as SavedItem[];
    const prev = baselineRef.current;
    const untouched = prev === null || !isDifferent(itemsRef.current, prev);
    if (untouched || acceptNextSeed.current) {
      acceptNextSeed.current = false;
      setItems(toEditorItems(saved));
    }
    setBaseline(saved);
  }, [savedJson, seedGeneration]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const {
    mutateAsync: saveItems,
    isPending,
    error: saveError,
  } = trpc.admin.packages.updateAmenityItems.useMutation({
    async onSuccess() {
      acceptNextSeed.current = true;
      await utils.admin.packages.getPackageContent.invalidate({
        id: packageId,
      });
    },
  });

  // Order, text or visibility differing from what was loaded.
  const dirty = useMemo(
    () => (baseline ? isDifferent(items, baseline) : false),
    [baseline, items],
  );

  const blankCount = items.filter((i) => i.label.trim().length === 0).length;

  function addItem() {
    const rowId = nextRowId();
    setFocusRowId(rowId);
    setItems((current) => [...current, { rowId, label: "", isVisible: true }]);
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setItems((current) => {
      const from = current.findIndex((i) => i.rowId === active.id);
      const to = current.findIndex((i) => i.rowId === over.id);
      if (from === -1 || to === -1) return current;
      return arrayMove(current, from, to);
    });
  }

  const save: SectionSave = async () => {
    const current = itemsRef.current;
    const cleaned = current
      .map((item) => ({ ...item, label: item.label.trim() }))
      .filter((item) => item.label.length > 0);

    if (cleaned.length !== current.length) {
      setShowBlanks(true);
      return "Fill in or remove the blank amenities.";
    }
    setShowBlanks(false);

    try {
      await saveItems({
        packageId,
        items: cleaned.map(({ id, label, isVisible }) => ({
          id,
          label,
          isVisible,
        })),
      });
      acceptNextSeed.current = true;
      setSeedGeneration((n) => n + 1);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Save failed.";
    }
  };

  useEditorSection("amenities", { dirty, pending: isPending }, save);

  if (loadError && !data) {
    return (
      <PackageTabError
        title="Couldn't load this package's amenities"
        message={loadError.message}
        onRetry={() => refetch()}
        retrying={isRefetching}
      />
    );
  }

  if (isLoading) {
    return <SectionSkeleton rows={4} />;
  }

  const hiddenCount = items.filter((i) => !i.isVisible).length;
  const formError =
    showBlanks && blankCount > 0
      ? `${blankCount === 1 ? "One amenity is" : `${blankCount} amenities are`} blank. Fill ${blankCount === 1 ? "it" : "them"} in or remove ${blankCount === 1 ? "it" : "them"}.`
      : saveError?.message;

  return (
    <div className="space-y-3">
      <AdminSection
        title="Amenities"
        description="The bullet list on the package page, in this order. Drag the handle to reorder (or focus it, then Space and the arrow keys). Untick Show to hide one without deleting it."
        actions={
          // Phones add from the bottom of the list, where the next row appears.
          items.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addItem}
              className="hidden sm:inline-flex"
            >
              <Plus className="mr-1.5 size-4" aria-hidden />
              Add amenity
            </Button>
          ) : null
        }
      >
        {items.length === 0 ? (
          <EmptyState
            icon={ListChecks}
            title="No amenities yet"
            description="Add the bullets customers see on the package page, such as Welcome drink or Live music."
            action={
              <Button type="button" onClick={addItem}>
                <Plus className="mr-1.5 size-4" aria-hidden />
                Add amenity
              </Button>
            }
          />
        ) : (
          <>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis]}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={items.map((i) => i.rowId)}
                strategy={verticalListSortingStrategy}
              >
                <ol
                  aria-label="Amenities"
                  className="divide-y rounded-md border"
                >
                  {items.map((item, index) => (
                    <SortableRow
                      key={item.rowId}
                      item={item}
                      position={index + 1}
                      invalid={showBlanks && item.label.trim().length === 0}
                      focusOnMount={item.rowId === focusRowId}
                      isLast={index === items.length - 1}
                      onChange={(patch) =>
                        setItems((current) =>
                          current.map((row, i) =>
                            i === index ? { ...row, ...patch } : row,
                          ),
                        )
                      }
                      onRemove={() =>
                        setItems((current) =>
                          current.filter((_, i) => i !== index),
                        )
                      }
                      onEnter={() => {
                        // Enter on the last row starts the next one.
                        if (index === items.length - 1) addItem();
                      }}
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
            <Button
              type="button"
              variant="outline"
              onClick={addItem}
              className="mt-2 h-11 w-full gap-1.5 border-dashed sm:hidden"
            >
              <Plus className="size-4" aria-hidden />
              Add amenity
            </Button>
            <p className="mt-2 text-[0.8125rem] leading-5 text-muted-foreground">
              {items.length} {items.length === 1 ? "amenity" : "amenities"}
              {hiddenCount > 0 ? `, ${hiddenCount} hidden` : ""}. Press Enter in
              the last row to add another.
            </p>
          </>
        )}
      </AdminSection>

      <FormError>{formError}</FormError>
    </div>
  );
}
