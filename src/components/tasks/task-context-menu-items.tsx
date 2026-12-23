"use client";

import { CalendarDays, Check, FolderOutput, List, RotateCcw, Trash2 } from "lucide-react";
import { addDays, format } from "date-fns";
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { useLists } from "@/components/providers/app-data-provider";
import { useTaskSelectionOptional } from "@/components/providers/task-selection-provider";
import { useTranslations } from "@/lib/i18n";
import { useTaskRowActions } from "./task-rows-provider";
import type { Task } from "./types";

const dateInDays = (days: number) => format(addDays(new Date(), days), "yyyy-MM-dd");

/**
 * Contents of a task's context menu. A component of its own so that it exists only
 * while a menu is open: it lists every list of the user, and building that for every
 * row on every render was a large part of what rendering the task list cost.
 */
export function TaskContextMenuItems({ task, onDelete }: { task: Task; onDelete?: () => void }) {
  const { t } = useTranslations();
  const { lists } = useLists();
  const actions = useTaskRowActions();
  const selectedIds = useTaskSelectionOptional()?.selectedIds;
  const isBulkMode = selectedIds != null && selectedIds.has(task.id) && selectedIds.size >= 2;

  if (isBulkMode) {
    const bulkIds = [...selectedIds];
    return (
      <>
        <ContextMenuItem disabled className="text-muted-foreground text-xs">
          {t("bulkSelectedCount", { count: String(selectedIds.size) })}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => actions.setTasksCompleted(bulkIds, true)}>
          <Check className="mr-2 h-4 w-4" />
          {t("bulkComplete")}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => actions.setTasksCompleted(bulkIds, false)}>
          <RotateCcw className="mr-2 h-4 w-4" />
          {t("bulkUncomplete")}
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <List className="mr-2 h-4 w-4" />
            {t("bulkMoveTo")}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {lists.map((list) => (
              <ContextMenuItem
                key={list.id}
                onClick={() => actions.moveTasksToList(bulkIds, list.id)}
              >
                {list.name}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <CalendarDays className="mr-2 h-4 w-4" />
            {t("bulkSetDueDate")}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onClick={() => actions.setTasksDueDate(bulkIds, dateInDays(0))}>
              {t("tasks.today")}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => actions.setTasksDueDate(bulkIds, dateInDays(1))}>
              {t("tasks.tomorrow")}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => actions.setTasksDueDate(bulkIds, dateInDays(2))}>
              {t("tasks.dayAfterTomorrow")}
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={() => actions.requestBulkDelete(bulkIds)}>
          <Trash2 className="mr-2 h-4 w-4" />
          {t("bulkDelete")}
        </ContextMenuItem>
      </>
    );
  }

  return (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <List className="mr-2 h-4 w-4" />
          {t("tasks.moveTo")}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {lists.map((list) => (
            <ContextMenuItem
              key={list.id}
              disabled={list.id === task.list?.id}
              onClick={() => actions.updateTask(task.id, { listId: list.id })}
            >
              {list.name}
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <CalendarDays className="mr-2 h-4 w-4" />
          {t("datePicker.dueDate")}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuItem onClick={() => actions.setDueInDays(task.id, 0)}>
            {t("tasks.today")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => actions.setDueInDays(task.id, 1)}>
            {t("tasks.tomorrow")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => actions.setDueInDays(task.id, 2)}>
            {t("tasks.dayAfterTomorrow")}
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuItem onClick={() => actions.convertToList(task)}>
        <FolderOutput className="mr-2 h-4 w-4" />
        {t("tasks.convertToList")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem variant="destructive" onClick={() => actions.requestDelete(task, onDelete)}>
        <Trash2 className="mr-2 h-4 w-4" />
        {t("common.deleteConfirmAction")}
      </ContextMenuItem>
    </>
  );
}
