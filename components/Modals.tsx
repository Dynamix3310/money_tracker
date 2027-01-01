
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { X, Download, Share2, Trash2, Camera, Loader2, ArrowUpRight, ArrowDownRight, Sparkles, Send, CheckCircle, Circle, Link as LinkIcon, Link2, Upload, ArrowRightLeft, Save, RefreshCw, Building2, Wallet, Landmark, Edit, Key, Settings, Repeat, AlertCircle, FileText, Image as ImageIcon, CreditCard, Copy, LogOut, Users, Split, Calculator, Wand2, PlusIcon, FileSpreadsheet, AlertTriangle, CheckSquare, Square, DollarSign, Clock, Calendar, PieChart, TrendingUp, Layers, Scale, ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Coins, History, Receipt } from 'lucide-react';
import { RecurringRule, Person, Category, AssetHolding, Platform, CreditCardLog, Transaction, ChatMessage, BankAccount, InvestmentLot, Group } from '../types';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, Timestamp, updateDoc, getDocs, query, orderBy, where, increment, getDoc, writeBatch } from 'firebase/firestore';
import { db, getCollectionPath, auth, getUserProfilePath } from '../services/firebase';
import { callGemini } from '../services/gemini';
import { StatementSource, FoundStatement, DEFAULT_SOURCES, loadSources, saveSources, loadPassword, savePassword, markProcessed, getGoogleClientId, getGmailToken, searchStatements, downloadAttachment, extractPdfContent, PdfPasswordError, getLastFound, setLastFound } from '../services/gmailStatements';
import { CarrierInvoice, InvoiceItem, loadCarrier, saveCarrier, fetchCarrierInvoices, fetchInvoiceItems, invoicesToText, markInvoicesProcessed, EINVOICE_HINT, currentMonth } from '../services/einvoice';
import { evaluateExpression, isExpression } from '../utils/calc';
import { ALLOWED_CURRENCIES, PLATFORM_CURRENCIES, getSoloIncomeCategoryNames } from '../constants';
import confetti from 'canvas-confetti';

const styles = {
    overlay: "fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] flex items-center justify-center p-4 animate-in fade-in duration-200",
    content: "bg-white w-full max-w-md rounded-2xl p-6 shadow-2xl scale-100 animate-in zoom-in-95 duration-200 max-h-[85vh] overflow-y-auto",
    input: "w-full px-4 py-3 rounded-xl border-0 ring-1 ring-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none transition-all text-slate-800 placeholder:text-slate-400",
    btnPrimary: "bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition-all font-bold active:scale-95 py-3 px-4 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed",
    btnSecondary: "bg-slate-100 text-slate-600 rounded-xl hover:bg-slate-200 transition-all font-bold active:scale-95 py-3 px-4",
    label: "block text-xs font-bold text-slate-500 mb-1.5 ml-1 uppercase tracking-wider"
};

// Helper for number formatting
const fmt = (num: number | undefined, digits = 2) => num ? Number(num).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: digits }) : '0';

// --- Modal Chrome ---
// Shared modal behaviour: ESC closes, a click on the backdrop closes, Tab cycles inside the
// dialog instead of escaping to the page behind it. Only the topmost modal reacts.
const modalStack: symbol[] = [];

