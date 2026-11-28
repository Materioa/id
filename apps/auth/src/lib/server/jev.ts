import { getFreshEnv } from '$lib/server/env';

export interface JevUsernameCheckResult {
  allowed: boolean;
  reason?: string;
  engine: string;
}

const RESERVED_EXACT = new Set([
  'admin',
  'administrator',
  'root',
  'superuser',
  'superadmin',
  'super_admin',
  'super-admin',
  'sysadmin',
  'system',
  'materio',
  'materio_official',
  'materio-official',
  'materio.official',
  'materioofficial',
  'materio_admin',
  'materio-admin',
  'materio.admin',
  'materioadmin',
  'official',
  'moderator',
  'mod',
  'staff',
  'support',
  'helpdesk',
  'security',
  'owner',
  'founder',
  'ceo',
  'cto',
  'developer',
  'dev',
  'team',
  'materio_team',
  'materio-team',
  'materio_support',
  'materio-support',
  'getmaterio',
  'api',
  'auth',
  'accounts',
  'noreply',
  'no-reply',
  'postmaster',
  'webmaster'
]);

function heuristicReservedCheck(username: string): boolean {
  const lower = username.toLowerCase().trim();
  const compact = lower.replace(/[._-]+/g, '');
  if (RESERVED_EXACT.has(lower) || RESERVED_EXACT.has(compact)) return true;

  if (
    /(^|[._-])(admin|superuser|superadmin|sysadmin|root|official|moderator|staff|support|security|owner|ceo|founder)([._-]|$)/i.test(lower)
  ) {
    return true;
  }
  if (/materio/i.test(compact) && /(official|admin|staff|team|support|mod|dev|hq|verified|root|super)/i.test(compact)) {
    return true;
  }
  return false;
}

/**
 * Uses TypeSafe AI's System One model "Jev" to detect whether a username
 * impersonates an administrator, system role, or official Materio account.
 */
export async function checkUsernameWithJev(username: string): Promise<JevUsernameCheckResult> {
  const clean = String(username || '').trim();
  if (!clean) {
    return { allowed: false, reason: 'Username is required', engine: 'validation' };
  }
  if (/\s/.test(clean)) {
    return { allowed: false, reason: 'Username cannot contain spaces', engine: 'validation' };
  }

  // Fast deterministic check first for exact/obvious reserved handles
  if (heuristicReservedCheck(clean)) {
    return {
      allowed: false,
      reason: 'This username looks like an administrator or official Materio account and cannot be used.',
      engine: 'heuristic'
    };
  }

  const apiKey = getFreshEnv('TYPESAFE_API_KEY');
  if (!apiKey) {
    return { allowed: true, engine: 'heuristic-fallback' };
  }

  try {
    const res = await fetch('https://api.typesafe.ai/v1/systemone', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'jev-latest',
        state: `Proposed Materio ID username during signup: "${clean}"`,
        questions: {
          looks_like_admin_or_official: {
            type: 'noul',
            instructions:
              'Does this username look like an administrator, superuser, root, system account, privileged role, or an official/verified Materio account (such as superuser, root, admin, sysadmin, materio official, materio_support, materio_hq, staff, moderator, security, owner)? Normal personal student usernames should return low probability.'
          }
        }
      }),
      signal: AbortSignal.timeout(6000)
    });

    if (!res.ok) {
      console.warn('[TypeSafe-Jev] Username check API returned status', res.status);
      return { allowed: true, engine: 'jev-unavailable' };
    }

    const data: any = await res.json();
    const prob = data?.answers?.looks_like_admin_or_official?.noul ?? 0;
    const model = data?.model || 'jev-latest';

    if (prob >= 0.5) {
      return {
        allowed: false,
        reason: 'This username looks like an administrator or official Materio account. Please choose a different username.',
        engine: `TypeSafe AI (${model})`
      };
    }

    return { allowed: true, engine: `TypeSafe AI (${model})` };
  } catch (err: any) {
    console.warn('[TypeSafe-Jev] Username check error:', err?.message || err);
    return { allowed: true, engine: 'jev-error-fallback' };
  }
}
