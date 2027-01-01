// Parses the "quick add" link that an iPhone Shortcut (Wallet transaction automation) or an Android
// notification automation (MacroDroid / Tasker) opens, e.g.
//   /?source=shortcut-add&amount=120&desc=星巴克
//   /?source=shortcut-add&text=<raw notification text>
// The app only pre-fills the 記一筆 form; nothing is saved until the user taps save.
export interface QuickAddPrefill { amount?: string; description?: string; currency?: string }

const CURRENCY_HINTS: [RegExp, string][] = [
    [/US\$|USD/i, 'USD'], [/JPY|円|日圓/i, 'JPY'], [/KRW|₩|韓元/i, 'KRW'], [/NT\$|TWD|新臺幣|新台幣|元/i, 'TWD'],
];

export function parseNotificationText(text: string): QuickAddPrefill {
    const t = text.replace(/\s+/g, ' ').trim();
    // Prefer a number next to a currency word; otherwise the first number with a thousands separator or ≥ 2 digits.
    const money = t.match(/(?:NT\$|US\$|\$|TWD|USD|JPY|KRW|新[臺台]幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:元|円)/i)
        || t.match(/(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{2,}(?:\.\d+)?)/);
    const amount = money ? (money[1] || money[2] || money[0]).replace(/,/g, '') : undefined;
    const currency = CURRENCY_HINTS.find(([re]) => re.test(t))?.[1];
    // Merchant: "特店:X" / "商店:X", then "在X消費", else the text minus amounts, dates and filler words.
    const merchant = t.match(/(?:消費商店|特店|商店|商家)[:：\s]+([^\s,，。:：]{2,20})/)?.[1]
        || t.match(/在\s*([^\s,，。:：]{2,20}?)\s*(?:消費|刷卡|付款|交易)/)?.[1];
    const rest = t
        .replace(/(?:NT\$|US\$|\$|TWD|USD|JPY|KRW|新[臺台]幣)\s*[\d,]+(?:\.\d+)?|[\d,]+(?:\.\d+)?\s*(?:元|円)/gi, ' ')
        .replace(/\d{1,4}[\/\-]\d{1,2}(?:[\/\-]\d{1,2})?|\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
        .replace(/付款成功|付款金額|交易成功|消費金額|金額|如非本人.*$|[【】\[\]:：，,。]/g, ' ')
        .replace(/\s+/g, ' ').trim();
    return { amount, currency, description: (merchant || rest || t).slice(0, 30) };
}

export function readQuickAdd(params: URLSearchParams): QuickAddPrefill | null {
    if (params.get('source') !== 'shortcut-add') return null;
    const text = params.get('text');
    const parsed: QuickAddPrefill = text ? parseNotificationText(text) : {};
    const amount = params.get('amount')?.replace(/[^\d.]/g, '');
    const desc = params.get('desc') || params.get('merchant');
    const currency = params.get('currency')?.toUpperCase();
    return {
        amount: amount || parsed.amount,
        description: desc || parsed.description,
        currency: currency || parsed.currency,
    };
}
