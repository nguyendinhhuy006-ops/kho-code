import { Button, Checkbox, Form, Input, Progress, Space } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { TaskChecklistItem } from '../shared/domain';
import { checklistProgress } from '../shared/domain';

export function ChecklistEditor() {
  return <section className="task-checklist"><h3>Checklist đầu việc</h3>
    <p className="form-footnote">Chia nhiệm vụ thành các bước cụ thể (không bắt buộc, tối đa 30 mục).</p>
    <Form.List name="checklist">{(fields, { add, remove }) => <>
      {fields.map((field, index) => <Space.Compact key={field.key} style={{ display: 'flex', marginBottom: 8 }}>
        <Form.Item name={[field.name, 'title']} rules={[{ required: true, whitespace: true, message: 'Nhập nội dung đầu việc.' }]} style={{ flex: 1, marginBottom: 0 }}>
          <Input aria-label={`Đầu việc ${index + 1}`} maxLength={200} placeholder={`Đầu việc ${index + 1}`} />
        </Form.Item>
        <Button aria-label={`Bỏ đầu việc ${index + 1}`} onClick={() => remove(field.name)}>Bỏ mục</Button>
      </Space.Compact>)}
      <Button aria-label="Thêm đầu việc" icon={<PlusOutlined />} disabled={fields.length >= 30} onClick={() => add({ title: '' })}>Thêm đầu việc</Button>
    </>}</Form.List>
  </section>;
}

export function ChecklistView({ items, value, onChange }: { items: TaskChecklistItem[]; value?: string[]; onChange?: (ids: string[]) => void }) {
  const completedIds = value ?? items.filter(item => item.completed).map(item => item.id);
  const count = items.filter(item => completedIds.includes(item.id)).length;
  if (!items.length) return <p className="form-footnote">Nhiệm vụ chưa có checklist đầu việc.</p>;
  return <section className="task-checklist" aria-label="Checklist nhiệm vụ">
    <p><strong>Đã hoàn thành {count}/{items.length} đầu việc</strong></p>
    <Progress percent={checklistProgress(items, completedIds)} size="small" />
    <div style={{ display: 'grid', gap: 10 }}>
      {items.map(item => <Checkbox key={item.id} checked={completedIds.includes(item.id)} disabled={!onChange}
        onChange={event => onChange?.(event.target.checked ? [...completedIds, item.id] : completedIds.filter(id => id !== item.id))}>
        <span style={{ textDecoration: completedIds.includes(item.id) ? 'line-through' : undefined }}>{item.title}</span>
      </Checkbox>)}
    </div>
  </section>;
}
