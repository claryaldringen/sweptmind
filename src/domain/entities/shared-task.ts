export interface SharedTask {
  id: string;
  connectionId: string;
  sourceTaskId: string;
  targetTaskId: string;
  createdAt: Date;
}

/** Public profile of a connected user – all the other party gets to see. */
export interface ShareUser {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
}

/** The little a user may see of the other party's copy of a shared task. */
export interface SharedTaskSummary {
  id: string;
  title: string;
  isCompleted: boolean;
}

/** A share seen from one side: who is on the other side and their copy of the task. */
export interface SharedTaskCounterpart {
  id: string;
  createdAt: Date;
  user: ShareUser;
  task: SharedTaskSummary;
}
