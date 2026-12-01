import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Spin, Typography } from 'antd';
import { Link } from 'react-router-dom';
import {
  getNeonSession,
  isNeonAuthConfigured,
  registerWithNeon,
  signInWithNeon,
  signOutFromNeon,
} from '../api/neon-auth-api';
import '../styles/neon-auth.css';

type NeonUser = { id: string; name?: string; email: string; emailVerified?: boolean };

export function NeonSignup() {
  const [user, setUser] = useState<NeonUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState<'signup' | 'signin'>('signup');

  useEffect(() => {
    let active = true;
    if (!isNeonAuthConfigured) {
      setLoading(false);
      return;
    }

    getNeonSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setError(sessionError.message ?? 'Không đọc được phiên Neon.');
      setUser((data?.user as NeonUser | undefined) ?? null);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Không đọc được phiên Neon.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function submit(values: { name?: string; email: string; password: string }) {
    if (!isNeonAuthConfigured) return;
    setSubmitting(true); setError(''); setNotice('');
    try {
      const email = values.email.trim();
      const result = mode === 'signup'
        ? await registerWithNeon(values.name?.trim() || email.split('@')[0], email, values.password)
        : await signInWithNeon(email, values.password);
      if (result.error) { setError(result.error.message ?? 'Neon Auth từ chối yêu cầu.'); return; }
      const current = await getNeonSession();
      if (current.error) { setError(current.error.message ?? 'Không đọc được phiên Neon.'); return; }
      const nextUser = (current.data?.user as NeonUser | undefined) ?? null;
      setUser(nextUser);
      setNotice(nextUser
        ? `Đã ${mode === 'signup' ? 'tạo tài khoản' : 'đăng nhập'} và đọc lại phiên Neon thành công.`
        : 'Tài khoản đã được tạo. Hãy xác minh email rồi đăng nhập để đọc phiên hiện tại.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể kết nối Neon Auth.');
    } finally { setSubmitting(false); }
  }

  async function signOut() {
    if (!isNeonAuthConfigured) return;
    setSubmitting(true); setError(''); setNotice('');
    try {
      const result = await signOutFromNeon();
      if (result.error) { setError(result.error.message ?? 'Không thể đăng xuất khỏi Neon.'); return; }
      setUser(null); setNotice('Đã đăng xuất khỏi Neon.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không thể đăng xuất.'); }
    finally { setSubmitting(false); }
  }

  return <main className="neon-auth-page">
    <Card className="neon-auth-card" bordered={false}>
      <Typography.Text className="neon-auth-kicker">QUANTRIKPI · NEON AUTH</Typography.Text>
      <Typography.Title level={2}>{user ? 'Tài khoản Neon' : mode === 'signup' ? 'Tạo tài khoản bằng email' : 'Đăng nhập Neon'}</Typography.Title>
      <Typography.Paragraph type="secondary">Đăng ký và xác thực phiên bằng Neon Managed Better Auth.</Typography.Paragraph>

      {!isNeonAuthConfigured && <Alert type="warning" showIcon message="Chưa cấu hình VITE_NEON_AUTH_URL. Hoàn tất neon init và neon deploy để nạp cấu hình Neon Auth." />}
      {error && <Alert className="neon-auth-alert" type="error" showIcon message={error} />}
      {notice && <Alert className="neon-auth-alert" type="success" showIcon message={notice} />}

      {loading ? <Spin /> : user ? <div className="neon-auth-user" data-testid="neon-current-user">
        <Typography.Text strong>{user.name || user.email}</Typography.Text>
        <Typography.Text>{user.email}</Typography.Text>
        <Typography.Text type="secondary">ID: {user.id}</Typography.Text>
        <Button onClick={signOut} loading={submitting}>Đăng xuất Neon</Button>
      </div> : <Form layout="vertical" onFinish={submit}>
        {mode === 'signup' && <Form.Item name="name" label="Họ tên"><Input autoComplete="name" maxLength={120} /></Form.Item>}
        <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Nhập email hợp lệ.' }]}><Input type="email" autoComplete="email" maxLength={200} /></Form.Item>
        <Form.Item name="password" label="Mật khẩu" rules={[{ required: true, min: 8, max: 128, message: 'Mật khẩu cần từ 8 đến 128 ký tự.' }]}><Input.Password autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} maxLength={128} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={submitting} disabled={!isNeonAuthConfigured} block>{mode === 'signup' ? 'Đăng ký' : 'Đăng nhập'}</Button>
        <Button type="link" disabled={submitting} onClick={() => { setMode(mode === 'signup' ? 'signin' : 'signup'); setError(''); setNotice(''); }} block>
          {mode === 'signup' ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}
        </Button>
      </Form>}

      <div className="neon-auth-back"><Link to="/login">Quay lại đăng nhập QuanTriKPI</Link></div>
      <Typography.Paragraph className="neon-auth-note" type="secondary">Tài khoản Neon xác thực độc lập với tài khoản nội bộ đang phân quyền vào dashboard.</Typography.Paragraph>
    </Card>
  </main>;
}
