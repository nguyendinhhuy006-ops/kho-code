import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  type UploadFile,
} from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  DownloadOutlined,
  FileTextOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { useStore } from '../app/store';
import {
  canVisit,
  canManageTask,
  canUpdateTask,
  canReviewTask,
  leadsTask,
  taskChildren,
  checklistProgress,
  taskSubmissionIssues,
  taskVersion,
  indicatorDisplayStatus,
  indicatorPercent,
  hasPermission,
  isOverdue,
  pages,
  roleNames,
  visibleIndicators,
  visiblePlans,
  visibleTasks,
  type Command,
  type Page,
  type Plan,
  type Task,
  type User,
} from '../shared/domain';
import {
  Actions,
  formatDate,
  Percent,
  required,
  Status,
  TitleCell,
} from '../components/ui';
import { actionNames, pageDescription } from '../utils/content';
import {
  RecordDetails,
  type DetailSelection,
} from '../components/RecordDetails';
import { Reports } from './Reports';
import { AlertQueue } from './AlertQueue';
import { WorkQueue } from './WorkQueue';
import { RoleMatrix } from '../components/RoleMatrix';
import {
  IndicatorResultFields,
  EvidenceUpload,
  EvidenceFiles,
} from '../components/IndicatorEvidence';
import { IndicatorAssignment } from '../components/IndicatorAssignment';
import { ChecklistView } from '../components/TaskChecklist';
import { TaskAssignment } from '../components/TaskAssignment';
import { MAX_EVIDENCE_REQUEST_SIZE } from '../shared/evidence';

type EditorKind =
  | 'plan'
  | 'task'
  | 'progress'
  | 'indicator'
  | 'actual'
  | 'strategy'
  | 'user'
  | 'unit'
  | 'year'
  | 'return-plan'
  | 'return-task'
  | 'return-indicator';
const editorTitles: Record<EditorKind, string> = {
  plan: 'Kế hoạch năm học',
  task: 'Giao nhiệm vụ mới',
  progress: 'Cập nhật tiến độ',
  indicator: 'Giao chỉ tiêu mới',
  actual: 'Cập nhật kết quả thực hiện',
  strategy: 'Mục tiêu chiến lược',
  user: 'Thông tin tài khoản',
  unit: 'Danh mục đơn vị',
  year: 'Danh mục năm học',
  'return-plan': 'Yêu cầu chỉnh sửa kế hoạch',
  'return-task': 'Yêu cầu bổ sung nhiệm vụ',
  'return-indicator': 'Yêu cầu đánh giá lại',
};
const titleLabels: Partial<Record<EditorKind, string>> = {
  plan: 'Tên kế hoạch',
  task: 'Tên nhiệm vụ',
  indicator: 'Tên chỉ tiêu',
  strategy: 'Tên mục tiêu chiến lược',
};

