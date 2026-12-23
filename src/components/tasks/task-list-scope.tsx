"use client";

import type { ReactNode } from "react";
import { TaskSelectionProvider } from "@/components/providers/task-selection-provider";
import { TaskRowsProvider } from "./task-rows-provider";

/**
 * What a list of TaskItems needs around it: selection (multi-select, keyboard) and the
 * shared row machinery, which reads the selection and therefore sits inside it.
 * `taskIds` is the order the rows are shown in.
 */
export function TaskListScope({ taskIds, children }: { taskIds: string[]; children: ReactNode }) {
  return (
    <TaskSelectionProvider taskIds={taskIds}>
      <TaskRowsProvider>{children}</TaskRowsProvider>
    </TaskSelectionProvider>
  );
}
