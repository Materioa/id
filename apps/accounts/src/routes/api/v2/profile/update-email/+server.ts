import { json, type RequestEvent } from '@sveltejs/kit';
import { supabaseAdmin, verifyToken } from '$lib/server/utils';
import { getDb } from '$lib/server/mongo';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

function getToken(request: Request) {
  const authHeader = request.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }
  return null;
}

export async function POST({ request }: RequestEvent) {
  try {
    const token = getToken(request);
    if (!token) {
      return json({ error: 'Authentication token required' }, { status: 401, headers: CORS_HEADERS });
    }

    const decoded = await verifyToken(token);
    if (!decoded) {
      return json({ error: 'Invalid or expired token' }, { status: 401, headers: CORS_HEADERS });
    }

    const body: any = await request.json().catch(() => ({}));
    const newEmail = String(body?.email || '').trim().toLowerCase();

    if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      return json({ error: 'Please enter a valid personal email address.' }, { status: 400, headers: CORS_HEADERS });
    }

    const db = await getDb();
    const existingLock = await db.collection('email_locks').findOne({ userId: decoded.id, locked: true });
    if (existingLock) {
      return json({
        error: 'Your email address has already been updated and is now locked.',
        emailLocked: true
      }, { status: 403, headers: CORS_HEADERS });
    }

    const { data: user, error: userError } = await supabaseAdmin
      .from('users')
      .select('id, username, display_name, email, profile_picture')
      .eq('id', decoded.id)
      .single();

    if (userError || !user) {
      return json({ error: 'User not found' }, { status: 404, headers: CORS_HEADERS });
    }

    const { data: duplicateUser } = await supabaseAdmin
      .from('users')
      .select('id')
      .ilike('email', newEmail)
      .neq('id', decoded.id)
      .maybeSingle();

    if (duplicateUser) {
      return json({
        error: 'This email address is already in use by another Materio ID.'
      }, { status: 409, headers: CORS_HEADERS });
    }

    const now = new Date().toISOString();
    const { error: updateError } = await supabaseAdmin
      .from('users')
      .update({ email: newEmail, updated_at: now })
      .eq('id', decoded.id);

    if (updateError) {
      return json({ error: 'Failed to update email', details: updateError.message }, { status: 500, headers: CORS_HEADERS });
    }

    await db.collection('email_locks').updateOne(
      { userId: decoded.id },
      {
        $set: {
          userId: decoded.id,
          locked: true,
          previousEmail: user.email,
          newEmail,
          lockedAt: now
        }
      },
      { upsert: true }
    );

    return json({
      success: true,
      email: newEmail,
      emailLocked: true,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        email: newEmail,
        emailLocked: true,
        profilePicture: user.profile_picture
      }
    }, { status: 200, headers: CORS_HEADERS });
  } catch (err: any) {
    return json({ error: 'Internal server error', details: err?.message }, { status: 500, headers: CORS_HEADERS });
  }
}
