import { json } from '@sveltejs/kit';
import { supabaseAdmin, verifyToken } from '$lib/server/utils';
import { getDb } from '$lib/server/mongo';
import { getInterviewerTemplates, getParentFormTemplates, getFormActivityDefaults, normaliseKind, INTERVIEWER_COLLECTIONS } from '@materio/config/interviewer';
import { autoTriageAllPendingBugReports } from '$lib/server/support-service';

async function checkAdmin(request: Request) {
  const token = request.headers.get('authorization')?.replace('Bearer ', '') || '';
  if (!token) return false;
  const decoded = await verifyToken(token);
  if (!decoded) return false;
  const { data: user } = await supabaseAdmin.from('users').select('has_admin_privileges').eq('id', decoded.id).single();
  return user?.has_admin_privileges === true;
}

function sanitiseForm(body: any) {
  const kind = normaliseKind(body.kind);
  return {
    id: String(body.id || '').trim(),
    kind,
    type: body.type ? String(body.type).trim() : null,
    title: String(body.title || '').trim(),
    description: String(body.description || ''),
    icon: String(body.icon || 'form'),
    context: String(body.context || 'general'),
    published: body.published === true,
    fields: Array.isArray(body.fields) ? body.fields : [],
    steps: Array.isArray(body.steps) ? body.steps : [],
    confirmations: Array.isArray(body.confirmations) ? body.confirmations : [],
    submitButton: body.submitButton && typeof body.submitButton === 'object' ? { text: String(body.submitButton.text || 'Submit'), icon: String(body.submitButton.icon || '') } : { text: 'Submit', icon: '' },
    fileUpload: body.fileUpload && typeof body.fileUpload === 'object' ? body.fileUpload : { enabled: false },
    requiresAuth: body.requiresAuth === true,
    legacy: body.legacy ? String(body.legacy) : null,
    interview: {
      openingQuestion: String(body?.interview?.openingQuestion || body?.wizard?.intro || ''),
      // Copy for the welcome + about stages. Kept short and optional so an
      // older saved doc still renders with sensible defaults.
      introTitle: String(body?.interview?.introTitle || '').slice(0, 120),
      introBody: String(body?.interview?.introBody || '').slice(0, 600),
      privacyNote: String(body?.interview?.privacyNote || '').slice(0, 400),
      tone: String(body?.interview?.tone || '').slice(0, 40),
      showReview: body?.interview?.showReview !== false,
      systemPrompt: String(body?.interview?.systemPrompt || '').slice(0, 4000),
      skipAllowed: body?.interview?.skipAllowed ?? body?.wizard?.skipAllowed ?? true,
      asyncSubmit: body?.interview?.asyncSubmit ?? true,
      completeMessage: String(body?.interview?.completeMessage || 'Thanks — your response has been recorded.').slice(0, 400)
    },
    triggers: {
      examTypes: Array.isArray(body?.triggers?.examTypes) ? body.triggers.examTypes : [],
      autoShow: body?.triggers?.autoShow === true
    },
    nudge: kind === 'nudge' || (body.nudge && typeof body.nudge === 'object') ? {
      image: String(body?.nudge?.image || '/assets/img/greet.webp').trim().slice(0, 300),
      primaryLabel: String(body?.nudge?.primaryLabel || body?.submitButton?.text || 'Open').trim().slice(0, 80),
      primaryAction: ['link', 'tab', 'form', 'intent', 'dismiss'].includes(body?.nudge?.primaryAction) ? body.nudge.primaryAction : 'link',
      primaryTarget: String(body?.nudge?.primaryTarget || '').trim().slice(0, 500),
      dismissLabel: String(body?.nudge?.dismissLabel || 'Dismiss').trim().slice(0, 80),
      hint: String(body?.nudge?.hint || '').trim().slice(0, 300)
    } : undefined,
    // Magic actions (admin-authored JS run on open/submit) + per-modal view tracking
    magicJs: typeof body.magicJs === 'string' ? body.magicJs.slice(0, 20000) : (typeof body.magic?.js === 'string' ? body.magic.js.slice(0, 20000) : ''),
    magicEnabled: body.magicEnabled ?? body.magic?.enabled ?? (typeof (body.magicJs ?? body.magic?.js) === 'string' && String(body.magicJs ?? body.magic?.js).trim() ? true : false),
    trackingId: typeof body.trackingId === 'string' ? body.trackingId.trim().slice(0, 40) : (typeof body.gaId === 'string' ? body.gaId.trim().slice(0, 40) : (typeof body.gtmId === 'string' ? body.gtmId.trim().slice(0, 40) : (typeof body.tracking?.id === 'string' ? body.tracking.id.trim().slice(0, 40) : ''))),
    trackViews: body.trackViews ?? body.tracking?.trackViews ?? true,
    updatedAt: new Date().toISOString()
  };
}