const useModalChrome = (onClose?: () => void) => {
    const ref = useRef<HTMLDivElement>(null);
    const id = useRef<symbol>(Symbol('modal'));

    useEffect(() => {
        const self = id.current;
        modalStack.push(self);
        return () => {
            const at = modalStack.indexOf(self);
            if (at >= 0) modalStack.splice(at, 1);
        };
    }, []);

    useEffect(() => {
        const isTopmost = () => modalStack[modalStack.length - 1] === id.current;
        const focusable = () => {
            const node = ref.current;
            if (!node) return [] as HTMLElement[];
            const selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
            return (Array.from(node.querySelectorAll(selector)) as HTMLElement[]).filter(el => el.offsetParent !== null);
        };

        const handleKeyDown = (e: KeyboardEvent) => {
            if (!isTopmost()) return;
            if (e.key === 'Escape') { e.preventDefault(); onClose?.(); return; }
            if (e.key !== 'Tab') return;
            const items = focusable();
            if (items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];
            const active = document.activeElement as HTMLElement | null;
            if (e.shiftKey && (active === first || !ref.current?.contains(active))) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    return {
        ref,
        onMouseDown: (e: React.MouseEvent) => { if (e.target === e.currentTarget) onClose?.(); }
    };
};

// --- Submit Button ---
// Owns its own busy state so a slow save cannot be fired twice by an impatient tap.
const SubmitButton = ({ onClick, className, children, disabled }: any) => {
    const [busy, setBusy] = useState(false);
    const mounted = useRef(true);
    useEffect(() => () => { mounted.current = false; }, []);
    const handle = async () => {
        if (busy) return;
        setBusy(true);
        try { await onClick(); } finally { if (mounted.current) setBusy(false); }
    };
    return <button onClick={handle} disabled={busy || disabled} className={className}>{busy ? <Loader2 size={18} className="animate-spin" /> : children}</button>;
};

// --- Generic Confirmation Modal ---
export const ConfirmActionModal = ({ title, message, onConfirm, onCancel }: any) => {
    const chrome = useModalChrome(onCancel);
    return (
    <div className={styles.overlay} {...chrome}>
        <div className="bg-white w-full max-w-sm rounded-2xl p-6 shadow-2xl animate-in zoom-in-95">
            <h3 className="font-bold text-xl text-slate-800 mb-2">{title}</h3>
            <p className="text-slate-500 text-sm mb-6">{message}</p>
            <div className="flex gap-3">
                <button onClick={onCancel} className={styles.btnSecondary + " flex-1"}>取消</button>
                <button onClick={onConfirm} className="bg-red-500 text-white rounded-xl hover:bg-red-600 transition-all font-bold flex-1 py-3">確認執行</button>
            </div>
        </div>
    </div>
);
};
// --- Generic Manage List Modal ---
export const ManageListModal = ({ title, items, renderItem, onEdit, onDelete, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    return (
    <div className={styles.overlay} {...chrome}>
        <div className={styles.content}>
            <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-xl">{title}</h3>
                <button onClick={onClose}><X size={20} /></button>
            </div>
            <div className="space-y-3 max-h-[60vh] overflow-y-auto">
                {items.length === 0 && <div className="text-center text-slate-400 py-8">無資料</div>}
                {items.map((item: any) => (
                    <div key={item.id} className="flex justify-between items-center p-3 bg-slate-50 rounded-xl border border-slate-100">
                        <div className="flex-1 overflow-hidden">{renderItem(item)}</div>
                        <div className="flex gap-1 ml-2">
                            <button onClick={() => onEdit(item)} className="p-2 text-slate-400 hover:text-indigo-600 rounded hover:bg-white transition-colors"><Edit size={16} /></button>
                            <button onClick={() => onDelete(item.id)} className="p-2 text-slate-400 hover:text-red-600 rounded hover:bg-white transition-colors"><Trash2 size={16} /></button>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    </div>
);
};
// --- Manage Recurring Rules Modal ---
export const ManageRecurringModal = ({ rules, onClose, onAdd, onEdit, onDelete }: any) => {
    const chrome = useModalChrome(onClose);
    return (
    <div className={styles.overlay} {...chrome}>
        <div className={styles.content}>
            <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-xl">管理固定收支</h3>
                <button onClick={onClose}><X size={20} /></button>
            </div>
            <button onClick={onAdd} className="w-full py-2 mb-4 border-2 border-dashed border-indigo-200 text-indigo-600 rounded-xl font-bold text-sm flex justify-center items-center gap-2"><PlusIcon size={16} /> 新增規則</button>
            <div className="space-y-3 max-h-[60vh] overflow-y-auto">
                {rules.length === 0 && <div className="text-center text-slate-400 py-8">無固定收支規則</div>}
                {rules.map((r: any) => (
                    <div key={r.id} className="bg-slate-50 p-3 rounded-xl border border-slate-100 flex justify-between items-center">
                        <div>
                            <div className="font-bold text-slate-800 text-sm flex items-center gap-2">{r.name} <span className={`text-[10px] px-1.5 rounded ${r.active ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-200 text-slate-500'}`}>{r.active ? '啟用' : '停用'}</span></div>
                            <div className="text-xs text-slate-400">下次: {r.nextDate?.seconds ? new Date(r.nextDate.seconds * 1000).toLocaleDateString() : 'N/A'} • {r.amount.toLocaleString()} {r.currency || 'TWD'} {r.intervalMonths ? `(每${r.intervalMonths}月)` : '(每月)'}</div>
                        </div>
                        <div className="flex gap-1">
                            <button onClick={() => onEdit(r)} className="p-2 text-slate-400 hover:text-indigo-600"><Edit size={16} /></button>
                            <button onClick={() => onDelete(r.id)} className="p-2 text-slate-400 hover:text-red-600"><Trash2 size={16} /></button>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    </div>
);
};
// --- Add/Edit Recurring Rule Modal ---
export const AddRecurringModal = ({ userId, groupId, people, categories, onClose, editData }: any) => {
    const chrome = useModalChrome(onClose);
    const [name, setName] = useState(editData?.name || '');
    const [amount, setAmount] = useState(editData?.amount?.toString() || '');
    const [type, setType] = useState<'expense' | 'income'>(editData?.type || 'expense');
    const [category, setCategory] = useState(editData?.category || '');
    const [currency, setCurrency] = useState(editData?.currency || 'TWD');
    const [payerId, setPayerId] = useState(editData?.payerId || (people[0]?.id || ''));
    const [nextDate, setNextDate] = useState(editData?.nextDate?.seconds ? new Date(editData.nextDate.seconds * 1000).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
    const [active, setActive] = useState(editData ? editData.active : true);

    const currentCats = categories.filter((c: any) => c.type === type);
    useEffect(() => { if (currentCats.length > 0 && !category) setCategory(currentCats[0].name); }, [type, categories]);

    const handleSave = async () => {
        if (!name || !amount) return;
        const data = {
            name, amount: parseFloat(amount), currency, type, category, payerId,
            frequency: 'monthly', active,
            nextDate: Timestamp.fromDate(new Date(nextDate))
        };
        const col = collection(db, getCollectionPath(userId, groupId, 'recurring'));
        if (editData) await updateDoc(doc(col, editData.id), data);
        else await addDoc(col, data);
        onClose();
    };

    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <h3 className="font-bold text-xl mb-4">{editData ? '編輯固定收支' : '新增固定收支 (每月)'}</h3>
            <div className="space-y-4">
                <div className="flex bg-slate-100 p-1 rounded-xl"><button onClick={() => setType('expense')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'expense' ? 'bg-white shadow text-red-500' : 'text-slate-400'}`}>支出</button><button onClick={() => setType('income')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'income' ? 'bg-white shadow text-emerald-600' : 'text-slate-400'}`}>收入</button></div>
                <div><label className={styles.label}>名稱</label><input className={styles.input} value={name} onChange={e => setName(e.target.value)} placeholder="例如: 房租" /></div>
                <div><label className={styles.label}>金額</label><div className="flex gap-2"><select className="bg-slate-100 rounded-xl px-3 text-sm font-bold outline-none" value={currency} onChange={e => setCurrency(e.target.value)}>{ALLOWED_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}</select><input type="number" className={`${styles.input} flex-1`} value={amount} onChange={e => setAmount(e.target.value)} /></div>{currency !== 'TWD' && <div className="text-[10px] text-slate-400 mt-1 ml-1">自動記帳時依當下匯率換算成 TWD</div>}</div>
                <div className="grid grid-cols-2 gap-3">
                    <div><label className={styles.label}>分類</label><select className={styles.input} value={category} onChange={e => setCategory(e.target.value)}>{currentCats.map((c: any) => <option key={c.id} value={c.name}>{c.name}</option>)}</select></div>
                    <div><label className={styles.label}>成員</label><select className={styles.input} value={payerId} onChange={e => setPayerId(e.target.value)}>{people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
                </div>
                <div><label className={styles.label}>下次執行日期</label><input type="date" className={styles.input} value={nextDate} onChange={e => setNextDate(e.target.value)} /></div>
                <div className="flex items-center gap-2"><input type="checkbox" id="active" checked={active} onChange={e => setActive(e.target.checked)} className="w-4 h-4" /><label htmlFor="active" className="text-sm font-bold text-slate-600">啟用自動記帳</label></div>
                <div className="flex gap-3 pt-2"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>儲存</SubmitButton></div>
            </div>
        </div></div>
    )
}

// --- Settings ---
export const SettingsModal = ({ onClose, onExport, onExportCSV, onImport, currentGroupId, groups, user, categories: rawCategories, onAddCategory, onDeleteCategory, onUpdateCategory, onGroupJoin, onGroupCreate, onGroupSwitch, currentTheme, onSetTheme, successAnimationType, onSetAnimationType }: any) => {
    const chrome = useModalChrome(onClose);
    const [activeTab, setActiveTab] = useState('ledger');
    const [newCat, setNewCat] = useState('');
    const [catType, setCatType] = useState<'expense' | 'income'>('expense');
    const [newCatBudget, setNewCatBudget] = useState('');
    const [finnhubKey, setFinnhubKey] = useState(localStorage.getItem('finnhub_key') || '');
    const [geminiKey, setGeminiKey] = useState(localStorage.getItem('user_gemini_key') || '');
    const [joinId, setJoinId] = useState('');
    const [newGroupName, setNewGroupName] = useState('');
    const [editingCatId, setEditingCatId] = useState<string | null>(null);
    const [editingBudget, setEditingBudget] = useState('');

    const categories = useMemo(() => [...rawCategories].sort((a: any, b: any) => (a.order || 0) - (b.order || 0)), [rawCategories]);
    // 目前算進獨秀指數的收入分類 (使用者沒勾過任何一個時，會是關鍵字推出來的預設值)。
    const soloIncomeNames = useMemo(() => getSoloIncomeCategoryNames(rawCategories), [rawCategories]);

    // 第一次勾選時，把「目前生效的預設值」一次寫死到每個收入分類上，
    // 否則勾了新的一項會讓關鍵字預設 (薪水/獎金) 整組失效。
    const handleToggleSoloIncome = (target: Category) => {
        rawCategories.filter((c: Category) => c.type === 'income').forEach((c: Category) => {
            const next = c.id === target.id ? !soloIncomeNames.has(c.name) : soloIncomeNames.has(c.name);
            if (c.isSoloIncome !== next) onUpdateCategory(c.id, { isSoloIncome: next });
        });
    };

    const handleMove = (index: number, direction: 'up' | 'down') => {
        const newCats = [...categories];
        const targetIndex = direction === 'up' ? index - 1 : index + 1;
        if (targetIndex < 0 || targetIndex >= newCats.length) return;

        // Swap
        const temp = newCats[index];
        newCats[index] = newCats[targetIndex];
        newCats[targetIndex] = temp;

        // Update both orders
        // Use index as order
        onUpdateCategory(newCats[index].id, { order: index });
        onUpdateCategory(newCats[targetIndex].id, { order: targetIndex });

        // Optimize: Update all to ensure consistency if needed, but swapping two should be enough if list is contiguous
        // To be safe, let's just update the two swapped items with their new array indices
    };

    const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const json = JSON.parse(await file.text());
            await onImport(json);
        } catch {
            alert('讀取備份檔失敗：檔案不是有效的 JSON');
        }
    };

    const handleSaveKeys = () => {
        localStorage.setItem('finnhub_key', finnhubKey);
        localStorage.setItem('user_gemini_key', geminiKey);
        alert('API Keys 已儲存');
    };

    return (
        <div className={styles.overlay} {...chrome}>
            <div className={styles.content}>
                <div className="flex justify-between items-center mb-6">
                    <h3 className="font-bold text-xl">設定</h3>
                    <button onClick={onClose}><X size={20} /></button>
                </div>
                <div className="flex bg-slate-100 p-1 rounded-xl mb-6 overflow-x-auto">
                    <button onClick={() => setActiveTab('ledger')} className={`flex-1 py-2 px-2 text-xs font-bold rounded-lg whitespace-nowrap ${activeTab === 'ledger' ? 'bg-white shadow' : 'text-slate-400'}`}>帳本管理</button>
                    <button onClick={() => setActiveTab('category')} className={`flex-1 py-2 px-2 text-xs font-bold rounded-lg whitespace-nowrap ${activeTab === 'category' ? 'bg-white shadow' : 'text-slate-400'}`}>分類與預算</button>
                    <button onClick={() => setActiveTab('appearance')} className={`flex-1 py-2 px-2 text-xs font-bold rounded-lg whitespace-nowrap ${activeTab === 'appearance' ? 'bg-white shadow' : 'text-slate-400'}`}>外觀</button>
                    <button onClick={() => setActiveTab('keys')} className={`flex-1 py-2 px-2 text-xs font-bold rounded-lg whitespace-nowrap ${activeTab === 'keys' ? 'bg-white shadow' : 'text-slate-400'}`}>API & 資料</button>
                </div>

                {activeTab === 'ledger' && (
                    <div className="space-y-6">
                        <div className="bg-indigo-50 p-4 rounded-xl border border-indigo-100">
                            <div className="font-bold text-indigo-900 mb-3 flex items-center gap-2"><Users size={16} /> 我的帳本列表</div>
                            <div className="space-y-2 max-h-40 overflow-y-auto mb-4">
                                {groups.map((g: Group) => (
                                    <div key={g.id} onClick={() => onGroupSwitch(g.id)} className={`flex justify-between items-center p-3 rounded-xl border cursor-pointer transition-all ${g.id === currentGroupId ? 'bg-white border-indigo-500 shadow-sm ring-1 ring-indigo-500' : 'bg-white/50 border-transparent hover:bg-white'}`}>
                                        <div>
                                            <div className={`font-bold text-sm ${g.id === currentGroupId ? 'text-indigo-700' : 'text-slate-700'}`}>{g.name}</div>
                                            <div className="text-[10px] text-slate-400">{g.id === user.uid ? '個人預設' : '群組帳本'}</div>
                                        </div>
                                        {g.id === currentGroupId && <CheckCircle size={16} className="text-indigo-600" />}
                                    </div>
                                ))}
                            </div>
                            <div className="border-t border-indigo-200 pt-4 space-y-4">
                                <div>
                                    <label className={styles.label}>建立新帳本</label>
                                    <div className="flex gap-2">
                                        <input placeholder="帳本名稱" className={`${styles.input} py-2 text-sm bg-white`} value={newGroupName} onChange={e => setNewGroupName(e.target.value)} />
                                        <button onClick={() => { onGroupCreate(newGroupName); setNewGroupName(''); }} disabled={!newGroupName} className="bg-indigo-600 text-white px-4 rounded-xl font-bold text-sm whitespace-nowrap disabled:opacity-50">建立</button>
                                    </div>
                                </div>
                                <div>
                                    <label className={styles.label}>加入現有帳本</label>
                                    <div className="flex gap-2">
                                        <input placeholder="輸入邀請碼 (Group ID)" className={`${styles.input} py-2 text-sm bg-white`} value={joinId} onChange={e => setJoinId(e.target.value)} />
                                        <button onClick={() => { onGroupJoin(joinId); setJoinId(''); }} disabled={!joinId} className="bg-slate-700 text-white px-4 rounded-xl font-bold text-sm whitespace-nowrap disabled:opacity-50">加入</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200">
                            <label className={styles.label}>當前帳本邀請碼</label>
                            <div className="flex gap-2 mt-1">
                                <div className="bg-slate-100 px-3 py-2 rounded-lg text-xs font-mono flex-1 truncate select-all text-slate-600">{currentGroupId}</div>
                                <button onClick={() => navigator.clipboard.writeText(currentGroupId)} className="bg-slate-200 text-slate-600 p-2 rounded-lg hover:bg-slate-300"><Copy size={14} /></button>
                            </div>
                        </div>
                    </div>
                )}
                {activeTab === 'appearance' && (
                    <div className="space-y-4">
                        <div>
                            <label className={styles.label}>主題色系</label>
                            <div className="grid grid-cols-3 gap-3">
                                {[
                                    { id: 'indigo', name: '經典藍紫', color: '#4f46e5' },
                                    { id: 'blue', name: '海洋藍', color: '#2563eb' },
                                    { id: 'emerald', name: '翡翠綠', color: '#059669' },
                                    { id: 'rose', name: '玫瑰紅', color: '#e11d48' },
                                    { id: 'amber', name: '琥珀黃', color: '#d97706' },
                                    { id: 'violet', name: '皇室紫', color: '#7c3aed' },
                                ].map(t => (
                                    <button
                                        key={t.id}
                                        onClick={() => onSetTheme(t.id)}
                                        className={`p-3 rounded-xl border transition-all flex flex-col items-center gap-2 ${currentTheme === t.id ? 'bg-indigo-50 border-indigo-500 ring-1 ring-indigo-500' : 'bg-slate-50 border-slate-100 hover:bg-white'}`}
                                    >
                                        <div className="w-8 h-8 rounded-full shadow-lg" style={{ backgroundColor: t.color }}></div>
                                        <span className={`text-xs font-bold ${currentTheme === t.id ? 'text-indigo-900' : 'text-slate-500'}`}>{t.name}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="border-t border-slate-100 pt-4">
                            <label className={styles.label}>動畫設定</label>
                            <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-100">
                                <span className="text-sm font-bold text-slate-700">記帳成功動畫</span>
                                <select value={successAnimationType} onChange={e => onSetAnimationType(e.target.value)} className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-sm outline-none font-bold text-slate-600">
                                    <option value="none">無 (關閉)</option>
                                    <option value="confetti">彩帶灑落</option>
                                    <option value="fireworks">煙火</option>
                                    <option value="stars">星星</option>
                                    <option value="side">雙邊彩炮</option>
                                    <option value="snow">雪花飄落</option>
                                    <option value="money">發大財 (金幣鈔票)</option>
                                    <option value="hearts">滿滿愛心</option>
                                    <option value="bubbles">漂浮泡泡</option>
                                    <option value="explosion">大爆炸</option>
                                    <option value="fountain">彩帶噴泉</option>
                                    <option value="poop">吃土了 💩💸</option>
                                    <option value="clown">小丑是我 🤡💳</option>
                                    <option value="crying">錢錢飛走 😭💸</option>
                                    <option value="pig">養豬公 🐷🪙</option>
                                    <option value="ghost">窮鬼退散 👻⚔️</option>
                                    <option value="alien">外星人劫財 👽🛸</option>
                                    <option value="burger">吃貨報到 🍔🍟</option>
                                    <option value="ninja">花錢如流水 🥷💨</option>
                                    <option value="monkey">不願面對 🙈🧾</option>
                                    <option value="zombie">月光族 🧟🦴</option>
                                    <option value="random">隨機驚喜</option>
                                </select>
                            </div>
                        </div>
                    </div>
                )}
                {activeTab === 'keys' && (
                    <div className="space-y-4">
                        <div><label className={styles.label}>Gemini API Key (AI)</label><input type="password" placeholder="貼上您的 Key" className={styles.input} value={geminiKey} onChange={e => setGeminiKey(e.target.value)} /></div>
                        <div><label className={styles.label}>Finnhub API Key (股票)</label><input type="password" placeholder="貼上 Finnhub Key" className={styles.input} value={finnhubKey} onChange={e => setFinnhubKey(e.target.value)} /></div>
                        <button onClick={handleSaveKeys} className={styles.btnPrimary}>儲存金鑰</button>
                        <div className="border-t pt-4 mt-4">
                            <div className="flex gap-2 mt-2"><button onClick={onExport} className="flex-1 bg-slate-100 text-slate-600 py-2 rounded-lg font-bold text-xs flex items-center justify-center gap-1 hover:bg-slate-200"><Download size={14} /> JSON</button><button onClick={onExportCSV} className="flex-1 bg-emerald-50 text-emerald-600 py-2 rounded-lg font-bold text-xs flex items-center justify-center gap-1 hover:bg-emerald-100 border border-emerald-100"><FileSpreadsheet size={14} /> Excel</button></div>
                            <label className="w-full mt-2 bg-slate-100 text-slate-600 py-2 rounded-lg font-bold text-xs flex items-center justify-center gap-1 hover:bg-slate-200 cursor-pointer"><Upload size={14} /> 匯入備份 (JSON)<input type="file" accept="application/json,.json" className="hidden" onChange={handleImportFile} /></label>
                        </div>
                        <button onClick={() => { auth.signOut(); onClose(); }} className="w-full bg-red-50 text-red-500 py-3 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-100 transition-colors mt-4"><LogOut size={18} /> 登出帳號</button>
                    </div>
                )}
                {activeTab === 'category' && (
                    <div className="space-y-4">
                        <div className="flex flex-col gap-2 bg-slate-50 p-3 rounded-xl border border-slate-100">
                            <div className="flex gap-2 items-center"><div className="flex-1"><label className={styles.label}>分類名稱</label><input placeholder="例如: 娛樂" className={`${styles.input} py-2 text-sm`} value={newCat} onChange={e => setNewCat(e.target.value)} /></div><div className="w-24"><label className={styles.label}>類型</label><select className="border rounded-lg px-2 py-2 text-sm h-[38px] w-full bg-white" value={catType} onChange={(e: any) => setCatType(e.target.value)}><option value="expense">支出</option><option value="income">收入</option></select></div></div>
                            <div className="flex gap-2 items-end"><div className="flex-1"><label className={styles.label}>每月預算 (可選)</label><input type="number" placeholder="0 = 無限制" className={`${styles.input} py-2 text-sm`} value={newCatBudget} onChange={e => setNewCatBudget(e.target.value)} /></div><button onClick={() => { onAddCategory(newCat, catType, parseFloat(newCatBudget)); setNewCat(''); setNewCatBudget(''); }} className="bg-indigo-600 text-white px-4 py-2 h-[38px] rounded-lg font-bold text-sm mb-[1px] flex items-center gap-1"><PlusIcon size={14} /> 新增</button></div>
                        </div>
                        <div className="max-h-60 overflow-y-auto space-y-2">
                            {categories.map((c: Category, idx: number) => (
                                <div key={c.id} className="flex justify-between items-center p-2 bg-slate-50 rounded border border-slate-100">
                                    <div className="flex-1">
                                        <div className="flex items-center gap-2">
                                            <div className="flex flex-col">
                                                <button onClick={() => handleMove(idx, 'up')} disabled={idx === 0} className="text-slate-300 hover:text-indigo-600 disabled:opacity-0"><ArrowUpRight size={10} className="-rotate-45" /></button>
                                                <button onClick={() => handleMove(idx, 'down')} disabled={idx === categories.length - 1} className="text-slate-300 hover:text-indigo-600 disabled:opacity-0"><ArrowDownRight size={10} className="-rotate-45" /></button>
                                            </div>
                                            <span className="text-sm font-bold flex items-center gap-2"><div className={`w-2 h-2 rounded-full ${c.type === 'expense' ? 'bg-red-400' : 'bg-emerald-400'}`}></div>{c.name}</span>
                                        </div>
                                        <div className="pl-6 mt-1">
                                            {c.type === 'income' ? (
                                                // 收入分類沒有預算可言，改成獨秀指數的「能力收入」開關。
                                                <button onClick={() => handleToggleSoloIncome(c)} className={`text-xs flex items-center gap-1 ${soloIncomeNames.has(c.name) ? 'text-violet-600 font-bold' : 'text-slate-400'}`} title="獨秀指數 = 能力收入 ÷ 生活成本，只有靠專業與勞務賺來的收入才算能力收入">
                                                    {soloIncomeNames.has(c.name) ? <CheckSquare size={12} /> : <Square size={12} />} 計入獨秀指數
                                                </button>
                                            ) : editingCatId === c.id ? (
                                                <div className="flex gap-2 items-center">
                                                    <input type="number" className="border rounded px-2 py-1 text-xs w-24" value={editingBudget} onChange={e => setEditingBudget(e.target.value)} placeholder="預算" />
                                                    <button onClick={() => { onUpdateCategory(c.id, { budgetLimit: parseFloat(editingBudget) || 0 }); setEditingCatId(null); }} className="bg-indigo-600 text-white px-2 py-1 rounded text-xs">OK</button>
                                                </div>
                                            ) : (
                                                <div className="text-xs text-slate-400 flex items-center gap-2" onClick={() => { setEditingCatId(c.id); setEditingBudget(c.budgetLimit?.toString() || ''); }}>
                                                    預算: ${c.budgetLimit?.toLocaleString() || 0} <Edit size={10} className="text-slate-300 hover:text-indigo-600 cursor-pointer" />
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    <button onClick={() => onDeleteCategory(c.id)} className="text-slate-300 hover:text-red-500"><Trash2 size={14} /></button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

export const PortfolioRebalanceModal = ({ holdings, platforms, rates, baseCurrency, convert, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const [targets, setTargets] = useState({ stock: 60, crypto: 30, cash: 10 });
    const [aiAdvice, setAiAdvice] = useState('');
    const [loadingAi, setLoadingAi] = useState(false);
    const totalPercent = targets.stock + targets.crypto + targets.cash;

    const calcData = useMemo(() => {
        let stockTotal = 0, cryptoTotal = 0, cashTotal = 0;
        platforms.forEach((p: Platform) => { cashTotal += convert(p.balance, p.currency, baseCurrency, rates); });
        holdings.forEach((h: AssetHolding) => {
            const price = h.manualPrice ?? h.currentPrice;
            const val = convert(h.quantity * price, h.currency, baseCurrency, rates);
            if (h.type === 'crypto') cryptoTotal += val; else stockTotal += val;
        });
        const total = stockTotal + cryptoTotal + cashTotal;
        const stockPct = total ? (stockTotal / total) * 100 : 0;
        const cryptoPct = total ? (cryptoTotal / total) * 100 : 0;
        const cashPct = total ? (cashTotal / total) * 100 : 0;
        return {
            total,
            stock: { val: stockTotal, pct: stockPct, drift: stockPct - targets.stock, diff: total * ((stockPct - targets.stock) / 100) },
            crypto: { val: cryptoTotal, pct: cryptoPct, drift: cryptoPct - targets.crypto, diff: total * ((cryptoPct - targets.crypto) / 100) },
            cash: { val: cashTotal, pct: cashPct, drift: cashPct - targets.cash, diff: total * ((cashPct - targets.cash) / 100) }
        };
    }, [holdings, platforms, rates, baseCurrency, targets]);

    const handleAIAnalysis = async () => {
        setLoadingAi(true);
        try {
            const prompt = `As a financial advisor, analyze this portfolio rebalancing need. Currency: ${baseCurrency}. Total Value: ${Math.round(calcData.total)}. Stock: ${calcData.stock.pct.toFixed(1)}% (Target ${targets.stock}%), Crypto: ${calcData.crypto.pct.toFixed(1)}% (Target ${targets.crypto}%), Cash: ${calcData.cash.pct.toFixed(1)}% (Target ${targets.cash}%). Holdings: ${holdings.map((h: any) => `${h.symbol} (${h.type})`).join(', ')}. Provide a concise trade plan in Traditional Chinese.`;
            const result = await callGemini(prompt);
            setAiAdvice(result);
        } catch (e) { setAiAdvice("AI Error"); } finally { setLoadingAi(false); }
    };

    const renderRow = (label: string, data: any, target: number, setTarget: Function) => (
        <div className="mb-4">
            <div className="flex justify-between text-sm mb-1 font-bold text-slate-700"><span>{label}</span><span>{Math.round(data.val).toLocaleString()} ({data.pct.toFixed(1)}%)</span></div>
            <div className="flex items-center gap-3"><input type="range" min="0" max="100" value={target} onChange={e => setTarget(parseInt(e.target.value))} className="flex-1 h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-indigo-600" /><div className="w-16 text-right text-sm font-mono bg-slate-100 rounded px-1">Target: {target}%</div></div>
            <div className="flex justify-between items-center mt-1 text-xs"><span className="text-slate-400">偏差:</span><span className={`font-bold ${data.drift > 0 ? 'text-red-500' : 'text-emerald-600'}`}>{data.drift > 0 ? '+' : ''}{data.drift.toFixed(1)}% ({data.diff > 0 ? `賣出 $${Math.round(data.diff).toLocaleString()}` : `買入 $${Math.round(Math.abs(data.diff)).toLocaleString()}`})</span></div>
        </div>
    );

    return (
        <div className={styles.overlay} {...chrome}><div className={`${styles.content} max-w-2xl`}>
            <div className="flex justify-between items-center mb-4"><h3 className="font-bold text-xl flex items-center gap-2"><Scale className="text-indigo-600" /> 再平衡</h3><button onClick={onClose}><X size={20} /></button></div>
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 mb-6">
                <h4 className="font-bold text-sm text-slate-500 mb-4 uppercase">配置目標 (總和: <span className={totalPercent !== 100 ? 'text-red-500' : 'text-emerald-600'}>{totalPercent}%</span>)</h4>
                {renderRow('股票', calcData.stock, targets.stock, (v: number) => setTargets(p => ({ ...p, stock: v })))}
                {renderRow('加密貨幣', calcData.crypto, targets.crypto, (v: number) => setTargets(p => ({ ...p, crypto: v })))}
                {renderRow('現金', calcData.cash, targets.cash, (v: number) => setTargets(p => ({ ...p, cash: v })))}
            </div>
            {totalPercent === 100 && (<><button onClick={handleAIAnalysis} disabled={loadingAi} className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold shadow-lg flex justify-center items-center gap-2 mb-4">{loadingAi ? <Loader2 className="animate-spin" /> : <Sparkles size={18} />} AI 建議</button>{aiAdvice && <div className="bg-indigo-50 p-5 rounded-xl border border-indigo-100 text-sm text-slate-700 whitespace-pre-wrap">{aiAdvice}</div>}</>)}
        </div></div>
    );
};

// --- AddTransactionModal (With Auto-Balancing) ---
// --- Swipeable Person Picker ---
// Most ledgers only have two members, so swiping left/right (or tapping one arrow)
// switches the payer in a single gesture instead of opening a dropdown list.
export const PersonSwitcher = ({ people, value, onChange, hint }: any) => {
    const touchStartX = useRef<number | null>(null);
    const [dir, setDir] = useState<'left' | 'right'>('right');

    if (!people || people.length === 0) return null;

    const index = Math.max(0, people.findIndex((p: any) => p.id === value));
    const current = people[index];

    const move = (step: number) => {
        if (people.length < 2) return;
        setDir(step > 0 ? 'right' : 'left');
        onChange(people[(index + step + people.length) % people.length].id);
    };

    const handleTouchStart = (e: React.TouchEvent) => { touchStartX.current = e.touches[0].clientX; };
    const handleTouchEnd = (e: React.TouchEvent) => {
        if (touchStartX.current === null) return;
        const delta = e.changedTouches[0].clientX - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(delta) > 40) move(delta < 0 ? 1 : -1);
    };

    return (
        <div className="select-none" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
            <div className="flex items-center bg-white rounded-xl ring-1 ring-slate-200 overflow-hidden">
                <button type="button" onClick={() => move(-1)} disabled={people.length < 2} className="p-3 text-slate-400 hover:text-indigo-600 disabled:opacity-30 active:scale-90 transition-all"><ChevronLeft size={18} /></button>
                <div className="flex-1 min-w-0 text-center py-2">
                    <div key={current?.id} className={`font-bold text-slate-800 truncate animate-in fade-in ${dir === 'right' ? 'slide-in-from-right-2' : 'slide-in-from-left-2'}`}>{current?.name || '—'}</div>
                    {people.length > 1 && (
                        <div className="flex justify-center gap-1 mt-1.5">
                            {people.map((p: any, i: number) => <span key={p.id} className={`h-1 rounded-full transition-all ${i === index ? 'w-4 bg-indigo-500' : 'w-1 bg-slate-300'}`} />)}
                        </div>
                    )}
                </div>
                <button type="button" onClick={() => move(1)} disabled={people.length < 2} className="p-3 text-slate-400 hover:text-indigo-600 disabled:opacity-30 active:scale-90 transition-all"><ChevronRight size={18} /></button>
            </div>
            {people.length > 1 && <div className="text-[10px] text-slate-400 text-center mt-1">左右滑動切換{hint || '人選'}</div>}
        </div>
    );
};

// --- Calendar Date + Time Field ---
// Replaces <input type="datetime-local">, which mobile browsers render as a scroll wheel.
const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];
const toDateTimeLocal = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const isSameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const pad2 = (n: number) => String(n).padStart(2, '0');

export const DateTimeField = ({ value, onChange }: any) => {
    const [open, setOpen] = useState(false);
    const selected = useMemo(() => { const d = new Date(value); return isNaN(d.getTime()) ? new Date() : d; }, [value]);
    const [cursor, setCursor] = useState(() => new Date(selected.getFullYear(), selected.getMonth(), 1));

    useEffect(() => { setCursor(new Date(selected.getFullYear(), selected.getMonth(), 1)); }, [selected.getFullYear(), selected.getMonth()]);

    const cells = useMemo(() => {
        const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
        const leading = new Date(cursor.getFullYear(), cursor.getMonth(), 1).getDay();
        const list: (Date | null)[] = Array(leading).fill(null);
        for (let d = 1; d <= daysInMonth; d++) list.push(new Date(cursor.getFullYear(), cursor.getMonth(), d));
        return list;
    }, [cursor]);

    const commit = (d: Date) => onChange(toDateTimeLocal(d));
    const shiftMonth = (step: number) => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + step, 1));

    const pickDay = (day: Date) => {
        const next = new Date(day);
        next.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
        commit(next);
    };

    const pickRelativeDay = (offset: number) => {
        const next = new Date();
        next.setDate(next.getDate() + offset);
        next.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
        commit(next);
    };

    const shiftTime = (part: 'h' | 'm', step: number) => {
        const next = new Date(selected);
        if (part === 'h') next.setHours((next.getHours() + step + 24) % 24);
        else next.setMinutes((next.getMinutes() + step + 60) % 60);
        commit(next);
    };

    const setTimePart = (part: 'h' | 'm', raw: string) => {
        const num = parseInt(raw, 10);
        if (isNaN(num)) return;
        const next = new Date(selected);
        if (part === 'h') next.setHours(Math.max(0, Math.min(23, num)));
        else next.setMinutes(Math.max(0, Math.min(59, num)));
        commit(next);
    };

    const today = new Date();

    return (
        <div>
            <button type="button" onClick={() => setOpen(o => !o)} className={`${styles.input} flex items-center justify-between gap-2 text-left ${open ? 'ring-2 ring-indigo-500 bg-white' : ''}`}>
                <span className="flex items-center gap-2 font-bold text-sm text-slate-800"><Calendar size={16} className="text-indigo-500" />{`${selected.getFullYear()}/${pad2(selected.getMonth() + 1)}/${pad2(selected.getDate())} (${WEEKDAY_LABELS[selected.getDay()]})`}</span>
                <span className="flex items-center gap-1 text-sm font-bold text-slate-500"><Clock size={14} />{`${pad2(selected.getHours())}:${pad2(selected.getMinutes())}`}</span>
            </button>

            {open && (
                <div className="mt-2 bg-white rounded-xl ring-1 ring-slate-200 p-3 shadow-sm animate-in fade-in slide-in-from-bottom-4">
                    <div className="flex items-center justify-between mb-2">
                        <button type="button" onClick={() => shiftMonth(-1)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-indigo-600"><ChevronLeft size={18} /></button>
                        <div className="font-bold text-sm text-slate-700">{cursor.getFullYear()} 年 {cursor.getMonth() + 1} 月</div>
                        <button type="button" onClick={() => shiftMonth(1)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-indigo-600"><ChevronRight size={18} /></button>
                    </div>

                    <div className="grid grid-cols-7 gap-1 mb-1">
                        {WEEKDAY_LABELS.map((w, i) => <div key={w} className={`text-center text-[10px] font-bold py-1 ${i === 0 || i === 6 ? 'text-rose-400' : 'text-slate-400'}`}>{w}</div>)}
                    </div>

                    <div className="grid grid-cols-7 gap-1">
                        {cells.map((day, i) => {
                            if (!day) return <div key={`blank-${i}`} />;
                            const active = isSameDay(day, selected);
                            const isToday = isSameDay(day, today);
                            return (
                                <button key={day.toISOString()} type="button" onClick={() => pickDay(day)}
                                    className={`aspect-square rounded-lg text-sm font-bold transition-all active:scale-90 ${active ? 'bg-indigo-600 text-white shadow' : isToday ? 'bg-indigo-50 text-indigo-600' : 'text-slate-600 hover:bg-slate-100'}`}>
                                    {day.getDate()}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex gap-2 mt-3">
                        <button type="button" onClick={() => pickRelativeDay(0)} className="flex-1 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold hover:bg-slate-200">今天</button>
                        <button type="button" onClick={() => pickRelativeDay(-1)} className="flex-1 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold hover:bg-slate-200">昨天</button>
                        <button type="button" onClick={() => pickRelativeDay(-2)} className="flex-1 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold hover:bg-slate-200">前天</button>
                    </div>

                    <div className="flex items-center justify-center gap-3 mt-3 pt-3 border-t border-slate-100">
                        <Clock size={14} className="text-slate-400" />
                        {(['h', 'm'] as const).map((part, idx) => (
                            <React.Fragment key={part}>
                                {idx === 1 && <span className="font-bold text-slate-400">:</span>}
                                <div className="flex flex-col items-center">
                                    <button type="button" onClick={() => shiftTime(part, 1)} className="text-slate-300 hover:text-indigo-600 leading-none">▲</button>
                                    <input type="number" inputMode="numeric" value={part === 'h' ? pad2(selected.getHours()) : pad2(selected.getMinutes())} onChange={e => setTimePart(part, e.target.value)}
                                        className="w-12 text-center text-lg font-bold bg-slate-50 rounded-lg py-1 outline-none focus:ring-2 focus:ring-indigo-500" />
                                    <button type="button" onClick={() => shiftTime(part, -1)} className="text-slate-300 hover:text-indigo-600 leading-none">▼</button>
                                </div>
                            </React.Fragment>
                        ))}
                        <button type="button" onClick={() => commit(new Date())} className="ml-2 px-3 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold hover:bg-slate-200">現在</button>
                        <button type="button" onClick={() => setOpen(false)} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">完成</button>
                    </div>
                </div>
            )}
        </div>
    );
};

export const AddTransactionModal = ({ userId, groupId, people, categories, onClose, editData, prefill, rates, convert, accounts, successAnimationType }: any) => {
    const chrome = useModalChrome(onClose);
    const [type, setType] = useState<'expense' | 'income'>(editData?.type || 'expense');
    const [amount, setAmount] = useState(editData?.sourceAmount?.toString() || editData?.totalAmount?.toString() || (!editData && prefill?.amount) || '');
    const [currency, setCurrency] = useState(editData?.sourceCurrency || editData?.currency || (!editData && prefill?.currency) || 'TWD');
    const [description, setDescription] = useState(editData?.description || (!editData && prefill?.description) || '');
    const [category, setCategory] = useState(editData?.category || '');
    const [date, setDate] = useState(editData?.date?.seconds ? toDateTimeLocal(new Date(editData.date.seconds * 1000)) : toDateTimeLocal(new Date()));
    const [payerMode, setPayerMode] = useState<'single' | 'multi'>('single');
    const [splitMode, setSplitMode] = useState<'equal' | 'custom' | 'single'>('single');
    const [isRecurring, setIsRecurring] = useState(false);
    const [mainPayerId, setMainPayerId] = useState(editData ? Object.keys(editData.payers)[0] : (people.find((p: any) => p.isMe || p.uid === auth.currentUser?.uid)?.id || people[0]?.id || ''));
    const [singleSplitPayerId, setSingleSplitPayerId] = useState(editData ? Object.keys(editData.splitDetails).find(k => editData.splitDetails[k] > 0) || '' : ''); // Who pays 100% in single split mode
    const [multiPayers, setMultiPayers] = useState<Record<string, string>>(editData && Object.keys(editData.payers).length > 1 ? Object.fromEntries(Object.entries(editData.payers).map(([k, v]: any) => [k, v.toString()])) : {});
    const [customSplits, setCustomSplits] = useState<Record<string, string>>(editData && editData.splitDetails ? Object.fromEntries(Object.entries(editData.splitDetails).map(([k, v]: any) => [k, v.toString()])) : {});
    const [loadingAI, setLoadingAI] = useState(false);
    const [isFromBank, setIsFromBank] = useState(!!editData?.linkedBankAccountId);
    const [selectedAccountId, setSelectedAccountId] = useState(editData?.linkedBankAccountId || (accounts?.length ? accounts[0].id : ''));

    useEffect(() => { if (editData) { if (Object.keys(editData.payers).length > 1) setPayerMode('multi'); const values: number[] = Object.values(editData.splitDetails); if (values.length > 0 && (Math.max(...values) - Math.min(...values) > 1)) setSplitMode('custom'); } }, []);
    const currentCats = useMemo(() => categories.filter((c: any) => c.type === type).sort((a: any, b: any) => (a.order || 0) - (b.order || 0)), [categories, type]);
    useEffect(() => { if (currentCats.length > 0 && !category) setCategory(currentCats[0].name); }, [type, categories]);

    // Amount accepts arithmetic ("120+35*2"), so the value comes from the evaluator.
    const expressionValue = useMemo(() => evaluateExpression(amount), [amount]);
    const showCalc = useMemo(() => isExpression(amount) && amount.trim() !== '', [amount]);
    const rawAmount = expressionValue ?? 0;
    const appendToAmount = (op: string) => setAmount((prev: string) => prev + op);
    const commitExpression = () => { if (showCalc && expressionValue !== null) setAmount(String(expressionValue)); };
    const convertedAmount = useMemo(() => (currency === 'TWD' || !rates) ? rawAmount : convert(rawAmount, currency, 'TWD', rates), [rawAmount, currency, rates, convert]);
    const finalAmt = convertedAmount;
    const payerSum = payerMode === 'single' ? finalAmt : Object.values(multiPayers).reduce((acc: number, val: any) => acc + (parseFloat(val as string) || 0), 0);
    const splitSum = splitMode === 'equal' ? finalAmt : Object.values(customSplits).reduce((acc: number, val: any) => acc + (parseFloat(val as string) || 0), 0);
    const fillRemainder = (id: string, currentMap: Record<string, string>, setMap: Function) => { if (finalAmt <= 0) return; const otherSum = Object.entries(currentMap).filter(([k, v]) => k !== id).reduce((acc: number, [k, v]) => acc + (parseFloat(v as string) || 0), 0); const remainder = Math.max(0, finalAmt - otherSum); setMap({ ...currentMap, [id]: Number.isInteger(remainder) ? remainder.toString() : remainder.toFixed(2) }); };

    // Auto-balance for 2 people
    const handlePayerChange = (id: string, val: string) => {
        const newMap = { ...multiPayers, [id]: val };
        if (people.length === 2 && finalAmt > 0) {
            const other = people.find((p: any) => p.id !== id);
            if (other) {
                const valNum = parseFloat(val) || 0;
                const remainder = Math.max(0, finalAmt - valNum);
                newMap[other.id] = Number.isInteger(remainder) ? remainder.toString() : remainder.toFixed(2);
            }
        }
        setMultiPayers(newMap);
    };

    const handleSplitChange = (id: string, val: string) => {
        const newMap = { ...customSplits, [id]: val };
        if (people.length === 2 && finalAmt > 0) {
            const other = people.find((p: any) => p.id !== id);
            if (other) {
                const valNum = parseFloat(val) || 0;
                const remainder = Math.max(0, finalAmt - valNum);
                newMap[other.id] = Number.isInteger(remainder) ? remainder.toString() : remainder.toFixed(2);
            }
        }
        setCustomSplits(newMap);
    };

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => { const file = e.target.files?.[0]; if (!file) return; setLoadingAI(true); const reader = new FileReader(); reader.onloadend = async () => { try { const prompt = `Analyze receipt. Extract totalAmount, currency, date, description, category. Return JSON.`; const resultText = await callGemini(prompt, reader.result as string); const json = JSON.parse(resultText.replace(/```json/g, '').replace(/```/g, '')); if (json.totalAmount) setAmount(String(json.totalAmount)); if (json.currency) setCurrency(json.currency); if (json.description) setDescription(json.description); if (json.category) setCategory(json.category); if (json.date) setDate(json.date); } catch (err) { alert("AI Error"); } finally { setLoadingAI(false); } }; reader.readAsDataURL(file); };
    const handleSave = async () => {
        if (!amount || !description) return;
        if (expressionValue === null) { alert('金額算式無法計算，請檢查輸入'); return; }
        if (type === 'expense' && (Math.abs(payerSum - finalAmt) > 1 || Math.abs(splitSum - finalAmt) > 1 && splitMode !== 'single')) { alert('金額不符'); return; }

        let payers: any = {};
        let splits: any = {};

        if (type === 'income') {
            // Income Logic: Assigned to specific person (Earner)
            // Use mainPayerId as the "Earner"
            payers[mainPayerId] = finalAmt;
            splits[mainPayerId] = finalAmt; // Also assign split to them so it balances
        } else {
            // Expense Logic
            if (payerMode === 'single') payers[mainPayerId] = finalAmt;
            else Object.entries(multiPayers).forEach(([pid, val]) => { if (parseFloat(val as string) > 0) payers[pid] = parseFloat(val as string); });

            if (splitMode === 'equal') {
                const splitAmt = finalAmt / (people.length || 1);
                people.forEach((p: any) => splits[p.id] = splitAmt);
            } else if (splitMode === 'single') {
                const target = singleSplitPayerId || people[0]?.id;
                splits[target] = finalAmt;
            } else {
                Object.entries(customSplits).forEach(([pid, val]) => { if (parseFloat(val as string) > 0) splits[pid] = parseFloat(val as string); });
            }
        }

        const data: any = { totalAmount: finalAmt, description, category, type, payers, splitDetails: splits, date: Timestamp.fromDate(new Date(date)), currency: 'TWD', sourceAmount: rawAmount, sourceCurrency: currency, exchangeRate: (currency === 'TWD' || !rawAmount) ? 1 : (finalAmt / rawAmount), linkedBankAccountId: (isFromBank && selectedAccountId) ? selectedAccountId : null };
        const col = collection(db, getCollectionPath(userId, groupId, 'transactions'));
        let transId = editData?.id;
        if (editData) {
            await updateDoc(doc(col, editData.id), data);
        } else {
            const newDoc = await addDoc(col, data);
            transId = newDoc.id;
        }

        if (isFromBank && selectedAccountId) {
            const bankLogsCol = collection(db, getCollectionPath(userId, null, 'bankLogs'));
            const bankAmount = rawAmount;
            const bankLogData = {
                accountId: selectedAccountId,
                type: type === 'expense' ? 'out' : 'in',
                amount: bankAmount,
                date: Timestamp.fromDate(new Date(date)),
                description: description
            };

            if (editData?.linkedBankTransactionId) {
                await updateDoc(doc(bankLogsCol, editData.linkedBankTransactionId), bankLogData);
            } else {
                const newBankLog = await addDoc(bankLogsCol, bankLogData);
                await updateDoc(doc(col, transId), { linkedBankTransactionId: newBankLog.id });
            }
        } else if (!isFromBank && editData?.linkedBankTransactionId) {
            await deleteDoc(doc(db, getCollectionPath(userId, null, 'bankLogs'), editData.linkedBankTransactionId));
            await updateDoc(doc(col, transId), { linkedBankTransactionId: null });
        }

        if (isRecurring && !editData) {
            const nm = new Date(date); nm.setMonth(nm.getMonth() + 1);
            await addDoc(collection(db, getCollectionPath(userId, groupId, 'recurring')), { name: description, amount: finalAmt, type, category, payerId: mainPayerId, payers, splitDetails: splits, frequency: 'monthly', active: true, nextDate: Timestamp.fromDate(nm) });
        }

        if (!editData && successAnimationType !== 'none') {
            const types = ['confetti', 'fireworks', 'stars', 'side', 'snow', 'money', 'hearts', 'bubbles', 'explosion', 'fountain', 'poop', 'clown', 'crying', 'pig', 'ghost', 'alien', 'burger', 'ninja', 'monkey', 'zombie'];
            const selectedType = successAnimationType === 'random' ? types[Math.floor(Math.random() * types.length)] : successAnimationType;
            const randomInRange = (min: number, max: number) => Math.random() * (max - min) + min;

            if (selectedType === 'confetti') {
                confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 }, zIndex: 100 });
            } else if (selectedType === 'fireworks') {
                const duration = 1.5 * 1000;
                const animationEnd = Date.now() + duration;
                const defaults = { startVelocity: 30, spread: 360, ticks: 60, zIndex: 100 };
                const interval: any = setInterval(function() {
                    const timeLeft = animationEnd - Date.now();
                    if (timeLeft <= 0) return clearInterval(interval);
                    const particleCount = 50 * (timeLeft / duration);
                    confetti({ ...defaults, particleCount, origin: { x: randomInRange(0.1, 0.3), y: Math.random() - 0.2 } });
                    confetti({ ...defaults, particleCount, origin: { x: randomInRange(0.7, 0.9), y: Math.random() - 0.2 } });
                }, 250);
            } else if (selectedType === 'stars') {
                const defaults = { spread: 360, ticks: 50, gravity: 0, decay: 0.94, startVelocity: 30, shapes: ['star' as any], colors: ['FFE400', 'FFBD00', 'E89400', 'FFCA6C', 'FDFFB8'], zIndex: 100 };
                const shoot = () => {
                    confetti({ ...defaults, particleCount: 40, scalar: 1.2, shapes: ['star' as any] });
                    confetti({ ...defaults, particleCount: 10, scalar: 0.75, shapes: ['circle' as any] });
                };
                setTimeout(shoot, 0); setTimeout(shoot, 100); setTimeout(shoot, 200);
            } else if (selectedType === 'side') {
                const end = Date.now() + (1.5 * 1000);
                const frame = () => {
                    confetti({ particleCount: 5, angle: 60, spread: 55, origin: { x: 0 }, zIndex: 100 });
                    confetti({ particleCount: 5, angle: 120, spread: 55, origin: { x: 1 }, zIndex: 100 });
                    if (Date.now() < end) requestAnimationFrame(frame);
                };
                frame();
            } else if (selectedType === 'snow') {
                const duration = 3 * 1000;
                const animationEnd = Date.now() + duration;
                let skew = 1;
                const frame = () => {
                    const timeLeft = animationEnd - Date.now();
                    const ticks = Math.max(200, 500 * (timeLeft / duration));
                    skew = Math.max(0.8, skew - 0.001);
                    confetti({
                        particleCount: 1, startVelocity: 0, ticks: ticks,
                        origin: { x: Math.random(), y: (Math.random() * skew) - 0.2 },
                        colors: ['#ffffff', '#e2e8f0', '#cbd5e1'], shapes: ['circle'],
                        gravity: randomInRange(0.4, 0.6), scalar: randomInRange(0.4, 1),
                        drift: randomInRange(-0.4, 0.4), zIndex: 100
                    });
                    if (timeLeft > 0) requestAnimationFrame(frame);
                };
                frame();
            } else if (selectedType === 'money') {
                const c = confetti as any;
                const dollar = c.shapeFromText ? c.shapeFromText({ text: '💵', scalar: 2 }) : 'circle';
                const coin = c.shapeFromText ? c.shapeFromText({ text: '🪙', scalar: 2 }) : 'circle';
                const bag = c.shapeFromText ? c.shapeFromText({ text: '💰', scalar: 2 }) : 'circle';
                confetti({ particleCount: 50, spread: 100, origin: { y: 0.6 }, shapes: [dollar, coin, bag], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'hearts') {
                const heart = (confetti as any).shapeFromText ? (confetti as any).shapeFromText({ text: '❤️', scalar: 2 }) : 'circle';
                confetti({ particleCount: 60, spread: 90, origin: { y: 0.6 }, shapes: [heart], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'bubbles') {
                const duration = 2 * 1000;
                const animationEnd = Date.now() + duration;
                const interval: any = setInterval(function() {
                    const timeLeft = animationEnd - Date.now();
                    if (timeLeft <= 0) return clearInterval(interval);
                    confetti({
                        particleCount: 4, startVelocity: randomInRange(10, 20), angle: randomInRange(80, 100), spread: 20,
                        origin: { x: randomInRange(0.1, 0.9), y: 1 }, colors: ['#bae6fd', '#7dd3fc', '#38bdf8', '#e0f2fe'],
                        shapes: ['circle'], gravity: -0.15, scalar: randomInRange(0.5, 1.5), zIndex: 100
                    });
                }, 100);
            } else if (selectedType === 'explosion') {
                confetti({ particleCount: 250, spread: 180, startVelocity: 60, origin: { y: 0.5 }, zIndex: 100 });
            } else if (selectedType === 'fountain') {
                const end = Date.now() + (2 * 1000);
                const frame = () => {
                    confetti({ particleCount: 6, angle: 90, spread: 25, origin: { x: 0.5, y: 1 }, startVelocity: 55, zIndex: 100 });
                    if (Date.now() < end) requestAnimationFrame(frame);
                };
                frame();
            } else if (selectedType === 'poop') {
                const c = confetti as any;
                const poop = c.shapeFromText ? c.shapeFromText({ text: '💩', scalar: 3 }) : 'circle';
                const moneyWing = c.shapeFromText ? c.shapeFromText({ text: '💸', scalar: 2 }) : 'circle';
                confetti({ particleCount: 40, spread: 120, origin: { y: 0.6 }, shapes: [poop, moneyWing], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'clown') {
                const c = confetti as any;
                const clown = c.shapeFromText ? c.shapeFromText({ text: '🤡', scalar: 3 }) : 'circle';
                const card = c.shapeFromText ? c.shapeFromText({ text: '💳', scalar: 2 }) : 'circle';
                confetti({ particleCount: 40, spread: 100, origin: { y: 0.6 }, shapes: [clown, card], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'crying') {
                const c = confetti as any;
                const cry = c.shapeFromText ? c.shapeFromText({ text: '😭', scalar: 3 }) : 'circle';
                const moneyWing = c.shapeFromText ? c.shapeFromText({ text: '💸', scalar: 2 }) : 'circle';
                confetti({ particleCount: 50, spread: 100, gravity: 0.8, origin: { y: 0.6 }, shapes: [cry, moneyWing], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'pig') {
                const c = confetti as any;
                const pig = c.shapeFromText ? c.shapeFromText({ text: '🐷', scalar: 3 }) : 'circle';
                const coin = c.shapeFromText ? c.shapeFromText({ text: '🪙', scalar: 2 }) : 'circle';
                confetti({ particleCount: 50, spread: 90, startVelocity: 40, origin: { y: 0.6 }, shapes: [pig, coin], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'ghost') {
                const c = confetti as any;
                const ghost = c.shapeFromText ? c.shapeFromText({ text: '👻', scalar: 3 }) : 'circle';
                const cross = c.shapeFromText ? c.shapeFromText({ text: '❌', scalar: 2 }) : 'circle';
                confetti({ particleCount: 40, spread: 120, origin: { y: 0.6 }, shapes: [ghost, cross], scalar: 2, zIndex: 100, drift: 1 });
            } else if (selectedType === 'alien') {
                const c = confetti as any;
                const alien = c.shapeFromText ? c.shapeFromText({ text: '👽', scalar: 3 }) : 'circle';
                const ufo = c.shapeFromText ? c.shapeFromText({ text: '🛸', scalar: 3 }) : 'circle';
                confetti({ particleCount: 40, spread: 100, origin: { y: 0.6 }, shapes: [alien, ufo], scalar: 2, zIndex: 100, gravity: -0.2 });
            } else if (selectedType === 'burger') {
                const c = confetti as any;
                const burger = c.shapeFromText ? c.shapeFromText({ text: '🍔', scalar: 3 }) : 'circle';
                const fries = c.shapeFromText ? c.shapeFromText({ text: '🍟', scalar: 2 }) : 'circle';
                const pizza = c.shapeFromText ? c.shapeFromText({ text: '🍕', scalar: 2 }) : 'circle';
                confetti({ particleCount: 60, spread: 100, origin: { y: 0.6 }, shapes: [burger, fries, pizza], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'ninja') {
                const c = confetti as any;
                const ninja = c.shapeFromText ? c.shapeFromText({ text: '🥷', scalar: 3 }) : 'circle';
                const smoke = c.shapeFromText ? c.shapeFromText({ text: '💨', scalar: 2 }) : 'circle';
                confetti({ particleCount: 50, spread: 150, startVelocity: 50, origin: { y: 0.6 }, shapes: [ninja, smoke], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'monkey') {
                const c = confetti as any;
                const monkey = c.shapeFromText ? c.shapeFromText({ text: '🙈', scalar: 3 }) : 'circle';
                const receipt = c.shapeFromText ? c.shapeFromText({ text: '🧾', scalar: 2 }) : 'circle';
                confetti({ particleCount: 40, spread: 90, origin: { y: 0.6 }, shapes: [monkey, receipt], scalar: 2, zIndex: 100 });
            } else if (selectedType === 'zombie') {
                const c = confetti as any;
                const zombie = c.shapeFromText ? c.shapeFromText({ text: '🧟', scalar: 3 }) : 'circle';
                const bone = c.shapeFromText ? c.shapeFromText({ text: '🦴', scalar: 2 }) : 'circle';
                confetti({ particleCount: 40, spread: 80, origin: { y: 0.6 }, shapes: [zombie, bone], scalar: 2, zIndex: 100, startVelocity: 20 });
            }
        }
        onClose();
    };

    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <div className="flex justify-between items-center mb-6"><h3 className="font-bold text-xl">{editData ? '編輯' : '記一筆'}</h3>{!editData && <label className="cursor-pointer bg-indigo-50 text-indigo-600 px-3 py-1 rounded text-xs font-bold flex items-center gap-1">{loadingAI ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />} AI <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={loadingAI} /></label>}</div>
            <div className="space-y-4">
                <div className="flex bg-slate-100 p-1 rounded-xl"><button onClick={() => setType('expense')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'expense' ? 'bg-white shadow text-red-500' : 'text-slate-400'}`}>支出</button><button onClick={() => setType('income')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'income' ? 'bg-white shadow text-emerald-600' : 'text-slate-400'}`}>收入</button></div>
                <div>
                    <label className={styles.label}>金額</label>
                    <div className="flex gap-2 items-center">
                        <select className="bg-slate-100 rounded-lg p-2 text-sm font-bold outline-none" value={currency} onChange={e => setCurrency(e.target.value)}>{ALLOWED_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}</select>
                        <input type="text" inputMode="decimal" placeholder="0" className="text-3xl font-bold w-full text-right border-b pb-2 outline-none bg-transparent" value={amount} onChange={e => setAmount(e.target.value)} onBlur={commitExpression} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitExpression(); } }} />
                    </div>
                    <div className="flex gap-1.5 mt-2">
                        {['+', '-', '*', '/'].map(op => (
                            <button key={op} type="button" onClick={() => appendToAmount(op)} className="flex-1 py-1.5 rounded-lg bg-slate-100 text-slate-600 font-bold text-sm hover:bg-slate-200 active:scale-95 transition-all">{op === '*' ? '×' : op === '/' ? '÷' : op}</button>
                        ))}
                        <button type="button" onClick={() => setAmount((prev: string) => prev.slice(0, -1))} className="flex-1 py-1.5 rounded-lg bg-slate-100 text-slate-500 font-bold text-sm hover:bg-slate-200 active:scale-95 transition-all">⌫</button>
                        <button type="button" onClick={() => setAmount('')} className="flex-1 py-1.5 rounded-lg bg-slate-100 text-slate-500 font-bold text-sm hover:bg-slate-200 active:scale-95 transition-all">C</button>
                    </div>
                    {showCalc && (
                        <div className="text-right text-xs mt-1.5 font-bold flex items-center justify-end gap-1">
                            <Calculator size={12} className={expressionValue === null ? 'text-slate-400' : 'text-indigo-500'} />
                            {expressionValue === null
                                ? <span className="text-slate-400">算式尚未完成</span>
                                : <button type="button" onClick={commitExpression} className="text-indigo-600">= {expressionValue.toLocaleString()}</button>}
                        </div>
                    )}
                    {currency !== 'TWD' && rawAmount > 0 && <div className="text-right text-xs text-slate-400 mt-1 font-bold">≈ NT$ {Math.round(convertedAmount).toLocaleString()}</div>}
                </div>
                {type === 'expense' && (<div className="bg-slate-50 p-3 rounded-xl border border-slate-100"><div className="flex justify-between items-center mb-2"><label className={styles.label}>付款人</label>{people.length > 1 && (<div className="flex bg-white border rounded-lg p-0.5"><button onClick={() => setPayerMode('single')} className={`px-2 py-0.5 text-[10px] rounded-md ${payerMode === 'single' ? 'bg-indigo-50 text-indigo-600 font-bold' : 'text-slate-400'}`}>單人</button><button onClick={() => setPayerMode('multi')} className={`px-2 py-0.5 text-[10px] rounded-md ${payerMode === 'multi' ? 'bg-indigo-50 text-indigo-600 font-bold' : 'text-slate-400'}`}>多人</button></div>)}</div>{payerMode === 'single' ? (<PersonSwitcher people={people} value={mainPayerId} onChange={setMainPayerId} hint="付款人" />) : (<div className="space-y-2">{people.map((p: any) => (<div key={p.id} className="flex items-center gap-2"><span className="text-sm w-16 truncate">{p.name}</span><input type="number" placeholder="0" className="flex-1 p-2 rounded border text-sm" value={multiPayers[p.id] || ''} onChange={e => handlePayerChange(p.id, e.target.value)} />{people.length > 2 && (<button onClick={() => fillRemainder(p.id, multiPayers, setMultiPayers)} className="p-2 text-indigo-600 bg-indigo-50 rounded hover:bg-indigo-100"><Wand2 size={14} /></button>)}</div>))}</div>)}</div>)}
                {type === 'income' && (<div className="bg-slate-50 p-3 rounded-xl border border-slate-100"><label className={styles.label}>收入歸屬 (誰賺的?)</label><PersonSwitcher people={people} value={mainPayerId} onChange={setMainPayerId} hint="歸屬人" /></div>)}
                {type === 'expense' && people.length > 1 && (<div className="bg-slate-50 p-3 rounded-xl border border-slate-100"><div className="flex justify-between items-center mb-2"><label className={styles.label}>分帳</label><div className="flex bg-white border rounded-lg p-0.5"><button onClick={() => setSplitMode('single')} className={`px-2 py-0.5 text-[10px] rounded-md ${splitMode === 'single' ? 'bg-indigo-50 text-indigo-600 font-bold' : 'text-slate-400'}`}>單人</button><button onClick={() => setSplitMode('custom')} className={`px-2 py-0.5 text-[10px] rounded-md ${splitMode === 'custom' ? 'bg-indigo-50 text-indigo-600 font-bold' : 'text-slate-400'}`}>自訂</button><button onClick={() => setSplitMode('equal')} className={`px-2 py-0.5 text-[10px] rounded-md ${splitMode === 'equal' ? 'bg-indigo-50 text-indigo-600 font-bold' : 'text-slate-400'}`}>平分</button></div></div>{splitMode === 'equal' ? (<div className="text-center text-xs text-slate-500 py-2">每人約 <span className="font-bold text-indigo-600">${(finalAmt / people.length).toFixed(1)}</span></div>) : splitMode === 'single' ? (<PersonSwitcher people={people} value={singleSplitPayerId || people[0]?.id} onChange={setSingleSplitPayerId} hint="分帳人" />) : (<div className="space-y-2">{people.map((p: any) => (<div key={p.id} className="flex items-center gap-2"><span className="text-sm w-16 truncate">{p.name}</span><input type="number" placeholder="0" className="flex-1 p-2 rounded border text-sm" value={customSplits[p.id] || ''} onChange={e => handleSplitChange(p.id, e.target.value)} />{people.length > 2 && (<button onClick={() => fillRemainder(p.id, customSplits, setCustomSplits)} className="p-2 text-indigo-600 bg-indigo-50 rounded hover:bg-indigo-100"><Wand2 size={14} /></button>)}</div>))}</div>)}</div>)}
                <div><label className={styles.label}>說明</label><input className={styles.input} value={description} onChange={e => setDescription(e.target.value)} /></div>
                <div><label className={styles.label}>日期與時間</label><DateTimeField value={date} onChange={setDate} /></div>
                <div><label className={styles.label}>分類</label><select className={styles.input} value={category} onChange={e => setCategory(e.target.value)}>{currentCats.map((c: any) => <option key={c.id} value={c.name}>{c.name}</option>)}</select></div>
                {accounts && accounts.length > 0 && (
                    <div className="flex items-center gap-2 bg-slate-50 p-3 rounded-xl border border-slate-100">
                        <input type="checkbox" id="isFromBank" checked={isFromBank} onChange={e => setIsFromBank(e.target.checked)} className="w-5 h-5 text-indigo-600 rounded" />
                        <label htmlFor="isFromBank" className="text-sm font-bold text-slate-700">同步至銀行帳戶 ({type === 'expense' ? '扣款' : '入帳'})</label>
                        {isFromBank && (
                            <select className={`${styles.input} ml-auto w-auto py-1.5 min-w-[120px] text-sm font-bold bg-white shadow-sm ring-1 ring-slate-200`} value={selectedAccountId} onChange={e => setSelectedAccountId(e.target.value)}>
                                {accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
                            </select>
                        )}
                    </div>
                )}
                {!editData && (<div className="flex items-center gap-2 bg-indigo-50 p-3 rounded-xl border border-indigo-100"><input type="checkbox" id="recurring" checked={isRecurring} onChange={e => setIsRecurring(e.target.checked)} className="w-5 h-5 text-indigo-600 rounded" /><label htmlFor="recurring" className="text-sm font-bold text-indigo-700 flex items-center gap-2"><Repeat size={16} /> 固定收支</label></div>)}
                <div className="flex gap-3 pt-2"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>儲存</SubmitButton></div>
            </div>
        </div></div>
    )
}

export const AddPlatformModal = ({ userId, onClose, editData }: any) => {
    const chrome = useModalChrome(onClose);
    const [name, setName] = useState(editData?.name || '');
    const [currency, setCurrency] = useState(editData?.currency || 'USD');
    const [type, setType] = useState(editData?.type || 'stock');
    const [balance, setBalance] = useState(editData?.balance?.toString() || '0');
    const handleSave = async () => {
        if (!name) return;
        const col = collection(db, getCollectionPath(userId, null, 'platforms'));
        const data = { name, currency, type, balance: parseFloat(balance) || 0 };
        if (editData) await updateDoc(doc(col, editData.id), data); else await addDoc(col, data);
        onClose();
    };
    return (<div className={styles.overlay} {...chrome}><div className={styles.content}><h3 className="font-bold text-xl mb-4">{editData ? '編輯平台' : '新增平台'}</h3><div className="space-y-4"><div><label className={styles.label}>名稱</label><input className={styles.input} value={name} onChange={e => setName(e.target.value)} /></div><div className="grid grid-cols-2 gap-3"><div><label className={styles.label}>類型</label><select className={styles.input} value={type} onChange={e => setType(e.target.value)}><option value="stock">證券</option><option value="crypto">加密</option></select></div><div><label className={styles.label}>幣別</label><select className={styles.input} value={currency} onChange={e => setCurrency(e.target.value)}>{PLATFORM_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}</select></div></div><div><label className={styles.label}>現金餘額</label><input type="number" className={styles.input} value={balance} onChange={e => setBalance(e.target.value)} /></div><div className="flex gap-3 pt-2"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>儲存</SubmitButton></div></div></div></div>);
};

export const ManagePlatformCashModal = ({ platform, userId, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const [amount, setAmount] = useState('');
    const [type, setType] = useState<'deposit' | 'withdraw'>('deposit');
    const handleSave = async () => {
        const value = parseFloat(amount);
        if (!value) return;
        // increment() keeps the balance correct even when another device writes at the same time.
        const delta = type === 'deposit' ? value : -value;
        await updateDoc(doc(db, getCollectionPath(userId, null, 'platforms'), platform.id), { balance: increment(delta) });
        onClose();
    };
    return (<div className={styles.overlay} {...chrome}><div className={styles.content}><h3 className="font-bold text-xl mb-4">{platform.name} 現金管理</h3><div className="flex bg-slate-100 p-1 rounded-xl mb-4"><button onClick={() => setType('deposit')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'deposit' ? 'bg-white shadow text-emerald-600' : 'text-slate-400'}`}>入金</button><button onClick={() => setType('withdraw')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'withdraw' ? 'bg-white shadow text-red-500' : 'text-slate-400'}`}>出金</button></div><div className="mb-4"><label className={styles.label}>金額</label><input type="number" className={styles.input} value={amount} onChange={e => setAmount(e.target.value)} autoFocus /></div><div className="flex gap-3"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>確認</SubmitButton></div></div></div>);
};

// --- Add Asset Modal (Enhanced with Lots) ---
export const AddAssetModal = ({ userId, platforms, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const [symbol, setSymbol] = useState('');
    const [quantity, setQuantity] = useState('');
    const [cost, setCost] = useState('');
    const [platformId, setPlatformId] = useState(platforms[0]?.id || '');
    const [type, setType] = useState<'stock' | 'crypto'>('stock');
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [deductCash, setDeductCash] = useState(true);

    const handleSave = async () => {
        if (!symbol || !quantity || !cost || !platformId) return;
        const qtyNum = parseFloat(quantity);
        const costNum = parseFloat(cost);
        const totalCost = qtyNum * costNum;
        const platform = platforms.find((p: any) => p.id === platformId);
        if (!platform) return;

        const holdingsRef = collection(db, getCollectionPath(userId, null, 'holdings'));

        // Check if holding exists
        const q = query(holdingsRef, where('symbol', '==', symbol.toUpperCase()), where('platformId', '==', platformId));
        const snap = await getDocs(q);

        let holdingDocRef;
        let currentQty = 0;
        let currentAvgCost = 0;

        if (!snap.empty) {
            const docSnap = snap.docs[0];
            holdingDocRef = docSnap.ref;
            const data = docSnap.data();
            currentQty = data.quantity;
            currentAvgCost = data.avgCost;
        } else {
            // Create new holding
            const newDoc = await addDoc(holdingsRef, {
                symbol: symbol.toUpperCase(),
                platformId,
                type,
                currency: platform.currency,
                quantity: 0,
                avgCost: 0,
                currentPrice: costNum // Init with buy price
            });
            holdingDocRef = newDoc;
        }

        const batch = writeBatch(db);

        // 1. Create Lot
        const lotRef = doc(collection(holdingDocRef, 'lots'));
        batch.set(lotRef, {
            date: Timestamp.fromDate(new Date(date)),
            quantity: qtyNum,
            remainingQuantity: qtyNum,
            costPerShare: costNum,
            currency: platform.currency
        });

        // 2. Update Holding Aggregates (Weighted Average)
        const newTotalQty = currentQty + qtyNum;
        const newAvgCost = ((currentQty * currentAvgCost) + totalCost) / newTotalQty;

        batch.update(holdingDocRef, {
            quantity: newTotalQty,
            avgCost: newAvgCost
        });

        // 3. Deduct Cash
        if (deductCash) {
            const platformRef = doc(db, getCollectionPath(userId, null, 'platforms'), platformId);
            batch.update(platformRef, {
                balance: increment(-totalCost)
            });
        }

        await batch.commit();
        onClose();
    };

    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <h3 className="font-bold text-xl mb-4">新增持倉 (買入)</h3>
            <div className="space-y-4">
                <div className="flex bg-slate-100 p-1 rounded-xl"><button onClick={() => setType('stock')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'stock' ? 'bg-white shadow text-blue-600' : 'text-slate-400'}`}>股票</button><button onClick={() => setType('crypto')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'crypto' ? 'bg-white shadow text-orange-600' : 'text-slate-400'}`}>加密貨幣</button></div>
                <div><label className={styles.label}>平台</label><select className={styles.input} value={platformId} onChange={e => setPlatformId(e.target.value)}>{platforms.map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.currency})</option>)}</select></div>
                <div><label className={styles.label}>代號</label><input placeholder="e.g. AAPL, 2330.TW" className={styles.input} value={symbol} onChange={e => setSymbol(e.target.value)} /></div>
                <div className="grid grid-cols-2 gap-3">
                    <div><label className={styles.label}>數量</label><input type="number" className={styles.input} value={quantity} onChange={e => setQuantity(e.target.value)} /></div>
                    <div><label className={styles.label}>單價 (成本)</label><input type="number" className={styles.input} value={cost} onChange={e => setCost(e.target.value)} /></div>
                </div>
                <div><label className={styles.label}>日期</label><input type="date" className={styles.input} value={date} onChange={e => setDate(e.target.value)} /></div>
                <div className="flex items-center gap-2"><input type="checkbox" checked={deductCash} onChange={e => setDeductCash(e.target.checked)} className="w-4 h-4 text-indigo-600 rounded" /><label className="text-sm font-bold text-slate-600">從平台餘額扣款</label></div>
                <div className="flex gap-3 pt-2"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>新增</SubmitButton></div>
            </div>
        </div></div>
    );
};

// --- Screenshot Sync Modal (AI reads broker screenshot, user confirms diff) ---
const normSymbol = (s: string) => (s || '').toUpperCase().replace(/\s+/g, '').split('.')[0];
const toNum = (v: any): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''));
    return isFinite(n) ? n : null;
};

type SyncRow = {
    key: string;
    kind: 'update' | 'new' | 'missing';
    holding?: AssetHolding;
    symbol: string;
    name?: string;
    quantity: string;
    avgCost: string;
    currentPrice: number | null;
    include: boolean;
};

export const ScreenshotSyncModal = ({ userId, platforms, holdings, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const [platformId, setPlatformId] = useState(platforms[0]?.id || '');
    const [images, setImages] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [rows, setRows] = useState<SyncRow[] | null>(null);

    const platform = platforms.find((p: any) => p.id === platformId);
    const platformHoldings: AssetHolding[] = useMemo(() => holdings.filter((h: AssetHolding) => h.platformId === platformId), [holdings, platformId]);

    const handleFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files: File[] = e.target.files ? Array.from(e.target.files) : [];
        e.target.value = '';
        files.forEach(file => {
            const reader = new FileReader();
            reader.onloadend = () => setImages(prev => [...prev, reader.result as string]);
            reader.readAsDataURL(file);
        });
        setRows(null);
    };

    const analyze = async () => {
        if (!platform || images.length === 0) return;
        setLoading(true); setError(''); setRows(null);
        const known = platformHoldings.map(h => h.symbol).join(', ') || '(none)';
        const prompt = `This is a screenshot of a brokerage / exchange app showing current positions (holdings).
Extract EVERY position visible. Return ONLY a JSON array, no prose, like:
[{"symbol":"2330","name":"台積電","quantity":1000,"avgCost":512.3,"currentPrice":1050}]
Rules:
- quantity = shares/units held (股數/數量/庫存). If shown in 張 (Taiwan lots), multiply by 1000.
- avgCost = average cost PER SHARE (成本均價/平均成本/買進均價). If only total cost is shown, divide by quantity. Use null if not visible.
- currentPrice = current price per share (現價/市價), null if not visible.
- Numbers must be plain numbers (no commas, no currency symbols).
- The user already tracks these symbols on this platform: ${known}. If a position is the same security as one of these, output that exact symbol string.
- Ignore cash balances, totals and summary rows.`;
        try {
            const all: any[] = [];
            for (const img of images) {
                const text = await callGemini(prompt, img);
                const match = (text || '').match(/\[[\s\S]*\]/);
                if (!match) throw new Error(text || 'AI 沒有回傳資料');
                all.push(...JSON.parse(match[0]));
            }
            // Merge duplicates (same symbol across multiple screenshots): later one wins.
            const parsed = new Map<string, any>();
            all.forEach(p => { if (p?.symbol && toNum(p.quantity) !== null) parsed.set(normSymbol(String(p.symbol)), p); });
            if (parsed.size === 0) throw new Error('截圖中找不到持倉資料');

            const result: SyncRow[] = [];
            const matched = new Set<string>();
            parsed.forEach((p, key) => {
                const h = platformHoldings.find(x => normSymbol(x.symbol) === key);
                const qty = toNum(p.quantity)!;
                const cost = toNum(p.avgCost);
                const price = toNum(p.currentPrice);
                if (h) {
                    matched.add(h.id);
                    result.push({ key: h.id, kind: 'update', holding: h, symbol: h.symbol, name: p.name, quantity: String(qty), avgCost: String(cost ?? h.avgCost), currentPrice: price, include: true });
                } else {
                    result.push({ key: 'new-' + key, kind: 'new', symbol: String(p.symbol).toUpperCase().trim(), name: p.name, quantity: String(qty), avgCost: cost !== null ? String(cost) : '', currentPrice: price, include: true });
                }
            });
            platformHoldings.filter(h => !matched.has(h.id)).forEach(h => {
                result.push({ key: h.id, kind: 'missing', holding: h, symbol: h.symbol, quantity: '0', avgCost: String(h.avgCost), currentPrice: null, include: false });
            });
            setRows(result);
        } catch (err: any) {
            setError(err?.message || '辨識失敗');
        } finally {
            setLoading(false);
        }
    };

    const patchRow = (key: string, patch: Partial<SyncRow>) => setRows(prev => prev && prev.map(r => r.key === key ? { ...r, ...patch } : r));

    const isChanged = (r: SyncRow) => {
        if (r.kind !== 'update' || !r.holding) return true;
        const q = toNum(r.quantity), c = toNum(r.avgCost);
        return Math.abs((q ?? 0) - r.holding.quantity) > 1e-9 || Math.abs((c ?? 0) - r.holding.avgCost) > 1e-6 || (r.currentPrice !== null && r.currentPrice !== r.holding.currentPrice);
    };

    const handleApply = async () => {
        if (!rows || !platform) return;
        const chosen = rows.filter(r => r.include);
        const bad = chosen.find(r => r.kind !== 'missing' && (toNum(r.quantity) === null || toNum(r.avgCost) === null));
        if (bad) { alert(`${bad.symbol} 的數量或成本未填`); return; }
        const holdingsCol = collection(db, getCollectionPath(userId, null, 'holdings'));
        const batch = writeBatch(db);
        chosen.forEach(r => {
            if (r.kind === 'missing' && r.holding) {
                batch.delete(doc(holdingsCol, r.holding.id));
            } else if (r.kind === 'update' && r.holding) {
                const data: any = { quantity: toNum(r.quantity), avgCost: toNum(r.avgCost) };
                if (r.currentPrice !== null) data.currentPrice = r.currentPrice;
                batch.update(doc(holdingsCol, r.holding.id), data);
            } else if (r.kind === 'new') {
                const qty = toNum(r.quantity)!, cost = toNum(r.avgCost)!;
                const ref = doc(holdingsCol);
                batch.set(ref, { symbol: r.symbol, platformId, type: 'stock', currency: platform.currency, quantity: qty, avgCost: cost, currentPrice: r.currentPrice ?? cost });
                batch.set(doc(collection(ref, 'lots')), { date: Timestamp.now(), quantity: qty, remainingQuantity: qty, costPerShare: cost, currency: platform.currency, note: '截圖同步' });
            }
        });
        await batch.commit();
        onClose();
    };

    const kindBadge = { update: 'bg-blue-100 text-blue-600', new: 'bg-emerald-100 text-emerald-600', missing: 'bg-red-100 text-red-600' };
    const kindLabel = { update: '更新', new: '新增', missing: '截圖沒有' };

    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <h3 className="font-bold text-xl mb-1">截圖同步倉位</h3>
            <p className="text-xs text-slate-400 mb-4">上傳券商 App 的庫存截圖，AI 辨識後先讓你確認，再更新數量與成本。不會動到平台現金。</p>
            <div className="space-y-4">
                <div><label className={styles.label}>平台</label><select className={styles.input} value={platformId} onChange={e => { setPlatformId(e.target.value); setRows(null); }}>{platforms.map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.currency})</option>)}</select></div>
                <div>
                    <label className={styles.label}>截圖 (可多張)</label>
                    <div className="flex flex-wrap gap-2">
                        {images.map((img, i) => (
                            <div key={i} className="relative w-16 h-16 rounded-lg overflow-hidden ring-1 ring-slate-200">
                                <img src={img} className="w-full h-full object-cover" />
                                <button onClick={() => { setImages(prev => prev.filter((_, j) => j !== i)); setRows(null); }} className="absolute top-0 right-0 bg-black/50 text-white rounded-bl p-0.5"><X size={12} /></button>
                            </div>
                        ))}
                        <label className="w-16 h-16 rounded-lg border-2 border-dashed border-slate-200 flex items-center justify-center text-slate-400 cursor-pointer hover:bg-slate-50"><Camera size={20} /><input type="file" accept="image/*" multiple className="hidden" onChange={handleFiles} /></label>
                    </div>
                </div>
                {!rows && <button onClick={analyze} disabled={loading || images.length === 0 || !platform} className={`${styles.btnPrimary} w-full`}>{loading ? <><Loader2 size={16} className="animate-spin" /> 辨識中...</> : <><Sparkles size={16} /> AI 辨識</>}</button>}
                {error && <div className="text-xs text-red-500 bg-red-50 p-3 rounded-lg whitespace-pre-wrap">{error}</div>}
                {rows && (
                    <div className="space-y-2">
                        <div className="text-xs text-slate-400">勾選要套用的項目，數字可直接修改。</div>
                        {rows.map(r => {
                            const changed = isChanged(r);
                            return (
                                <div key={r.key} className={`p-3 rounded-xl ring-1 ${r.include ? 'ring-indigo-200 bg-indigo-50/30' : 'ring-slate-100'} ${!changed && r.kind === 'update' ? 'opacity-60' : ''}`}>
                                    <div className="flex items-center gap-2 mb-2">
                                        <input type="checkbox" checked={r.include} onChange={e => patchRow(r.key, { include: e.target.checked })} className="w-4 h-4" />
                                        <span className="font-bold text-slate-800">{r.symbol}</span>
                                        {r.name && <span className="text-xs text-slate-400 truncate">{r.name}</span>}
                                        <span className={`ml-auto text-[10px] font-bold px-1.5 rounded ${kindBadge[r.kind]}`}>{r.kind === 'update' && !changed ? '無變化' : kindLabel[r.kind]}</span>
                                    </div>
                                    {r.kind === 'missing' ? (
                                        <div className="text-xs text-slate-500">目前 {r.holding?.quantity} 股。勾選＝刪除此持倉（已全部賣出時才勾）。</div>
                                    ) : (
                                        <div className="grid grid-cols-2 gap-2">
                                            <div>
                                                <div className="text-[10px] text-slate-400">數量{r.holding && ` (原 ${r.holding.quantity})`}</div>
                                                <input type="number" className="w-full px-2 py-1.5 rounded-lg ring-1 ring-slate-200 text-sm" value={r.quantity} onChange={e => patchRow(r.key, { quantity: e.target.value })} />
                                            </div>
                                            <div>
                                                <div className="text-[10px] text-slate-400">平均成本{r.holding && ` (原 ${r.holding.avgCost})`}</div>
                                                <input type="number" className="w-full px-2 py-1.5 rounded-lg ring-1 ring-slate-200 text-sm" value={r.avgCost} placeholder="必填" onChange={e => patchRow(r.key, { avgCost: e.target.value })} />
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                        <button onClick={() => setRows(null)} className="text-xs text-indigo-600 font-bold">重新辨識</button>
                    </div>
                )}
                <div className="flex gap-3 pt-2"><button onClick={onClose} className={styles.btnSecondary}>取消</button>{rows && <SubmitButton onClick={handleApply} disabled={!rows.some(r => r.include)} className={`${styles.btnPrimary} flex-1`}>套用 {rows.filter(r => r.include).length} 項</SubmitButton>}</div>
            </div>
        </div></div>
    );
};

// --- Sell Asset Modal (FIFO / Lots) ---
export const SellAssetModal = ({ holding, userId, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const [price, setPrice] = useState(holding.manualPrice || holding.currentPrice);
    const [mode, setMode] = useState<'fifo' | 'specific'>('fifo');
    const [sellQty, setSellQty] = useState<string>('');
    const [lots, setLots] = useState<any[]>([]);
    const [loadingLots, setLoadingLots] = useState(true);
    const [lotSelection, setLotSelection] = useState<Record<string, number>>({}); // LotID -> Sell Amount
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        const fetchLots = async () => {
            const q = query(collection(db, getCollectionPath(userId, null, 'holdings'), holding.id, 'lots'), orderBy('date', 'asc'));
            const snap = await getDocs(q);
            const fetchedLots = snap.docs.map(d => ({ id: d.id, ...d.data() }));

            // Check if sum of lots matches holding qty
            const sumLots = fetchedLots.reduce((acc, l: any) => acc + l.remainingQuantity, 0);
            if (holding.quantity - sumLots > 0.0001) {
                // Create a virtual legacy lot for the difference
                fetchedLots.unshift({
                    id: 'legacy',
                    date: { seconds: 0 }, // Oldest
                    quantity: holding.quantity - sumLots,
                    remainingQuantity: holding.quantity - sumLots,
                    costPerShare: holding.avgCost,
                    note: 'Legacy / Unspecified'
                });
            }
            setLots(fetchedLots);
            setLoadingLots(false);
        };
        fetchLots();
    }, [holding]);

    // Calculate selection for FIFO
    useEffect(() => {
        if (mode === 'fifo' && sellQty) {
            let remainingToSell = parseFloat(sellQty);
            const newSelection: any = {};
            for (const lot of lots) {
                if (remainingToSell <= 0) break;
                const take = Math.min(lot.remainingQuantity, remainingToSell);
                newSelection[lot.id] = take;
                remainingToSell -= take;
            }
            setLotSelection(newSelection);
        } else if (mode === 'specific') {
            // Manual, don't auto calc
        }
    }, [sellQty, mode, lots]);

    const analysis = useMemo(() => {
        let totalSellQty = 0;
        let totalCostBasis = 0;
        Object.entries(lotSelection).forEach(([lotId, qty]) => {
            if ((qty as number) > 0) {
                const lot = lots.find(l => l.id === lotId);
                if (lot) {
                    totalSellQty += (qty as number);
                    totalCostBasis += (qty as number) * lot.costPerShare;
                }
            }
        });
        const proceeds = totalSellQty * price;
        const realizedPnL = proceeds - totalCostBasis;
        return { totalSellQty, totalCostBasis, proceeds, realizedPnL };
    }, [lotSelection, price, lots]);

    const handleConfirm = async () => {
        if (submitting) return;
        setSubmitting(true);
        try {
            const batch = writeBatch(db);
            const holdingRef = doc(db, getCollectionPath(userId, null, 'holdings'), holding.id);

            // 1. Update Lots
            for (const [lotId, qty] of Object.entries(lotSelection)) {
                if ((qty as number) <= 0) continue;
                if (lotId === 'legacy') {
                    // Legacy isn't a real doc, we just reduce holding qty later. 
                    // If we wanted to persist legacy tracking, we'd need to create a doc.
                    // For now, assume it's implicitly handled by parent holding updates.
                } else {
                    const lot = lots.find(l => l.id === lotId);
                    const newRem = lot.remainingQuantity - (qty as number);
                    const lotRef = doc(holdingRef, 'lots', lotId);
                    if (newRem < 0.00001) {
                        batch.delete(lotRef);
                    } else {
                        batch.update(lotRef, { remainingQuantity: newRem });
                    }
                }
            }

            // 2. Update Parent Holding
            const newQty = holding.quantity - analysis.totalSellQty;
            if (newQty < 0.00001) {
                batch.delete(holdingRef);
            } else {
                // Recalculate Avg Cost?
                // Current Total Value = Old Qty * Old Avg
                // Sold Value (Cost Basis) = analysis.totalCostBasis
                // New Total Value = Old Total Value - Sold Cost Basis
                // New Avg = New Total / New Qty
                const oldTotalCost = holding.quantity * holding.avgCost;
                const newTotalCost = oldTotalCost - analysis.totalCostBasis;
                const newAvg = newQty > 0 ? newTotalCost / newQty : 0;

                batch.update(holdingRef, {
                    quantity: newQty,
                    avgCost: newAvg
                });
            }

            // 3. Update Platform Balance
            const platformRef = doc(db, getCollectionPath(userId, null, 'platforms'), holding.platformId);
            batch.update(platformRef, { balance: increment(analysis.proceeds) });

            // 4. Add Transaction
            // Need current group ID? We don't have it here. Let's check User Profile or pass it.
            // For simplicity, sell transaction goes to user's private ledger or default group if we can find it.
            // We will read profile to get current group.
            const profileRef = doc(db, getUserProfilePath(userId));
            const profileSnap = await getDoc(profileRef);
            const groupId = profileSnap.exists() ? profileSnap.data().currentGroupId : null;

            const transRef = collection(db, getCollectionPath(userId, groupId, 'transactions'));
            const newTrans = doc(transRef);

            // Need a payer ID (myself)
            const peopleRef = collection(db, getCollectionPath(userId, groupId, 'people'));
            const peopleSnap = await getDocs(query(peopleRef, where('isMe', '==', true)));
            const myId = !peopleSnap.empty ? peopleSnap.docs[0].id : 'unknown';

            batch.set(newTrans, {
                date: serverTimestamp(),
                description: `賣出 ${holding.symbol} (${fmt(analysis.totalSellQty)} 股)`,
                category: '投資收益',
                type: 'income',
                totalAmount: analysis.proceeds,
                currency: holding.currency,
                payers: { [myId]: analysis.proceeds },
                splitDetails: { [myId]: analysis.proceeds }, // All to me
                note: `Realized PnL: ${fmt(analysis.realizedPnL)}`
            });

            await batch.commit();
            onClose();
        } catch (e) {
            console.error(e);
            alert('交易失敗');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className={styles.overlay} {...chrome}><div className={`${styles.content} max-w-lg`}>
            <div className="flex justify-between items-center mb-4"><h3 className="font-bold text-xl">賣出 {holding.symbol}</h3><button onClick={onClose}><X /></button></div>
            <div className="grid grid-cols-2 gap-4 mb-4">
                <div><label className={styles.label}>賣出單價 ({holding.currency})</label><input type="number" className={styles.input} value={price} onChange={e => setPrice(parseFloat(e.target.value))} /></div>
                <div>
                    <label className={styles.label}>賣出模式</label>
                    <div className="flex bg-slate-100 p-1 rounded-xl">
                        <button onClick={() => { setMode('fifo'); setLotSelection({}); }} className={`flex-1 py-2 text-xs font-bold rounded-lg ${mode === 'fifo' ? 'bg-white shadow text-indigo-600' : 'text-slate-400'}`}>FIFO (先進先出)</button>
                        <button onClick={() => { setMode('specific'); setLotSelection({}); }} className={`flex-1 py-2 text-xs font-bold rounded-lg ${mode === 'specific' ? 'bg-white shadow text-indigo-600' : 'text-slate-400'}`}>指定批次</button>
                    </div>
                </div>
            </div>

            {mode === 'fifo' && (
                <div className="mb-4"><label className={styles.label}>賣出總數量 (持有: {fmt(holding.quantity)})</label><input type="number" className={styles.input} value={sellQty} onChange={e => setSellQty(e.target.value)} placeholder="輸入數量" /></div>
            )}

            <div className="max-h-48 overflow-y-auto border rounded-xl mb-4">
                <table className="w-full text-xs text-left">
                    <thead className="bg-slate-100 font-bold text-slate-600"><tr><th className="p-2">買入日期</th><th className="p-2">成本</th><th className="p-2">剩餘</th><th className="p-2">賣出</th></tr></thead>
                    <tbody>
                        {loadingLots ? <tr><td colSpan={4} className="p-4 text-center"><Loader2 className="animate-spin mx-auto" /></td></tr> : lots.map(lot => (
                            <tr key={lot.id} className="border-b last:border-0">
                                <td className="p-2 text-slate-500">{lot.id === 'legacy' ? 'Legacy' : new Date(lot.date.seconds * 1000).toLocaleDateString()}</td>
                                <td className="p-2">{fmt(lot.costPerShare)}</td>
                                <td className="p-2">{fmt(lot.remainingQuantity, 4)}</td>
                                <td className="p-2">
                                    {mode === 'fifo' ? (
                                        <span className={lotSelection[lot.id] > 0 ? 'font-bold text-indigo-600' : 'text-slate-300'}>{fmt(lotSelection[lot.id] || 0, 4)}</span>
                                    ) : (
                                        <input type="number" className="w-16 border rounded p-1 text-right" value={lotSelection[lot.id] || ''} onChange={e => setLotSelection({ ...lotSelection, [lot.id]: parseFloat(e.target.value) })} />
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl mb-4 text-sm">
                <div className="flex justify-between mb-1"><span>預估賣出總值 (Proceeds)</span><span className="font-bold">{fmt(analysis.proceeds)} {holding.currency}</span></div>
                <div className="flex justify-between mb-1 text-slate-500"><span>成本 (Cost Basis)</span><span>{fmt(analysis.totalCostBasis)}</span></div>
                <div className={`flex justify-between font-bold pt-2 border-t ${analysis.realizedPnL >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                    <span>實現損益 (Realized PnL)</span><span>{analysis.realizedPnL > 0 ? '+' : ''}{fmt(analysis.realizedPnL)}</span>
                </div>
            </div>

            <button onClick={handleConfirm} disabled={submitting || analysis.totalSellQty <= 0} className={`${styles.btnPrimary} w-full`}>{submitting ? <Loader2 className="animate-spin" /> : '確認賣出'}</button>
        </div></div>
    );
};

// --- Edit Asset Price Modal (Fix buttons not working) ---
export const EditAssetPriceModal = ({ holding, userId, onClose, onEditInfo, onSell }: any) => {
    const chrome = useModalChrome(onClose);
    const [manualPrice, setManualPrice] = useState(holding.manualPrice?.toString() || '');
    const handleSave = async () => {
        const price = manualPrice ? parseFloat(manualPrice) : null;
        await updateDoc(doc(db, getCollectionPath(userId, null, 'holdings'), holding.id), {
            manualPrice: price && price > 0 ? price : null
        });
        onClose();
    };
    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <div className="flex justify-between items-start mb-4">
                <div><h3 className="font-bold text-xl">{holding.symbol}</h3><div className="text-xs text-slate-500">現價: {holding.currentPrice} {holding.currency}</div></div>
                <button onClick={onClose}><X size={20} /></button>
            </div>
            <div className="mb-6"><label className={styles.label}>手動報價 ({holding.currency})</label><input type="number" placeholder="自動" className={styles.input} value={manualPrice} onChange={e => setManualPrice(e.target.value)} /></div>
            <div className="grid grid-cols-2 gap-3 mb-4">
                <button onClick={onEditInfo} className="bg-slate-100 text-slate-700 py-3 rounded-xl font-bold text-sm flex flex-col items-center justify-center gap-1 hover:bg-slate-200"><Edit size={16} /> 修改成本/數量</button>
                <button onClick={onSell} className="bg-indigo-50 text-indigo-600 py-3 rounded-xl font-bold text-sm flex flex-col items-center justify-center gap-1 hover:bg-indigo-100"><Coins size={16} /> 賣出資產</button>
            </div>
            <SubmitButton onClick={handleSave} className={`${styles.btnPrimary} w-full`}>儲存價格設定</SubmitButton>
        </div></div>
    );
};

// --- Add Dividend (Enhanced with DRIP Lots) ---
export const AddDividendModal = ({ userId, groupId, platforms, holdings, people, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const [holdingId, setHoldingId] = useState(holdings[0]?.id || '');
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [frequency, setFrequency] = useState<'once' | '1' | '3' | '6' | '12'>('once');
    const [type, setType] = useState<'cash' | 'drip'>('cash');
    const [addTransaction, setAddTransaction] = useState(true);

    const holding = holdings.find((h: any) => h.id === holdingId);
    const platform = platforms.find((p: any) => p.id === holding?.platformId);
    const currentPrice = holding ? (holding.manualPrice || holding.currentPrice) : 0;

    // Calculation for preview
    const heldShares = holding ? Math.floor(holding.quantity) : 0;
    const dps = parseFloat(amount) || 0;
    const totalDividend = type === 'drip' ? (heldShares * dps) : dps;
    const dripShares = (type === 'drip' && totalDividend && currentPrice > 0) ? totalDividend / currentPrice : 0;

    const handleSave = async () => {
        if (!holding || !amount) return;
        const val = parseFloat(amount); // This is Total Amount for Cash, or DPS for DRIP
        const batch = writeBatch(db);
        const dateTs = Timestamp.fromDate(new Date(date));

        // Find payer (Me)
        const peopleRef = collection(db, getCollectionPath(userId, groupId, 'people'));
        const peopleSnap = await getDocs(query(peopleRef, where('isMe', '==', true)));
        const payerId = !peopleSnap.empty ? peopleSnap.docs[0].id : people[0].id;

        if (type === 'drip') {
            // DRIP LOGIC
            if (frequency === 'once') {
                // Immediate Execution
                if (!currentPrice || currentPrice <= 0) { alert('無法取得股價'); return; }

                // 1. Create Lot
                const lotRef = doc(collection(db, getCollectionPath(userId, null, 'holdings'), holding.id, 'lots'));
                batch.set(lotRef, {
                    date: dateTs,
                    quantity: dripShares,
                    remainingQuantity: dripShares,
                    costPerShare: currentPrice,
                    currency: holding.currency,
                    note: 'DRIP'
                });

                // 2. Update Holding
                const newTotalQty = holding.quantity + dripShares;
                const newAvgCost = ((holding.quantity * holding.avgCost) + totalDividend) / newTotalQty;
                batch.update(doc(db, getCollectionPath(userId, null, 'holdings'), holding.id), {
                    quantity: newTotalQty,
                    avgCost: newAvgCost
                });

                // 3. Transaction
                if (addTransaction) {
                    const transRef = doc(collection(db, getCollectionPath(userId, groupId, 'transactions')));
                    batch.set(transRef, {
                        date: dateTs,
                        description: `股息再投入: ${holding.symbol} (${fmt(dripShares, 4)}股)`,
                        category: '投資收益',
                        type: 'income',
                        totalAmount: totalDividend,
                        currency: holding.currency,
                        payers: { [payerId]: totalDividend },
                        splitDetails: { [payerId]: totalDividend },
                        note: `DPS: ${val}`
                    });
                }
            } else {
                // Recurring Rule for DRIP
                const interval = parseInt(frequency);
                const nextDate = new Date(date);
                const ruleData = {
                    name: `DRIP: ${holding.symbol}`,
                    amount: val, // DPS
                    type: 'income',
                    category: '投資收益',
                    payerId: payerId,
                    frequency: 'custom',
                    intervalMonths: interval,
                    isDRIP: true,
                    linkedHoldingId: holding.id,
                    active: true,
                    nextDate: Timestamp.fromDate(nextDate),
                    payers: { [payerId]: val },
                    splitDetails: { [payerId]: val }
                };
                await addDoc(collection(db, getCollectionPath(userId, groupId, 'recurring')), ruleData);
            }

        } else {
            // CASH LOGIC
            if (frequency === 'once') {
                if (platform) {
                    batch.update(doc(db, getCollectionPath(userId, null, 'platforms'), platform.id), {
                        balance: increment(val)
                    });
                }
                if (addTransaction) {
                    const transRef = doc(collection(db, getCollectionPath(userId, groupId, 'transactions')));
                    batch.set(transRef, {
                        date: dateTs,
                        description: `現金股利: ${holding.symbol}`,
                        category: '投資收益',
                        type: 'income',
                        totalAmount: val,
                        currency: holding.currency,
                        payers: { [payerId]: val },
                        splitDetails: { [payerId]: val }
                    });
                }
            } else {
                // Recurring Rule for Cash
                const interval = parseInt(frequency);
                const nextDate = new Date(date);
                const ruleData = {
                    name: `股利: ${holding.symbol}`,
                    amount: val, // Total Amount
                    type: 'income',
                    category: '投資收益',
                    payerId: payerId,
                    frequency: 'custom',
                    intervalMonths: interval,
                    linkedPlatformId: platform.id,
                    active: true,
                    nextDate: Timestamp.fromDate(nextDate),
                    payers: { [payerId]: val },
                    splitDetails: { [payerId]: val }
                };
                await addDoc(collection(db, getCollectionPath(userId, groupId, 'recurring')), ruleData);
            }
        }

        await batch.commit();
        onClose();
    };

    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <h3 className="font-bold text-xl mb-4">領取股息</h3>
            <div className="flex bg-slate-100 p-1 rounded-xl mb-4">
                <button onClick={() => setType('cash')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'cash' ? 'bg-white shadow text-emerald-600' : 'text-slate-400'}`}>現金 (Cash)</button>
                <button onClick={() => setType('drip')} className={`flex-1 py-2 rounded-lg text-sm font-bold ${type === 'drip' ? 'bg-white shadow text-blue-600' : 'text-slate-400'}`}>再投入 (DRIP)</button>
            </div>
            <div className="space-y-4">
                <div><label className={styles.label}>標的</label><select className={styles.input} value={holdingId} onChange={e => setHoldingId(e.target.value)}>{holdings.map((h: any) => <option key={h.id} value={h.id}>{h.symbol}</option>)}</select></div>
                <div>
                    <label className={styles.label}>
                        {type === 'drip' ? `每股股息 (DPS)` : `股息總金額`} ({platform?.currency})
                    </label>
                    <input type="number" className={styles.input} value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" />
                    {type === 'drip' && holding && amount && (
                        <div className="text-xs bg-slate-50 p-2 rounded mt-1 text-slate-600 space-y-1">
                            <div>持有股數 (整數): {heldShares}</div>
                            <div>預估總額: {fmt(totalDividend)}</div>
                            <div className="font-bold text-indigo-600">預估買入: {fmt(dripShares, 4)} 股 (@ {currentPrice})</div>
                        </div>
                    )}
                </div>

                <div><label className={styles.label}>日期</label><input type="date" className={styles.input} value={date} onChange={e => setDate(e.target.value)} /></div>

                <div>
                    <label className={styles.label}>頻率</label>
                    <div className="grid grid-cols-3 gap-2">
                        <button onClick={() => setFrequency('once')} className={`py-2 px-1 text-xs rounded-lg border ${frequency === 'once' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600'}`}>單次</button>
                        <button onClick={() => setFrequency('1')} className={`py-2 px-1 text-xs rounded-lg border ${frequency === '1' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600'}`}>每月</button>
                        <button onClick={() => setFrequency('3')} className={`py-2 px-1 text-xs rounded-lg border ${frequency === '3' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600'}`}>每季</button>
                        <button onClick={() => setFrequency('6')} className={`py-2 px-1 text-xs rounded-lg border ${frequency === '6' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600'}`}>每半年</button>
                        <button onClick={() => setFrequency('12')} className={`py-2 px-1 text-xs rounded-lg border ${frequency === '12' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600'}`}>每年</button>
                    </div>
                </div>

                {frequency === 'once' && (
                    <div className="flex items-center gap-2 bg-indigo-50 p-3 rounded-xl border border-indigo-100">
                        <input type="checkbox" id="addTrans" checked={addTransaction} onChange={e => setAddTransaction(e.target.checked)} className="w-5 h-5 text-indigo-600 rounded focus:ring-indigo-500" />
                        <label htmlFor="addTrans" className="text-sm font-bold text-indigo-700 cursor-pointer select-none">同步新增至記帳紀錄</label>
                    </div>
                )}

                <SubmitButton onClick={handleSave} className={styles.btnPrimary}>確認</SubmitButton>
            </div>
        </div></div>
    );
};

// --- Missing Modals Implementation ---

export const AddAccountModal = ({ userId, onClose, editData }: any) => {
    const chrome = useModalChrome(onClose);
    const [name, setName] = useState(editData?.name || '');
    const [currency, setCurrency] = useState(editData?.currency || 'TWD');
    const [initialBalance, setInitialBalance] = useState(editData?.initialBalance?.toString() || '0');
    const handleSave = async () => {
        const data = { name, currency, initialBalance: parseFloat(initialBalance) || 0 };
        if (editData) await updateDoc(doc(db, getCollectionPath(userId, null, 'accounts'), editData.id), data);
        else await addDoc(collection(db, getCollectionPath(userId, null, 'accounts')), data);
        onClose();
    };
    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <h3 className="font-bold text-xl mb-4">{editData ? '編輯帳戶' : '新增銀行帳戶'}</h3>
            <div className="space-y-4">
                <div><label className={styles.label}>名稱</label><input className={styles.input} value={name} onChange={e => setName(e.target.value)} /></div>
                <div className="grid grid-cols-2 gap-3">
                    <div><label className={styles.label}>幣別</label><select className={styles.input} value={currency} onChange={e => setCurrency(e.target.value)}>{ALLOWED_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                    <div><label className={styles.label}>初始餘額</label><input type="number" className={styles.input} value={initialBalance} onChange={e => setInitialBalance(e.target.value)} /></div>
                </div>
                <div className="flex gap-3"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>儲存</SubmitButton></div>
            </div>
        </div></div>
    );
};

export const AddCardModal = ({ userId, onClose, editData }: any) => {
    const chrome = useModalChrome(onClose);
    const [name, setName] = useState(editData?.name || '');
    const [billingDay, setBillingDay] = useState(editData?.billingDay?.toString() || '1');
    const handleSave = async () => {
        const data = { name, billingDay: parseInt(billingDay) };
        if (editData) await updateDoc(doc(db, getCollectionPath(userId, null, 'creditCards'), editData.id), data);
        else await addDoc(collection(db, getCollectionPath(userId, null, 'creditCards')), data);
        onClose();
    };
    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <h3 className="font-bold text-xl mb-4">{editData ? '編輯信用卡' : '新增信用卡'}</h3>
            <div className="space-y-4">
                <div><label className={styles.label}>名稱</label><input className={styles.input} value={name} onChange={e => setName(e.target.value)} /></div>
                <div><label className={styles.label}>結帳日 (每月幾號)</label><input type="number" min="1" max="31" className={styles.input} value={billingDay} onChange={e => setBillingDay(e.target.value)} /></div>
                <div className="flex gap-3"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>儲存</SubmitButton></div>
            </div>
        </div></div>
    );
};

export const EditAssetModal = ({ holding, userId, onClose, onDelete }: any) => {
    const chrome = useModalChrome(onClose);
    const [qty, setQty] = useState(holding.quantity.toString());
    const [avgCost, setAvgCost] = useState(holding.avgCost.toString());
    const handleSave = async () => {
        await updateDoc(doc(db, getCollectionPath(userId, null, 'holdings'), holding.id), {
            quantity: parseFloat(qty),
            avgCost: parseFloat(avgCost)
        });
        onClose();
    };
    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <h3 className="font-bold text-xl mb-4">編輯資產: {holding.symbol}</h3>
            <div className="space-y-4">
                <div><label className={styles.label}>持有數量</label><input type="number" className={styles.input} value={qty} onChange={e => setQty(e.target.value)} /></div>
                <div><label className={styles.label}>平均成本</label><input type="number" className={styles.input} value={avgCost} onChange={e => setAvgCost(e.target.value)} /></div>
                <div className="flex gap-3"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>儲存</SubmitButton></div>
                <button onClick={() => onDelete(holding)} className="w-full text-red-500 text-sm font-bold mt-2">刪除此資產</button>
            </div>
        </div></div>
    );
};

export const TransferModal = ({ userId, accounts, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const [fromId, setFromId] = useState(accounts[0]?.id || '');
    const [toId, setToId] = useState(accounts.length > 1 ? accounts[1].id : '');
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const handleSave = async () => {
        if (!fromId || !toId || !amount || fromId === toId) return;
        const val = parseFloat(amount);
        const batch = writeBatch(db);
        const logsRef = collection(db, getCollectionPath(userId, null, 'bankLogs'));
        const dateTs = Timestamp.fromDate(new Date(date));
        batch.set(doc(logsRef), { accountId: fromId, type: 'out', amount: val, date: dateTs, description: '轉帳轉出' });
        batch.set(doc(logsRef), { accountId: toId, type: 'in', amount: val, date: dateTs, description: '轉帳轉入' });
        await batch.commit();
        onClose();
    };
    return (
        <div className={styles.overlay} {...chrome}><div className={styles.content}>
            <h3 className="font-bold text-xl mb-4">內部轉帳</h3>
            <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                    <div><label className={styles.label}>轉出帳戶</label><select className={styles.input} value={fromId} onChange={e => setFromId(e.target.value)}>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
                    <div><label className={styles.label}>轉入帳戶</label><select className={styles.input} value={toId} onChange={e => setToId(e.target.value)}>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
                </div>
                <div><label className={styles.label}>金額</label><input type="number" className={styles.input} value={amount} onChange={e => setAmount(e.target.value)} /></div>
                <div><label className={styles.label}>日期</label><input type="date" className={styles.input} value={date} onChange={e => setDate(e.target.value)} /></div>
                <div className="flex gap-3"><button onClick={onClose} className={styles.btnSecondary}>取消</button><SubmitButton onClick={handleSave} className={`${styles.btnPrimary} flex-1`}>確認轉帳</SubmitButton></div>
            </div>
        </div></div>
    );
};

export const BankDetailModal = ({ userId, account, logs, onClose, onImport }: any) => {
    const chrome = useModalChrome(onClose);
    const [amount, setAmount] = useState('');
    const [type, setType] = useState<'in' | 'out'>('out');
    const [desc, setDesc] = useState('');
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);

    const handleSave = async () => {
        if (!amount) return;
        await addDoc(collection(db, getCollectionPath(userId, null, 'bankLogs')), {
            accountId: account.id,
            type,
            amount: parseFloat(amount),
            date: Timestamp.fromDate(new Date(date)),
            description: desc || (type === 'in' ? '存款' : '提款')
        });
        setAmount(''); setDesc('');
    };
    const handleDelete = async (id: string) => { if (confirm('確定刪除此紀錄?')) await deleteDoc(doc(db, getCollectionPath(userId, null, 'bankLogs'), id)); };
    const handleExport = () => {
        if (logs.length === 0) { alert('無資料可匯出'); return; }
        const headers = ['Date', 'Type', 'Amount', 'Description', 'Account'];
        const rows = logs.map((l: any) => {
            const d = l.date?.seconds ? new Date(l.date.seconds * 1000).toISOString().split('T')[0] : '';
            return [d, l.type, l.amount, l.description, account.name];
        });
        const csvContent = [headers.join(','), ...rows.map((r: any) => r.join(','))].join('\n');
        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = `${account.name}_logs.csv`; a.click();
    };

    const groupedLogs = logs.sort((a: any, b: any) => (Number(b.date?.seconds) || 0) - (Number(a.date?.seconds) || 0)).reduce((acc: any, log: any) => {
        const d = log.date?.seconds ? new Date(Number(log.date.seconds) * 1000) : new Date();
        const key = `${d.getFullYear()}年${d.getMonth() + 1}月`;
        if (!acc[key]) acc[key] = [];
        acc[key].push(log);
        return acc;
    }, {});
    const sortedMonths = Object.keys(groupedLogs).sort((a, b) => b.localeCompare(a, 'zh-TW', { numeric: true }));

    return (
        <div className={styles.overlay} {...chrome}>
            <div className={styles.content}>
                <div className="flex justify-between items-center mb-4">
                    <h3 className="font-bold text-xl">{account.name}</h3>
                    <div className="flex gap-2">
                        <button onClick={handleExport} className="p-2 text-slate-400 hover:text-indigo-600 bg-slate-50 rounded-full" title="匯出"><Download size={18} /></button>
                        <button onClick={onImport} className="p-2 text-slate-400 hover:text-indigo-600 bg-slate-50 rounded-full" title="匯入"><Upload size={18} /></button>
                        <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 rounded-full"><X size={20} /></button>
                    </div>
                </div>
                <div className="bg-slate-50 p-4 rounded-xl mb-4 text-center"> <div className="text-xs text-slate-400">目前餘額</div> <div className="text-3xl font-bold text-slate-800">${account.currentBalance?.toLocaleString()}</div> </div>
                <div className="flex flex-col gap-2 mb-4 bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                    <div className="text-xs font-bold text-indigo-600 mb-1">新增流水帳</div>
                    <div className="flex gap-2">
                        <select className="w-24 rounded-lg border px-2 bg-slate-50 text-sm h-9" value={type} onChange={(e: any) => setType(e.target.value)}><option value="out">支出</option><option value="in">收入</option></select>
                        <input type="date" className="flex-1 rounded-lg border px-3 text-sm h-9" value={date} onChange={e => setDate(e.target.value)} />
                    </div>
                    <div className="flex gap-2">
                        <input placeholder="金額" type="number" className="w-24 rounded-lg border px-3 text-sm h-9" value={amount} onChange={e => setAmount(e.target.value)} />
                        <input placeholder="備註" className="flex-1 rounded-lg border px-3 text-sm h-9" value={desc} onChange={e => setDesc(e.target.value)} />
                        <SubmitButton onClick={handleSave} className="bg-indigo-600 text-white px-4 rounded-lg font-bold text-sm h-9">存</SubmitButton>
                    </div>
                </div>
                <div className="space-y-0 max-h-[40vh] overflow-y-auto border rounded-xl border-slate-100">
                    {logs.length === 0 && <div className="text-center text-slate-300 py-8">無紀錄</div>}
                    {sortedMonths.map((month: any) => (
                        <div key={month}>
                            <div className="sticky top-0 bg-slate-50 py-1.5 px-3 border-b border-slate-100 text-xs font-bold text-slate-500 z-10 flex justify-between items-center">
                                <span>{month}</span>
                            </div>
                            <div className="bg-white">
                                {groupedLogs[month].map((l: any) => (
                                    <div key={l.id} className="flex justify-between items-center p-3 border-b last:border-0 border-slate-50 hover:bg-slate-50 transition-colors">
                                        <div> <div className="font-bold text-sm text-slate-700">{l.description}</div> <div className="text-xs text-slate-400">{l.date?.seconds ? new Date(Number(l.date.seconds) * 1000).toLocaleDateString() : ''}</div> </div>
                                        <div className="flex items-center gap-3"> <div className={`font-bold ${l.type === 'in' ? 'text-emerald-600' : 'text-slate-800'}`}>{l.type === 'in' ? '+' : ''}{l.amount.toLocaleString()}</div> <button onClick={() => handleDelete(l.id)} className="text-slate-300 hover:text-red-500"><Trash2 size={14} /></button> </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}

export const CardDetailModal = ({ userId, card, cardLogs, allCardLogs, transactions, onClose, groups, currentGroupId }: any) => {
    const [showAddLog, setShowAddLog] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [amt, setAmt] = useState('');
    const [desc, setDesc] = useState('');
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [linkLog, setLinkLog] = useState<CreditCardLog | null>(null);
    // While the link picker is open, dismissing returns to the card instead of closing it.
    const chrome = useModalChrome(linkLog ? () => setLinkLog(null) : onClose);
    const today = new Date();
    const billingDay = card.billingDay;
    let cycleStart = new Date(today.getFullYear(), today.getMonth(), billingDay);
    if (today.getDate() < billingDay) cycleStart.setMonth(cycleStart.getMonth() - 1);
    const [viewStart, setViewStart] = useState(cycleStart.toISOString().split('T')[0]);
    const currentCycleStart = new Date(viewStart);
    const currentCycleEnd = new Date(currentCycleStart); currentCycleEnd.setMonth(currentCycleEnd.getMonth() + 1); currentCycleEnd.setDate(currentCycleEnd.getDate() - 1);
    const prevCycle = () => { const d = new Date(viewStart); d.setMonth(d.getMonth() - 1); setViewStart(d.toISOString().split('T')[0]); };
    const nextCycle = () => { const d = new Date(viewStart); d.setMonth(d.getMonth() + 1); setViewStart(d.toISOString().split('T')[0]); };

    // Sort and Filter Transactions for Linking
    const availableTrans = useMemo(() => {
        if (!linkLog) return [];

        const logDate = linkLog.date?.seconds ? new Date(linkLog.date.seconds * 1000).toISOString().split('T')[0] : '';
        const logAmount = linkLog.amount;

        // 1. Filter: Exclude transactions already linked to OTHER logs (but include if we were re-linking - though UI currently doesn't support re-link flow directly without unlinking first)
        const globalUsedIds = allCardLogs.filter((cl: any) => cl.id !== linkLog.id && cl.linkedTransactionId).map((cl: any) => cl.linkedTransactionId);

        // Use ALL transactions (no slice limit) that aren't used elsewhere
        let candidates = transactions.filter((t: any) => !globalUsedIds.includes(t.id));

        // 2. Sort: Priority (Amount/Date Match) > Time (Newest First)
        return candidates.sort((a: any, b: any) => {
            const aDate = a.date?.seconds ? new Date(a.date.seconds * 1000).toISOString().split('T')[0] : '';
            const bDate = b.date?.seconds ? new Date(b.date.seconds * 1000).toISOString().split('T')[0] : '';

            let scoreA = 0;
            // High Priority: Amount matches (allow tiny float diff)
            if (Math.abs(a.totalAmount - logAmount) < 0.1) scoreA += 20;
            // Medium Priority: Date matches exactly
            if (aDate === logDate) scoreA += 10;

            let scoreB = 0;
            if (Math.abs(b.totalAmount - logAmount) < 0.1) scoreB += 20;
            if (bDate === logDate) scoreB += 10;

            if (scoreA !== scoreB) {
                return scoreB - scoreA; // Highest score first
            }

            // Fallback: Chronological Descending (Newest first)
            return (b.date?.seconds || 0) - (a.date?.seconds || 0);
        });
    }, [transactions, allCardLogs, linkLog]);

    const viewLogs = cardLogs.filter((l: any) => {
        if (!l.date?.seconds) return false;
        const d = new Date(Number(l.date.seconds) * 1000);
        return d.getTime() >= currentCycleStart.getTime() && d.getTime() <= currentCycleEnd.getTime();
    }).sort((a: any, b: any) => (Number(b.date?.seconds) || 0) - (Number(a.date?.seconds) || 0));
    const handleSaveLog = async () => {
        if (!amt || !desc) return;
        const col = collection(db, getCollectionPath(userId, null, 'cardLogs'));
        const payload = { cardId: card.id, amount: parseFloat(amt), description: desc, date: Timestamp.fromDate(new Date(date)) };
        if (editingId) { await updateDoc(doc(col, editingId), payload); setEditingId(null); } else { await addDoc(col, { ...payload, isReconciled: false }); }
        setAmt(''); setDesc(''); setShowAddLog(false);
    };
    const handleEditClick = (log: any) => { setEditingId(log.id); setAmt(log.amount.toString()); setDesc(log.description); setDate(new Date((log.date.seconds as number) * 1000).toISOString().split('T')[0]); setShowAddLog(true); };
    const handleDeleteClick = async (id: string) => { if (window.confirm('確定要刪除此筆刷卡紀錄嗎？(需二次確認)')) { await deleteDoc(doc(db, getCollectionPath(userId, null, 'cardLogs'), id)); if (editingId === id) { setShowAddLog(false); setEditingId(null); } } };
    const linkTrans = async (transId: string) => { if (!linkLog) return; await updateDoc(doc(db, getCollectionPath(userId, null, 'cardLogs'), linkLog.id), { isReconciled: true, linkedTransactionId: transId }); setLinkLog(null); }

    return (<div className={styles.overlay} {...chrome}> {linkLog ? (<div className={styles.content}>
        <div className="flex justify-between items-center mb-4"><h3 className="font-bold text-lg">連結記帳資料 (對帳)</h3><button onClick={() => setLinkLog(null)}><X /></button></div>
        <div className="bg-slate-50 p-3 rounded-xl mb-4 border border-indigo-100">
            <div className="text-xs text-slate-500 mb-1">正在為此筆刷卡紀錄尋找對應記帳：</div>
            <div className="font-bold text-indigo-700 flex justify-between">
                <span>{linkLog.description}</span>
                <span>${linkLog.amount}</span>
            </div>
            <div className="text-xs text-slate-400 text-right">{new Date((linkLog.date.seconds as number) * 1000).toLocaleDateString()}</div>
        </div>
        <div className="space-y-2 max-h-80 overflow-y-auto">
            {availableTrans.length === 0 && <div className="text-center py-8 text-slate-400 text-sm">無可連結的記帳資料</div>}
            {availableTrans.map((t: any) => {
                const isAmountMatch = Math.abs(t.totalAmount - linkLog.amount) < 0.1;
                return (
                    <div key={t.id} onClick={() => linkTrans(t.id)} className={`p-3 border rounded-xl cursor-pointer flex justify-between items-center transition-all ${isAmountMatch ? 'bg-emerald-50/50 border-emerald-200 hover:border-emerald-400' : 'bg-white border-slate-100 hover:border-indigo-400'}`}>
                        <div>
                            <div className="font-bold text-sm flex items-center gap-2">
                                {t.description}
                                {isAmountMatch && <span className="bg-emerald-100 text-emerald-700 text-[10px] px-1.5 py-0.5 rounded-full">金額相符</span>}
                            </div>
                            <div className="text-xs text-slate-400 font-bold">{t.date?.seconds ? new Date(t.date.seconds * 1000).toLocaleDateString() : ''}</div>
                        </div>
                        <div className={`font-bold ${isAmountMatch ? 'text-emerald-600' : 'text-slate-700'}`}>${t.totalAmount}</div>
                    </div>
                )
            })}
        </div>
    </div>) : (<div className={`${styles.content} h-[85vh]`}> <div className="flex justify-between items-center mb-4"> <div><h3 className="font-bold text-xl">{card.name}</h3><div className="text-xs text-slate-500">結帳日: 每月 {card.billingDay} 號</div></div> <button onClick={onClose}><X /></button> </div> <div className="flex items-center justify-between bg-slate-100 p-2 rounded-xl mb-4"> <button onClick={prevCycle} className="p-1 hover:bg-white rounded">◀</button> <div className="text-xs font-bold text-slate-600">{currentCycleStart.toLocaleDateString()} ~ {currentCycleEnd.toLocaleDateString()}</div> <button onClick={nextCycle} className="p-1 hover:bg-white rounded">▶</button> </div> <button onClick={() => { setShowAddLog(!showAddLog); setEditingId(null); setAmt(''); setDesc(''); }} className="w-full py-2 mb-4 border-2 border-dashed border-indigo-200 text-indigo-600 rounded-xl font-bold text-sm">{showAddLog && !editingId ? '隱藏新增' : '+ 新增刷卡紀錄'}</button> {showAddLog && (<div className="bg-slate-50 p-4 rounded-xl border mb-4 space-y-2 animate-in slide-in-from-bottom-4"> <div className="text-xs font-bold text-indigo-500 mb-1">{editingId ? '編輯紀錄' : '新增紀錄'}</div> <div className="flex gap-2"> <div className="flex-1"><label className={styles.label}>日期</label><input type="date" className="w-full p-2 rounded border text-sm" value={date} onChange={e => setDate(e.target.value)} /></div> <div className="flex-1"><label className={styles.label}>金額</label><input type="number" className="w-full p-2 rounded border text-sm" value={amt} onChange={e => setAmt(e.target.value)} /></div> </div> <div><label className={styles.label}>說明</label><div className="flex gap-2"><input className="flex-1 p-2 rounded border text-sm" value={desc} onChange={e => setDesc(e.target.value)} /><SubmitButton onClick={handleSaveLog} className="bg-indigo-600 text-white px-4 rounded text-xs font-bold">{editingId ? '更新' : '存'}</SubmitButton></div></div> </div>)} <div className="space-y-2 max-h-[50vh] overflow-y-auto"> {viewLogs.length === 0 && <div className="text-center text-slate-400 py-4">此週期無紀錄</div>} {viewLogs.map((log: any) => { const linkedT = transactions.find((t: any) => t.id === log.linkedTransactionId); return (<div key={log.id} className={`p-3 rounded-xl border ${log.isReconciled ? 'bg-emerald-50/50 border-emerald-100' : 'bg-white border-slate-200'}`}> <div className="flex justify-between items-center mb-1"> <div className="flex items-center gap-2"> <button onClick={async () => { await updateDoc(doc(db, getCollectionPath(userId, null, 'cardLogs'), log.id), { isReconciled: !log.isReconciled }) }}>{log.isReconciled ? <CheckCircle size={18} className="text-emerald-500" /> : <Circle size={18} className="text-slate-300" />}</button> <span className={`text-sm font-bold ${log.isReconciled ? 'text-slate-400 line-through' : ''}`}>{log.description}</span> </div> <div className="font-bold font-mono">${log.amount}</div> </div> <div className="flex justify-between items-center pl-7"> <div className="text-[10px] text-slate-400">{new Date((log.date.seconds as number) * 1000).toLocaleDateString()}</div> <div className="flex items-center gap-2"> {!log.isReconciled && <button onClick={() => setLinkLog(log)} className="text-[10px] flex gap-1 bg-indigo-50 text-indigo-600 px-2 py-1 rounded font-bold"><LinkIcon size={10} /> 連結</button>} {log.isReconciled && linkedT && <span className="text-[10px] text-emerald-600 flex gap-1 bg-emerald-50 px-2 py-1 rounded"><Link2 size={10} /> {linkedT.description}</span>} <button onClick={() => handleEditClick(log)} className="text-slate-400 hover:text-indigo-600"><Edit size={12} /></button> <button onClick={() => handleDeleteClick(log.id)} className="text-slate-400 hover:text-red-600"><Trash2 size={12} /></button> </div> </div> </div>) })} </div> </div>)} </div>)
}

export const AIAssistantModal = ({ onClose, contextData }: any) => {
    const chrome = useModalChrome(onClose);
    const [messages, setMessages] = useState<ChatMessage[]>([{ role: 'model', text: '你好！我是您的財務助理。有關您的資產或記帳問題都可以問我。' }]);
    const [input, setInput] = useState('');
    const [loading, setLoading] = useState(false);
    const handleSend = async () => {
        if (!input) return;
        const userMsg = input;
        setMessages(p => [...p, { role: 'user', text: userMsg }]);
        setInput('');
        setLoading(true);
        try {
            const context = `User Net Worth: ${contextData.totalNetWorth}. Holdings: ${contextData.holdings.length}. Transactions: ${contextData.transactions.length}.`;
            const prompt = `Context: ${context}. User Question: ${userMsg}. Answer in Traditional Chinese, be helpful and concise.`;
            const res = await callGemini(prompt);
            setMessages(p => [...p, { role: 'model', text: res || 'Error' }]);
        } catch (e) { setMessages(p => [...p, { role: 'model', text: 'Sorry, AI error.' }]); }
        setLoading(false);
    };
    return (
        <div className={styles.overlay} {...chrome}><div className={`${styles.content} h-[600px] flex flex-col`}>
            <div className="flex justify-between items-center mb-4"><h3 className="font-bold text-xl flex items-center gap-2"><Sparkles className="text-indigo-600" /> AI 助理</h3><button onClick={onClose}><X size={20} /></button></div>
            <div className="flex-1 overflow-y-auto space-y-3 mb-4 p-2 bg-slate-50 rounded-xl">
                {messages.map((m, i) => (<div key={i} className={`p-3 rounded-xl text-sm max-w-[80%] ${m.role === 'user' ? 'bg-indigo-600 text-white self-end ml-auto' : 'bg-white text-slate-700 shadow-sm'}`}>{m.text}</div>))}
                {loading && <div className="p-3 bg-white rounded-xl shadow-sm w-fit"><Loader2 className="animate-spin" size={16} /></div>}
            </div>
            <div className="flex gap-2"><input className={styles.input} value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleSend()} placeholder="輸入問題..." /><button onClick={handleSend} disabled={loading} className="bg-indigo-600 text-white p-3 rounded-xl"><Send size={20} /></button></div>
        </div></div>
    );
};

const STATEMENT_HINTS: Record<string, string> = {
    card: 'This text is a Taiwanese credit card statement (dates may be ROC years, e.g. 115/11/03 = 2026-11-03). Include ONLY individual purchase/refund rows with their posting or transaction date. SKIP previous balance, payments (繳款, 自動扣繳, 轉帳繳款), interest summary, reward points, and total rows. Refunds/credits use a NEGATIVE amount. Foreign-currency purchases: use the TWD amount.',
    bank: 'This text is a Taiwanese bank account statement (dates may be ROC years). Include ONLY individual transaction rows. SKIP opening/closing balance, interest-rate tables, and summary rows. type is "in" for deposits (存入) and "out" for withdrawals (支出/提領). amount is always positive.',
};

export const EmailStatementSyncModal = ({ accounts, creditCards, onImport, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const [sources, setSources] = useState<StatementSource[]>(loadSources);
    const [password, setPassword] = useState(loadPassword);
    const [showSettings, setShowSettings] = useState(() => !loadPassword() || loadSources().every(s => !s.targetId));
    const [found, setFoundState] = useState<FoundStatement[] | null>(getLastFound);
    const setFound = (f: FoundStatement[] | null | ((prev: FoundStatement[] | null) => FoundStatement[] | null)) => setFoundState(prev => { const next = typeof f === 'function' ? f(prev) : f; setLastFound(next); return next; });
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState('');
    const clientId = getGoogleClientId();

    const updateSource = (id: string, patch: Partial<StatementSource>) => {
        const next = sources.map(s => s.id === id ? { ...s, ...patch } : s);
        setSources(next); saveSources(next);
    };
    const addSource = () => {
        const next = [...sources, { id: 'src-' + Date.now(), label: '新來源', query: 'from:', target: 'card' as const, targetId: '' }];
        setSources(next); saveSources(next);
    };
    const removeSource = (id: string) => { const next = sources.filter(s => s.id !== id); setSources(next); saveSources(next); };
    const resetSources = () => { const next = DEFAULT_SOURCES.map(s => ({ ...s, targetId: '' })); setSources(next); saveSources(next); };

    const check = async () => {
        setError(''); setBusy('check');
        try {
            const token = await getGmailToken();
            setFound(await searchStatements(token, sources));
        } catch (e: any) { setError(e?.message || '檢查失敗'); }
        finally { setBusy(null); }
    };

    const importOne = async (st: FoundStatement) => {
        const src = sources.find(s => s.id === st.sourceId);
        if (!src) return;
        if (!password) { setError('請先在設定填入 PDF 密碼'); setShowSettings(true); return; }
        setError(''); setBusy(st.messageId);
        try {
            const token = await getGmailToken();
            const bytes = await downloadAttachment(token, st.messageId, st.attachmentId);
            // Text when the PDF has a usable text layer, otherwise rendered page images.
            const content = await extractPdfContent(bytes, password);
            const cardMap = src.target === 'card' ? Object.fromEntries((src.cards || []).filter(c => /^\d{4}$/.test(c.last4) && c.cardId).map(c => [c.last4, c.cardId])) : {};
            onImport({ target: src.target, targetId: src.targetId, ...content, hint: STATEMENT_HINTS[src.target], cardMap: Object.keys(cardMap).length ? cardMap : undefined, onSaved: () => markProcessed(st.messageId) });
        } catch (e: any) {
            setError(e instanceof PdfPasswordError ? 'PDF 密碼錯誤，請確認設定中的密碼（身分證字號英文要大寫）' : (e?.message || '匯入失敗'));
        } finally { setBusy(null); }
    };

    const skipOne = (st: FoundStatement) => { markProcessed(st.messageId); setFound(f => f && f.filter(x => x.messageId !== st.messageId)); };
    const cardName = (id: string) => creditCards.find((c: any) => c.id === id)?.name;
    const targetName = (src?: StatementSource) => {
        if (!src) return '';
        if (src.target === 'bank') return accounts.find((a: any) => a.id === src.targetId)?.name;
        const extra = (src.cards || []).filter(c => c.cardId).map(c => `${cardName(c.cardId)} (${c.last4})`);
        return [cardName(src.targetId), ...extra].filter(Boolean).join('、');
    };
    const setCards = (src: StatementSource, cards: { last4: string; cardId: string }[]) => updateSource(src.id, { cards });

    return (
        <div className={styles.overlay} {...chrome}><div className={`${styles.content} max-w-lg`}>
            <div className="flex justify-between items-center mb-1">
                <h3 className="font-bold text-xl flex items-center gap-2"><Download size={20} className="text-indigo-600" /> Gmail 電子帳單</h3>
                <button onClick={() => setShowSettings(v => !v)} className="text-slate-400 hover:text-slate-600 p-1"><Settings size={18} /></button>
            </div>
            <p className="text-xs text-slate-400 mb-4">從 Gmail 找最近 90 天的帳單 PDF，解密後交給 AI 解析，你確認後才寫入。</p>

            {!clientId && <div className="text-xs text-amber-700 bg-amber-50 p-3 rounded-lg mb-4">尚未設定 <code>VITE_GOOGLE_CLIENT_ID</code>，無法連線 Gmail。</div>}

            {showSettings && (
                <div className="space-y-3 mb-4 p-3 bg-slate-50 rounded-xl">
                    <div>
                        <label className={styles.label}>PDF 密碼（只存在這台裝置）</label>
                        <input type="password" autoComplete="off" className={styles.input} value={password} placeholder="身分證字號，英文大寫" onChange={e => { const v = e.target.value.toUpperCase(); setPassword(v); savePassword(v); }} />
                    </div>
                    <div className={styles.label}>帳單來源</div>
                    {sources.map(src => (
                        <div key={src.id} className="bg-white p-3 rounded-lg ring-1 ring-slate-200 space-y-2">
                            <div className="flex gap-2">
                                <input className="flex-1 px-2 py-1.5 rounded ring-1 ring-slate-200 text-sm font-bold" value={src.label} onChange={e => updateSource(src.id, { label: e.target.value })} />
                                <button onClick={() => removeSource(src.id)} className="text-slate-300 hover:text-red-500"><Trash2 size={16} /></button>
                            </div>
                            <input className="w-full px-2 py-1.5 rounded ring-1 ring-slate-200 text-xs font-mono" value={src.query} onChange={e => updateSource(src.id, { query: e.target.value })} placeholder="Gmail 搜尋條件" />
                            <div className="flex gap-2">
                                <select className="px-2 py-1.5 rounded ring-1 ring-slate-200 text-sm" value={src.target} onChange={e => updateSource(src.id, { target: e.target.value as any, targetId: '' })}>
                                    <option value="card">信用卡</option><option value="bank">銀行帳戶</option>
                                </select>
                                <select className="flex-1 px-2 py-1.5 rounded ring-1 ring-slate-200 text-sm" value={src.targetId} onChange={e => updateSource(src.id, { targetId: e.target.value })}>
                                    <option value="">（不同步）</option>
                                    {(src.target === 'card' ? creditCards : accounts).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
                                </select>
                            </div>
                            {src.target === 'card' && (
                                <div className="space-y-1.5">
                                    {(src.cards || []).length > 0 && <div className="text-[10px] text-slate-400">同一份帳單有多張卡：依卡號後四碼分配，對不到的放到上面那張卡</div>}
                                    {(src.cards || []).map((c, i) => (
                                        <div key={i} className="flex gap-2 items-center">
                                            <input inputMode="numeric" maxLength={4} placeholder="後四碼" className="w-20 px-2 py-1.5 rounded ring-1 ring-slate-200 text-sm font-mono" value={c.last4} onChange={e => setCards(src, (src.cards || []).map((x, j) => j === i ? { ...x, last4: e.target.value.replace(/\D/g, '') } : x))} />
                                            <select className="flex-1 px-2 py-1.5 rounded ring-1 ring-slate-200 text-sm" value={c.cardId} onChange={e => setCards(src, (src.cards || []).map((x, j) => j === i ? { ...x, cardId: e.target.value } : x))}>
                                                <option value="">選擇卡片</option>
                                                {creditCards.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
                                            </select>
                                            <button onClick={() => setCards(src, (src.cards || []).filter((_, j) => j !== i))} className="text-slate-300 hover:text-red-500"><X size={14} /></button>
                                        </div>
                                    ))}
                                    <button onClick={() => setCards(src, [...(src.cards || []), { last4: '', cardId: '' }])} className="text-xs text-indigo-600 font-bold">＋ 依卡號分配到其他卡</button>
                                </div>
                            )}
                        </div>
                    ))}
                    <div className="flex gap-3 text-xs font-bold"><button onClick={addSource} className="text-indigo-600">＋ 新增來源</button><button onClick={resetSources} className="text-slate-400">恢復預設</button></div>
                </div>
            )}

            <div className="space-y-3">
                <button onClick={check} disabled={!clientId || busy !== null} className={`${styles.btnPrimary} w-full`}>{busy === 'check' ? <><Loader2 size={16} className="animate-spin" /> 檢查中...</> : <><RefreshCw size={16} /> 檢查新帳單</>}</button>
                {error && <div className="text-xs text-red-500 bg-red-50 p-3 rounded-lg">{error}</div>}
                {found && found.length === 0 && <div className="text-center text-sm text-slate-400 py-4">沒有新的帳單</div>}
                {found && found.map(st => {
                    const src = sources.find(s => s.id === st.sourceId);
                    return (
                        <div key={st.messageId} className="p-3 rounded-xl ring-1 ring-slate-200">
                            <div className="font-bold text-sm text-slate-800">{st.subject}</div>
                            <div className="text-xs text-slate-400 mt-0.5">{new Date(st.date).toLocaleDateString()} • {st.filename}</div>
                            <div className="text-xs text-slate-500 mt-1">匯入到：{targetName(src) || '—'}</div>
                            <div className="flex gap-2 mt-2">
                                <button onClick={() => importOne(st)} disabled={busy !== null} className="flex-1 bg-indigo-600 text-white rounded-lg py-1.5 text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50">{busy === st.messageId ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} 解析並預覽</button>
                                <button onClick={() => skipOne(st)} disabled={busy !== null} className="px-3 bg-slate-100 text-slate-500 rounded-lg text-xs font-bold">略過</button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div></div>
    );
};

export const EInvoiceSyncModal = ({ onImport, onClose }: any) => {
    const chrome = useModalChrome(onClose);
    const initial = loadCarrier();
    const [cardNo, setCardNo] = useState(initial.cardNo);
    const [cardEncrypt, setCardEncrypt] = useState(initial.cardEncrypt);
    const [showSettings, setShowSettings] = useState(!initial.cardNo || !initial.cardEncrypt);
    const [month, setMonth] = useState(currentMonth());
    const [invoices, setInvoices] = useState<CarrierInvoice[] | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState('');

    const saveSettings = (no: string, enc: string) => { setCardNo(no); setCardEncrypt(enc); saveCarrier(no, enc); };
    const shiftMonth = (delta: number) => {
        const [y, m] = month.split('-').map(Number);
        const d = new Date(y, m - 1 + delta, 1);
        setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
        setInvoices(null);
    };

    const check = async () => {
        setError(''); setBusy('check');
        try {
            const list = await fetchCarrierInvoices(month);
            setInvoices(list);
            setSelected(new Set(list.map(i => i.invNum)));
        } catch (e: any) { setError(e?.message || '查詢失敗'); }
        finally { setBusy(null); }
    };

    const toggle = (invNum: string) => setSelected(s => { const n = new Set(s); n.has(invNum) ? n.delete(invNum) : n.add(invNum); return n; });

    const importSelected = async () => {
        const picked = (invoices || []).filter(i => selected.has(i.invNum));
        if (!picked.length) return;
        setError(''); setBusy('import');
        try {
            // Item lines help the AI pick a category; a failed detail lookup just leaves them out.
            const rows: { inv: CarrierInvoice; items?: InvoiceItem[] }[] = [];
            for (let i = 0; i < picked.length; i += 4) {
                const chunk = picked.slice(i, i + 4);
                const items = await Promise.all(chunk.map((inv: CarrierInvoice) => fetchInvoiceItems(inv).catch(() => undefined)));
                chunk.forEach((inv: CarrierInvoice, j: number) => rows.push({ inv, items: items[j] }));
            }
            const invNums = picked.map(i => i.invNum);
            onImport({ target: 'ledger', text: invoicesToText(rows), hint: EINVOICE_HINT, onSaved: () => markInvoicesProcessed(invNums) });
        } catch (e: any) { setError(e?.message || '匯入失敗'); }
        finally { setBusy(null); }
    };

    const skipSelected = () => {
        const invNums: string[] = Array.from(selected);
        markInvoicesProcessed(invNums);
        setInvoices((list: CarrierInvoice[] | null) => list && list.filter(i => !selected.has(i.invNum)));
        setSelected(new Set());
    };

    const total = (invoices || []).filter(i => selected.has(i.invNum)).reduce((s, i) => s + i.amount, 0);

    return (
        <div className={styles.overlay} {...chrome}><div className={`${styles.content} max-w-lg`}>
            <div className="flex justify-between items-center mb-1">
                <h3 className="font-bold text-xl flex items-center gap-2"><Receipt size={20} className="text-indigo-600" /> 發票載具匯入</h3>
                <button onClick={() => setShowSettings(v => !v)} className="text-slate-400 hover:text-slate-600 p-1"><Settings size={18} /></button>
            </div>
            <p className="text-xs text-slate-400 mb-4">從財政部抓手機條碼載具裡的雲端發票，交給 AI 分類，你確認後才寫入。匯入或略過過的發票不會再出現。</p>

            {showSettings && (
                <div className="space-y-3 mb-4 p-3 bg-slate-50 rounded-xl">
                    <div>
                        <label className={styles.label}>手機條碼</label>
                        <input className={`${styles.input} font-mono`} value={cardNo} placeholder="/ABC1234" maxLength={8} autoCapitalize="characters" onChange={e => saveSettings(e.target.value.toUpperCase(), cardEncrypt)} />
                    </div>
                    <div>
                        <label className={styles.label}>驗證碼（只存在這台裝置）</label>
                        <input type="password" autoComplete="off" className={styles.input} value={cardEncrypt} placeholder="申請手機條碼時設定的驗證碼" onChange={e => saveSettings(cardNo, e.target.value)} />
                    </div>
                </div>
            )}

            <div className="space-y-3">
                <div className="flex items-center gap-2">
                    <button onClick={() => shiftMonth(-1)} className="p-2 rounded-lg bg-slate-100 text-slate-500"><ChevronLeft size={16} /></button>
                    <div className="flex-1 text-center font-bold text-slate-700">{month.replace('-', ' 年 ')} 月</div>
                    <button onClick={() => shiftMonth(1)} disabled={month >= currentMonth()} className="p-2 rounded-lg bg-slate-100 text-slate-500 disabled:opacity-30"><ChevronRight size={16} /></button>
                </div>
                <button onClick={check} disabled={busy !== null || !cardNo || !cardEncrypt} className={`${styles.btnPrimary} w-full`}>{busy === 'check' ? <><Loader2 size={16} className="animate-spin" /> 查詢中...</> : <><RefreshCw size={16} /> 查詢這個月的發票</>}</button>
                {error && <div className="text-xs text-red-500 bg-red-50 p-3 rounded-lg">{error}</div>}
                {invoices && invoices.length === 0 && <div className="text-center text-sm text-slate-400 py-4">這個月沒有新的發票</div>}
                {invoices && invoices.length > 0 && (
                    <>
                        <div className="flex justify-between text-xs text-slate-500 px-1">
                            <button onClick={() => setSelected(selected.size === invoices.length ? new Set() : new Set(invoices.map(i => i.invNum)))} className="font-bold text-indigo-600">{selected.size === invoices.length ? '全部取消' : '全選'}</button>
                            <span>已選 {selected.size} 張，共 NT${fmt(total, 0)}</span>
                        </div>
                        <div className="space-y-1.5 max-h-72 overflow-y-auto">
                            {invoices.map((inv: CarrierInvoice) => (
                                <button key={inv.invNum} onClick={() => toggle(inv.invNum)} className={`w-full flex items-center gap-3 p-2.5 rounded-xl ring-1 text-left ${selected.has(inv.invNum) ? 'ring-indigo-300 bg-indigo-50/50' : 'ring-slate-200'}`}>
                                    {selected.has(inv.invNum) ? <CheckSquare size={16} className="text-indigo-600 shrink-0" /> : <Square size={16} className="text-slate-300 shrink-0" />}
                                    <div className="flex-1 min-w-0">
                                        <div className="font-bold text-sm text-slate-800 truncate">{inv.sellerName || inv.sellerBan}</div>
                                        <div className="text-[11px] text-slate-400">{inv.date} {inv.time.slice(0, 5)} • {inv.invNum}</div>
                                    </div>
                                    <div className="font-bold text-sm text-slate-700">NT${fmt(inv.amount, 0)}</div>
                                </button>
                            ))}
                        </div>
                        <div className="flex gap-2">
                            <button onClick={importSelected} disabled={busy !== null || selected.size === 0} className={`${styles.btnPrimary} flex-1`}>{busy === 'import' ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} 分類並預覽</button>
                            <button onClick={skipSelected} disabled={busy !== null || selected.size === 0} className={styles.btnSecondary}>略過</button>
                        </div>
                    </>
                )}
            </div>
        </div></div>
    );
};

export const AIBatchImportModal = ({ userId, groupId, categories, existingTransactions, accounts, creditCards, existingBankLogs, existingCardLogs, people, onClose, initialConfig }: any) => {
    const chrome = useModalChrome(onClose);
    const [mode, setMode] = useState<'text' | 'image' | 'file'>('text');
    const [target, setTarget] = useState<'ledger' | 'bank' | 'card'>('ledger');
    const [targetId, setTargetId] = useState('');

    const [textInput, setTextInput] = useState('');
    const [imagePreview, setImagePreview] = useState<string | null>(null);

    const [parsedItems, setParsedItems] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (initialConfig) {
            setTarget(initialConfig.target);
            if (initialConfig.targetId) setTargetId(initialConfig.targetId);
            if (initialConfig.text) { setMode('text'); setTextInput(initialConfig.text); }
            if (initialConfig.images?.length) { setMode('image'); setImagePreview(initialConfig.images[0]); }
        } else {
            if (target === 'bank' && accounts.length > 0) setTargetId(accounts[0].id);
            if (target === 'card' && creditCards.length > 0) setTargetId(creditCards[0].id);
        }
    }, [target, accounts, creditCards, initialConfig]);

    const checkDuplicate = (item: any) => {
        const itemDateStr = item.date;
        const isSameDate = (ts: any, dateStr: string) => {
            if (!ts) return false;
            const d = new Date(ts.seconds * 1000).toISOString().split('T')[0];
            return d === dateStr;
        };

        if (target === 'ledger') {
            return existingTransactions.some((t: any) => isSameDate(t.date, itemDateStr) && Math.abs(t.totalAmount - item.amount) < 1);
        } else if (target === 'bank') {
            return existingBankLogs.some((l: any) => {
                if (l.accountId !== targetId) return false;
                return isSameDate(l.date, itemDateStr) && Math.abs(l.amount - item.amount) < 1;
            });
        } else if (target === 'card') {
            return existingCardLogs.some((l: any) => {
                if (l.cardId !== (item.cardId || targetId)) return false;
                return isSameDate(l.date, itemDateStr) && Math.abs(l.amount - item.amount) < 1;
            });
        }
        return false;
    };

    const handleAnalyze = async () => {
        if ((mode === 'text' && !textInput) || (mode === 'image' && !imagePreview) || (mode === 'file' && !textInput)) return;
        setLoading(true);
        try {
            let prompt = "";

            let contentToAnalyze = mode === 'image' ? imagePreview! : textInput;

            if (mode !== 'image') {
                contentToAnalyze = contentToAnalyze.replace(/(\d{3})[\/\-](\d{1,2})[\/\-](\d{1,2})/g, (match, y, m, d) => {
                    const year = parseInt(y);
                    if (year < 1911) {
                        return `${year + 1911}-${m}-${d}`;
                    }
                    return match;
                });
            }

            if (target === 'ledger') {
                prompt = `Analyze the following data. It is likely accounting records or invoices.
                   Ignore header rows.
                   Extract and Map to JSON array.
                   RETURN ONLY RAW JSON. NO DESCRIPTION. NO MARKDOWN.
                   - description: Seller Name or Item Name
                   - amount: Number (FIND THE TOTAL/FINAL AMOUNT. Remove currency symbols, handle commas)
                   - currency: string (If currency is obvious like $, USD, ¥, JPY, ₩, KRW, NT$, TWD, return standard code: 'TWD', 'USD', 'JPY', 'KRW'. Default to 'TWD')
                   - date: YYYY-MM-DD (If missing year, use current year ${new Date().getFullYear()})
                   - type: 'expense' (default) or 'income' (if strictly implies income)
                   - category: Choose closest match from [${categories.map((c: any) => c.name).join(', ')}] based on seller/item.
                   `;
            } else if (target === 'bank') {
                prompt = `Parse the input into a JSON array of bank logs. Fields: date (YYYY-MM-DD), description, amount (number), type (in/out). Note: 'in' is deposit/income, 'out' is withdrawal/expense. Infer type from context if possible. (If missing year, use current year ${new Date().getFullYear()}). RETURN ONLY RAW JSON.`;
            } else if (target === 'card') {
                prompt = `Parse the input into a JSON array of credit card logs. Fields: date (YYYY-MM-DD), description, amount (number). Note: Amount should be positive number. (If missing year, use current year ${new Date().getFullYear()}). RETURN ONLY RAW JSON.`;
            }

            if (initialConfig?.hint) prompt += `\n${initialConfig.hint}`;
            const cardMap: Record<string, string> | undefined = target === 'card' ? initialConfig?.cardMap : undefined;
            if (cardMap) prompt += `\nThe statement covers several cards. For EVERY row also output cardLast4: the last 4 digits (string) of the card number of the section or row it belongs to (known cards: ${Object.keys(cardMap).join(', ')}).`;
            // Text/CSV goes inside the prompt; only real images are sent as image data.
            const res = mode === 'image'
                ? await callGemini(prompt, initialConfig?.images?.length ? initialConfig.images : contentToAnalyze)
                : await callGemini(`${prompt}\n\n--- DATA START ---\n${contentToAnalyze}\n--- DATA END ---`);

            // Check for API Error messages
            if (res.includes("權限限制") || res.includes("API Key") || res.includes("系統錯誤") || res.includes("AI 額度") || res.includes("AI 模型") || res.includes("AI 目前太忙碌") || res.includes("AI 請求失敗")) {
                alert(res);
                setLoading(false);
                return;
            }

            let json: any = [];
            try {
                // Robust Parsing: Extract JSON Array or Object
                const jsonMatch = res.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
                if (jsonMatch) {
                    json = JSON.parse(jsonMatch[0]);
                } else {
                    // Fallback cleanup
                    const clean = res.replace(/```json/g, '').replace(/```/g, '').trim();
                    json = JSON.parse(clean);
                }
            } catch (e) {
                console.error("JSON Parse Error", e, res);
                alert('解析失敗：AI 回傳格式無法讀取');
                setLoading(false);
                return;
            }

            // Extract Array if wrapped (e.g. { "items": [...] })
            let finalItems = json;
            if (!Array.isArray(json) && typeof json === 'object') {
                const keys = Object.keys(json);
                if (keys.length === 1 && Array.isArray(json[keys[0]])) {
                    finalItems = json[keys[0]];
                }
            }

            const items = Array.isArray(finalItems) ? finalItems : [finalItems];
            const now = new Date();
            const processed = items.map((it: any) => {
                let amt = it.amount;
                // Robust Number Parsing: Remove everything except digits, dots, and minus sign
                if (typeof amt === 'string') {
                    amt = parseFloat(amt.replace(/[^0-9.-]+/g, ''));
                }
                it.amount = amt || 0;

                if (!it.date) it.date = new Date().toISOString().split('T')[0];
                if (cardMap) it.cardId = cardMap[String(it.cardLast4 || '').slice(-4)] || targetId;

                const isDup = checkDuplicate(it);

                const isFuture = new Date(it.date) > now;
                const isLarge = it.amount > 100000;
                const isAnomaly = isFuture || isLarge;

                return {
                    ...it,
                    currency: it.currency || 'TWD',
                    id: Math.random().toString(36).substr(2, 9),
                    selected: !isDup && !isAnomaly,
                    isDuplicate: isDup,
                    isAnomaly: isAnomaly
                };
            });
            setParsedItems(processed);
        } catch (e) {
            console.error(e);
            alert('系統發生未預期錯誤');
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async () => {
        const selected = parsedItems.filter(i => i.selected);
        if (selected.length === 0) return;
        setLoading(true);
        try {
            const batch = [];
            if (target === 'ledger') {
                const col = collection(db, getCollectionPath(userId, groupId, 'transactions'));
                const payerId = people.find((p: any) => p.isMe || p.uid === userId)?.id || people[0]?.id;
                for (const item of selected) {
                    batch.push(addDoc(col, {
                        totalAmount: item.amount,
                        description: item.description,
                        category: item.category || '未分類',
                        type: item.type || 'expense',
                        date: Timestamp.fromDate(new Date(item.date)),
                        currency: item.currency || 'TWD',
                        payers: { [payerId]: item.amount },
                        splitDetails: { [payerId]: item.amount }
                    }));
                }
            } else if (target === 'bank') {
                const col = collection(db, getCollectionPath(userId, null, 'bankLogs'));
                for (const item of selected) {
                    batch.push(addDoc(col, {
                        accountId: targetId,
                        type: item.type || 'out',
                        amount: item.amount,
                        description: item.description,
                        date: Timestamp.fromDate(new Date(item.date))
                    }));
                }
            } else if (target === 'card') {
                const col = collection(db, getCollectionPath(userId, null, 'cardLogs'));
                for (const item of selected) {
                    batch.push(addDoc(col, {
                        cardId: item.cardId || targetId,
                        amount: item.amount,
                        description: item.description,
                        date: Timestamp.fromDate(new Date(item.date)),
                        isReconciled: false
                    }));
                }
            }
            await Promise.all(batch);
            initialConfig?.onSaved?.();
            onClose();
        } catch (e) {
            console.error(e);
            alert('儲存失敗');
        } finally {
            setLoading(false);
        }
    };

    const handleImageChange = (e: any) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onloadend = () => setImagePreview(reader.result as string);
            reader.readAsDataURL(file);
        }
    };

    const handleFileChange = (e: any) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (event) => {
                if (event.target?.result) {
                    setTextInput(event.target.result as string);
                }
            };
            reader.readAsText(file);
        }
    };

    return (
        <div className={styles.overlay} {...chrome}>
            <div className={`${styles.content} max-w-2xl`}>
                <div className="flex justify-between items-center mb-4">
                    <h3 className="font-bold text-xl flex items-center gap-2"><Sparkles className="text-indigo-500" /> AI 批次匯入</h3>
                    <button onClick={onClose}><X size={20} /></button>
                </div>
                {parsedItems.length === 0 ? (
                    <div className="space-y-4">
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <label className={styles.label}>匯入目標</label>
                                <select className={styles.input} value={target} onChange={e => setTarget(e.target.value as any)}>
                                    <option value="ledger">記帳 (Ledger)</option>
                                    <option value="bank">銀行 (Bank)</option>
                                    <option value="card">信用卡 (Card)</option>
                                </select>
                            </div>
                            <div>
                                {target === 'bank' && (
                                    <>
                                        <label className={styles.label}>選擇帳戶</label>
                                        <select className={styles.input} value={targetId} onChange={e => setTargetId(e.target.value)}>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
                                    </>
                                )}
                                {target === 'card' && (
                                    <>
                                        <label className={styles.label}>選擇卡片</label>
                                        <select className={styles.input} value={targetId} onChange={e => setTargetId(e.target.value)}>{creditCards.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                                    </>
                                )}
                            </div>
                        </div>
                        <div className="flex bg-slate-100 p-1 rounded-xl">
                            <button onClick={() => setMode('text')} className={`flex-1 py-2 rounded-lg text-sm font-bold flex justify-center gap-2 ${mode === 'text' ? 'bg-white shadow text-indigo-600' : 'text-slate-400'}`}><FileText size={16} /> 文字貼上</button>
                            <button onClick={() => setMode('file')} className={`flex-1 py-2 rounded-lg text-sm font-bold flex justify-center gap-2 ${mode === 'file' ? 'bg-white shadow text-indigo-600' : 'text-slate-400'}`}><FileSpreadsheet size={16} /> CSV/檔案</button>
                            <button onClick={() => setMode('image')} className={`flex-1 py-2 rounded-lg text-sm font-bold flex justify-center gap-2 ${mode === 'image' ? 'bg-white shadow text-indigo-600' : 'text-slate-400'}`}><ImageIcon size={16} /> 圖片掃描</button>
                        </div>

                        {mode === 'text' && (
                            <textarea className="w-full h-40 p-3 border rounded-xl text-sm" placeholder={`貼上文字內容...\n例如: 1/15 午餐 120\n1/15 計程車 250`} value={textInput} onChange={e => setTextInput(e.target.value)}></textarea>
                        )}

                        {mode === 'file' && (
                            <div className="border-2 border-dashed border-indigo-200 rounded-xl p-8 flex flex-col items-center justify-center bg-indigo-50/50 relative hover:bg-indigo-50 transition-colors">
                                <FileSpreadsheet size={48} className="text-indigo-400 mb-3" />
                                <div className="text-sm font-bold text-indigo-600 mb-1">上傳 CSV 或純文字檔</div>
                                <div className="text-xs text-slate-400 mb-4">支援台灣雲端發票匯出格式</div>
                                {textInput ? (
                                    <div className="w-full bg-white p-3 rounded border text-xs text-slate-600 max-h-32 overflow-hidden relative">
                                        <div className="absolute inset-0 bg-gradient-to-b from-transparent to-white/90"></div>
                                        {textInput.slice(0, 200)}...
                                    </div>
                                ) : (
                                    <span className="text-xs bg-white px-3 py-1 rounded-full border shadow-sm text-slate-500">選擇檔案...</span>
                                )}
                                <input type="file" accept=".csv,.txt" className="absolute inset-0 opacity-0 cursor-pointer" onChange={handleFileChange} />
                            </div>
                        )}

                        {mode === 'image' && (
                            <div className="border-2 border-dashed rounded-xl p-6 flex flex-col items-center justify-center bg-slate-50 relative">
                                {imagePreview ? <div className="text-center"><img src={imagePreview} className="max-h-40 rounded object-contain mx-auto" />{initialConfig?.images?.length > 1 && <div className="text-xs text-slate-500 mt-2">PDF 已轉成 {initialConfig.images.length} 頁圖片，會全部送出分析</div>}</div> : <div className="text-slate-400 text-center"><Camera size={32} className="mx-auto mb-2" /><span className="text-xs">點擊上傳照片</span></div>}
                                <input type="file" accept="image/*" className="absolute inset-0 opacity-0 cursor-pointer" onChange={handleImageChange} />
                            </div>
                        )}
                        <button onClick={handleAnalyze} disabled={loading} className={styles.btnPrimary}>{loading ? <Loader2 className="animate-spin" /> : 'AI 智慧分析'}</button>
                    </div>
                ) : (
                    <div className="space-y-4">
                        <div className="flex justify-between items-center">
                            <div className="text-sm text-slate-500">解析結果 ({parsedItems.length} 筆)</div>
                            <div className="flex gap-3 items-center">
                                {target === 'ledger' && (
                                    <select onChange={(e) => {
                                        if (e.target.value) {
                                            setParsedItems(parsedItems.map(p => ({ ...p, currency: e.target.value })));
                                            e.target.value = ""; // Reset after selection
                                        }
                                    }} className="text-xs bg-slate-100 text-slate-600 border border-slate-200 rounded p-1 outline-none">
                                        <option value="">批次套用幣別...</option>
                                        {ALLOWED_CURRENCIES.map(c => <option key={c} value={c}>{`全部套用 ${c}`}</option>)}
                                    </select>
                                )}
                                <button onClick={() => setParsedItems([])} className="text-sm text-indigo-600 font-bold hover:text-indigo-800 transition-colors">重新上傳</button>
                            </div>
                        </div>
                        <div className="max-h-[50vh] overflow-y-auto space-y-2">
                            {parsedItems.map((item, idx) => (
                                <div key={item.id} className={`flex items-center gap-3 p-3 rounded-xl border ${item.isDuplicate ? 'bg-amber-50 border-amber-200' : item.isAnomaly ? 'bg-red-50 border-red-200' : 'bg-white border-slate-200'}`}>
                                    <button onClick={() => { const newItems = [...parsedItems]; newItems[idx].selected = !newItems[idx].selected; setParsedItems(newItems); }}>
                                        {item.selected ? <CheckSquare className="text-indigo-600" /> : <Square className="text-slate-300" />}
                                    </button>
                                    <div className="flex-1">
                                        <div className="flex justify-between">
                                            <input value={item.description} onChange={e => { const n = [...parsedItems]; n[idx].description = e.target.value; setParsedItems(n) }} className="font-bold text-slate-800 text-sm bg-transparent border-b border-transparent focus:border-indigo-300 outline-none w-full" />
                                            <div className="flex items-center gap-1 text-slate-500">
                                                {item.isDuplicate && <span title="重複資料" className="cursor-help"><AlertTriangle size={14} className="text-amber-500" /></span>}
                                                {item.isAnomaly && <span title="數值異常 (大額或未來日期)" className="cursor-help"><AlertCircle size={14} className="text-red-500" /></span>}
                                                <input type="number" value={item.amount} onChange={e => { const n = [...parsedItems]; n[idx].amount = parseFloat(e.target.value); setParsedItems(n) }} className="font-bold text-indigo-600 text-right w-20 bg-transparent border-b border-transparent focus:border-indigo-300 outline-none" />
                                            </div>
                                        </div>
                                        <div className="flex gap-2 mt-1">
                                            <input type="date" value={item.date} onChange={e => { const n = [...parsedItems]; n[idx].date = e.target.value; setParsedItems(n) }} className="text-xs text-slate-400 bg-transparent" />
                                            {target === 'ledger' && (<select value={item.category} onChange={e => { const n = [...parsedItems]; n[idx].category = e.target.value; setParsedItems(n) }} className="text-xs bg-slate-100 rounded px-1 max-w-[80px]">{categories.map((c: any) => <option key={c.id} value={c.name}>{c.name}</option>)}</select>)}
                                            {(target === 'bank' || target === 'ledger') && (<select value={item.type} onChange={e => { const n = [...parsedItems]; n[idx].type = e.target.value; setParsedItems(n) }} className="text-xs bg-slate-100 rounded px-1">{target === 'ledger' ? <><option value="expense">支出</option><option value="income">收入</option></> : <><option value="out">支出</option><option value="in">收入</option></>}</select>)}
                                            {target === 'card' && initialConfig?.cardMap && (<select value={item.cardId || targetId} onChange={e => { const n = [...parsedItems]; n[idx].cardId = e.target.value; setParsedItems(n) }} className="text-xs bg-slate-100 rounded px-1 max-w-[120px]">{creditCards.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>)}
                                            {target === 'ledger' && (<select value={item.currency || 'TWD'} onChange={e => { const n = [...parsedItems]; n[idx].currency = e.target.value; setParsedItems(n) }} className="text-xs bg-slate-100 rounded px-1">{ALLOWED_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}</select>)}
                                        </div>
                                    </div>
                                    <button onClick={() => { setParsedItems(parsedItems.filter((_, i) => i !== idx)) }} className="text-slate-300 hover:text-red-500"><Trash2 size={16} /></button>
                                </div>
                            ))}
                        </div>
                        <button onClick={handleSave} disabled={loading} className={styles.btnPrimary}>{loading ? <Loader2 className="animate-spin" /> : `確認匯入 (${parsedItems.filter(i => i.selected).length} 筆)`}</button>
                    </div>
                )}
            </div>
        </div>
    )
}
