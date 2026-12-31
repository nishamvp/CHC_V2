const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

export function requestEmail(input: {
  requestNo: string;
  headline: string;
  url: string;
}) {
  const { requestNo, headline, url } = input;
  return {
    subject: oneLine(`[${requestNo}] ${headline}`),
    text: `${headline}\nRequest: ${requestNo}\n${url}`,
    html: `<p>${escapeHtml(headline)}</p><p><a href="${escapeHtml(url)}">Open ${escapeHtml(requestNo)}</a></p>`,
  };
}
