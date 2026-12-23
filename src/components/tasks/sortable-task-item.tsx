"use client";

import { memo, useMemo } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { TaskItem } from "./task-item";
import { useDragSelection } from "./task-rows-provider";
import type { Task } from "./types";

interface SortableTaskItemProps {
  task: Task;
  showListName?: boolean;
  isAnalyzing?: boolean;
}

/** Must be rendered inside TaskRowsProvider (SortableTaskList does that). */
export const SortableTaskItem = memo(function SortableTaskItem({
  task,
  showListName,
  isAnalyzing,
}: SortableTaskItemProps) {
  const { isSelected, ids: selectedIds } = useDragSelection(task.id);

  const data = useMemo(
    () => ({ type: "task", title: task.title, selectedCount: selectedIds.length, selectedIds }),
    [task.title, selectedIds],
  );
  // `active` comes from useSortable, not useDndContext(): the public dnd context changes
  // on every pointer move and would re-render every row of the list while dragging.
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, active } =
    useSortable({ id: task.id, data });

  const isDraggedElsewhere = active != null && String(active.id) !== task.id && isSelected;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : isDraggedElsewhere ? 0.4 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`outline-none ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
    >
      <TaskItem task={task} showListName={showListName} isAnalyzing={isAnalyzing} />
    </div>
  );
});
