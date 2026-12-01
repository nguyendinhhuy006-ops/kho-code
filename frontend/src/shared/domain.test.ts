import { describe, expect, it } from 'vitest';
import { createSeed } from '../mocks/seed';
import { canVisit, checklistProgress, taskSubmissionIssues, taskVersion, defaultAccess, hasPermission, execute, indicatorDisplayStatus, indicatorPercent, visibleIndicators, visiblePlans, visibleTasks, type Role } from './domain';
import { enrichInitialContent } from '../mocks/content';

it('chỉ tiêu gần đạt không hiển thị 100% hoặc đạt mục tiêu trước ngưỡng thực tế', () => {
  const indicator = { status: 'draft' as const, actual: 5, target: 5.01 };
  expect(indicatorPercent(5, 5.01)).toBe(99.8);
  expect(indicatorPercent(99.999, 100)).toBeLessThan(100);
  expect(indicatorDisplayStatus(indicator)).toBe('working');
  expect(indicatorDisplayStatus({ ...indicator, actual: 5.01 })).toBe('target_reached');
  expect(indicatorDisplayStatus({ ...indicator, status: 'submitted' })).toBe('submitted');
  expect(indicatorDisplayStatus({ ...indicator, status: 'published' })).toBe('published');
});

describe('Giao OKR theo mục tiêu và kết quả then chốt', () => {
  const result = { title: 'Học phần được nghiệm thu', userId: 'gv', target: 4, unit: 'học phần', measurement: 'Biên bản nghiệm thu học liệu.' };
  const command = { type: 'indicator.assign' as const, objective: 'Nâng cao học liệu số', period: 'Học kỳ I', due: '2027-01-31', results: [result, { ...result, title: 'Học phần có ngân hàng câu hỏi' }] };
  it('giao các KR cùng mã mục tiêu, có hạn, khởi tạo từ 0 và ghi lịch sử riêng', () => {
    const seed = createSeed(); const next = execute(seed, 'tdv', command);
    const created = next.indicators.filter(i => !seed.indicators.some(old => old.id === i.id));
    expect(created).toHaveLength(2);
    expect(new Set(created.map(i => i.objectiveId)).size).toBe(1);
    expect(created.every(i => i.kind === 'okr' && i.objective === command.objective && i.due === command.due && i.actual === 0 && i.status === 'draft')).toBe(true);
    expect(next.logs.length - seed.logs.length).toBe(2);
  });
  it('chặn ngoài đơn vị, sai hạn/số lượng và không lưu dở một phần OKR', () => {
    const seed = createSeed(); const before = structuredClone(seed);
    expect(() => execute(seed, 'tdv', { ...command, results: [result, { ...result, userId: 'gv3' }] })).toThrow('phạm vi');
    expect(seed).toEqual(before);
    expect(() => execute(seed, 'gv', command)).toThrow('quyền');
    expect(() => execute(seed, 'tdv', { ...command, due: '2027-02-30' })).toThrow('hạn');
    expect(() => execute(seed, 'tdv', { ...command, results: [] })).toThrow('1 đến 5');
    expect(() => execute(seed, 'tdv', { ...command, results: Array(6).fill(result) })).toThrow('1 đến 5');
    expect(() => execute(seed, 'tdv', { ...command, results: [{ ...result, target: 0 }] })).toThrow('dương');
  });
});

