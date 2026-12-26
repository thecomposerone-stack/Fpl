// FPL EDGE — Zero-Cookie One-Tap Companion Sync & Approval Bridge
// Runs strictly in memory with 128-bit random short-lived tokens (10-minute TTL).
// No FPL passwords or session cookies are ever accepted, stored, or transmitted to this server.
// The user's own browser on https://fantasy.premierleague.com performs all official requests
// using their residential IP and existing logged-in session, ONLY after clicking "موافق".

import crypto from 'crypto';
import type { ManagerBundle, ManagerPick } from '../src/types/fpl.ts';

export type CompanionMode = 'sync' | 'apply_lineup' | 'apply_transfers';

export interface CompanionLineupPick {
  element: number;
  position: number;
  is_captain: boolean;
  is_vice_captain: boolean;
}

export interface CompanionTransferItem {
  element_in: number;
  element_out: number;
  purchase_price: number;
  selling_price: number;
  inName?: string;
  outName?: string;
}

export interface CompanionPlan {
  mode: CompanionMode;
  entryId?: number;
  event?: number;
  picks?: CompanionLineupPick[];
  transfers?: CompanionTransferItem[];
  summaryText: string;
}

interface CompanionSession {
  token: string;
  createdAt: number;
  expiresAt: number;
  mode: CompanionMode;
  status: 'waiting' | 'ready' | 'applied' | 'cancelled';
  plan?: CompanionPlan;
  syncedBundle?: ManagerBundle;
  appliedResult?: { ok: boolean; message: string; at: string };
}

const SESSION_TTL_MS = 10 * 60 * 1000;
const MAX_SESSIONS = 200;
const sessions = new Map<string, CompanionSession>();

