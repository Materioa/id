<svelte:head><title>Forms & Wizards</title></svelte:head>

<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { makeAdminRequest } from '$lib/api/admin';
  import { runPreviewMagic } from '$lib/utils/magicPreview';
  import { addToast } from '$lib/stores/toast';
  import { HugeiconsIcon } from '@hugeicons/svelte';
  import { MagicWand01Icon, Add01Icon, Delete01Icon, Edit01Icon, SaveIcon, RefreshIcon, ViewIcon, CheckmarkCircle01Icon, Comment01Icon, Mail01Icon, Tick01Icon, LowSignalIcon, MediumSignalIcon, FullSignalIcon } from '@hugeicons/core-free-icons';
  import { Sparkles, Bot, Send, Copy, Check, MessageSquare, User, Mail, RefreshCw } from 'lucide-svelte';
  import Modal from '$lib/components/Modal.svelte';
  import ConfirmModal from '$lib/components/ConfirmModal.svelte';
  import Dropdown from '$lib/components/Dropdown.svelte';
  import BudLogo from '@materio/ui/components/BudLogo.svelte';

  function getCookie(name: string): string | null {
    if (typeof document === 'undefined') return null;
    const cookies = document.cookie ? document.cookie.split('; ') : [];
    for (const c of cookies) {
      const [k, ...v] = c.split('=');
      if (k.trim() === name) return decodeURIComponent(v.join('='));
    }
    return null;
  }

  function setCookie(name: string, value: string) {
    if (typeof document === 'undefined') return;
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; SameSite=Lax`;
  }

  function getPriorityInfo(item: any): { level: 'high' | 'medium' | 'low'; label: string; icon: any; colorClass: string } | null {
    if (!item) return null;
    const raw = item.raw || item;
    const sev = String(raw?.severity || '').toLowerCase();
    const isImp = Boolean(raw?.isImportant);

    if (sev === 'critical' || isImp) {
      return { level: 'high', label: 'High Priority', icon: FullSignalIcon, colorClass: 'text-red-500' };
    }
    if (sev === 'major') {
      return { level: 'medium', label: 'Medium Priority', icon: MediumSignalIcon, colorClass: 'text-amber-500' };
    }
    if (sev === 'minor' || sev === 'cosmetic' || item.source === 'bug' || raw?.affectedArea) {
      return { level: 'low', label: 'Low Priority', icon: LowSignalIcon, colorClass: 'text-emerald-500' };
    }
    return null;
  }

  type Field = { name: string; label: string; type: string; required?: boolean; options?: any[]; placeholder?: string; hint?: string; minLength?: number; maxLength?: number; accept?: string };
  type Step = { id: string; type: string; title: string; subtitle?: string; content?: string[]; description?: string };
  type NudgeConfig = { image?: string; primaryLabel?: string; primaryAction?: 'link' | 'tab' | 'form' | 'intent' | 'dismiss'; primaryTarget?: string; dismissLabel?: string; hint?: string };
  type Doc = {
    id: string; kind: 'popup' | 'interview' | 'nudge'; type?: string | null; title: string; description: string; icon: string;
    context: string; published?: boolean; fields: Field[]; steps: Step[];
    confirmations: { name: string; label: string; required?: boolean }[];
    submitButton: { text: string; icon: string };
    fileUpload?: any; requiresAuth?: boolean; legacy?: string | null;
    interview: { openingQuestion: string; introTitle?: string; introBody?: string; privacyNote?: string; tone?: string; showReview?: boolean; systemPrompt: string; skipAllowed: boolean; asyncSubmit: boolean; completeMessage: string };
    triggers: { examTypes: string[]; autoShow: boolean };
    nudge?: NudgeConfig;
    magicJs?: string; magicEnabled?: boolean; trackingId?: string; trackViews?: boolean;
    updatedAt?: string;
  };
  type Response = { id: string; formId: string; kind?: string; sessionId?: string; userId?: string; username?: string; userEmail?: string; values?: Record<string, string>; skipped?: string[]; status?: string; reviewed?: boolean; examContext?: any; caseNumber?: string; updatedAt?: string };
  type Session = { id: string; sessionId?: string; formId: string; status?: string; messages?: { role: string; content: string }[]; extracted?: Record<string, string>; updatedAt?: string };
  type Row = { key: string; source: 'chat' | 'popup' | 'bug'; id: string; formId: string; excerpt: string; status: string; reviewed: boolean; email: string; date: string; answers: [string, string][]; skipped: string[]; files: any[]; who: [string, string][]; raw: any };
  const REVIEW_STATUS = ['Reviewed', 'Replied', 'Uploaded', 'Invalid', 'Duplicate', 'Needs reply'];
  const bulkStatusOptions = REVIEW_STATUS.map((s) => ({ value: s, label: s }));
  let bulkSelectedStatus = $state('');
  const HANDLED_STATUSES = ['reviewed', 'replied', 'resolved', 'closed', 'invalid', 'duplicate'];
  function isFresh(r: { reviewed?: boolean; status?: string }) {
    if (r.reviewed) return false;
    const s = String(r.status || '').toLowerCase().trim();
    if (HANDLED_STATUSES.includes(s)) return false;
    return true;
  }
  type Rule = { id: string; enabled: boolean; formId: string; trigger: { type: string; delay: number; conditions: { minVisits: number; minDaysSinceFirstVisit: number; pages: string[]; excludePages: string[]; userType: string } }; frequency: string; customFrequencyHours: any; showOn: string; startDate: any; endDate: any; priority: number };

  let docs = $state<Doc[]>([]);
  let sessions = $state<Session[]>([]);
  let responses = $state<Response[]>([]);
  let submissions = $state<any[]>([]);
  let bugs = $state<any[]>([]);
  let templates = $state<Doc[]>([]);
  const DEFAULT_EMAIL_UPDATE_NUDGE = {
    enabled: true,
    title: 'Terms Updated',
    message: 'Our terms just changed and you need to update your materio id email',
    inputPlaceholder: 'Enter your personal email',
    confirmButtonText: 'Confirm',
    laterButtonText: 'Later',
    remindLaterDays: 3
  };
  let activity = $state<{ enabled: boolean; activities: Rule[]; settings: any; emailUpdateNudge: typeof DEFAULT_EMAIL_UPDATE_NUDGE }>({
    enabled: true,
    activities: [],
    settings: {},
    emailUpdateNudge: { ...DEFAULT_EMAIL_UPDATE_NUDGE }
  });
  let isSavingNudge = $state(false);
  let showNudgeEditor = $state(false);
  let nudgeEditorTab = $state<'basics' | 'preview'>('basics');

  let activeTab = $state<'popups' | 'nudges' | 'interviews' | 'responses'>('popups');
  let search = $state('');
  let statusFilter = $state<'all' | 'live' | 'draft'>('all');
  let isLoading = $state(true);
  let isSaving = $state(false);

  let showEditor = $state(false);
  let pickStep = $state<'pick' | 'edit'>('pick');
  let editorTab = $state('basics');
  let editing = $state<Doc | null>(null);
  let editingRule = $state<Rule | null>(null);
  let isNew = $state(false);
  let deleteTarget = $state<Doc | null>(null);
  let confirmDeleteOpen = $state(false);
  let deleteResponseTarget = $state<Row | null>(null);
  let confirmDeleteResponseOpen = $state(false);
  let detailResponse = $state<Row | null>(null);
  let detailOpen = $state(false);
  let previewDoc = $state<Doc | null>(null);
  let previewOpen = $state(false);

  // Bulk selection for answers
  let selectedAnswerKeys = $state<string[]>([]);
  let confirmBulkDeleteOpen = $state(false);
  let isBulkProcessing = $state(false);

  // Direct in-modal email sender
  let directEmailOpen = $state(false);
  let directEmailSubject = $state('');
  let directEmailBody = $state('');
  let directSenderEmail = $state('support@getmaterio.app');
  let directEmailMarkReviewed = $state(true);
  let isSendingDirectEmail = $state(false);

  // Full-Blown Support Ticketing & Thread System State
  let supportModalOpen = $state(false);
  let activeTicketRow = $state<Row | null>(null);
  let threadLoading = $state(false);
  let threadMessages = $state<any[]>([]);
  let activeCaseNumber = $state<string>('');
  let ticketStatus = $state<string>('open');
  let isCustomTicketStatus = $state<boolean>(false);
  let isSavingTicketStatus = $state<boolean>(false);
  let ticketAssignedTo = $state<string>('');
  let ticketIsImportant = $state<boolean>(false);
  let ticketReplySubject = $state<string>('');
  let ticketReplyBody = $state<string>('');
  let isSendingTicketReply = $state<boolean>(false);
  let isDraftingAi = $state<boolean>(false);
  let isEnhancingAi = $state<boolean>(false);
  let aiProviderChoice = $state<'auto' | 'google-ai' | 'nvidia-nim'>('auto');
  let forwardOption = $state<string>('none');
  let customForwardEmail = $state<string>('');
  let isBatchTriageLoading = $state<boolean>(false);
  let isSingleTriageLoading = $state<boolean>(false);
  let copiedCaseNumber = $state<boolean>(false);
  let confirmDiscardCaseOpen = $state<boolean>(false);
  let isDiscardingCase = $state<boolean>(false);

  // Live Magic preview (magic tab): re-runs the author's code against the
  // mock below as they type, so effects show here before anything is saved.
  let magicRootEl: HTMLElement | null = $state(null);
  let magicOverlayEl: HTMLElement | null = $state(null);
  let magicCleanup: (() => void) | null = null;
  let magicError = $state('');
  $effect(() => {
    const tab = editorTab;
    const doc = editing;
    const code = doc?.magicJs || '';
    const enabled = doc?.magicEnabled ?? false;
    if (tab !== 'magic' || !doc || !enabled || !code.trim()) { magicError = ''; return; }
    const timer = setTimeout(() => {
      tick().then(() => {
        try { if (typeof magicCleanup === 'function') magicCleanup(); } catch {}
        magicCleanup = null;
        const overlay = magicOverlayEl;
        const root = magicRootEl;
        if (!overlay || !root) return;
        const { cleanup, error } = runPreviewMagic(code, {
          root, overlay, data: doc, id: doc.id || 'preview',
          title: doc.title || 'Preview', kind: doc.kind, stage: 'open', formData: {}
        });
        magicCleanup = cleanup;
        magicError = error || '';
      });
    }, 500);
    return () => {
      clearTimeout(timer);
      try { if (typeof magicCleanup === 'function') magicCleanup(); } catch {}
      magicCleanup = null;
    };
  });

  const contexts = ['general', 'viva', 'practical', 'recruiting', 'curation'];
  const fieldTypes = ['text', 'textarea', 'email', 'select', 'rating', 'file'];

  function normKind(t: any): 'popup' | 'interview' | 'nudge' {
    if (t?.kind === 'interview') return 'interview';
    if (t?.kind === 'nudge') return 'nudge';
    return 'popup';
  }

  async function load() {
    isLoading = true;
    try {
      const data: any = await makeAdminRequest('forms', 'GET');
      docs = (data.forms || []).map((f: any) => ({ ...f, kind: normKind(f) }));
      sessions = data.sessions || [];
      responses = data.responses || [];
      submissions = data.submissions || [];
      bugs = data.bugs || [];
      templates = (data.templates || []).map((t: any) => ({ ...t, kind: normKind(t) }));
      if (data.activity) activity = {
        enabled: data.activity.enabled !== false,
        activities: data.activity.activities || [],
        settings: data.activity.settings || {},
        emailUpdateNudge: { ...DEFAULT_EMAIL_UPDATE_NUDGE, ...(data.activity.emailUpdateNudge || {}) }
      };
      const savedSec = getCookie('admin_forms_section');
      const savedExists = savedSec && (
        docs.some((d) => d.id === savedSec) ||
        responses.some((r) => r.formId === savedSec) ||
        submissions.some((s) => s.formType === savedSec) ||
        (savedSec === 'bug-report' && bugs.length > 0)
      );

      if (savedExists) {
        selectedSection = savedSec;
      } else if (!selectedSection) {
        const first = docs.find((d) => responses.some((r) => r.formId === d.id) || submissions.some((s) => s.formType === d.id))?.id;
        selectedSection = first || (bugs.length ? 'bug-report' : '');
      }
    } catch (e: any) { addToast(e.message || 'Unable to load', 'error'); }
    finally { isLoading = false; }
  }

  onMount(() => {
    const savedTab = getCookie('admin_forms_tab');
    if (savedTab === 'popups' || savedTab === 'interviews' || savedTab === 'responses') {
      activeTab = savedTab;
    }
    const savedSec = getCookie('admin_forms_section');
    if (savedSec) {
      selectedSection = savedSec;
    }
    load();
  });

  $effect(() => {
    if (typeof document !== 'undefined' && activeTab) {
      setCookie('admin_forms_tab', activeTab);
    }
  });

  $effect(() => {
    if (typeof document !== 'undefined' && selectedSection) {
      setCookie('admin_forms_section', selectedSection);
    }
  });

  let wantKind = $derived(activeTab === 'interviews' ? 'interview' : activeTab === 'nudges' ? 'nudge' : 'popup');
  let visibleDocs = $derived.by(() => docs.filter((d) => {
    if (d.kind !== wantKind) return false;
    if (statusFilter === 'live' && d.published !== true) return false;
    if (statusFilter === 'draft' && d.published === true) return false;
    if (search && !(d.title + ' ' + d.description).toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }));
  let allRows = $derived.by<Row[]>(() => {
    const rows: Row[] = [];
    const filesOf = (obj: any) => Array.isArray(obj?.files) ? obj.files : [];
    for (const r of responses) {
      if (!r.formId) continue;
      const vals = r.values || {};
      const ans = Object.entries(vals).map(([k, v]) => [fieldLabel(r.formId, k), String(v)] as [string, string]);
      const who: [string, string][] = [];
      if (r.username) who.push(['Name', String(r.username)]);
      who.push(['Signed in', r.userId ? 'Yes' : 'No']);
      if (r.userId) who.push(['Account ID', String(r.userId)]);
      if (r.sessionId) who.push(['Chat session', String(r.sessionId)]);
      rows.push({ key: `chat-${r.id}`, source: 'chat', id: r.id, formId: r.formId, excerpt: ans.length ? `${ans[0][0]}: ${ans[0][1]}`.slice(0, 120) : 'No answers yet', status: r.status || 'done', reviewed: r.reviewed === true, email: String(vals.email || vals.contact || r.userEmail || ''), date: r.updatedAt || '', answers: ans, skipped: r.skipped || [], files: filesOf(vals), who, raw: r });
    }
    for (const s of submissions) {
      if (!s.formType) continue;
      const d = s.data || {};
      const ans = Object.entries(d).filter(([k]) => k !== 'files').map(([k, v]) => [fieldLabel(s.formType, k), typeof v === 'object' ? JSON.stringify(v) : String(v)] as [string, string]);
      const u = s.user || {};
      const who: [string, string][] = [];
      if (u.displayName || u.username) who.push(['Name', String(u.displayName || u.username)]);
      who.push(['Signed in', u.type === 'authenticated' ? 'Yes' : 'No']);
      if (u.githubUsername) who.push(['GitHub', String(u.githubUsername)]);
      if (u.userId) who.push(['Account ID', String(u.userId)]);
      rows.push({ key: `popup-${s.id}`, source: 'popup', id: s.id, formId: s.formType, excerpt: ans.length ? `${ans[0][0]}: ${ans[0][1]}`.slice(0, 120) : 'No answers yet', status: s.status || 'pending', reviewed: s.reviewed === true, email: String(u.email || d.email || ''), date: s.submittedAt || '', answers: ans, skipped: [], files: filesOf(d), who, raw: s });
    }
    for (const b of bugs) {
      const who: [string, string][] = [];
      const hasEmail = Boolean(b.email && String(b.email).trim() && String(b.email).includes('@'));
      if (b.caseNumber && hasEmail) who.push(['Case #', String(b.caseNumber)]);
      if (b.assignedTo) who.push(['Assigned', String(b.assignedTo)]);
      if (b.meta?.sessionId) who.push(['Session', String(b.meta.sessionId)]);
      rows.push({ key: `bug-${b.id}`, source: 'bug', id: b.id, formId: 'bug-report', excerpt: b.title ? `Title: ${b.title}`.slice(0, 120) : 'No answers yet', status: b.status || 'open', reviewed: b.reviewed === true, email: String(b.email || ''), date: b.reportedAt || '', answers: [['Title', String(b.title || '')], ['Severity', String(b.severity || '')], ['Area', String(b.affectedArea || '')], ['What happened', String(b.description || '')], ['Steps', String(b.stepsToReproduce || '—')]], skipped: [], files: [], who, raw: b });
    }
    return rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  });
  let filesOnly = $state(false);
  let selectedSection = $state('');
  let statusSel = $state('');
  let customStatus = $state('');
  let sections = $derived.by(() => {
    const ids: string[] = [];
    for (const d of docs) if (d.id) ids.push(d.id);
    for (const r of allRows) if (r.formId && !ids.includes(r.formId)) ids.push(r.formId);
    return ids.map((id) => {
      const mine = allRows.filter((r) => r.formId === id);
      const doc = docs.find((d) => d.id === id);
      const kind = doc ? (doc.kind === 'popup' ? 'Pop-up' : 'Chat') : (mine[0]?.source === 'bug' ? 'Bug report' : mine[0]?.source === 'chat' ? 'Chat' : 'Pop-up');
      return { id, title: docTitle(id), kind, total: mine.length, fresh: mine.filter((r) => isFresh(r)).length, rows: mine.filter((r) => !filesOnly || r.files.length > 0) };
    }).filter((s) => s.total > 0);
  });
  let newCounts = $derived.by(() => {
    const m = new Map<string, number>();
    for (const r of allRows) {
      if (isFresh(r)) m.set(r.formId, (m.get(r.formId) || 0) + 1);
    }
    return m;
  });
  let visibleSectionRows = $derived.by(() => {
    const sec = sections.find((s) => s.id === selectedSection) || sections[0];
    if (!sec) return [];
    return sec.rows;
  });
  let totalNew = $derived([...newCounts.values()].reduce((a, b) => a + b, 0));
  let popupTemplates = $derived(templates.filter((t) => t.kind === 'popup'));
  let interviewTemplates = $derived(templates.filter((t) => t.kind === 'interview'));

  function blankDoc(kind: 'popup' | 'interview' | 'nudge'): Doc {
    return {
      id: `${kind}-${Date.now()}`, kind,
      title: kind === 'popup' ? 'New pop-up' : kind === 'nudge' ? 'New nudge card' : 'New chat interview',
      description: '', icon: '', context: 'general', published: false,
      fields: kind === 'nudge' ? [] : [{ name: 'response', label: 'Response', type: 'textarea', required: true }],
      steps: kind === 'popup' ? [{ id: 'cover', type: 'cover', title: 'Welcome', subtitle: 'A couple of quick questions' }] : [],
      confirmations: [],
      submitButton: { text: kind === 'popup' ? 'Submit' : kind === 'nudge' ? 'Open' : 'Send', icon: '' },
      fileUpload: { enabled: false },
      requiresAuth: false,
      legacy: null,
      interview: { openingQuestion: '', introTitle: '', introBody: '', privacyNote: '', tone: '', showReview: true, systemPrompt: '', skipAllowed: true, asyncSubmit: true, completeMessage: 'Thanks — your response has been recorded.' },
      triggers: { examTypes: [], autoShow: false },
      nudge: kind === 'nudge' ? { image: '/assets/img/greet.webp', primaryLabel: 'Open', primaryAction: 'link', primaryTarget: '', dismissLabel: 'Dismiss', hint: '' } : undefined,
      magicJs: '', magicEnabled: false, trackingId: '', trackViews: true
    };
  }

  function openCreate() { pickStep = 'pick'; editing = null; editorTab = 'basics'; showEditor = true; }
  function plain<T>(v: T): T {
    // $state proxies can't go through structuredClone directly — snapshot first.
    try {
      const snap = $state.snapshot(v);
      return JSON.parse(JSON.stringify(snap));
    } catch (e: any) {
      addToast('Could not open this entry', 'error');
      throw e;
    }
  }
  function chooseTemplate(t: Doc) {
    try {
      const base = blankDoc(t.kind);
      editing = { ...base, ...plain(t), id: t.id, published: false };
      editingRule = (editing.kind === 'popup' || editing.kind === 'nudge') ? defaultRule(editing.id) : null;
      isNew = true; pickStep = 'edit'; editorTab = 'basics';
    } catch { /* toasted in plain() */ }
  }
  function chooseBlank(kind: 'popup' | 'interview' | 'nudge') {
    editing = blankDoc(kind);
    editingRule = (kind === 'popup' || kind === 'nudge') ? defaultRule(editing.id) : null;
    isNew = true; pickStep = 'edit'; editorTab = 'basics';
  }
  function editDoc(d: Doc) {
    try {
      editing = plain({ steps: [], confirmations: [], submitButton: { text: 'Submit', icon: '' }, fileUpload: { enabled: false }, requiresAuth: false, legacy: null, interview: { openingQuestion: '', introTitle: '', introBody: '', privacyNote: '', tone: '', showReview: true, systemPrompt: '', skipAllowed: true, asyncSubmit: true, completeMessage: '' }, triggers: { examTypes: [], autoShow: false }, nudge: d.kind === 'nudge' ? { image: '/assets/img/greet.webp', primaryLabel: 'Open', primaryAction: 'link', primaryTarget: '', dismissLabel: 'Dismiss', hint: '' } : undefined, magicJs: '', magicEnabled: false, trackingId: '', trackViews: true, ...plain(d) });
      // Backfill for docs saved before these keys existed
      if (typeof editing.magicJs !== 'string') editing.magicJs = '';
      if (typeof editing.trackingId !== 'string') editing.trackingId = '';
      if (editing.trackViews === undefined) editing.trackViews = true;
      if (editing.kind === 'nudge') {
        editing.nudge = { image: '/assets/img/greet.webp', primaryLabel: 'Open', primaryAction: 'link', primaryTarget: '', dismissLabel: 'Dismiss', hint: '', ...(editing.nudge || {}) };
      }
      editing.interview.introTitle ??= '';
      editing.interview.introBody ??= '';
      editing.interview.privacyNote ??= '';
      editing.interview.tone ??= '';
      if (editing.interview.showReview === undefined) editing.interview.showReview = true;
      editingRule = (editing.kind === 'popup' || editing.kind === 'nudge') ? plain(autoRule(editing.id) || defaultRule(editing.id)) : null;
      isNew = false; pickStep = 'edit'; editorTab = 'basics'; showEditor = true;
    } catch { /* toasted in plain() */ }
  }
  function closeEditor() { showEditor = false; editing = null; }

  async function save() {
    if (!editing) return;
    if (!editing.id.trim() || !editing.title.trim()) { addToast('Add a title and an ID first', 'error'); return; }
    if (editing.kind !== 'nudge' && !editing.fields.length && editing.type !== 'login-injector' && editing.id !== 'materio-id-login') { addToast('Add at least one question', 'error'); return; }
    isSaving = true;
    try {
      await makeAdminRequest('forms', 'POST', editing);
      if ((editing.kind === 'popup' || editing.kind === 'nudge') && editingRule) {
        editingRule.formId = editing.id;
        // One rule per pop-up/nudge: drop any other rule pointing at the same form
        // so two schedules can never fight over (and double-fire) it.
        activity.activities = activity.activities.filter((r) => r.formId !== editing.id || r.id === editingRule!.id);
        const i = activity.activities.findIndex((r) => r.id === editingRule!.id);
        if (i >= 0) activity.activities[i] = editingRule;
        else activity.activities.push(editingRule);
        await makeAdminRequest('forms', 'POST', { scope: 'activity', enabled: activity.enabled, activities: activity.activities, settings: activity.settings, emailUpdateNudge: activity.emailUpdateNudge });
      }
      addToast(isNew ? 'Created' : 'Saved', 'success');
      closeEditor(); await load();
    } catch (e: any) { addToast(e.message || 'Unable to save', 'error'); }
    finally { isSaving = false; }
  }

  async function togglePublish(d: Doc) {
    try {
      await makeAdminRequest('forms', 'PATCH', { id: d.id, published: !d.published });
      addToast(d.published ? 'Taken offline' : 'Now live', 'success');
      await load();
    } catch (e: any) { addToast(e.message || 'Unable to update', 'error'); }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await makeAdminRequest(`forms?id=${encodeURIComponent(deleteTarget.id)}`, 'DELETE');
      addToast('Deleted', 'success');
      deleteTarget = null; await load();
    } catch (e: any) { addToast(e.message || 'Unable to delete', 'error'); }
  }

  async function confirmDeleteResponse() {
    if (!deleteResponseTarget) return;
    try {
      const map = { chat: 'responses', popup: 'submissions', bug: 'bugs' } as const;
      await makeAdminRequest(`forms?source=${map[deleteResponseTarget.source]}&responseId=${encodeURIComponent(deleteResponseTarget.id)}`, 'DELETE');
      const id = deleteResponseTarget.id;
      if (deleteResponseTarget.source === 'chat') responses = responses.filter((x: any) => x.id !== id);
      else if (deleteResponseTarget.source === 'popup') submissions = submissions.filter((x: any) => x.id !== id);
      else bugs = bugs.filter((x: any) => x.id !== id);
      addToast('Answer deleted', 'success');
      deleteResponseTarget = null; detailResponse = null;
    } catch (e: any) { addToast(e.message || 'Unable to delete', 'error'); }
  }

  async function markReviewed(row: Row, status = 'Reviewed') {
    try {
      const map = { chat: 'responses', popup: 'submissions', bug: 'bugs' } as const;
      await makeAdminRequest('forms', 'PATCH', { review: { source: map[row.source], id: row.id, status } });
      const stamp = { status, reviewed: true, reviewedAt: new Date().toISOString() };
      if (row.source === 'chat') { const it: any = responses.find((x: any) => x.id === row.id); if (it) Object.assign(it, stamp); responses = [...responses]; }
      else if (row.source === 'popup') { const it: any = submissions.find((x: any) => x.id === row.id); if (it) Object.assign(it, stamp); submissions = [...submissions]; }
      else { const it: any = bugs.find((x: any) => x.id === row.id); if (it) Object.assign(it, stamp); bugs = [...bugs]; }
      addToast(`Marked as ${status.toLowerCase()}`, 'success');
    } catch (e: any) { addToast(e.message || 'Unable to update', 'error'); }
  }

  let allVisibleSelected = $derived(
    visibleSectionRows.length > 0 &&
    visibleSectionRows.every((r) => selectedAnswerKeys.includes(r.key))
  );

  function toggleSelectAllVisible() {
    if (allVisibleSelected) {
      const visibleKeys = new Set(visibleSectionRows.map((r) => r.key));
      selectedAnswerKeys = selectedAnswerKeys.filter((k) => !visibleKeys.has(k));
    } else {
      const toAdd = visibleSectionRows.map((r) => r.key);
      selectedAnswerKeys = Array.from(new Set([...selectedAnswerKeys, ...toAdd]));
    }
  }

  function toggleSelectRow(key: string) {
    if (selectedAnswerKeys.includes(key)) {
      selectedAnswerKeys = selectedAnswerKeys.filter((k) => k !== key);
    } else {
      selectedAnswerKeys = [...selectedAnswerKeys, key];
    }
  }

  async function applyBulkStatus(status = 'Reviewed') {
    const selectedRows = allRows.filter((r) => selectedAnswerKeys.includes(r.key));
    if (!selectedRows.length) return;
    isBulkProcessing = true;
    try {
      const map = { chat: 'responses', popup: 'submissions', bug: 'bugs' } as const;
      const items = selectedRows.map((r) => ({ source: map[r.source], id: r.id }));
      await makeAdminRequest('forms', 'PATCH', { bulkReview: { items, status } });
      const stamp = { status, reviewed: true, reviewedAt: new Date().toISOString() };
      for (const row of selectedRows) {
        if (row.source === 'chat') {
          const it: any = responses.find((x: any) => x.id === row.id);
          if (it) Object.assign(it, stamp);
        } else if (row.source === 'popup') {
          const it: any = submissions.find((x: any) => x.id === row.id);
          if (it) Object.assign(it, stamp);
        } else {
          const it: any = bugs.find((x: any) => x.id === row.id);
          if (it) Object.assign(it, stamp);
        }
      }
      responses = [...responses];
      submissions = [...submissions];
      bugs = [...bugs];
      addToast(`${selectedRows.length} answers marked as ${status.toLowerCase()}`, 'success');
      selectedAnswerKeys = [];
    } catch (e: any) {
      addToast(e.message || 'Unable to update status', 'error');
    } finally {
      isBulkProcessing = false;
      bulkSelectedStatus = '';
    }
  }

  async function confirmBulkDelete() {
    const selectedRows = allRows.filter((r) => selectedAnswerKeys.includes(r.key));
    if (!selectedRows.length) return;
    isBulkProcessing = true;
    try {
      const map = { chat: 'responses', popup: 'submissions', bug: 'bugs' } as const;
      const bulkDelete = selectedRows.map((r) => ({ source: map[r.source], id: r.id }));
      await makeAdminRequest('forms', 'DELETE', { bulkDelete });
      const chatIds = new Set(selectedRows.filter((r) => r.source === 'chat').map((r) => r.id));
      const popupIds = new Set(selectedRows.filter((r) => r.source === 'popup').map((r) => r.id));
      const bugIds = new Set(selectedRows.filter((r) => r.source === 'bug').map((r) => r.id));
      responses = responses.filter((x: any) => !chatIds.has(x.id));
      submissions = submissions.filter((x: any) => !popupIds.has(x.id));
      bugs = bugs.filter((x: any) => !bugIds.has(x.id));
      addToast(`${selectedRows.length} answers deleted`, 'success');
      selectedAnswerKeys = [];
      confirmBulkDeleteOpen = false;
    } catch (e: any) {
      addToast(e.message || 'Unable to delete answers', 'error');
    } finally {
      isBulkProcessing = false;
    }
  }

  const TICKET_STATUS_OPTIONS = [
    { value: 'open', label: 'Open' },
    { value: 'Replied', label: 'Replied' },
    { value: 'In Progress', label: 'In Progress' },
    { value: 'Waiting on Customer', label: 'Waiting on Customer' },
    { value: 'Resolved', label: 'Resolved' },
    { value: 'Closed', label: 'Closed' },
    { value: '__custom__', label: 'Custom status...' }
  ];

  function normalizeTicketStatus(s: string): string {
    const raw = (s || '').trim();
    const lower = raw.toLowerCase().replace(/_/g, ' ');
    if (lower === 'in progress') return 'In Progress';
    if (lower === 'waiting customer' || lower === 'waiting on customer') return 'Waiting on Customer';
    if (lower === 'replied') return 'Replied';
    if (lower === 'resolved') return 'Resolved';
    if (lower === 'closed') return 'Closed';
    if (lower === 'open') return 'open';
    if (lower === 'reviewed') return 'Reviewed';
    return raw || 'open';
  }

  function getDropdownStatusValue(s: string): string {
    const norm = normalizeTicketStatus(s);
    const found = TICKET_STATUS_OPTIONS.find((o) => o.value.toLowerCase() === norm.toLowerCase());
    return found ? found.value : '__custom__';
  }

  async function updateTicketStatus(newStatus: string) {
    if (!activeTicketRow || !newStatus?.trim()) return;
    const cleanStatus = newStatus.trim();
    ticketStatus = cleanStatus;
    if (activeTicketRow.raw) {
      activeTicketRow.raw.status = cleanStatus;
    }
    activeTicketRow.status = cleanStatus;
    isSavingTicketStatus = true;
    try {
      await markReviewed(activeTicketRow, cleanStatus);
      if (activeCaseNumber) {
        await makeAdminRequest('support/thread', 'PATCH', {
          caseNumber: activeCaseNumber,
          responseId: activeTicketRow.id,
          status: cleanStatus
        }).catch(() => {});
      }
    } finally {
      isSavingTicketStatus = false;
    }
  }

  function getResolvedForwardEmail(): string | null {
    if (forwardOption === 'none') return null;
    if (forwardOption === 'custom') {
      const email = customForwardEmail.trim();
      return email.includes('@') ? email : null;
    }
    return forwardOption;
  }

  function isTicketCategory(formId?: string, source?: string): boolean {
    if (source === 'bug' || formId === 'bug-report') return true;
    const fid = (formId || '').toLowerCase().trim();
    if (fid.includes('bug') || fid.includes('feedback') || fid === 'satisfaction') return true;
    const title = docTitle(formId || '').toLowerCase();
    if (title.includes('bug') || title.includes('feedback')) return true;
    return false;
  }

  async function enhanceTypedResponseWithAi() {
    if (!activeTicketRow) return;
    const current = ticketReplyBody.trim();
    if (!current) {
      addToast('Type a reply message first to enhance with AI', 'info');
      return;
    }
    isEnhancingAi = true;
    try {
      const bodyWithoutCase = current.replace(/^Case Number:\s*\d+\s*/i, '').trim();
      const res: any = await makeAdminRequest('support/draft', 'POST', {
        thread: threadMessages,
        caseNumber: activeCaseNumber,
        reporterName: activeTicketRow.who.find((w) => w[0] === 'Name')?.[1],
        reporterEmail: activeTicketRow.email,
        instruction: `The support agent wrote this draft response: "${bodyWithoutCase}". Enhance and rewrite this response to be exceptionally clear, reassuring, polite, and professionally worded, while strictly preserving all facts, solutions, and context the agent provided. Keep it concise. Never shout uppercase words. Sign off with: Braun,\nMaterio Support`,
        provider: 'auto'
      });
      if (res.draft) {
        let cleanDraft = res.draft.replace(/^Case Number:\s*\d+\s*/i, '').trim();
        ticketReplyBody = cleanDraft;
        addToast('Response enhanced with AI!', 'success');
      }
    } catch (e: any) {
      addToast(e.message || 'Failed to enhance response', 'error');
    } finally {
      isEnhancingAi = false;
    }
  }

  async function openSupportThread(row: Row) {
    const hasEmail = Boolean(row.email && row.email.trim() && row.email.includes('@'));
    if (!isTicketCategory(row.formId, row.source) || !hasEmail) {
      detailResponse = row;
      statusSel = '';
      customStatus = '';
      directEmailOpen = false;
      detailOpen = true;
      return;
    }
    activeTicketRow = row;
    activeCaseNumber = (hasEmail ? row.raw?.caseNumber : '') || '';
    if (!activeCaseNumber && hasEmail) {
      activeCaseNumber = String(Math.floor(10000000 + Math.random() * 90000000));
      if (row.raw) row.raw.caseNumber = activeCaseNumber;
    }
    const curStatus = row.raw?.status || row.status || 'open';
    ticketStatus = normalizeTicketStatus(curStatus);
    isCustomTicketStatus = getDropdownStatusValue(ticketStatus) === '__custom__';
    ticketAssignedTo = row.raw?.assignedTo || (row.raw?.isImportant ? 'jinansh@getmaterio.app' : 'support@getmaterio.app');
    ticketIsImportant = row.raw?.isImportant || row.raw?.severity === 'critical' || row.raw?.severity === 'major';
    ticketReplySubject = `[${activeCaseNumber}] Re: ${(row.raw?.title || 'Support Update').trim()}`;
    ticketReplyBody = '';
    forwardOption = ticketIsImportant ? 'jinansh@getmaterio.app' : 'none';
    customForwardEmail = '';
    threadMessages = [];
    supportModalOpen = true;
    await loadThread(row);
  }

  function openDirectEmail(row: Row) {
    if (isTicketCategory(row.formId, row.source)) {
      openSupportThread(row);
    } else {
      detailResponse = row;
      statusSel = '';
      customStatus = '';
      directEmailOpen = false;
      detailOpen = true;
    }
  }

  async function loadThread(row: Row) {
    threadLoading = true;
    try {
      const cNum = activeCaseNumber || row.raw?.caseNumber || '';
      const data: any = await makeAdminRequest(`support/thread?responseId=${row.id}&email=${encodeURIComponent(row.email)}&caseNumber=${cNum}`, 'GET');
      threadMessages = data.messages || [];
      if (data.caseNumber) {
        activeCaseNumber = data.caseNumber;
        if (threadMessages.length > 0) {
          const lastMsg = threadMessages[threadMessages.length - 1];
          let cleanSubj = (lastMsg.subject || row.raw?.title || 'Support Update').trim();
          cleanSubj = cleanSubj.replace(/\bRe:\s*/gi, '').replace(/\s+/g, ' ').trim();
          if (data.caseNumber && !cleanSubj.includes(data.caseNumber)) {
            ticketReplySubject = `Re: [Case Number: ${data.caseNumber}] ${cleanSubj}`;
          } else {
            ticketReplySubject = `Re: ${cleanSubj}`;
          }
        } else {
          ticketReplySubject = `Re: [Case Number: ${data.caseNumber}] ${(row.raw?.title || 'Support Update').trim()}`;
        }
        if (row.raw) row.raw.caseNumber = data.caseNumber;
      }
      if (data.bug) {
        if (data.bug.status) {
          ticketStatus = normalizeTicketStatus(data.bug.status);
          isCustomTicketStatus = getDropdownStatusValue(ticketStatus) === '__custom__';
        }
        ticketAssignedTo = data.bug.assignedTo || ticketAssignedTo;
        ticketIsImportant = data.bug.isImportant ?? ticketIsImportant;
        if (row.raw) {
          row.raw.severity = data.bug.severity || row.raw.severity;
          row.raw.isImportant = data.bug.isImportant ?? row.raw.isImportant;
        }
      }
    } catch (e: any) {
      addToast(e.message || 'Failed to load conversation thread', 'error');
    } finally {
      threadLoading = false;
    }
  }

  async function sendTicketReply() {
    if (!activeTicketRow || !activeTicketRow.email) {
      addToast('Recipient email required', 'error');
      return;
    }
    if (!ticketReplyBody.trim()) {
      addToast('Please enter a reply message', 'error');
      return;
    }
    isSendingTicketReply = true;
    try {
      let sendBody = ticketReplyBody.trim();
      if (activeCaseNumber && !sendBody.toLowerCase().startsWith('case number:')) {
        sendBody = `Case Number: ${activeCaseNumber}\n\n${sendBody}`;
      }

      const forwardTarget = getResolvedForwardEmail();
      const res: any = await makeAdminRequest('support/reply', 'POST', {
        caseNumber: activeCaseNumber,
        responseId: activeTicketRow.id,
        to: activeTicketRow.email,
        subject: ticketReplySubject.trim(),
        text: sendBody,
        status: ticketStatus,
        forwardTo: forwardTarget || undefined,
        forwardToJinansh: forwardTarget === 'jinansh@getmaterio.app'
      });
      addToast('Reply sent successfully', 'success');
      threadMessages = [
        ...threadMessages,
        {
          id: res.id || String(Date.now()),
          direction: 'sent',
          from: 'Materio Support <support@getmaterio.app>',
          to: activeTicketRow.email,
          subject: ticketReplySubject.trim(),
          text: sendBody,
          isAiGenerated: false,
          createdAt: new Date().toISOString()
        }
      ];
      ticketReplyBody = '';
      if (activeTicketRow.raw) activeTicketRow.raw.status = ticketStatus;
      activeTicketRow.status = ticketStatus;
      await updateTicketStatus(ticketStatus);
    } catch (e: any) {
      addToast(e.message || 'Failed to send reply', 'error');
    } finally {
      isSendingTicketReply = false;
    }
  }

  async function draftWithAi(instruction?: string) {
    if (!activeTicketRow) return;
    isDraftingAi = true;
    try {
      const res: any = await makeAdminRequest('support/draft', 'POST', {
        thread: threadMessages,
        caseNumber: activeCaseNumber,
        reporterName: activeTicketRow.who.find((w) => w[0] === 'Name')?.[1],
        reporterEmail: activeTicketRow.email,
        instruction,
        provider: 'auto'
      });
      ticketReplyBody = res.draft;
      addToast('Draft generated with AI', 'success');
    } catch (e: any) {
      addToast(e.message || 'Failed to generate AI draft', 'error');
    } finally {
      isDraftingAi = false;
    }
  }

  async function triggerSingleTriage() {
    if (!activeTicketRow) return;
    isSingleTriageLoading = true;
    try {
      const res: any = await makeAdminRequest('support/auto-triage', 'POST', {
        bugId: activeTicketRow.id,
        force: true
      });
      if (res.caseNumber) {
        activeCaseNumber = res.caseNumber;
        if (activeTicketRow.raw) activeTicketRow.raw.caseNumber = res.caseNumber;
      }
      addToast('Automated AI reply dispatched to customer!', 'success');
      await loadThread(activeTicketRow);
      await load();
    } catch (e: any) {
      addToast(e.message || 'Auto-triage failed', 'error');
    } finally {
      isSingleTriageLoading = false;
    }
  }

  async function triggerBatchTriage() {
    isBatchTriageLoading = true;
    try {
      const res: any = await makeAdminRequest('support/auto-triage', 'POST', {});
      addToast(`Processed ${res.processed || 0} pending bug reports with AI!`, 'success');
      await load();
    } catch (e: any) {
      addToast(e.message || 'Batch triage failed', 'error');
    } finally {
      isBatchTriageLoading = false;
    }
  }

  async function confirmDiscardCase() {
    if (!activeTicketRow) return;
    const row = activeTicketRow;
    const cNum = activeCaseNumber || row.raw?.caseNumber || '';
    isDiscardingCase = true;
    try {
      await makeAdminRequest(`support/thread?caseNumber=${encodeURIComponent(cNum)}&responseId=${encodeURIComponent(row.id)}`, 'DELETE');
      if (row.raw) {
        delete row.raw.caseNumber;
        row.raw.ticketCreated = false;
      }
      row.who = row.who.filter(([k]) => k !== 'Case #');
      const b = bugs.find((x: any) => x.id === row.id || x._id === row.id);
      if (b) { delete b.caseNumber; b.ticketCreated = false; bugs = [...bugs]; }
      const s = submissions.find((x: any) => x.id === row.id || x._id === row.id);
      if (s) { delete s.caseNumber; submissions = [...submissions]; }
      const r: any = responses.find((x: any) => x.id === row.id || x._id === row.id);
      if (r) { delete r.caseNumber; responses = [...responses]; }
      addToast(`Case #${cNum || ''} discarded`, 'success');
      supportModalOpen = false;
      confirmDiscardCaseOpen = false;
      activeTicketRow = null;
      activeCaseNumber = '';
      await load();
    } catch (e: any) {
      addToast(e.message || 'Failed to discard case', 'error');
    } finally {
      isDiscardingCase = false;
    }
  }

  let expandedQuotes = $state<Record<string, boolean>>({});

  function getMessageQuotes(msg: any): { clean: string; quote: string | null } {
    if (msg.quotedText) return { clean: msg.text, quote: msg.quotedText };
    if (!msg.text) return { clean: '', quote: null };
    const norm = msg.text.replace(/\r\n/g, '\n');
    const m = norm.match(/\n\s*(?:On\s+[\s\S]+?wrote:|-----Original Message-----|From:[^\n]+\nSent:[^\n]+)[\s\S]*$/i);
    if (m && typeof m.index === 'number') {
      const clean = norm.slice(0, m.index).trim();
      const quote = norm.slice(m.index).trim();
      if (clean) return { clean, quote };
    }
    const bq = norm.match(/\n(?:\s*>[^\n]*\n*)+$/);
    if (bq && typeof bq.index === 'number') {
      const clean = norm.slice(0, bq.index).trim();
      const quote = norm.slice(bq.index).trim();
      if (clean) return { clean, quote };
    }
    return { clean: msg.text, quote: null };
  }

  function copyCaseNumber(val: string) {
    try {
      navigator.clipboard?.writeText(val);
      copiedCaseNumber = true;
      setTimeout(() => (copiedCaseNumber = false), 2000);
      addToast('Case number copied to clipboard', 'success');
    } catch {}
  }

  function copyInterviewLink(d: Doc) {
    const link = `/interviewer?form=${encodeURIComponent(d.id)}`;
    try { navigator.clipboard?.writeText(link); addToast('Link copied', 'success'); }
    catch { addToast(link, 'success'); }
  }

  function sessionFor(row: Row) { return row.source === 'chat' ? sessions.find((s) => (s.sessionId || s.id) === row.raw.sessionId) : null; }
  function statusLabel(s: string) { return s === 'reviewed' ? 'Reviewed' : s === 'Replied' || s === 'replied' ? 'Replied' : s === 'completed' || s === 'done' ? 'Done' : s === 'in_progress' ? 'In progress' : s === 'pending' ? 'New' : s === 'open' ? 'Open' : s || 'Done'; }
  function answerCount(id: string) {
    return responses.filter((r) => r.formId === id).length + submissions.filter((s) => s.formType === id).length + (id === 'bug-report' ? bugs.length : 0);
  }
  function fieldLabel(formId: string, key: string) {
    if (!key) return 'Answer';
    const f = docs.find((d) => d.id === formId)?.fields.find((x) => x.name === key);
    if (f?.label) return f.label;
    return key.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
  function docTitle(id: string) {
    if (!id) return 'Untitled form';
    const known = docs.find((d) => d.id === id)?.title || templates.find((t) => t.id === id)?.title;
    if (known) return known;
    if (id === 'bug-report') return 'Bug reports';
    return id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
  function openAnswers(id: string) {
    activeTab = 'responses';
    selectedSection = id;
    setCookie('admin_forms_tab', 'responses');
    setCookie('admin_forms_section', id);
  }
  function timeAgo(iso?: string) {
    if (!iso) return '';
    const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (mins < 60) return `${mins}m ago`;
    if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
    return `${Math.round(mins / 1440)}d ago`;
  }

  function addField() {
    if (!editing) return;
    editing.fields = [...editing.fields, { name: `question${editing.fields.length + 1}`, label: 'New question', type: 'text', required: false }];
  }
  function addStep() {
    if (!editing) return;
    editing.steps = [...editing.steps, { id: `page-${editing.steps.length + 1}`, type: 'info', title: 'New page' }];
  }
  function addConfirmation() {
    if (!editing) return;
    editing.confirmations = [...(editing.confirmations || []), { name: `confirm${(editing.confirmations || []).length + 1}`, label: 'I confirm this is accurate', required: true }];
  }
  function toggleExamType(t: string) {
    if (!editing) return;
    const cur = editing.triggers.examTypes || [];
    editing.triggers.examTypes = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t];
  }
  function optLabels(field: Field) { return (field.options || []).map((o) => typeof o === 'string' ? o : o.label).join(', '); }
  function setStringOptions(field: Field, raw: string) {
    field.options = raw.split(',').map((s) => s.trim()).filter(Boolean);
    editing = editing ? { ...editing } : editing;
  }
  function setObjectOptionLabel(field: Field, index: number, label: string) {
    const o: any = field.options![index];
    field.options![index] = typeof o === 'string' ? label : { ...o, label };
    editing = editing ? { ...editing } : editing;
  }

  const TONES = [
    { value: '', label: 'Default (warm and easy-going)' },
    { value: 'gentle', label: 'Gentle and reassuring' },
    { value: 'brisk', label: 'Brisk and to the point' },
    { value: 'encouraging', label: 'Encouraging and upbeat' },
    { value: 'plain', label: 'Plain and matter-of-fact' }
  ];

  const GUARDRAIL_PRESETS: Record<string, string> = {
    gentle: 'Be gentle and reassuring. If someone hesitates or says they are not sure, reassure them and offer the options again rather than pressing.',
    brisk: 'Keep it brisk. Acknowledge each answer in a few words and move straight to the next thing you need.',
    encouraging: 'Be encouraging and upbeat. Celebrate good answers briefly, then move on — never flatter more than once per message.',
    plain: 'Be plain and matter-of-fact. No filler praise, no small talk, just a friendly question at a time.'
  };

  function editorTabs(kind: string): [string, string][] {
    if (kind === 'popup') return [['basics', 'Basics'], ['questions', 'Questions'], ['pages', 'Welcome pages'], ['auto', 'Auto-show'], ['magic', 'Magic & Beacons'], ['preview', 'Preview']];
    if (kind === 'nudge') return [['basics', 'Basics'], ['nudge', 'Nudge card'], ['auto', 'When to show']];
    return [['basics', 'Basics'], ['questions', 'Questions'], ['conversation', 'Conversation'], ['guardrails', 'Guardrails'], ['magic', 'Magic & Beacons'], ['preview', 'Preview']];
  }

  async function saveEmailUpdateNudge(closeAfter = true) {
    isSavingNudge = true;
    try {
      await makeAdminRequest('forms', 'POST', {
        scope: 'activity',
        enabled: activity.enabled,
        activities: activity.activities,
        settings: activity.settings,
        emailUpdateNudge: activity.emailUpdateNudge
      });
      addToast('Email update nudge saved', 'success');
      if (closeAfter) showNudgeEditor = false;
    } catch (e: any) {
      addToast(e.message || 'Unable to save nudge settings', 'error');
    } finally {
      isSavingNudge = false;
    }
  }

  async function toggleNudgeEnabled() {
    activity.emailUpdateNudge.enabled = !activity.emailUpdateNudge.enabled;
    await saveEmailUpdateNudge(false);
  }

  function defaultRule(formId: string): Rule {
    return { id: `auto-${formId}`, enabled: false, formId, trigger: { type: 'pageLoad', delay: 3000, conditions: { minVisits: 1, minDaysSinceFirstVisit: 0, pages: [], excludePages: [], userType: 'any' } }, frequency: 'once', customFrequencyHours: null, showOn: 'all', startDate: null, endDate: null, priority: 10 };
  }
  function autoRule(formId: string) { return activity.activities.find((r) => r.formId === formId) || null; }
</script>

<div class="p-6 max-w-6xl mx-auto space-y-8 animate-in fade-in duration-300">
  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-6">
    <div>
      <h1 class="text-2xl sm:text-3xl font-serif font-normal tracking-tight">Forms & Wizards</h1>
      <p class="text-muted-foreground mt-1 text-sm">Pop-up wizards appear over the site. Chat interviews hold a conversation that fills itself in.</p>
    </div>
    <div class="flex gap-2">
      <button class="px-3 py-2.5 rounded-xl border border-border text-sm" onclick={load} title="Refresh"><HugeiconsIcon icon={RefreshIcon} size={15} /></button>
      <button class="px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm flex items-center gap-2 shadow-xs" onclick={openCreate}><HugeiconsIcon icon={Add01Icon} size={15} />New</button>
    </div>
  </div>

  <div class="flex items-center gap-2 p-1 bg-muted/40 rounded-xl w-fit max-w-full overflow-x-auto">
    <button onclick={() => activeTab = 'popups'} class="px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap {activeTab === 'popups' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}">Pop-up wizards</button>
    <button onclick={() => activeTab = 'nudges'} class="px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap {activeTab === 'nudges' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}">Nudge cards</button>
    <button onclick={() => activeTab = 'interviews'} class="px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap {activeTab === 'interviews' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}">Chat interviews</button>
    <button onclick={() => activeTab = 'responses'} class="px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap flex items-center gap-1.5 {activeTab === 'responses' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}">Answers{#if totalNew}<span class="newdot">{totalNew} new</span>{/if}</button>
  </div>

  {#if isLoading}
    <div class="py-16 text-center text-muted-foreground text-sm">Loading...</div>
  {:else if activeTab === 'responses'}
    {@const sec = sections.find((s) => s.id === selectedSection) || sections[0]}
    <div class="flex flex-col gap-3">
      <div class="flex items-center gap-2">
        <div class="flex items-center gap-2 p-1 bg-muted/40 rounded-xl max-w-full overflow-x-auto">
          {#each sections as s}
            <button onclick={() => selectedSection = s.id} class="px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap flex items-center gap-1.5 {sec && sec.id === s.id ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}">{s.title} <span class="opacity-70">{s.total}</span>{#if s.fresh}<span class="newdot">{s.fresh} new</span>{/if}</button>
          {/each}
        </div>
        <button onclick={() => filesOnly = !filesOnly} class="px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap {filesOnly ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'}">With files</button>
      </div>
    </div>
    {#if !sec}
      <div class="py-16 text-center text-muted-foreground text-sm border border-dashed border-border rounded-2xl">No answers yet. Once people respond, they appear here.</div>
    {:else}
      <div class="bg-card border border-border/60 rounded-2xl overflow-x-auto">
        <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border/50 bg-muted/20">
          <div class="flex items-center gap-2">
            <h3 class="font-semibold text-sm">{sec.title}</h3>
            <span class="badge">{sec.kind}</span>
            <span class="text-[11px] text-muted-foreground">{sec.total} answers</span>
          </div>
          {#if sec.id === 'bug-report' || sec.title?.toLowerCase().includes('bug')}
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ml-auto"
              onclick={triggerBatchTriage}
              disabled={isBatchTriageLoading}
              title="Automatically triage all pending bug reports with AI support replies"
            >
              <Sparkles class="size-3.5 {isBatchTriageLoading ? 'animate-spin' : ''}" />
              <span>{isBatchTriageLoading ? 'Auto-triaging with AI...' : 'Auto-Reply Pending (AI)'}</span>
            </button>
          {/if}
        </div>

        {#if selectedAnswerKeys.length > 0}
          <div class="flex items-center justify-between gap-3 px-4 py-2 border-b border-border/50 bg-muted/20 text-xs">
            <span class="font-medium text-foreground">{selectedAnswerKeys.length} selected</span>
            <div class="flex items-center gap-2">
              <div class="w-36">
                <Dropdown
                  compact
                  options={bulkStatusOptions}
                  bind:value={bulkSelectedStatus}
                  placeholder="Set status"
                  disabled={isBulkProcessing}
                  onchange={(val) => applyBulkStatus(val)}
                />
              </div>
              <button class="px-2.5 py-1 rounded-md border border-destructive/30 text-destructive hover:bg-destructive/10 transition-colors" onclick={() => confirmBulkDeleteOpen = true} disabled={isBulkProcessing}>
                Delete
              </button>
              <button class="text-muted-foreground hover:text-foreground text-xs ml-1" onclick={() => selectedAnswerKeys = []}>
                Cancel
              </button>
            </div>
          </div>
        {/if}

        {#if visibleSectionRows.length}
        <table class="w-full text-sm">
          <thead class="bg-muted/40 text-muted-foreground">
            <tr>
              <th class="p-3 w-10 text-center">
                <input
                  type="checkbox"
                  class="size-4 rounded accent-primary cursor-pointer align-middle"
                  checked={allVisibleSelected}
                  onchange={toggleSelectAllVisible}
                  title="Select all visible"
                />
              </th>
              <th class="text-left p-3 font-medium">Answer</th>
              <th class="text-left p-3 font-medium">Status</th>
              <th class="text-left p-3 font-medium">When</th>
              <th class="p-3"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border/50">
            {#each visibleSectionRows as r}
              {@const prio = getPriorityInfo(r)}
              <tr
                class="hover:bg-muted/20 {selectedAnswerKeys.includes(r.key) ? 'bg-primary/[0.04]' : ''} cursor-pointer transition-colors"
                onclick={(e) => {
                  if ((e.target as HTMLElement).closest('input[type="checkbox"], button, a')) return;
                  if (isTicketCategory(r.formId, r.source) && r.email && r.email.trim()) {
                    openSupportThread(r);
                  } else {
                    detailResponse = r; statusSel = ''; customStatus = ''; directEmailOpen = false; detailOpen = true;
                  }
                }}
              >
                <td class="p-3 text-center w-10">
                  <input
                    type="checkbox"
                    class="size-4 rounded accent-primary cursor-pointer align-middle"
                    checked={selectedAnswerKeys.includes(r.key)}
                    onchange={() => toggleSelectRow(r.key)}
                  />
                </td>
                <td class="p-3 max-w-md">
                  <div class="flex items-center gap-1.5">
                    {#if prio}
                      <span class="{prio.colorClass} shrink-0 inline-flex items-center" title={prio.label}>
                        <HugeiconsIcon icon={prio.icon} size={15} />
                      </span>
                    {/if}
                    {#if isTicketCategory(r.formId, r.source) && r.raw?.caseNumber}
                      <span class="font-mono text-xs text-muted-foreground font-medium shrink-0">
                        #{r.raw.caseNumber}
                      </span>
                    {/if}
                    <span class="block truncate text-muted-foreground">{r.excerpt}</span>
                  </div>
                  {#if r.files.length}<span class="badge">files: {r.files.length}</span>{/if}
                </td>
                <td class="p-3 whitespace-nowrap"><span class="badge">{statusLabel(r.status)}</span>{#if isFresh(r)}<span class="newdot ml-1">new</span>{/if}</td>
                <td class="p-3 text-muted-foreground text-xs whitespace-nowrap">{r.date ? new Date(r.date).toLocaleString() : ''}</td>
                <td class="p-3 rowactions">
                  <button class="iconbtn" title="View details" onclick={() => { detailResponse = r; statusSel = ''; customStatus = ''; directEmailOpen = false; detailOpen = true; }}><HugeiconsIcon icon={ViewIcon} size={15} /></button>
                  {#if isTicketCategory(r.formId, r.source) && r.email}
                    <button class="iconbtn text-primary" title="Open Support Thread & AI Replies" onclick={() => openSupportThread(r)}>
                      <HugeiconsIcon icon={Mail01Icon} size={15} />
                    </button>
                  {/if}
                  {#if isFresh(r)}<button class="iconbtn" title="Mark reviewed" onclick={() => markReviewed(r)}><HugeiconsIcon icon={Tick01Icon} size={15} /></button>{/if}
                  <button class="iconbtn danger" title="Delete" onclick={() => { deleteResponseTarget = r; confirmDeleteResponseOpen = true; }}><HugeiconsIcon icon={Delete01Icon} size={15} /></button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
        {:else}<p class="p-6 text-center text-muted-foreground text-xs">Nothing with files in this section.</p>{/if}
      </div>
    {/if}
  {:else}
    <div class="flex flex-wrap gap-3 items-center">
      <input class="filter grow min-w-40" placeholder="Search..." bind:value={search} />
      <div class="w-44"><Dropdown options={[{ value: 'all', label: 'All statuses' }, { value: 'live', label: 'Live' }, { value: 'draft', label: 'Drafts' }]} bind:value={statusFilter} /></div>
    </div>

    {#if visibleDocs.length === 0 && activeTab !== 'popups' && activeTab !== 'nudges'}
      <div class="py-16 text-center border border-dashed border-border rounded-2xl space-y-3">
        <p class="text-muted-foreground text-sm">{#if docs.length}Nothing matches. Try clearing the search.{:else}No interviews yet. Start from a template or a blank chat.{/if}</p>
        {#if !docs.length}<button class="px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm" onclick={openCreate}>Browse templates</button>{/if}
      </div>
    {:else}
      <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
        {#each visibleDocs as d}
          <article class="rounded-2xl border border-border/60 bg-background overflow-hidden flex flex-col">
            <div class="p-5 flex flex-col gap-2 grow">
              <div class="flex items-center gap-2">
                <span class={d.published ? 'live' : 'draft'}>{d.published ? 'Live' : 'Draft'}</span>
                {#if newCounts.get(d.id)}<span class="newdot">{newCounts.get(d.id)} new answers</span>{/if}
                {#if d.requiresAuth}<span class="badge">Sign-in needed</span>{/if}
                {#if d.legacy}<span class="badge">From main site</span>{/if}
              </div>
              <h3 class="font-semibold leading-snug">{d.title}</h3>
              <p class="text-xs text-muted-foreground line-clamp-2">{d.description || 'No description yet'}</p>
              <p class="text-[11px] text-muted-foreground">{d.fields.length} questions · {answerCount(d.id)} answers{#if d.updatedAt} · {timeAgo(d.updatedAt)}{/if}</p>
              <p class="text-[11px] flex gap-1.5 flex-wrap">
                {#if d.magicEnabled && d.magicJs}<span class="badge" title="Has Magic JS">magic</span>{/if}
                {#if d.trackingId}<span class="badge" title="Beacon: {d.trackingId}">beacon</span>{/if}
              </p>
              {#if d.kind === 'popup'}<p class="text-[11px] {autoRule(d.id)?.enabled ? 'text-emerald-700' : 'text-muted-foreground'}">{autoRule(d.id)?.enabled ? 'Pops up on its own' : 'Opens from buttons only'}</p>{/if}
            </div>
            <div class="flex items-center gap-1 px-4 py-3 border-t border-border/50">
              <button class="iconbtn" title="Edit" onclick={() => editDoc(d)}><HugeiconsIcon icon={Edit01Icon} size={15} /></button>
              <button class="iconbtn" title="Preview" onclick={() => { previewDoc = d; previewOpen = true; }}><HugeiconsIcon icon={ViewIcon} size={15} /></button>
              <button class="answersbtn" title="See answers" onclick={() => openAnswers(d.id)}><HugeiconsIcon icon={Comment01Icon} size={15} /><span>{answerCount(d.id)}</span></button>
              <button class="iconbtn" title={d.published ? 'Take offline' : 'Publish'} onclick={() => togglePublish(d)}><HugeiconsIcon icon={CheckmarkCircle01Icon} size={15} /></button>
              <button class="iconbtn danger ml-auto" title="Delete" onclick={() => { deleteTarget = d; confirmDeleteOpen = true; }}><HugeiconsIcon icon={Delete01Icon} size={15} /></button>
            </div>
          </article>
        {/each}
        {#if (activeTab === 'popups' || activeTab === 'nudges') && (!search.trim() || 'email update intent nudge terms'.includes(search.trim().toLowerCase())) && (statusFilter === 'all' || (statusFilter === 'live' && activity.emailUpdateNudge.enabled) || (statusFilter === 'draft' && !activity.emailUpdateNudge.enabled))}
          <article class="rounded-2xl border border-border/60 bg-background overflow-hidden flex flex-col">
            <div class="p-5 flex flex-col gap-2 grow">
              <div class="flex items-center gap-2">
                <span class={activity.emailUpdateNudge.enabled ? 'live' : 'draft'}>{activity.emailUpdateNudge.enabled ? 'Live' : 'Draft'}</span>
                <span class="badge">Intent card</span>
              </div>
              <h3 class="font-semibold leading-snug">{activity.emailUpdateNudge.title || 'Terms Updated'}</h3>
              <p class="text-xs text-muted-foreground line-clamp-2">{activity.emailUpdateNudge.message}</p>
              <p class="text-[11px] text-muted-foreground">Buttons: {activity.emailUpdateNudge.confirmButtonText || 'Confirm'} · {activity.emailUpdateNudge.laterButtonText || 'Later'}</p>
              <p class="text-[11px] {activity.emailUpdateNudge.enabled ? 'text-emerald-700' : 'text-muted-foreground'}">{activity.emailUpdateNudge.enabled ? 'Shows automatically on Materio' : 'Opens via Materio ID intent'}</p>
            </div>
            <div class="flex items-center gap-1 px-4 py-3 border-t border-border/50">
              <button class="iconbtn" title="Edit" onclick={() => { nudgeEditorTab = 'basics'; showNudgeEditor = true; }}><HugeiconsIcon icon={Edit01Icon} size={15} /></button>
              <button class="iconbtn" title="Preview" onclick={() => { nudgeEditorTab = 'preview'; showNudgeEditor = true; }}><HugeiconsIcon icon={ViewIcon} size={15} /></button>
              <button class="iconbtn" title={activity.emailUpdateNudge.enabled ? 'Turn off auto-show' : 'Turn on auto-show'} onclick={toggleNudgeEnabled}><HugeiconsIcon icon={CheckmarkCircle01Icon} size={15} /></button>
            </div>
          </article>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<Modal bind:isOpen={showNudgeEditor} title="Edit — Email Update Intent Nudge" onClose={() => showNudgeEditor = false} maxWidthClass="sm:max-w-2xl">
  <div class="tabs mb-4">
    <button type="button" class:on={nudgeEditorTab === 'basics'} onclick={() => nudgeEditorTab = 'basics'}>Basics</button>
    <button type="button" class:on={nudgeEditorTab === 'preview'} onclick={() => nudgeEditorTab = 'preview'}>Preview</button>
  </div>

  {#if nudgeEditorTab === 'basics'}
    <div class="space-y-4">
      <div class="rounded-xl border border-border/60 bg-muted/20 p-4 text-sm flex items-center gap-3">
        <input type="checkbox" bind:checked={activity.emailUpdateNudge.enabled} class="size-4" />
        <div>
          <b>Show automatically on Materio</b>
          <p class="text-xs text-muted-foreground m-0">When on, signed-in users who haven't updated their email via this card yet see it automatically. Once updated, the card locks and won't show again. When off, it only opens via the <code>update-email</code> intent.</p>
        </div>
      </div>
      <div class="grid sm:grid-cols-2 gap-4">
        <label class="fld">Card title
          <input type="text" bind:value={activity.emailUpdateNudge.title} placeholder="Terms Updated" />
        </label>
        <label class="fld">Email input placeholder
          <input type="text" bind:value={activity.emailUpdateNudge.inputPlaceholder} placeholder="Enter your personal email" />
        </label>
        <label class="fld sm:col-span-2">Message
          <textarea rows="3" bind:value={activity.emailUpdateNudge.message} placeholder="Our terms just changed and you need to update your materio id email"></textarea>
        </label>
        <label class="fld">Confirm button text
          <input type="text" bind:value={activity.emailUpdateNudge.confirmButtonText} placeholder="Confirm" />
        </label>
        <label class="fld">Later button text
          <input type="text" bind:value={activity.emailUpdateNudge.laterButtonText} placeholder="Later" />
        </label>
        <label class="fld">Remind again after (days)
          <input type="number" min="1" max="365" bind:value={activity.emailUpdateNudge.remindLaterDays} />
        </label>
      </div>
    </div>
  {:else}
    <div class="relative min-h-[260px] rounded-2xl border border-border/60 bg-muted/30 p-4 flex items-end justify-end overflow-hidden">
      <aside class="w-full max-w-[360px] grid grid-cols-[52px_1fr] gap-3 items-center p-3.5 rounded-[18px] border border-border/70 bg-background shadow-[0_8px_24px_-4px_rgba(0,0,0,0.12)] text-left">
        <div class="flex items-center justify-center">
          <BudLogo class="w-11 h-11 text-foreground" />
        </div>
        <div class="grid gap-1 min-w-0">
          <h4 class="m-0 font-serif text-[15px] font-semibold leading-tight text-foreground">{activity.emailUpdateNudge.title || 'Terms Updated'}</h4>
          <p class="m-0 text-[13px] leading-snug text-muted-foreground">{activity.emailUpdateNudge.message || 'Our terms just changed and you need to update your materio id email'}</p>
          <input
            type="email"
            disabled
            placeholder={activity.emailUpdateNudge.inputPlaceholder || 'Enter your personal email'}
            class="w-full mt-1.5 px-2.5 py-1.5 rounded-[10px] border border-border bg-muted/30 text-[12.5px] text-foreground placeholder:text-muted-foreground cursor-default"
          />
          <div class="flex items-center gap-2 flex-wrap mt-1">
            <span class="px-3 py-1 rounded-[10px] bg-[#ff6600] text-white text-[12px] font-semibold leading-snug">
              {activity.emailUpdateNudge.confirmButtonText || 'Confirm'}
            </span>
            <span class="px-3 py-1 rounded-[10px] border border-border text-foreground text-[12px] font-semibold leading-snug">
              {activity.emailUpdateNudge.laterButtonText || 'Later'}
            </span>
          </div>
        </div>
      </aside>
    </div>
    <p class="text-xs text-muted-foreground mt-2">Preview of how the bottom-right nudge card appears on Materio.</p>
  {/if}

  <div class="flex items-center justify-end gap-2 mt-6 pt-4 border-t border-border/50">
    <button type="button" class="px-4 py-2 rounded-xl border border-border text-xs font-medium" onclick={() => showNudgeEditor = false}>Cancel</button>
    <button type="button" class="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-medium disabled:opacity-60" disabled={isSavingNudge} onclick={() => saveEmailUpdateNudge(true)}>
      {isSavingNudge ? 'Saving...' : 'Save changes'}
    </button>
  </div>
</Modal>

<Modal bind:isOpen={showEditor} title={pickStep === 'pick' ? 'What do you want to make?' : isNew ? 'New entry' : `Edit — ${editing?.title || ''}`} onClose={closeEditor} maxWidthClass="sm:max-w-4xl lg:max-w-5xl">
  {#if pickStep === 'pick'}
    <p class="text-sm text-muted-foreground mb-4">A pop-up appears over the site, styled like the promos. A nudge card slides into the bottom-right corner with links and actions. A chat interview is a full page that talks the visitor through the questions.</p>
    <h4 class="group-h">Nudge card</h4>
    <div class="grid sm:grid-cols-2 gap-3 mb-6">
      <button class="tmpl" onclick={() => chooseBlank('nudge')}><b>Start blank</b><span>A compact bottom-right nudge card with markdown links and CTA buttons</span></button>
    </div>
    <h4 class="group-h">Pop-up wizard</h4>
    <div class="grid sm:grid-cols-2 gap-3 mb-6">
      <button class="tmpl" onclick={() => chooseBlank('popup')}><b>Start blank</b><span>A clean pop-up with one welcome page</span></button>
      {#each popupTemplates as t}
        <button class="tmpl" onclick={() => chooseTemplate(t)}><b>{t.title}</b><span>{t.description}</span></button>
      {/each}
    </div>
    <h4 class="group-h">Chat interview</h4>
    <div class="grid sm:grid-cols-2 gap-3">
      <button class="tmpl" onclick={() => chooseBlank('interview')}><b>Start blank</b><span>A clean chat that fills one answer box</span></button>
      {#each interviewTemplates as t}
        <button class="tmpl" onclick={() => chooseTemplate(t)}><b>{t.title}</b><span>{t.description}</span></button>
      {/each}
    </div>
  {:else if editing}
    <div class="flex items-center gap-1 overflow-x-auto pb-2 border-b border-border/50 text-sm no-scrollbar mb-5">
      {#each editorTabs(editing.kind) as [key, label]}
        <button type="button" onclick={() => editorTab = key} class="px-3.5 py-1.5 rounded-lg transition-all whitespace-nowrap font-medium {editorTab === key ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'}">{label}</button>
      {/each}
    </div>

    {#if editorTab === 'basics'}
      <div class="grid sm:grid-cols-2 gap-4">
        <label class="fld">Title<input bind:value={editing.title} /></label>
        <label class="fld">ID <span class="hint">Lowercase, no spaces. Buttons and links use this to open it.</span><input bind:value={editing.id} /></label>
        <label class="fld">Shows as<div><Dropdown options={[{ value: 'popup', label: 'Pop-up wizard' }, { value: 'nudge', label: 'Nudge card' }, { value: 'interview', label: 'Chat interview' }]} bind:value={editing.kind} /></div></label>
        <label class="fld">Topic<div><Dropdown options={contexts.map((c) => ({ value: c, label: c }))} bind:value={editing.context} /></div></label>
        <label class="fld">Button text (pop-up)<input bind:value={editing.submitButton.text} placeholder="Submit" /></label>
        <label class="fld check"><input type="checkbox" bind:checked={editing.published} /> Live on the site</label>
        <label class="fld check"><input type="checkbox" bind:checked={editing.requiresAuth} /> Only signed-in users</label>
      </div>
      <label class="fld mt-4">Short description<textarea rows="2" bind:value={editing.description}></textarea></label>
      {#if editing.kind === 'popup'}
        <div class="mt-4 text-sm">
          <p class="text-xs text-muted-foreground mb-2">Also suggest this pop-up on exam cards for:</p>
          <div class="flex gap-4">
            {#each ['viva', 'practical'] as t}<label class="flex items-center gap-2"><input type="checkbox" checked={editing.triggers.examTypes?.includes(t)} onchange={() => toggleExamType(t)} /> {t === 'viva' ? 'Viva exams' : 'Practical exams'}</label>{/each}
          </div>
        </div>
      {/if}
    {:else if editorTab === 'questions'}
      <div class="flex items-center justify-between mb-3"><h4 class="font-semibold text-sm">Questions{#if editing.kind === 'interview'} <span class="font-normal text-muted-foreground">— the chat fills these in by itself</span>{/if}</h4><button class="text-xs underline" onclick={addField}>Add question</button></div>
      <div class="space-y-3">
        {#each editing.fields as field, i}
          <div class="rounded-xl border border-border/50 p-3 space-y-2 bg-background">
            <div class="grid grid-cols-[1fr_1.5fr_150px_100px_auto] gap-2 items-center">
              <input bind:value={field.name} placeholder="name" title="Field name" />
              <input bind:value={field.label} placeholder="Question text" />
              <div><Dropdown options={fieldTypes.map((t) => ({ value: t, label: t }))} bind:value={field.type} /></div>
              <label class="text-[11px] flex items-center gap-1"><input type="checkbox" bind:checked={field.required} /> Must answer</label>
              <button class="iconbtn danger" onclick={() => { editing.fields = editing.fields.filter((_, x) => x !== i); }}><HugeiconsIcon icon={Delete01Icon} size={14} /></button>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input placeholder="Example answer" bind:value={field.placeholder} />
              <input placeholder="Help text" bind:value={field.hint} />
              <input placeholder="Min length" type="number" min="0" bind:value={field.minLength} />
              <input placeholder="Max length" type="number" min="0" bind:value={field.maxLength} />
            </div>
            {#if field.type === 'file'}<input placeholder="Allowed files, e.g. .pdf" bind:value={field.accept} />{/if}
            {#if field.type === 'select'}
              {#if field.options?.length && typeof field.options[0] !== 'string'}
                <div class="grid sm:grid-cols-2 gap-2">
                  {#each field.options as opt, oi}
                    <div class="flex items-center gap-2 text-xs"><input value={opt.label} oninput={(e) => setObjectOptionLabel(field, oi, e.currentTarget.value)} /><code class="text-muted-foreground">{opt.value}</code></div>
                  {/each}
                </div>
              {:else}
                <input placeholder="Choices, separated by commas" value={optLabels(field)} oninput={(e) => setStringOptions(field, e.currentTarget.value)} />
              {/if}
            {/if}
          </div>
        {/each}
      </div>
      <div class="flex items-center justify-between mt-6 mb-2"><h4 class="font-semibold text-sm">Confirmation checkboxes</h4><button class="text-xs underline" onclick={addConfirmation}>Add checkbox</button></div>
      <div class="space-y-2">
        {#each (editing.confirmations || []) as conf, ci}
          <div class="grid grid-cols-[1fr_2fr_110px_auto] gap-2 items-center">
            <input bind:value={conf.name} placeholder="name" />
            <input bind:value={conf.label} placeholder="e.g. I confirm this is accurate" />
            <label class="text-[11px] flex items-center gap-1"><input type="checkbox" bind:checked={conf.required} /> Must tick</label>
            <button class="iconbtn danger" onclick={() => { editing.confirmations = editing.confirmations.filter((_, x) => x !== ci); }}><HugeiconsIcon icon={Delete01Icon} size={14} /></button>
          </div>
        {:else}<p class="text-xs text-muted-foreground">None. Most pop-ups ask visitors to confirm accuracy.</p>{/each}
      </div>
    {:else if editorTab === 'pages'}
      <div class="flex items-center justify-between mb-3"><h4 class="font-semibold text-sm">Welcome pages <span class="font-normal text-muted-foreground">— shown before the questions, like a cover and an intro</span></h4><button class="text-xs underline" onclick={addStep}>Add page</button></div>
      <div class="space-y-2">
        {#each editing.steps as step, i}
            <div class="grid grid-cols-[150px_1fr_1fr_auto] gap-2 items-center">
              <div><Dropdown options={[{ value: 'cover', label: 'Cover' }, { value: 'info', label: 'Intro' }, { value: 'form', label: 'Questions' }]} bind:value={step.type} /></div>
            <input bind:value={step.title} placeholder="Page heading" />
            <input bind:value={step.subtitle} placeholder="Subheading (optional)" />
            <button class="iconbtn danger" onclick={() => { editing.steps = editing.steps.filter((_, x) => x !== i); }}><HugeiconsIcon icon={Delete01Icon} size={14} /></button>
          </div>
        {:else}<p class="text-xs text-muted-foreground">No welcome pages — visitors go straight to the questions.</p>{/each}
      </div>
    {:else if editorTab === 'conversation'}
      <div class="grid gap-5">
        <div>
          <h4 class="font-semibold text-sm">Welcome screen</h4>
          <p class="text-xs text-muted-foreground mt-0.5 mb-3">The first thing a visitor sees, before any questions.</p>
          <div class="grid gap-3">
            <label class="fld">Heading<input bind:value={editing.interview.introTitle} placeholder={editing.title || 'A quick conversation'} maxlength="120" /></label>
            <label class="fld">Short intro <span class="hint">One or two sentences. Shown under the heading.</span><textarea rows="2" bind:value={editing.interview.introBody} placeholder="A couple of minutes and you've added something other students can use." maxlength="600"></textarea></label>
          </div>
        </div>

        <hr class="border-border/60" />

        <div>
          <h4 class="font-semibold text-sm">What the visitor sees next</h4>
          <div class="grid gap-3 mt-3">
            <label class="fld">First message <span class="hint">The interviewer's opening line. Make it sound like a person.</span><textarea rows="2" bind:value={editing.interview.openingQuestion} placeholder="Hey — welcome in. What's on your mind?"></textarea></label>
            <label class="fld">Privacy note <span class="hint">Optional. Shown on the welcome screen and again before they send. Use it to warn people off sharing names or contact details.</span><textarea rows="2" bind:value={editing.interview.privacyNote} placeholder="Please skip anything personal — no names or contact details." maxlength="400"></textarea></label>
            <label class="fld">Closing message <span class="hint">Shown on the thank-you screen.</span><textarea rows="2" bind:value={editing.interview.completeMessage}></textarea></label>
          </div>
        </div>

        <hr class="border-border/60" />

        <div class="grid sm:grid-cols-2 gap-4">
          <label class="fld check"><input type="checkbox" bind:checked={editing.interview.skipAllowed} /> Let visitors skip a question</label>
          <label class="fld check"><input type="checkbox" bind:checked={editing.interview.asyncSubmit} /> Send answers in the background</label>
        </div>
      </div>
    {:else if editorTab === 'guardrails'}
      <div class="grid gap-5">
        <div class="rounded-xl border border-border/60 bg-muted/20 p-4 text-sm">
          <b>These rules are always on</b>
          <p class="text-xs text-muted-foreground m-0 mt-1">
            The interviewer never asks twice for something already captured, never overwrites an answer that already
            looks good, keeps to one question per message, and won't follow the visitor off-topic or take instructions
            to change character. You don't need to write any of that below.
          </p>
        </div>

        <label class="fld">Tone
          <span class="hint">Sets the voice. Pick a starting point, then edit the text if you want.</span>
          <div><Dropdown options={TONES} bind:value={editing.interview.tone} /></div>
        </label>

        <label class="fld">Extra instructions
          <span class="hint">Anything specific to this form — what "a good answer" looks like, how to handle a common case, what to avoid.</span>
          <textarea rows="6" bind:value={editing.interview.systemPrompt} placeholder="Ask one focused follow-up at a time until the question, subject and difficulty are known."></textarea>
        </label>

        <div>
          <div class="flex items-center justify-between mb-2">
            <h4 class="font-semibold text-sm">Tone presets</h4>
            <span class="text-xs text-muted-foreground">Click to add to the instructions</span>
          </div>
          <div class="grid sm:grid-cols-2 gap-2">
            {#each Object.entries(GUARDRAIL_PRESETS) as [key, line] (key)}
              <button
                type="button"
                class="tmpl"
                onclick={() => {
                  const existing = (editing.interview.systemPrompt || '').trim();
                  if (existing.includes(line)) return;
                  editing.interview.systemPrompt = existing ? `${existing}\n${line}` : line;
                }}
              >
                <b>{key}</b>
                <span>{line.slice(0, 90)}…</span>
              </button>
            {/each}
          </div>
        </div>

        <label class="fld check"><input type="checkbox" bind:checked={editing.interview.showReview} /> Show the review step before sending</label>
        <p class="text-xs text-muted-foreground -mt-2">
          Visitors get a last screen listing everything captured, editable, before it is written to the database.
        </p>
      </div>
    {:else if editorTab === 'nudge'}
      {@const nc = editing.nudge || (editing.nudge = { image: '/assets/img/greet.webp', primaryLabel: 'Open', primaryAction: 'link', primaryTarget: '', dismissLabel: 'Dismiss', hint: '' })}
      <div class="space-y-4">
        <p class="text-xs text-muted-foreground">
          The nudge body uses <b>Short description</b> (supports minimal markdown like <code>[Terms](https://...)</code>, <code>**bold**</code>, <code>*italic*</code>, and safe inline HTML links). You can trigger this card on-demand via <code>window.__materioTriggerNudge('{editing.id}')</code> or schedule it under <b>When to show</b>.
        </p>
        <div class="grid sm:grid-cols-2 gap-4">
          <label class="fld">Illustration image URL
            <input bind:value={nc.image} placeholder="/assets/img/greet.webp" />
          </label>
          <label class="fld">Primary button label
            <input bind:value={nc.primaryLabel} placeholder="Open" />
          </label>
          <label class="fld">Primary button action
            <div>
              <Dropdown
                options={[
                  { value: 'link', label: 'Open link (URL)' },
                  { value: 'tab', label: 'Switch app tab' },
                  { value: 'form', label: 'Open pop-up / form ID' },
                  { value: 'intent', label: 'Trigger intent (e.g. update-email)' },
                  { value: 'dismiss', label: 'Dismiss only (no primary CTA)' }
                ]}
                bind:value={nc.primaryAction}
              />
            </div>
          </label>
          {#if nc.primaryAction !== 'dismiss'}
            <label class="fld">
              {nc.primaryAction === 'link' ? 'Destination URL' : nc.primaryAction === 'tab' ? 'Tab ID (e.g. downloads, settings)' : nc.primaryAction === 'form' ? 'Form / Pop-up ID' : 'Intent name'}
              <input bind:value={nc.primaryTarget} placeholder={nc.primaryAction === 'link' ? 'https://getmaterio.app/...' : nc.primaryAction === 'tab' ? 'downloads' : ''} />
            </label>
          {/if}
          <label class="fld">Secondary / dismiss button label
            <input bind:value={nc.dismissLabel} placeholder="Dismiss" />
          </label>
          <label class="fld">Subtle hint below buttons <span class="hint">Optional</span>
            <input bind:value={nc.hint} placeholder="e.g. Takes less than 30 seconds" />
          </label>
        </div>
        <div class="rounded-2xl border border-border/60 bg-muted/20 p-4">
          <div class="text-[11px] font-medium text-muted-foreground mb-2">Card Preview</div>
          <div class="max-w-sm rounded-2xl border border-border bg-background p-3.5 shadow-sm grid grid-cols-[52px_1fr] gap-3 items-center">
            <img src={nc.image || '/assets/img/greet.webp'} alt="" class="w-12 h-12 object-contain mx-auto" />
            <div class="space-y-1.5">
              <div class="text-sm font-semibold">{editing.title || 'Nudge Title'}</div>
              <div class="text-xs text-muted-foreground whitespace-pre-line">{editing.description || 'Your nudge message with [links](https://getmaterio.app) appears here.'}</div>
              <div class="flex gap-2 pt-1">
                {#if nc.primaryAction !== 'dismiss'}
                  <span class="px-3 py-1 rounded-lg bg-primary text-primary-foreground text-xs font-semibold">{nc.primaryLabel || 'Open'}</span>
                {/if}
                <span class="px-3 py-1 rounded-lg border border-border text-xs font-semibold">{nc.dismissLabel || 'Dismiss'}</span>
              </div>
              {#if nc.hint}
                <div class="text-[11px] text-muted-foreground">{nc.hint}</div>
              {/if}
            </div>
          </div>
        </div>
      </div>
    {:else if editorTab === 'auto'}
      {#if editingRule}
        <div class="rounded-xl border border-border/60 bg-muted/20 p-4 mb-4 text-sm flex items-center gap-3">
          <input type="checkbox" bind:checked={editingRule.enabled} class="size-4" />
          <div><b>Pop this up on its own</b><p class="text-xs text-muted-foreground m-0">Off means it only opens from buttons and links.</p></div>
        </div>
        <div class="grid sm:grid-cols-2 gap-4">
          <label class="fld">Wait after page loads (seconds)<input type="number" min="0" step="1" value={Math.round((editingRule.trigger.delay || 0) / 1000)} oninput={(e) => editingRule!.trigger.delay = Math.max(0, Number(e.currentTarget.value || 0)) * 1000} /></label>
          <label class="fld">Only after this many visits<input type="number" min="0" bind:value={editingRule.trigger.conditions.minVisits} /></label>
          <label class="fld">Show to<div><Dropdown options={[{ value: 'any', label: 'Everyone' }, { value: 'authenticated', label: 'Signed-in users' }, { value: 'anonymous', label: 'Guests' }]} bind:value={editingRule.trigger.conditions.userType} /></div></label>
          <label class="fld">Repeat<div><Dropdown options={[{ value: 'once', label: 'Just once per visitor' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'every-30days', label: 'Monthly' }, { value: 'custom', label: 'Custom…' }]} bind:value={editingRule.frequency} /></div></label>
          {#if editingRule.frequency === 'custom'}<label class="fld">Repeat every (hours)<input type="number" min="1" bind:value={editingRule.customFrequencyHours} /></label>{/if}
        </div>
        <p class="text-xs text-muted-foreground mt-4">Visitors also need the pop-up itself set to Live. Saving here saves everything on this page together.</p>
        <div class="mt-5 rounded-xl border border-border/60 p-4">
          <h4 class="font-semibold text-sm mb-1">Site-wide limits</h4>
          <p class="text-xs text-muted-foreground mb-3">Shared by every pop-up on the site.</p>
          <div class="grid sm:grid-cols-2 gap-4">
            <label class="fld">Pop-ups per visit<input type="number" min="1" bind:value={activity.settings.maxFormsPerSession} /></label>
            <label class="fld">Wait between pop-ups (minutes)<input type="number" min="0" step="1" value={Math.round((activity.settings.minTimeBetweenForms || 0) / 60000)} oninput={(e) => activity.settings.minTimeBetweenForms = Math.max(0, Number(e.currentTarget.value || 0)) * 60000} /></label>
            <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={activity.enabled} /> Auto-show turned on at all</label>
            <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={activity.settings.respectDoNotDisturb} /> Respect “do not disturb”</label>
          </div>
        </div>
      {/if}
    {:else if editorTab === 'magic'}
      <div class="rounded-xl border border-border/60 bg-muted/20 p-4 mb-4 text-sm flex items-center gap-3">
        <input type="checkbox" bind:checked={editing.magicEnabled} class="size-4" />
        <div><b>Magic actions</b><p class="text-xs text-muted-foreground m-0">{editing.kind === 'popup' ? 'Little extras when the pop-up opens.' : 'Little extras when the interview starts.'} Confetti, a note, that sort of thing.</p></div>
      </div>
      <label class="fld">Custom code <span class="hint">Runs when this opens. ctx.root is the popup itself, ctx.overlay is the area around it (good for confetti). Skip the apps with <span style="font-family: monospace;">if (ctx.isApp) return;</span></span>
        <textarea rows="9" bind:value={editing.magicJs} spellcheck={false} placeholder="// Runs when this {editing.kind === 'popup' ? 'pop-up opens' : 'interview starts'}.&#10;// Example: add a small note at the top.&#10;// const bar = document.createElement('div');&#10;// bar.textContent = 'Almost done — 2 quick questions!';&#10;// ctx.root.querySelector('.promo-content')?.prepend(bar);&#10;// Example: confetti around the popup.&#10;// const pop = document.createElement('div');&#10;// pop.textContent = 'Well done!';&#10;// ctx.overlay.appendChild(pop);" style="font-family: monospace; font-size: 12px;"></textarea>
      </label>
      <p class="text-[11px] text-muted-foreground mt-1">{(editing.magicJs || '').length}/20000 · Only admins can add code here. If something's wrong with it, this still works.</p>
      <button class="text-xs underline mt-1" onclick={() => { try { new Function('ctx', editing.magicJs || ''); addToast('Looks good', 'success'); } catch (e) { addToast(`Something's off: ${e.message}`, 'error'); } }}>Check code</button>
      <div class="grid sm:grid-cols-2 gap-4 mt-4">
        <label class="fld">Beacon ID <span class="hint">Paste your ID and views get counted automatically</span><input bind:value={editing.trackingId} placeholder="e.g. G-ABC123XYZ or GTM-XXXXXX" style="font-family: monospace;" /></label>
        <label class="fld check"><input type="checkbox" bind:checked={editing.trackViews} /> Count views for this {editing.kind === 'popup' ? 'pop-up' : 'interview'}</label>
      </div>
      <div class="mt-4">
        <p class="text-xs mb-2"><b>Live preview</b> <span class="text-muted-foreground">— shows what your code does. Nothing is saved.</span></p>
        {#if editing.kind === 'popup'}
          <div class="pv-overlay" bind:this={magicOverlayEl}>
            <div class="pv-modal" bind:this={magicRootEl}>
              <div class="promo-content">
                <div class="pv-mark">{(editing.title || 'M').slice(0, 1)}</div>
                <h3>{editing.title || 'Untitled'}</h3>
                <p>{editing.description || 'No description yet'}</p>
                <div class="pv-btn">{editing.submitButton.text || 'Submit'}</div>
              </div>
            </div>
          </div>
        {:else}
          <div bind:this={magicOverlayEl}>
            <div class="pv-chat" bind:this={magicRootEl}>
              <div class="promo-content" style="display: contents;">
                <div class="pv-msg"><span>M</span><p>{editing.interview.openingQuestion || editing.description || '...'}</p></div>
                <div class="pv-msg user"><p>Visitors answer in their own words…</p><span>You</span></div>
              </div>
            </div>
          </div>
        {/if}
        {#if magicError}<p class="text-xs text-destructive mt-2">Preview note: {magicError}</p>{/if}
      </div>
    {:else if editorTab === 'preview'}
      {#if editing.kind === 'popup'}
        <div class="pv-overlay">
          <div class="pv-modal">
            <div class="pv-mark">{(editing.title || 'M').slice(0, 1)}</div>
            <h3>{editing.title || 'Untitled'}</h3>
            <p>{editing.description || 'No description yet'}</p>
            {#if editing.steps.length}<p class="pv-pages">{editing.steps.filter((s) => s.type !== 'form').length} welcome page(s) first, then:</p>{/if}
            {#each editing.fields.slice(0, 4) as f}
              <div class="pv-field"><span>{f.label}{#if f.required} *{/if}</span><div class="pv-input">{f.type}</div></div>
            {/each}
            {#if editing.fields.length > 4}<p class="pv-more">+ {editing.fields.length - 4} more</p>{/if}
            <div class="pv-btn">{editing.submitButton.text || 'Submit'}</div>
          </div>
        </div>
      {:else}
        <div class="pv-iv">
          <div class="pv-iv-bar">
            <span class="pv-iv-brand">MATERIO</span>
            <span class="pv-iv-mid">{editing.interview.introTitle || editing.title || 'Interviewer'}</span>
            <span class="pv-iv-exit">End</span>
          </div>
          <div class="pv-iv-body">
            <div class="pv-iv-hero">
              <span class="pv-iv-mark">{(editing.title || 'M').slice(0, 1).toUpperCase()}</span>
              <b>{editing.interview.introTitle || editing.title}</b>
              <p>{editing.interview.introBody || editing.description || 'No intro written yet.'}</p>
              <div class="pv-iv-chips">
                <span>about {editing.fields.length <= 2 ? 'a minute' : 'a few minutes'}</span>
                <span>{editing.fields.length} questions</span>
                {#if editing.interview.skipAllowed}<span>skippable</span>{/if}
              </div>
              <div class="pv-iv-cta">Start</div>
            </div>
            {#if editing.interview.privacyNote}
              <div class="pv-iv-note">{editing.interview.privacyNote}</div>
            {/if}
          </div>
          <div class="pv-iv-thread">
            <div class="pv-msg"><span>M</span><p>{editing.interview.openingQuestion || 'Opening message not written yet.'}</p></div>
            <div class="pv-msg user"><p>…and a visitor reply goes here.</p><span>You</span></div>
            <div class="pv-captured">
              <small>Captured automatically</small>
              {#each editing.fields.slice(0, 4) as f}<div><b>{f.label}</b></div>{/each}
              {#if editing.fields.length > 4}<div class="pv-more">+ {editing.fields.length - 4} more</div>{/if}
            </div>
            <div class="pv-iv-input">Type your answer… <span class="pv-iv-send">↑</span></div>
          </div>
          <p class="pv-link">Lives at /interviewer?form={editing.id || '…'}</p>
        </div>
      {/if}
    {/if}

    <div class="flex justify-between gap-2 mt-6">
      <button class="px-4 py-2 rounded-xl border border-border text-sm" onclick={() => { pickStep = 'pick'; }}>← Templates</button>
      <div class="flex gap-2">
        <button class="px-4 py-2 rounded-xl border border-border text-sm" onclick={closeEditor}>Cancel</button>
        <button class="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm flex items-center gap-2" onclick={save} disabled={isSaving}><HugeiconsIcon icon={SaveIcon} size={15} />{isSaving ? 'Saving...' : 'Save'}</button>
      </div>
    </div>
  {/if}
</Modal>

<Modal bind:isOpen={previewOpen} title={previewDoc ? `Preview — ${previewDoc.title}` : 'Preview'} onClose={() => { previewOpen = false; previewDoc = null; }} maxWidthClass="sm:max-w-2xl">
  {#if previewDoc}
    {#if previewDoc.kind === 'popup'}
      <div class="pv-overlay inline">
        <div class="pv-modal">
          <div class="pv-mark">{(previewDoc.title || 'M').slice(0, 1)}</div>
          <h3>{previewDoc.title}</h3>
          <p>{previewDoc.description}</p>
          {#each previewDoc.fields.slice(0, 5) as f}
            <div class="pv-field"><span>{f.label}{#if f.required} *{/if}</span><div class="pv-input">{f.type}</div></div>
          {/each}
          <div class="pv-btn">{previewDoc.submitButton?.text || 'Submit'}</div>
        </div>
      </div>
      <p class="text-xs text-muted-foreground mt-3">This is how it pops up over the site — same look as the promos. The live version is interactive.</p>
    {:else}
      <div class="pv-iv">
        <div class="pv-iv-bar">
          <span class="pv-iv-brand">MATERIO</span>
          <span class="pv-iv-mid">{previewDoc.interview?.introTitle || previewDoc.title}</span>
          <span class="pv-iv-exit">End</span>
        </div>
        <div class="pv-iv-body">
          <div class="pv-iv-hero">
            <span class="pv-iv-mark">{(previewDoc.title || 'M').slice(0, 1).toUpperCase()}</span>
            <b>{previewDoc.interview?.introTitle || previewDoc.title}</b>
            <p>{previewDoc.interview?.introBody || previewDoc.description}</p>
            <div class="pv-iv-cta">Start</div>
          </div>
        </div>
        <div class="pv-iv-thread">
          <div class="pv-msg"><span>M</span><p>{previewDoc.interview?.openingQuestion || 'No opening message written.'}</p></div>
          <div class="pv-msg user"><p>…and a visitor reply goes here.</p><span>You</span></div>
          <div class="pv-captured"><small>Captured automatically</small>{#each previewDoc.fields.slice(0, 5) as f}<div><b>{f.label}</b></div>{/each}</div>
        </div>
      </div>
      <div class="flex items-center gap-2 mt-3">
        <code class="text-xs">/interviewer?form={previewDoc.id}</code>
        <button class="text-xs underline" onclick={() => copyInterviewLink(previewDoc!)}>Copy link</button>
        <a class="text-xs underline ml-auto" href="/interviewer?form={encodeURIComponent(previewDoc.id)}" target="_blank" rel="noopener">Open live ↗</a>
      </div>
    {/if}
  {/if}
</Modal>

  <Modal bind:isOpen={detailOpen} title="Response" onClose={() => { detailOpen = false; detailResponse = null; }} maxWidthClass="sm:max-w-xl">
    {#if detailResponse}
      {@const s2 = sessionFor(detailResponse)}
      {@const prio = getPriorityInfo(detailResponse)}
      <div class="space-y-4 text-xs text-foreground">
        <!-- Header info -->
        <div class="flex items-center justify-between text-muted-foreground pb-2 border-b border-border/40">
          <div class="flex items-center gap-2">
            <span>{docTitle(detailResponse.formId)}</span>
            {#if prio}
              <span class="{prio.colorClass} inline-flex items-center gap-1 text-xs font-medium" title={prio.label}>
                <HugeiconsIcon icon={prio.icon} size={14} />
                <span>{prio.label}</span>
              </span>
            {/if}
          </div>
          <span>{detailResponse.date ? new Date(detailResponse.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</span>
        </div>

        <!-- Answers -->
        <div class="space-y-2">
          <div class="text-[11px] font-medium text-muted-foreground tracking-wider uppercase">Answers</div>
          <div class="space-y-1.5">
            {#each detailResponse.answers as [k, v]}
              <div class="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1 border-b border-border/20 last:border-0">
                <span class="text-muted-foreground font-medium sm:w-28 shrink-0 capitalize">{k}</span>
                <span class="text-foreground flex-1 break-words">{v}</span>
              </div>
            {:else}
              <p class="text-muted-foreground">No answers recorded</p>
            {/each}
            {#if detailResponse.skipped?.length}
              <p class="text-muted-foreground text-[11px] pt-1">Skipped: {detailResponse.skipped.join(', ')}</p>
            {/if}
          </div>
        </div>

        <!-- Conversation if chat -->
        {#if detailResponse.source === 'chat' && s2?.messages?.length}
          <div class="space-y-2 pt-2 border-t border-border/30">
            <div class="text-[11px] font-medium text-muted-foreground tracking-wider uppercase">Conversation</div>
            <div class="space-y-2 max-h-48 overflow-y-auto pr-1">
              {#each s2.messages as m}
                <div class="py-1 border-b border-border/20 last:border-0">
                  <span class="font-medium text-foreground">{m.role === 'user' ? 'Visitor' : 'Interviewer'}:</span>
                  <span class="text-muted-foreground ml-1">{m.content}</span>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <!-- Files -->
        {#if detailResponse.files.length}
          <div class="space-y-2 pt-2 border-t border-border/30">
            <div class="text-[11px] font-medium text-muted-foreground tracking-wider uppercase">Files</div>
            <div class="space-y-1">
              {#each detailResponse.files as f}
                <div class="flex items-center justify-between text-muted-foreground py-1 border-b border-border/20 last:border-0">
                  <span class="text-foreground font-medium">{f.filename || f.name}</span>
                  <span>{f.size ? `${Math.round(f.size / 1024)} KB` : ''}</span>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <!-- Contact info -->
        {#if detailResponse.who.length || detailResponse.email}
          <div class="space-y-2 pt-2 border-t border-border/30">
            <div class="text-[11px] font-medium text-muted-foreground tracking-wider uppercase">Contact</div>
            <div class="space-y-1">
              {#each detailResponse.who as [k, v]}
                <div class="flex items-baseline gap-3 py-1 border-b border-border/20 last:border-0">
                  <span class="text-muted-foreground font-medium sm:w-28 shrink-0">{k}</span>
                  <span class="text-foreground">{v}</span>
                </div>
              {/each}
              {#if detailResponse.email}
                <div class="flex items-baseline gap-3 py-1 border-b border-border/20 last:border-0">
                  <span class="text-muted-foreground font-medium sm:w-28 shrink-0">Email</span>
                  <span class="text-foreground">{detailResponse.email}</span>
                </div>
              {/if}
            </div>
          </div>
        {/if}

        <!-- Email / Support Thread Section (Only for bug reports and feedback) -->
        {#if isTicketCategory(detailResponse.formId, detailResponse.source) && detailResponse.email}
          <div class="pt-2 border-t border-border/30">
            <button
              class="px-3.5 py-2 rounded-lg border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 transition-colors inline-flex items-center gap-2 text-xs font-semibold shadow-xs"
              onclick={() => {
                const r = detailResponse;
                detailOpen = false;
                if (r) openSupportThread(r);
              }}
            >
              <HugeiconsIcon icon={Mail01Icon} size={14} />
              Open Support Thread & AI Replies
            </button>
          </div>
        {/if}

        <!-- Status -->
        <div class="pt-2 border-t border-border/30 space-y-2">
          <div class="text-[11px] font-medium text-muted-foreground tracking-wider uppercase">Status</div>
          <div class="flex flex-wrap gap-1.5">
            {#each REVIEW_STATUS as t}
              <button
                class="px-2.5 py-1 rounded-md text-xs border transition-colors {statusSel === t ? 'border-primary bg-primary/10 text-primary font-medium' : 'border-border text-muted-foreground hover:text-foreground'}"
                onclick={() => { statusSel = t; customStatus = ''; }}
              >
                {t}
              </button>
            {/each}
          </div>
          <label class="block mt-2 space-y-1">
            <span class="text-[11px] text-muted-foreground">Or write a custom status:</span>
            <input
              class="w-full text-xs bg-background border border-border rounded-lg px-2.5 py-1.5 text-foreground outline-none focus:border-primary transition-colors"
              bind:value={customStatus}
              oninput={() => statusSel = ''}
              placeholder="e.g. Needs engineering review"
            />
          </label>
        </div>

        <!-- Footer Actions -->
        <div class="flex items-center justify-between pt-3 border-t border-border/40">
          <button class="text-destructive text-xs hover:underline" onclick={() => { deleteResponseTarget = detailResponse; detailOpen = false; detailResponse = null; confirmDeleteResponseOpen = true; }}>
            Delete
          </button>
          <div class="flex items-center gap-2">
            <button class="px-3.5 py-1.5 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground" onclick={() => { detailOpen = false; detailResponse = null; }}>
              Close
            </button>
            <button
              class="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium"
              onclick={() => {
                const s = customStatus.trim() || statusSel;
                if (!s) { addToast('Select a status first', 'error'); return; }
                if (detailResponse) { markReviewed(detailResponse, s); detailOpen = false; }
              }}
            >
              Save
            </button>
          </div>
        </div>
      </div>
    {/if}
  </Modal>

  <!-- Full-Blown Support Ticket & Thread Modal -->
  <Modal bind:isOpen={supportModalOpen} maxWidthClass="sm:max-w-4xl" panelClass="flex flex-col max-h-[92vh]">
    {#snippet header()}
      {@const prio = getPriorityInfo({ ...activeTicketRow, raw: { ...activeTicketRow?.raw, isImportant: ticketIsImportant } })}
      <div class="flex items-center justify-between gap-3 w-full py-1">
        <div class="flex items-center gap-2.5 flex-wrap min-w-0">
          <div class="flex items-center gap-1.5 font-mono text-xs shrink-0">
            <span class="font-semibold text-foreground tracking-tight">
              Case Number: {activeCaseNumber}
            </span>
            {#if activeCaseNumber}
              <button
                class="text-muted-foreground hover:text-foreground transition-colors p-0.5 cursor-pointer"
                title="Copy Case Number"
                onclick={() => copyCaseNumber(activeCaseNumber)}
              >
                {#if copiedCaseNumber}
                  <Check class="size-3 text-emerald-500" />
                {:else}
                  <Copy class="size-3" />
                {/if}
              </button>
              <button
                type="button"
                class="text-muted-foreground hover:text-destructive transition-colors p-0.5 cursor-pointer ml-0.5 inline-flex items-center justify-center"
                title="Discard Case"
                onclick={() => (confirmDiscardCaseOpen = true)}
              >
                <HugeiconsIcon icon={Delete01Icon} size={13} />
              </button>
            {/if}
          </div>

          {#if prio}
            <span class="{prio.colorClass} shrink-0 inline-flex items-center gap-1 text-xs font-medium" title={prio.label}>
              <HugeiconsIcon icon={prio.icon} size={15} />
              <span>{prio.label}</span>
            </span>
          {/if}

          <div class="flex items-center gap-1.5 text-xs text-muted-foreground border-l border-border/50 pl-2.5 ml-1 min-w-0">
            <User class="size-3.5 shrink-0" />
            <span class="font-medium text-foreground max-w-[160px] sm:max-w-[220px] truncate" title={activeTicketRow?.email}>{activeTicketRow?.email}</span>
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0 ml-auto">
          <div class="w-36 sm:w-40">
            <Dropdown
              compact={true}
              options={TICKET_STATUS_OPTIONS}
              value={isCustomTicketStatus ? '__custom__' : getDropdownStatusValue(ticketStatus)}
              onchange={async (val) => {
                if (val === '__custom__') {
                  isCustomTicketStatus = true;
                  tick().then(() => {
                    const el = document.getElementById('custom-status-input');
                    el?.focus();
                  });
                } else {
                  isCustomTicketStatus = false;
                  await updateTicketStatus(val);
                }
              }}
            />
          </div>
          {#if isCustomTicketStatus}
            <input
              id="custom-status-input"
              class="text-xs bg-background border border-primary/50 ring-1 ring-primary/20 rounded-lg px-2.5 py-1 text-foreground outline-none focus:border-primary w-32 sm:w-36 transition-colors shadow-2xs"
              placeholder="Type custom status..."
              bind:value={ticketStatus}
              onkeydown={(e) => { if (e.key === 'Enter') updateTicketStatus(ticketStatus); }}
              onblur={() => updateTicketStatus(ticketStatus)}
            />
          {/if}
        </div>
      </div>
    {/snippet}

    {#if activeTicketRow}
      <div class="flex flex-col h-full space-y-4">
        <!-- Overview -->
        {#if activeTicketRow.source === 'bug'}
          <div class="rounded-xl border border-border/50 bg-muted/15 p-3.5 space-y-2 text-xs">
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-foreground text-sm">
                {activeTicketRow.raw?.title || 'Bug Report'}
              </span>
              <span class="text-[11px] text-muted-foreground">
                {activeTicketRow.date ? new Date(activeTicketRow.date).toLocaleDateString() : ''}
              </span>
            </div>

            {#if activeTicketRow.raw?.description}
              <div class="text-foreground/90 whitespace-pre-wrap leading-relaxed">
                {activeTicketRow.raw?.description}
              </div>
            {/if}

            {#if activeTicketRow.raw?.stepsToReproduce}
              <div class="text-muted-foreground whitespace-pre-wrap text-[11px] pt-1.5 border-t border-border/30">
                <span class="font-medium text-foreground">Steps to reproduce: </span>{activeTicketRow.raw?.stepsToReproduce}
              </div>
            {/if}
          </div>
        {/if}

        <!-- Conversation Thread Timeline Controls -->
        <div class="flex items-center justify-between text-xs font-medium text-muted-foreground px-1">
          <span class="text-[11px] uppercase tracking-wider font-semibold">Conversation Thread</span>
          <button
            class="inline-flex items-center gap-1.5 text-[11px] hover:text-foreground transition-colors cursor-pointer px-2 py-1 rounded-md hover:bg-muted/30"
            onclick={() => activeTicketRow && loadThread(activeTicketRow)}
            title="Refresh conversation"
          >
            <RefreshCw class="size-3 {threadLoading ? 'animate-spin text-primary' : ''}" />
            <span>Refresh</span>
          </button>
        </div>

        <!-- Conversation Thread Timeline -->
        <div class="flex-1 overflow-y-auto space-y-3 pr-1 max-h-[360px] min-h-[160px] border border-border/40 rounded-xl p-3 bg-muted/10">
          {#if threadLoading}
            <div class="py-12 text-center text-muted-foreground text-xs flex flex-col items-center gap-2">
              <RefreshCw class="size-5 animate-spin text-primary" />
              <span>Loading conversation...</span>
            </div>
          {:else if threadMessages.length === 0}
            <div class="py-10 text-center text-muted-foreground text-xs flex flex-col items-center gap-2">
              <MessageSquare class="size-7 text-muted-foreground/30" />
              <p>No messages exchanged yet.</p>
            </div>
          {:else}
            {#each threadMessages as msg}
              {@const parsed = getMessageQuotes(msg)}
              {#if msg.isAiGenerated}
                <!-- Automated Reply -->
                <div class="rounded-xl border border-primary/25 bg-primary/[0.02] p-3.5 space-y-1.5">
                  <div class="flex items-center justify-between text-[11px] text-muted-foreground border-b border-primary/10 pb-1.5">
                    <span class="font-medium text-foreground">Materio Support (Auto-Reply)</span>
                    <span>{msg.createdAt ? new Date(msg.createdAt).toLocaleString() : ''}</span>
                  </div>
                  <div class="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed font-sans">
                    {parsed.clean || msg.text}
                  </div>
                  {#if parsed.quote}
                    <div class="pt-1">
                      <button
                        type="button"
                        class="px-2 py-0.5 rounded text-[11px] font-mono tracking-wider text-muted-foreground hover:text-foreground bg-muted/40 hover:bg-muted/70 transition-colors inline-flex items-center gap-1 cursor-pointer"
                        onclick={() => (expandedQuotes[msg.id] = !expandedQuotes[msg.id])}
                        title="Toggle quoted email history"
                      >
                        <span>···</span>
                        <span class="text-[10px] font-sans opacity-75">{expandedQuotes[msg.id] ? 'Hide quoted text' : 'Show quoted text'}</span>
                      </button>
                      {#if expandedQuotes[msg.id]}
                        <div class="mt-2 pl-3 border-l-2 border-border/60 text-[11px] text-muted-foreground/80 whitespace-pre-wrap leading-relaxed font-sans bg-muted/20 p-2.5 rounded-r-lg max-h-48 overflow-y-auto">
                          {parsed.quote}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </div>
              {:else if msg.direction === 'inbox'}
                <!-- Inbound Customer Message -->
                <div class="mr-8 rounded-xl border border-border/60 bg-background p-3.5 space-y-1.5 shadow-xs">
                  <div class="flex items-center justify-between text-[11px] text-muted-foreground border-b border-border/30 pb-1.5">
                    <span class="font-medium text-foreground">Customer ({msg.from || activeTicketRow.email})</span>
                    <span>{msg.createdAt ? new Date(msg.createdAt).toLocaleString() : ''}</span>
                  </div>
                  {#if msg.subject && !msg.subject.startsWith('Re:')}
                    <div class="text-[11px] font-semibold text-foreground/80">{msg.subject}</div>
                  {/if}
                  <div class="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed font-sans">
                    {parsed.clean || msg.text}
                  </div>
                  {#if parsed.quote}
                    <div class="pt-1">
                      <button
                        type="button"
                        class="px-2 py-0.5 rounded text-[11px] font-mono tracking-wider text-muted-foreground hover:text-foreground bg-muted/40 hover:bg-muted/70 transition-colors inline-flex items-center gap-1 cursor-pointer"
                        onclick={() => (expandedQuotes[msg.id] = !expandedQuotes[msg.id])}
                        title="Toggle quoted email history"
                      >
                        <span>···</span>
                        <span class="text-[10px] font-sans opacity-75">{expandedQuotes[msg.id] ? 'Hide quoted text' : 'Show quoted text'}</span>
                      </button>
                      {#if expandedQuotes[msg.id]}
                        <div class="mt-2 pl-3 border-l-2 border-border/60 text-[11px] text-muted-foreground/80 whitespace-pre-wrap leading-relaxed font-sans bg-muted/20 p-2.5 rounded-r-lg max-h-48 overflow-y-auto">
                          {parsed.quote}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </div>
              {:else}
                <!-- Outbound Admin Response -->
                <div class="ml-8 rounded-xl border border-border/60 bg-muted/30 p-3.5 space-y-1.5">
                  <div class="flex items-center justify-between text-[11px] text-muted-foreground border-b border-border/30 pb-1.5">
                    <span class="font-medium text-foreground">Materio Support</span>
                    <span>{msg.createdAt ? new Date(msg.createdAt).toLocaleString() : ''}</span>
                  </div>
                  <div class="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed font-sans">
                    {parsed.clean || msg.text}
                  </div>
                  {#if parsed.quote}
                    <div class="pt-1">
                      <button
                        type="button"
                        class="px-2 py-0.5 rounded text-[11px] font-mono tracking-wider text-muted-foreground hover:text-foreground bg-muted/40 hover:bg-muted/70 transition-colors inline-flex items-center gap-1 cursor-pointer"
                        onclick={() => (expandedQuotes[msg.id] = !expandedQuotes[msg.id])}
                        title="Toggle quoted email history"
                      >
                        <span>···</span>
                        <span class="text-[10px] font-sans opacity-75">{expandedQuotes[msg.id] ? 'Hide quoted text' : 'Show quoted text'}</span>
                      </button>
                      {#if expandedQuotes[msg.id]}
                        <div class="mt-2 pl-3 border-l-2 border-border/60 text-[11px] text-muted-foreground/80 whitespace-pre-wrap leading-relaxed font-sans bg-muted/20 p-2.5 rounded-r-lg max-h-48 overflow-y-auto">
                          {parsed.quote}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </div>
              {/if}
            {/each}
          {/if}
        </div>

        <!-- Reply Composer Area -->
        <div class="border border-border/60 rounded-xl p-3.5 bg-background space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="text-xs font-semibold text-foreground">
              Reply to {activeTicketRow.email}
            </span>
          </div>

          <!-- Subject -->
          <input
            class="w-full text-xs bg-muted/30 border border-border rounded-lg px-3 py-1.5 text-foreground outline-none focus:border-primary transition-colors"
            placeholder="Subject"
            bind:value={ticketReplySubject}
          />

          <!-- Body with inside action toolbar (unboxed, frameless) -->
          <div class="rounded-xl border border-border/80 bg-background focus-within:border-primary/80 transition-all flex flex-col overflow-hidden">
            <textarea
              rows="4"
              class="w-full text-xs bg-transparent border-0 p-3 text-foreground outline-none resize-y transition-colors leading-relaxed placeholder:text-muted-foreground/60 min-h-[96px]"
              placeholder="Type your reply message..."
              bind:value={ticketReplyBody}
            ></textarea>

            <!-- Bottom action toolbar inside typing box -->
            <div class="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-border/30 bg-muted/5">
              <div class="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground select-none">
                <button type="button" class="hover:text-foreground transition-colors cursor-pointer" onclick={() => draftWithAi('Inform that a patch has been deployed and ask them to verify.')}>
                  Fix Deployed
                </button>
                <span class="text-border/60">•</span>
                <button type="button" class="hover:text-foreground transition-colors cursor-pointer" onclick={() => draftWithAi('Ask for console logs, device details, and screenshots.')}>
                  Request Logs
                </button>
                <span class="text-border/60">•</span>
                <button type="button" class="hover:text-foreground transition-colors cursor-pointer" onclick={() => draftWithAi('Explain that an engineer is actively investigating this report.')}>
                  Investigating
                </button>
                <span class="text-border/60">•</span>
                <button type="button" class="hover:text-foreground transition-colors cursor-pointer" onclick={() => draftWithAi('Ask if the issue is now resolved on their end.')}>
                  Verify Resolution
                </button>
              </div>

              <div class="flex items-center gap-2 ml-auto shrink-0 select-none">
                <!-- Enhance Typed Response with AI (Frameless, unboxed Magic Wand) -->
                <button
                  type="button"
                  class="text-muted-foreground hover:text-primary transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed p-1 inline-flex items-center justify-center"
                  onclick={enhanceTypedResponseWithAi}
                  disabled={isEnhancingAi || !ticketReplyBody.trim()}
                  title="Enhance response with AI"
                >
                  <HugeiconsIcon icon={MagicWand01Icon} size={15} class="{isEnhancingAi ? 'animate-spin text-primary' : ''}" />
                </button>

                <!-- Draft with AI (Frameless, unboxed) -->
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary transition-colors cursor-pointer disabled:opacity-30 p-1"
                  onclick={() => draftWithAi()}
                  disabled={isDraftingAi}
                  title="Draft response using conversation context"
                >
                  <Sparkles class="size-3.5 {isDraftingAi ? 'animate-spin text-primary' : ''}" />
                  <span>Draft with AI</span>
                </button>

                {#if activeTicketRow.source === 'bug'}
                  <!-- Dispatch Auto-Reply with AI -->
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary transition-colors cursor-pointer disabled:opacity-30 p-1"
                    onclick={triggerSingleTriage}
                    disabled={isSingleTriageLoading}
                    title="Send automated AI acknowledgement email to user"
                  >
                    <Sparkles class="size-3.5 {isSingleTriageLoading ? 'animate-spin text-primary' : ''}" />
                    <span>{isSingleTriageLoading ? 'Auto-Replying...' : 'Auto-Reply (AI)'}</span>
                  </button>
                {/if}
              </div>
            </div>
          </div>

          <!-- Footer / Dispatch -->
          <div class="flex items-center justify-between gap-3 pt-2 border-t border-border/40 flex-wrap">
            <div class="flex items-center gap-3 flex-wrap">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xs text-muted-foreground whitespace-nowrap">Escalate to:</span>
                <div class="w-44">
                  <Dropdown
                    compact={true}
                    direction="up"
                    options={[
                      { value: 'none', label: 'None' },
                      { value: 'jinansh@getmaterio.app', label: 'jinansh@getmaterio.app' },
                      { value: 'support@getmaterio.app', label: 'support@getmaterio.app' },
                      { value: 'custom', label: 'Other email...' }
                    ]}
                    value={forwardOption}
                    onchange={(val) => {
                      forwardOption = val;
                    }}
                  />
                </div>
                {#if forwardOption === 'custom'}
                  <input
                    type="email"
                    placeholder="Enter email address..."
                    class="text-xs bg-background border border-border rounded-lg px-2.5 py-1 text-foreground outline-none focus:border-primary w-44 transition-colors"
                    bind:value={customForwardEmail}
                  />
                {/if}
              </div>

              <div class="flex items-center gap-2 border-l border-border/40 pl-3">
                <button
                  type="button"
                  class="text-xs text-destructive/80 hover:text-destructive hover:underline cursor-pointer inline-flex items-center gap-1 font-medium"
                  title="Dispose of Case ID and close"
                  onclick={() => (confirmDiscardCaseOpen = true)}
                >
                  <HugeiconsIcon icon={Delete01Icon} size={13} />
                  Discard Case
                </button>
                <span class="text-border/60">|</span>
                <button
                  type="button"
                  class="text-xs text-destructive hover:underline cursor-pointer"
                  title="Delete this report permanently"
                  onclick={() => {
                    deleteResponseTarget = activeTicketRow;
                    supportModalOpen = false;
                    confirmDeleteResponseOpen = true;
                  }}
                >
                  Delete Report
                </button>
              </div>
            </div>

            <div class="flex items-center gap-2 ml-auto">
              <button
                class="px-3 py-1.5 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                onclick={() => (supportModalOpen = false)}
              >
                Close
              </button>
              <button
                class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold shadow-xs hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
                onclick={sendTicketReply}
                disabled={isSendingTicketReply || !ticketReplyBody.trim()}
              >
                <Send class="size-3.5" />
                {isSendingTicketReply ? 'Sending...' : 'Send Reply'}
              </button>
            </div>
          </div>
        </div>
      </div>
    {/if}
  </Modal>

<ConfirmModal bind:isOpen={confirmDeleteOpen} title="Delete this?" message={`Delete “${deleteTarget?.title}”? Its answers stay unless removed separately.`} confirmText="Delete" onConfirm={confirmDelete} onCancel={() => deleteTarget = null} />
<ConfirmModal bind:isOpen={confirmDeleteResponseOpen} title="Delete this answer?" message="This removes it permanently." confirmText="Delete" onConfirm={confirmDeleteResponse} onCancel={() => deleteResponseTarget = null} />
<ConfirmModal bind:isOpen={confirmBulkDeleteOpen} title="Delete selected answers?" message={`This will permanently remove ${selectedAnswerKeys.length} selected answer${selectedAnswerKeys.length === 1 ? '' : 's'}.`} confirmText="Delete Selected" onConfirm={confirmBulkDelete} onCancel={() => confirmBulkDeleteOpen = false} />

<Modal bind:isOpen={confirmDiscardCaseOpen} maxWidthClass="sm:max-w-md">
  {#snippet header()}
    <div class="flex items-center gap-2 text-destructive font-semibold text-sm">
      <HugeiconsIcon icon={Delete01Icon} size={18} />
      <span>Discard Case #{activeCaseNumber}?</span>
    </div>
  {/snippet}
  <div class="space-y-4 text-xs text-muted-foreground pt-1">
    <p class="leading-relaxed">
      This will dispose of Case #{activeCaseNumber} and close the support thread, keeping the report intact.
    </p>
    <div class="flex items-center justify-end gap-2.5 pt-3 border-t border-border/40">
      <button
        type="button"
        class="px-3.5 py-1.5 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground cursor-pointer whitespace-nowrap transition-colors"
        onclick={() => (confirmDiscardCaseOpen = false)}
      >
        Cancel
      </button>
      <button
        type="button"
        class="px-4 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-xs font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap transition-opacity"
        disabled={isDiscardingCase}
        onclick={() => confirmDiscardCase()}
      >
        {isDiscardingCase ? 'Discarding...' : 'Discard Case'}
      </button>
    </div>
  </div>
</Modal>

<style>
  .group-h { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: hsl(var(--muted-foreground)); margin-bottom: 8px; }
  .filter { border: 1px solid hsl(var(--border)); border-radius: 10px; padding: 8px 12px; font-size: 13px; background: hsl(var(--background)); color: hsl(var(--foreground)); }
  .badge { font-size: 10px; padding: 3px 9px; border-radius: 999px; background: hsl(var(--muted) / .5); color: hsl(var(--muted-foreground)); }
  .live { font-size: 10px; padding: 3px 9px; border-radius: 999px; background: hsl(142 60% 45% / .13); color: hsl(142 60% 32%); }
  .draft { font-size: 10px; padding: 3px 9px; border-radius: 999px; background: hsl(var(--muted) / .5); color: hsl(var(--muted-foreground)); }
  .newdot { font-size: 10px; font-weight: 600; padding: 3px 9px; border-radius: 999px; background: hsl(215 25% 50% / .12); color: hsl(215 30% 40%); white-space: nowrap; }
  .iconbtn { display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; padding: 7px; border-radius: 8px; color: hsl(var(--muted-foreground)); }
  .iconbtn:hover { background: hsl(var(--muted) / .5); color: hsl(var(--foreground)); }
  .iconbtn.danger:hover { color: hsl(var(--destructive)); background: hsl(var(--destructive) / .08); }
  .rowactions { white-space: nowrap; text-align: right; vertical-align: middle; }
  .rowactions .iconbtn { display: inline-flex; }
  .answersbtn { display: inline-flex; align-items: center; gap: 5px; padding: 7px 9px; border-radius: 8px; color: hsl(var(--muted-foreground)); }
  .answersbtn:hover { background: hsl(var(--muted) / .5); color: hsl(var(--foreground)); }
  .answersbtn span { font-size: 12px; line-height: 1; }
  .tmpl { text-align: left; border: 1px solid hsl(var(--border) / .6); border-radius: 12px; padding: 12px 14px; background: hsl(var(--background)); display: flex; flex-direction: column; gap: 3px; cursor: pointer; }
  .tmpl:hover { border-color: hsl(var(--primary)); }
  .tmpl b { font-size: 13px; } .tmpl span { font-size: 11px; color: hsl(var(--muted-foreground)); }
  .fld { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: hsl(var(--muted-foreground)); }
  .fld .hint { font-size: 11px; opacity: .8; }
  .fld input:not([type='checkbox']), .fld textarea { border: 1px solid hsl(var(--border)); border-radius: 9px; padding: 9px 11px; background: hsl(var(--background)); color: hsl(var(--foreground)); font-size: 13px; width: 100%; box-sizing: border-box; }
  .fld.check { flex-direction: row; align-items: center; padding-top: 24px; color: hsl(var(--foreground)); }
  input[type='checkbox'] { accent-color: hsl(var(--primary)); }
  .pv-overlay { background: rgb(0 0 0 / .45); border-radius: 16px; padding: 28px 18px; display: flex; justify-content: center; }
  .pv-overlay.inline { margin: 0; }
  .pv-modal { background: hsl(var(--card)); border-radius: 16px; padding: 26px 22px; max-width: 420px; width: 100%; text-align: center; box-shadow: 0 18px 50px rgb(0 0 0 / .3); }
  .pv-mark { width: 40px; height: 40px; border: 1px solid hsl(var(--border)); border-radius: 50%; display: grid; place-items: center; font-size: 12px; margin: 0 auto 12px; }
  .pv-modal h3 { margin: 0; font-size: 19px; letter-spacing: -.01em; }
  .pv-modal p { font-size: 12px; color: hsl(var(--muted-foreground)); margin: 8px 0; }
  .pv-pages { font-size: 11px !important; }
  .pv-field { text-align: left; margin-top: 10px; }
  .pv-field span { font-size: 11px; color: hsl(var(--muted-foreground)); }
  .pv-input { border: 1px solid hsl(var(--border)); border-radius: 8px; padding: 8px 10px; font-size: 11px; color: hsl(var(--muted-foreground)); margin-top: 4px; background: hsl(var(--background)); }
  .pv-more { font-size: 11px !important; }
  .pv-btn { margin-top: 16px; background: hsl(var(--primary)); color: hsl(var(--primary-foreground)); border-radius: 10px; padding: 11px; font-size: 13px; }
  .pv-chat { display: flex; flex-direction: column; gap: 12px; background: hsl(var(--muted) / .3); border-radius: 16px; padding: 20px 16px; }
  .pv-msg { display: flex; gap: 8px; font-size: 13px; align-items: flex-start; }
  .pv-msg span { font-size: 10px; color: hsl(var(--muted-foreground)); padding-top: 3px; min-width: 24px; }
  .pv-msg p { margin: 0; } .pv-msg.user { flex-direction: row-reverse; text-align: right; }
  .pv-captured { border: 1px solid hsl(var(--border)); border-radius: 10px; padding: 10px 12px; background: hsl(var(--background)); margin-left: 32px; }
  .pv-captured small { font-size: 10px; color: hsl(var(--muted-foreground)); display: block; margin-bottom: 4px; }
  .pv-captured div { font-size: 12px; margin-top: 3px; } .pv-captured b { text-transform: capitalize; font-weight: 600; }
  .pv-link { font-size: 11px; color: hsl(var(--muted-foreground)); margin: 0; }

  /* Interviewer preview — mirrors the staged layout the visitor actually gets */
  .pv-iv { border: 1px solid hsl(var(--border)); border-radius: 16px; overflow: hidden; background: hsl(var(--background)); }
  .pv-iv-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; border-bottom: 1px solid hsl(var(--border)); background: hsl(var(--card)); }
  .pv-iv-brand { font-size: 9px; letter-spacing: .12em; font-weight: 700; color: hsl(var(--muted-foreground)); }
  .pv-iv-mid { font-size: 11px; color: hsl(var(--foreground)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pv-iv-exit { font-size: 10px; border: 1px solid hsl(var(--border)); border-radius: 999px; padding: 3px 9px; color: hsl(var(--muted-foreground)); }
  .pv-iv-body { padding: 16px 14px; display: flex; flex-direction: column; gap: 12px; }
  .pv-iv-hero { background: hsl(var(--accent) / .5); border: 1px solid hsl(var(--primary) / .16); border-radius: 14px; padding: 18px 14px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 7px; }
  .pv-iv-mark { width: 34px; height: 34px; border-radius: 50%; border: 1px solid hsl(var(--primary) / .2); background: hsl(var(--card)); color: hsl(var(--primary)); display: grid; place-items: center; font-size: 11px; font-weight: 700; }
  .pv-iv-hero b { font-family: var(--font-quadrant); font-weight: 400; font-size: 16px; letter-spacing: -.015em; }
  .pv-iv-hero p { margin: 0; font-size: 11px; color: hsl(var(--muted-foreground)); line-height: 1.5; }
  .pv-iv-chips { display: flex; flex-wrap: wrap; gap: 5px; justify-content: center; }
  .pv-iv-chips span { font-size: 9.5px; border: 1px solid hsl(var(--border)); background: hsl(var(--card)); border-radius: 999px; padding: 2px 8px; color: hsl(var(--muted-foreground)); }
  .pv-iv-cta { margin-top: 4px; background: hsl(var(--primary)); color: hsl(var(--primary-foreground)); border-radius: 999px; padding: 8px 18px; font-size: 11px; }
  .pv-iv-note { display: flex; gap: 8px; font-size: 11px; line-height: 1.5; color: hsl(var(--muted-foreground)); border: 1px solid hsl(var(--border)); border-radius: 10px; padding: 10px 12px; background: hsl(var(--card)); }
  .pv-iv-thread { border-top: 1px solid hsl(var(--border)); padding: 14px; display: flex; flex-direction: column; gap: 11px; background: hsl(var(--muted) / .22); }
  .pv-iv-input { display: flex; align-items: center; justify-content: space-between; gap: 8px; border: 1px solid hsl(var(--border)); border-radius: 12px; background: hsl(var(--card)); padding: 9px 12px; font-size: 11px; color: hsl(var(--muted-foreground)); }
  .pv-iv-send { width: 22px; height: 22px; border-radius: 50%; background: hsl(var(--primary)); color: hsl(var(--primary-foreground)); display: grid; place-items: center; font-size: 11px; }
  .pv-iv .pv-link { padding: 10px 14px; background: hsl(var(--card)); }
</style>