export function Workspace({ user, page }: { user: User; page: Page }) {
  const {
    data,
    dispatch,
    refreshData,
    refreshing,
    saveIndicatorResult,
    saveTaskProgress,
  } = useStore();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string>();
  const [year, setYear] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [evidenceFiles, setEvidenceFiles] = useState<UploadFile[]>([]);
  const [savedTaskEvidence, setSavedTaskEvidence] = useState<boolean | null>(
    null,
  );
  const [selection, setSelection] = useState<DetailSelection | null>(null);
  const [editor, setEditor] = useState<{
    kind: EditorKind;
    id?: string;
    values: object;
  } | null>(null);
  const [form] = Form.useForm();
  const watchedProgress = Form.useWatch<number>('progress', form);
  const watchedParentId = Form.useWatch<string>('parentId', form);
  const watchedEvidence = Form.useWatch<string>('evidence', form);
  const watchedChecklistIds = Form.useWatch<string[]>(
    'completedChecklistIds',
    form,
  );
  useEffect(() => {
    if (editor) {
      setSavedTaskEvidence(null);
      form.resetFields();
      form.setFieldsValue(editor.values);
    }
  }, [editor, form]);
  const plans = visiblePlans(data, user);
  const tasks = visibleTasks(data, user);
  const indicators = visibleIndicators(data, user);
  const editingIndicator =
    editor?.kind === 'actual'
      ? indicators.find((item) => item.id === editor.id)
      : undefined;
  const editingTask =
    editor?.kind === 'progress'
      ? tasks.find((item) => item.id === editor.id)
      : undefined;
  const selectedChecklistIds =
    watchedChecklistIds ??
    editingTask?.checklist
      ?.filter((item) => item.completed)
      .map((item) => item.id) ??
    [];
  const effectiveProgress = editingTask?.checklist?.length
    ? checklistProgress(editingTask.checklist, selectedChecklistIds)
    : watchedProgress;
  const submissionIssues = editingTask
    ? [
        ...(editingTask.teamName &&
        (!taskChildren(data, editingTask).length ||
          taskChildren(data, editingTask).some(
            (child) => child.status !== 'accepted',
          ))
          ? ['Cần nhóm trưởng nghiệm thu tất cả nhiệm vụ con.']
          : []),
        ...taskSubmissionIssues(
          effectiveProgress ?? NaN,
          watchedEvidence ?? '',
          savedTaskEvidence === true ||
            evidenceFiles.some((file) => !!file.originFileObj),
          editingTask.checklist?.map((item) => ({
            ...item,
            completed: selectedChecklistIds.includes(item.id),
          })),
        ),
      ]
    : [];
  useEffect(() => {
    if (
      editingTask?.checklist?.length &&
      effectiveProgress !== form.getFieldValue('progress')
    )
      form.setFieldValue('progress', effectiveProgress);
  }, [editingTask, effectiveProgress, form]);
  const permit = (p: Parameters<typeof hasPermission>[1]) =>
    hasPermission(user, p, data);
  const unitName = (id: string) =>
    data.units.find((u) => u.id === id)?.name ?? 'Đơn vị không xác định';
  const userName = (id: string) =>
    data.users.find((u) => u.id === id)?.name ?? 'Tài khoản không xác định';
  const yearName = (id: string) =>
    data.years.find((y) => y.id === id)?.name ?? id;
  const planName = (id: string) =>
    data.plans.find((p) => p.id === id)?.title ?? id;
  const match = (value: string) =>
    value
      .toLocaleLowerCase('vi')
      .includes(query.trim().toLocaleLowerCase('vi'));
  async function run(command: Command, password?: string) {
    try {
      await dispatch(command, password);
      message.success('Đã lưu thay đổi.');
      return true;
    } catch (e) {
      message.error((e as Error).message);
      return false;
    }
  }
  async function reloadData() {
    try {
      await refreshData();
      message.success('Đã tải dữ liệu mới nhất.');
    } catch (error) {
      message.error((error as Error).message);
    }
  }
  function confirm(title: string, command: Command) {
    modal.confirm({
      title,
      zIndex: 1400,
      content: 'Thông tin sẽ được cập nhật và ghi nhận vào lịch sử xử lý.',
      okText: 'Xác nhận',
      cancelText: 'Hủy',
      onOk: async () => {
        if (!(await run(command))) throw new Error('Thao tác chưa thành công.');
      },
    });
  }
  function edit(kind: EditorKind, values: object = {}, id?: string) {
    setEvidenceFiles([]);
    setEditor({
      kind,
      id,
      values: {
        ...(kind === 'task' ? { priority: 'normal' } : {}),
        ...(kind === 'indicator' || kind === 'strategy'
          ? {
              period: data.years[0]?.name
                ? `Năm học ${data.years[0].name}`
                : '',
            }
          : {}),
        ...values,
        ...(kind === 'progress'
          ? {
              completedChecklistIds:
                tasks
                  .find((task) => task.id === id)
                  ?.checklist?.filter((item) => item.completed)
                  .map((item) => item.id) ?? [],
            }
          : {}),
      },
    });
  }
  async function save(send = false) {
    if (!editor || saving) return;
    try {
      const v = await form.validateFields();
      let command: Command;
      switch (editor.kind) {
        case 'plan':
          command = {
            type: 'plan.save',
            value: {
              title: v.title,
              yearId: v.yearId,
              id: editor.id,
              strategyId: v.strategyId ?? '',
              objective: v.objective,
              deliverables: v.deliverables,
              startDate: v.startDate ?? '',
              endDate: v.endDate ?? '',
              reference: v.reference ?? '',
            },
          };
          break;
        case 'task': {
          const value = {
            title: v.title,
            planId: v.planId,
            assigneeId: v.assigneeId,
            due: v.due,
            description: v.description,
            expectedOutput: v.expectedOutput,
            priority: v.priority ?? 'normal',
            startDate: v.startDate ?? '',
            checklist:
              v.assignmentKind === 'group'
                ? []
                : v.checklist?.map((item: { title: string }) => item.title),
            ...(v.assignmentKind === 'group'
              ? { teamName: v.teamName, memberIds: v.memberIds }
              : {}),
            ...(v.parentId ? { parentId: v.parentId, weight: v.weight } : {}),
          };
          command = editor.id
            ? {
                type: 'task.edit',
                id: editor.id,
                version: (editor.values as { taskVersion: string }).taskVersion,
                value,
              }
            : { type: 'task.create', value };
          break;
        }
        case 'progress': {
          const files = evidenceFiles
            .map((file) => file.originFileObj)
            .filter((file): file is NonNullable<typeof file> => !!file);
          if (
            files.reduce((sum, file) => sum + file.size, 0) >=
            MAX_EVIDENCE_REQUEST_SIZE
          )
            throw new Error('Tổng tệp mỗi lần gửi phải nhỏ hơn 10 MB.');
          const progress = editingTask?.checklist?.length
            ? checklistProgress(
                editingTask.checklist,
                v.completedChecklistIds ?? [],
              )
            : v.progress;
          if (send) {
            const issues = taskSubmissionIssues(
              progress,
              v.evidence ?? '',
              savedTaskEvidence === true || files.length > 0,
              editingTask?.checklist?.map((item) => ({
                ...item,
                completed: (v.completedChecklistIds ?? []).includes(item.id),
              })),
            );
            if (issues.length) throw new Error(issues.join(' '));
          }
          setSaving(true);
          await saveTaskProgress(
            editor.id!,
            progress,
            v.evidence ?? '',
            files,
            send,
            v.completedChecklistIds,
          );
          message.success(
            send
              ? 'Đã gửi nhiệm vụ và minh chứng để nghiệm thu.'
              : 'Đã lưu tiến độ và minh chứng.',
          );
          setEditor(null);
          return;
        }
        case 'indicator':
          command =
            v.kind === 'okr'
              ? {
                  type: 'indicator.assign',
                  objective: v.objective,
                  period: v.period,
                  due: v.due,
                  results: v.results,
                }
              : {
                  type: 'indicator.create',
                  value: {
                    title: v.title,
                    userId: v.userId,
                    target: v.target,
                    unit: v.unit,
                    period: v.period,
                    measurement: v.measurement,
                    due: v.due ?? '',
                    kind: 'kpi',
                  },
                };
          break;
        case 'actual': {
          const files = evidenceFiles
            .map((file) => file.originFileObj)
            .filter((file): file is NonNullable<typeof file> => !!file);
          if (
            files.reduce((total, file) => total + file.size, 0) >=
            MAX_EVIDENCE_REQUEST_SIZE
          )
            throw new Error('Tổng tệp mỗi lần gửi phải nhỏ hơn 10 MB.');
          setSaving(true);
          await saveIndicatorResult(
            editor.id!,
            v.actual,
            v.evidence ?? '',
            files,
          );
          message.success('Đã lưu kết quả và minh chứng.');
          setEditor(null);
          return;
        }
        case 'strategy':
          command = {
            type: 'strategy.save',
            value: {
              title: v.title,
              description: v.description,
              id: editor.id,
              period: v.period,
              ownerUnitId: v.ownerUnitId ?? '',
              expectedOutcome: v.expectedOutcome ?? '',
            },
          };
          break;
        case 'user':
          command = {
            type: 'user.save',
            value: {
              id: editor.id,
              name: v.name,
              email: v.email,
              role: v.role,
              unitId: v.unitId,
              active: v.active,
            },
          };
          break;
        case 'unit':
        case 'year':
          command = {
            type: editor.kind === 'unit' ? 'unit.save' : 'year.save',
            value: { name: v.name, id: editor.id },
          };
          break;
        case 'return-plan':
          command = {
            type: 'plan.review',
            id: editor.id!,
            approved: false,
            reason: v.reason,
          };
          break;
        case 'return-task':
          command = {
            type: 'task.review',
            id: editor.id!,
            accepted: false,
            reason: v.reason,
          };
          break;
        case 'return-indicator':
          command = {
            type: 'indicator.review',
            id: editor.id!,
            published: false,
            reason: v.reason,
          };
          break;
      }
      setSaving(true);
      if (await run(command, editor.kind === 'user' ? v.password : undefined))
        setEditor(null);
    } catch (e) {
      if (e instanceof Error) message.error(e.message);
    } finally {
      setSaving(false);
    }
  }
  function planActions(p: Plan, includeDetail = true) {
    return (
      <Actions>
        {includeDetail && (
          <Button
            size="small"
            onClick={() => setSelection({ kind: 'plan', id: p.id })}
          >
            Xem chi tiết
          </Button>
        )}
        {permit('plan.create') && ['draft', 'returned'].includes(p.status) && (
          <Button size="small" onClick={() => edit('plan', p, p.id)}>
            Chỉnh sửa
          </Button>
        )}
        {permit('plan.submit') && ['draft', 'returned'].includes(p.status) && (
          <Button
            size="small"
            type="primary"
            onClick={() =>
              confirm('Trình kế hoạch để phê duyệt?', {
                type: 'plan.submit',
                id: p.id,
              })
            }
          >
            Trình duyệt
          </Button>
        )}
        {permit('plan.review') && p.status === 'submitted' && (
          <>
            <Button
              size="small"
              type="primary"
              onClick={() =>
                confirm('Phê duyệt kế hoạch này?', {
                  type: 'plan.review',
                  id: p.id,
                  approved: true,
                })
              }
            >
              Phê duyệt
            </Button>
            <Button size="small" onClick={() => edit('return-plan', {}, p.id)}>
              Trả lại
            </Button>
          </>
        )}
        {p.status === 'approved' && permit('task.assign') && (
          <Button
            size="small"
            onClick={() => edit('task', { planId: p.id, priority: 'normal' })}
          >
            Giao nhiệm vụ
          </Button>
        )}
      </Actions>
    );
  }
  function taskActions(t: Task, includeDetail = true) {
    return (
      <Actions>
        {leadsTask(data, user, t) &&
          ['assigned', 'working', 'revision'].includes(t.status) && (
            <Button
              size="small"
              onClick={() =>
                edit('task', {
                  parentId: t.id,
                  planId: t.planId,
                  startDate: t.startDate,
                  due: t.due,
                  weight: 1,
                })
              }
            >
              Chia nhiệm vụ
            </Button>
          )}
        {includeDetail && (
          <Button
            size="small"
            onClick={() => setSelection({ kind: 'task', id: t.id })}
          >
            Xem chi tiết
          </Button>
        )}
        {canManageTask(data, user, t) &&
          ['assigned', 'working', 'revision'].includes(t.status) && (
            <>
              <Button
                size="small"
                onClick={() =>
                  edit(
                    'task',
                    {
                      ...t,
                      assignmentKind: t.teamName ? 'group' : 'individual',
                      checklist: t.checklist?.map((item) => ({
                        title: item.title,
                      })),
                      taskVersion: taskVersion(t),
                    },
                    t.id,
                  )
                }
              >
                Chỉnh sửa
              </Button>
              <Button
                size="small"
                danger
                onClick={() =>
                  modal.confirm({
                    title: 'Xóa nhiệm vụ này?',
                    content: `“${t.title}” sẽ được ẩn khỏi danh sách. Lịch sử và minh chứng vẫn được lưu giữ.`,
                    okText: 'Xóa nhiệm vụ',
                    okButtonProps: { danger: true },
                    cancelText: 'Hủy',
                    zIndex: 1400,
                    onOk: async () => {
                      if (
                        !(await run({
                          type: 'task.delete',
                          id: t.id,
                          version: taskVersion(t),
                        }))
                      )
                        throw new Error('Chưa xóa được nhiệm vụ.');
                      setSelection(null);
                    },
                  })
                }
              >
                Xóa
              </Button>
            </>
          )}
        {canUpdateTask(data, user, t) &&
          ['assigned', 'working', 'revision'].includes(t.status) && (
            <Button
              size="small"
              type="primary"
              onClick={() => edit('progress', t, t.id)}
            >
              Cập nhật
            </Button>
          )}
        {canReviewTask(data, user, t) && t.status === 'review' && (
          <>
            <Button
              size="small"
              type="primary"
              onClick={() =>
                confirm('Nghiệm thu nhiệm vụ này?', {
                  type: 'task.review',
                  id: t.id,
                  accepted: true,
                })
              }
            >
              Nghiệm thu
            </Button>
            <Button size="small" onClick={() => edit('return-task', {}, t.id)}>
              Bổ sung
            </Button>
          </>
        )}
      </Actions>
    );
  }
  const taskColumns = [
    {
      title: 'Checklist',
      key: 'checklist',
      width: 115,
      render: (_: unknown, t: Task) =>
        t.checklist?.length ? (
          <Tag
            color={
              t.checklist.every((item) => item.completed) ? 'green' : 'blue'
            }
          >
            {t.checklist.filter((item) => item.completed).length}/
            {t.checklist.length} đầu việc
          </Tag>
        ) : (
          '—'
        ),
    },
    {
      title: 'Nhiệm vụ',
      dataIndex: 'title',
      key: 'title',
      render: (_: string, t: Task) => (
        <TitleCell
          title={t.title}
          subtitle={
            t.teamName
              ? `Nhóm: ${t.teamName} · ${taskChildren(data, t).filter((c) => c.status === 'accepted').length}/${taskChildren(data, t).length} việc đã nghiệm thu`
              : t.parentId
                ? `↳ ${data.tasks.find((p) => p.id === t.parentId)?.title ?? 'Nhiệm vụ nhóm'} · Trọng số ${t.weight ?? 1}`
                : t.reason
                  ? `Yêu cầu: ${t.reason}`
                  : planName(t.planId)
          }
        />
      ),
    },
    {
      title: 'Người thực hiện',
      dataIndex: 'assigneeId',
      render: (v: string) => userName(v),
    },
    {
      title: 'Hạn hoàn thành',
      dataIndex: 'due',
      render: (v: string, t: Task) => (
        <span className={isOverdue(t) ? 'overdue' : ''}>
          {formatDate(v)}
          {isOverdue(t) && <small className="block">Quá hạn</small>}
        </span>
      ),
    },
    {
      title: 'Tiến độ',
      dataIndex: 'progress',
      width: 130,
      render: (v: number) => <Percent value={v} />,
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      render: (v: string) => <Status value={v} />,
    },
    {
      title: 'Thao tác',
      key: 'actions',
      render: (_: unknown, t: Task) => taskActions(t),
    },
  ];
  const filteredTasks = tasks.filter(
    (t) =>
      match(`${t.title} ${t.teamName ?? ''} ${userName(t.assigneeId)}`) &&
      (!status || t.status === status),
  );
  const overdue = tasks.filter(isOverdue);
  const pending = tasks.filter((t) => t.status === 'review');
  const accepted = tasks.filter((t) => t.status === 'accepted');
  const progress = tasks.length
    ? Math.round(tasks.reduce((sum, t) => sum + t.progress, 0) / tasks.length)
    : 0;
  const totalGroups = [
    { title: 'Đã nghiệm thu', value: accepted.length, color: '#1ba879' },
    { title: 'Chờ nghiệm thu', value: pending.length, color: '#e5a022' },
    {
      title: 'Đang thực hiện',
      value: tasks.filter((t) => !['accepted', 'review'].includes(t.status))
        .length,
      color: '#1677c8',
    },
  ];
  const scope =
    user.role === 'BGH'
      ? 'Toàn trường'
      : user.role === 'ADMIN'
        ? 'Quản trị hệ thống'
        : user.role === 'GV'
          ? 'Công việc cá nhân'
          : unitName(user.unitId);
  const pageTitle =
    page === 'dashboard'
      ? {
          BGH: 'Tổng quan điều hành',
          TDV: 'Tổng quan đơn vị',
          GV: 'Không gian cá nhân',
          ADMIN: 'Tổng quan hệ thống',
        }[user.role]
      : page === 'tasks' && user.role === 'GV'
        ? 'Nhiệm vụ của tôi'
        : pages.find((p) => p.key === page)?.label;
  const filterBar = (
    options?: { value: string; label: string }[],
    showYear = false,
  ) => (
    <div className="filter-bar">
      <Input
        prefix={<SearchOutlined />}
        placeholder="Tìm theo tên…"
        aria-label="Tìm kiếm"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        allowClear
      />
      {options && (
        <Select
          allowClear
          placeholder="Tất cả trạng thái"
          aria-label="Lọc trạng thái"
          value={status}
          onChange={setStatus}
          options={options}
        />
      )}
      {showYear && (
        <Select
          allowClear
          placeholder="Tất cả năm học"
          aria-label="Lọc năm học"
          value={year}
          onChange={setYear}
          options={data.years.map((y) => ({ value: y.id, label: y.name }))}
        />
      )}
      <Button
        onClick={() => {
          setQuery('');
          setStatus(undefined);
          setYear(undefined);
        }}
      >
        Xóa bộ lọc
      </Button>
    </div>
  );

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">{scope}</div>
          <h1>{pageTitle}</h1>
          <p>{pageDescription(page, user.role)}</p>
        </div>
        <div className="page-heading-actions">
          <Button
            aria-label="Tải lại dữ liệu"
            icon={<ReloadOutlined />}
            loading={refreshing}
            disabled={refreshing || saving || editor !== null}
            onClick={reloadData}
          >
            Tải lại dữ liệu
          </Button>
          <Tag className="scope-tag">
            <span className="live-dot" /> {roleNames[user.role]}
          </Tag>
          {page === 'plans' && permit('plan.create') && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => edit('plan', { yearId: data.years[0]?.id })}
            >
              Tạo kế hoạch
            </Button>
          )}
          {page === 'tasks' && permit('task.assign') && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => edit('task')}
            >
              Giao nhiệm vụ
            </Button>
          )}
          {page === 'performance' && permit('performance.manage') && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => edit('indicator')}
            >
              Giao chỉ tiêu
            </Button>
          )}
          {page === 'strategy' && permit('strategy.manage') && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => edit('strategy')}
            >
              Thêm mục tiêu
            </Button>
          )}
          {page === 'accounts' && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => edit('user', { active: true, role: 'GV' })}
            >
              Thêm tài khoản
            </Button>
          )}
          {['units', 'years'].includes(page) && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => edit(page === 'units' ? 'unit' : 'year')}
            >
              Thêm mới
            </Button>
          )}
        </div>
      </div>

      {page === 'dashboard' && (
        <>
          <section className="welcome-banner">
            <div>
              <span>ĐỒNG HÀNH CÙNG MỤC TIÊU</span>
              <h2>
                Chào {user.name.split(' ').slice(-2).join(' ')},<br />
                một ngày làm việc hiệu quả!
              </h2>
              <p>
                {user.role === 'ADMIN'
                  ? 'Duy trì dữ liệu tổ chức và tài khoản để các đơn vị phối hợp thông suốt.'
                  : `Bạn đang theo dõi ${tasks.length} nhiệm vụ. ${pending.length ? `Có ${pending.length} nhiệm vụ chờ nghiệm thu.` : 'Hãy cập nhật tiến độ để mọi người cùng nắm bắt.'}`}
              </p>
              <Button
                onClick={() =>
                  navigate(user.role === 'ADMIN' ? '/accounts' : '/tasks')
                }
              >
                Đến{' '}
                {user.role === 'ADMIN'
                  ? 'quản lý tài khoản'
                  : 'danh sách nhiệm vụ'}{' '}
                <ArrowRightOutlined />
              </Button>
            </div>
            <div className="banner-visual" aria-hidden="true">
              <div className="orbit orbit-one" />
              <div className="orbit orbit-two" />
              <div className="visual-card">
                <CheckCircleOutlined />
                <span>Mỗi nhiệm vụ hoàn thành</span>
                <strong>Một bước tiến mới</strong>
                <div className="mini-bars">
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
              </div>
            </div>
          </section>
          <Row gutter={[18, 18]} className="stats-row">
            {(user.role === 'ADMIN'
              ? [
                  {
                    title: 'Tài khoản hoạt động',
                    value: data.users.filter((u) => u.active).length,
                    note: `${data.users.length} tài khoản trong hệ thống`,
                    icon: <TeamOutlined />,
                    color: 'blue',
                  },
                  {
                    title: 'Đơn vị',
                    value: data.units.length,
                    note: 'Danh mục tổ chức',
                    icon: <FileTextOutlined />,
                    color: 'green',
                  },
                  {
                    title: 'Năm học',
                    value: data.years.length,
                    note: 'Danh mục năm học',
                    icon: <CheckCircleOutlined />,
                    color: 'purple',
                  },
                  {
                    title: 'Thao tác đã ghi',
                    value: data.logs.length,
                    note: 'Lịch sử xử lý trên hệ thống',
                    icon: <WarningOutlined />,
                    color: 'orange',
                  },
                ]
              : [
                  {
                    title: 'Tổng số nhiệm vụ',
                    value: tasks.length,
                    note: 'Trong phạm vi theo dõi',
                    icon: <FileTextOutlined />,
                    color: 'blue',
                  },
                  {
                    title: 'Đã nghiệm thu',
                    value: accepted.length,
                    note: 'Hoàn thành và được xác nhận',
                    icon: <CheckCircleOutlined />,
                    color: 'green',
                  },
                  {
                    title: 'Chờ nghiệm thu',
                    value: pending.length,
                    note: 'Đang chờ xác nhận kết quả',
                    icon: <TeamOutlined />,
                    color: 'purple',
                  },
                  {
                    title: 'Nhiệm vụ quá hạn',
                    value: overdue.length,
                    note: 'Cần ưu tiên theo dõi',
                    icon: <WarningOutlined />,
                    color: 'orange',
                  },
                ]
            ).map((item) => (
              <Col xs={24} sm={12} xl={6} key={item.title}>
                <Card className="stat-card">
                  <div className="stat-label">
                    {item.title}
                    <span className={`stat-icon ${item.color}`}>
                      {item.icon}
                    </span>
                  </div>
                  <Statistic value={item.value} />
                  <small>{item.note}</small>
                </Card>
              </Col>
            ))}
          </Row>
          <WorkQueue user={user} />
          {user.role === 'ADMIN' ? (
            <Card title="Bắt đầu quản trị">
              <div className="quick-links">
                {pages
                  .filter(
                    (p) => p.key !== 'dashboard' && canVisit(user, p.key, data),
                  )
                  .map((p) => (
                    <Button key={p.key} onClick={() => navigate(`/${p.key}`)}>
                      {p.label} <ArrowRightOutlined />
                    </Button>
                  ))}
              </div>
              <Alert
                type="info"
                showIcon
                title="Quyền quản trị tách biệt với nghiệp vụ"
                description="Quản trị viên quản lý tài khoản và danh mục, không phê duyệt kế hoạch, nghiệm thu hoặc công bố KPI."
              />
            </Card>
          ) : (
            <>
              <Row gutter={[20, 20]}>
                <Col xs={24} xl={16}>
                  <Card
                    title="Tiến độ thực hiện nhiệm vụ"
                    extra={<span className="muted">{scope}</span>}
                  >
                    <div className="progress-overview">
                      <div className="circle-area">
                        <div
                          className="progress-ring"
                          style={{
                            background: `conic-gradient(#1677c8 ${progress}%, #edf2f8 0)`,
                          }}
                        >
                          <div>
                            <strong>{progress}%</strong>
                            <small>Tiến độ trung bình</small>
                          </div>
                        </div>
                      </div>
                      <div className="progress-groups">
                        {totalGroups.map((g) => (
                          <div key={g.title}>
                            <span>
                              <i style={{ background: g.color }} />
                              {g.title}
                              <b>{g.value}</b>
                            </span>
                            <div className="bar-track">
                              <div
                                style={{
                                  width: `${tasks.length ? (g.value / tasks.length) * 100 : 0}%`,
                                  background: g.color,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </Card>
                </Col>
                <Col xs={24} xl={8}>
                  <Card title="Cần chú ý" className="attention-card">
                    {overdue.length ? (
                      <>
                        <div className="attention-number">
                          <WarningOutlined /> {overdue.length}
                          <span>nhiệm vụ đã quá hạn</span>
                        </div>
                        <p>
                          Rà soát các công việc chưa nghiệm thu và trao đổi để
                          cập nhật tiến độ.
                        </p>
                      </>
                    ) : (
                      <>
                        <CheckCircleOutlined className="all-good" />
                        <h3>Tiến độ đang trong tầm kiểm soát</h3>
                        <p>
                          Hiện không có nhiệm vụ quá hạn trong phạm vi của bạn.
                        </p>
                      </>
                    )}
                    <Button block onClick={() => navigate('/alerts')}>
                      Xem cảnh báo <ArrowRightOutlined />
                    </Button>
                  </Card>
                </Col>
              </Row>
              <Card
                className="section-gap"
                title="Nhiệm vụ gần đây"
                extra={
                  <Button type="link" onClick={() => navigate('/tasks')}>
                    Xem tất cả <ArrowRightOutlined />
                  </Button>
                }
              >
                <Table
                  rowKey="id"
                  columns={taskColumns}
                  dataSource={tasks.slice(0, 5)}
                  pagination={false}
                  scroll={{ x: 950 }}
                  locale={{
                    emptyText: <Empty description="Chưa có nhiệm vụ" />,
                  }}
                />
              </Card>
            </>
          )}
        </>
      )}

      {page === 'plans' && (
        <Card>
          {filterBar(
            ['draft', 'submitted', 'approved', 'returned'].map((value) => ({
              value,
              label: {
                draft: 'Bản nháp',
                submitted: 'Chờ duyệt',
                approved: 'Đã duyệt',
                returned: 'Cần chỉnh sửa',
              }[value]!,
            })),
            true,
          )}
          <Table
            rowKey="id"
            scroll={{ x: 950 }}
            dataSource={plans.filter(
              (p) =>
                match(p.title) &&
                (!status || p.status === status) &&
                (!year || p.yearId === year),
            )}
            columns={[
              {
                title: 'Tên kế hoạch',
                dataIndex: 'title',
                render: (_: string, p: Plan) => (
                  <TitleCell
                    title={p.title}
                    subtitle={p.reason ? `Yêu cầu: ${p.reason}` : p.objective}
                  />
                ),
              },
              { title: 'Đơn vị', dataIndex: 'unitId', render: unitName },
              { title: 'Năm học', dataIndex: 'yearId', render: yearName },
              {
                title: 'Trạng thái',
                dataIndex: 'status',
                render: (v: string) => <Status value={v} />,
              },
              {
                title: 'Thao tác',
                render: (_: unknown, p: Plan) => planActions(p),
              },
            ]}
            locale={{ emptyText: 'Không có kế hoạch phù hợp' }}
          />
        </Card>
      )}

      {page === 'tasks' && (
        <>
          <Alert
            className="section-note"
            type="info"
            showIcon
            title={
              user.role === 'GV'
                ? 'Lưu tiến độ hoặc gửi nghiệm thu khi hoàn thành 100% và có tham chiếu minh chứng.'
                : user.role === 'TDV'
                  ? 'Giao nhiệm vụ từ kế hoạch đã được phê duyệt. Nghiệm thu khi giảng viên đã gửi hoàn thành.'
                  : 'Theo dõi nhiệm vụ toàn trường. Việc giao và nghiệm thu thuộc trưởng đơn vị.'
            }
          />
          <Card>
            {filterBar(
              ['assigned', 'working', 'review', 'accepted', 'revision'].map(
                (value) => ({
                  value,
                  label: {
                    assigned: 'Được giao',
                    working: 'Đang thực hiện',
                    review: 'Chờ nghiệm thu',
                    accepted: 'Đã nghiệm thu',
                    revision: 'Cần bổ sung',
                  }[value]!,
                }),
              ),
            )}
            <div className="desktop-task-table">
              <Table
                rowKey="id"
                dataSource={filteredTasks}
                columns={taskColumns}
                scroll={{ x: 1050 }}
                expandable={{
                  expandedRowRender: (t) => (
                    <div>
                      <p>
                        <strong>Minh chứng:</strong>{' '}
                        {t.evidence || 'Chưa có tham chiếu minh chứng.'}
                      </p>
                      <p>
                        <strong>Yêu cầu bổ sung:</strong>{' '}
                        {t.reason || 'Không có.'}
                      </p>
                    </div>
                  ),
                }}
                locale={{ emptyText: 'Không có nhiệm vụ phù hợp' }}
              />
            </div>
            <div className="mobile-task-list">
              {filteredTasks.length ? (
                filteredTasks.map((t) => (
                  <article className="mobile-task" key={t.id}>
                    <Status value={t.status} />
                    <h2>{t.title}</h2>
                    <p>
                      {t.teamName
                        ? `Nhóm: ${t.teamName} · ${taskChildren(data, t).filter((c) => c.status === 'accepted').length}/${taskChildren(data, t).length} việc đã nghiệm thu`
                        : t.parentId
                          ? `Thuộc nhóm: ${data.tasks.find((p) => p.id === t.parentId)?.title ?? ''} · Trọng số ${t.weight ?? 1}`
                          : planName(t.planId)}
                    </p>
                    <div className="mobile-task-meta">
                      <span>{userName(t.assigneeId)}</span>
                      <span className={isOverdue(t) ? 'overdue' : ''}>
                        {formatDate(t.due)}
                        {isOverdue(t) ? ' · Quá hạn' : ''}
                      </span>
                    </div>
                    <Percent value={t.progress} />
                    {t.reason && <Alert type="warning" title={t.reason} />}
                    {t.evidence && (
                      <details>
                        <summary>Tham chiếu minh chứng</summary>
                        <p>{t.evidence}</p>
                      </details>
                    )}
                    <div className="mobile-task-actions">{taskActions(t)}</div>
                  </article>
                ))
              ) : (
                <Empty description="Không có nhiệm vụ phù hợp" />
              )}
            </div>
          </Card>
        </>
      )}

      {page === 'strategy' && (
        <>
          <Alert
            className="section-note"
            type="info"
            showIcon
            title={
              user.role === 'TDV'
                ? 'Bạn có quyền xem mục tiêu chiến lược. Việc chỉnh sửa thuộc Ban Giám hiệu.'
                : 'Quản lý danh mục mục tiêu chiến lược của toàn trường.'
            }
          />
          <Row gutter={[20, 20]}>
            {data.strategies.map((s, index) => (
              <Col xs={24} lg={12} key={s.id}>
                <Card className="strategy-card">
                  <span className="strategy-number">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <h2>{s.title}</h2>
                  <p>{s.description}</p>
                  <div className="strategy-meta">
                    <Tag>{s.period || 'Chưa xác định giai đoạn'}</Tag>
                    <span>
                      {s.ownerUnitId
                        ? unitName(s.ownerUnitId)
                        : 'Chưa phân công chủ trì'}
                    </span>
                  </div>
                  <Space wrap>
                    <Button
                      onClick={() =>
                        setSelection({ kind: 'strategy', id: s.id })
                      }
                    >
                      Xem chi tiết
                    </Button>
                    {permit('strategy.manage') && (
                      <Button onClick={() => edit('strategy', s, s.id)}>
                        Chỉnh sửa mục tiêu
                      </Button>
                    )}
                  </Space>
                </Card>
              </Col>
            ))}
          </Row>
        </>
      )}

      {page === 'performance' && (
        <>
          <Alert
            className="section-note"
            type="info"
            showIcon
            title="Kết quả thực hiện theo kỳ"
            description="Cập nhật kết quả và tham chiếu minh chứng theo cách xác định chỉ tiêu đã được giao. Kết quả chỉ có giá trị chính thức sau khi được duyệt và công bố; tỷ lệ đạt chỉ tiêu không thay thế điểm KPI hoặc xếp loại."
          />
          <Card>
            {filterBar([
              { value: 'working', label: 'Đang thực hiện' },
              { value: 'target_reached', label: 'Đạt mục tiêu' },
              { value: 'submitted', label: 'Chờ duyệt' },
              { value: 'published', label: 'Đã công bố' },
            ])}
            <Table
              rowKey="id"
              scroll={{ x: 1000 }}
              dataSource={indicators.filter(
                (i) =>
                  match(
                    `${i.title} ${i.objective ?? ''} ${userName(i.userId)}`,
                  ) &&
                  (!status || indicatorDisplayStatus(i) === status),
              )}
              columns={[
                {
                  title: 'Chỉ tiêu',
                  dataIndex: 'title',
                  render: (_: unknown, i) => (
                    <>
                      <Tag color={i.kind === 'okr' ? 'purple' : 'blue'}>
                        {i.kind === 'okr' ? 'OKR / KR' : 'KPI'}
                      </Tag>
                      {i.objective && (
                        <div className="indicator-objective">{i.objective}</div>
                      )}
                      <TitleCell
                        title={i.title}
                        subtitle={
                          i.reason
                            ? `Yêu cầu: ${i.reason}`
                            : `${i.period || 'Chưa xác định kỳ'} · Đơn vị tính: ${i.unit}`
                        }
                      />
                    </>
                  ),
                },
                {
                  title: 'Người thực hiện',
                  dataIndex: 'userId',
                  render: userName,
                },
                {
                  title: 'Mục tiêu',
                  dataIndex: 'target',
                  render: (_: unknown, i) => `${i.target} ${i.unit}`,
                },
                {
                  title: 'Thực hiện',
                  dataIndex: 'actual',
                  render: (_: unknown, i) => `${i.actual} ${i.unit}`,
                },
                {
                  title: 'Tỷ lệ đạt',
                  render: (_: unknown, i) =>
                    `${indicatorPercent(i.actual, i.target).toLocaleString('vi-VN')}%`,
                },
                {
                  title: 'Hạn hoàn thành',
                  render: (_: unknown, i) =>
                    i.due ? formatDate(i.due) : 'Chưa xác định',
                },
                {
                  title: 'Trạng thái',
                  render: (_: unknown, i) => (
                    <Status value={indicatorDisplayStatus(i)} />
                  ),
                },
                {
                  title: 'Thao tác',
                  render: (_: unknown, i) => (
                    <Actions>
                      <Button
                        size="small"
                        onClick={() =>
                          setSelection({ kind: 'indicator', id: i.id })
                        }
                      >
                        Xem chi tiết
                      </Button>
                      {i.status === 'draft' && permit('performance.update') && (
                        <Button
                          size="small"
                          onClick={() => edit('actual', i, i.id)}
                        >
                          Cập nhật
                        </Button>
                      )}
                      {i.status === 'draft' && permit('performance.submit') && (
                        <Button
                          size="small"
                          type="primary"
                          onClick={() =>
                            confirm('Trình kết quả thực hiện?', {
                              type: 'indicator.submit',
                              id: i.id,
                            })
                          }
                        >
                          Trình duyệt
                        </Button>
                      )}
                      {i.status === 'submitted' &&
                        permit('performance.publish') && (
                          <>
                            <Button
                              size="small"
                              type="primary"
                              onClick={() =>
                                confirm('Duyệt và công bố kết quả đầu vào?', {
                                  type: 'indicator.review',
                                  id: i.id,
                                  published: true,
                                })
                              }
                            >
                              Công bố
                            </Button>
                            <Button
                              size="small"
                              onClick={() => edit('return-indicator', {}, i.id)}
                            >
                              Trả lại
                            </Button>
                          </>
                        )}
                    </Actions>
                  ),
                },
              ]}
              locale={{ emptyText: 'Chưa có chỉ tiêu phù hợp' }}
            />
          </Card>
        </>
      )}

      {page === 'alerts' && (
        <AlertQueue
          tasks={tasks}
          userName={userName}
          renderActions={taskActions}
        />
      )}

      {page === 'reports' && (
        <Reports
          user={user}
          onDetail={(id) => setSelection({ kind: 'task', id })}
        />
      )}

      {page === 'accounts' && (
        <>
          <Alert
            className="section-note"
            type="info"
            showIcon
            title="Quản lý quyền truy cập"
            description="Cấp tài khoản, phân công vai trò và đơn vị. Khóa tài khoản để ngừng quyền truy cập; nhập mật khẩu mới khi cần cấp lại."
          />
          <Card>
            {filterBar()}
            <Table
              rowKey="id"
              dataSource={data.users.filter((u) =>
                match(`${u.name} ${u.email}`),
              )}
              scroll={{ x: 950 }}
              columns={[
                {
                  title: 'Tài khoản',
                  dataIndex: 'name',
                  render: (_: string, u: User) => (
                    <TitleCell title={u.name} subtitle={u.email} />
                  ),
                },
                {
                  title: 'Vai trò',
                  dataIndex: 'role',
                  render: (v: keyof typeof roleNames) => (
                    <Tag color="blue">{roleNames[v]}</Tag>
                  ),
                },
                { title: 'Đơn vị', dataIndex: 'unitId', render: unitName },
                {
                  title: 'Trạng thái',
                  dataIndex: 'active',
                  render: (v: boolean) => (
                    <Tag color={v ? 'green' : 'default'}>
                      {v ? 'Hoạt động' : 'Đã khóa'}
                    </Tag>
                  ),
                },
                {
                  title: 'Thao tác',
                  render: (_: unknown, u: User) => (
                    <Button size="small" onClick={() => edit('user', u, u.id)}>
                      Chỉnh sửa
                    </Button>
                  ),
                },
              ]}
            />
          </Card>
        </>
      )}

      {(page === 'units' || page === 'years') && (
        <Card>
          {filterBar()}
          <Table
            rowKey="id"
            dataSource={(page === 'units' ? data.units : data.years).filter(
              (i) => match(i.name),
            )}
            columns={[
              {
                title: page === 'units' ? 'Tên đơn vị' : 'Năm học',
                dataIndex: 'name',
              },
              {
                title: 'Thao tác',
                render: (_: unknown, i: { id: string; name: string }) => (
                  <Button
                    size="small"
                    onClick={() =>
                      edit(page === 'units' ? 'unit' : 'year', i, i.id)
                    }
                  >
                    Chỉnh sửa
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      )}

      {page === 'roles' && <RoleMatrix />}

      {page === 'logs' && (
        <Card title="Lịch sử thao tác hệ thống">
          {filterBar()}
          <Table
            rowKey="id"
            dataSource={data.logs.filter((l) =>
              match(
                `${l.actor} ${l.title ?? ''} ${actionNames[l.action] ?? l.action}`,
              ),
            )}
            scroll={{ x: 650 }}
            columns={[
              {
                title: 'Thời điểm',
                dataIndex: 'time',
                render: (v: string) => new Date(v).toLocaleString('vi-VN'),
              },
              { title: 'Người thực hiện', dataIndex: 'actor' },
              {
                title: 'Hồ sơ liên quan',
                dataIndex: 'title',
                render: (value?: string) => value || 'Chưa ghi nhận tên hồ sơ',
              },
              {
                title: 'Nội dung xử lý',
                dataIndex: 'detail',
                render: (value?: string) => value || '—',
              },
              {
                title: 'Thao tác',
                dataIndex: 'action',
                render: (v: string) => actionNames[v] ?? v,
              },
            ]}
            locale={{ emptyText: 'Chưa có thao tác dữ liệu được ghi nhận' }}
          />
        </Card>
      )}

      <RecordDetails
        selection={selection}
        user={user}
        onClose={() => setSelection(null)}
        actions={
          selection?.kind === 'plan' && plans.find((p) => p.id === selection.id)
            ? planActions(
                plans.find((p) => p.id === selection.id)!,
                false,
              )
            : selection?.kind === 'task' &&
                tasks.find((t) => t.id === selection.id)
              ? taskActions(
                  tasks.find((t) => t.id === selection.id)!,
                  false,
                )
              : undefined
        }
      />
      <Modal
        zIndex={1300}
        title={
          editor?.kind === 'task' && editor.id
            ? 'Chỉnh sửa nhiệm vụ'
            : editor
              ? editorTitles[editor.kind]
              : ''
        }
        open={Boolean(editor)}
        width={760}
        styles={{
          body: {
            maxHeight: '65vh',
            overflowY: 'auto',
            overflowX: 'hidden',
            paddingRight: 8,
            paddingTop: 4,
          },
        }}
        onCancel={() => {
          if (!saving) setEditor(null);
        }}
        forceRender
        onOk={() => void save()}
        confirmLoading={saving}
        okText={
          editor?.kind === 'progress'
            ? 'Lưu tiến độ'
            : editor?.kind === 'indicator'
              ? 'Giao chỉ tiêu'
              : editor?.kind === 'task'
                ? editor.id
                  ? 'Lưu thay đổi'
                  : 'Giao nhiệm vụ'
                : 'Lưu thông tin'
        }
        cancelText="Hủy"
        footer={
          editor?.kind === 'progress' ? (
            <Space wrap>
              <Button disabled={saving} onClick={() => setEditor(null)}>
                Hủy
              </Button>
              <Button loading={saving} onClick={() => void save()}>
                Lưu tiến độ
              </Button>
              <Button
                type="primary"
                disabled={submissionIssues.length > 0 || !editingTask || saving}
                loading={saving}
                onClick={() => void save(true)}
              >
                Gửi nghiệm thu
              </Button>
            </Space>
          ) : undefined
        }
      >
        <Form form={form} layout="vertical" onFinish={() => void save()}>
          {editor?.kind === 'task' && (
            <Form.Item name="parentId" hidden>
              <Input />
            </Form.Item>
          )}
          {editor && ['plan', 'strategy'].includes(editor.kind) && (
            <>
              <div className="form-section-title">Thông tin hồ sơ</div>
              <Form.Item
                name="title"
                label={titleLabels[editor.kind]}
                rules={required}
              >
                <Input
                  maxLength={200}
                  placeholder="Nhập tên cụ thể, thể hiện rõ nội dung thực hiện"
                />
              </Form.Item>
            </>
          )}
          {editor?.kind === 'plan' && (
            <>
              <Row gutter={16}>
                <Col xs={24} sm={12}>
                  <Form.Item name="yearId" label="Năm học" rules={required}>
                    <Select
                      options={data.years.map((y) => ({
                        value: y.id,
                        label: y.name,
                      }))}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item
                    name="strategyId"
                    label="Liên kết mục tiêu chiến lược"
                  >
                    <Select
                      allowClear
                      placeholder="Chọn mục tiêu liên quan"
                      options={data.strategies.map((s) => ({
                        value: s.id,
                        label: s.title,
                      }))}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="reference" label="Căn cứ lập kế hoạch">
                <Input.TextArea
                  rows={2}
                  maxLength={2000}
                  placeholder="Văn bản chỉ đạo, kết quả rà soát hoặc nhu cầu công tác làm căn cứ lập kế hoạch"
                />
              </Form.Item>
              <div className="form-section-title">Mục tiêu và kết quả</div>
              <Form.Item
                name="objective"
                label="Mục tiêu thực hiện"
                rules={required}
              >
                <Input.TextArea
                  rows={3}
                  maxLength={2000}
                  showCount
                  placeholder="Nêu kết quả cần đạt và phạm vi thực hiện trong năm học"
                />
              </Form.Item>
              <Form.Item
                name="deliverables"
                label="Sản phẩm và kết quả cần đạt"
                rules={required}
              >
                <Input.TextArea
                  rows={3}
                  maxLength={2000}
                  showCount
                  placeholder="Liệt kê sản phẩm bàn giao, yêu cầu chất lượng và hồ sơ dùng để đối chiếu"
                />
              </Form.Item>
              <div className="form-section-title">Thời gian thực hiện</div>
              <Row gutter={16}>
                <Col xs={24} sm={12}>
                  <Form.Item
                    name="startDate"
                    label="Ngày bắt đầu kế hoạch"
                    rules={required}
                  >
                    <Input type="date" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item
                    name="endDate"
                    label="Ngày kết thúc kế hoạch"
                    dependencies={['startDate']}
                    rules={[
                      ...required,
                      ({ getFieldValue }) => ({
                        validator(_, value) {
                          return !value ||
                            !getFieldValue('startDate') ||
                            value >= getFieldValue('startDate')
                            ? Promise.resolve()
                            : Promise.reject(
                                new Error(
                                  'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.',
                                ),
                              );
                        },
                      }),
                    ]}
                  >
                    <Input type="date" />
                  </Form.Item>
                </Col>
              </Row>
            </>
          )}
          {editor?.kind === 'task' && (
            <TaskAssignment
              plans={data.plans}
              users={data.users}
              units={data.units}
              parent={data.tasks.find((t) => t.id === watchedParentId)}
              task={
                editor.id
                  ? tasks.find((task) => task.id === editor.id)
                  : undefined
              }
            />
          )}
          {editor?.kind === 'progress' && (
            <>
              <div className="task-update-context">
                <strong>{editingTask?.title}</strong>
                <p>
                  Lưu tiến độ để lưu nháp. Gửi nghiệm thu để nộp kết quả và
                  thông báo cho người giao.
                </p>
              </div>
              {editingTask?.status === 'revision' && (
                <Alert
                  className="section-gap"
                  type="warning"
                  showIcon
                  title="Yêu cầu bổ sung"
                  description={editingTask.reason}
                />
              )}
              {editingTask?.checklist?.length ? (
                <Form.Item
                  name="completedChecklistIds"
                  label="Checklist đầu việc"
                  extra="Đánh dấu các mục đã xong rồi bấm Lưu tiến độ. Hoàn tất checklist trước khi gửi nghiệm thu."
                >
                  <ChecklistView items={editingTask.checklist} />
                </Form.Item>
              ) : null}
              <Form.Item
                name="progress"
                label="Tiến độ (%)"
                rules={required}
                extra={
                  editingTask?.teamName
                    ? 'Tự tổng hợp theo trọng số các nhiệm vụ con; cần nghiệm thu từng việc trước khi gửi kết quả nhóm.'
                    : editingTask?.checklist?.length
                      ? 'Tự tính theo số đầu việc đã hoàn tất; mỗi đầu việc có trọng số bằng nhau.'
                      : 'Nhập mức độ hoàn thành thực tế. Đạt 100% vẫn cần gửi và được nghiệm thu.'
                }
              >
                <InputNumber
                  readOnly={Boolean(
                    editingTask?.teamName || editingTask?.checklist?.length,
                  )}
                  min={0}
                  max={100}
                  style={{ width: '100%' }}
                />
              </Form.Item>
              <Form.Item
                className="task-result-description"
                name="evidence"
                label="Mô tả minh chứng"
                extra="Ghi rõ phần việc, sản phẩm đã hoàn thành và đường dẫn kết quả nếu có. Có thể lưu nháp khi chưa hoàn tất."
              >
                <Input.TextArea rows={4} maxLength={2000} showCount />
              </Form.Item>
              <EvidenceUpload
                files={evidenceFiles}
                onFilesChange={setEvidenceFiles}
              />
              <h4>Tệp minh chứng đã lưu</h4>
              <EvidenceFiles
                key={editor.id}
                indicatorId={editor.id!}
                kind="tasks"
                onAvailabilityChange={setSavedTaskEvidence}
              />
              <Alert
                type={submissionIssues.length ? 'warning' : 'info'}
                showIcon
                title={
                  submissionIssues.length
                    ? 'Chưa đủ điều kiện gửi nghiệm thu'
                    : 'Đã đủ điều kiện gửi nghiệm thu'
                }
                description={
                  <>
                    {submissionIssues.length > 0 && (
                      <ul>
                        {submissionIssues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    )}
                    <p>
                      Bạn có thể lưu tiến độ bất cứ lúc nào. Sau khi gửi, nhiệm
                      vụ chuyển sang Chờ nghiệm thu và tạm khóa chỉnh sửa; người
                      giao kiểm tra rồi nghiệm thu hoặc yêu cầu bổ sung.
                    </p>
                  </>
                }
              />
            </>
          )}
          {editor?.kind === 'indicator' && (
            <IndicatorAssignment
              years={data.years.map((year) => year.name)}
              scope={scope}
              recipients={data.users
                .filter(
                  (u) =>
                    u.active &&
                    u.role === 'GV' &&
                    (['BGH', 'ADMIN'].includes(user.role) ||
                      u.unitId === user.unitId),
                )
                .map((u) => ({
                  value: u.id,
                  label: `${u.name} · ${unitName(u.unitId)}`,
                }))}
            />
          )}
          {editor?.kind === 'actual' && editingIndicator && (
            <IndicatorResultFields
              indicator={editingIndicator}
              files={evidenceFiles}
              onFilesChange={setEvidenceFiles}
            />
          )}
          {editor?.kind === 'strategy' && (
            <>
              <Form.Item
                name="description"
                label="Nội dung định hướng"
                rules={required}
              >
                <Input.TextArea maxLength={2000} rows={3} />
              </Form.Item>
              <Form.Item
                name="period"
                label="Giai đoạn triển khai"
                rules={required}
              >
                <Input maxLength={200} />
              </Form.Item>
              <Form.Item name="ownerUnitId" label="Đơn vị chủ trì">
                <Select
                  allowClear
                  options={data.units.map((u) => ({
                    value: u.id,
                    label: u.name,
                  }))}
                />
              </Form.Item>
              <Form.Item
                name="expectedOutcome"
                label="Kết quả kỳ vọng"
                rules={required}
              >
                <Input.TextArea
                  rows={3}
                  maxLength={2000}
                  placeholder="Kết quả định hướng để các đơn vị xây dựng kế hoạch triển khai"
                />
              </Form.Item>
            </>
          )}
          {editor?.kind === 'user' && (
            <>
              <Form.Item name="name" label="Họ và tên" rules={required}>
                <Input maxLength={100} />
              </Form.Item>
              <Form.Item
                name="email"
                label="Email"
                rules={[
                  ...required,
                  { type: 'email', message: 'Email chưa hợp lệ.' },
                ]}
              >
                <Input maxLength={200} />
              </Form.Item>
              <Form.Item
                name="password"
                label={editor.id ? 'Cấp lại mật khẩu' : 'Mật khẩu khởi tạo'}
                extra={
                  editor.id
                    ? 'Để trống nếu giữ nguyên mật khẩu hiện tại.'
                    : 'Từ 12 đến 128 ký tự.'
                }
                rules={[
                  { required: !editor.id, message: 'Nhập mật khẩu khởi tạo.' },
                  {
                    min: 12,
                    max: 128,
                    message: 'Mật khẩu cần có từ 12 đến 128 ký tự.',
                  },
                ]}
              >
                <Input.Password autoComplete="new-password" maxLength={128} />
              </Form.Item>
              <Form.Item name="role" label="Vai trò" rules={required}>
                <Select
                  options={Object.entries(roleNames).map(([value, label]) => ({
                    value,
                    label,
                  }))}
                />
              </Form.Item>
              <Form.Item name="unitId" label="Đơn vị" rules={required}>
                <Select
                  options={data.units.map((u) => ({
                    value: u.id,
                    label: u.name,
                  }))}
                />
              </Form.Item>
              <Form.Item
                name="active"
                label="Tài khoản hoạt động"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </>
          )}
          {editor && ['unit', 'year'].includes(editor.kind) && (
            <Form.Item name="name" label="Tên danh mục" rules={required}>
              <Input maxLength={120} />
            </Form.Item>
          )}
          {editor?.kind.startsWith('return-') && (
            <Form.Item
              name="reason"
              label="Lý do / yêu cầu cần bổ sung"
              rules={required}
            >
              <Input.TextArea maxLength={2000} rows={4} />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </>
  );
}
