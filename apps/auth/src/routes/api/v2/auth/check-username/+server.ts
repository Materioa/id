import { json, type RequestEvent } from '@sveltejs/kit';
import { normalizeUsername, validateUsername } from '$lib/sanitizer';
import { checkUsernameWithJev } from '$lib/server/jev';

export async function POST({ request }: RequestEvent) {
  try {
    const body: any = await request.json().catch(() => ({}));
    const rawUsername = String(body?.username || '');

    if (/\s/.test(rawUsername.trim())) {
      return json({
        valid: false,
        error: 'Username cannot contain spaces'
      }, { status: 400 });
    }

    const cleanUsername = normalizeUsername(rawUsername);
    const userCheck = validateUsername(cleanUsername);
    if (!userCheck.valid) {
      return json({
        valid: false,
        error: userCheck.error || 'Invalid username'
      }, { status: 400 });
    }

    const jevCheck = await checkUsernameWithJev(cleanUsername);
    if (!jevCheck.allowed) {
      return json({
        valid: false,
        rejectedByJev: true,
        engine: jevCheck.engine,
        error: jevCheck.reason || 'This username is reserved or looks like an official/administrator account.'
      }, { status: 400 });
    }

    return json({
      valid: true,
      username: cleanUsername,
      engine: jevCheck.engine
    });
  } catch (err: any) {
    return json({ valid: false, error: err?.message || 'Username check failed' }, { status: 500 });
  }
}
