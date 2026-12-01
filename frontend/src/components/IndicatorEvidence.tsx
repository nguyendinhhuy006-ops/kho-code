import { useEffect, useState } from 'react';
import { Alert, App, Button, Form, Image, Input, InputNumber, Space, Spin, Upload, type UploadFile } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { indicatorPercent, type Indicator } from '../shared/domain';
import { EVIDENCE_ACCEPT, MAX_EVIDENCE_FILE_SIZE, MAX_EVIDENCE_FILES_PER_UPLOAD, type EvidenceFile } from '../shared/evidence';
import { required } from './ui';
import { evidenceDownloadUrl, getEvidenceAttachments } from '../api/documents-api';

export function EvidenceFiles({ indicatorId, kind = 'indicators', onAvailabilityChange }: { indicatorId: string; kind?: 'indicators' | 'tasks'; onAvailabilityChange?: (available: boolean | null) => void }) {
  const [files, setFiles] = useState<EvidenceFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setLoading(true); setError(''); setFiles([]);
    onAvailabilityChange?.(null);
    getEvidenceAttachments(kind, indicatorId)
      .then(result => {
        if (!live) return;
        setFiles(result.items);
        onAvailabilityChange?.(result.items.length > 0);
      })
      .catch(error => {
        if (live) {
          setError(error instanceof Error ? error.message : 'Không tải được minh chứng.');
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });    return () => { live = false; };
  }, [indicatorId, kind, onAvailabilityChange]);
  if (loading) return <Spin size="small" aria-label="Đang tải tệp minh chứng" />;
  if (error) return <Alert type="warning" showIcon title={error} />;
  if (!files.length) return <p className="detail-empty">Chưa có tệp minh chứng được gửi.</p>;
  return <ul className="evidence-files">{files.map(file => <li key={file.id}>
    {file.mimeType.startsWith('image/') && (
      <Image
        width={64}
        height={64}
        style={{ objectFit: 'cover' }}
        src={evidenceDownloadUrl(file.id, true)}
        alt={`Minh chứng: ${file.name}`}
      />
    )}
    <div className="evidence-file-info"><strong>{file.name}</strong><small>{Math.max(1, Math.round(file.size / 1024))} KB · {new Date(file.uploadedAt).toLocaleString('vi-VN')}</small></div>
    <a href={evidenceDownloadUrl(file.id)} download={file.name} aria-label={`Tải xuống ${file.name}`}>
      Tải xuống
    </a>
  </li>)}</ul>;
}

export function IndicatorResultFields({ indicator, files, onFilesChange }: { indicator: Indicator; files: UploadFile[]; onFilesChange: (files: UploadFile[]) => void }) {
  const actual = Form.useWatch<number>('actual');
  const value = typeof actual === 'number' && Number.isFinite(actual) ? actual : indicator.actual;
  const example = indicator.target >= 2 ? Math.floor(indicator.target / 2) : indicator.target;
  return <>
    <Alert className="section-note" showIcon type="info" title={indicator.title}
      description={<Space orientation="vertical" size={4}>
        <span><strong>Mục tiêu được giao: {indicator.target} {indicator.unit}.</strong></span>
        <span>Nhập số lượng hoặc giá trị bạn đã hoàn thành thực tế, theo đơn vị “{indicator.unit}”. Ví dụ: đã đạt {example} {indicator.unit} thì nhập {example}.</span>
        {indicator.measurement && <span>Cách xác định: {indicator.measurement}</span>}
      </Space>} />
    <Form.Item name="actual" label={`Kết quả thực hiện (${indicator.unit})`} rules={required}
      extra={`Đang ghi nhận ${value} / ${indicator.target} ${indicator.unit}, đạt ${indicatorPercent(value, indicator.target).toLocaleString('vi-VN')}% mục tiêu. Hãy nhập kết quả thực tế, không nhập tỷ lệ đạt mục tiêu vào ô này.`}>
      <InputNumber aria-label={`Kết quả thực hiện (${indicator.unit})`} min={0} style={{ width: '100%' }} placeholder={`Nhập kết quả đã đạt, đơn vị: ${indicator.unit}`} />
    </Form.Item>
    <Form.Item name="evidence" label="Mô tả minh chứng / tài liệu đối chiếu" extra="Ghi nội dung chứng minh kết quả, hoặc đính kèm tệp và ảnh ở bên dưới.">
      <Input.TextArea rows={3} maxLength={2000} showCount placeholder="Ví dụ: Đã hoàn thành 2 học phần; đính kèm biên bản xác nhận và ảnh học liệu." />
    </Form.Item>
    <EvidenceUpload files={files} onFilesChange={onFilesChange} />
    <h4>Tệp minh chứng đã gửi</h4><EvidenceFiles indicatorId={indicator.id} />
  </>;
}

export function EvidenceUpload({ files, onFilesChange }: { files: UploadFile[]; onFilesChange: (files: UploadFile[]) => void }) {
  const { message } = App.useApp();
  return (
    <Form.Item label="Tệp và ảnh minh chứng" extra="JPG, PNG, WebP, PDF, Word (.docx), Excel (.xlsx), TXT, CSV. Mỗi tệp tối đa 3 MB; tối đa 5 tệp/lần và 10 tệp/mục. Tổng mỗi lần gửi tối đa 10 MB.">
      <Upload accept={EVIDENCE_ACCEPT} multiple maxCount={MAX_EVIDENCE_FILES_PER_UPLOAD} fileList={files} listType="picture"
        beforeUpload={file => {
          if (file.size > MAX_EVIDENCE_FILE_SIZE || file.size === 0) { message.error('Chọn tệp có dung lượng lớn hơn 0 và không quá 3 MB.'); return Upload.LIST_IGNORE; }
          if (!/\.(jpe?g|png|webp|pdf|docx|xlsx|txt|csv)$/i.test(file.name)) { message.error('Định dạng tệp chưa được hỗ trợ.'); return Upload.LIST_IGNORE; }
          return false;
        }} onChange={({ fileList }) => onFilesChange(fileList)}>
        <Button aria-label="Chọn tệp hoặc ảnh minh chứng" icon={<UploadOutlined aria-hidden />}>Chọn tệp hoặc ảnh</Button>
      </Upload>
      <p className="form-footnote">Tệp được tải lên khi bạn bấm Lưu hoặc Gửi nghiệm thu. Bạn có thể bỏ tệp đã chọn trước khi gửi.</p>
    </Form.Item>
  );
}
