import { Alert, AutoComplete, Button, Card, Col, Form, Input, InputNumber, Radio, Row, Select, Space } from 'antd';
import type { User } from '../shared/domain';
import { required } from './ui';

const examples = [
  { title: 'Xây dựng học liệu số cho học phần', target: 4, unit: 'học phần', measurement: 'Kết quả cần bàn giao: bộ học liệu cho các học phần được phân công, gồm đề cương, bài giảng và bài tập theo nội dung đã thống nhất với bộ môn.\nCách tính: mỗi học phần tính 1 khi học liệu đã được đưa lên hệ thống học tập, sinh viên truy cập được và bộ môn xác nhận. Không tính bản nháp hoặc tính lại học phần chưa có cập nhật được xác nhận.\nMinh chứng: danh sách học phần, đường dẫn học liệu, ảnh màn hình và biên bản xác nhận của bộ môn.\nVí dụ cập nhật: có 3 học phần được xác nhận thì nhập kết quả 3, tương ứng 75% mục tiêu 4 học phần.' },
  { title: 'Tổ chức chuyên đề trao đổi chuyên môn', target: 2, unit: 'chuyên đề', measurement: 'Kết quả cần bàn giao: các buổi trao đổi chuyên môn theo kế hoạch của bộ môn, có nội dung chia sẻ và kết luận áp dụng vào giảng dạy.\nCách tính: mỗi chuyên đề đã tổ chức và được bộ môn xác nhận tính 1. Không tính buổi mới lên kế hoạch, bị hủy hoặc cùng một chuyên đề được báo cáo nhiều lần.\nMinh chứng: kế hoạch hoặc thông báo, tài liệu trình bày, danh sách tham dự, biên bản và ảnh buổi trao đổi.\nVí dụ cập nhật: tổ chức xong 1 trong 2 chuyên đề thì nhập kết quả 1, tương ứng 50%.' },
  { title: 'Kết nối doanh nghiệp phục vụ thực tập', target: 3, unit: 'doanh nghiệp', measurement: 'Kết quả cần bàn giao: các doanh nghiệp đồng ý tiếp nhận sinh viên thực tập theo kế hoạch của khoa, có đầu mối và số lượng tiếp nhận rõ ràng.\nCách tính: mỗi doanh nghiệp có văn bản hoặc email xác nhận tiếp nhận trong kỳ tính 1. Không tính việc chỉ gọi điện, gửi thư mời chưa được phản hồi hoặc tính trùng một doanh nghiệp.\nMinh chứng: xác nhận tiếp nhận hoặc thỏa thuận, thông tin đầu mối và danh sách/số lượng sinh viên được tiếp nhận.\nVí dụ cập nhật: đã có 2 doanh nghiệp xác nhận thì nhập kết quả 2 trên mục tiêu 3 doanh nghiệp.' },
];