describe('Ma trận quyền cấu hình', () => {
  it('lưu quyền, thu hồi thao tác và ghi nhận trước/sau', () => {
    const seed = createSeed(); const value = defaultAccess();
    value.roles.TDV.permissions = value.roles.TDV.permissions.filter(p => p !== 'plan.create');
    const next = execute(seed, 'admin', { type: 'access.save', value, reason: 'Điều chỉnh phân công' });
    expect(next.access?.revision).toBe(1);
    expect(hasPermission(next.users.find(u => u.id === 'tdv')!, 'plan.create', next)).toBe(false);
    expect(() => execute(next, 'tdv', { type: 'plan.save', value: { title: 'Kế hoạch', yearId: next.years[0].id } })).toThrow('quyền');
    expect(next.logs[0].detail).toContain('Điều chỉnh phân công');
    expect(next.logs[0].detail).toContain('Trước:');
  });
  it('admin cấp quyền chéo vai trò, sửa quyền quản trị; chặn người khác và phiên cũ', () => {
    const seed = createSeed(); const command = { type: 'access.save' as const, value: defaultAccess(), reason: 'Kiểm tra' };
    expect(() => execute(seed, 'tdv', command)).toThrow('quản trị');
    command.value.roles.GV.pages.push('plans'); command.value.roles.GV.permissions.push('plan.review');
    const granted = execute(seed, 'admin', command);
    expect(hasPermission(granted.users.find(u => u.id === 'gv')!, 'plan.review', granted)).toBe(true);
    command.value = defaultAccess(); command.value.roles.ADMIN.pages = ['dashboard'];
    command.value.roles.ADMIN.permissions = [];
    const restricted = execute(seed, 'admin', command);
    expect(canVisit(restricted.users.find(u => u.id === 'admin')!, 'accounts', restricted)).toBe(false);
    command.value = defaultAccess(); const next = execute(seed, 'admin', command);
    expect(() => execute(next, 'admin', command)).toThrow('phiên khác');
  });
  it('tắt trang, kiểm tra phụ thuộc, khôi phục mặc định và giữ dữ liệu', () => {
    const seed = createSeed(); const value = defaultAccess();
    value.roles.TDV.pages = value.roles.TDV.pages.filter(p => p !== 'plans');
    expect(() => execute(seed, 'admin', { type: 'access.save', value, reason: 'Tắt trang' })).toThrow('tương ứng');
    value.roles.TDV.permissions = value.roles.TDV.permissions.filter(p => !p.startsWith('plan.'));
    const next = execute(seed, 'admin', { type: 'access.save', value, reason: 'Tắt trang' });
    expect(canVisit(next.users.find(u => u.id === 'tdv')!, 'plans', next)).toBe(false);
    expect(seed.access).toBeUndefined(); expect(next.plans).toEqual(seed.plans);
    const reset = execute(next, 'admin', { type: 'access.save', value: { ...defaultAccess(), revision: 1 }, reason: 'Khôi phục' });
    expect(canVisit(reset.users.find(u => u.id === 'tdv')!, 'plans', reset)).toBe(true);
  });
});

describe('Phạm vi dữ liệu và đường dẫn', () => {
  it('giảng viên chỉ thấy nhiệm vụ và chỉ tiêu của mình', () => {
    const s = createSeed(); const gv = s.users.find(u => u.id === 'gv')!;
    expect(visibleTasks(s, gv).map(t => t.id)).toEqual(['t1', 't2', 't5']);
    expect(visibleIndicators(s, gv).map(i => i.id)).toEqual(['i1', 'i2']);
    expect(visiblePlans(s, gv)).toEqual([]);
    expect(canVisit(gv, 'accounts')).toBe(false);
    expect(canVisit(gv, 'plans')).toBe(false);
  });
  it('trưởng đơn vị không thấy dữ liệu khoa khác', () => {
    const s = createSeed(); const tdv = s.users.find(u => u.id === 'tdv')!;
    expect(visiblePlans(s, tdv).some(p => p.id === 'p3')).toBe(false);
    expect(visibleTasks(s, tdv).some(t => t.id === 't4')).toBe(false);
    expect(visibleIndicators(s, tdv).some(i => i.id === 'i4')).toBe(false);
    expect(() => execute(s, 'tdv', { type: 'plan.submit', id: 'p3' })).toThrow('phạm vi');
    expect(() => execute(s, 'tdv', { type: 'indicator.update', id: 'i4', actual: 1 })).toThrow('phạm vi');
  });
  it('quản trị viên không mặc nhiên được xem hoặc duyệt nghiệp vụ', () => {
    const s = createSeed(); const admin = s.users.find(u => u.id === 'admin')!;
    expect(visibleTasks(s, admin)).toEqual([]);
    expect(visiblePlans(s, admin)).toEqual([]);
    expect(visibleIndicators(s, admin)).toEqual([]);
    expect(canVisit(admin, 'plans')).toBe(false);
    expect(() => execute(s, 'admin', { type: 'plan.review', id: 'p2', approved: true })).toThrow('quyền');
  });
  it.each<Role>(['BGH', 'TDV', 'GV'])('%s không có quyền sửa tài khoản', role => {
    const s = createSeed(); const u = s.users.find(u => u.role === role)!;
    expect(() => execute(s, u.id, { type: 'unit.save', value: { name: 'Đơn vị thử' } })).toThrow('quyền');
  });
  it('tài khoản bị khóa không được đọc và ghi nghiệp vụ', () => {
    const s = createSeed(); s.users.find(u => u.id === 'tdv')!.active = false; const u = s.users.find(u => u.id === 'tdv')!;
    expect(canVisit(u, 'dashboard')).toBe(false); expect(visibleTasks(s, u)).toEqual([]);
    expect(() => execute(s, 'tdv', { type: 'plan.submit', id: 'p4' })).toThrow('khóa');
  });
});