export async function GET({ request, url }) {
  if (!(await checkAdmin(request))) return json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const db = await getDb();
    // One-time cleanup of retired template ids (merged into crew-intake).
    await db.collection(INTERVIEWER_COLLECTIONS.configs).deleteMany({ id: { $in: ['practical-setup', 'volunteer-recruit', 'curator-intake', 'stewardship-pledge'] } }).catch(() => {});
    const formId = url.searchParams.get('formId');
    const [storedForms, sessionsRaw, responsesRaw, submissions, bugs, activityDocs] = await Promise.all([
      db.collection(INTERVIEWER_COLLECTIONS.configs).find(formId ? { id: formId } : {}).sort({ updatedAt: -1 }).toArray(),
      db.collection(INTERVIEWER_COLLECTIONS.sessions).find(formId ? { formId } : {}).sort({ updatedAt: -1 }).limit(100).toArray(),
      db.collection(INTERVIEWER_COLLECTIONS.responses).find(formId ? { formId } : {}).sort({ updatedAt: -1 }).limit(200).toArray(),
      db.collection('form_submissions').find(formId ? { formType: formId } : {}).sort({ submittedAt: -1 }).limit(200).toArray(),
      db.collection('bug_reports').find({}).sort({ reportedAt: -1 }).limit(200).toArray(),
      db.collection(INTERVIEWER_COLLECTIONS.activity).find({}).limit(1).toArray()
    ]);
    // Backfill Materio usernames for rows written before identity was stored.
    const profileById = new Map<string, any>();
    try {
      const ids = [...new Set([...responsesRaw, ...sessionsRaw].map((x: any) => x.userId).filter(Boolean))] as string[];
      if (ids.length) {
        const { data } = await supabaseAdmin.from('users').select('id, username, email').in('id', ids);
        for (const p of (data || []) as any[]) profileById.set(p.id, p);
      }
    } catch {}
    const withUser = (x: any) => ({ ...x, username: x.username || profileById.get(x.userId)?.username || null, userEmail: x.userEmail || profileById.get(x.userId)?.email || null });
    const sessions = sessionsRaw.map(withUser);
    const responses = responsesRaw.map(withUser);
    const forms = storedForms.map((form: any) => ({ ...form, kind: normaliseKind(form.kind), id: form.id || form._id?.toString() }));
    const activity = activityDocs[0] || getFormActivityDefaults();
    const oid = (d: any) => ({ ...d, id: d._id.toString(), _id: undefined });

    for (const b of bugs) {
      const email = String(b.email || b.userEmail || '').trim();
      const hasEmail = Boolean(email && email.includes('@'));
      if (!hasEmail) {
        if (b.caseNumber) {
          delete b.caseNumber;
          b.ticketCreated = false;
          db.collection('bug_reports').updateOne(
            { _id: b._id },
            { $unset: { caseNumber: '', ticketCreated: '' } }
          ).catch(() => {});
        }
      } else if (!b.caseNumber) {
        b.caseNumber = String(Math.floor(10000000 + Math.random() * 90000000));
        db.collection('bug_reports').updateOne({ _id: b._id }, { $set: { caseNumber: b.caseNumber } }).catch(() => {});
      }
    }

    // Auto-triage unreplied pending bugs in background whenever forms/bug reports are fetched
    autoTriageAllPendingBugReports().catch((e) => console.error('[Forms] Auto-triage error:', e?.message || e));

    for (const s of submissions) {
      const email = String(s.user?.email || s.data?.email || s.email || '').trim();
      const hasEmail = Boolean(email && email.includes('@'));
      if (!hasEmail && s.caseNumber) {
        delete s.caseNumber;
        s.ticketCreated = false;
        db.collection('form_submissions').updateOne(
          { _id: s._id },
          { $unset: { caseNumber: '', ticketCreated: '' } }
        ).catch(() => {});
      }
    }

    return json({
      forms,
      sessions: sessions.map((s: any) => ({ ...s, id: s.sessionId || s._id.toString() })),
      responses: responses.map(oid),
      submissions: (formId && formId !== 'bug-report' ? [] : submissions).map(oid),
      bugs: (formId && formId !== 'bug-report' ? [] : bugs).map(oid),
      activity: { ...activity, id: undefined, _id: undefined },
      templates: [...getParentFormTemplates(), ...getInterviewerTemplates()]
    });
  } catch (error: any) { return json({ error: error.message }, { status: 500 }); }
}