const researchExample = {
  title: 'Công bố bài báo khoa học thuộc chuyên môn được phân công', target: 1, unit: 'bài báo',
  measurement: 'Yêu cầu: công bố bài báo thuộc lĩnh vực chuyên môn, ghi đúng đơn vị công tác theo yêu cầu của trường. Loại tạp chí, vai trò tác giả và điều kiện ghi nhận phải được thống nhất theo kế hoạch nghiên cứu của đơn vị.\nCách tính: mỗi bài đã xuất bản trong kỳ và được đơn vị xác nhận tính 1; không tính bản thảo, bài chỉ mới gửi hoặc cùng một bài báo được kê khai trùng. Bài đồng tác giả được ghi nhận theo quy định nội bộ đã thống nhất, không tự quy đổi ở biểu mẫu này.\nMinh chứng: bản toàn văn, đường dẫn/DOI hoặc thông tin số tạp chí và xác nhận kết quả của đơn vị.',
};
const communityExample = {
  title: 'Thực hiện chuyên đề chuyển giao kiến thức phục vụ cộng đồng', target: 1, unit: 'chuyên đề',
  measurement: 'Yêu cầu: thực hiện chuyên đề tập huấn hoặc tư vấn chuyên môn cho địa phương, trường học hoặc đơn vị đối tác theo kế hoạch được khoa thống nhất.\nCách tính: mỗi chuyên đề đã thực hiện, bàn giao tài liệu và được đơn vị tiếp nhận xác nhận tính 1. Không tính hoạt động mới lên kế hoạch hoặc chưa có xác nhận thực hiện.\nMinh chứng: kế hoạch, tài liệu chuyển giao, danh sách tham dự, ảnh hoạt động và biên bản hoặc văn bản xác nhận của đơn vị tiếp nhận.',
};
type AssignmentProps = { recipients: { value: string; label: string }[]; years: string[]; scope: string };
function AcademicPeriod({ years }: { years: string[] }) {
  const options = years.flatMap(year => [`Năm học ${year}`, `Học kỳ I · Năm học ${year}`, `Học kỳ II · Năm học ${year}`]).map(value => ({ value }));
  return <Form.Item name="period" label="Kỳ đánh giá (học kỳ / năm học)" rules={required} extra="Chọn kỳ theo danh mục năm học; có thể nhập kỳ khác theo kế hoạch của đơn vị."><AutoComplete options={options} maxLength={200} placeholder="Chọn học kỳ hoặc năm học" filterOption={(input, option) => String(option?.value).toLocaleLowerCase('vi').includes(input.toLocaleLowerCase('vi'))} /></Form.Item>;
}