describe('Checklist nhiệm vụ', () => {
  it('sửa nội dung giữ tiến độ/checklist, chặn đổi phân công khi đã bắt đầu và chặn dữ liệu cũ', () => {
    let s = execute(createSeed(), 'tdv', { type: 'task.create', value: { title: 'Thử sửa', planId: 'p1', assigneeId: 'gv', due: '2026-12-01', description: 'Nội dung', expectedOutput: 'Kết quả', checklist: ['Soạn', 'Kiểm tra'] } });
    const initial = s.tasks[0];
    const value = { title: 'Tên đã chỉnh', planId: initial.planId, assigneeId: initial.assigneeId, due: initial.due, description: 'Nội dung đã chỉnh', expectedOutput: 'Kết quả' };
    s = execute(s, 'gv', { type: 'task.update', id: initial.id, progress: 0, evidence: 'Bài đang làm', submit: false, completedChecklistIds: [initial.checklist![0].id] });
    const task = s.tasks[0];
    const edit = { type: 'task.edit' as const, id: task.id, version: taskVersion(task), value };
    expect(() => execute(s, 'gv', edit)).toThrow('quyền');
    expect(() => execute(s, 'tdv2', edit)).toThrow('phạm vi');
    expect(() => execute(s, 'tdv', { ...edit, version: taskVersion(initial) })).toThrow('tải lại');
    expect(() => execute(s, 'tdv', { ...edit, value: { ...value, assigneeId: 'gv2' } })).toThrow('đã bắt đầu');
    expect(() => execute(s, 'tdv', { ...edit, value: { ...value, checklist: ['Mục mới'] } })).toThrow('checklist');
    const next = execute(s, 'tdv', edit);
    expect(next.tasks[0].title).toBe(value.title);
    expect(next.tasks[0].progress).toBe(50);
    expect(next.tasks[0].evidence).toBe(task.evidence);
    expect(next.tasks[0].checklist).toEqual(task.checklist);
  });
  it('xóa mềm giữ hồ sơ, loại khỏi phạm vi xem và chặn xóa nhiệm vụ đang nghiệm thu', () => {
    const s = createSeed(); const task = s.tasks.find(task => task.id === 't1')!;
    const command = { type: 'task.delete' as const, id: task.id, version: taskVersion(task) };
    expect(() => execute(s, 'gv', command)).toThrow('quyền');
    expect(() => execute(s, 'tdv', { ...command, version: 'old' })).toThrow('tải lại');
    const next = execute(s, 'tdv', command);
    expect(next.tasks.length).toBe(s.tasks.length);
    expect(next.tasks.find(item => item.id === task.id)!.deletedAt).toBeTruthy();
    expect(visibleTasks(next, next.users.find(user => user.id === 'gv')!).some(item => item.id === task.id)).toBe(false);
    expect(next.logs[0].action).toBe('task.delete');
    expect(() => execute(next, 'tdv', command)).toThrow('phạm vi');
    const review = { ...s, tasks: s.tasks.map(item => item.id === task.id ? { ...item, status: 'review' as const } : item) };
    expect(() => execute(review, 'tdv', { ...command, version: taskVersion(review.tasks.find(item => item.id === task.id)!) })).toThrow('nghiệm thu');
  });
  const create = () => execute(createSeed(), 'tdv', { type: 'task.create', value: {
    title: 'Nhiệm vụ có checklist', planId: 'p1', assigneeId: 'gv', due: '2026-12-01',
    description: 'Biên soạn học liệu', expectedOutput: 'Bộ học liệu', checklist: ['  Soạn nội dung  ', 'Rà soát minh chứng'],
  } });
  it('tạo ID riêng, chuẩn hóa nội dung và khởi tạo chưa hoàn thành', () => {
    const s = create(); const list = s.tasks[0].checklist!;
    expect(list.map(item => item.title)).toEqual(['Soạn nội dung', 'Rà soát minh chứng']);
    expect(list.every(item => !item.completed)).toBe(true);
    expect(new Set(list.map(item => item.id)).size).toBe(2);
  });
  it('lưu, bỏ đánh dấu và bảo toàn checklist khi cập nhật không truyền lựa chọn', () => {
    let s = create(); const task = s.tasks[0]; const first = task.checklist![0].id;
    const update = { type: 'task.update' as const, id: task.id, progress: 50, evidence: '', submit: false };
    s = execute(s, 'gv', { ...update, completedChecklistIds: [first] });
    expect(s.tasks[0].checklist!.map(item => item.completed)).toEqual([true, false]);
    s = execute(s, 'gv', update);
    expect(s.tasks[0].checklist![0].completed).toBe(true);
    s = execute(s, 'gv', { ...update, completedChecklistIds: [] });
    expect(s.tasks[0].checklist!.every(item => !item.completed)).toBe(true);
    expect(task.checklist!.every(item => !item.completed)).toBe(true);
  });
  it('không cho gửi nghiệm thu khi còn đầu việc chưa xong', () => {
    const s = create(); const task = s.tasks[0];
    const command = { type: 'task.update' as const, id: task.id, progress: 100, evidence: 'Bài hoàn thành', submit: true };
    expect(() => execute(s, 'gv', command)).toThrow('checklist');
    const next = execute(s, 'gv', { ...command, completedChecklistIds: task.checklist!.map(item => item.id) });
    expect(next.tasks[0].status).toBe('review');
  });
  it('máy chủ tự tính tiến độ và ghi nhật ký đúng dù khách gửi % khác', () => {
    let s = create(); const task = s.tasks[0];
    const command = { type: 'task.update' as const, id: task.id, progress: 99, evidence: '', submit: false };
    s = execute(s, 'gv', { ...command, completedChecklistIds: [task.checklist![0].id] });
    expect(s.tasks[0].progress).toBe(50);
    expect(s.logs[0].detail).toContain('Tiến độ 50%');
    s = execute(s, 'gv', { ...command, progress: 0, completedChecklistIds: task.checklist!.map(item => item.id), evidence: 'Bài hoàn thành', submit: true });
    expect(s.tasks[0].progress).toBe(100);
    expect(s.tasks[0].status).toBe('review');
    expect(() => execute(s, 'gv', { ...command, progress: 10 })).toThrow('không cho phép');
    s = execute(s, 'tdv', { type: 'task.review', id: task.id, accepted: false, reason: 'Cần bổ sung nội dung' });
    s = execute(s, 'gv', { ...command, completedChecklistIds: [] });
    expect(s.tasks[0].progress).toBe(0);
    expect(s.tasks[0].status).toBe('revision');
  });
  it('không làm tròn checklist chưa xong lên 100% và phân biệt lưu với nộp', () => {
    const items = Array.from({ length: 30 }, (_, index) => ({ id: String(index), title: 'Đầu việc', completed: index < 29 }));
    expect(checklistProgress(items)).toBe(96.7);
    expect(taskSubmissionIssues(100, '', false)).toEqual(['Bổ sung mô tả kết quả hoặc ít nhất một tệp minh chứng.']);
    expect(taskSubmissionIssues(100, '', true)).toEqual([]);
    expect(taskSubmissionIssues(50, 'Đã gần hoàn thiện', false)).toEqual(['Tiến độ phải đạt 100%.']);
  });
  it('chặn ID giả, trùng ID và cập nhật nhiệm vụ ngoài quyền', () => {
    const s = create(); const task = s.tasks[0];
    const command = { type: 'task.update' as const, id: task.id, progress: 50, evidence: '', submit: false };
    expect(() => execute(s, 'gv', { ...command, completedChecklistIds: ['fake-id'] })).toThrow('checklist');
    const id = task.checklist![0].id;
    expect(() => execute(s, 'gv', { ...command, completedChecklistIds: [id, id] })).toThrow('checklist');
    expect(() => execute(s, 'gv3', { ...command, completedChecklistIds: [id] })).toThrow('phạm vi');
  });
  it('chặn checklist quá dài và mục trống', () => {
    const value = { title: 'Thử checklist', planId: 'p1', assigneeId: 'gv', due: '2026-12-01', description: 'Nội dung', expectedOutput: 'Kết quả' };
    for (const checklist of [[' '], ['a'.repeat(201)], Array(31).fill('Đầu việc')]) {
      expect(() => execute(createSeed(), 'tdv', { type: 'task.create', value: { ...value, checklist } })).toThrow('Checklist');
    }
  });
});