export async function POST({ request, url }) {
  if (!(await checkAdmin(request))) return json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const db = await getDb();
    if (url.searchParams.get('seed') === 'true') {
      const templates = [...getInterviewerTemplates(), ...getParentFormTemplates()];
      await Promise.all(templates.map((t) => db.collection(INTERVIEWER_COLLECTIONS.configs).updateOne({ id: t.id }, { $set: t }, { upsert: true })));
      await db.collection(INTERVIEWER_COLLECTIONS.configs).deleteMany({ id: { $in: ['practical-setup', 'volunteer-recruit', 'curator-intake', 'stewardship-pledge'] } });
      await db.collection(INTERVIEWER_COLLECTIONS.activity).updateOne({}, { $set: getFormActivityDefaults() }, { upsert: true });
      return json({ success: true, seeded: templates.length });
    }
    const body = await request.json() as any;
    if (body.scope === 'activity') {
      if (!Array.isArray(body.activities)) return json({ error: 'activities must be an array' }, { status: 400 });
      const updatePayload: any = {
        enabled: body.enabled !== false,
        activities: body.activities,
        settings: body.settings || {},
        updatedAt: new Date().toISOString()
      };
      if (body.emailUpdateNudge && typeof body.emailUpdateNudge === 'object') {
        updatePayload.emailUpdateNudge = {
          enabled: body.emailUpdateNudge.enabled === true,
          title: String(body.emailUpdateNudge.title || 'Terms Updated').slice(0, 120),
          message: String(body.emailUpdateNudge.message || 'Our terms just changed and you need to update your materio id email').slice(0, 500),
          inputPlaceholder: String(body.emailUpdateNudge.inputPlaceholder || 'Enter your personal email').slice(0, 120),
          confirmButtonText: String(body.emailUpdateNudge.confirmButtonText || 'Confirm').slice(0, 60),
          laterButtonText: String(body.emailUpdateNudge.laterButtonText || 'Later').slice(0, 60),
          remindLaterDays: Math.max(1, Math.min(365, Number(body.emailUpdateNudge.remindLaterDays) || 3))
        };
      }
      await db.collection(INTERVIEWER_COLLECTIONS.activity).updateOne({}, { $set: updatePayload }, { upsert: true });
      return json({ success: true });
    }
    const doc = sanitiseForm(body);
    if (!doc.id || !doc.title || !Array.isArray(doc.fields)) return json({ error: 'A form id, title, and fields are required' }, { status: 400 });
    await db.collection(INTERVIEWER_COLLECTIONS.configs).updateOne({ id: doc.id }, { $set: doc }, { upsert: true });
    return json({ success: true, form: doc });
  } catch (error: any) { return json({ error: error.message }, { status: 500 }); }
}

