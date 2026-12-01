import { get, post, put } from './http';
import type { Plan, PlanContent } from '../shared/domain';
import type { WorkspaceResponse } from './workspace-api';

export interface PlanResponse {
  item: Plan & { version: string };
}

type PlanInput = Pick<Plan, 'title' | 'yearId'> & PlanContent;

export function getPlan(id: string): Promise<PlanResponse> {
  return get(`/v1/plans/${encodeURIComponent(id)}`);
}

export function createPlan(value: PlanInput): Promise<WorkspaceResponse> {
  return post('/v1/plans', value);
}

export function updatePlan(id: string, version: string, value: PlanInput): Promise<WorkspaceResponse> {
  return put(`/v1/plans/${encodeURIComponent(id)}`, { ...value, version });
}

export function submitPlan(id: string, version: string): Promise<WorkspaceResponse> {
  return post(`/v1/plans/${encodeURIComponent(id)}/submit`, { version });
}

export function reviewPlan(id: string, version: string, approved: boolean, reason?: string): Promise<WorkspaceResponse> {
  return post(`/v1/plans/${encodeURIComponent(id)}/review`, { version, approved, reason });
}