describe('Luồng kế hoạch → giao việc → nghiệm thu', () => {
  it('thực hiện đầy đủ qua ba vai trò, giữ đầu vào bất biến và ghi lịch sử', () => {
    const initial = createSeed(); let s = execute(initial, 'tdv', { type: 'plan.save', value: { title: 'Kế hoạch thử', yearId: '2026', objective: 'Đổi mới nội dung đào tạo', deliverables: 'Học liệu và biên bản đối chiếu', startDate: '2026-09-01', endDate: '2027-07-31' } }); const p = s.plans[0];
    s = execute(s, 'tdv', { type: 'plan.submit', id: p.id });
    s = execute(s, 'bgh', { type: 'plan.review', id: p.id, approved: true });
    s = execute(s, 'tdv', { type: 'task.create', value: { title: 'Nhiệm vụ thử', planId: p.id, assigneeId: 'gv', due: '2026-12-15', description: 'Biên soạn nội dung', expectedOutput: 'Bộ bài giảng và biên bản' } }); const t = s.tasks[0];
    s = execute(s, 'gv', { type: 'task.update', id: t.id, progress: 50, evidence: '', submit: false });
    expect(s.tasks[0].status).toBe('working');
    s = execute(s, 'gv', { type: 'task.update', id: t.id, progress: 100, evidence: 'Biên bản thử', submit: true });
    s = execute(s, 'tdv', { type: 'task.review', id: t.id, accepted: false, reason: 'Bổ sung kết quả' });
    expect(s.tasks[0].reason).toBe('Bổ sung kết quả');
    s = execute(s, 'gv', { type: 'task.update', id: t.id, progress: 100, evidence: 'Biên bản đã bổ sung', submit: true });
    s = execute(s, 'tdv', { type: 'task.review', id: t.id, accepted: true });
    expect(s.tasks[0].status).toBe('accepted'); expect(s.tasks[0].reason).toBeUndefined();
    expect(s.logs).toHaveLength(9); expect(initial.logs).toHaveLength(0); expect(initial.plans).toHaveLength(4);
  });
  it('không giao việc từ kế hoạch chưa duyệt hoặc giao ra ngoài đơn vị', () => {
    const s = createSeed();
    expect(() => execute(s, 'tdv', { type: 'task.create', value: { title: 'Thử', planId: 'p4', assigneeId: 'gv', due: '2026-12-01' } })).toThrow('đã duyệt');
    expect(() => execute(s, 'tdv', { type: 'task.create', value: { title: 'Thử', planId: 'p1', assigneeId: 'gv3', due: '2026-12-01' } })).toThrow('trong đơn vị');
  });
  it('không cho giảng viên cập nhật người khác, duyệt hoặc gửi thiếu minh chứng', () => {
    const s = createSeed();
    expect(() => execute(s, 'gv', { type: 'task.update', id: 't3', progress: 100, evidence: 'Có', submit: true })).toThrow('phạm vi');
    expect(() => execute(s, 'gv', { type: 'task.review', id: 't2', accepted: true })).toThrow('quyền');
    expect(() => execute(s, 'gv', { type: 'task.update', id: 't1', progress: 100, evidence: ' ', submit: true })).toThrow('minh chứng');
    expect(() => execute(s, 'gv', { type: 'task.update', id: 't1', progress: 101, evidence: '', submit: false })).toThrow('0–100');
    expect(() => execute(s, 'gv', { type: 'task.update', id: 't5', progress: 0, evidence: '', submit: false })).toThrow('không cho phép');
  });
  it('chặn trả lại thiếu lý do, duyệt nháp và trình lặp', () => {
    const s = createSeed();
    expect(() => execute(s, 'bgh', { type: 'plan.review', id: 'p2', approved: false, reason: '  ' })).toThrow('lý do');
    expect(() => execute(s, 'bgh', { type: 'plan.review', id: 'p4', approved: true })).toThrow('chưa chờ');
    expect(() => execute(s, 'tdv', { type: 'plan.submit', id: 'p2' })).toThrow('trạng thái');
  });
  it('trả lại kế hoạch rồi chỉnh sửa và trình lại', () => {
    let s = execute(createSeed(), 'bgh', { type: 'plan.review', id: 'p2', approved: false, reason: 'Bổ sung thời hạn' });
    s = execute(s, 'tdv', { type: 'plan.save', value: { id: 'p2', title: 'Kế hoạch đã sửa', yearId: '2026' } });
    s = execute(s, 'tdv', { type: 'plan.submit', id: 'p2' });
    expect(s.plans.find(p => p.id === 'p2')?.status).toBe('submitted');
  });
});

