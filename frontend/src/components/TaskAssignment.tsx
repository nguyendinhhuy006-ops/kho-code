import { Alert, Col, Form, Input, InputNumber, Row, Select } from 'antd';
import type { Plan, Task, Unit, User } from '../shared/domain';
import { validDate } from '../shared/domain';
import { formatDate, required } from './ui';
import { priorityNames } from '../utils/content';
import { ChecklistEditor, ChecklistView } from './TaskChecklist';

export function TaskAssignment({ plans, users, units, task, parent }: { plans: Plan[]; users: User[]; units: Unit[]; task?: Task; parent?: Task }) {
  const locked = !!task && (task.status !== 'assigned' || task.progress > 0 || !!task.evidence || !!task.checklist?.some(item => item.completed));
  const form = Form.useFormInstance();
  const planId = Form.useWatch<string>('planId', form);
  const startDate = Form.useWatch<string>('startDate', form);
  const assignmentKind = Form.useWatch<string>('assignmentKind', form);
  const group = assignmentKind === 'group' || !!task?.teamName;
  const plan = plans.find(item => item.id === planId && item.status === 'approved');
  const recipients = users.filter(user => user.active && user.role === 'GV' && user.unitId === plan?.unitId && (!parent || parent.memberIds?.includes(user.id) && user.id !== parent.assigneeId));
  const dateRule = (isDue: boolean) => ({ validator: async (_: unknown, value: string) => {
    if (!value) return;
    if (!validDate(value)) throw new Error('Ngày không hợp lệ.');
    if ((plan?.startDate && value < plan.startDate) || (plan?.endDate && value > plan.endDate)) throw new Error('Ngày phải nằm trong thời gian của kế hoạch.');
    if (isDue && startDate && value < startDate) throw new Error('Hạn hoàn thành phải từ ngày bắt đầu trở đi.');
    if (parent && (value > parent.due || parent.startDate && value < parent.startDate)) throw new Error('Ngày phải nằm trong thời gian nhiệm vụ nhóm.');
  } });
  return <div className="task-assignment-form">
    <section aria-label="Kế hoạch triển khai">
      <h3 className="form-section-title">1. Chọn kế hoạch triển khai</h3>
      <Form.Item name="planId" label="Kế hoạch đã duyệt" rules={required}>
        <Select disabled={locked || !!parent} showSearch optionFilterProp="label" placeholder="Chọn kế hoạch trước khi phân công"
          options={plans.filter(item => item.status === 'approved').map(item => ({ value: item.id, label: item.title }))}
          notFoundContent="Chưa có kế hoạch được duyệt"
          onChange={id => {
            const nextPlan = plans.find(item => item.id === id);
            const assignee = users.find(user => user.id === form.getFieldValue('assigneeId'));
            if (assignee && (assignee.unitId !== nextPlan?.unitId || !assignee.active || assignee.role !== 'GV')) form.setFieldValue('assigneeId', undefined);
            form.setFieldValue('memberIds', undefined);
          }} />
      </Form.Item>
      {plan && <Alert showIcon type="info" title={`Đơn vị phụ trách: ${units.find(unit => unit.id === plan.unitId)?.name ?? 'Chưa xác định'}`}
        description={plan.startDate || plan.endDate ? `Thời gian kế hoạch: ${plan.startDate ? formatDate(plan.startDate) : 'Chưa xác định'} – ${plan.endDate ? formatDate(plan.endDate) : 'Chưa xác định'}. Thời gian nhiệm vụ phải nằm trong khoảng này.` : 'Chọn người thực hiện thuộc đơn vị phụ trách kế hoạch.'} />}
    </section>
    <section aria-label="Công việc và sản phẩm bàn giao">
      <h3 className="form-section-title">2. Xác định công việc và kết quả</h3>
      <Form.Item name="title" label="Tên nhiệm vụ" rules={required}><Input maxLength={200} placeholder="Ví dụ: Biên soạn bộ học liệu môn Cơ sở dữ liệu" /></Form.Item>
      <Form.Item className="task-result-description" name="description" label="Nội dung và yêu cầu công việc" rules={required}>
        <Input.TextArea rows={3} maxLength={2000} showCount placeholder="Nêu công việc cần làm, phạm vi và yêu cầu thực hiện" />
      </Form.Item>
      <Form.Item className="task-result-description" name="expectedOutput" label="Sản phẩm bàn giao / tiêu chí nghiệm thu" rules={required}>
        <Input.TextArea rows={3} maxLength={2000} showCount placeholder="Nêu sản phẩm cần nộp, số lượng, chất lượng và điều kiện nghiệm thu" />
      </Form.Item>
    </section>
    <section aria-label="Các bước thực hiện">
      <h3 className="form-section-title">3. Chia các bước thực hiện</h3>
      {group ? <Alert type="info" showIcon title="Nhóm trưởng chia nhiệm vụ con sau khi được giao" description="Mỗi việc con có người phụ trách, thời hạn, trọng số và minh chứng riêng. Tiến độ nhóm tự tổng hợp theo trọng số; tất cả việc con phải được nghiệm thu trước khi nộp kết quả chung." /> : locked ? <><ChecklistView items={task?.checklist ?? []} /><p className="form-footnote">Nhiệm vụ đã bắt đầu: giữ nguyên kế hoạch, người thực hiện và checklist để bảo toàn tiến độ.</p></> : <ChecklistEditor />}
      <p className="form-footnote">Có checklist: tiến độ tự tính theo số đầu việc hoàn tất. Không có checklist: người thực hiện tự cập nhật %.</p>
    </section>
    <section aria-label="Phân công và thời hạn">
      <h3 className="form-section-title">4. Phân công và thời hạn</h3>
      {parent ? <><Alert showIcon title={`Nhiệm vụ nhóm: ${parent.title}`} description={`Hạn chung: ${formatDate(parent.due)}. Nhóm trưởng kiểm tra và nghiệm thu kết quả của thành viên.`} /><Form.Item name="weight" label="Trọng số công việc" rules={required} extra="Ví dụ: trọng số 2 đóng góp gấp đôi việc có trọng số 1."><InputNumber min={0.1} max={100} /></Form.Item></> : <Form.Item name="assignmentKind" label="Hình thức giao nhiệm vụ" initialValue={task?.teamName ? 'group' : 'individual'}><Select disabled={!!task} options={[{ value: 'individual', label: 'Giao cho cá nhân' }, { value: 'group', label: 'Giao cho nhóm' }]} onChange={() => form.setFieldValue('checklist', [])} /></Form.Item>}
      {group && <><Form.Item name="teamName" label="Tên nhóm thực hiện" rules={required}><Input disabled={!!task} maxLength={120} placeholder="Ví dụ: Nhóm tổ chức hội thảo khoa học" /></Form.Item><Form.Item name="memberIds" label="Thành viên nhóm (gồm nhóm trưởng)" rules={required}><Select mode="multiple" disabled={!plan || !!task} optionFilterProp="label" options={recipients.map(u => ({ value: u.id, label: u.name }))} /></Form.Item></>}
      <Form.Item name="assigneeId" label={group ? 'Nhóm trưởng chịu trách nhiệm' : 'Người thực hiện'} dependencies={['planId']} rules={[...required, { validator: async (_, value) => {
        if (value && !recipients.some(user => user.id === value)) throw new Error('Chọn người đang hoạt động thuộc đơn vị phụ trách kế hoạch.');
      } }]}>
        <Select disabled={!plan || locked} showSearch optionFilterProp="label" placeholder={plan ? 'Chọn cán bộ / giảng viên phụ trách' : 'Chọn kế hoạch trước'}
          options={recipients.map(user => ({ value: user.id, label: user.name }))} notFoundContent="Đơn vị chưa có cán bộ / giảng viên đang hoạt động" />
      </Form.Item>
      <Row gutter={16}>
        <Col xs={24} sm={12}><Form.Item name="startDate" label="Ngày bắt đầu nhiệm vụ" dependencies={['planId']} rules={[dateRule(false)]}>
          <Input type="date" min={plan?.startDate || undefined} max={plan?.endDate || undefined} />
        </Form.Item></Col>
        <Col xs={24} sm={12}><Form.Item name="due" label="Hạn hoàn thành" dependencies={['planId', 'startDate']} rules={[...required, dateRule(true)]}>
          <Input type="date" min={startDate || plan?.startDate || undefined} max={plan?.endDate || undefined} />
        </Form.Item></Col>
      </Row>
      <Form.Item name="priority" label="Mức độ ưu tiên" rules={required}><Select options={Object.entries(priorityNames).map(([value, label]) => ({ value, label }))} /></Form.Item>
    </section>
    <p className="form-footnote">{task ? 'Lưu thay đổi để cập nhật nhiệm vụ và thông báo cho người thực hiện.' : 'Bấm Giao nhiệm vụ để tạo nhiệm vụ và gửi thông báo đến email trong tài khoản người nhận.'} Người thực hiện nộp kết quả để người giao kiểm tra, nghiệm thu.</p>
  </div>;
}
