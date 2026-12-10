"use client";
/**
 * The board every workflow screen uses: columns for the stages, cards that are dragged where the
 * viewer may take them, and the same moves in each card's menu for keyboard and screen readers.
 * What a card says and which moves exist come from the screen that uses it.
 */
import { closestCorners, DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type Active, type Over } from "@dnd-kit/core";
import clsx from "clsx";
import { MoreHorizontal, Plus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import type { Tone } from "@/lib/constants";
import { BoardJump } from "./board-jump";
import { useFeedback } from "./feedback";
import { Menu, type MenuItem } from "./menu";
import { Badge, iconButtonClass } from "./ui";

export type KanbanColumn = {
  id: string; label: string; tone?: Tone;
  /** A line under the title, such as how the cards break down. */
  note?: string;
  add?: { label: string; run: () => void };
  /** Said when the column holds nothing. */
  empty?: string;
  /** Coloured edge: what is here wants attention. */
  stress?: "danger" | "warning";
};

const cardClass = "group relative rounded-md border border-line bg-surface p-2.5 transition-colors";
/** Cards drawn per column before asking for more, so a long history does not slow the screen. */
export const CARDS = 20;

type Props<T> = {
  /** Names the drag area; unique on the page. */ id: string;
  /** What the board shows, for screen readers. */ label: string;
  columns: KanbanColumn[];
  items: T[];
  keyOf: (item: T) => string;
  columnOf: (item: T) => string;
  /** The item's short name, used in menus and messages. */ nameOf: (item: T) => string;
  card: (item: T) => ReactNode;
  /** Columns this viewer may move the item to. None means it stays put. */
  targets?: (item: T) => string[];
  onMove?: (item: T, to: string) => void;
  /** Menu entries of the module's own, listed before "Move to". */
  actions?: (item: T) => MenuItem[];
  /** Why a drop was refused, when the screen can say more than "cannot be moved". */
  refusal?: (item: T, to: string) => string | undefined;
  /** A whole menu of the module's own. It is handed the "Move to" entries, so that every way of
   * moving a card by hand also exists without dragging. */
  menu?: (item: T, moves: MenuItem[]) => ReactNode;
  sort?: (a: T, b: T) => number;
  hint?: string;
};

function Card<T>({ item, id, movable, stress, children, menu }: { item: T; id: string; movable: boolean; stress?: string; children: ReactNode; menu: ReactNode }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id, disabled: !movable, data: { item } });
  return (
    <li ref={setNodeRef} {...listeners} className={clsx(cardClass, "hover:border-line-strong", movable && "md:cursor-grab", isDragging && "opacity-40", stress === "danger" && "border-l-3 border-l-danger", stress === "warning" && "border-l-3 border-l-warning")}>
      <div className={menu ? "[&>*:first-child]:pr-7" : undefined}>{children}</div>
      {/* The menu is not part of the handle, so opening it never starts a drag. */}
      {/* Dialogs opened from it are inside it as far as events go, so touch is stopped here as well. */}
      {menu && <span className="absolute top-1 right-1" onPointerDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>{menu}</span>}
    </li>
  );
}

function Column({ column, count, dimmed, accepting, children }: { column: KanbanColumn; count: number; dimmed: boolean; accepting: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id || "none" });
  return (
    <section ref={setNodeRef} data-column={column.id || "none"} aria-label={`${column.label}, ${count}`}
      className={clsx("flex w-[17rem] shrink-0 snap-start flex-col rounded-lg border bg-surface-2 transition-opacity md:w-auto md:max-w-80 md:min-w-56 md:flex-1", dimmed && "opacity-45", isOver && accepting ? "border-accent bg-accent-soft" : "border-line")}>
      <div className="px-2.5 py-1.5">
        <h3 className="flex min-h-6 items-center gap-2 text-xs font-medium">
          <Badge tone={column.tone ?? "neutral"} dot>{column.label}</Badge><span className="text-muted tabular-nums">{count}</span>
          {column.add && <button type="button" aria-label={column.add.label} title={column.add.label} className={clsx(iconButtonClass, "ml-auto !size-6")} onClick={column.add.run}><Plus size={14} aria-hidden /></button>}
        </h3>
        {column.note && <p className="mt-0.5 text-xs text-muted">{column.note}</p>}
      </div>
      <ul className="flex min-h-28 flex-1 flex-col gap-1.5 px-1.5 pb-1.5">{children}</ul>
    </section>
  );
}