describe('Nội dung hồ sơ và khả năng đối chiếu', () => {
  it('cho lưu nháp thiếu thông tin nhưng chặn trình hồ sơ chưa đủ', () => {
    const s = execute(createSeed(), 'tdv', { type: 'plan.save', value: { title: 'Hồ sơ chưa hoàn thiện', yearId: '2026' } });
    expect(() => execute(s, 'tdv', { type: 'plan.submit', id: s.plans[0].id })).toThrow('mục tiêu, sản phẩm');
  });
  it('từ chối ngày không tồn tại, thời gian đảo ngược và mục tiêu không hợp lệ', () => {
    const s = createSeed();
    expect(() => execute(s, 'tdv', { type: 'plan.save', value: { title: 'Thử', yearId: '2026', startDate: '2026-02-31', endDate: '2026-12-01' } })).toThrow('Thời gian');
    expect(() => execute(s, 'tdv', { type: 'plan.save', value: { title: 'Thử', yearId: '2026', startDate: '2026-12-02', endDate: '2026-12-01' } })).toThrow('Thời gian');
    expect(() => execute(s, 'tdv', { type: 'plan.save', value: { title: 'Thử', yearId: '2026', strategyId: 'missing' } })).toThrow('chiến lược');
  });
  it('không giao nhiệm vụ ngoài thời gian kế hoạch hoặc thiếu sản phẩm', () => {
    const s = createSeed(); const value = { title: 'Thử', planId: 'p1', assigneeId: 'gv', due: '2028-01-01', description: 'Yêu cầu thực hiện', expectedOutput: 'Sản phẩm đối chiếu' };
    expect(() => execute(s, 'tdv', { type: 'task.create', value })).toThrow('thời gian thực hiện kế hoạch');
    expect(() => execute(s, 'tdv', { type: 'task.create', value: { ...value, due: '2026-12-01', expectedOutput: '' } })).toThrow('sản phẩm bàn giao');
  });
  it('cho phép không nhập ngày bắt đầu khi hạn vẫn nằm trong kế hoạch', () => {
    const next = execute(createSeed(), 'tdv', { type: 'task.create', value: { title: 'Nhiệm vụ không có ngày bắt đầu', planId: 'p1', assigneeId: 'gv', due: '2026-12-01', startDate: '', description: 'Rà soát nội dung', expectedOutput: 'Biên bản rà soát' } });
    expect(next.tasks[0].title).toBe('Nhiệm vụ không có ngày bắt đầu');
  });
  it('chặn trình chỉ tiêu chưa có tham chiếu minh chứng', () => {
    const s = createSeed(); s.indicators[0].evidence = '';
    expect(() => execute(s, 'tdv', { type: 'indicator.submit', id: 'i1' })).toThrow('minh chứng');
  });
  it('lịch sử ghi đúng hồ sơ và lý do khi trả lại', () => {
    const s = execute(createSeed(), 'bgh', { type: 'plan.review', id: 'p2', approved: false, reason: 'Bổ sung sản phẩm đầu ra' });
    expect(s.logs[0]).toMatchObject({ entityType: 'plan', entityId: 'p2', title: 'Phát triển hoạt động nghiên cứu khoa học' });
    expect(s.logs[0].detail).toContain('Bổ sung sản phẩm đầu ra');
  });
  it('bổ sung nội dung cũ không ghi đè chỉnh sửa của người dùng', () => {
    const s = createSeed(); s.plans[0].objective = 'Nội dung do người dùng chỉnh sửa'; delete s.plans[0].deliverables;
    const oldTitle = s.tasks[0].title; s.tasks[0].title = 'Nhiệm vụ đã đổi tên'; delete s.tasks[0].description;
    const next = enrichInitialContent(s);
    expect(next.plans[0].objective).toBe('Nội dung do người dùng chỉnh sửa'); expect(next.plans[0].deliverables).toBeTruthy();
    expect(next.tasks[0].description).toBeUndefined(); expect(s.plans[0].deliverables).toBeUndefined(); expect(oldTitle).not.toBe(next.tasks[0].title);
  });
});

