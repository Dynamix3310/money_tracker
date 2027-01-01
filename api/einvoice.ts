// Vercel serverless function: proxies the Ministry of Finance e-invoice API (財政部電子發票應用 API)
// for the user's phone barcode carrier (手機條碼載具).
// - The AppID / APIKey issued by 財資中心 live only here (EINVOICE_APP_ID / EINVOICE_API_KEY).
// - The browser sends the barcode + its verification code with each request; nothing is stored server-side.
// - Same auth as api/gemini.ts: Firebase ID token + email allowlist.
import { createHmac, createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ADMIN_EMAILS } from '../services/admins.js'; // .js required: package is ESM

const FIREBASE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));
const MOF_URL = 'https://api.einvoice.nat.gov.tw/PB2CAPIVAN/invServ/InvServ';
const CARD_TYPE_PHONE_BARCODE = '3J0002';
const HEADER_VERSION = '0.6'; // 載具發票表頭查詢: 0.6 since 2024-01-01
const DETAIL_VERSION = '0.5'; // 載具發票明細查詢
const MAX_PAGES = 10;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function verifyUser(req: Request): Promise<string | null> {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!projectId || !token) return null;
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
    });
    const email = typeof payload.email === 'string' ? payload.email : null;
    return email && ADMIN_EMAILS.includes(email) ? email : null;
  } catch {
    return null;
  }
}

// Spec ch.1 §9: sort params by key (ASCII), join as k=v&..., HMAC-SHA256 with the APIKey, Base64.
export function signParams(params: Record<string, string>, apiKey: string): string {
  const base = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('&');
  return createHmac('sha256', apiKey).update(base, 'utf8').digest('base64');
}

async function callMof(params: Record<string, string>, apiKey: string): Promise<any> {
  const signed = { ...params, signature: signParams(params, apiKey) };
  const r = await fetch(MOF_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(signed).toString(),
    signal: AbortSignal.timeout(20000),
  });
  const text = await r.text();
  try { return JSON.parse(text); } catch { throw new Error(`財政部 API 回應無法解析 (${r.status})`); }
}

const pad = (n: number) => String(n).padStart(2, '0');

export async function POST(req: Request): Promise<Response> {
  const appID = process.env.EINVOICE_APP_ID;
  const apiKey = process.env.EINVOICE_API_KEY;
  if (!appID || !apiKey) return json(500, { error: '伺服器尚未設定 EINVOICE_APP_ID / EINVOICE_API_KEY（需向財政部財資中心申請電子發票 API）' });

  const email = await verifyUser(req);
  if (!email) return json(401, { error: 'Unauthorized' });

  let body: any;
  try { body = await req.json(); } catch { return json(400, { error: 'Invalid JSON' }); }

  const cardNo = String(body?.cardNo || '').trim().toUpperCase();
  const cardEncrypt = String(body?.cardEncrypt || '');
  if (!/^\/[0-9A-Z.+\-]{7}$/.test(cardNo)) return json(400, { error: '手機條碼格式不對（應為 / 開頭共 8 碼）' });
  if (!cardEncrypt) return json(400, { error: '缺少手機條碼驗證碼' });

  const common = {
    cardType: CARD_TYPE_PHONE_BARCODE,
    cardNo,
    cardEncrypt,
    expTimeStamp: '2147483647',
    appID,
    // Stable per-user device id, as the spec asks for a "行動工具 Unique ID".
    uuid: createHash('sha256').update(email).digest('hex').slice(0, 32),
  };
  const ts = () => String(Math.floor(Date.now() / 1000) + 10);

  try {
    if (body.action === 'list') {
      const m = String(body.month || '').match(/^(\d{4})-(\d{2})$/);
      if (!m) return json(400, { error: 'month 需為 YYYY-MM' });
      const y = Number(m[1]), mo = Number(m[2]);
      const lastDay = new Date(y, mo, 0).getDate();
      const details: any[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await callMof({
          ...common,
          version: HEADER_VERSION,
          action: 'carrierInvChk',
          timeStamp: ts(),
          startDate: `${y}/${pad(mo)}/01`,
          endDate: `${y}/${pad(mo)}/${pad(lastDay)}`,
          onlyWinningInv: 'N',
          page: String(page),
        }, apiKey);
        if (String(res.code) !== '200') return json(502, { error: `財政部 API：${res.msg || '查詢失敗'} (${res.code})`, code: res.code });
        const rows = Array.isArray(res.details) ? res.details : [];
        // The spec gives no page count: keep paging until a page brings no new invoice numbers.
        const seen = new Set(details.map((d: any) => d.invNum));
        const fresh = rows.filter((d: any) => d.invNum && !seen.has(d.invNum));
        details.push(...fresh);
        if (fresh.length === 0) break;
      }
      const invoices = details.map((d: any) => ({
        invNum: String(d.invNum || ''),
        // invDate comes back as a Java-style date object; `time` is epoch ms.
        date: d.invDate?.time ? new Date(Number(d.invDate.time) + 8 * 3600_000).toISOString().slice(0, 10)
          : d.invDate?.year ? `${Number(d.invDate.year) + 1900}-${pad(Number(d.invDate.month) + 1)}-${pad(Number(d.invDate.date))}` : '',
        time: String(d.invoiceTime || ''),
        sellerName: String(d.sellerName || ''),
        sellerBan: String(d.sellerBan || ''),
        amount: Number(d.amount) || 0,
        currency: String(d.currency || 'TWD') || 'TWD',
        status: String(d.invStatus || ''),
      })).filter((i: any) => i.invNum);
      return json(200, { invoices });
    }

    if (body.action === 'detail') {
      const invNum = String(body.invNum || '');
      const date = String(body.date || '');
      if (!/^[A-Z]{2}\d{8}$/.test(invNum) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(400, { error: '發票號碼或日期格式不對' });
      const res = await callMof({
        ...common,
        version: DETAIL_VERSION,
        action: 'carrierInvDetail',
        timeStamp: ts(),
        invNum,
        invDate: date.replace(/-/g, '/'),
      }, apiKey);
      if (String(res.code) !== '200') return json(502, { error: `財政部 API：${res.msg || '查詢失敗'} (${res.code})`, code: res.code });
      const items = (Array.isArray(res.details) ? res.details : []).map((d: any) => ({
        description: String(d.description || ''),
        quantity: Number(d.quantity) || 1,
        amount: Number(d.amount) || 0,
      }));
      return json(200, { items });
    }

    return json(400, { error: 'Unknown action' });
  } catch (e: any) {
    return json(502, { error: (e?.message || '財政部 API 連線失敗').slice(0, 300) });
  }
}
