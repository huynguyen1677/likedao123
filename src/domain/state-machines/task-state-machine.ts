import { FanpageStatus, TaskStatus } from '../enums';

const ALLOWED_TASK_TRANSITIONS: Record<TaskStatus, ReadonlySet<TaskStatus>> = {
  [TaskStatus.IDLE]: new Set([TaskStatus.VALIDATING]),
  [TaskStatus.VALIDATING]: new Set([TaskStatus.READY, TaskStatus.FAILED, TaskStatus.CANCELLING]),
  [TaskStatus.READY]: new Set([TaskStatus.RUNNING, TaskStatus.CANCELLING, TaskStatus.FAILED]),
  [TaskStatus.RUNNING]: new Set([
    TaskStatus.PAUSING,
    TaskStatus.PAUSED,
    TaskStatus.REVIEW_REQUIRED,
    TaskStatus.COMPLETED,
    TaskStatus.COMPLETED_WITH_ERRORS,
    TaskStatus.FAILED,
    TaskStatus.CANCELLING,
  ]),
  [TaskStatus.PAUSING]: new Set([TaskStatus.PAUSED, TaskStatus.CANCELLING]),
  [TaskStatus.PAUSED]: new Set([TaskStatus.RESUMING, TaskStatus.CANCELLING]),
  [TaskStatus.RESUMING]: new Set([TaskStatus.RUNNING, TaskStatus.PAUSED, TaskStatus.CANCELLING, TaskStatus.FAILED]),
  [TaskStatus.REVIEW_REQUIRED]: new Set([TaskStatus.RESUMING, TaskStatus.PAUSED, TaskStatus.CANCELLING, TaskStatus.FAILED]),
  [TaskStatus.CANCELLING]: new Set([TaskStatus.CANCELLED]),
  [TaskStatus.COMPLETED]: new Set([TaskStatus.IDLE]),
  [TaskStatus.COMPLETED_WITH_ERRORS]: new Set([TaskStatus.IDLE, TaskStatus.RESUMING]),
  [TaskStatus.FAILED]: new Set([TaskStatus.IDLE, TaskStatus.RESUMING]),
  [TaskStatus.CANCELLED]: new Set([TaskStatus.IDLE]),
};

const ALLOWED_FANPAGE_TRANSITIONS: Record<FanpageStatus, ReadonlySet<FanpageStatus>> = {
  [FanpageStatus.PENDING]: new Set([FanpageStatus.VALIDATING, FanpageStatus.CANCELLED, FanpageStatus.FAILED]),
  [FanpageStatus.VALIDATING]: new Set([
    FanpageStatus.READY,
    FanpageStatus.REVIEW_REQUIRED,
    FanpageStatus.FAILED,
    FanpageStatus.PAUSED,
    FanpageStatus.CANCELLED,
  ]),
  [FanpageStatus.READY]: new Set([
    FanpageStatus.SCANNING,
    FanpageStatus.PAUSED,
    FanpageStatus.FAILED,
    FanpageStatus.CANCELLED,
  ]),
  [FanpageStatus.SCANNING]: new Set([
    FanpageStatus.PAUSED,
    FanpageStatus.REVIEW_REQUIRED,
    FanpageStatus.COMPLETED,
    FanpageStatus.FAILED,
    FanpageStatus.CANCELLED,
  ]),
  [FanpageStatus.PAUSED]: new Set([
    FanpageStatus.VALIDATING,
    FanpageStatus.SCANNING,
    FanpageStatus.CANCELLED,
  ]),
  [FanpageStatus.REVIEW_REQUIRED]: new Set([
    FanpageStatus.PENDING,
    FanpageStatus.VALIDATING,
    FanpageStatus.FAILED,
    FanpageStatus.CANCELLED,
  ]),
  [FanpageStatus.COMPLETED]: new Set([]),
  [FanpageStatus.FAILED]: new Set([FanpageStatus.PENDING, FanpageStatus.CANCELLED]),
  [FanpageStatus.CANCELLED]: new Set([]),
};

export function canTransitionTaskStatus(from: TaskStatus, to: TaskStatus): boolean {
  if (from === to) return true;
  return ALLOWED_TASK_TRANSITIONS[from].has(to);
}

export function transitionTaskStatus(from: TaskStatus, to: TaskStatus): TaskStatus {
  if (!canTransitionTaskStatus(from, to)) {
    throw new Error(`Chuyển trạng thái tác vụ không hợp lệ: ${from} → ${to}`);
  }
  return to;
}

export function canTransitionFanpageStatus(from: FanpageStatus, to: FanpageStatus): boolean {
  if (from === to) return true;
  return ALLOWED_FANPAGE_TRANSITIONS[from].has(to);
}

export function transitionFanpageStatus(from: FanpageStatus, to: FanpageStatus): FanpageStatus {
  if (!canTransitionFanpageStatus(from, to)) {
    throw new Error(`Chuyển trạng thái Fanpage không hợp lệ: ${from} → ${to}`);
  }
  return to;
}

export function isTaskActive(status: TaskStatus): boolean {
  return (
    status === TaskStatus.VALIDATING ||
    status === TaskStatus.READY ||
    status === TaskStatus.RUNNING ||
    status === TaskStatus.PAUSING ||
    status === TaskStatus.RESUMING ||
    status === TaskStatus.CANCELLING
  );
}

export function isTaskTerminal(status: TaskStatus): boolean {
  return (
    status === TaskStatus.COMPLETED ||
    status === TaskStatus.COMPLETED_WITH_ERRORS ||
    status === TaskStatus.FAILED ||
    status === TaskStatus.CANCELLED
  );
}
