import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { HttpError } from '../api/http';
import { changePassword as updatePassword, getSession, login as signIn, logout as signOut } from '../api/session-api';
import { getWorkspace, saveIndicatorResult as updateIndicatorResult, saveTaskProgress as updateTaskProgress, sendCommand } from '../api/workspace-api';
import { createPlan, getPlan, reviewPlan, submitPlan, updatePlan } from '../api/plans-api';
import { saveAdministration } from '../api/admin-api';
import { deleteTask } from '../api/tasks-api';
import type { Command, Plan, Store } from '../shared/domain';

const emptyStore = (): Store => ({ version: 1, users: [], units: [], years: [], plans: [], tasks: [], indicators: [], strategies: [], logs: [] });

async function resolvePlanVersion(id: string, currentPlan?: Plan): Promise<string> {
  if (currentPlan?.version) return currentPlan.version;

  // Phản hồi từ Node cũ có thể thiếu version. Đối chiếu các trường
  // của kế hoạch đang hiển thị trước khi dùng version vừa đọc.
  const { item: { version, ...latest } } = await getPlan(id);
  if (currentPlan) {
    const { version: _, ...current } = currentPlan;
    const keys = new Set([...Object.keys(current), ...Object.keys(latest)] as (keyof typeof current)[]);
    if ([...keys].some(key => current[key] !== latest[key])) {
      throw new HttpError(409, 'Kế hoạch đã thay đổi. Tải lại trước khi thao tác.');
    }
  }

  return version;
}

interface ContextValue {
  data: Store;
  userId: string | null;
  loading: boolean;
  refreshing: boolean;
  warning: string;
  refreshData: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  dispatch: (command: Command, password?: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  saveIndicatorResult: (id: string, actual: number, evidence: string, files: File[]) => Promise<void>;
  saveTaskProgress: (id: string, progress: number, evidence: string, files: File[], submit: boolean, completedChecklistIds?: string[]) => Promise<void>;
}

const Context = createContext<ContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Store>(emptyStore);
  const [warning, setWarning] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const pendingRefresh = useRef<Promise<void> | null>(null);
  const dataRevision = useRef(0);

  function clearSession() {
    dataRevision.current++;
    setUserId(null);
    setData(emptyStore());
  }

  useEffect(() => {
    let live = true;
    getSession()
      .then(session => {
        if (live && session) {
          setData(session.data);
          setUserId(session.userId);
        }
      })
      .catch(() => {
        if (live) setWarning('Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => { live = false; };
  }, []);

  async function login(email: string, password: string) {
    const session = await signIn(email, password);
    dataRevision.current++;
    setData(session.data);
    setUserId(session.userId);
    setWarning('');
  }

  function refreshData(): Promise<void> {
    if (pendingRefresh.current) return pendingRefresh.current;
    const revision = dataRevision.current;
    setRefreshing(true);

    const refresh = getWorkspace()
      .then(session => {
        // Bỏ qua response cũ nếu trong lúc tải có thao tác mới hoặc đăng xuất.
        if (revision !== dataRevision.current) return;
        setData(session.data);
        setUserId(session.userId);
        setWarning('');
      })
      .catch(error => {
        if (error instanceof HttpError && error.status === 401) clearSession();
        throw error;
      })
      .finally(() => {
        pendingRefresh.current = null;
        setRefreshing(false);
      });

    pendingRefresh.current = refresh;
    return refresh;
  }

  useEffect(() => {
    if (!userId) return;
    let live = true;
    let pending = false;

    const refresh = async () => {
      if (pending || document.visibilityState === 'hidden') return;
      pending = true;
      try {
        const session = await getWorkspace();
        if (live && (session.data.access?.revision ?? 0) > (data.access?.revision ?? 0)) {
          setData(session.data);
        }
      } catch (error) {
        if (live && error instanceof HttpError && error.status === 401) clearSession();
      } finally {
        pending = false;
      }
    };

    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener('focus', refresh);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [userId, data.access?.revision]);

  async function logout() {
    await signOut();
    clearSession();
  }

  async function dispatch(command: Command, password?: string) {
    let session;
    if (command.type === 'plan.save') {
      const planId = command.value.id;
      if (planId) {
        const version = await resolvePlanVersion(planId, data.plans.find(plan => plan.id === planId));
        session = await updatePlan(planId, version, command.value);
      } else {
        session = await createPlan(command.value);
      }
    } else if (command.type === 'plan.submit' || command.type === 'plan.review') {
      const planId = command.id;
      const version = await resolvePlanVersion(planId, data.plans.find(plan => plan.id === planId));

      if (command.type === 'plan.submit') {
        session = await submitPlan(planId, version);
      } else {
        session = await reviewPlan(planId, version, command.approved, command.reason);
      }
    } else if (command.type === 'task.delete') {
      try { session = await deleteTask(command.id, command.version); }
      catch (error) {
        if (error instanceof HttpError && error.status === 404) session = await sendCommand(command);
        else throw error;
      }
    } else if (command.type === 'user.save' || command.type === 'access.save' ||
      command.type === 'unit.save' || command.type === 'year.save') {
      session = await saveAdministration(command, password);
    } else {
      session = await sendCommand(command);
    }
    dataRevision.current++;
    setData(session.data);
    setUserId(session.userId);
    setWarning('');
  }

  async function saveIndicatorResult(id: string, actual: number, evidence: string, files: File[]) {
    const session = await updateIndicatorResult(id, actual, evidence, files);
    dataRevision.current++;
    setData(session.data);
    setUserId(session.userId);
    setWarning('');
  }

  async function saveTaskProgress(id: string, progress: number, evidence: string, files: File[], submit: boolean, completedChecklistIds?: string[]) {
    const session = await updateTaskProgress(id, progress, evidence, files, submit, completedChecklistIds);
    dataRevision.current++;
    setData(session.data);
    setUserId(session.userId);
    setWarning('');
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    await updatePassword(currentPassword, newPassword);
  }

  return (
    <Context.Provider value={{ data, userId, loading, refreshing, warning, refreshData, login, logout, dispatch, changePassword, saveIndicatorResult, saveTaskProgress }}>
      {children}
    </Context.Provider>
  );
}

export function useStore() {
  const value = useContext(Context);
  if (!value) throw new Error('Thiếu StoreProvider');
  return value;
}