describe('KPI và quản trị', () => {
  it('GV chỉ cập nhật đầu vào; TDV trình và BGH công bố', () => {
    let s = execute(createSeed(), 'gv', { type: 'indicator.update', id: 'i1', actual: 4 });
    expect(() => execute(s, 'gv', { type: 'indicator.submit', id: 'i1' })).toThrow('quyền');
    expect(() => execute(s, 'gv', { type: 'indicator.review', id: 'i1', published: true })).toThrow('quyền');
    s = execute(s, 'tdv', { type: 'indicator.submit', id: 'i1' });
    s = execute(s, 'bgh', { type: 'indicator.review', id: 'i1', published: true });
    expect(s.indicators.find(i => i.id === 'i1')?.status).toBe('published');
    expect(() => execute(s, 'gv', { type: 'indicator.update', id: 'i1', actual: 5 })).toThrow('chưa trình');
  });
  it('không công bố nháp và không chấp nhận kết quả âm', () => {
    const s = createSeed();
    expect(() => execute(s, 'bgh', { type: 'indicator.review', id: 'i1', published: true })).toThrow('chưa chờ');
    expect(() => execute(s, 'gv', { type: 'indicator.update', id: 'i1', actual: -1 })).toThrow('không âm');
  });
  it('tài khoản không được trùng email hoặc tự khóa quản trị', () => {
    const s = createSeed(); const admin = s.users.find(u => u.id === 'admin')!;
    expect(() => execute(s, 'admin', { type: 'user.save', value: { ...admin, id: undefined } })).toThrow('Email');
    expect(() => execute(s, 'admin', { type: 'user.save', value: { ...admin, active: false } })).toThrow('tự khóa');
  });
  it('đổi vai trò cập nhật quyền ở thao tác kế tiếp', () => {
    const initial = createSeed(); const tdv = initial.users.find(u => u.id === 'tdv')!;
    const s = execute(initial, 'admin', { type: 'user.save', value: { ...tdv, role: 'GV' } });
    expect(canVisit(s.users.find(u => u.id === 'tdv')!, 'plans')).toBe(false);
    expect(() => execute(s, 'tdv', { type: 'plan.submit', id: 'p4' })).toThrow('quyền');
  });
});