function purgeExpired(): void {
  const now = Date.now();
  for (const [k, s] of sessions.entries()) {
    if (s.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
}

export function createCompanionSession(mode: CompanionMode, plan?: CompanionPlan): CompanionSession {
  purgeExpired();
  const token = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  const sess: CompanionSession = {
    token,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    mode,
    status: 'waiting',
    plan,
  };
  sessions.set(token, sess);
  return sess;
}

export function getCompanionSession(token: string): CompanionSession | null {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const sess = sessions.get(token);
  if (!sess) return null;
  if (sess.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return sess;
}

export function consumeCompanionSession(token: string): void {
  if (/^[a-f0-9]{32}$/.test(token)) sessions.delete(token);
}

function nSafe(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function optSafe(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function sanitizeText(v: unknown, maxLen: number, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  return v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, maxLen) || fallback;
}

/** Validates and normalizes a ManagerBundle pushed from the user's browser on FPL. */
export function sanitizeCompanionBundle(raw: unknown): ManagerBundle | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const entry = (obj.entry || {}) as Record<string, unknown>;
  const picksPayload = (obj.picksPayload || {}) as Record<string, unknown>;
  const histPayload = (obj.historyPayload || {}) as Record<string, unknown>;

  const entryId = Math.round(nSafe(entry.id || obj.entryId));
  if (!Number.isInteger(entryId) || entryId <= 0 || entryId > 100_000_000) return null;

  const rawPicks = Array.isArray(picksPayload.picks)
    ? picksPayload.picks
    : Array.isArray(obj.picks)
    ? obj.picks
    : [];
  if (rawPicks.length !== 15) return null;

  const seen = new Set<number>();
  const picks: ManagerPick[] = [];
  for (let i = 0; i < rawPicks.length; i++) {
    const pk = rawPicks[i] as Record<string, unknown>;
    const element = Math.round(nSafe(pk.element));
    const position = Math.round(nSafe(pk.position, i + 1));
    if (!Number.isInteger(element) || element <= 0 || seen.has(element)) return null;
    if (!Number.isInteger(position) || position < 1 || position > 15) return null;
    seen.add(element);
    picks.push({
      element,
      position,
      multiplier: Math.max(0, Math.min(3, Math.round(nSafe(pk.multiplier, position <= 11 ? 1 : 0)))),
      isCaptain: Boolean(pk.is_captain ?? pk.isCaptain),
      isViceCaptain: Boolean(pk.is_vice_captain ?? pk.isViceCaptain),
      sellingPrice: optSafe(pk.selling_price) !== null ? Number((nSafe(pk.selling_price) / 10).toFixed(1)) : undefined,
      purchasePrice: optSafe(pk.purchase_price) !== null ? Number((nSafe(pk.purchase_price) / 10).toFixed(1)) : undefined,
    });
  }

  const rawCurrent = Array.isArray(histPayload.current) ? histPayload.current.slice(0, 38) : [];
  const history = rawCurrent.map((hRaw) => {
    const h = (hRaw || {}) as Record<string, unknown>;
    return {
      event: Math.max(1, Math.min(38, Math.round(nSafe(h.event)))),
      points: Math.round(nSafe(h.points)),
      totalPoints: Math.round(nSafe(h.total_points)),
      rank: optSafe(h.rank),
      overallRank: optSafe(h.overall_rank),
      bank: Number((nSafe(h.bank) / 10).toFixed(1)),
      value: Number((nSafe(h.value) / 10).toFixed(1)),
      eventTransfers: Math.round(nSafe(h.event_transfers)),
      eventTransfersCost: Math.round(nSafe(h.event_transfers_cost)),
      pointsOnBench: Math.round(nSafe(h.points_on_bench)),
    };
  });

  const rawChips = Array.isArray(histPayload.chips) ? histPayload.chips.slice(0, 12) : [];
  const chips = rawChips.map((cRaw) => {
    const c = (cRaw || {}) as Record<string, unknown>;
    return {
      name: sanitizeText(c.name, 24),
      event: Math.max(1, Math.min(38, Math.round(nSafe(c.event)))),
      time: sanitizeText(c.time, 40),
    };
  });

  const entryHist = (picksPayload.entry_history || {}) as Record<string, unknown>;
  const picksGw = Math.max(1, Math.min(38, Math.round(nSafe(entry.current_event || entryHist.event || obj.picksGw, 1))));
  const bankRaw = optSafe(entryHist.bank) ?? optSafe(entry.last_deadline_bank) ?? 0;
  const valRaw = optSafe(entryHist.value) ?? optSafe(entry.last_deadline_value) ?? 1000;
  const lastDeadlineValue = Number((valRaw / 10).toFixed(1));
  const lastDeadlineBank = Number((bankRaw / 10).toFixed(1));
  const freeTransfers = Math.max(
    1,
    Math.min(5, Math.round(nSafe(obj.freeTransfersEstimate, 1)))
  );

  const playerFullName = sanitizeText(
    `${sanitizeText(entry.player_first_name, 40)} ${sanitizeText(entry.player_last_name, 40)}`.trim(),
    80,
    `Manager #${entryId}`
  );

  return {
    profile: {
      id: entryId,
      name: sanitizeText(entry.name, 80, `Team #${entryId}`),
      playerName: playerFullName,
      overallPoints: Math.round(nSafe(entry.summary_overall_points)),
      overallRank: optSafe(entry.summary_overall_rank),
      eventPoints: Math.round(nSafe(entry.summary_event_points)),
      eventRank: optSafe(entry.summary_event_rank),
      lastDeadlineValue,
      lastDeadlineBank,
      totalTransfers: Math.round(nSafe(entry.last_deadline_total_transfers)),
      currentGw: picksGw,
    },
    history,
    chips,
    picks,
    activeChip: typeof picksPayload.active_chip === 'string' ? sanitizeText(picksPayload.active_chip, 24) : null,
    freeTransfersEstimate: freeTransfers,
    picksGw,
  };
}

/**
 * Generates a safe, self-contained one-tap javascript: bookmarklet that runs strictly
 * inside the user's logged-in https://fantasy.premierleague.com browser tab.
 * It NEVER reads cookies/passwords, shows an explicit Arabic [موافق] confirmation card,
 * and pushes only sanitized squad data (or applies an approved lineup/transfer plan).
 */
export function buildCompanionBookmarklet(appOrigin: string, token: string): string {
  const safeOrigin = appOrigin.replace(/\/+$/, '');
  const safeToken = token.replace(/[^a-f0-9]/g, '');
  const code = `(async()=>{if(!location.hostname.endsWith('fantasy.premierleague.com')){alert('افتح موقع fantasy.premierleague.com أولاً وسجّل دخولك ثم اضغط الزر.');return;}const O=${JSON.stringify(safeOrigin)},T=${JSON.stringify(safeToken)};const j=async(u,opt)=>{const r=await fetch(u,{credentials:'include',...opt});if(!r.ok)throw new Error('HTTP '+r.status);return r.json();};const d=document.createElement('div');d.dir='rtl';d.style.cssText='position:fixed;inset:16px 16px auto;z-index:2147483647;max-width:420px;margin:auto;background:#0B0F14;color:#F8FAFC;border:1px solid #10B981;border-radius:16px;padding:16px;font:600 13px/1.6 system-ui,sans-serif;box-shadow:0 20px 50px rgba(0,0,0,.65);text-align:right';d.textContent='جاري التحقق من حسابك على FPL...';document.body.appendChild(d);const btn=(txt,bg,fg,fn)=>{const b=document.createElement('button');b.textContent=txt;b.style.cssText='margin-top:10px;margin-left:8px;padding:10px 16px;border:0;border-radius:10px;font:800 13px system-ui;cursor:pointer;background:'+bg+';color:'+fg;b.onclick=fn;return b;};try{const planRes=await fetch(O+'/api/fpl/companion/plan/'+T);const planData=await planRes.json();if(!planRes.ok)throw new Error(planData.message||'انتهت صلاحية رابط المزامنة');const me=await j('/api/me/');const eid=me&&me.player&&me.player.entry;if(!eid)throw new Error('سجّل دخولك في موقع FPL أولاً ثم اضغط الزر.');const entry=await j('/api/entry/'+eid+'/');const gw=entry.current_event||1;let ft=1;try{const mt=await j('/api/my-team/'+eid+'/');if(mt&&mt.transfers&&typeof mt.transfers.limit==='number')ft=Math.max(1,mt.transfers.limit-(mt.transfers.made||0));}catch(e){}const [hist,picks]=await Promise.all([j('/api/entry/'+eid+'/history/'),j('/api/entry/'+eid+'/event/'+gw+'/picks/')]);d.textContent='';const h=document.createElement('div');h.style.cssText='font-weight:900;color:#10B981;margin-bottom:6px';h.textContent=planData.mode==='apply_lineup'?'FPL EDGE · موافقة رفع التشكيلة':'FPL EDGE · موافقة المزامنة الحية';d.appendChild(h);const p=document.createElement('div');p.textContent=planData.mode==='apply_lineup'?(planData.summaryText||'تطبيق التشكيلة والشارة على فريقك #'+eid):('تم العثور على فريقك: '+(entry.name||('#'+eid))+' · جولة '+gw+'. اضغط موافق لإرسال التشكيلة دون مشاركة كلمة المرور أو الكوكيز.');d.appendChild(p);const ok=btn('موافق وتنفيذ الآن','#10B981','#05140E',async()=>{ok.disabled=true;ok.textContent='جاري التنفيذ...';try{if(planData.mode==='apply_lineup'&&Array.isArray(planData.picks)){await j('/api/my-team/'+eid+'/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({picks:planData.picks,chip:null})});await fetch(O+'/api/fpl/companion/ack/'+T,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ok:true,message:'تم رفع التشكيلة بنجاح إلى خادم FPL'})});d.textContent='✅ تم رفع التشكيلة بنجاح إلى خادم اللعبة!';}else{const pr=await fetch(O+'/api/fpl/companion/push/'+T,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entry,historyPayload:hist,picksPayload:picks,freeTransfersEstimate:ft})});if(!pr.ok)throw new Error('تعذر الإرسال إلى FPL EDGE');d.textContent='✅ تمت المزامنة! ارجع الآن لتطبيق FPL EDGE ستجد فريقك محملاً بالكامل.';}setTimeout(()=>d.remove(),2600);}catch(err){d.textContent='❌ '+(err&&err.message||'حدث خطأ');d.appendChild(btn('إغلاق','#1F2937','#F8FAFC',()=>d.remove()));}});d.appendChild(ok);d.appendChild(btn('إلغاء','#1F2937','#F8FAFC',()=>d.remove()));}catch(err){d.textContent='❌ '+(err&&err.message||'تعذر القراءة من FPL');d.appendChild(btn('إغلاق','#1F2937','#F8FAFC',()=>d.remove()));}})();`;
  return `javascript:${code}`;
}