export function IndicatorAssignment({ recipients, years, scope }: AssignmentProps) {
  const form = Form.useFormInstance();
  const kind = Form.useWatch<string>('kind', form) ?? 'kpi';
  const target = Form.useWatch<number>('target', form);
  const unit = Form.useWatch<string>('unit', form);
  const recipientId = Form.useWatch<User['id']>('userId', form);
  const period = Form.useWatch<string>('period', form);
  const recipient = recipients.find(item => item.value === recipientId)?.label;
  return <>
    <p><strong>Phạm vi phân công:</strong> {scope}</p>
    <Form.Item name="kind" label="Hình thức giao chỉ tiêu" initialValue="kpi"><Radio.Group options={[{ value: 'kpi', label: 'KPI · Chỉ tiêu cá nhân theo kỳ' }, { value: 'okr', label: 'OKR · Mục tiêu và kết quả then chốt' }]} /></Form.Item>
    {kind === 'okr' ? <OkrAssignment recipients={recipients} years={years} /> : <>
    <Alert className="section-note" type="info" showIcon title="Phân công chỉ tiêu cho cán bộ, giảng viên"
      description="Căn cứ kế hoạch năm học và phân công của khoa/bộ môn để giao khối lượng giảng dạy, nghiên cứu khoa học hoặc phục vụ cộng đồng. Ghi rõ sản phẩm, kỳ đánh giá và điều kiện xác nhận kết quả." />
    <Space wrap style={{ marginBottom: 20 }}>{[
      ['Giảng dạy · Học liệu số', examples[0]], ['Chuyên môn · Chuyên đề', examples[1]], ['Hợp tác · Thực tập', examples[2]], ['Nghiên cứu · Bài báo', researchExample], ['Cộng đồng · Chuyển giao', communityExample],
    ].map(([label, example]) => <Button key={String(label)} onClick={() => form.setFieldsValue(example as object)}>{String(label)}</Button>)}</Space>
    <div className="form-section-title">1. Thông tin phân công</div>
    <Form.Item name="title" label="Tên chỉ tiêu được giao" rules={required} extra="Ghi sản phẩm hoặc kết quả chuyên môn cần hoàn thành, gắn với công việc được phân công."><Input maxLength={200} placeholder="Ví dụ: Xây dựng học liệu số cho các học phần được phân công" /></Form.Item>
    <Row gutter={16} style={{ marginInline: 0 }}>
      <Col xs={24} sm={12}><Form.Item name="userId" label="Cán bộ / giảng viên được giao" rules={required}><Select showSearch optionFilterProp="label" placeholder="Chọn người theo phân công của đơn vị" options={recipients} notFoundContent="Chưa có giảng viên phù hợp trong đơn vị" /></Form.Item></Col>
      <Col xs={24} sm={12}><AcademicPeriod years={years} /></Col>
    </Row>
    <Form.Item name="due" label="Hạn hoàn thành"><Input type="date" /></Form.Item>
    <div className="form-section-title">2. Khối lượng và yêu cầu hoàn thành</div>
    <Row gutter={16} style={{ marginInline: 0 }}>
      <Col xs={24} sm={12}><Form.Item name="target" label="Khối lượng được giao" rules={[...required, { type: 'number', min: 0.01, message: 'Nhập khối lượng lớn hơn 0.' }]} extra="Nhập khối lượng đã thống nhất với người thực hiện, ví dụ 4 học phần hoặc 1 bài báo."><InputNumber min={0.01} style={{ width: '100%' }} placeholder="Nhập số lượng" /></Form.Item></Col>
      <Col xs={24} sm={12}><Form.Item name="unit" label="Đơn vị tính" rules={required} extra="Dùng đơn vị đếm cụ thể để người nhận nhập kết quả."><Input maxLength={40} placeholder="Ví dụ: học phần, chuyên đề, doanh nghiệp" /></Form.Item></Col>
    </Row>
    <Form.Item name="measurement" label="Yêu cầu chuyên môn, cách tính và minh chứng" rules={required}
      extra="Nêu sản phẩm, điều kiện khoa/bộ môn xác nhận, cách tính và tài liệu cần nộp. Nếu áp dụng định mức hoặc quy đổi giờ, ghi rõ căn cứ nội bộ đã thống nhất. Người thực hiện nộp tệp/ảnh khi báo cáo kết quả.">
      <Input.TextArea rows={7} maxLength={2000} showCount placeholder="Kết quả bàn giao: …&#10;Được tính hoàn thành khi: …&#10;Không tính các trường hợp: …&#10;Minh chứng cần nộp: …" />
    </Form.Item>
    {typeof target === 'number' && target > 0 && unit?.trim() && <Alert type="success" showIcon title="Kiểm tra trước khi giao"
      description={`${recipient ?? 'Người được chọn'} cần hoàn thành ${target} ${unit.trim()}${period?.trim() ? ` trong ${period.trim()}` : ''}. Ví dụ: hoàn thành ${target} / ${target} ${unit.trim()} thì đạt 100% mục tiêu. Kết quả vẫn cần được kiểm tra minh chứng và phê duyệt.`} />}
    </>}
  </>;
}