describe('Nhiệm vụ nhóm và phân công thực tế', () => {
  const value = { title: 'Tổ chức hội thảo', planId: 'p1', assigneeId: 'gv', due: '2027-01-15', startDate: '2026-11-01', description: 'Tổ chức hội thảo khoa học', expectedOutput: 'Biên bản và tài liệu', teamName: 'Nhóm hội thảo', memberIds: ['gv', 'gv2'] };
  function setup() {
    const store = execute(createSeed(), 'tdv', { type: 'task.create', value });
    const group = store.tasks[0];
    const child = { title: 'Chuẩn bị tài liệu', planId: group.planId, parentId: group.id, assigneeId: 'gv2', due: '2027-01-10', description: 'Soạn tài liệu', expectedOutput: 'Tệp tài liệu', weight: 2 };
    return { store, group, child };
  }
  it('nhóm trưởng chia việc, thành viên nộp, nhóm trưởng duyệt rồi cấp trên nghiệm thu nhóm', () => {
    const { store, group, child } = setup();
    let next = execute(store, 'gv', { type: 'task.create', value: child });
    const childId = next.tasks[0].id;
    next = execute(next, 'gv2', { type: 'task.update', id: childId, progress: 50, evidence: 'Bn nhp', submit: false });
    expect(next.tasks.find(t => t.id === group.id)?.progress).toBe(50);
    expect(() => execute(next, 'gv', { type: 'task.update', id: group.id, progress: 100, evidence: 'Tng hp', submit: true })).toThrow();
    next = execute(next, 'gv2', { type: 'task.update', id: childId, progress: 100, evidence: 'Ti liu hon tt', submit: true });
    expect(() => execute(next, 'tdv', { type: 'task.review', id: childId, accepted: true })).toThrow();
    next = execute(next, 'gv', { type: 'task.review', id: childId, accepted: false, reason: 'B sung ni dung' });
    next = execute(next, 'gv2', { type: 'task.update', id: childId, progress: 100, evidence: ' b sung', submit: true });
    next = execute(next, 'gv', { type: 'task.review', id: childId, accepted: true });
    next = execute(next, 'gv', { type: 'task.update', id: group.id, progress: 0, evidence: 'Bo co tng hp', submit: true });
    expect(next.tasks.find(t => t.id === group.id)?.progress).toBe(100);
    expect(() => execute(next, 'gv', { type: 'task.create', value: child })).toThrow();
    next = execute(next, 'tdv', { type: 'task.review', id: group.id, accepted: true });
    expect(next.tasks.find(t => t.id === group.id)?.status).toBe('accepted');
    expect(visibleTasks(next, next.users.find(u => u.id === 'gv2')!).some(t => t.id === group.id)).toBe(true);
    expect(visibleTasks(next, next.users.find(u => u.id === 'gv3')!).some(t => t.id === group.id)).toBe(false);
  });
  it('chặn ngoài nhóm, tự giao cho nhóm trưởng, sai hạn và sửa việc của người khác', () => {
    const { store, group, child } = setup();
    expect(() => execute(store, 'gv2', { type: 'task.create', value: child })).toThrow();
    expect(() => execute(store, 'gv', { type: 'task.create', value: { ...child, assigneeId: 'gv3' } })).toThrow();
    expect(() => execute(store, 'gv', { type: 'task.create', value: { ...child, assigneeId: 'gv' } })).toThrow();
    expect(() => execute(store, 'gv', { type: 'task.create', value: { ...child, due: '2027-02-01' } })).toThrow();
    expect(() => execute(store, 'gv', { type: 'task.create', value: { ...child, weight: 0 } })).toThrow();
    expect(() => execute(store, 'gv2', { type: 'task.update', id: group.id, progress: 100, evidence: 'Sai quyn', submit: false })).toThrow();
    const next = execute(store, 'gv', { type: 'task.create', value: child });
    expect(() => execute(next, 'gv', { type: 'task.update', id: next.tasks[0].id, progress: 100, evidence: '', submit: false })).toThrow();
    expect(() => execute(next, 'tdv', { type: 'task.delete', id: group.id, version: taskVersion(next.tasks.find(t => t.id === group.id)!) })).toThrow();
  });
  it('tổng hợp theo trọng số và tính lại sau xóa mềm việc con', () => {
    const { store, group, child } = setup();
    let next = execute(store, 'gv', { type: 'task.create', value: child });
    const first = next.tasks[0].id;
    next = execute(next, 'gv', { type: 'task.create', value: { ...child, title: 'Hu cn', weight: 1 } });
    const second = next.tasks[0];
    next = execute(next, 'gv2', { type: 'task.update', id: first, progress: 60, evidence: '', submit: false });
    expect(next.tasks.find(t => t.id === group.id)?.progress).toBe(40);
    next = execute(next, 'gv', { type: 'task.delete', id: second.id, version: taskVersion(second) });
    expect(next.tasks.find(t => t.id === group.id)?.progress).toBe(60);
    expect(next.tasks.find(t => t.id === second.id)?.deletedAt).toBeTruthy();
  });
  it('nhóm phải có thành viên hợp lệ và không thể nộp nhóm chưa chia việc', () => {
    expect(() => execute(createSeed(), 'tdv', { type: 'task.create', value: { ...value, memberIds: ['gv'] } })).toThrow();
    expect(() => execute(createSeed(), 'tdv', { type: 'task.create', value: { ...value, memberIds: ['gv', 'gv3'] } })).toThrow();
    const { store, group } = setup();
    expect(() => execute(store, 'gv', { type: 'task.update', id: group.id, progress: 100, evidence: 'Kt qu', submit: true })).toThrow();
  });
});