export function Kanban<T>({ id, label, columns, items, keyOf, columnOf, nameOf, card, targets, onMove, refusal, actions, menu, sort, hint }: Props<T>) {
  const { toast } = useFeedback();
  const row = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<T | null>(null);
  const [shown, setShown] = useState<Record<string, number>>({});
  // A card that changes column while the board is open stays in view, however long that column is.
  const [places, setPlaces] = useState(() => ({ at: new Map(items.map((i) => [keyOf(i), columnOf(i)])), moved: new Set<string>() }));
  if (items.some((i) => places.at.get(keyOf(i)) !== columnOf(i))) {
    const at = new Map(places.at), moved = new Set(places.moved);
    for (const item of items) {
      const key = keyOf(item), column = columnOf(item);
      if (at.has(key) && at.get(key) !== column) moved.add(key);
      at.set(key, column);
    }
    setPlaces({ at, moved });
  }
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // A short press first, so swiping across the board still scrolls it.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );
  const mayMove = (item: T) => (onMove ? targets?.(item) ?? [] : []);
  const inColumn = (column: KanbanColumn) => {
    const list = items.filter((item) => columnOf(item) === column.id);
    return sort ? list.sort(sort) : list;
  };
  const labelOf = (value: string) => columns.find((c) => c.id === value)?.label ?? value;
  const drop = (item: T, to: string) => {
    if (to === columnOf(item)) return;
    if (mayMove(item).includes(to)) onMove!(item, to);
    else toast(refusal?.(item, to) ?? `${nameOf(item)} cannot be moved to ${labelOf(to)}`, "error");
  };
  const menuFor = (item: T) => {
    const targetsShown = mayMove(item).filter((to) => columns.some((c) => c.id === to));
    const moves: MenuItem[] = targetsShown.length ? [{ type: "label", label: "Move to" }, ...targetsShown.map((to) => ({ label: labelOf(to), onSelect: () => onMove!(item, to) }))] : [];
    if (menu) return menu(item, moves);
    const own = actions?.(item) ?? [];
    const entries: MenuItem[] = [...own, ...(own.length && moves.length ? [{ type: "separator" } as const] : []), ...moves];
    return entries.length ? <Menu label={`Actions for ${nameOf(item)}`} items={entries} triggerClass={iconButtonClass} trigger={<MoreHorizontal size={16} aria-hidden />} /> : null;
  };

  // Spoken by name; without this a screen reader would be given the records' internal ids.
  const named = (active: { data: { current?: unknown } }) => nameOf((active.data.current as { item: T }).item);
  const over = (target: { id: string | number } | null) => (target ? labelOf(target.id === "none" ? "" : String(target.id)) : "");
  const accessibility = {
    screenReaderInstructions: { draggable: "To move a card without dragging, use the Move to entries in its menu." },
    announcements: {
      onDragStart: ({ active }: { active: Active }) => `Picked up ${named(active)}`,
      onDragOver: ({ over: target }: { over: Over | null }) => (target ? `Over ${over(target)}` : ""),
      onDragEnd: ({ active, over: target }: { active: Active; over: Over | null }) => (target ? `${named(active)} dropped on ${over(target)}` : `${named(active)} put back`),
      onDragCancel: ({ active }: { active: Active }) => `${named(active)} put back`,
    },
  };

  return (
    <DndContext id={id} accessibility={accessibility} sensors={sensors} collisionDetection={closestCorners} onDragCancel={() => setDragging(null)}
      onDragStart={({ active }) => setDragging((active.data.current as { item: T }).item)}
      onDragEnd={({ active, over }) => {
        setDragging(null);
        if (over) drop((active.data.current as { item: T }).item, over.id === "none" ? "" : String(over.id));
      }}>
      <h2 className="sr-only">{label}</h2>
      <BoardJump board={row} columns={columns.map((c) => ({ value: c.id || "none", label: c.label, count: inColumn(c).length }))} />
      {/* Focusable, so a board with nothing to tab to can still be scrolled from the keyboard. */}
      <div ref={row} tabIndex={0} role="group" aria-label={`${label}, columns`} className={clsx("relative flex items-stretch gap-2.5 overflow-x-auto scroll-smooth rounded-lg pb-2", !dragging && "max-md:snap-x max-md:snap-mandatory")}>
        {columns.map((column) => {
          const list = inColumn(column);
          const limit = shown[column.id] ?? CARDS;
          const accepting = !!dragging && mayMove(dragging).includes(column.id);
          const visible = list.filter((item, i) => i < limit || places.moved.has(keyOf(item)));
          const hidden = list.length - visible.length;
          return (
            <Column key={column.id || "none"} column={column} count={list.length} accepting={accepting} dimmed={!!dragging && !accepting && columnOf(dragging) !== column.id}>
              {visible.map((item) => (
                <Card key={keyOf(item)} id={keyOf(item)} item={item} movable={mayMove(item).length > 0} stress={column.stress} menu={menuFor(item)}>{card(item)}</Card>
              ))}
              {list.length === 0 && <li className="rounded-md border border-dashed border-line px-2 py-4 text-center text-xs text-muted">{column.empty ?? "Nothing here"}</li>}
              {hidden > 0 && <li><button type="button" className="btn w-full rounded-md py-1.5 text-xs font-medium text-accent-text hover:bg-hover" onClick={() => setShown((s) => ({ ...s, [column.id]: limit + CARDS }))}>Show {Math.min(CARDS, hidden)} more of {hidden}</button></li>}
            </Column>
          );
        })}
      </div>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      {/* No drop animation: the card is already where it was put. */}
      <DragOverlay dropAnimation={null}>{dragging && <div className={clsx(cardClass, "drag-lift border-accent shadow-pop")}>{card(dragging)}</div>}</DragOverlay>
    </DndContext>
  );
}