function OkrAssignment({ recipients, years }: Omit<AssignmentProps, 'scope'>) {
  const form = Form.useFormInstance();
  return <>
    <Alert className="section-note" type="info" showIcon title="Một mục tiêu chung, nhiều kết quả đo được"
      description="Dùng cho mục tiêu cải tiến của khoa/bộ môn trong học kỳ hoặc năm học, ví dụ nâng cao chất lượng học liệu. Phân công từng kết quả then chốt cho người phụ trách; các kết quả dùng chung kỳ và hạn hoàn thành." />
    <Button style={{ marginBottom: 16 }} onClick={() => form.setFieldsValue({ objective: 'Nâng cao chất lượng học liệu số phục vụ giảng dạy', results: [
      { title: 'Hoàn thành bộ học liệu số được đơn vị xác nhận', target: 4, unit: 'học phần', measurement: examples[0].measurement },
      { title: 'Học phần có ngân hàng câu hỏi được nghiệm thu', target: 4, unit: 'học phần', measurement: 'Kết quả cần bàn giao: ngân hàng câu hỏi kèm đáp án và phân loại theo nội dung học phần; số câu và yêu cầu chuyên môn thống nhất với bộ môn trước khi giao.\nCách tính: mỗi học phần có ngân hàng câu hỏi được bộ môn nghiệm thu trong kỳ tính 1; không tính bộ câu hỏi đang soạn hoặc chưa được xác nhận.\nMinh chứng: tệp ngân hàng câu hỏi, đáp án và biên bản nghiệm thu ghi rõ học phần.\nVí dụ: 2 học phần đã nghiệm thu trên mục tiêu 4 học phần thì nhập kết quả 2, tương ứng 50%.' },
    ] })}>Điền mẫu OKR học liệu số</Button>
    <p className="form-footnote">Ví dụ áp dụng cho các học phần khoa dự kiến triển khai học liệu số trong kỳ. Hai kết quả đo hai sản phẩm khác nhau: bộ học liệu và ngân hàng câu hỏi. Chỉnh số lượng theo kế hoạch được thống nhất, chọn người chịu trách nhiệm cho từng kết quả và đặt hạn thực tế. Đây là mẫu tham khảo, không phải định mức của trường.</p>
    <Form.Item name="objective" label="Mục tiêu chung cần đạt (Objective)" rules={required}><Input maxLength={200} placeholder="Ví dụ: Nâng cao chất lượng học liệu số phục vụ giảng dạy" /></Form.Item>
    <Row gutter={16} style={{ marginInline: 0 }}>
      <Col xs={24} sm={12}><AcademicPeriod years={years} /></Col>
      <Col xs={24} sm={12}><Form.Item name="due" label="Hạn hoàn thành OKR" rules={required}><Input type="date" /></Form.Item></Col>
    </Row>
    <Form.List name="results" initialValue={[{}, {}]}>{(fields, { add, remove }) => <>
      <div className="form-section-title">Kết quả then chốt · {fields.length}/5</div>
      {fields.map((field, index) => <Card size="small" key={field.key} title={`KR${index + 1} · Kết quả then chốt`} style={{ marginBottom: 16 }} extra={fields.length > 1 && <Button type="text" onClick={() => remove(field.name)} aria-label={`Bỏ kết quả ${index + 1}`}>Bỏ dòng</Button>}>
        <Form.Item name={[field.name, 'title']} label={`Kết quả ${index + 1} cần đạt`} rules={required}><Input maxLength={200} placeholder="Nêu kết quả đo được, ví dụ: Hoàn thành bộ học liệu số được xác nhận" /></Form.Item>
        <Form.Item name={[field.name, 'userId']} label={`Người phụ trách KR${index + 1}`} rules={required}><Select showSearch optionFilterProp="label" options={recipients} placeholder="Chọn người chịu trách nhiệm" /></Form.Item>
        <Row gutter={16} style={{ marginInline: 0 }}>
          <Col xs={24} sm={12}><Form.Item name={[field.name, 'target']} label={`Mức cần đạt KR${index + 1}`} rules={[...required, { type: 'number', min: 0.01, message: 'Nhập mức cần đạt lớn hơn 0.' }]}><InputNumber min={0.01} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name={[field.name, 'unit']} label={`Đơn vị tính KR${index + 1}`} rules={required}><Input maxLength={40} placeholder="Học phần, bài báo, doanh nghiệp…" /></Form.Item></Col>
        </Row>
        <Form.Item name={[field.name, 'measurement']} label={`Cách đo và minh chứng KR${index + 1}`} rules={required}><Input.TextArea rows={6} maxLength={2000} placeholder="Sản phẩm cần bàn giao; khi nào được ghi nhận; trường hợp không tính; tệp/ảnh cần nộp." /></Form.Item>
      </Card>)}
      <Button block disabled={fields.length >= 5} onClick={() => add({})}>Thêm kết quả then chốt</Button>
    </>}</Form.List>
    <p className="form-footnote">Gợi ý 2–3 kết quả then chốt cho một mục tiêu; hỗ trợ tối đa 5. Mức cần đạt là số lượng tích lũy từ 0. Người nhận cập nhật kết quả và nộp minh chứng; trưởng đơn vị trình, Ban Giám hiệu duyệt và công bố từng kết quả.</p>
  </>;
}
