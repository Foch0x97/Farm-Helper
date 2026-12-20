import { describeTrackedTask } from '../config/tracked-tasks';
import { listTasks, reviewTask } from '../models/task-journal';
import { readRoutineSnapshot } from '../models/routine-snapshots';
import { listPendingOperationSummaries } from './ranch/operation-state';

export { reviewTask };

type SchedulerStatus = { worker?: unknown; workerError?: string } | null | undefined;
type ReadScheduler = (accountId: string) => Promise<SchedulerStatus>;

export async function getTaskCenter(accountId: string, readScheduler: ReadScheduler) {
    let schedules: { worker: unknown; workerError: string | null } | null = null;
    try {
        const status = await readScheduler(accountId);
        schedules = { worker: status?.worker ?? null, workerError: status?.workerError ?? null };
    } catch {
        // The worker is optional. Persisted history remains available after a stop or restart.
    }
    return {
        history: listTasks(accountId).map((row: any) => ({
            ...row,
            ...describeTrackedTask(row.task),
        })),
        schedules,
        routines: readRoutineSnapshot(accountId),
        ranchPending: listPendingOperationSummaries(accountId),
        spendingPending: require('./automatic-spending').pendingAutomaticSpending(accountId),
    };
}
