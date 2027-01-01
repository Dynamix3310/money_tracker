// E-invoice carrier (手機條碼載具) sync, client side.
// - The barcode and its verification code live in this device's localStorage only (like the PDF password).
// - Requests go through /api/einvoice, which holds the 財政部 AppID/APIKey.
import { getAuth } from 'firebase/auth';

export interface CarrierInvoice {
    invNum: string;
    date: string;        // YYYY-MM-DD
    time: string;        // HH:mm:ss when available
    sellerName: string;
    sellerBan: string;
    amount: number;
    currency: string;
    status: string;
}
export interface InvoiceItem { description: string; quantity: number; amount: number }

const CARD_KEY = 'einvoice_card_no';
const ENC_KEY = 'einvoice_card_encrypt';
const PROCESSED_KEY = 'einvoice_processed';

const get = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const set = (k: string, v: string) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* ignore */ } };

export const loadCarrier = () => ({ cardNo: get(CARD_KEY), cardEncrypt: get(ENC_KEY) });
export const saveCarrier = (cardNo: string, cardEncrypt: string) => { set(CARD_KEY, cardNo.trim().toUpperCase()); set(ENC_KEY, cardEncrypt); };

export const loadProcessedInvoices = (): string[] => { try { return JSON.parse(get(PROCESSED_KEY) || '[]'); } catch { return []; } };
export const markInvoicesProcessed = (invNums: string[]) => {
    const next = Array.from(new Set([...loadProcessedInvoices(), ...invNums])).slice(-2000);
    set(PROCESSED_KEY, JSON.stringify(next));
};

const post = async (body: any) => {
    const token = await getAuth().currentUser?.getIdToken();
    if (!token) throw new Error('尚未登入');
    const { cardNo, cardEncrypt } = loadCarrier();
    if (!cardNo || !cardEncrypt) throw new Error('請先在設定填入手機條碼和驗證碼');
    const r = await fetch('/api/einvoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...body, cardNo, cardEncrypt }),
    });
    let data: any = {};
    try { data = await r.json(); } catch { /* fall through */ }
    if (!r.ok) throw new Error(data.error || `發票查詢失敗 (${r.status})`);
    return data;
};

// Invoices of one month (YYYY-MM), newest first, minus ones already imported or skipped.
export const fetchCarrierInvoices = async (month: string): Promise<CarrierInvoice[]> => {
    const { invoices } = await post({ action: 'list', month });
    const done = new Set(loadProcessedInvoices());
    return (invoices as CarrierInvoice[])
        .filter(i => !done.has(i.invNum) && !/作廢|void/i.test(i.status))
        .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
};

export const fetchInvoiceItems = async (inv: CarrierInvoice): Promise<InvoiceItem[]> => {
    const { items } = await post({ action: 'detail', invNum: inv.invNum, date: inv.date });
    return items || [];
};

// One line per invoice for the AI batch import, e.g.
// 2027-01-01 全家便利商店 NT$89 (品項: 鮮奶茶x1, 御飯糰x2)
export const invoicesToText = (rows: { inv: CarrierInvoice; items?: InvoiceItem[] }[]) =>
    rows.map(({ inv, items }) => {
        const what = (items || []).filter(i => i.description).slice(0, 6).map(i => `${i.description}x${i.quantity}`).join(', ');
        return `${inv.date} ${inv.sellerName || inv.sellerBan} ${inv.currency === 'TWD' ? 'NT$' : inv.currency + ' '}${inv.amount}${what ? ` (品項: ${what})` : ''}`;
    }).join('\n');

export const EINVOICE_HINT = 'Each line is one Taiwan e-invoice (電子發票) from the user\'s phone barcode carrier. Output exactly one record per line, all as expense. Keep the amount exactly as given. description: a short readable name, e.g. the store brand plus the main item (全家 鮮奶茶), not the full company name. Pick the category from the seller and the items.';

export const currentMonth = (offset = 0) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
