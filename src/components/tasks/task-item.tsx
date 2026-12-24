"use client";

import { memo, useMemo, useState, useEffect, useRef, type MouseEvent } from "react";
import {
  Bell,
  CalendarDays,
  Lightbulb,
  Link2,
  Lock,
  MapPin,
  Monitor,
  AlertTriangle,
  Paperclip,
  Repeat,
  Smartphone,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { getTagColorClasses } from "@/lib/tag-colors";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { isPast, parseISO, startOfDay } from "date-fns";
import { getDateFnsLocale } from "@/lib/i18n/date-fns-locale";
import { useTranslations } from "@/lib/i18n";
import { formatRecurrenceLabel } from "@/domain/services/recurrence";
import { formatDueDate, formatTaskDate } from "@/lib/format-task-date";
import { TaskContextMenuItems } from "./task-context-menu-items";
import { TaskRowsProvider, useHasTaskRows, useTaskRow } from "./task-rows-provider";
import { TaskRowFlag } from "./task-row-state";
import type { Task } from "./types";

interface TaskItemProps {
  task: Task;
  showListName?: boolean;
  onDelete?: () => void;
  fadingOut?: boolean;
  /** The background AI analysis is looking at this task right now */
  isAnalyzing?: boolean;
}

/**
 * One row of a task list.
 *
 * Re-renders only when its own task or its own state (open, selected, nearby, in
 * conflict, being analysed) changes: everything shared by the rows — URL, selection,
 * app data, position, mutations, dialogs — lives in TaskRowsProvider, which the lists
 * render once. A row used without one gets its own, at the old per-row price.
 */
export const TaskItem = memo(function TaskItem(props: TaskItemProps) {
  const hasRows = useHasTaskRows();
  if (hasRows) return <TaskRow {...props} />;
  return (
    <TaskRowsProvider>
      <TaskRow {...props} />
    </TaskRowsProvider>
  );
});

function TaskRow({
  task,
  showListName = false,
  onDelete,
  fadingOut: externalFadingOut = false,
  isAnalyzing = false,
}: TaskItemProps) {
  const { t, tArray, locale: appLocale } = useTranslations();
  const dateFnsLocale = getDateFnsLocale(appLocale);
  const { flags, listDeviceContext, isDesktop, today, aiEnabled, actions } = useTaskRow(task);
  const isSelected = (flags & TaskRowFlag.Selected) !== 0;
  const isHighlighted = isSelected || (flags & TaskRowFlag.Active) !== 0;
  const hasFocus = (flags & TaskRowFlag.Focused) !== 0;
  const inlineEdit = (flags & TaskRowFlag.InlineEdit) !== 0;
  const isConflicting = (flags & TaskRowFlag.Conflicting) !== 0;
  const locationNearby = (flags & TaskRowFlag.Nearby) !== 0;
  const deviceContext = isDesktop ? "computer" : "phone";

  const [localChecked, setLocalChecked] = useState<boolean | null>(null);
  const [prevIsCompleted, setPrevIsCompleted] = useState(task.isCompleted);
  const [fadingOut, setFadingOut] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const completionTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const taskRef = useRef(task);
  useEffect(() => {
    taskRef.current = task;
  });

  useEffect(() => {
    return () => completionTimersRef.current.forEach(clearTimeout);
  }, []);

  useEffect(() => {
    if (isSelected && rowRef.current) {
      rowRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [isSelected]);

  if (prevIsCompleted !== task.isCompleted) {
    setPrevIsCompleted(task.isCompleted);
    if (localChecked !== null && task.isCompleted === localChecked) {
      setLocalChecked(null);
    }
  }

  const visuallyCompleted = localChecked ?? task.isCompleted;

  const {
    completedSteps,
    totalSteps,
    hasTags,
    isDueToday,
    isOverdue,
    hasReminder,
    isReminderToday,
    hasRecurrence,
    hasLocation,
    deviceMatch,
    hasAttachments,
    isBlocked,
    dependentCount,
    hasMetadata,
  } = useMemo(() => {
    const completedSteps = task.steps?.filter((s) => s.isCompleted).length ?? 0;
    const totalSteps = task.steps?.length ?? 0;
    const hasTags = (task.tags?.length ?? 0) > 0;
    const dueDateParsed = task.dueDate ? parseISO(task.dueDate) : null;
    const isDueToday = task.dueDate?.split("T")[0] === today;
    const isOverdue =
      dueDateParsed && !task.isCompleted && !isDueToday && isPast(startOfDay(dueDateParsed));
    const hasReminder = !!task.reminderAt;
    const isReminderToday = task.reminderAt?.split("T")[0] === today;
    const hasRecurrence = !!task.recurrence;
    const hasLocation = !!task.location;
    const deviceMatch =
      !locationNearby &&
      (task.deviceContext === deviceContext || listDeviceContext === deviceContext);
    const hasAttachments = (task.attachments?.length ?? 0) > 0;
    const isBlocked = !!task.blockedByTaskId && task.blockedByTaskIsCompleted === false;
    const dependentCount = task.dependentTaskCount ?? 0;
    const hasMetadata =
      isBlocked ||
      dependentCount > 0 ||
      (showListName && task.list) ||
      task.dueDate ||
      totalSteps > 0 ||
      hasTags ||
      hasReminder ||
      hasRecurrence ||
      hasLocation ||
      hasAttachments ||
      deviceMatch ||
      task.isSharedTo ||
      task.isSharedFrom;

    return {
      completedSteps,
      totalSteps,
      hasTags,
      isDueToday,
      isOverdue,
      hasReminder,
      isReminderToday,
      hasRecurrence,
      hasLocation,
      deviceMatch,
      hasAttachments,
      isBlocked,
      dependentCount,
      hasMetadata,
    };
  }, [task, locationNearby, listDeviceContext, deviceContext, showListName, today]);

  function handleClick(e: MouseEvent) {
    const modifiers = { metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey };
    if (modifiers.metaKey || modifiers.ctrlKey || modifiers.shiftKey) e.preventDefault();
    actions.click(task.id, modifiers);
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={rowRef}
          data-testid="task-row"
          data-task-id={task.id}
          className={cn(
            "group hover:bg-accent flex cursor-pointer items-center gap-3 rounded-md px-4 py-2.5 transition-all duration-500",
            isHighlighted && hasFocus && "bg-accent",
            isHighlighted && !hasFocus && "bg-accent/50",
            isConflicting && "bg-red-50 dark:bg-red-950/20",
            locationNearby && "bg-emerald-50 dark:bg-emerald-950/30",
            deviceMatch && "bg-yellow-50 dark:bg-yellow-950/30",
            (fadingOut || externalFadingOut) && "opacity-0",
          )}
          onMouseDown={(e) => {
            if (e.shiftKey) e.preventDefault();
          }}
          onClick={handleClick}
          onContextMenu={() => actions.selectForContextMenu(task.id)}
        >
          <Checkbox
            checked={visuallyCompleted}
            onCheckedChange={() => {
              const completing = !visuallyCompleted;
              setLocalChecked(completing);
              if (completing) {
                // Show checkmark, then fade out, then fire mutation
                completionTimersRef.current = [
                  setTimeout(() => setFadingOut(true), 400),
                  // The task as it is when the timer fires, not as it was on click
                  setTimeout(() => actions.toggleCompleted(taskRef.current), 900),
                ];
              } else {
                actions.toggleCompleted(task);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="rounded-full"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {inlineEdit ? (
                <input
                  key={task.id + task.title}
                  defaultValue={task.title}
                  size={task.title.length || 1}
                  onClick={(e: MouseEvent<HTMLInputElement>) => e.stopPropagation()}
                  onChange={(e) => {
                    e.target.size = e.target.value.length || 1;
                  }}
                  onBlur={(e) => {
                    const newTitle = e.target.value.trim();
                    if (newTitle && newTitle !== task.title) {
                      actions.updateTask(task.id, { title: newTitle });
                    } else {
                      e.target.value = task.title;
                      e.target.size = task.title.length || 1;
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.currentTarget.value = task.title;
                      e.currentTarget.size = task.title.length || 1;
                      e.currentTarget.blur();
                    }
                  }}
                  className={cn(
                    "max-w-full min-w-0 bg-transparent text-sm outline-none",
                    visuallyCompleted && "text-muted-foreground line-through",
                  )}
                />
              ) : (
                <span
                  className={cn(
                    "text-sm break-words",
                    visuallyCompleted && "text-muted-foreground line-through",
                  )}
                >
                  {task.title}
                </span>
              )}
              {task.aiAnalysis &&
                (task.aiAnalysis.suggestedTitle ||
                  task.aiAnalysis.decomposition?.length ||
                  task.aiAnalysis.duplicateTaskId ||
                  task.aiAnalysis.callIntent) &&
                aiEnabled && (
                  <button
                    type="button"
                    aria-label={task.aiAnalysis.suggestion ?? t("premium.aiNotActionable")}
                    title={task.aiAnalysis.suggestion ?? t("premium.aiNotActionable")}
                    onClick={(e) => {
                      e.stopPropagation();
                      actions.openAiSuggestion(task.id);
                    }}
                    className="cursor-pointer"
                  >
                    <Lightbulb className="h-5 w-5 shrink-0 text-yellow-500" />
                  </button>
                )}
              {aiEnabled && isAnalyzing && !task.aiAnalysis && (
                <span title={t("premium.aiAnalyzing")}>
                  <Lightbulb className="h-3.5 w-3.5 shrink-0 animate-pulse text-yellow-500/50" />
                </span>
              )}
            </div>
            {hasMetadata && (
              <div className="flex items-center gap-1 text-xs">
                {showListName && task.list && (
                  <span className="text-muted-foreground">{task.list.name}</span>
                )}
                {showListName && task.list && (task.dueDate || totalSteps > 0) && (
                  <span className="text-muted-foreground">·</span>
                )}
                {task.dueDate && (
                  <span
                    className={cn(
                      "flex items-center gap-0.5",
                      isOverdue
                        ? "text-red-600"
                        : isDueToday
                          ? "text-blue-500"
                          : "text-muted-foreground",
                    )}
                    title={t("tasks.iconDueDate")}
                  >
                    <CalendarDays className="h-3 w-3" />
                    {formatDueDate(task.dueDate, task.dueDateEnd ?? null, {
                      locale: appLocale,
                      dateFnsLocale,
                      dayLabel: isDueToday ? t("tasks.today") : undefined,
                    })}
                  </span>
                )}
                {task.dueDate && (hasReminder || totalSteps > 0) && (
                  <span className="text-muted-foreground">·</span>
                )}
                {hasReminder && (
                  <span
                    className={cn(
                      "flex items-center gap-0.5",
                      isReminderToday ? "text-blue-500" : "text-muted-foreground",
                    )}
                    title={t("tasks.iconReminder")}
                  >
                    <Bell className="h-3 w-3" />
                    {formatTaskDate(task.reminderAt!, {
                      locale: appLocale,
                      dateFnsLocale,
                      dayLabel: isReminderToday ? t("tasks.today") : undefined,
                    })}
                  </span>
                )}
                {hasReminder && (hasRecurrence || totalSteps > 0) && (
                  <span className="text-muted-foreground">·</span>
                )}
                {hasRecurrence && (
                  <span
                    className="text-muted-foreground flex items-center gap-0.5"
                    title={t("tasks.iconRecurrence")}
                  >
                    <Repeat className="h-3 w-3" />
                    {formatRecurrenceLabel(task.recurrence ?? null, {
                      everyDay: t("recurrence.everyDay"),
                      everyNDays: (n) => t("recurrence.everyNDays", { n }),
                      everyNWeeks: (n) => t("recurrence.everyNWeeks", { n }),
                      everyMonth: t("recurrence.everyMonth"),
                      everyNMonths: (n) => t("recurrence.everyNMonths", { n }),
                      everyLastDay: t("recurrence.everyLastDay"),
                      everyYear: t("recurrence.everyYear"),
                      everyNYears: (n) => t("recurrence.everyNYears", { n }),
                      daysShort: tArray("recurrence.daysShort"),
                      weekStartsOn: dateFnsLocale.options?.weekStartsOn ?? 0,
                    })}
                  </span>
                )}
                {hasRecurrence && totalSteps > 0 && (
                  <span className="text-muted-foreground">·</span>
                )}
                {totalSteps > 0 && (
                  <span className="text-muted-foreground">
                    {completedSteps}/{totalSteps}
                  </span>
                )}
                {hasTags && (totalSteps > 0 || task.dueDate || (showListName && task.list)) && (
                  <span className="text-muted-foreground">·</span>
                )}
                {task.tags?.map((tag) => {
                  const colors = getTagColorClasses(tag.color);
                  return (
                    <Badge
                      key={tag.id}
                      variant="secondary"
                      className={cn("h-4 px-1.5 text-[10px]", colors.bg, colors.text)}
                    >
                      {tag.name}
                    </Badge>
                  );
                })}
                {hasLocation &&
                  (hasTags ||
                    totalSteps > 0 ||
                    task.dueDate ||
                    hasReminder ||
                    (showListName && task.list)) && (
                    <span className="text-muted-foreground">·</span>
                  )}
                {hasLocation && (
                  <span
                    className={cn(
                      "group/loc flex items-center gap-0.5",
                      locationNearby ? "text-green-500" : "text-muted-foreground",
                    )}
                  >
                    <MapPin className={cn("h-3 w-3", locationNearby && "animate-pulse")} />
                    {task.location!.name}
                    <button
                      type="button"
                      aria-label={t("tasks.removeLocation")}
                      onClick={(e) => {
                        e.stopPropagation();
                        actions.updateTask(task.id, { locationId: null });
                      }}
                      className="rounded-full p-0.5 opacity-0 transition-opacity group-hover/loc:opacity-100 hover:bg-black/10 dark:hover:bg-white/10"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
                {hasAttachments &&
                  (hasLocation ||
                    hasTags ||
                    totalSteps > 0 ||
                    task.dueDate ||
                    hasReminder ||
                    hasRecurrence ||
                    (showListName && task.list)) && (
                    <span className="text-muted-foreground">·</span>
                  )}
                {hasAttachments && (
                  <span
                    className="text-muted-foreground flex items-center gap-0.5"
                    title={t("tasks.iconAttachments")}
                  >
                    <Paperclip className="h-3 w-3" />
                  </span>
                )}
                {deviceMatch &&
                  (hasAttachments ||
                    hasLocation ||
                    hasTags ||
                    totalSteps > 0 ||
                    task.dueDate ||
                    hasReminder ||
                    (showListName && task.list)) && (
                    <span className="text-muted-foreground">·</span>
                  )}
                {deviceMatch && (
                  <span
                    className="flex items-center gap-0.5 text-yellow-500"
                    title={
                      listDeviceContext === "phone"
                        ? t("tasks.iconDevicePhone")
                        : t("tasks.iconDeviceDesktop")
                    }
                  >
                    {listDeviceContext === "phone" ? (
                      <Smartphone className="h-3 w-3 animate-pulse" />
                    ) : (
                      <Monitor className="h-3 w-3 animate-pulse" />
                    )}
                  </span>
                )}
                {isBlocked &&
                  (deviceMatch ||
                    hasAttachments ||
                    hasLocation ||
                    hasTags ||
                    totalSteps > 0 ||
                    task.dueDate ||
                    hasReminder ||
                    (showListName && task.list)) && (
                    <span className="text-muted-foreground">·</span>
                  )}
                {isBlocked && (
                  <span
                    className="text-muted-foreground flex items-center gap-0.5"
                    title={t("tasks.iconBlocked")}
                  >
                    <Lock className="h-3 w-3" />
                  </span>
                )}
                {dependentCount > 0 &&
                  (isBlocked ||
                    deviceMatch ||
                    hasAttachments ||
                    hasLocation ||
                    hasTags ||
                    totalSteps > 0 ||
                    task.dueDate ||
                    hasReminder ||
                    (showListName && task.list)) && (
                    <span className="text-muted-foreground">·</span>
                  )}
                {dependentCount > 0 && (
                  <span
                    className="text-muted-foreground flex items-center gap-0.5"
                    title={t("tasks.iconDependents")}
                  >
                    <Link2 className="h-3 w-3" />
                    {dependentCount}
                  </span>
                )}
                {isConflicting && (
                  <span
                    className="flex items-center gap-0.5 text-red-600"
                    title={t("tasks.iconConflict")}
                  >
                    <AlertTriangle className="h-3 w-3" />
                  </span>
                )}
                {task.isGoogleCalendarEvent && (
                  <span className="flex items-center gap-0.5 text-blue-600" title="Google Calendar">
                    <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M19 4h-1V3c0-.6-.4-1-1-1s-1 .4-1 1v1H8V3c0-.6-.4-1-1-1s-1 .4-1 1v1H5C3.3 4 2 5.3 2 7v12c0 1.7 1.3 3 3 3h14c1.7 0 3-1.3 3-3V7c0-1.7-1.3-3-3-3zm1 15c0 .6-.4 1-1 1H5c-.6 0-1-.4-1-1v-9h16v9zm0-11H4V7c0-.6.4-1 1-1h1v1c0 .6.4 1 1 1s1-.4 1-1V6h8v1c0 .6.4 1 1 1s1-.4 1-1V6h1c.6 0 1 .4 1 1v1z" />
                      <text
                        x="12"
                        y="18"
                        textAnchor="middle"
                        fontSize="8"
                        fontWeight="bold"
                        fill="currentColor"
                      >
                        G
                      </text>
                    </svg>
                  </span>
                )}
                {task.isSharedTo && (
                  <span
                    className="flex items-center gap-0.5 text-blue-500"
                    title={t("sharing.sharedTo")}
                  >
                    <Users className="h-3 w-3" />
                  </span>
                )}
                {task.isSharedFrom && (
                  <span
                    className="flex items-center gap-0.5 text-amber-500"
                    title={t("sharing.incomingTasks")}
                  >
                    <Link2 className="h-3 w-3" />
                  </span>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label={t("common.deleteConfirmAction")}
            className={cn(
              "shrink-0 cursor-pointer transition-opacity",
              isDesktop ? "opacity-0 group-hover:opacity-100" : "opacity-60",
            )}
            onClick={(e) => {
              e.stopPropagation();
              actions.requestDelete(task, onDelete);
            }}
          >
            <Trash2 className="text-muted-foreground h-4 w-4" />
          </button>
        </div>
      </ContextMenuTrigger>
      {/* Mounted only while the menu is open */}
      <ContextMenuContent>
        <TaskContextMenuItems task={task} onDelete={onDelete} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
