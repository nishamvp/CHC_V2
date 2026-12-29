import { requestEmail } from './request-email.template';

describe('requestEmail', () => {
  const mail = requestEmail({
    requestNo: 'CHC-2026-00001',
    headline: '<script>x</script>\r\nBcc: a@b.com',
    url: 'http://localhost:3000/requests/1',
  });

  it('escapes HTML', () => {
    expect(mail.html).not.toContain('<script>');
  });

  it('keeps the subject on one line', () => {
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });
});
