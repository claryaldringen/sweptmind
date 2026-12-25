"use client";

import { memo, useMemo } from "react";
import { useDraggable } from "@dnd-kit/core";
import { TaskItem } from "./task-item";
import type { Task } from "./types";

interface DraggableTaskItemProps {
  task: Task;
  showListName?: boolean;
  isAnalyzing?: boolean;
}

export const DraggableTaskItem = memo(function DraggableTaskItem({
  task,
  showListName,
  isAnalyzing,
}: DraggableTaskItemProps) {
  const data = useMemo(() => ({ type: "task", title: task.title }), [task.title]);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data });

  return (
    <div
      ref={setNodeRef}
      style={{ opacity: isDragging ? 0.5 : 1 }}
      {...attributes}
      {...listeners}
      className={isDragging ? "cursor-grabbing" : "cursor-grab"}
    >
      <TaskItem task={task} showListName={showListName} isAnalyzing={isAnalyzing} />
    </div>
  );
});