export async function PATCH({ request }) {
  if (!(await checkAdmin(request))) return json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await request.json() as any;
    const db = await getDb();
    const map: Record<string, string> = { responses: INTERVIEWER_COLLECTIONS.responses, submissions: 'form_submissions', bugs: 'bug_reports' };

    if (body.bulkReview && Array.isArray(body.bulkReview.items) && body.bulkReview.items.length) {
      const { ObjectId } = await import('mongodb');
      const status = typeof body.bulkReview.status === 'string' && body.bulkReview.status.trim() ? body.bulkReview.status.trim().slice(0, 40) : 'Reviewed';
      const set: any = { reviewed: true, reviewedAt: new Date().toISOString(), status };

      const byColl = new Map<string, any[]>();
      for (const item of body.bulkReview.items) {
        const coll = map[item.source] || INTERVIEWER_COLLECTIONS.responses;
        if (!byColl.has(coll)) byColl.set(coll, []);
        try { byColl.get(coll)!.push(new ObjectId(item.id)); } catch {}
      }
      for (const [coll, ids] of byColl.entries()) {
        if (ids.length) {
          await db.collection(coll).updateMany({ _id: { $in: ids } }, { $set: set });
        }
      }
      return json({ success: true, count: body.bulkReview.items.length });
    }

    if (body.review?.id) {
      const { ObjectId } = await import('mongodb');
      const coll = map[body.review.source] || INTERVIEWER_COLLECTIONS.responses;
      const set: any = { reviewed: true, reviewedAt: new Date().toISOString() };
      if (typeof body.review.status === 'string' && body.review.status.trim()) set.status = body.review.status.trim().slice(0, 40);
      const filterOr: any[] = [{ id: body.review.id }];
      try {
        filterOr.push({ _id: new ObjectId(body.review.id) });
      } catch {}
      if (body.review.caseNumber) {
        filterOr.push({ caseNumber: String(body.review.caseNumber).trim() });
      }
      await db.collection(coll).updateOne({ $or: filterOr }, { $set: set });
      return json({ success: true });
    }
    const { id, published } = body;
    if (!id) return json({ error: 'ID is required' }, { status: 400 });
    await db.collection(INTERVIEWER_COLLECTIONS.configs).updateOne({ id }, { $set: { published: published === true, updatedAt: new Date().toISOString() } });
    return json({ success: true });
  } catch (error: any) { return json({ error: error.message }, { status: 500 }); }
}

export async function DELETE({ request, url }) {
  if (!(await checkAdmin(request))) return json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const db = await getDb();
    const { ObjectId } = await import('mongodb');
    const map: Record<string, string> = { responses: INTERVIEWER_COLLECTIONS.responses, submissions: 'form_submissions', bugs: 'bug_reports' };

    let body: any = null;
    try {
      if (request.headers.get('content-type')?.includes('application/json')) {
        body = await request.json();
      }
    } catch {}

    if (body?.bulkDelete && Array.isArray(body.bulkDelete) && body.bulkDelete.length) {
      const byColl = new Map<string, any[]>();
      for (const item of body.bulkDelete) {
        const coll = map[item.source] || INTERVIEWER_COLLECTIONS.responses;
        if (!byColl.has(coll)) byColl.set(coll, []);
        try { byColl.get(coll)!.push(new ObjectId(item.id)); } catch {}
      }
      for (const [coll, ids] of byColl.entries()) {
        if (ids.length) {
          await db.collection(coll).deleteMany({ _id: { $in: ids } });
        }
      }
      return json({ success: true, count: body.bulkDelete.length });
    }

    const source = url.searchParams.get('source') || 'responses';
    const responseId = url.searchParams.get('responseId') || url.searchParams.get('id');
    if (responseId && (source !== 'responses' || url.searchParams.get('responseId'))) {
      await db.collection(map[source] || INTERVIEWER_COLLECTIONS.responses).deleteOne({ _id: new ObjectId(responseId) });
      return json({ success: true });
    }
    const id = url.searchParams.get('id');
    if (!id) return json({ error: 'ID is required' }, { status: 400 });
    await db.collection(INTERVIEWER_COLLECTIONS.configs).deleteOne({ id });
    return json({ success: true });
  } catch (error: any) { return json({ error: error.message }, { status: 500 }); }
}
